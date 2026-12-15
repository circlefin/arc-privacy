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

import type { Address, Hex } from 'ox'

import { InvalidResponseError } from './errors'
import type { ApsPublicCallRequest, ApsPublicLog, ApsPublicLogFilter, ApsPublicTransactionReceipt } from './generated'
import { isHexBytes } from './utils'

/**
 * The EIP-1193 `request` function every RPC call goes through: the APS methods, `eth_chainId`,
 * `eth_call`, `eth_getTransactionReceipt`, and `eth_getBlockByNumber` with the `finalized` tag. A
 * viem client fits as is. With ethers, wrap the provider:
 * `{ request: ({ method, params }) => provider.send(method, params ?? []) }`.
 */
export interface ApsTransport {
  request(args: { method: string; params?: readonly unknown[] | undefined }): Promise<unknown>
}

/**
 * The JSON-RPC methods an Arc node serves for the Privacy Sector: the private and permit queries,
 * which carry a query sealed to the enclave, and the public `call`, `getLogs`, `getCode`, and
 * `getTransactionReceipt`, which read finalized public state like their `eth_*` counterparts.
 */
export const APS_RPC_METHODS = {
  getPublicKey: 'arc_privacySector_getPublicKey',
  privateQuery: 'arc_privacySector_privateQuery',
  /** A query sent under a signed `ApsPermit`. */
  permitQuery: 'arc_privacySector_permitQuery',
  call: 'arc_privacySector_call',
  getLogs: 'arc_privacySector_getLogs',
  getCode: 'arc_privacySector_getCode',
  getTransactionReceipt: 'arc_privacySector_getTransactionReceipt',
} as const

/**
 * The JSON-RPC error codes the `arc_privacySector_*` methods answer with. A receipt with nothing to
 * read is not an error: a signed receipt query answers `{ TransactionReceipt: null }`, and
 * `arc_privacySector_getTransactionReceipt` answers `null` for a transaction without a `Public` log.
 * Neither is a transaction query with no transaction the signer may read, as its signer or through
 * a grant: it answers `{ Transaction: null }`. Nor is a nonce or commitments query for another
 * account, or a call through a grantor, that no grant authorizes: it answers `"Unauthorized"`. Nor
 * is a `Logs` filter the enclave refuses: it answers `{ Logs: { Rejected: ... } }`.
 */
export const APS_RPC_ERROR_CODES = {
  /** The enclave sidecar is unreachable, or the enclave has not restored its store yet. */
  ServiceUnavailable: -32005,
  ServiceOverloaded: -32006,
  /** The request ran past the enclave sidecar's deadline or the node's own deadline for it. */
  RequestTimedOut: -32007,
  /**
   * The request is invalid, or its answer is too large. A private or permit query cannot be opened
   * or decoded, is outside the freshness window, is too large, or is a `Logs` or `Commitments` query
   * whose `fromBlock` is after its `toBlock`. A permit query also gets it when its permit does not
   * list the query kind, is signed more than 30 s ahead, or has expired. A public request has
   * malformed or too large params, such as calldata over the size limit, more than four topics, a
   * reversed block range, or a block other than `latest`, `safe`, or `finalized`, and a public
   * logs answer can be too large. Only one public refusal clears by itself: a logs range that ends
   * past the node's head or past the enclave's finalized tip, which can be retried once the block
   * is final.
   */
  InvalidRequest: -32602,
  /** Any other failure of the node or the enclave sidecar. */
  RequestFailed: -32603,
  /**
   * The enclave does not serve the method, or the node does not: its `arc_privacySector` RPC is
   * off, or the release predates the method, and the node answers `Method not found`.
   */
  MethodNotServed: -32601,
  /** `arc_privacySector_call` reverted, as `eth_call` reports it. The error's `data` holds the revert data. */
  ExecutionReverted: 3,
  /** `arc_privacySector_call` halted, or the EVM refused to run it. The message holds the reason. */
  ExecutionFailed: -32000,
} as const

/**
 * Sends a sealed query to `arc_privacySector_privateQuery` and returns the answer, sealed to the
 * query's result key.
 */
export async function requestApsPrivateQuery(
  aps: { readonly transport: ApsTransport },
  ciphertext: Hex.Hex,
): Promise<Hex.Hex> {
  const answer = await aps.transport.request({ method: APS_RPC_METHODS.privateQuery, params: [ciphertext] })
  return hexAnswer(answer, APS_RPC_METHODS.privateQuery)
}

/**
 * Sends a sealed permit query to `arc_privacySector_permitQuery` and returns the answer, sealed to
 * the permit's result key. A node whose enclave does not serve permit queries answers `-32601`.
 */
export async function requestApsPermitQuery(
  aps: { readonly transport: ApsTransport },
  ciphertext: Hex.Hex,
): Promise<Hex.Hex> {
  const answer = await aps.transport.request({ method: APS_RPC_METHODS.permitQuery, params: [ciphertext] })
  return hexAnswer(answer, APS_RPC_METHODS.permitQuery)
}

/**
 * Sends `request` to `arc_privacySector_call` and returns the return data. It sends no block, so the
 * enclave answers from its finalized tip. Throws `InvalidResponseError` if the answer is not hex. RPC
 * errors pass through as the transport throws them: a revert is error `3`, whose revert data
 * `apsRpcRevertData` reads, a halt is error `-32000` `execution halted: <reason>`, and a call the
 * EVM refuses to run is error `-32000` `call rejected: <reason>`.
 */
export async function requestApsCall(
  aps: { readonly transport: ApsTransport },
  request: ApsPublicCallRequest,
): Promise<Hex.Hex> {
  const answer = await aps.transport.request({ method: APS_RPC_METHODS.call, params: [request] })
  return hexAnswer(answer, APS_RPC_METHODS.call)
}

/**
 * Sends `filter` to `arc_privacySector_getLogs` and returns the logs. Throws `InvalidResponseError`
 * if the answer is not an array; the logs in it are unchecked. RPC errors pass through as the
 * transport throws them.
 */
export async function requestApsLogs(
  aps: { readonly transport: ApsTransport },
  filter: ApsPublicLogFilter,
): Promise<ApsPublicLog[]> {
  const answer = await aps.transport.request({ method: APS_RPC_METHODS.getLogs, params: [filter] })
  if (!Array.isArray(answer)) {
    throw new InvalidResponseError(`${APS_RPC_METHODS.getLogs} answer must be an array, got ${describeAnswer(answer)}`)
  }
  return answer as ApsPublicLog[]
}

/**
 * Sends `address` to `arc_privacySector_getCode` and returns the runtime code: `0x` for an account
 * without code. It sends no block, so the enclave answers from its finalized tip. Throws
 * `InvalidResponseError` if the answer is not hex. RPC errors pass through as the transport throws
 * them.
 */
export async function requestApsCode(
  aps: { readonly transport: ApsTransport },
  address: Address.Address,
): Promise<Hex.Hex> {
  const answer = await aps.transport.request({ method: APS_RPC_METHODS.getCode, params: [address] })
  return hexAnswer(answer, APS_RPC_METHODS.getCode)
}

/**
 * Sends `commitment` to `arc_privacySector_getTransactionReceipt` and returns the public receipt,
 * or `null` when there is none, which is not a pending signal (see `queryApsPublicReceipt`). Throws
 * `InvalidResponseError` if the answer is neither `null` nor an object; the fields in it are
 * unchecked. RPC errors pass through as the transport throws them.
 */
export async function requestApsTransactionReceipt(
  aps: { readonly transport: ApsTransport },
  commitment: Hex.Hex,
): Promise<ApsPublicTransactionReceipt | null> {
  const method = APS_RPC_METHODS.getTransactionReceipt
  const answer = await aps.transport.request({ method, params: [commitment] })
  if (answer !== null && (typeof answer !== 'object' || Array.isArray(answer))) {
    throw new InvalidResponseError(`${method} answer must be an object or null, got ${describeAnswer(answer)}`)
  }
  return answer as ApsPublicTransactionReceipt | null
}

function hexAnswer(answer: unknown, method: string): Hex.Hex {
  if (!isHexBytes(answer)) {
    throw new InvalidResponseError(
      `${method} answer must be 0x-prefixed hex of whole bytes, got ${describeAnswer(answer)}`,
    )
  }
  return answer.toLowerCase() as Hex.Hex
}

function describeAnswer(answer: unknown): string {
  if (answer === null) return 'null'
  return Array.isArray(answer) ? 'an array' : typeof answer
}

const JSON_RPC_MIN_CODE = -32768
const JSON_RPC_MAX_CODE = -32000

/**
 * Every object in `error` and the errors it wraps: viem's `cause` chain, and the `error` and
 * `info.error` fields of an ethers error.
 */
function* errorChain(error: unknown): Generator<Record<string, unknown>> {
  const seen = new Set<object>()
  const pending: unknown[] = [error]
  while (pending.length > 0) {
    const current = pending.shift()
    if (typeof current !== 'object' || current === null || seen.has(current)) continue
    seen.add(current)
    const fields = current as Record<string, unknown>
    yield fields
    const { cause, error: inner, info } = fields
    pending.push(cause, inner)
    if (typeof info === 'object' && info !== null) pending.push((info as Record<string, unknown>).error)
  }
}

/**
 * The JSON-RPC error code inside `error`, or `undefined`. Finds it in a raw EIP-1193 error, in
 * viem's `cause` chain, and in the `error` and `info.error` fields of an ethers error. Only codes in
 * the range JSON-RPC reserves, and `ExecutionReverted`, count, so a library's own codes do not hide
 * the node's.
 */
export function apsRpcErrorCode(error: unknown): number | undefined {
  for (const { code } of errorChain(error)) {
    if (typeof code === 'number' && isNodeErrorCode(code)) return code
  }
  return undefined
}

/**
 * The revert data inside `error`, or `undefined`: the hex `data` of the JSON-RPC error `3` that
 * `arc_privacySector_call` answers for a reverted call. Searches `error` as `apsRpcErrorCode` does.
 */
export function apsRpcRevertData(error: unknown): Hex.Hex | undefined {
  for (const { code, data } of errorChain(error)) {
    if (code === APS_RPC_ERROR_CODES.ExecutionReverted && isHexBytes(data)) return data.toLowerCase() as Hex.Hex
  }
  return undefined
}

function isNodeErrorCode(code: number): boolean {
  return (code >= JSON_RPC_MIN_CODE && code <= JSON_RPC_MAX_CODE) || code === APS_RPC_ERROR_CODES.ExecutionReverted
}
