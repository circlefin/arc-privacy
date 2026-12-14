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

// Accessors over the APS answer types. The Rust enums are externally tagged, so a variant that
// carries data is a single-key object and a unit variant, such as `Unauthorized`, is a bare string.
// Each accessor narrows once and throws `UnexpectedApsAnswerError`, naming the variant that
// arrived, when it is not the one expected.

import type { Hex } from 'ox'

import {
  ApsBlockReceiptsRejectedError,
  ApsExecutionError,
  ApsLogsRejectedError,
  ApsUnauthorizedError,
  UnexpectedApsAnswerError,
} from './errors'
import type {
  ApsBlockReceiptsResult,
  ApsCallResult,
  ApsCommitmentPage,
  ApsLog,
  ApsLogsRejection,
  ApsLogsResult,
  ApsQueryResult,
  ApsReceiptExecutionResult,
  ApsTransactionReceipt,
} from './generated'
import type { SubmitApsTransactionResult } from './transaction'

function tagOf(
  value: ApsQueryResult | ApsReceiptExecutionResult | ApsCallResult | ApsLogsResult | ApsBlockReceiptsResult,
): string {
  // A unit variant, such as `Unauthorized`, is a bare string in JSON.
  return typeof value === 'string' ? value : (Object.keys(value)[0] ?? 'unknown')
}

function unwrap<T>(value: T | undefined, expected: string, actual: string): T {
  if (value === undefined) throw new UnexpectedApsAnswerError(expected, actual)
  return value
}

/**
 * The receipt inside a `TransactionReceipt` answer, or `null` when the enclave has no receipt the
 * querier may read: unknown, pending, skipped, rejected before execution, or another signer's that
 * no grant covers. The enclave keeps a receipt only for a transaction it executed.
 */
export function apsTransactionReceipt(answer: ApsQueryResult): ApsTransactionReceipt | null {
  const receipt = typeof answer === 'object' && 'TransactionReceipt' in answer ? answer.TransactionReceipt : undefined
  const read = unwrap(receipt, 'TransactionReceipt', tagOf(answer))
  if (read !== null) assertExecutionResult(read)
  return read
}

/** The matched block answer with grants used to authorize returned receipts. */
export type ApsBlockReceiptsMatch = Extract<ApsBlockReceiptsResult, { Matched: unknown }>['Matched']

/** The block receipt outcome, or `null` when the requested block has not finalized. */
export function apsBlockReceiptsResult(answer: ApsQueryResult): ApsBlockReceiptsResult | null {
  const result = typeof answer === 'object' && 'BlockReceipts' in answer ? answer.BlockReceipts : undefined
  return unwrap(result, 'BlockReceipts', tagOf(answer))
}

/** The complete matched answer, or `null`. Throws `ApsBlockReceiptsRejectedError` for a rejected query. */
export function apsBlockReceipts(answer: ApsQueryResult): ApsBlockReceiptsMatch | null {
  const result = apsBlockReceiptsResult(answer)
  if (result === null) return null
  if ('Rejected' in result) throw new ApsBlockReceiptsRejectedError(result.Rejected)
  const matched = unwrap(result.Matched, 'Matched', tagOf(result))
  if (!Array.isArray(matched?.grants)) throw new UnexpectedApsAnswerError('grants array', tagOf(result))
  for (const receipt of matched.receipts) assertExecutionResult(receipt)
  return matched
}

const EXECUTION_TAGS = ['Success', 'Revert', 'Halt']

// The generated type cannot stop an older enclave that sends `Executed` or `Rejected` in place of
// `result`. Check the shape here, so that a reader does not fail later on a missing field.
function assertExecutionResult(receipt: ApsTransactionReceipt): void {
  const result: unknown = (receipt as { result?: unknown }).result
  if (typeof result !== 'object' || result === null) {
    const arrived = ['Executed', 'Rejected'].find((key) => key in receipt) ?? 'unknown'
    throw new UnexpectedApsAnswerError('receipt result', arrived)
  }
  const keys = Object.keys(result)
  if (keys.length !== 1 || !EXECUTION_TAGS.includes(keys[0])) {
    throw new UnexpectedApsAnswerError('receipt result', keys[0] ?? 'unknown')
  }
}

/**
 * The private nonce inside a `Nonce` answer. Throws `ApsUnauthorizedError` when the enclave refused
 * to read another account's nonce for the signer.
 */
export function apsNonce(answer: ApsQueryResult): number {
  if (answer === 'Unauthorized') throw new ApsUnauthorizedError('Nonce')
  const nonce = typeof answer === 'object' && 'Nonce' in answer ? answer.Nonce : undefined
  return unwrap(nonce, 'Nonce', tagOf(answer))
}

/**
 * The outcome inside a `Call` answer: return data, revert data, a halt reason, or why the EVM
 * refused the call. Throws `ApsUnauthorizedError` when the enclave refused a call through a grantor.
 */
export function apsCallResult(answer: ApsQueryResult): ApsCallResult {
  if (answer === 'Unauthorized') throw new ApsUnauthorizedError('Call')
  const result = typeof answer === 'object' && 'Call' in answer ? answer.Call : undefined
  return unwrap(result, 'Call', tagOf(answer))
}

/** The outcome inside a `Logs` answer: the logs that matched, or why the enclave refused the filter. */
export function apsLogsResult(answer: ApsQueryResult): ApsLogsResult {
  const result = typeof answer === 'object' && 'Logs' in answer ? answer.Logs : undefined
  const read = unwrap(result, 'Logs', tagOf(answer))
  if ('Matched' in read) {
    const matched = read.Matched
    if (!Array.isArray(matched?.logs)) throw new UnexpectedApsAnswerError('logs array', tagOf(read))
    if (matched.grants !== null && !Array.isArray(matched.grants)) {
      throw new UnexpectedApsAnswerError('grants array or null', tagOf(read))
    }
  }
  return read
}

/**
 * The finalized logs inside a `Logs` answer. A log the signer may not read is left out. Throws
 * `ApsLogsRejectedError`, with the reason, when the enclave refused the filter.
 */
export function apsLogs(answer: ApsQueryResult): ApsLog[] {
  const result = apsLogsResult(answer)
  if ('Rejected' in result) throw new ApsLogsRejectedError(result.Rejected)
  return unwrap(result.Matched, 'Matched', tagOf(result)).logs
}

/**
 * Why the enclave refused a `Logs` filter: a range that is too wide, or an answer that is too large.
 * Throws if the logs matched instead.
 */
export function apsLogsRejection(result: ApsLogsResult): ApsLogsRejection {
  const rejected = 'Rejected' in result ? result.Rejected : undefined
  return unwrap(rejected, 'Rejected', tagOf(result))
}

/** The runtime code inside a `Code` answer: `0x` for an account without code. */
export function apsCode(answer: ApsQueryResult): Hex.Hex {
  const code = typeof answer === 'object' && 'Code' in answer ? answer.Code : undefined
  return unwrap(code, 'Code', tagOf(answer))
}

/**
 * The page inside a `Commitments` answer: the account's commitments in block order, with each block's
 * transactions in batch order. Ask again from `next_block`. Stop when `next_block` is past the
 * query's `toBlock`, or when the page has fewer than `MAX_COMMITMENT_PAGE_ENTRIES` entries, because
 * the enclave then read to its finalized tip. Throws `ApsUnauthorizedError` when no grant lets the
 * signer read another account's history.
 * Each page includes its applicable grant conditions. Use these conditions to check the authorized
 * block ranges.
 * Throws `UnexpectedApsAnswerError` when the page has no grants array.
 */
export function apsCommitments(answer: ApsQueryResult): ApsCommitmentPage {
  if (answer === 'Unauthorized') throw new ApsUnauthorizedError('Commitments')
  const page = typeof answer === 'object' && 'Commitments' in answer ? answer.Commitments : undefined
  const read = unwrap(page, 'Commitments', tagOf(answer))
  if (!Array.isArray(read?.grants)) throw new UnexpectedApsAnswerError('grants array', tagOf(answer))
  return read
}

/**
 * The padded signed transaction wire inside a `Transaction` answer. `null` when the enclave has no
 * finalized result for the ciphertext that this signer may read: the ciphertext is unknown, its
 * block has not finalized, the enclave refused it before it ran, or another address signed it and
 * no grant from that address covers it. Decode the wire with `decodeApsTransactionAnswer`.
 */
export function apsTransaction(answer: ApsQueryResult): Hex.Hex | null {
  const wire = typeof answer === 'object' && 'Transaction' in answer ? answer.Transaction : undefined
  return unwrap(wire, 'Transaction', tagOf(answer))
}

/**
 * The EVM outcome in a receipt's `result`: a success, a revert, or a halt. `apsTransactionReceipt`
 * checks the shape of `result` before it returns a receipt.
 */
export function apsExecuted(receipt: ApsTransactionReceipt): ApsReceiptExecutionResult {
  return receipt.result
}

/** Whether an executed transaction or a private call succeeded. */
export function isSuccess(result: ApsReceiptExecutionResult | ApsCallResult): boolean {
  return 'Success' in result
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** The `Success` variant of `ApsReceiptExecutionResult`. */
export type ApsExecutionSuccess = Extract<ApsReceiptExecutionResult, { Success: unknown }>

/** An `ApsTransactionReceipt` whose `result` is narrowed to `ApsExecutionSuccess`. */
export type SuccessfulApsTransactionReceipt = Omit<ApsTransactionReceipt, 'result'> & {
  result: ApsExecutionSuccess
}

/** A `SubmitApsTransactionResult` whose `receipt.result` is narrowed to `ApsExecutionSuccess`. */
export type SuccessfulSubmitApsTransactionResult = Omit<SubmitApsTransactionResult, 'receipt'> & {
  readonly receipt: SuccessfulApsTransactionReceipt
}

/**
 * Returns `result` narrowed to its `Success` shape, or throws `ApsExecutionError` if the APS
 * execution reverted or halted. When given a receipt or submission, `ApsExecutionError` carries it
 * on its non-enumerable `receipt` and `submission` fields.
 */
export function assertApsSuccess(result: ApsReceiptExecutionResult): ApsExecutionSuccess
export function assertApsSuccess<T extends ApsTransactionReceipt>(
  result: T,
): Omit<T, 'result'> & { result: ApsExecutionSuccess }
export function assertApsSuccess<T extends SubmitApsTransactionResult>(
  result: T,
): Omit<T, 'receipt'> & { readonly receipt: Omit<T['receipt'], 'result'> & { result: ApsExecutionSuccess } }
export function assertApsSuccess(
  result: ApsReceiptExecutionResult | ApsTransactionReceipt | SubmitApsTransactionResult,
): ApsExecutionSuccess | SuccessfulApsTransactionReceipt | SuccessfulSubmitApsTransactionResult
export function assertApsSuccess(
  result: ApsReceiptExecutionResult | ApsTransactionReceipt | SubmitApsTransactionResult,
): unknown {
  if (!isObject(result)) {
    throw new UnexpectedApsAnswerError('receipt result', result === null ? 'null' : typeof result)
  }
  let executed: unknown
  let receipt: ApsTransactionReceipt | undefined
  let submission: SubmitApsTransactionResult | undefined
  if ('receipt' in result && isObject(result.receipt)) {
    submission = result
    receipt = submission.receipt
    executed = receipt.result
  } else if ('result' in result && isObject(result.result)) {
    receipt = result
    executed = receipt.result
  } else {
    executed = result
  }
  if (!isObject(executed)) {
    throw new UnexpectedApsAnswerError('receipt result', executed === null ? 'null' : typeof executed)
  }
  if (!isSuccess(executed as ApsReceiptExecutionResult)) {
    throw new ApsExecutionError(executed as ApsReceiptExecutionResult, { receipt, submission })
  }
  return result
}

/**
 * The returned bytes of a successful call. Throws `ApsExecutionError` on a revert or a halt, and
 * `UnexpectedApsAnswerError` on a creation.
 */
export function apsReturnData(result: ApsReceiptExecutionResult): Hex.Hex {
  const { output } = assertApsSuccess(result).Success
  return unwrap('Call' in output ? output.Call : undefined, 'Call output', 'Create output')
}

/** Gas limit Arc charged for this submission and logged in `TransactSubmitted`, reported as `gasSpent`. */
export function apsGasSpent(result: ApsReceiptExecutionResult): number {
  if ('Success' in result) return result.Success.gas.gasSpent
  if ('Revert' in result) return result.Revert.gas.gasSpent
  return result.Halt.gas.gasSpent
}
