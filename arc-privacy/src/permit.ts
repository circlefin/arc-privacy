// Copyright 2026 Circle Internet Group, Inc. All rights reserved.
//
// SPDX-License-Identifier: Apache-2.0
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//      http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// Build, sign, seal, and send APS permit queries. A wallet signs one `ApsPermit` that lists
// the query kinds it allows and commits to one result key. Each query then carries the unsigned
// query encoding, the permit, and the permit's signature, so the wallet prompts once per permit, not
// once per query. `withApsPermit` returns a context that holds the permit session, and every query
// helper sends under it. Backends keep signing each query with `signApsQuery`.

import { AbiParameters, Hash, TypedData, type Address, type Hex } from 'ox'

import type { ApsChain } from './chains'
import { PERMIT_LIFETIME_SECS, QUERY_FRESHNESS_FUTURE_SECS } from './constants'
import type { ApsQueryContext } from './context'
import { apsDomain } from './domain'
import { ApsPermitError, InvalidApsPayloadError, SignerMismatchError } from './errors'
import { APS_PERMIT_EIP712_TYPES, type ApsPermit, ApsQueryKind, type ApsQueryResult } from './generated'
import { generateResultKeyPair, sealPermitQueryWire, type ResultKeyPair } from './hpke'
import { apsQueryTimestamp, encodeApsQuery, openApsQueryResult, type ApsQueryBody } from './query'
import { requestApsPermitQuery } from './rpc'
import { normalizeApsSignature } from './signature'
import { recoverApsSigner, signApsTypedData, typedDataFields, type ApsTypedData } from './typedData'
import { MAX_UINT64, toHex } from './utils'
import type { ApsWallet } from './wallet'

/** A resource name an `ApsPermit` lists to allow one query kind. */
export type ApsPermitResource =
  | 'aps:nonce'
  | 'aps:receipt'
  | 'aps:call'
  | 'aps:logs'
  | 'aps:commitments'
  | 'aps:transaction'

/**
 * Per query kind, the resource an `ApsPermit` lists to allow it, or `null` for a kind no permit allows.
 * `Code` has none: it reads public data, so send it as a signed query. Hand-written from
 * `ApsQueryKind::resource_name` in the Arc node repository. A golden test keeps them aligned.
 */
export const APS_PERMIT_RESOURCES = {
  [ApsQueryKind.Nonce]: 'aps:nonce',
  [ApsQueryKind.Receipt]: 'aps:receipt',
  [ApsQueryKind.Call]: 'aps:call',
  [ApsQueryKind.Logs]: 'aps:logs',
  [ApsQueryKind.Code]: null,
  [ApsQueryKind.Commitments]: 'aps:commitments',
  [ApsQueryKind.Transaction]: 'aps:transaction',
} as const satisfies { readonly [K in ApsQueryKind]: ApsPermitResource | null }

/**
 * Query kinds for typical browser dApps: `Nonce`, `Receipt`, `Call`, and `Commitments`.
 * `Commitments` lets receipt waits detect expired transactions early.
 */
export const APS_STANDARD_PERMIT_KINDS = Object.freeze([
  ApsQueryKind.Nonce,
  ApsQueryKind.Receipt,
  ApsQueryKind.Call,
  ApsQueryKind.Commitments,
] as const)

/** Every query kind a permit can allow, in table order (all kinds except `Code`). */
export const APS_ALL_PERMIT_KINDS = Object.freeze([
  ApsQueryKind.Nonce,
  ApsQueryKind.Receipt,
  ApsQueryKind.Call,
  ApsQueryKind.Logs,
  ApsQueryKind.Commitments,
  ApsQueryKind.Transaction,
] as const)

/** The EIP-712 type a permit is signed as. */
export type ApsPermitPrimaryType = keyof typeof APS_PERMIT_EIP712_TYPES

const PERMIT_PRIMARY_TYPE: ApsPermitPrimaryType = 'ApsPermit'

/**
 * A permit ready to sign: the `ApsPermit` the wallet signs, and the result public key that
 * `resultKeyHash` commits to. The key travels unsigned; the enclave checks the hash.
 */
export type UnsignedApsPermit = {
  message: ApsPermit
  resultPublicKey: Hex.Hex
}

/** A permit and its normalized 65-byte signature. */
export type SignedApsPermit = UnsignedApsPermit & { signature: Hex.Hex }

/** The resource of `kind`. Throws `InvalidApsPayloadError` for an unknown kind or for `Code`. */
export function apsPermitResource(kind: ApsQueryKind): ApsPermitResource {
  const resources: Record<number, ApsPermitResource | null | undefined> = APS_PERMIT_RESOURCES
  const resource = typeof kind === 'number' ? resources[kind] : undefined
  if (resource === undefined) throw new InvalidApsPayloadError(`unknown APS query kind ${String(kind)}`)
  if (resource === null) {
    throw new InvalidApsPayloadError(`no permit allows ${ApsQueryKind[kind]} queries; sign each one instead`)
  }
  return resource
}

/**
 * Assembles the `ApsPermit` for `kinds`, committing to `resultPublicKey`. Removes duplicate kinds and
 * sorts the rest into table order, the only order the enclave accepts. Throws
 * `InvalidApsPayloadError` for no kinds, an unknown kind, `Code`, or a `signedAt` outside `uint64`.
 */
export function buildApsPermit(
  kinds: readonly ApsQueryKind[],
  resultPublicKey: string,
  signedAt = apsQueryTimestamp(),
): UnsignedApsPermit {
  if (kinds.length === 0) throw new InvalidApsPayloadError('a permit must allow at least one query kind')
  if (signedAt < 0n || signedAt > MAX_UINT64) {
    throw new InvalidApsPayloadError(`signedAt ${signedAt} does not fit uint64`)
  }
  // Resolve every kind before the sort, so an unknown kind or `Code` throws with its own message.
  for (const kind of kinds) apsPermitResource(kind)
  const resources = [...new Set(kinds)].sort((a, b) => a - b).map(apsPermitResource)
  const publicKey = toHex(resultPublicKey, 'result public key')
  return { message: { resources, resultKeyHash: Hash.keccak256(publicKey), signedAt }, resultPublicKey: publicKey }
}

/** The query kinds `permit` lists, in table order. Skips a name that is not a resource. */
export function apsPermitKinds(permit: Pick<ApsPermit, 'resources'>): ApsQueryKind[] {
  return Object.entries(APS_PERMIT_RESOURCES)
    .filter(([, resource]) => resource !== null && permit.resources.includes(resource))
    .map(([kind]) => Number(kind) as ApsQueryKind)
}

/** The first Unix second at which the enclave refuses a permit signed at `signedAt`. */
export function apsPermitExpiresAt(permit: Pick<ApsPermit, 'signedAt'>): bigint {
  return permit.signedAt + BigInt(PERMIT_LIFETIME_SECS)
}

/** The typed data a permit is signed as. */
export type ApsPermitTypedData = ApsTypedData<ApsPermitPrimaryType, ApsPermit>

/** The typed data `permit` is signed as, under the APS domain. `types` holds only `ApsPermit`, as ethers requires. */
export function apsPermitTypedData(aps: { readonly chain: ApsChain }, permit: UnsignedApsPermit): ApsPermitTypedData {
  return {
    domain: apsDomain(aps),
    types: { [PERMIT_PRIMARY_TYPE]: typedDataFields(APS_PERMIT_EIP712_TYPES.ApsPermit) },
    primaryType: PERMIT_PRIMARY_TYPE,
    message: permit.message,
  }
}

/** The EIP-712 `encodeType` string of `ApsPermit`. */
export function apsPermitEncodeType(): string {
  return TypedData.encodeType({ primaryType: PERMIT_PRIMARY_TYPE, types: APS_PERMIT_EIP712_TYPES })
}

/**
 * Asks the wallet to sign `permit`: the one prompt a permit needs. Checks the signer when the
 * context sets `address`.
 */
export async function signApsPermit(
  aps: Pick<ApsQueryContext, 'chain' | 'sign' | 'address'>,
  permit: UnsignedApsPermit,
): Promise<SignedApsPermit> {
  const signature = await signApsTypedData(aps, apsPermitTypedData(aps, permit))
  return { ...permit, signature }
}

/** The permit query wire envelope: `PermitApsQueryWire` in the Rust enclave. */
export const PERMIT_APS_QUERY_WIRE = [
  {
    type: 'tuple',
    components: [
      { name: 'kind', type: 'uint8' },
      { name: 'query', type: 'bytes' },
      { name: 'resultPublicKey', type: 'bytes' },
      { name: 'permit', type: 'tuple', components: APS_PERMIT_EIP712_TYPES.ApsPermit },
      { name: 'permitSignature', type: 'bytes' },
    ],
  },
] as const

/**
 * ABI-encodes the permit query wire the enclave decodes: `body` as `encodeApsQuery` encodes it, the
 * permit, and its normalized signature. Does not check that the permit allows `body` or is still
 * valid; `createApsPermit` does. Throws as `encodeApsQuery` does.
 */
export function encodeApsPermitQuery(body: ApsQueryBody, permit: SignedApsPermit): Hex.Hex {
  const { kind, query } = encodeApsQuery(body)
  const permitSignature = normalizeApsSignature(permit.signature)
  try {
    return AbiParameters.encode(PERMIT_APS_QUERY_WIRE, [
      { kind, query, resultPublicKey: permit.resultPublicKey, permit: permit.message, permitSignature },
    ])
  } catch {
    throw new InvalidApsPayloadError('an ApsPermit field does not fit its EIP-712 type')
  }
}

/** Encodes `body` under `permit` and seals it for `arc_privacySector_permitQuery`. Checks as `encodeApsPermitQuery` does. */
export async function sealApsPermitQuery(
  aps: Pick<ApsQueryContext, 'enclavePublicKey'>,
  body: ApsQueryBody,
  permit: SignedApsPermit,
): Promise<Hex.Hex> {
  return sealPermitQueryWire(aps, encodeApsPermitQuery(body, permit))
}

/**
 * A signed permit held in memory, with the result key pair that opens its answers.
 *
 * Set it as `permit` on a context, as `withApsPermit` does, and every query helper called with
 * that context sends under the permit. `query` is the low-level form of the same call.
 *
 * The permit, its signature, and the result private key stay inside this object, and no property
 * exposes them. Anyone who holds all three reads the listed kinds as the signer until the permit
 * expires, and a permit cannot be revoked. Keep the session in page memory only. Do not persist it,
 * and do not send it to a backend, logs, or analytics. Call `discard` when the user disconnects.
 */
export type ApsPermitSession = {
  /**
   * The account that signed the permit, in lower case. The enclave answers every query under the
   * permit as this account. A query through a context whose `address` is another account throws
   * `SignerMismatchError`.
   */
  readonly signer: Address.Address
  /** The kinds the permit allows, in table order. */
  readonly kinds: readonly ApsQueryKind[]
  /** The signing time of the current permit, in Unix seconds. `refresh` moves it. */
  readonly signedAt: bigint
  /** The first Unix second at which the enclave refuses the current permit. `refresh` moves it. */
  readonly expiresAt: bigint
  /** Whether the permit lists `kind`. */
  allows(kind: ApsQueryKind): boolean
  /**
   * Usable seconds left before `isExpired()` turns true, clamped at `0`. Accounts for the 30 s
   * (`QUERY_FRESHNESS_FUTURE_SECS`) clock skew margin. Returns `0` after `discard()`.
   */
  remainingSecs(nowSecs?: number | bigint): number
  /**
   * Whether the permit was discarded, or is within 30 s (`QUERY_FRESHNESS_FUTURE_SECS`) of
   * `expiresAt` by the local clock. The enclave refuses at `expiresAt` by its own clock, and the
   * 30 s cover a local clock that is behind it.
   */
  isExpired(): boolean
  /** Whether `kind` can be queried under this permit now, and for `forSecs` more seconds when given. */
  isUsable(kind: ApsQueryKind, forSecs?: number): boolean
  /**
   * Throws the `ApsPermitError` that `query` throws for `kind`, and sends nothing. With `forSecs`,
   * also throws `Expired` when `isExpired` turns true within that many seconds. Call it before a
   * step that cannot be undone and that a query under the permit must follow.
   */
  assertAllows(kind: ApsQueryKind, forSecs?: number): void
  /**
   * Seals `body` under the permit, sends it to `arc_privacySector_permitQuery`, and opens the
   * answer, with no wallet prompt. Throws `ApsPermitError` before it sends when the permit was
   * discarded, does not list the kind, or `isExpired`. After an expiry, call `refresh`.
   */
  query(body: ApsQueryBody): Promise<ApsQueryResult>
  /**
   * Asks the wallet to sign a new permit for the same kinds, signed now and with a new result key
   * pair, and replaces the permit in this session. Every context that holds the session then
   * sends under the new permit. Calls made while a refresh is pending share its wallet prompt.
   *
   * The package never calls this. Tell the user what the permit allows before you do.
   *
   * Throws `ApsPermitError` with `Discarded` after `discard`, also when `discard` runs during the
   * wallet prompt. Throws `SignerMismatchError` when another account signs, and throws as
   * `signApsPermit` does. The session then keeps its current permit.
   */
  refresh(): Promise<void>
  /**
   * Drops the permit, its signature, and the result key. Every later `query` and `refresh`
   * throws. For a new permit, call `withApsPermit` or `createApsPermit`.
   */
  discard(): void
}

/** What `createApsPermit` takes besides the kinds. */
export type CreateApsPermitOptions = {
  /** The signing time. Defaults to now. */
  readonly signedAt?: bigint | undefined
  /** The result key pair. Defaults to a fresh one. */
  readonly resultKeyPair?: ResultKeyPair | undefined
  /**
   * When given, subscribes to `wallet.onChange` and discards the permit automatically if the wallet
   * changes account, switches chains, or disconnects. Rejects `createApsPermit` with
   * `ApsPermitError` (`Discarded`) if the wallet changes while creation is pending. Unsubscribes
   * when `discard()` runs.
   */
  readonly wallet?: Pick<ApsWallet, 'onChange'> | undefined
}

/**
 * Generates a result key pair, builds a permit for `kinds`, and asks the wallet to sign it once.
 * Before you call this, tell the user which kinds the permit allows and that it lasts 30 minutes.
 * Throws as `buildApsPermit` and `signApsPermit` do. `withApsPermit` also sets the session on a
 * context.
 */
export async function createApsPermit(
  aps: Pick<ApsQueryContext, 'transport' | 'chain' | 'sign' | 'address' | 'enclavePublicKey'>,
  kinds: readonly ApsQueryKind[],
  options: CreateApsPermitOptions = {},
): Promise<ApsPermitSession> {
  const signerOf = (permit: SignedApsPermit) => recoverApsSigner(apsPermitTypedData(aps, permit), permit.signature)
  let resultKeyPair: ResultKeyPair | undefined
  let signed: SignedApsPermit | undefined
  let discarded = false
  let stopWallet: (() => void) | undefined
  const discard = () => {
    discarded = true
    signed = undefined
    resultKeyPair = undefined
    stopWallet?.()
    stopWallet = undefined
  }
  stopWallet = options.wallet?.onChange(discard)
  const assertActive = () => {
    if (discarded) throw new ApsPermitError('Discarded', undefined, 'APS permit was not created')
  }
  let signer: Address.Address
  try {
    assertActive()
    resultKeyPair = options.resultKeyPair ?? (await generateResultKeyPair())
    const unsigned = buildApsPermit(kinds, resultKeyPair.publicKeyHex, options.signedAt)
    assertActive()
    signed = await signApsPermit(aps, unsigned)
    assertActive()
    signer = signerOf(signed)
  } catch (error) {
    discard()
    throw error
  }
  // The times stay readable after `discard` clears `signed`.
  let { signedAt } = signed.message
  let expiresAt = apsPermitExpiresAt(signed.message)
  // Frozen, because the session returns this array as `kinds` and `refresh` signs for it.
  const allowed = Object.freeze(apsPermitKinds(signed.message))
  // The enclave refuses at `expiresAt` by its own clock, which can be ahead of the local clock.
  const usableSecs = (nowSecs: number | bigint = apsQueryTimestamp()): number => {
    if (typeof nowSecs === 'bigint') {
      return Number(expiresAt - nowSecs) - QUERY_FRESHNESS_FUTURE_SECS
    }
    if (Number.isFinite(nowSecs)) {
      const whole = Math.trunc(nowSecs)
      return Number(expiresAt - BigInt(whole)) - QUERY_FRESHNESS_FUTURE_SECS - (nowSecs - whole)
    }
    return Number(expiresAt) - QUERY_FRESHNESS_FUTURE_SECS - nowSecs
  }
  const remainingSecs = (nowSecs?: number | bigint): number => {
    if (signed === undefined) return 0
    const secs = usableSecs(nowSecs)
    if (Number.isNaN(secs)) return 0
    return Math.max(0, secs)
  }
  const expiresWithin = (secs: number) => !(usableSecs() > Math.max(0, secs))
  const usable = (kind: ApsQueryKind, forSecs = 0) => {
    if (signed === undefined || resultKeyPair === undefined) throw new ApsPermitError('Discarded', kind)
    if (!allowed.includes(kind)) throw new ApsPermitError('KindNotPermitted', kind)
    if (expiresWithin(forSecs)) throw new ApsPermitError('Expired', kind)
    return { permit: signed, keyPair: resultKeyPair }
  }
  let refreshing: Promise<void> | undefined
  const refresh = async () => {
    const keyPair = await generateResultKeyPair()
    if (signed === undefined) throw new ApsPermitError('Discarded')
    const renewed = await signApsPermit(aps, buildApsPermit(allowed, keyPair.publicKeyHex))
    // `discard` can run while the wallet prompt is open. The permit then stays discarded.
    if (signed === undefined) throw new ApsPermitError('Discarded')
    // The wallet can change its account between two prompts.
    const renewedSigner = signerOf(renewed)
    if (renewedSigner !== signer) throw new SignerMismatchError(signer, renewedSigner)
    signed = renewed
    resultKeyPair = keyPair
    signedAt = renewed.message.signedAt
    expiresAt = apsPermitExpiresAt(renewed.message)
  }
  return {
    signer,
    kinds: allowed,
    get signedAt() {
      return signedAt
    },
    get expiresAt() {
      return expiresAt
    },
    allows: (kind) => allowed.includes(kind),
    remainingSecs,
    isExpired: () => signed === undefined || expiresWithin(0),
    isUsable: (kind, forSecs = 0) => signed !== undefined && allowed.includes(kind) && !expiresWithin(forSecs),
    assertAllows(kind, forSecs) {
      usable(kind, forSecs)
    },
    async query(body) {
      const { permit, keyPair } = usable(body.kind)
      const ciphertext = await sealApsPermitQuery(aps, body, permit)
      return openApsQueryResult(keyPair, await requestApsPermitQuery(aps, ciphertext))
    },
    async refresh() {
      if (signed === undefined) throw new ApsPermitError('Discarded')
      refreshing ??= refresh().finally(() => {
        refreshing = undefined
      })
      return refreshing
    },
    discard,
  }
}

/**
 * Signs a permit for `kinds` with `createApsPermit`, and returns a copy of `aps` with the session
 * set as `permit`. Every query through the copy is sent under the permit. `aps` itself still signs
 * each query.
 */
export async function withApsPermit<
  context extends Pick<ApsQueryContext, 'transport' | 'chain' | 'sign' | 'address' | 'enclavePublicKey'>,
>(
  aps: context,
  kinds: readonly ApsQueryKind[],
  options?: CreateApsPermitOptions,
): Promise<Omit<context, 'permit'> & { readonly permit: ApsPermitSession }> {
  return { ...aps, permit: await createApsPermit(aps, kinds, options) }
}
