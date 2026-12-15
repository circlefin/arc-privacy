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

// Reads and writes on any contract, typed from its `as const` ABI. On Arc a read is an `eth_call`
// and a write is an ordinary transaction. On APS a read is a `Call` query and a write is a private
// transaction.

import type { Abi, AbiFunction, Address, Hex } from 'ox'

import type {
  ApsContext,
  ApsPublicQueryContext,
  ApsQueryContext,
  ApsSendContext,
  ApsSendTransaction,
  ArcTransactionRequest,
} from '../context'
import { ApsCallError, ApsReturnDataError, InvalidResponseError } from '../errors'
import type { ApsGasTier } from '../generated'
import { apsQueryBody, callSelector, queryAps, queryApsPublicCall } from '../query'
import { apsCallResult, type SuccessfulSubmitApsTransactionResult } from '../result'
import {
  submitApsTransaction,
  waitForArcReceipt,
  type ArcReceipt,
  type SubmitApsTransactionOptions,
  type SubmitApsTransactionResult,
} from '../transaction'
import { assertWaitOptions, throwIfAborted, toHex, type WaitOptions } from '../utils'
import {
  decodeContractResult,
  encodeContractFunction,
  type ContractFunction,
  type FunctionResult,
  type ReadFunctionName,
  type WriteFunctionName,
} from './encoding'

/** A function call on a deployed contract. */
export type ContractCall<abi extends Abi.Abi, name extends AbiFunction.ExtractNames<abi>> = {
  readonly address: Address.Address
} & ContractFunction<abi, name>

/** The field of a private read besides the call. */
export type ApsReadOptions = {
  /**
   * Runs the read as this account, through a grant from it, instead of as the query signer. The
   * query signs it as `grantor`: see `apsQueryBody.call`. Omitted or zero, the read runs as the
   * signer.
   */
  readonly runAs?: Address.Address | undefined
}

/** The fields of a private write besides the call: gas tier, optional nonce, and optional expiry. */
export type ApsWriteOptions = {
  /** Signer's private nonce. Auto-fetched via `queryApsNonce` when omitted. */
  readonly nonce?: bigint | undefined
  readonly gasTier: ApsGasTier
  /** Defaults to `apsExpiry()`. */
  readonly expiry?: bigint | undefined
}

/** Reads a view function on Arc with `eth_call` at the latest block. */
export async function readArcContract<const abi extends Abi.Abi, name extends ReadFunctionName<abi>>(
  aps: Pick<ApsContext, 'transport'>,
  call: ContractCall<abi, name>,
): Promise<FunctionResult<abi, name>> {
  const data = encodeContractFunction(call)
  const returned = await aps.transport.request({ method: 'eth_call', params: [{ to: call.address, data }, 'latest'] })
  const hex = toHex(returned, 'eth_call result')
  try {
    return decodeContractResult(call, hex) as FunctionResult<abi, name>
  } catch {
    throw new InvalidResponseError(`eth_call result does not decode as the outputs of ${call.functionName}`)
  }
}

/** The Arc transaction that makes `call`, for any wallet to send. */
export function arcContractRequest<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  call: ContractCall<abi, name>,
): ArcTransactionRequest {
  return { to: call.address, data: encodeContractFunction(call) }
}

/**
 * Makes `call` on Arc through `send` and waits for a successful receipt. Callers that need the
 * broadcast transaction hash if `options.signal` aborts or `options.timeoutMs` passes should call
 * `arcContractRequest`, `aps.send`, and `waitForArcReceipt` separately.
 */
export async function writeArcContract<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  aps: Pick<ApsContext, 'transport'> & { readonly send: ApsSendTransaction },
  call: ContractCall<abi, name>,
  options?: WaitOptions,
): Promise<ArcReceipt> {
  assertWaitOptions(options ?? {})
  throwIfAborted(options?.signal)
  const request = arcContractRequest(call)
  return waitForArcReceipt(aps, await aps.send(request), options)
}

/** The calldata of `call`, for the `data` of an `ApsTransaction`. */
export function apsContractData<const abi extends Abi.Abi, name extends AbiFunction.ExtractNames<abi>>(
  call: ContractFunction<abi, name>,
): Hex.Hex {
  return encodeContractFunction(call)
}

/**
 * Reads a view function on APS with a `Call` query against finalized state, run as the query
 * signer, or as `options.runAs` through a grant from it. Throws `ApsCallError` with the full
 * `ApsCallResult` if the call reverts, halts, or is refused, for example by AccessPolicy,
 * `ApsUnauthorizedError` if the enclave does not run a call through the grantor, and
 * `ApsReturnDataError` if the return data does not decode as the function's outputs.
 */
export async function readApsContract<const abi extends Abi.Abi, name extends ReadFunctionName<abi>>(
  aps: ApsQueryContext,
  call: ContractCall<abi, name>,
  options?: ApsReadOptions,
): Promise<FunctionResult<abi, name>> {
  const data = encodeContractFunction(call)
  const result = apsCallResult(await queryAps(aps, apsQueryBody.call(call.address, data, options?.runAs)))
  if (!('Success' in result)) throw new ApsCallError(call.address, callSelector(data), result)
  try {
    return decodeContractResult(call, result.Success) as FunctionResult<abi, name>
  } catch {
    // ox decode errors quote the private return data.
    throw new ApsReturnDataError()
  }
}

/**
 * Reads a `Public` queryable view function on APS via `arc_privacySector_call` against finalized
 * state, with no signer or encryption. The RPC node sees `call.address` and all encoded arguments
 * in plaintext and returns an unsigned answer. Use `readApsContract` whenever arguments name a
 * user or you need authenticated enclave output. Throws `ApsCallError` with `{ Revert }` on revert
 * and `ApsReturnDataError` if the return data does not decode.
 */
export async function readApsContractPublic<const abi extends Abi.Abi, name extends ReadFunctionName<abi>>(
  aps: ApsPublicQueryContext,
  call: ContractCall<abi, name>,
): Promise<FunctionResult<abi, name>> {
  const data = encodeContractFunction(call)
  const returned = await queryApsPublicCall(aps, call.address, data)
  try {
    return decodeContractResult(call, returned) as FunctionResult<abi, name>
  } catch {
    throw new ApsReturnDataError()
  }
}

/**
 * Makes `call` on APS as a private transaction, in one call: see `submitApsTransaction`. Returns
 * the receipt of every executed transaction, including a revert or a halt, unless
 * `options.throwOnRevert` is `true` (which throws `ApsExecutionError`). A transaction the enclave
 * refused throws `ApsSubmissionError`.
 */
export async function writeApsContract<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  aps: ApsSendContext,
  call: ContractCall<abi, name> & ApsWriteOptions,
  options: SubmitApsTransactionOptions & { readonly throwOnRevert: true },
): Promise<SuccessfulSubmitApsTransactionResult>
export async function writeApsContract<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  aps: ApsSendContext,
  call: ContractCall<abi, name> & ApsWriteOptions,
  options?: SubmitApsTransactionOptions,
): Promise<SubmitApsTransactionResult>
export async function writeApsContract<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  aps: ApsSendContext,
  call: ContractCall<abi, name> & ApsWriteOptions,
  options?: SubmitApsTransactionOptions,
): Promise<SubmitApsTransactionResult> {
  return submitApsTransaction(
    aps,
    {
      nonce: call.nonce,
      to: call.address,
      data: encodeContractFunction(call),
      expiry: call.expiry,
      gasTier: call.gasTier,
    },
    options,
  )
}
