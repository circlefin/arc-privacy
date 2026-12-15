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

import {
  ApsQueryKind,
  type ApsBlockReceiptsRejection,
  type ApsCallResult,
  type ApsLogsRejection,
  type ApsReceiptExecutionResult,
  type ApsTransactionReceipt,
} from './generated'
import type { SubmitApsTransactionResult } from './transaction'

/**
 * The base class of every error this package throws. An error from the caller's `transport`,
 * `sign`, or `send` passes through unchanged, except inside `sendApsTransaction` and
 * `submitApsTransaction`, which wrap every failure from `send` on in `ApsSubmissionError`. For
 * `submitApsTransaction`, that includes the wait for the APS receipt.
 */
export class ArcPrivacyError extends Error {
  override name = 'ArcPrivacyError'
}

/** A node, a wallet, the enclave, or a contract returned a value this package cannot read. */
export class InvalidResponseError extends ArcPrivacyError {
  override name = 'InvalidResponseError'
}

/** An EIP-1193 wallet has no account, or does not list the requested address. */
export class InvalidWalletError extends ArcPrivacyError {
  override name = 'InvalidWalletError'
}

/** The arguments of a contract call do not match the function's inputs. */
export class InvalidContractCallError extends ArcPrivacyError {
  override name = 'InvalidContractCallError'
}

/**
 * A field of an APS transaction or query does not fit its EIP-712 type, or holds a value the
 * enclave would reject before the transaction runs: a target of `address(0)`, a nonce of
 * `2^64 - 1`, or an `expiry` that is not after the local clock.
 */
export class InvalidApsPayloadError extends ArcPrivacyError {
  override name = 'InvalidApsPayloadError'
}

/** Payload sizes given to a context or read from GasTiers are not an object of uint32 numbers. */
export class InvalidPayloadSizesError extends ArcPrivacyError {
  override name = 'InvalidPayloadSizesError'
}

/** A ciphertext is too short, or does not open with the key and labels given. */
export class ApsDecryptionError extends ArcPrivacyError {
  override name = 'ApsDecryptionError'
}

/**
 * The signature `sign` returned recovers an address other than the context's `address`: the signer
 * is another account, or it signed for another domain or chain. Also thrown for a permit that an
 * account other than the context's `address` signed, and when another account signs the `refresh`
 * of a permit. `expected` is then the permit's signer.
 */
export class SignerMismatchError extends ArcPrivacyError {
  override name = 'SignerMismatchError'

  constructor(
    readonly expected: Address.Address,
    readonly recovered: Address.Address,
  ) {
    super('the APS signature recovers an address other than the context address')
  }
}

/** A value that must be `0x`-prefixed hex of whole bytes, of a fixed size, or an address is not. */
export class InvalidHexError extends ArcPrivacyError {
  override name = 'InvalidHexError'
}

/**
 * `defineApsChain` got a chain ID, name, address, or key it cannot use, or `createApsContext` or
 * `createApsWallet` found the transport or wallet on another chain.
 */
export class InvalidChainError extends ArcPrivacyError {
  override name = 'InvalidChainError'
}

/** An enclave public key is not non-empty byte-aligned hex, or not an X-Wing public key. */
export class InvalidEnclavePublicKeyError extends ArcPrivacyError {
  override name = 'InvalidEnclavePublicKeyError'
}

/** The chain pins no enclave public key, and no transport was given to fetch one. */
export class MissingEnclavePublicKeyError extends ArcPrivacyError {
  override name = 'MissingEnclavePublicKeyError'
}

/** The enclave public key the RPC returned differs from the key pinned on the chain. */
export class EnclavePublicKeyMismatchError extends ArcPrivacyError {
  override name = 'EnclavePublicKeyMismatchError'

  constructor(
    readonly pinned: Hex.Hex,
    readonly fetched: Hex.Hex,
  ) {
    super(
      'the enclave public key from arc_privacySector_getPublicKey differs from the key pinned on the chain; ' +
        'the RPC endpoint may not be trustworthy, or the pinned key is out of date',
    )
  }
}

/** A signer's output is not a valid 65-byte `r || s || v` secp256k1 signature. */
export class InvalidSignatureError extends ArcPrivacyError {
  override name = 'InvalidSignatureError'
}

/** What an `Unauthorized` answer can mean, per query kind. */
const UNAUTHORIZED_CAUSES = {
  Nonce:
    'no grant from the account covers its nonce for the signer, or the query was signed for another chain, so the enclave recovered another signer',
  Call: 'the called function is not Restricted or not queryable, the grantor is the signer or not one of its subjects, no grant from the grantor covers it, or the query was signed for another chain, so the enclave recovered another signer',
  Commitments:
    'no grant from the account covers its commitment history for the signer, or the query was signed for another chain, so the enclave recovered another signer',
} as const

/**
 * The enclave refused a nonce or commitment history query for another account, or a call through a
 * grantor: no grant lets the signer read it. The answer is sealed like any other, so the node that
 * relays it cannot read it, though its length can show that it is short.
 */
export class ApsUnauthorizedError extends ArcPrivacyError {
  override name = 'ApsUnauthorizedError'

  constructor(readonly query: 'Nonce' | 'Call' | 'Commitments') {
    super(`APS ${query} query is not authorized: ${UNAUTHORIZED_CAUSES[query]}`)
  }
}

/** What each `Logs` rejection means, and what to change before the next query. */
const LOGS_REJECTION_CAUSES: Record<ApsLogsRejection, string> = {
  RangeTooWide: 'the signed range spans more than 1,024 blocks; send a narrower range',
  AnswerTooLarge:
    'the logs the signer may read serialize to more than 16 MiB; send a narrower range or filter on an address',
}

/**
 * The enclave refused a `Logs` filter, for the reason in `rejection`. The answer is sealed like any
 * other, so the node that relays it cannot read it, though its length can show that it is short.
 */
export class ApsLogsRejectedError extends ArcPrivacyError {
  override name = 'ApsLogsRejectedError'

  constructor(readonly rejection: ApsLogsRejection) {
    super(`APS Logs query was rejected (${rejection}): ${LOGS_REJECTION_CAUSES[rejection]}`)
  }
}

/** The enclave refused a block receipt query because its answer exceeded its byte limit. */
export class ApsBlockReceiptsRejectedError extends ArcPrivacyError {
  override name = 'ApsBlockReceiptsRejectedError'

  constructor(readonly rejection: ApsBlockReceiptsRejection) {
    super(`APS BlockReceipts query was rejected (${rejection}): the block answer exceeds its byte limit`)
  }
}

/** Why a permit did not send a query, or did not refresh. */
export type ApsPermitErrorReason = 'KindNotPermitted' | 'Expired' | 'Discarded'

const PERMIT_ERROR_CAUSES: Record<ApsPermitErrorReason, string> = {
  KindNotPermitted:
    'the permit does not list this kind; sign a permit that lists it, or send the query through a context without a permit',
  Expired:
    'the permit has expired by the local clock, or expires too soon for this call; refresh it, or sign a new permit',
  Discarded: 'the permit was discarded; sign a new permit',
}

/**
 * A permit did not send a query of `kind`, for the reason in `reason`. Nothing was sent, and the
 * query was not signed in place of the permit. `kind` is `undefined` when `createApsPermit` or
 * `refresh` threw the error.
 */
export class ApsPermitError extends ArcPrivacyError {
  override name = 'ApsPermitError'

  constructor(
    readonly reason: ApsPermitErrorReason,
    readonly kind?: ApsQueryKind | undefined,
    action = 'APS permit was not refreshed',
  ) {
    const what = kind === undefined ? action : `APS ${ApsQueryKind[kind]} query was not sent under the permit`
    const cause =
      reason === 'KindNotPermitted' && kind === ApsQueryKind.Code
        ? 'no permit can list Code; send the query through a context without a permit'
        : PERMIT_ERROR_CAUSES[reason]
    super(`${what} (${reason}): ${cause}`)
  }
}

/** An APS answer holds a different variant than the one asked for. */
export class UnexpectedApsAnswerError extends ArcPrivacyError {
  override name = 'UnexpectedApsAnswerError'

  constructor(
    readonly expected: string,
    readonly actual: string,
  ) {
    super(`expected an APS ${expected} answer, got ${actual}`)
  }
}

/**
 * Sets `fields` on `error` as read-only properties that are not enumerable, so `console.error`,
 * `util.inspect`, and `JSON.stringify` leave them out. Reading a field by name still works.
 */
function definePrivateFields(error: Error, fields: Record<string, unknown>): void {
  for (const [key, value] of Object.entries(fields)) {
    Object.defineProperty(error, key, { value, enumerable: false })
  }
}

/**
 * A call reverted, halted, or was refused. `queryApsPublicCall` throws it only for a revert. The
 * message names only the variant. `address`, `selector`, and `result` are not enumerable, so
 * loggers skip them: a private call's are private. A public call's are not, but they hold the
 * calldata selector of a request that can name you. Read a revert reason by decoding
 * `result.Revert`, for example with viem's `decodeErrorResult`.
 */
function variantTag(value: unknown): string {
  return typeof value === 'object' && value !== null ? (Object.keys(value)[0] ?? 'unknown') : 'unknown'
}

export class ApsCallError extends ArcPrivacyError {
  override name = 'ApsCallError'
  declare readonly address: Address.Address
  declare readonly selector: Hex.Hex
  declare readonly result: ApsCallResult

  constructor(address: Address.Address, selector: Hex.Hex, result: ApsCallResult) {
    super(`APS call did not succeed: ${variantTag(result)}`)
    definePrivateFields(this, { address, selector, result })
  }
}

/**
 * An executed private transaction reverted or halted. The message names only the variant. Revert
 * data is private, so `result`, `receipt`, and `submission` are not enumerable and loggers skip
 * them.
 */
export class ApsExecutionError extends ArcPrivacyError {
  override name = 'ApsExecutionError'
  declare readonly result: ApsReceiptExecutionResult
  declare readonly receipt?: ApsTransactionReceipt | undefined
  declare readonly submission?: SubmitApsTransactionResult | undefined

  constructor(
    result: ApsReceiptExecutionResult,
    context?: {
      readonly receipt?: ApsTransactionReceipt | undefined
      readonly submission?: SubmitApsTransactionResult | undefined
    },
  ) {
    super(`APS transaction did not succeed: ${variantTag(result)}`)
    const receipt = context?.receipt ?? context?.submission?.receipt
    const fields: Record<string, unknown> = { result }
    if (receipt !== undefined) fields.receipt = receipt
    if (context?.submission !== undefined) fields.submission = context.submission
    definePrivateFields(this, fields)
  }
}

/** An APS read succeeded, but its return data does not decode as the function's outputs. */
export class ApsReturnDataError extends ArcPrivacyError {
  override name = 'ApsReturnDataError'

  constructor() {
    super('APS call return data does not decode as the function outputs')
  }
}

/** An Arc transaction was included but reverted. */
export class ArcTransactionRevertedError extends ArcPrivacyError {
  override name = 'ArcTransactionRevertedError'

  constructor(readonly transactionHash: Hex.Hex) {
    super(`Arc transaction ${transactionHash} reverted`)
  }
}

/**
 * `send` failed, or a step after it failed. `cause` holds that error. `arcTransactionHash` is
 * `undefined` when `send` itself failed, and the node may still have accepted the Arc transaction.
 * Either way the original can execute until its `expiry`, because anyone can resubmit its
 * ciphertext. Sign a replacement with the same nonce, or wait until a finalized Arc block is past
 * `expiry`.
 *
 * When `cause` is an `ApsPermitError` or an abort from `options.signal`, the Arc transaction was
 * already sent and only waiting for the receipt failed. Do not sign a replacement. Wait for the
 * receipt of `commitment` with `waitForApsTransactionReceipt`, through a context whose permit can
 * send the query, or through one without a permit.
 */
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging -- see the interface below
export class ApsSubmissionError extends ArcPrivacyError {
  override name = 'ApsSubmissionError'

  constructor(
    readonly commitment: Hex.Hex,
    readonly arcTransactionHash: string | undefined,
    cause: unknown,
  ) {
    super(
      (arcTransactionHash === undefined
        ? `APS transaction ${commitment} failed while sending the Arc transaction: `
        : `APS transaction ${commitment} failed after Arc transaction ${arcTransactionHash} was sent: `) +
        (cause instanceof Error ? cause.message : String(cause)),
    )
    this.cause = cause
  }
}

// Declared on the interface, not the class: `Error.cause` exists from lib es2022, where a class
// field would need `override`, and that modifier fails to compile against lib es2020. The merge is
// safe because the constructor always sets `cause`.
// eslint-disable-next-line @typescript-eslint/no-unsafe-declaration-merging
export interface ApsSubmissionError {
  cause: unknown
}

/**
 * A ContractFactory deployment ran but did not return an address: it reverted or halted, or it
 * succeeded without returning one. `submission` holds the full outcome.
 * The message names only the variant. Revert data is private, so `submission` is not enumerable
 * and loggers skip it.
 */
export class ApsDeploymentError extends ArcPrivacyError {
  override name = 'ApsDeploymentError'
  declare readonly submission: SubmitApsTransactionResult

  constructor(submission: SubmitApsTransactionResult) {
    const executed = submission.receipt.result
    const outcome =
      typeof executed === 'object' && executed !== null && 'Success' in executed
        ? 'Success without an address'
        : variantTag(executed)
    super(`APS deployment did not succeed: ${outcome}`)
    definePrivateFields(this, { submission })
  }
}

/** A token bridge helper got a transfer it cannot send: an amount of 0 or less, or the zero address as recipient. */
export class InvalidTokenBridgeTransferError extends ArcPrivacyError {
  override name = 'InvalidTokenBridgeTransferError'
}

/** A wait got a `timeoutMs` or `intervalMs` it cannot poll with. */
export class InvalidWaitOptionsError extends ArcPrivacyError {
  override name = 'InvalidWaitOptionsError'
}

/** A wait for an Arc receipt, an APS receipt, or a cross-sector message delivery ran out of time. */
export class WaitTimeoutError extends ArcPrivacyError {
  override name = 'WaitTimeoutError'
}

/**
 * The APS transaction will never execute. A finalized Arc block is past its `expiry`, the enclave
 * has finalized that block, and it has no receipt for the commitment. Check your private nonce in
 * case another transaction already spent it before you sign a replacement with a new `expiry`.
 */
export class ApsTransactionExpiredError extends ArcPrivacyError {
  override name = 'ApsTransactionExpiredError'

  constructor(
    readonly commitment: Hex.Hex,
    readonly expiry: bigint,
    readonly arcBlockNumber: bigint,
  ) {
    super(
      `APS transaction ${commitment} will never execute: finalized Arc block ${arcBlockNumber} is past its expiry ` +
        `${expiry}, the enclave has finalized that block, and it has no receipt for the transaction`,
    )
  }
}

/**
 * The Arc transaction succeeded but has no `TransactSubmitted` event for the commitment, so the
 * PrivacySector precompile did not accept the ciphertext.
 */
export class TransactNotSubmittedError extends ArcPrivacyError {
  override name = 'TransactNotSubmittedError'

  constructor(
    readonly commitment: Hex.Hex,
    readonly arcTransactionHash: Hex.Hex,
  ) {
    super(`Arc transaction ${arcTransactionHash} has no TransactSubmitted event for commitment ${commitment}`)
  }
}

/** A helper needs a contract that this chain does not have. */
export class MissingContractError extends ArcPrivacyError {
  override name = 'MissingContractError'

  constructor(
    readonly contract: string,
    readonly chainName: string,
    message = `${contract} is not deployed on ${chainName}`,
  ) {
    super(message)
  }
}
