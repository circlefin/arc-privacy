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

import type { ApsChain } from '../chains'
import type { ApsQueryContext, ApsSendContext } from '../context'
import { InvalidResponseError, MissingContractError } from '../errors'
import { apsReturnData, isSuccess, type SuccessfulSubmitApsTransactionResult } from '../result'
import type { SubmitApsTransactionOptions, SubmitApsTransactionResult } from '../transaction'
import { grantRegistryAbi } from './abis'
import { decodeContractResult, type FunctionResult } from './encoding'
import { readApsContract, writeApsContract, type ApsReadOptions, type ApsWriteOptions } from './generic'

/**
 * The resource kinds the Registry is built with: the `IGrantRegistry.ResourceKind` ordinals. The
 * Registry's owner registers any later kind, and `registerGrant` rejects a kind that is not registered.
 * A grant record or lifecycle event can carry a registered later kind that this enum does not name.
 */
export enum GrantResourceKind {
  AccountNonce = 0,
  ContractCallResult = 1,
  TransactionReceipt = 2,
  EventLog = 3,
  /** Every resource the grantor is a subject of. Only `registerGlobalGrant` records it. */
  Global = 4,
  CommitmentHistory = 5,
  SignedTransaction = 6,
  AccountTransactions = 7,
}

/** The `IGrantRegistry.GrantStatus` ordinals. An `Active` grant past its `expiresAt` authorizes nothing. */
export enum GrantStatus {
  Active = 0,
  Deactivated = 1,
}

/**
 * The resource a grant covers. Zero fields are literal:
 *
 * - a log: `EventLog`, `target` the emitting contract, `selector` the event's signature hash (topic 0);
 * - a nonce: `AccountNonce`, `target` the account, `selector` zero;
 * - a call: `ContractCallResult`, `target` the contract, `selector` `keccak256(calldata)`, the hash
 *   of the whole calldata, not its 4-byte function selector;
 * - a receipt: `TransactionReceipt`, `target` zero, `selector` the transaction's commitment, or
 *   `RECEIPT_RANGE_SELECTOR` for the grantor's receipts in the grant's inclusive block range;
 * - a commitment history: `CommitmentHistory`, `target` the account that signed the transactions,
 *   `selector` zero;
 * - a transaction read back: `SignedTransaction`, `target` zero, `selector` the transaction's
 *   commitment; and
 * - every transaction an account signed, read back: `AccountTransactions`, `target` the account,
 *   `selector` zero.
 *
 * For `AccountNonce`, `CommitmentHistory`, and `AccountTransactions`, `target` is the grantor's own
 * address, because APS matches a grant only to the grantor's own data.
 */
export type GrantResource = {
  readonly kind: GrantResourceKind
  readonly target: Address.Address
  readonly selector: Hex.Hex
}

/** The Arc blocks a grant reveals data from, inclusive, and its expiry in Unix seconds. */
export type GrantConstraints = {
  readonly dataFromBlock: bigint
  readonly dataToBlock: bigint
  readonly expiresAt: bigint
}

/** A grant record, as `readGrant` returns it. */
export type Grant = FunctionResult<typeof grantRegistryAbi, 'readGrant'>

/** What the register helpers return: the submission, and the grant's key when the call succeeded. */
export type RegisterGrantResult = SubmitApsTransactionResult & { readonly key: Hex.Hex | undefined }

/** What the register helpers return when `throwOnRevert` is `true`: a successful submission and the grant key. */
export type SuccessfulRegisterGrantResult = SuccessfulSubmitApsTransactionResult & { readonly key: Hex.Hex }

type GrantWrite<Call, Result, StrictResult> = {
  (
    aps: ApsSendContext,
    call: Call,
    options: SubmitApsTransactionOptions & { readonly throwOnRevert: true },
  ): Promise<StrictResult>
  (aps: ApsSendContext, call: Call, options?: SubmitApsTransactionOptions): Promise<Result>
}

function grantWrite<Call, Result = SubmitApsTransactionResult, StrictResult = SuccessfulSubmitApsTransactionResult>(
  fn: (aps: ApsSendContext, call: Call, options?: SubmitApsTransactionOptions) => Promise<Result>,
): GrantWrite<Call, Result, StrictResult> {
  return fn as GrantWrite<Call, Result, StrictResult>
}

function grantRegistryAddress(chain: ApsChain): Address.Address {
  if (chain.contracts.grantRegistry === undefined) throw new MissingContractError('Grant Registry', chain.name)
  return chain.contracts.grantRegistry
}

function registeredKey(
  functionName: 'registerGrant' | 'registerGlobalGrant',
  submission: SubmitApsTransactionResult,
): Hex.Hex | undefined {
  const executed = submission.receipt.result
  if (!isSuccess(executed)) return undefined
  try {
    return decodeContractResult({ abi: grantRegistryAbi, functionName }, apsReturnData(executed)) as Hex.Hex
  } catch {
    throw new InvalidResponseError(`${functionName} succeeded but did not return a grant key`)
  }
}

/**
 * The Grant Registry on APS, where a subject lets another account read its `Restricted` data. Each
 * write is a private transaction from the grantor, or for `deactivateGrant` from either party; each
 * read is a `Call` query against finalized state. They throw `MissingContractError` on a chain
 * without the Registry.
 */
export const grantRegistry = {
  /**
   * Registers an active grant from the signer to `grantee` of one resource. Like
   * `writeApsContract`, it returns for every executed transaction unless `options.throwOnRevert` is
   * `true`. `key` is set only when the call succeeded.
   */
  registerGrant: grantWrite<
    {
      readonly grantee: Address.Address
      readonly resource: GrantResource
      readonly constraints: GrantConstraints
    } & ApsWriteOptions,
    RegisterGrantResult,
    SuccessfulRegisterGrantResult
  >(async (aps, call, options) => {
    const { grantee, resource, constraints, nonce, gasTier, expiry } = call
    const address = grantRegistryAddress(aps.chain)
    const args = [grantee, resource, constraints] as const
    const submission = await writeApsContract(
      aps,
      { address, abi: grantRegistryAbi, functionName: 'registerGrant', args, nonce, gasTier, expiry },
      options,
    )
    return { ...submission, key: registeredKey('registerGrant', submission) }
  }),

  /**
   * Registers an active grant from the signer to `grantee` of every resource the signer is a
   * subject of. Returns like `registerGrant`.
   */
  registerGlobalGrant: grantWrite<
    { readonly grantee: Address.Address; readonly constraints: GrantConstraints } & ApsWriteOptions,
    RegisterGrantResult,
    SuccessfulRegisterGrantResult
  >(async (aps, call, options) => {
    const { grantee, constraints, nonce, gasTier, expiry } = call
    const address = grantRegistryAddress(aps.chain)
    const args = [grantee, constraints] as const
    const submission = await writeApsContract(
      aps,
      { address, abi: grantRegistryAbi, functionName: 'registerGlobalGrant', args, nonce, gasTier, expiry },
      options,
    )
    return { ...submission, key: registeredKey('registerGlobalGrant', submission) }
  }),

  /** Replaces the constraints of the signer's grant `key`. The grant becomes active and keeps its key. */
  updateGrant: grantWrite(
    async (aps, call: { readonly key: Hex.Hex; readonly constraints: GrantConstraints } & ApsWriteOptions, options) => {
      const { key, constraints, nonce, gasTier, expiry } = call
      const address = grantRegistryAddress(aps.chain)
      const args = [key, constraints] as const
      return writeApsContract(
        aps,
        { address, abi: grantRegistryAbi, functionName: 'updateGrant', args, nonce, gasTier, expiry },
        options,
      )
    },
  ),

  /**
   * Lets `registerGrant` accept grants of `kind`. Only the Registry's owner may sign it. Returns
   * like `writeApsContract`, unless `options.throwOnRevert` is `true`.
   */
  registerResourceKind: grantWrite(async (aps, call: { readonly kind: number } & ApsWriteOptions, options) => {
    const { kind, nonce, gasTier, expiry } = call
    const address = grantRegistryAddress(aps.chain)
    return writeApsContract(
      aps,
      { address, abi: grantRegistryAbi, functionName: 'registerResourceKind', args: [kind], nonce, gasTier, expiry },
      options,
    )
  }),

  /** Deactivates grant `key`. The grantor or the grantee may sign it. */
  deactivateGrant: grantWrite(async (aps, call: { readonly key: Hex.Hex } & ApsWriteOptions, options) => {
    const { key, nonce, gasTier, expiry } = call
    const address = grantRegistryAddress(aps.chain)
    return writeApsContract(
      aps,
      { address, abi: grantRegistryAbi, functionName: 'deactivateGrant', args: [key], nonce, gasTier, expiry },
      options,
    )
  }),

  /**
   * The record of grant `key`. Only its grantor or grantee may read it: sign as one of them, or set
   * `options.runAs` to one of them to read it through a grant from that party.
   */
  async readGrant(
    aps: ApsQueryContext,
    key: Hex.Hex,
    grantor: Address.Address,
    grantee: Address.Address,
    options?: ApsReadOptions,
  ): Promise<Grant> {
    return readApsContract(
      aps,
      {
        address: grantRegistryAddress(aps.chain),
        abi: grantRegistryAbi,
        functionName: 'readGrant',
        args: [key, grantor, grantee],
      },
      options,
    )
  },

  /**
   * A page of the keys `grantor` issued and their grantees. Only `grantor` may read it: sign as
   * `grantor`, or set `options.runAs` to it to read the page through a grant from it.
   */
  async listIssuedGrantKeys(
    aps: ApsQueryContext,
    grantor: Address.Address,
    offset: bigint,
    limit: bigint,
    options?: ApsReadOptions,
  ): Promise<FunctionResult<typeof grantRegistryAbi, 'listIssuedGrantKeys'>> {
    return readApsContract(
      aps,
      {
        address: grantRegistryAddress(aps.chain),
        abi: grantRegistryAbi,
        functionName: 'listIssuedGrantKeys',
        args: [grantor, offset, limit],
      },
      options,
    )
  },

  /**
   * A page of the keys registered for `grantee` and their grantors. Only `grantee` may read it: sign
   * as `grantee`, or set `options.runAs` to it to read the page through a grant from it.
   */
  async listReceivedGrantKeys(
    aps: ApsQueryContext,
    grantee: Address.Address,
    offset: bigint,
    limit: bigint,
    options?: ApsReadOptions,
  ): Promise<FunctionResult<typeof grantRegistryAbi, 'listReceivedGrantKeys'>> {
    return readApsContract(
      aps,
      {
        address: grantRegistryAddress(aps.chain),
        abi: grantRegistryAbi,
        functionName: 'listReceivedGrantKeys',
        args: [grantee, offset, limit],
      },
      options,
    )
  },

  /** The key of the exact grant from `grantor` to `grantee` of `resource`, as the Registry derives it. */
  async grantKey(
    aps: ApsQueryContext,
    grantor: Address.Address,
    grantee: Address.Address,
    resource: GrantResource,
  ): Promise<Hex.Hex> {
    return readApsContract(aps, {
      address: grantRegistryAddress(aps.chain),
      abi: grantRegistryAbi,
      functionName: 'grantKey',
      args: [grantor, grantee, resource],
    })
  },

  /**
   * Whether `registerGrant` accepts grants of `kind`: a built-in kind other than `Global`, or one the
   * owner registered.
   */
  async isResourceKindRegistered(aps: ApsQueryContext, kind: number): Promise<boolean> {
    return readApsContract(aps, {
      address: grantRegistryAddress(aps.chain),
      abi: grantRegistryAbi,
      functionName: 'isResourceKindRegistered',
      args: [kind],
    })
  },

  /** The key of the global grant from `grantor` to `grantee`, as the Registry derives it. */
  async globalGrantKey(aps: ApsQueryContext, grantor: Address.Address, grantee: Address.Address): Promise<Hex.Hex> {
    return readApsContract(aps, {
      address: grantRegistryAddress(aps.chain),
      abi: grantRegistryAbi,
      functionName: 'globalGrantKey',
      args: [grantor, grantee],
    })
  },
}
