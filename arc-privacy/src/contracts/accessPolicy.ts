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
import type { SuccessfulSubmitApsTransactionResult } from '../result'
import type { SubmitApsTransactionOptions, SubmitApsTransactionResult } from '../transaction'
import { accessPolicyAbi } from './abis'
import { readApsContract, writeApsContract, type ApsWriteOptions } from './generic'
import { ContractVisibility, EventVisibility, FunctionVisibility } from './accessPolicyVisibility'

export { ContractVisibility, EventVisibility, FunctionVisibility }

type AccessPolicyWrite<Call> = {
  (
    aps: ApsSendContext,
    call: Call,
    options: SubmitApsTransactionOptions & { readonly throwOnRevert: true },
  ): Promise<SuccessfulSubmitApsTransactionResult>
  (aps: ApsSendContext, call: Call, options?: SubmitApsTransactionOptions): Promise<SubmitApsTransactionResult>
}

function accessPolicyWrite<Call>(
  fn: (aps: ApsSendContext, call: Call, options?: SubmitApsTransactionOptions) => Promise<SubmitApsTransactionResult>,
): AccessPolicyWrite<Call> {
  return fn as AccessPolicyWrite<Call>
}

function accessPolicyAddress(chain: ApsChain): Address.Address {
  if (chain.contracts.accessPolicy === undefined) throw new MissingContractError('AccessPolicy', chain.name)
  return chain.contracts.accessPolicy
}

/** `value` as a member of the numeric enum `members`, or throws for an ordinal it does not know. */
function visibilityOf<E extends number>(members: Record<number, string>, name: string, value: number): E {
  if (members[value] === undefined) throw new InvalidResponseError(`AccessPolicy returned unknown ${name} ${value}`)
  return value as E
}

/**
 * AccessPolicy on APS, the registry of contract, function, and event visibility. Each write is a
 * private transaction from the AccessPolicy owner or from the target's policy manager; each read is
 * a `Call` query against finalized state. Like `writeApsContract`, a write returns for every
 * outcome unless `options.throwOnRevert` is `true`. They throw `MissingContractError` on a chain
 * without AccessPolicy.
 */
export const accessPolicy = {
  /** Whether AccessPolicy governs `target`. */
  async enrolled(aps: ApsQueryContext, target: Address.Address): Promise<boolean> {
    return readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'enrolled',
      args: [target],
    })
  },

  /** The visibility that applies to every call into and log from `target`, while `target` is enrolled. */
  async contractVisibility(aps: ApsQueryContext, target: Address.Address): Promise<ContractVisibility> {
    const visibility = await readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'contractVisibility',
      args: [target],
    })
    return visibilityOf<ContractVisibility>(ContractVisibility, 'ContractVisibility', visibility)
  },

  /** The visibility of the function with 4-byte selector `functionSelector` on `target`. */
  async functionPolicy(
    aps: ApsQueryContext,
    target: Address.Address,
    functionSelector: Hex.Hex,
  ): Promise<FunctionVisibility> {
    const visibility = await readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'functionPolicy',
      args: [target, functionSelector],
    })
    return visibilityOf<FunctionVisibility>(FunctionVisibility, 'FunctionVisibility', visibility)
  },

  /**
   * Whether the function with 4-byte selector `functionSelector` on `target` is marked queryable. An APS query
   * runs a function only when it is queryable and its effective level admits the caller, under every contract
   * visibility.
   */
  async functionQueryable(aps: ApsQueryContext, target: Address.Address, functionSelector: Hex.Hex): Promise<boolean> {
    return readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'functionQueryable',
      args: [target, functionSelector],
    })
  },

  /** The visibility of the event with topic 0 `eventSignatureHash` on `target`. */
  async eventPolicy(
    aps: ApsQueryContext,
    target: Address.Address,
    eventSignatureHash: Hex.Hex,
  ): Promise<EventVisibility> {
    const visibility = await readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'eventPolicy',
      args: [target, eventSignatureHash],
    })
    return visibilityOf<EventVisibility>(EventVisibility, 'EventVisibility', visibility)
  },

  /** The number of enrolled targets. */
  async enrolledCount(aps: ApsQueryContext): Promise<bigint> {
    return readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'enrolledCount',
    })
  },

  /** The enrolled target at `index`, below `enrolledCount`. */
  async enrolledAt(aps: ApsQueryContext, index: bigint): Promise<Address.Address> {
    return readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'enrolledAt',
      args: [index],
    })
  },

  /** The maximum number of targets enrolled at once. */
  async enrollmentLimit(aps: ApsQueryContext): Promise<bigint> {
    return readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'enrollmentLimit',
    })
  },

  /** The policy manager of `target`, or the zero address if it has none. */
  async policyManagerOf(aps: ApsQueryContext, target: Address.Address): Promise<Address.Address> {
    return readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'policyManagerOf',
      args: [target],
    })
  },

  /** The account a `transferPolicyManager` handoff of `target` waits on, or the zero address. */
  async pendingPolicyManagerOf(aps: ApsQueryContext, target: Address.Address): Promise<Address.Address> {
    return readApsContract(aps, {
      address: accessPolicyAddress(aps.chain),
      abi: accessPolicyAbi,
      functionName: 'pendingPolicyManagerOf',
      args: [target],
    })
  },

  /**
   * Enrolls `target`, so its policies take effect. AccessPolicy owner only. Set the policies first,
   * so that `target` is never enrolled without one.
   */
  enroll: accessPolicyWrite(async (aps, call: { readonly target: Address.Address } & ApsWriteOptions, options) => {
    const { target, nonce, gasTier, expiry } = call
    const address = accessPolicyAddress(aps.chain)
    return writeApsContract(
      aps,
      { address, abi: accessPolicyAbi, functionName: 'enroll', args: [target], nonce, gasTier, expiry },
      options,
    )
  }),

  /** Unenrolls `target`. Its policies and policy manager stay stored. AccessPolicy owner only. */
  unenroll: accessPolicyWrite(async (aps, call: { readonly target: Address.Address } & ApsWriteOptions, options) => {
    const { target, nonce, gasTier, expiry } = call
    const address = accessPolicyAddress(aps.chain)
    return writeApsContract(
      aps,
      { address, abi: accessPolicyAbi, functionName: 'unenroll', args: [target], nonce, gasTier, expiry },
      options,
    )
  }),

  /**
   * Sets the maximum number of targets enrolled at once. `newLimit` must be above 0 and at least
   * `enrolledCount`. AccessPolicy owner only.
   */
  setEnrollmentLimit: accessPolicyWrite(async (aps, call: { readonly newLimit: bigint } & ApsWriteOptions, options) => {
    const { newLimit, nonce, gasTier, expiry } = call
    const address = accessPolicyAddress(aps.chain)
    return writeApsContract(
      aps,
      { address, abi: accessPolicyAbi, functionName: 'setEnrollmentLimit', args: [newLimit], nonce, gasTier, expiry },
      options,
    )
  }),

  /**
   * Names `policyManager` the policy manager of `target`, and cancels any pending handoff. The zero
   * address parks `target`. AccessPolicy owner only.
   */
  setPolicyManager: accessPolicyWrite(
    async (
      aps,
      call: { readonly target: Address.Address; readonly policyManager: Address.Address } & ApsWriteOptions,
      options,
    ) => {
      const { target, policyManager, nonce, gasTier, expiry } = call
      const address = accessPolicyAddress(aps.chain)
      const args = [target, policyManager] as const
      return writeApsContract(
        aps,
        { address, abi: accessPolicyAbi, functionName: 'setPolicyManager', args, nonce, gasTier, expiry },
        options,
      )
    },
  ),

  /**
   * Sets `visibility` as the contract visibility of every target in `targets`. The signer must be
   * the policy manager of each one, and `targets` must not be empty.
   */
  setContractVisibility: accessPolicyWrite(
    async (
      aps,
      call: { readonly targets: readonly Address.Address[]; readonly visibility: ContractVisibility } & ApsWriteOptions,
      options,
    ) => {
      const { targets, visibility, nonce, gasTier, expiry } = call
      const address = accessPolicyAddress(aps.chain)
      const args = [targets, visibility] as const
      return writeApsContract(
        aps,
        { address, abi: accessPolicyAbi, functionName: 'setContractVisibility', args, nonce, gasTier, expiry },
        options,
      )
    },
  ),

  /**
   * Sets `visibility` and whether an APS query may run the function (`queryable`) for each 4-byte selector in
   * `functionSelectors` on `target`. Every write restates the flag. Policy manager only.
   */
  setFunctionPolicies: accessPolicyWrite(
    async (
      aps,
      call: {
        readonly target: Address.Address
        readonly functionSelectors: readonly Hex.Hex[]
        readonly visibility: FunctionVisibility
        readonly queryable: boolean
      } & ApsWriteOptions,
      options,
    ) => {
      const { target, functionSelectors, visibility, queryable, nonce, gasTier, expiry } = call
      const address = accessPolicyAddress(aps.chain)
      const args = [target, functionSelectors, visibility, queryable] as const
      return writeApsContract(
        aps,
        { address, abi: accessPolicyAbi, functionName: 'setFunctionPolicies', args, nonce, gasTier, expiry },
        options,
      )
    },
  ),

  /** Sets `visibility` for each event topic 0 in `eventSignatureHashes` on `target`. Policy manager only. */
  setEventPolicies: accessPolicyWrite(
    async (
      aps,
      call: {
        readonly target: Address.Address
        readonly eventSignatureHashes: readonly Hex.Hex[]
        readonly visibility: EventVisibility
      } & ApsWriteOptions,
      options,
    ) => {
      const { target, eventSignatureHashes, visibility, nonce, gasTier, expiry } = call
      const address = accessPolicyAddress(aps.chain)
      const args = [target, eventSignatureHashes, visibility] as const
      return writeApsContract(
        aps,
        { address, abi: accessPolicyAbi, functionName: 'setEventPolicies', args, nonce, gasTier, expiry },
        options,
      )
    },
  ),

  /**
   * Starts a handoff of the policy manager role of `target` to `newPolicyManager`, who completes it
   * with `acceptPolicyManager`. The zero address cancels a pending handoff. Policy manager only.
   */
  transferPolicyManager: accessPolicyWrite(
    async (
      aps,
      call: { readonly target: Address.Address; readonly newPolicyManager: Address.Address } & ApsWriteOptions,
      options,
    ) => {
      const { target, newPolicyManager, nonce, gasTier, expiry } = call
      const address = accessPolicyAddress(aps.chain)
      const args = [target, newPolicyManager] as const
      return writeApsContract(
        aps,
        { address, abi: accessPolicyAbi, functionName: 'transferPolicyManager', args, nonce, gasTier, expiry },
        options,
      )
    },
  ),

  /** Completes a `transferPolicyManager` handoff of `target`. The pending policy manager only. */
  acceptPolicyManager: accessPolicyWrite(
    async (aps, call: { readonly target: Address.Address } & ApsWriteOptions, options) => {
      const { target, nonce, gasTier, expiry } = call
      const address = accessPolicyAddress(aps.chain)
      return writeApsContract(
        aps,
        { address, abi: accessPolicyAbi, functionName: 'acceptPolicyManager', args: [target], nonce, gasTier, expiry },
        options,
      )
    },
  ),
}
