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

// Build, sign, seal, send, and open APS queries. A query is a kind and the ABI encoding of the
// kind's struct. A program or backend signs both as fields of one EIP-712 type, `ApsQueryRequest`,
// with the keccak-256 hash of the result key and the signing time. A query never reaches
// consensus. The node relays it to the enclave, which answers from finalized state and seals the
// answer to the result key.
//
// The public helpers read finalized public state through `arc_privacySector_call`, `getLogs`,
// `getCode`, and `getTransactionReceipt`: unsigned, unsealed, and answered in plaintext from what
// any account may read.

import { AbiParameters, Hash, Hex, TypedData, type Address } from 'ox'

import type { ApsChain } from './chains'
import { MAX_COMMITMENT_PAGE_ENTRIES, MAX_LOG_RANGE_BLOCKS, QUERY_FRESHNESS_PAST_SECS } from './constants'
import type { ApsPublicQueryContext, ApsQueryContext } from './context'
import { apsDomain } from './domain'
import type { ApsPermitSession } from './permit'
import {
  ApsCallError,
  ApsTransactionExpiredError,
  InvalidApsPayloadError,
  InvalidResponseError,
  SignerMismatchError,
  UnexpectedApsAnswerError,
  WaitTimeoutError,
} from './errors'
import {
  APS_BLOCK_RECEIPTS_QUERY_TYPES,
  APS_CALL_QUERY_TYPES,
  APS_CODE_QUERY_TYPES,
  APS_COMMITMENTS_QUERY_TYPES,
  APS_LOGS_QUERY_TYPES,
  APS_NONCE_QUERY_TYPES,
  APS_QUERY_REQUEST_EIP712_TYPES,
  APS_RECEIPT_QUERY_TYPES,
  APS_TRANSACTION_QUERY_TYPES,
  ApsQueryKind,
  type ApsBlockReceiptsQuery,
  type ApsCallQuery,
  type ApsCodeQuery,
  type ApsCommitment,
  type ApsCommitmentPage,
  type ApsCommitmentsQuery,
  type ApsLog,
  type ApsLogSource,
  type ApsLogsQuery,
  type ApsNonceQuery,
  type ApsPublicLog,
  type ApsQueryRequest,
  type ApsQueryResult,
  type ApsReceiptQuery,
  type ApsTransactionQuery,
  type ApsTransactionReceipt,
} from './generated'
import { generateResultKeyPair, openQueryResponse, sealQueryWire, type ResultKeyPair } from './hpke'
import {
  apsBlockReceipts,
  apsCallResult,
  apsCode,
  apsCommitments,
  apsLogs,
  apsNonce,
  apsTransaction,
  apsTransactionReceipt,
  type ApsBlockReceiptsMatch,
} from './result'
import {
  APS_RPC_ERROR_CODES,
  APS_RPC_METHODS,
  apsRpcErrorCode,
  apsRpcRevertData,
  requestApsCall,
  requestApsCode,
  requestApsLogs,
  requestApsPrivateQuery,
  requestApsTransactionReceipt,
} from './rpc'
import { normalizeApsSignature } from './signature'
import { decodeApsTransactionAnswer, type SignedApsTransaction } from './transaction'
import { signApsTypedData, typedDataFields, type ApsTypedData, type ApsTypedDataField } from './typedData'
import {
  answerHex,
  assertWaitOptions,
  DEFAULT_WAIT_TIMEOUT_MS,
  MAX_UINT64,
  parseQuantity,
  sleepUntilNextPoll,
  throwIfAborted,
  toAddress,
  toBytes32,
  toHex,
  type WaitOptions,
} from './utils'

/**
 * The default generated struct for each kind. Receipt also accepts the block schema.
 */
const QUERY_STRUCT_TYPES = {
  [ApsQueryKind.Nonce]: APS_NONCE_QUERY_TYPES,
  [ApsQueryKind.Receipt]: APS_RECEIPT_QUERY_TYPES,
  [ApsQueryKind.Call]: APS_CALL_QUERY_TYPES,
  [ApsQueryKind.Logs]: APS_LOGS_QUERY_TYPES,
  [ApsQueryKind.Code]: APS_CODE_QUERY_TYPES,
  [ApsQueryKind.Commitments]: APS_COMMITMENTS_QUERY_TYPES,
  [ApsQueryKind.Transaction]: APS_TRANSACTION_QUERY_TYPES,
} as const satisfies { [K in ApsQueryKind]: Record<string, readonly ApsTypedDataField[]> }

/** Per query kind, the fields of its struct. */
type ApsQueryStructs = {
  [ApsQueryKind.Nonce]: ApsNonceQuery
  [ApsQueryKind.Receipt]:
    | (ApsReceiptQuery & { blockNumber?: never })
    | (Omit<ApsBlockReceiptsQuery, 'byBlock'> & { commitment?: never })
  [ApsQueryKind.Call]: ApsCallQuery
  [ApsQueryKind.Logs]: ApsLogsQuery
  [ApsQueryKind.Code]: ApsCodeQuery
  [ApsQueryKind.Commitments]: ApsCommitmentsQuery
  [ApsQueryKind.Transaction]: ApsTransactionQuery
}

/** The EIP-712 type every query kind is signed as. */
export type ApsQueryPrimaryType = keyof typeof APS_QUERY_REQUEST_EIP712_TYPES

const QUERY_PRIMARY_TYPE: ApsQueryPrimaryType = 'ApsQueryRequest'

/**
 * A query ready to sign: the `ApsQueryRequest` the signer signs, and the result public key that
 * `resultKeyHash` commits to. `message.kind` and `message.query` are the only copy of the query;
 * `decodeApsQuery` reads them back. The key travels unsigned; the enclave checks the hash.
 */
export type ApsQuery = {
  message: ApsQueryRequest
  resultPublicKey: Hex.Hex
}

/** A filter over the logs of finalized blocks `fromBlock..=toBlock`. A zero `emitter` or topic matches any value. */
export type ApsLogsFilter = ApsLogsQuery

/** What a query asks: its kind and the fields of that kind's struct. */
export type ApsQueryBody = {
  [K in ApsQueryKind]: { kind: K } & ApsQueryStructs[K]
}[ApsQueryKind]

/**
 * `address(0)`. As the `account` of a nonce or commitments query it names the signer. As a call's
 * `grantor` it means direct access.
 */
const ZERO_ADDRESS: Address.Address = '0x0000000000000000000000000000000000000000'

/** Builders for each query kind. */
export const apsQueryBody = {
  /**
   * The private nonce of `account` at the latest finalized block. The zero address, the default,
   * names the signer. Another account's nonce needs a grant from that account, or the enclave
   * answers `Unauthorized`. It does not count transactions that are not finalized yet, so add
   * those before you sign the next transaction.
   */
  nonce(account: Address.Address = ZERO_ADDRESS): ApsQueryBody {
    return { kind: ApsQueryKind.Nonce, account }
  },

  /**
   * The stored outcome of a submitted transaction, by its commitment (`keccak256` of the
   * ciphertext passed to `transact`), once its block is final. Its signer may read it, and so may an
   * account a grant from the signer lets read it.
   */
  receipt(commitment: Hex.Hex): ApsQueryBody {
    return { kind: ApsQueryKind.Receipt, commitment }
  },

  /**
   * A read-only call against finalized private state. With the zero `grantor`, the default, it runs
   * as the query signer. With another `grantor` it runs as that account only when the called function
   * is `Restricted` and queryable, the grantor is one of its subjects, and a grant from the grantor
   * covers the call for the signer: an exact grant of this call or a global grant. Otherwise nothing
   * runs and the enclave answers `Unauthorized`, as it does when `grantor` is the signer.
   */
  call(to: Address.Address, data: Hex.Hex, grantor: Address.Address = ZERO_ADDRESS): ApsQueryBody {
    return { kind: ApsQueryKind.Call, to, data, grantor }
  },

  /** A filter over the logs of finalized blocks `fromBlock..=toBlock`. A zero `emitter` or topic matches any value. */
  logs(filter: ApsLogsFilter): ApsQueryBody {
    return { kind: ApsQueryKind.Logs, ...filter }
  },

  /**
   * The runtime code of `account` at the latest finalized block. Any signer may read any account's
   * code, but only with a signed query: no permit allows `Code`.
   */
  code(account: Address.Address): ApsQueryBody {
    return { kind: ApsQueryKind.Code, account }
  },

  /**
   * A page of the commitments `account` signed over finalized blocks `fromBlock..=toBlock`. The zero
   * address, the default, names the signer. Another account's history needs a `CommitmentHistory` or
   * global grant from that account, or the enclave answers `Unauthorized`. The page then lists only
   * the blocks the grants cover.
   */
  commitments(fromBlock: bigint, toBlock: bigint, account: Address.Address = ZERO_ADDRESS): ApsQueryBody {
    return { kind: ApsQueryKind.Commitments, account, fromBlock, toBlock }
  },

  /**
   * The signed transaction inside `encryptedTx`, the ciphertext passed to `transact`, once its block
   * is final. Its signer may read it, and so may an account that a `SignedTransaction`,
   * `AccountTransactions`, or global grant from the signer lets read it.
   */
  transaction(encryptedTx: Hex.Hex): ApsQueryBody {
    return { kind: ApsQueryKind.Transaction, encryptedTx }
  },

  /** The readable receipts of one finalized block, with the grants used to authorize them. */
  blockReceipts(blockNumber: bigint): ApsQueryBody {
    return { kind: ApsQueryKind.Receipt, blockNumber }
  },
}

/**
 * The current time in Unix seconds. The enclave accepts a `signedAt` up to 90 s behind its clock
 * and 30 s ahead, so sign right before sending.
 */
export function apsQueryTimestamp(): bigint {
  return BigInt(Math.floor(Date.now() / 1000))
}

/** The struct name and ABI parameters. Throws `InvalidApsPayloadError` for an unknown kind. */
function queryStruct(kind: ApsQueryKind, blockReceipts = false) {
  const types: Record<string, readonly ApsTypedDataField[]> | undefined =
    kind === ApsQueryKind.Receipt && blockReceipts ? APS_BLOCK_RECEIPTS_QUERY_TYPES : QUERY_STRUCT_TYPES[kind]
  if (types === undefined) throw new InvalidApsPayloadError(`unknown APS query kind ${kind}`)
  const [name, components] = Object.entries(types)[0]
  return [name, [{ type: 'tuple', components }]] as const
}

/** The default ABI parameters of `kind`; Receipt uses the single-commitment schema. */
export function apsQueryStructParameters(kind: ApsQueryKind) {
  return queryStruct(kind)[1]
}

/**
 * Encodes `body` as the enclave decodes a query: its `kind`, and `query = abi.encode(<kind struct>)`.
 * Fields follow the Solidity order. Throws `InvalidHexError` for an address with a bad checksum, or for a `bytes`
 * or `bytesN` field that is not hex of whole bytes: the encoder pads a partial byte, and the signer
 * would sign bytes the caller did not write. Throws `InvalidApsPayloadError` for a field outside
 * its type, such as a block number above `2^64 - 1`.
 */
export function encodeApsQuery(body: ApsQueryBody): { kind: ApsQueryKind; query: Hex.Hex } {
  const { kind, ...fields } = body
  const blockReceipts = kind === ApsQueryKind.Receipt && 'blockNumber' in body
  if (kind === ApsQueryKind.Receipt) {
    const hasCommitment = 'commitment' in body
    if (hasCommitment === blockReceipts) {
      throw new InvalidApsPayloadError('a Receipt query must name either commitment or blockNumber')
    }
  }
  const [name, parameters] = queryStruct(kind, blockReceipts)
  const values: Record<string, unknown> = blockReceipts ? { ...fields, byBlock: true } : fields
  const canonical = Object.fromEntries(
    parameters[0].components.map(({ name: field, type }) => [
      field,
      canonicalField(type, values[field], `${name}.${field}`),
    ]),
  )
  try {
    return { kind, query: AbiParameters.encode(parameters, [canonical] as never) }
  } catch {
    throw new InvalidApsPayloadError(`an ${name} field does not fit its type`)
  }
}

/**
 * The inverse of `encodeApsQuery`. Throws `InvalidApsPayloadError` for an unknown kind, and for
 * `query` bytes that are not the encoding of the struct of `kind`, as the enclave refuses them.
 */
export function decodeApsQuery(kind: ApsQueryKind, query: string): ApsQueryBody {
  const struct = queryStruct(kind)
  const hex = toHex(query, 'query')
  const blockReceipts = kind === ApsQueryKind.Receipt && Hex.size(hex) === 64
  const [name, parameters] = blockReceipts ? queryStruct(kind, true) : struct
  try {
    const [fields] = AbiParameters.decode(parameters, hex)
    // The decoder ignores trailing bytes and the high bytes of an address word.
    if (AbiParameters.encode(parameters, [fields] as never) === hex) {
      if (!blockReceipts) return { kind, ...(fields as object) } as ApsQueryBody
      const block = fields as ApsBlockReceiptsQuery
      if (block.byBlock === true) return { kind: ApsQueryKind.Receipt, blockNumber: block.blockNumber }
    }
  } catch {
    // The bytes do not decode, or a decoded field does not fit its type.
  }
  throw new InvalidApsPayloadError(`the query does not decode as an ${name}`)
}

/**
 * Assembles the `ApsQueryRequest` for `body`, committing to `resultPublicKey`. Throws as
 * `encodeApsQuery` does, and `InvalidApsPayloadError` for a `signedAt` outside `uint64`.
 */
export function buildApsQuery(body: ApsQueryBody, resultPublicKey: string, signedAt = apsQueryTimestamp()): ApsQuery {
  if (signedAt < 0n || signedAt > MAX_UINT64) {
    throw new InvalidApsPayloadError(`signedAt ${signedAt} does not fit uint64`)
  }
  const publicKey = toHex(resultPublicKey, 'result public key')
  const message: ApsQueryRequest = {
    ...encodeApsQuery(body),
    resultKeyHash: Hash.keccak256(publicKey),
    signedAt,
  }
  return { message, resultPublicKey: publicKey }
}

/** `value` checked against its ABI `type`: an address by checksum, `bytes` and `bytesN` as whole bytes. */
function canonicalField(type: string, value: unknown, what: string): unknown {
  if (type.endsWith('[]')) {
    if (!Array.isArray(value)) throw new InvalidApsPayloadError(`${what} must be an array, got ${typeof value}`)
    return value.map((item) => canonicalField(type.slice(0, -2), item, what))
  }
  if (type === 'address') return toAddress(value, what)
  if (type.startsWith('bytes')) return toHex(value, what)
  return value
}

/** The typed data a query is signed as. */
export type ApsQueryTypedData = ApsTypedData<ApsQueryPrimaryType, ApsQueryRequest>

/** The typed data `query` is signed as. `types` holds only `ApsQueryRequest`, as ethers requires. */
export function apsQueryTypedData(aps: { readonly chain: ApsChain }, query: ApsQuery): ApsQueryTypedData {
  return {
    domain: apsDomain(aps),
    types: { [QUERY_PRIMARY_TYPE]: typedDataFields(APS_QUERY_REQUEST_EIP712_TYPES.ApsQueryRequest) },
    primaryType: QUERY_PRIMARY_TYPE,
    message: query.message,
  }
}

/** The EIP-712 `encodeType` string of `ApsQueryRequest`. */
export function apsQueryEncodeType(): string {
  return TypedData.encodeType({ primaryType: QUERY_PRIMARY_TYPE, types: APS_QUERY_REQUEST_EIP712_TYPES })
}

/** The query wire envelope: `SignedApsQueryWire` in the Rust enclave. */
export const SIGNED_APS_QUERY_WIRE = [
  {
    type: 'tuple',
    components: [
      { name: 'request', type: 'tuple', components: APS_QUERY_REQUEST_EIP712_TYPES.ApsQueryRequest },
      { name: 'resultPublicKey', type: 'bytes' },
      { name: 'signature', type: 'bytes' },
    ],
  },
] as const

/**
 * ABI-encodes the signed query wire the enclave decodes. Normalizes `signature` first. Throws
 * `InvalidApsPayloadError` for a field outside its type, such as a `signedAt` above `2^64 - 1`.
 */
export function encodeSignedApsQuery(query: ApsQuery, signature: string): Hex.Hex {
  const normalized = normalizeApsSignature(signature)
  try {
    return AbiParameters.encode(SIGNED_APS_QUERY_WIRE, [
      { request: query.message, resultPublicKey: query.resultPublicKey, signature: normalized },
    ])
  } catch {
    throw new InvalidApsPayloadError('an ApsQueryRequest field does not fit its EIP-712 type')
  }
}

/** Signs `query` with `sign` and encodes the wire. Checks the signer when the context sets `address`. */
export async function signApsQuery(
  aps: Pick<ApsQueryContext, 'chain' | 'sign' | 'address'>,
  query: ApsQuery,
): Promise<{ signature: Hex.Hex; wire: Hex.Hex }> {
  const signature = await signApsTypedData(aps, apsQueryTypedData(aps, query))
  return { signature, wire: encodeSignedApsQuery(query, signature) }
}

/** A query sealed for `arc_privacySector_privateQuery`, with the key pair that opens its answer. */
export type SealedApsQuery = {
  readonly ciphertext: Hex.Hex
  readonly query: ApsQuery
  readonly resultKeyPair: ResultKeyPair
}

/**
 * Builds, signs, and seals a query. Generates a fresh result key pair unless one is given.
 * `signedAt` defaults to now.
 */
export async function sealApsQuery(
  aps: Pick<ApsQueryContext, 'chain' | 'sign' | 'address' | 'enclavePublicKey'>,
  body: ApsQueryBody,
  options: { readonly signedAt?: bigint | undefined; readonly resultKeyPair?: ResultKeyPair | undefined } = {},
): Promise<SealedApsQuery> {
  const resultKeyPair = options.resultKeyPair ?? (await generateResultKeyPair())
  const query = buildApsQuery(body, resultKeyPair.publicKeyHex, options.signedAt)
  const { wire } = await signApsQuery(aps, query)
  const ciphertext = await sealQueryWire(aps, wire)
  return { ciphertext, query, resultKeyPair }
}

const textDecoder = new TextDecoder()

/**
 * Opens the answer `arc_privacySector_privateQuery` or `arc_privacySector_permitQuery` returned.
 * Throws `ApsDecryptionError` if it does not open with the key pair, and `InvalidResponseError` if
 * it is not JSON. The JSON shape is unchecked; narrow it with the accessors.
 */
export async function openApsQueryResult(
  resultKeyPair: { readonly privateKey: CryptoKey },
  answer: string,
): Promise<ApsQueryResult> {
  const plaintext = textDecoder.decode(await openQueryResponse(resultKeyPair, toHex(answer, 'answer')))
  try {
    return JSON.parse(plaintext) as ApsQueryResult
  } catch {
    throw new InvalidResponseError('the APS answer is not JSON')
  }
}

/**
 * The permit of `aps`, or `undefined`. Throws `SignerMismatchError` when `aps.address` is set and
 * another account signed the permit, because the enclave answers as the permit's signer.
 */
export function apsPermitOf(aps: Pick<ApsQueryContext, 'permit' | 'address'>): ApsPermitSession | undefined {
  const { permit, address } = aps
  if (permit !== undefined && address !== undefined && address.toLowerCase() !== permit.signer) {
    throw new SignerMismatchError(address, permit.signer)
  }
  return permit
}

/**
 * One round trip: seal, send, and open the answer. Without `aps.permit`, the query is built and
 * signed with a fresh result key pair. With `aps.permit`, it is sent under the permit and nothing
 * is signed. A query the permit cannot send throws `ApsPermitError` before anything is sent, and a
 * permit that another account than `aps.address` signed throws `SignerMismatchError`.
 */
export async function queryAps(aps: ApsQueryContext, body: ApsQueryBody): Promise<ApsQueryResult> {
  const permit = apsPermitOf(aps)
  if (permit !== undefined) return permit.query(body)
  const { ciphertext, resultKeyPair } = await sealApsQuery(aps, body)
  return openApsQueryResult(resultKeyPair, await requestApsPrivateQuery(aps, ciphertext))
}

/**
 * The private nonce of `account` at the latest finalized block, as `ApsTransaction.nonce` takes it.
 * It does not count transactions that are not finalized yet. `account` defaults to `aps.address`,
 * or to the zero address, which names the signer, when the context has none. Throws
 * `ApsUnauthorizedError` when no grant lets the signer read another account's nonce.
 */
export async function queryApsNonce(aps: ApsQueryContext, account?: Address.Address): Promise<bigint> {
  return BigInt(apsNonce(await queryAps(aps, apsQueryBody.nonce(accountOrContext(aps, account)))))
}

/** `account`, or else `aps.address`, or else the zero address, which names the signer. */
function accountOrContext(aps: ApsQueryContext, account?: Address.Address): Address.Address {
  // Lower case, as `signApsTypedData` compares it: a wrong checksum case must not refuse the query.
  const contextAddress = aps.address?.toLowerCase() as Address.Address | undefined
  return account ?? contextAddress ?? ZERO_ADDRESS
}

/**
 * The receipt inside `answer`, or `null`. Throws `UnexpectedApsAnswerError` for the receipt of a
 * commitment other than `commitment`. An answer does not name its query, and one result key opens
 * every answer under a permit, so a node can return the answer to an earlier receipt query.
 */
function receiptOf(commitment: Hex.Hex, answer: ApsQueryResult): ApsTransactionReceipt | null {
  const receipt = apsTransactionReceipt(answer)
  if (receipt === null) return null
  if (receipt.commitment.toLowerCase() !== commitment.toLowerCase()) {
    throw new UnexpectedApsAnswerError(
      `TransactionReceipt of ${commitment}`,
      `TransactionReceipt of ${receipt.commitment}`,
    )
  }
  return receipt
}

/**
 * The receipt of the transaction with `commitment`, from one query. Returns `undefined` when
 * the enclave has no receipt the signer may read: the block is not final yet, the receipt belongs to
 * another signer and no grant from that signer covers it, or the enclave dropped the submission
 * before running it. Throws `UnexpectedApsAnswerError` when the answer is the receipt of another
 * commitment. To poll, use `waitForApsTransactionReceipt`.
 */
export async function queryApsReceipt(
  aps: ApsQueryContext,
  commitment: Hex.Hex,
): Promise<ApsTransactionReceipt | undefined> {
  return receiptOf(commitment, await queryAps(aps, apsQueryBody.receipt(commitment))) ?? undefined
}

/** The complete readable block answer from one private query, or `null` before the block finalizes. */
export async function queryApsBlockReceipts(
  aps: ApsQueryContext,
  blockNumber: bigint,
): Promise<ApsBlockReceiptsMatch | null> {
  const matched = apsBlockReceipts(await queryAps(aps, apsQueryBody.blockReceipts(blockNumber)))
  for (const receipt of matched?.receipts ?? []) {
    if (!Number.isSafeInteger(receipt.blockNumber) || BigInt(receipt.blockNumber) !== blockNumber) {
      throw new UnexpectedApsAnswerError(
        `BlockReceipts of block ${blockNumber}`,
        `receipt of block ${receipt.blockNumber}`,
      )
    }
  }
  return matched
}

/**
 * The return data of a read-only call into `to` against finalized state, run as the query signer,
 * or as `grantor` through a grant from it. Throws `ApsCallError` with the whole `ApsCallResult`
 * when the call reverts, halts, or is refused, and `ApsUnauthorizedError` when the enclave does not
 * run a call through `grantor`: the function is not `Restricted` or not queryable, `grantor` is the
 * signer or not one of its subjects, or no grant from `grantor` covers the call.
 */
export async function queryApsCall(
  aps: ApsQueryContext,
  to: Address.Address,
  data: Hex.Hex,
  grantor?: Address.Address,
): Promise<Hex.Hex> {
  const result = apsCallResult(await queryAps(aps, apsQueryBody.call(to, data, grantor)))
  if (!('Success' in result)) throw new ApsCallError(to, callSelector(data), result)
  return result.Success
}

/**
 * The 4-byte selector of `data`, or `0x00000000` for shorter calldata, as AccessPolicy reads it.
 */
export function callSelector(data: Hex.Hex): Hex.Hex {
  return (data.length >= 10 ? data.slice(0, 10).toLowerCase() : '0x00000000') as Hex.Hex
}

/**
 * The finalized logs `filter` matches, without the logs the signer may not read. Throws
 * `ApsLogsRejectedError` if the range exceeds `MAX_LOG_RANGE_BLOCKS` or the answer exceeds its byte
 * budget. Many matching logs the signer may not read can outlast the node's request timeout (RPC
 * error `-32007`): narrow the range or filter on a grantor's address instead of retrying the same
 * filter. A viem transport retries `-32007` up to 3 times by default from viem 2.56.6 unless its
 * `retryCount` is `0`.
 */
export async function queryApsLogs(aps: ApsQueryContext, filter: ApsLogsFilter): Promise<ApsLog[]> {
  return apsLogs(await queryAps(aps, apsQueryBody.logs(filter)))
}

/**
 * The runtime code of `account` at the latest finalized block: `0x` for an account without code.
 * Throws `ApsPermitError` through a context with `permit`, because no permit allows `Code`.
 */
export async function queryApsCode(aps: ApsQueryContext, account: Address.Address): Promise<Hex.Hex> {
  return apsCode(await queryAps(aps, apsQueryBody.code(account)))
}

/** Whose commitments `queryApsCommitments` and `listApsCommitments` read, over which finalized blocks. */
export type ApsCommitmentsOptions = {
  /**
   * The account that signed the commitments. Defaults to `aps.address`, or, when the context has
   * none, to the zero address, which names the signer.
   */
  readonly account?: Address.Address
  /** The first block to read. Defaults to `0n`. */
  readonly fromBlock?: bigint
  /** The last block to read. Defaults to `MAX_UINT64`, which reads to the enclave's finalized tip. */
  readonly toBlock?: bigint
}

/**
 * One page of the commitments `account` signed over finalized blocks `fromBlock..=toBlock`. Ask
 * again from the page's `next_block`. Stop when `next_block` is past `toBlock`, or when the page
 * has fewer than `MAX_COMMITMENT_PAGE_ENTRIES` entries, because the enclave then read to its
 * finalized tip.
 * `listApsCommitments` applies these rules. Throws `ApsUnauthorizedError` when no grant lets the
 * signer read another account's history.
 * Each page includes its applicable grant conditions. Use these conditions to check the authorized
 * block ranges.
 */
export async function queryApsCommitments(
  aps: ApsQueryContext,
  { account, fromBlock = 0n, toBlock = MAX_UINT64 }: ApsCommitmentsOptions = {},
): Promise<ApsCommitmentPage> {
  return apsCommitments(
    await queryAps(aps, apsQueryBody.commitments(fromBlock, toBlock, accountOrContext(aps, account))),
  )
}

/** What `listApsCommitments` returns. */
export type ApsCommitmentListing = {
  /** Each executed commitment once, at the block that ran it, in block order. */
  readonly entries: readonly ApsCommitment[]
  /**
   * The first block the listing did not read: past `toBlock`, or the first block the enclave had
   * not finalized. Newly authorized blocks below this cursor must be queried again.
   */
  readonly nextBlock: bigint
}

/**
 * The commitments `account` signed over finalized blocks `fromBlock..=toBlock`, read one
 * `Commitments` query per page. `toBlock` defaults to `MAX_UINT64`, which reads to the enclave's
 * finalized tip. Throws `ApsUnauthorizedError` as `queryApsCommitments` does, and
 * `InvalidResponseError` if a page returns `next_block` below the requested block or equal to it
 * with non-empty entries.
 * For another account, use `queryApsCommitments` to save and compare each page's grant coverage.
 * If a new or widened grant covers unread blocks below a saved cursor, query those blocks again.
 */
export async function listApsCommitments(
  aps: ApsQueryContext,
  { account, fromBlock = 0n, toBlock = MAX_UINT64 }: ApsCommitmentsOptions = {},
): Promise<ApsCommitmentListing> {
  // No entry repeats: a page holds whole blocks, and `ResultStore::insert_block` never moves an
  // entry to another block.
  const entries: ApsCommitment[] = []
  let nextBlock = fromBlock
  for (;;) {
    const page = await queryApsCommitments(aps, { account, fromBlock: nextBlock, toBlock })
    entries.push(...page.entries)
    const cursor = BigInt(page.next_block)
    if (cursor < nextBlock || (cursor === nextBlock && page.entries.length > 0)) {
      throw new InvalidResponseError(
        `Commitments page did not advance next_block: requested ${nextBlock}, got ${cursor}`,
      )
    }
    if (cursor > toBlock || page.entries.length < MAX_COMMITMENT_PAGE_ENTRIES) {
      return { entries, nextBlock: cursor }
    }
    nextBlock = cursor
  }
}

/**
 * The signed transaction inside `encryptedTx` and its signature. `undefined` when the enclave has no
 * finalized result for `keccak256(encryptedTx)` that this signer may read: the ciphertext is
 * unknown, its block has not finalized, the enclave refused it before it ran, or another address
 * signed it and no grant from that address covers it.
 */
export async function queryApsTransaction(
  aps: ApsQueryContext,
  encryptedTx: Hex.Hex,
): Promise<SignedApsTransaction | undefined> {
  const padded = apsTransaction(await queryAps(aps, apsQueryBody.transaction(encryptedTx)))
  return padded === null ? undefined : decodeApsTransactionAnswer(padded)
}

/**
 * The return data of a read-only call into `to` against finalized public state, through
 * `arc_privacySector_call`. The call runs from the fixed system address
 * `0x360000000000000000000000000000000000000c`, which no key signs for. AccessPolicy never treats
 * it as a subject, so it denies the call every `Restricted` function. Throws `InvalidHexError` for
 * a bad `to` or `data` before it sends, and `ApsCallError` with `{ Revert }` when the call
 * reverts. Other RPC errors pass through, such as `-32000` `execution halted: <reason>` for a call
 * that halts. The RPC node sees `to` and `data`, so when the calldata names you, as `balanceOf`
 * of your address does, use `queryApsCall`.
 */
export async function queryApsPublicCall(
  aps: ApsPublicQueryContext,
  to: Address.Address,
  data: Hex.Hex,
): Promise<Hex.Hex> {
  const request = { to: toAddress(to, 'ApsPublicCallRequest.to'), data: toHex(data, 'ApsPublicCallRequest.data') }
  try {
    return await requestApsCall(aps, request)
  } catch (error) {
    const revert = apsRpcRevertData(error)
    if (revert === undefined) throw error
    throw new ApsCallError(to, callSelector(request.data), { Revert: revert })
  }
}

/**
 * The filter of `queryApsPublicLogs`: the fields of an `ApsLogsFilter`, with `emitter` and topics
 * optional. A zero topic matches only zero, unlike in an `ApsLogsFilter`, so convert a private
 * filter with `apsPublicLogsFilter`.
 */
export type ApsPublicLogsFilter = {
  readonly fromBlock: bigint
  readonly toBlock: bigint
  readonly emitter?: Address.Address | undefined
  readonly topics?: readonly (Hex.Hex | null)[] | undefined
}

/** An EVM log carries at most four topics, so a filter that names more matches no log. */
const MAX_LOG_TOPICS = 4

/**
 * The public filter that matches what `filter` matches in a signed `Logs` query. A signed query
 * reads a zero `emitter` or topic as any value, so a zero `emitter` becomes `undefined` and each
 * zero topic `null`. Every other value is kept.
 */
export function apsPublicLogsFilter(filter: ApsLogsFilter): ApsPublicLogsFilter {
  const { fromBlock, toBlock, emitter, topics } = filter
  return {
    fromBlock,
    toBlock,
    emitter: isZeroHex(emitter) ? undefined : emitter,
    topics: topics.map((topic) => (isZeroHex(topic) ? null : topic)),
  }
}

function isZeroHex(value: Hex.Hex): boolean {
  return /^0x0+$/.test(value)
}

/**
 * The `Public` logs of finalized blocks `fromBlock..=toBlock` that `filter` matches, through
 * `arc_privacySector_getLogs`. The filter takes the field names of `queryApsLogs`, and each log is
 * an `ApsLog`, the shape `queryApsLogs` returns. No `emitter` matches any emitter, and a `null`
 * topic matches any value at its position. A zero topic matches only zero, as in `eth_getLogs`, so
 * a `Transfer` filter whose `from` topic is zero answers only mints. A signed `Logs` query reads
 * zero as any value, so pass an `ApsLogsFilter` through `apsPublicLogsFilter` first. A log must
 * carry at least as many topics as the filter names, so a trailing `null` is not the same as a
 * shorter list. The RPC node sees the filter, so when a topic names you, use `queryApsLogs`.
 *
 * Throws `InvalidApsPayloadError` before it sends for a filter the node would refuse every time: a
 * block outside `uint64`, a `fromBlock` after `toBlock`, a range of more than 1,024 blocks as sent,
 * more than four topics, or the zero address as `emitter`, which emits no log. Throws
 * `InvalidHexError` for a bad `emitter` or a topic that is not 32 bytes. A `toBlock` past the
 * node's head, or past the enclave's finalized tip, which can trail the head, fails with `-32602`:
 * retry once the block is final. An answer over 16 MiB also fails with `-32602`: split the range.
 * Throws `InvalidResponseError` for a log with a field it cannot read.
 */
export async function queryApsPublicLogs(aps: ApsPublicQueryContext, filter: ApsPublicLogsFilter): Promise<ApsLog[]> {
  const { fromBlock, toBlock, emitter, topics } = filter
  const range = { fromBlock: uint64Hex(fromBlock, 'fromBlock'), toBlock: uint64Hex(toBlock, 'toBlock') }
  if (fromBlock > toBlock) {
    throw new InvalidApsPayloadError(`fromBlock ${fromBlock} is after toBlock ${toBlock}`)
  }
  if (toBlock - fromBlock >= BigInt(MAX_LOG_RANGE_BLOCKS)) {
    throw new InvalidApsPayloadError(
      `block range spans ${toBlock - fromBlock + 1n} blocks, more than the ${MAX_LOG_RANGE_BLOCKS} a log query scans`,
    )
  }
  if (topics !== undefined && topics.length > MAX_LOG_TOPICS) {
    throw new InvalidApsPayloadError(
      `filter names ${topics.length} topics, more than the ${MAX_LOG_TOPICS} a log carries`,
    )
  }
  const address = emitter === undefined ? undefined : toAddress(emitter, 'emitter')
  if (address === ZERO_ADDRESS) {
    throw new InvalidApsPayloadError(
      'emitter is the zero address, which emits no log; leave it out to match any emitter',
    )
  }
  const logs = await requestApsLogs(aps, {
    ...range,
    ...(address === undefined ? {} : { address }),
    ...(topics === undefined
      ? {}
      : { topics: topics.map((topic) => (topic === null ? null : toBytes32(topic, 'topic'))) }),
  })
  return logs.map((log, i) => apsLogOfPublic(log, `${APS_RPC_METHODS.getLogs} log ${i}`))
}

function uint64Hex(value: bigint, what: string): Hex.Hex {
  if (value < 0n || value > MAX_UINT64) {
    throw new InvalidApsPayloadError(`${what} must fit in uint64, got ${value}`)
  }
  return Hex.fromNumber(value)
}

/**
 * A public log as an `ApsLog`: each field checked and in lowercase, with its block number and
 * submission index as numbers. Throws `InvalidResponseError` for a field it cannot read.
 */
function apsLogOfPublic(log: unknown, what: string): ApsLog {
  if (typeof log !== 'object' || log === null || Array.isArray(log)) {
    throw new InvalidResponseError(`${what} must be an object`)
  }
  const { address, topics, data, blockNumber, blockHash, source, submissionIndex, logIndex } = log as Partial<
    Record<keyof ApsPublicLog, unknown>
  >
  if (!Array.isArray(topics)) {
    throw new InvalidResponseError(`${what} topics must be an array`)
  }
  return {
    blockNumber: quantityNumber(blockNumber, `${what} blockNumber`),
    blockHash: answerHex(blockHash, `${what} blockHash`, 32),
    source: logSource(source, `${what} source`),
    submissionIndex: quantityNumber(submissionIndex, `${what} submissionIndex`),
    logIndex: answerHex(logIndex, `${what} logIndex`, 32),
    address: answerHex(address, `${what} address`, 20),
    topics: topics.map((topic, i) => answerHex(topic, `${what} topic ${i}`, 32)),
    data: answerHex(data, `${what} data`),
  }
}

/**
 * A log's `source`: `{ Transaction: commitment }` for a log of a transaction, or
 * `{ Message: messageId }` for a log of a MessageBridge delivery. Throws `InvalidResponseError` for
 * any other value.
 */
function logSource(source: unknown, what: string): ApsLogSource {
  const entries = typeof source === 'object' && source !== null ? Object.entries(source) : []
  if (entries.length === 1) {
    const [[kind, id]] = entries
    if (kind === 'Transaction') return { Transaction: answerHex(id, `${what} Transaction`, 32) }
    if (kind === 'Message') return { Message: answerHex(id, `${what} Message`, 32) }
  }
  throw new InvalidResponseError(`${what} must be { Transaction } or { Message }, got ${JSON.stringify(source)}`)
}

function quantityNumber(value: unknown, what: string): number {
  const quantity = parseQuantity(value, what)
  if (quantity > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new InvalidResponseError(`${what} is too large for a number, got ${quantity}`)
  }
  return Number(quantity)
}

/**
 * The runtime code of `account` at the latest finalized block, through `arc_privacySector_getCode`:
 * `0x` for an account without code. Throws `InvalidHexError` for a bad `account` before it sends.
 * The RPC node sees `account`, so check a recipient before you send to it with `queryApsCode`.
 */
export async function queryApsPublicCode(aps: ApsPublicQueryContext, account: Address.Address): Promise<Hex.Hex> {
  return requestApsCode(aps, toAddress(account, 'account'))
}

/**
 * What anyone may read of a finalized transaction's receipt: its block, block hash, submission
 * index, and `Public` logs, each an `ApsLog` with the transaction as its source. It has no signer,
 * gas, output, or status: only a transaction that ran to success has one. Copies of a ciphertext
 * repeat its commitment in other `TransactSubmitted` logs on Arc, so when a block holds several,
 * the copy that ran is the entry of the block's batch at `submissionIndex`.
 */
export type ApsPublicReceipt = {
  readonly commitment: Hex.Hex
  readonly blockNumber: number
  readonly blockHash: Hex.Hex
  readonly submissionIndex: number
  readonly logs: ApsLog[]
}

/**
 * The public receipt of the transaction with `commitment`, through
 * `arc_privacySector_getTransactionReceipt`: the receipt `queryApsReceipt` reads, with only the
 * `Public` logs, which `queryApsPublicLogs` also returns. Only a transaction that ran to success
 * and has a `Public` log has one, so `logs` is never empty.
 *
 * Returns `undefined` for every other transaction: unknown, pending, rejected, reverted, halted, or
 * succeeded without a `Public` log, such as an APS USDC transfer. It also returns `undefined` for a
 * receipt in a block past the node's head, until the head reaches it. So `undefined` is not a
 * pending signal, and polling until a receipt appears waits forever for most transactions: wait for
 * your own transaction with `waitForApsTransactionReceipt`. Neither answer is final, because the
 * enclave applies the policies AccessPolicy holds when it answers: a policy change can turn
 * `undefined` into a receipt, or a receipt back into `undefined`.
 *
 * Throws `InvalidHexError` for a `commitment` that is not 32 bytes before it sends, and
 * `InvalidResponseError` for an answer that is not a receipt of `commitment` with `status` `0x1`
 * and at least one log, each with the transaction as its source, in the receipt's block, and at its
 * submission index. The node sees `commitment`, so read your own receipt with `queryApsReceipt`.
 */
export async function queryApsPublicReceipt(
  aps: ApsPublicQueryContext,
  commitment: Hex.Hex,
): Promise<ApsPublicReceipt | undefined> {
  const asked = toBytes32(commitment, 'commitment')
  const receipt = await requestApsTransactionReceipt(aps, asked)
  if (receipt === null) return undefined
  const what = `${APS_RPC_METHODS.getTransactionReceipt} answer`
  if (receipt.status !== '0x1') throw new InvalidResponseError(`${what} status must be 0x1`)
  if (!Array.isArray(receipt.logs) || receipt.logs.length === 0) {
    throw new InvalidResponseError(`${what} must hold at least one log`)
  }
  if (answerHex(receipt.commitment, `${what} commitment`, 32) !== asked) {
    throw new InvalidResponseError(`${what} names another commitment`)
  }
  const read: ApsPublicReceipt = {
    commitment: asked,
    blockNumber: quantityNumber(receipt.blockNumber, `${what} blockNumber`),
    blockHash: answerHex(receipt.blockHash, `${what} blockHash`, 32),
    submissionIndex: quantityNumber(receipt.submissionIndex, `${what} submissionIndex`),
    logs: receipt.logs.map((log, i) => apsLogOfPublic(log, `${what} log ${i}`)),
  }
  // Every log of one transaction names it as the source, and its block and submission index.
  read.logs.forEach((log, i) => {
    if (!('Transaction' in log.source) || log.source.Transaction !== asked) {
      throw new InvalidResponseError(`${what} log ${i} has another source than the receipt's transaction`)
    }
    for (const field of ['blockNumber', 'blockHash', 'submissionIndex'] as const) {
      if (log[field] !== read[field]) {
        throw new InvalidResponseError(`${what} log ${i} has another ${field} than the receipt`)
      }
    }
  })
  return read
}

// One signed receipt query is resent until it is this old, which stays inside the freshness window.
const RECEIPT_QUERY_REUSE_SECS = BigInt(QUERY_FRESHNESS_PAST_SECS - 30)

// The codes of an outage that can clear before the wait's deadline.
export const TRANSIENT_RPC_ERROR_CODES: ReadonlySet<number> = new Set([
  APS_RPC_ERROR_CODES.ServiceUnavailable,
  APS_RPC_ERROR_CODES.ServiceOverloaded,
  APS_RPC_ERROR_CODES.RequestTimedOut,
  APS_RPC_ERROR_CODES.RequestFailed,
])

/** A query that a wait sends many times. */
type PolledQuery = {
  send(): Promise<ApsQueryResult>
  /** Whether the wait should prepare the query again when time remains before the deadline. */
  isAged(): boolean
  /** Whether the query has reached the enclave's freshness limit and must be re-signed before sending. */
  isExpired(): boolean
}

/**
 * Prepares `body` for polling. Without `aps.permit`, the query is signed and sealed once, and each
 * `send` resends that ciphertext until it is `RECEIPT_QUERY_REUSE_SECS` old. With `aps.permit`,
 * nothing is signed, so each `send` seals the query again and the query does not age.
 */
async function polledQuery(aps: ApsQueryContext, body: ApsQueryBody): Promise<PolledQuery> {
  const permit = apsPermitOf(aps)
  if (permit !== undefined) return { send: () => permit.query(body), isAged: () => false, isExpired: () => false }
  const sealed = await sealApsQuery(aps, body)
  return {
    send: async () => openApsQueryResult(sealed.resultKeyPair, await requestApsPrivateQuery(aps, sealed.ciphertext)),
    isAged: () => apsQueryTimestamp() - sealed.query.message.signedAt >= RECEIPT_QUERY_REUSE_SECS,
    isExpired: () => apsQueryTimestamp() - sealed.query.message.signedAt >= BigInt(QUERY_FRESHNESS_PAST_SECS),
  }
}

/** What `waitForApsTransactionReceipt` takes. */
export type ApsReceiptWaitOptions = WaitOptions & {
  /**
   * The `expiry` the transaction was signed with. With it, the wait stops with
   * `ApsTransactionExpiredError` once the transaction can no longer execute, instead of polling
   * until `timeoutMs`. The wait ignores it under a permit that does not list `Commitments`.
   */
  readonly expiry?: bigint | undefined
}

/**
 * Polls a `Receipt` query for `commitment` until the enclave answers with a receipt or `timeoutMs`
 * passes. An answer without a receipt counts as "not finalized yet". The enclave answers the same
 * for another signer's receipt that no grant covers and for a transaction it rejected before
 * running it, because it keeps no receipt for a rejected transaction.
 *
 * Without `expiry`, those cases poll until the timeout. With `expiry`, each poll without a receipt
 * also reads Arc's `finalized` block. Once that block's timestamp is past `expiry`, the enclave can
 * no longer run the transaction in a later block. The wait then checks with a `Commitments` query
 * for that block that the enclave has finalized it, reads the receipt once more, and throws
 * `ApsTransactionExpiredError` when there is still none. The transaction did not use its nonce.
 *
 * RPC errors `-32005`, `-32006`, `-32007`, and `-32603` also poll until the timeout. On `-32602`,
 * for example when the local clock is behind the enclave's, the wait signs a new query of the kind
 * that failed; a second `-32602` in a row from the same kind throws (only a successful read of that
 * kind clears the retry budget). Any other error throws at once, and so does an answer with the
 * receipt of another commitment, as `UnexpectedApsAnswerError`.
 *
 * One signed query is resent until it is 60 s old; then a new one is signed with a new result key.
 * A still-fresh query (under 90 s old) is reused for the last poll at `timeoutMs`, while a query
 * that has reached 90 s is always re-signed before sending. No new query is signed once `timeoutMs`
 * passes; each sleep is capped to the remaining time so one final poll runs at `timeoutMs`. The
 * `Commitments` query follows the same rule, and is signed only after a finalized block is past
 * `expiry`.
 *
 * With `aps.permit`, no query is signed: each poll is a permit query. The permit must list
 * `Receipt`, and a poll that the permit cannot send throws `ApsPermitError` at once. A permit that
 * does not list `Commitments` cannot check `expiry`, so the wait then polls until the timeout, as
 * it does without `expiry`. After one `-32602` the wait polls again for that kind, and a second
 * `-32602` in a row from the same kind throws. An enclave that does not serve permit queries answers
 * `-32601`, so the wait throws at once.
 */
export async function waitForApsTransactionReceipt(
  aps: ApsQueryContext,
  commitment: Hex.Hex,
  options: ApsReceiptWaitOptions = {},
): Promise<ApsTransactionReceipt> {
  assertWaitOptions(options)
  const { timeoutMs = DEFAULT_WAIT_TIMEOUT_MS, intervalMs = 1_000, signal } = options
  throwIfAborted(signal)
  // The expiry check needs a `Commitments` query, which a permit sends only when it lists the kind.
  const expiry = aps.permit?.allows(ApsQueryKind.Commitments) === false ? undefined : options.expiry
  const deadline = Date.now() + timeoutMs
  const body = apsQueryBody.receipt(commitment)
  const shouldResign = (query: PolledQuery) =>
    query.isExpired() || (query.isAged() && deadline - Date.now() > intervalMs)
  let lastErrorCode: number | undefined
  const timedOut = () =>
    new WaitTimeoutError(
      `Timed out after ${timeoutMs}ms waiting for the APS receipt of ${commitment}; ` +
        (lastErrorCode === undefined
          ? 'the enclave still has no receipt the signer may read'
          : `the last request failed with RPC error ${lastErrorCode}`),
    )
  type PollSlot = { query: PolledQuery | undefined; resign: boolean; invalidRetryUsed: boolean }
  const receiptSlot: PollSlot = { query: await polledQuery(aps, body), resign: false, invalidRetryUsed: false }
  const commitmentsSlot: PollSlot = { query: undefined, resign: false, invalidRetryUsed: false }
  let activeSlot: PollSlot | undefined
  const takeActiveSlot = (): PollSlot | undefined => {
    const slot = activeSlot
    activeSlot = undefined
    return slot
  }
  const sendSlot = async (slot: PollSlot, queryBody: ApsQueryBody): Promise<ApsQueryResult> => {
    if (slot.query === undefined || slot.resign || shouldResign(slot.query)) {
      if (Date.now() >= deadline) throw timedOut()
      slot.query = await polledQuery(aps, queryBody)
      slot.resign = false
      throwIfAborted(signal)
    }
    activeSlot = slot
    const answer = await slot.query.send()
    activeSlot = undefined
    slot.invalidRetryUsed = false
    return answer
  }
  const readReceipt = async () => receiptOf(commitment, await sendSlot(receiptSlot, body))
  let pastExpiry: bigint | undefined
  // The finalized Arc block past `expiry`, once the enclave has finalized it too.
  const enclaveBlockPastExpiry = async (signedExpiry: bigint): Promise<bigint | undefined> => {
    pastExpiry ??= await finalizedArcBlockPastExpiry(aps, signedExpiry)
    throwIfAborted(signal)
    if (pastExpiry === undefined) return undefined
    const page = apsCommitments(await sendSlot(commitmentsSlot, apsQueryBody.commitments(pastExpiry, pastExpiry)))
    throwIfAborted(signal)
    return BigInt(page.next_block) > pastExpiry ? pastExpiry : undefined
  }
  for (;;) {
    throwIfAborted(signal)
    activeSlot = undefined
    try {
      const receipt = await readReceipt()
      throwIfAborted(signal)
      if (receipt !== null) return receipt
      const expiredAt = expiry === undefined ? undefined : await enclaveBlockPastExpiry(expiry)
      if (expiry !== undefined && expiredAt !== undefined) {
        // The enclave can finalize the transaction's block between the first read and the
        // `Commitments` answer.
        const last = await readReceipt()
        throwIfAborted(signal)
        if (last !== null) return last
        throw new ApsTransactionExpiredError(commitment, expiry, expiredAt)
      }
      lastErrorCode = undefined
    } catch (error) {
      throwIfAborted(signal)
      const failedSlot = takeActiveSlot()
      const code = apsRpcErrorCode(error)
      if (code === APS_RPC_ERROR_CODES.InvalidRequest && failedSlot !== undefined && !failedSlot.invalidRetryUsed) {
        failedSlot.resign = true
        failedSlot.invalidRetryUsed = true
      } else if (code === undefined || !TRANSIENT_RPC_ERROR_CODES.has(code)) {
        throw error
      }
      lastErrorCode = code
    }
    await sleepUntilNextPoll(deadline, intervalMs, timedOut, signal)
  }
}

// The number of Arc's finalized block when its timestamp is past `expiry`.
async function finalizedArcBlockPastExpiry(
  aps: Pick<ApsQueryContext, 'transport'>,
  expiry: bigint,
): Promise<bigint | undefined> {
  const block = await aps.transport.request({ method: 'eth_getBlockByNumber', params: ['finalized', false] })
  if (block === null || typeof block !== 'object') {
    throw new InvalidResponseError(`eth_getBlockByNumber("finalized") returned ${JSON.stringify(block)}`)
  }
  const { number, timestamp } = block as { number?: unknown; timestamp?: unknown }
  if (parseQuantity(timestamp, 'finalized block timestamp') <= expiry) return undefined
  return parseQuantity(number, 'finalized block number')
}
