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

// Sign, seal, and submit APS transactions. `submitApsTransaction` does it all in one call; every
// step inside it is exported for callers that sign or send another way.

import { AbiParameters, Bytes, Hash, Hex, TypedData, type Address } from 'ox'

import type { ApsChain } from './chains'
import { PERMIT_LIFETIME_SECS, QUERY_FRESHNESS_FUTURE_SECS, TRANSACTION_PADDING_MARKER } from './constants'
import type { ApsContext, ApsQueryContext, ApsSendContext } from './context'
import { isApsGasTier } from './contracts/gasTiers'
import { privacySector } from './contracts/privacySector'
import { apsDomain } from './domain'
import {
  ApsSubmissionError,
  ArcTransactionRevertedError,
  InvalidApsPayloadError,
  InvalidResponseError,
  TransactNotSubmittedError,
  WaitTimeoutError,
} from './errors'
import { APS_EIP712_TYPES, ApsQueryKind, type ApsTransaction, type ApsTransactionReceipt } from './generated'
import { sealTransactionWire } from './hpke'
import { apsPermitOf, apsQueryTimestamp, queryApsNonce, waitForApsTransactionReceipt } from './query'
import { assertApsSuccess, type SuccessfulSubmitApsTransactionResult } from './result'
import type { ApsTransport } from './rpc'
import { normalizeApsSignature } from './signature'
import { signApsTypedData, typedDataFields, type ApsTypedData } from './typedData'
import {
  answerHex,
  assertWaitOptions,
  DEFAULT_WAIT_TIMEOUT_MS,
  MAX_UINT64,
  parseQuantity,
  sleepUntilNextPoll,
  throwIfAborted,
  toAddress,
  toHex,
  type WaitOptions,
} from './utils'

/** The typed data an `ApsTransaction` is signed as. */
export type ApsTransactionTypedData = ApsTypedData<'ApsTransaction', ApsTransaction>

/**
 * `transaction` with `data` checked as hex of whole bytes and `to` as an address. The wire encoder
 * pads a partial byte, and a signer does not, so the enclave would recover another signer.
 *
 * Throws `InvalidApsPayloadError` for a target of `address(0)`, a nonce of `2^64 - 1`, a nonce or
 * expiry outside `uint64`, or an unknown `gasTier`.
 */
export function canonicalTransaction(transaction: ApsTransaction): ApsTransaction {
  const to = toAddress(transaction.to, 'transaction target')
  if (BigInt(to) === 0n) {
    throw new InvalidApsPayloadError('transaction target is address(0); deploy through ContractFactory instead')
  }
  if (transaction.nonce === MAX_UINT64) {
    throw new InvalidApsPayloadError(`nonce ${MAX_UINT64} cannot be used, because the EVM cannot increment it`)
  }
  if (typeof transaction.nonce !== 'bigint' || transaction.nonce < 0n || transaction.nonce > MAX_UINT64) {
    throw new InvalidApsPayloadError(`nonce ${String(transaction.nonce)} does not fit uint64`)
  }
  if (typeof transaction.expiry !== 'bigint' || transaction.expiry < 0n || transaction.expiry > MAX_UINT64) {
    throw new InvalidApsPayloadError(`expiry ${String(transaction.expiry)} does not fit uint64`)
  }
  if (!isApsGasTier(transaction.gasTier)) {
    throw new InvalidApsPayloadError(`gas tier ${String(transaction.gasTier)} is not Low, Medium, or High`)
  }
  return { ...transaction, to, data: toHex(transaction.data, 'transaction data') }
}

/** The typed data `transaction` is signed as, for any EIP-712 signer. */
export function apsTransactionTypedData(
  aps: { readonly chain: ApsChain },
  transaction: ApsTransaction,
): ApsTransactionTypedData {
  return {
    domain: apsDomain(aps),
    types: { ApsTransaction: typedDataFields(APS_EIP712_TYPES.ApsTransaction) },
    primaryType: 'ApsTransaction',
    message: canonicalTransaction(transaction),
  }
}

/** The EIP-712 `encodeType` string of `ApsTransaction`. */
export function apsTransactionEncodeType(): string {
  return TypedData.encodeType({ primaryType: 'ApsTransaction', types: APS_EIP712_TYPES })
}

/** The transaction wire envelope: `SignedApsTransactionWire` in the Rust enclave. */
export const SIGNED_APS_TRANSACTION_WIRE = [
  {
    type: 'tuple',
    components: [
      { name: 'transaction', type: 'tuple', components: APS_EIP712_TYPES.ApsTransaction },
      { name: 'signature', type: 'bytes' },
    ],
  },
] as const

/**
 * ABI-encodes the signed transaction wire the enclave decodes. Normalizes `signature` first. Throws
 * `InvalidApsPayloadError` for a field outside its type, such as a nonce above `2^64 - 1`, and for a
 * target of `address(0)` or a nonce of `2^64 - 1`.
 */
export function encodeSignedApsTransaction(transaction: ApsTransaction, signature: string): Hex.Hex {
  const signed = { transaction: canonicalTransaction(transaction), signature: normalizeApsSignature(signature) }
  try {
    return AbiParameters.encode(SIGNED_APS_TRANSACTION_WIRE, [signed])
  } catch {
    throw new InvalidApsPayloadError('an ApsTransaction field does not fit its EIP-712 type')
  }
}

/** A transaction and its EIP-712 signature: what a signed transaction wire carries. */
export type SignedApsTransaction = {
  readonly transaction: ApsTransaction
  readonly signature: Hex.Hex
}

/**
 * The inverse of `encodeSignedApsTransaction`: the transaction the wire carries and its signature.
 * Throws `InvalidHexError` if `wire` is not whole-byte hex, and `InvalidApsPayloadError` if `wire`
 * is not a canonical signed transaction wire (including trailing bytes, dirty address high bytes,
 * an unknown `gasTier`, or a non-normalized signature).
 */
export function decodeSignedApsTransaction(wire: string): SignedApsTransaction {
  const hex = toHex(wire, 'wire')
  try {
    const [{ transaction, signature }] = AbiParameters.decode(SIGNED_APS_TRANSACTION_WIRE, hex)
    // AbiParameters.decode ignores trailing bytes and dirty address high bytes.
    if (encodeSignedApsTransaction(transaction as ApsTransaction, signature) === hex) {
      return { transaction: transaction as ApsTransaction, signature }
    }
  } catch {
    // The bytes do not decode, or a decoded field does not fit its type.
  }
  throw new InvalidApsPayloadError('the wire does not decode as a signed ApsTransaction')
}

/** Signs `transaction` with `sign` and encodes the wire. Checks the signer when the context sets `address`. */
export async function signApsTransaction(
  aps: Pick<ApsQueryContext, 'chain' | 'sign' | 'address'>,
  transaction: ApsTransaction,
): Promise<{ signature: Hex.Hex; wire: Hex.Hex }> {
  const signature = await signApsTypedData(aps, apsTransactionTypedData(aps, transaction))
  return { signature, wire: encodeSignedApsTransaction(transaction, signature) }
}

/** The commitment `transact` returns for `ciphertext`, which keys the transaction's receipt. */
export function apsCommitment(ciphertext: string): Hex.Hex {
  return Hash.keccak256(toHex(ciphertext, 'ciphertext'))
}

/**
 * Pads an encoded signed transaction to `payloadSize` bytes: the wire, one
 * `TRANSACTION_PADDING_MARKER` byte, then zeros (ISO/IEC 7816-4). The enclave removes the padding
 * after it decrypts. Throws `InvalidApsPayloadError` if the wire leaves no room for the marker.
 */
export function padTransactionWire(wire: string, payloadSize: number): Hex.Hex {
  if (!Number.isSafeInteger(payloadSize)) {
    throw new InvalidApsPayloadError(`padded payload size must be an integer, got ${payloadSize}`)
  }
  const bytes = Bytes.fromHex(toHex(wire, 'wire'))
  if (bytes.length >= payloadSize) {
    throw new InvalidApsPayloadError(
      `a ${bytes.length}-byte transaction does not fit a ${payloadSize}-byte padded payload, which holds at most ${payloadSize - 1} bytes`,
    )
  }
  const padded = new Uint8Array(payloadSize)
  padded.set(bytes)
  padded[bytes.length] = TRANSACTION_PADDING_MARKER
  return Hex.fromBytes(padded)
}

/**
 * The inverse of `padTransactionWire`, as the enclave runs it after decryption: drops the trailing
 * zeros and the marker before them. Throws `InvalidApsPayloadError` if the last non-zero byte is not
 * the marker.
 */
export function unpadTransactionWire(padded: string): Hex.Hex {
  const bytes = Bytes.fromHex(toHex(padded, 'padded wire'))
  let end = bytes.length
  while (end > 0 && bytes[end - 1] === 0) end -= 1
  if (end === 0 || bytes[end - 1] !== TRANSACTION_PADDING_MARKER) {
    throw new InvalidApsPayloadError('padded transaction has no end marker')
  }
  return Hex.fromBytes(bytes.subarray(0, end - 1))
}

/**
 * The transaction a `Transaction` answer carries and its signature. Throws `InvalidApsPayloadError`
 * if the answer is not a padded signed transaction wire.
 */
export function decodeApsTransactionAnswer(padded: string): SignedApsTransaction {
  return decodeSignedApsTransaction(unpadTransactionWire(padded))
}

/**
 * Signs `transaction`, pads it to its tier's payload size in `aps.payloadSizes`, and seals it to the
 * enclave key: the ciphertext `transact` takes, and its commitment. It checks the size before it
 * signs, so a tier with no size throws before the wallet prompts. It reads nothing from the chain,
 * so a size the GasTiers owner changed since the last `aps.payloadSizes.refresh()` makes `transact`
 * revert. HPKE uses a fresh ephemeral key, so the same input seals to different bytes each call.
 */
export async function sealApsTransaction(
  aps: Pick<ApsContext, 'chain' | 'sign' | 'address' | 'enclavePublicKey' | 'payloadSizes'>,
  transaction: ApsTransaction,
): Promise<{ ciphertext: Hex.Hex; commitment: Hex.Hex }> {
  return sealSigned(aps, transaction, () => {})
}

// ABI-encoded size of SignedApsTransactionWire with empty calldata and a 65-byte signature.
const SIGNED_TX_WIRE_FIXED_BYTES = 416

export function assertTransactionFitsTier(
  payloadSizes: Pick<ApsContext['payloadSizes'], 'of'>,
  gasTier: ApsTransaction['gasTier'],
  data: string,
): number {
  const payloadSize = payloadSizes.of(gasTier)
  if (payloadSize === 0) {
    throw new InvalidApsPayloadError(`gas tier ${gasTier} has payload size 0 in aps.payloadSizes`)
  }
  const dataBytes = Hex.size(toHex(data, 'transaction data'))
  const wireBytes = SIGNED_TX_WIRE_FIXED_BYTES + Math.ceil(dataBytes / 32) * 32
  if (wireBytes >= payloadSize) {
    throw new InvalidApsPayloadError(
      `a ${wireBytes}-byte transaction does not fit a ${payloadSize}-byte padded payload, which holds at most ${payloadSize - 1} bytes`,
    )
  }
  return payloadSize
}

// Signs and seals `transaction`, and calls `beforeEncrypt` between the two steps.
async function sealSigned(
  aps: Pick<ApsContext, 'chain' | 'sign' | 'address' | 'enclavePublicKey' | 'payloadSizes'>,
  transaction: ApsTransaction,
  beforeEncrypt: () => void,
): Promise<{ ciphertext: Hex.Hex; commitment: Hex.Hex }> {
  const payloadSize = assertTransactionFitsTier(aps.payloadSizes, transaction.gasTier, transaction.data)
  const { wire } = await signApsTransaction(aps, transaction)
  beforeEncrypt()
  const ciphertext = await sealTransactionWire(aps, padTransactionWire(wire, payloadSize))
  return { ciphertext, commitment: apsCommitment(ciphertext) }
}

/**
 * A deadline `windowSeconds` from now. The enclave compares it with the timestamp of the Arc block
 * that carries the transaction, so the window must cover signing, sending, and the wait in the pool.
 */
export function apsExpiry(windowSeconds = 120): bigint {
  return BigInt(Math.floor(Date.now() / 1000) + windowSeconds)
}

/** A log in an Arc receipt. */
export type ArcLog = {
  readonly address: Address.Address
  readonly topics: readonly Hex.Hex[]
  readonly data: Hex.Hex
}

/** The parts of a successful Arc receipt this package reads. */
export type ArcReceipt = {
  readonly transactionHash: Hex.Hex
  readonly blockNumber: bigint
  readonly logs: readonly ArcLog[]
}

/**
 * Polls `eth_getTransactionReceipt` until the Arc transaction is included. Throws
 * `ArcTransactionRevertedError` if it reverted, `WaitTimeoutError` if `timeoutMs` passes, or
 * `signal.reason` if `options.signal` aborts.
 */
export async function waitForArcReceipt(
  aps: { readonly transport: ApsTransport },
  transactionHash: string,
  options: WaitOptions = {},
): Promise<ArcReceipt> {
  assertWaitOptions(options)
  const { timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, intervalMs = 500, signal } = options
  const hash = toHex(transactionHash, 'transaction hash')
  const deadline = Date.now() + timeoutMs
  const timedOut = () => new WaitTimeoutError(`Timed out after ${timeoutMs}ms waiting for the Arc receipt of ${hash}`)
  for (;;) {
    throwIfAborted(signal)
    let receipt: unknown
    try {
      receipt = await aps.transport.request({ method: 'eth_getTransactionReceipt', params: [hash] })
    } catch (error) {
      throwIfAborted(signal)
      throw error
    }
    throwIfAborted(signal)
    if (receipt !== null && receipt !== undefined) return parseArcReceipt(hash, receipt)
    await sleepUntilNextPoll(deadline, intervalMs, timedOut, signal)
  }
}

function parseArcReceipt(hash: Hex.Hex, value: unknown): ArcReceipt {
  const { status, blockNumber, logs } = value as { status?: unknown; blockNumber?: unknown; logs?: unknown }
  if (status === '0x0') throw new ArcTransactionRevertedError(hash)
  if (status !== '0x1') {
    throw new InvalidResponseError(`Arc receipt of ${hash} has no valid status: ${JSON.stringify(status)}`)
  }
  return {
    transactionHash: hash,
    blockNumber: parseQuantity(blockNumber, 'receipt block number'),
    logs: (Array.isArray(logs) ? logs : []).map((log: { address?: unknown; topics?: unknown; data?: unknown }) => ({
      address: answerHex(log.address, 'log address'),
      topics: (Array.isArray(log.topics) ? log.topics : []).map((topic) => answerHex(topic, 'log topic')),
      data: answerHex(log.data, 'log data'),
    })),
  }
}

/** What `sendApsTransaction` returns. */
export type SendApsTransactionResult = {
  readonly commitment: Hex.Hex
  readonly arcTransactionHash: Hex.Hex
  readonly arcBlockNumber: bigint
}

/**
 * Throws for the rejections the SDK can see before the wallet prompts. It cannot check the APS
 * Denylist or the gas tier, and a nonce can still go stale.
 */
export function assertExecutable(transaction: Pick<ApsTransaction, 'expiry'>): void {
  // `sealApsTransaction` checks the target and the nonce before it signs.
  if (typeof transaction.expiry !== 'bigint' || transaction.expiry < 0n || transaction.expiry > MAX_UINT64) {
    throw new InvalidApsPayloadError(`expiry ${String(transaction.expiry)} does not fit uint64`)
  }
  const now = apsQueryTimestamp()
  if (transaction.expiry <= now) {
    throw new InvalidApsPayloadError(`expiry ${transaction.expiry} is not after the local clock (${now})`)
  }
}

/**
 * Seals `transaction`, sends `transact` through `send`, and waits for a successful Arc receipt with
 * the `TransactSubmitted` event for the commitment. It does not wait for the APS receipt.
 * `waitForApsTransactionReceipt` does that. From `send` on, every failure (including an abort via
 * `options.signal`) is an `ApsSubmissionError` that carries the commitment, and the Arc hash once
 * `send` returned it.
 *
 * Before it signs, it throws `InvalidApsPayloadError` for an `expiry` that is not after the local
 * clock, a target of `address(0)`, or a nonce of `2^64 - 1`. The enclave would reject each of these
 * and keep no receipt. It checks `expiry` again after the wallet signs and before it encrypts, so
 * a signature that took too long throws before any Arc gas is spent.
 */
export async function sendApsTransaction(
  aps: ApsSendContext,
  transaction: ApsTransaction,
  options?: WaitOptions,
): Promise<SendApsTransactionResult> {
  assertWaitOptions(options ?? {})
  throwIfAborted(options?.signal)
  assertExecutable(transaction)
  // A slow wallet prompt can pass `expiry` or abort; check again so a doomed carrier is never sent.
  const { ciphertext, commitment } = await sealSigned(aps, transaction, () => {
    throwIfAborted(options?.signal)
    assertExecutable(transaction)
  })
  throwIfAborted(options?.signal)
  let hash: string
  try {
    hash = await aps.send(privacySector.transactRequest(aps, ciphertext, transaction.gasTier))
  } catch (error) {
    throw new ApsSubmissionError(commitment, undefined, error)
  }
  try {
    const receipt = await waitForArcReceipt(aps, hash, options)
    const submitted = privacySector.parseTransactSubmitted(aps, receipt.logs)
    if (!submitted.some((event) => event.commitment === commitment)) {
      throw new TransactNotSubmittedError(commitment, receipt.transactionHash)
    }
    return { commitment, arcTransactionHash: receipt.transactionHash, arcBlockNumber: receipt.blockNumber }
  } catch (error) {
    throw new ApsSubmissionError(commitment, hash, error)
  }
}

/**
 * Seconds a permit must stay usable across `waitCount` waits of `timeoutMs` each (default 2: Arc and
 * APS). Returns `0` when the total wait exceeds a fresh permit's usable lifetime.
 */
export function permitWaitSecs({ timeoutMs = DEFAULT_WAIT_TIMEOUT_MS }: WaitOptions = {}, waitCount = 2): number {
  const secs = (waitCount * timeoutMs) / 1000
  return secs > 0 && secs < PERMIT_LIFETIME_SECS - QUERY_FRESHNESS_FUTURE_SECS ? secs : 0
}

/**
 * An `ApsTransaction` with optional `nonce` and `expiry`: `submitApsTransaction` fetches `nonce`
 * via `queryApsNonce` and defaults `expiry` to `apsExpiry()` when omitted.
 */
export type ApsTransactionInput = Omit<ApsTransaction, 'nonce' | 'expiry'> & {
  readonly nonce?: bigint | undefined
  readonly expiry?: bigint | undefined
}

/** Options for `submitApsTransaction`, `writeApsContract`, and APS contract write helpers. */
export type SubmitApsTransactionOptions = WaitOptions & {
  /**
   * Called once the Arc carrier transaction is confirmed with `TransactSubmitted`, before waiting
   * for the APS receipt. Awaited if it returns a Promise.
   */
  readonly onArcConfirmed?: ((sent: SendApsTransactionResult) => void | Promise<void>) | undefined
  /**
   * When `true`, throws `ApsExecutionError` if the executed APS transaction reverted or halted.
   * Defaults to `false`, which returns the receipt for every executed outcome.
   */
  readonly throwOnRevert?: boolean | undefined
}

/** What `submitApsTransaction` returns. */
export type SubmitApsTransactionResult = SendApsTransactionResult & {
  /** The enclave's `ApsTransactionReceipt`: `status` as in an Ethereum receipt, and `result` with the EVM outcome. */
  readonly receipt: ApsTransactionReceipt
}

/**
 * Seals and submits a private transaction in one call. When `transaction.nonce` is omitted, reads
 * the finalized nonce with `queryApsNonce`. When `transaction.expiry` is omitted, defaults it to
 * `apsExpiry()` after the nonce read. Waits for the Arc receipt, awaits `options.onArcConfirmed`,
 * and waits for the APS receipt.
 *
 * `options` bounds and can abort both waits. From `send` on, every failure, including an abort via
 * `options.signal`, throws `ApsSubmissionError`. Its `cause` is the abort error,
 * `ApsTransactionExpiredError` once the enclave passes `expiry` without a receipt, or
 * `WaitTimeoutError` if `timeoutMs` passes first. With `options.throwOnRevert: true`, a reverted or
 * halted execution throws `ApsExecutionError` directly.
 *
 * With `aps.permit`, the APS wait and optional nonce read run under the permit. Before the wallet
 * signs, this throws `ApsPermitError` without sending if the permit was discarded, lacks `Receipt`
 * (or `Nonce` when `nonce` is omitted), or expires before the two waits can finish. Call `refresh`
 * on the permit and send again. Waits longer than a new permit lasts are not checked: a permit that
 * expires during them fails after the send with `ApsPermitError` as `cause`, and the transaction
 * can still run. A permit without `Commitments` cannot check `expiry`, so `cause` is
 * `WaitTimeoutError` instead of `ApsTransactionExpiredError`.
 */
export async function submitApsTransaction(
  aps: ApsSendContext,
  transaction: ApsTransactionInput,
  options: SubmitApsTransactionOptions & { readonly throwOnRevert: true },
): Promise<SuccessfulSubmitApsTransactionResult>
export async function submitApsTransaction(
  aps: ApsSendContext,
  transaction: ApsTransactionInput,
  options?: SubmitApsTransactionOptions,
): Promise<SubmitApsTransactionResult>
export async function submitApsTransaction(
  aps: ApsSendContext,
  transaction: ApsTransactionInput,
  options?: SubmitApsTransactionOptions,
): Promise<SubmitApsTransactionResult> {
  assertWaitOptions(options ?? {})
  throwIfAborted(options?.signal)
  const permit = apsPermitOf(aps)
  permit?.assertAllows(ApsQueryKind.Receipt, permitWaitSecs(options))
  let nonce = transaction.nonce
  if (nonce === undefined) {
    permit?.assertAllows(ApsQueryKind.Nonce)
    if (transaction.expiry !== undefined) assertExecutable({ expiry: transaction.expiry })
    assertTransactionFitsTier(aps.payloadSizes, transaction.gasTier, transaction.data)
    canonicalTransaction({ ...transaction, nonce: 0n, expiry: transaction.expiry ?? apsExpiry() })
    try {
      nonce = await queryApsNonce(aps)
    } catch (error) {
      throwIfAborted(options?.signal)
      throw error
    }
  }
  const fullTransaction: ApsTransaction = {
    ...transaction,
    nonce,
    expiry: transaction.expiry ?? apsExpiry(),
  }
  const sent = await sendApsTransaction(aps, fullTransaction, options)
  let receipt: ApsTransactionReceipt
  try {
    await options?.onArcConfirmed?.(sent)
    receipt = await waitForApsTransactionReceipt(aps, sent.commitment, {
      ...options,
      expiry: fullTransaction.expiry,
    })
  } catch (error) {
    throw new ApsSubmissionError(sent.commitment, sent.arcTransactionHash, error)
  }
  const submitted: SubmitApsTransactionResult = { ...sent, receipt }
  if (options?.throwOnRevert) return assertApsSuccess(submitted)
  return submitted
}
