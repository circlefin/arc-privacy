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

import { AbiParameters, ContractAddress, Hash, Hex, type Address } from 'ox'

import type { ApsChain } from '../chains'
import type { ApsQueryContext, ApsSendContext } from '../context'
import { ApsDeploymentError, InvalidApsPayloadError } from '../errors'
import { apsReturnData, isSuccess, type SuccessfulSubmitApsTransactionResult } from '../result'
import type { SubmitApsTransactionOptions, SubmitApsTransactionResult } from '../transaction'
import { MAX_UINT64, toAddress, toBytes32, toHex } from '../utils'
import { contractFactoryAbi } from './abis'
import { decodeContractResult, encodeContractFunction } from './encoding'
import { readApsContract, writeApsContract, type ApsWriteOptions } from './generic'

/** The init code to deploy, or only its keccak-256 hash for an address prediction. */
export type InitCodeOrHash = { readonly initCode: Hex.Hex } | { readonly initCodeHash: Hex.Hex }

/** What a one-call deployment returns: the deployed address and the successful submission outcome. */
export type DeployResult = SuccessfulSubmitApsTransactionResult & { readonly address: Address.Address }

const SALT_PARAMETERS = [{ type: 'uint8' }, { type: 'address' }, { type: 'uint256' }] as const
const DETERMINISTIC_SALT_PARAMETERS = [{ type: 'uint8' }, { type: 'address' }, { type: 'bytes32' }] as const
const DEPLOY_TAG = 0
const DEPLOY_DETERMINISTIC_TAG = 1

function initCodeHashOf(code: InitCodeOrHash): Hex.Hex {
  if (!('initCodeHash' in code)) return Hash.keccak256(toHex(code.initCode, 'init code'))
  return toBytes32(code.initCodeHash, 'init code hash')
}

function deployResult(
  functionName: 'deploy' | 'deployDeterministic',
  submission: SubmitApsTransactionResult,
): DeployResult {
  const executed = submission.receipt.result
  if (!isSuccess(executed)) throw new ApsDeploymentError(submission)
  try {
    const address = decodeContractResult(
      { abi: contractFactoryAbi, functionName },
      apsReturnData(executed),
    ) as Address.Address
    return { ...(submission as SuccessfulSubmitApsTransactionResult), address }
  } catch {
    throw new ApsDeploymentError(submission)
  }
}

/**
 * Helpers for ContractFactory on APS. APS has no contract-creation transaction: every deployment
 * is a private transaction that calls the factory, which deploys with CREATE2 under a salt that
 * includes the caller. Only accounts that the factory owner approves can deploy (`isDeployer`).
 * During the constructor `msg.sender` is the factory, so pass initial owners as constructor
 * arguments.
 */
export const contractFactory = {
  /** The `to` and `data` of an `ApsTransaction` that deploys `initCode` under the caller's deployment nonce. */
  deployRequest(aps: { readonly chain: ApsChain }, initCode: Hex.Hex): { to: Address.Address; data: Hex.Hex } {
    return {
      to: aps.chain.contracts.contractFactory,
      data: encodeContractFunction({
        abi: contractFactoryAbi,
        functionName: 'deploy',
        args: [toHex(initCode, 'init code')],
      }),
    }
  },

  /** The `to` and `data` of an `ApsTransaction` that deploys `initCode` under `salt`. */
  deployDeterministicRequest(
    aps: { readonly chain: ApsChain },
    salt: Hex.Hex,
    initCode: Hex.Hex,
  ): { to: Address.Address; data: Hex.Hex } {
    return {
      to: aps.chain.contracts.contractFactory,
      data: encodeContractFunction({
        abi: contractFactoryAbi,
        functionName: 'deployDeterministic',
        args: [toBytes32(salt, 'salt'), toHex(initCode, 'init code')],
      }),
    }
  },

  /**
   * Deploys `initCode` in one call and returns the deployed address. Throws `ApsDeploymentError`
   * if the deployment reverted or halted. Auto-fetches the signer's private `nonce` when omitted.
   */
  async deploy(
    aps: ApsSendContext,
    parameters: { readonly initCode: Hex.Hex } & ApsWriteOptions,
    options?: Omit<SubmitApsTransactionOptions, 'throwOnRevert'>,
  ): Promise<DeployResult> {
    const { initCode, nonce, gasTier, expiry } = parameters
    const call = { abi: contractFactoryAbi, functionName: 'deploy', args: [toHex(initCode, 'init code')] } as const
    const result = await writeApsContract(
      aps,
      { address: aps.chain.contracts.contractFactory, ...call, nonce, gasTier, expiry },
      { ...options, throwOnRevert: false },
    )
    return deployResult('deploy', result)
  },

  /** Deploys `initCode` under `salt` in one call and returns the deployed address. Throws like `deploy`. */
  async deployDeterministic(
    aps: ApsSendContext,
    parameters: { readonly salt: Hex.Hex; readonly initCode: Hex.Hex } & ApsWriteOptions,
    options?: Omit<SubmitApsTransactionOptions, 'throwOnRevert'>,
  ): Promise<DeployResult> {
    const { salt, initCode, nonce, gasTier, expiry } = parameters
    const args = [toBytes32(salt, 'salt'), toHex(initCode, 'init code')] as const
    const call = { abi: contractFactoryAbi, functionName: 'deployDeterministic', args } as const
    const result = await writeApsContract(
      aps,
      { address: aps.chain.contracts.contractFactory, ...call, nonce, gasTier, expiry },
      { ...options, throwOnRevert: false },
    )
    return deployResult('deployDeterministic', result)
  },

  /**
   * Whether `account` may deploy, in finalized state. The factory deploys only for accounts its
   * owner approves with `addDeployer`, and any other caller gets `CallerIsNotDeployer()`.
   */
  isDeployer(aps: ApsQueryContext, account: Address.Address): Promise<boolean> {
    return readApsContract(aps, {
      address: aps.chain.contracts.contractFactory,
      abi: contractFactoryAbi,
      functionName: 'isDeployer',
      args: [account],
    })
  },

  /**
   * The signer's deployment nonce in finalized state. It counts successful `deploy` and
   * `deployAndMultiCall` calls and is separate from the private transaction nonce.
   */
  deploymentNonce(aps: ApsQueryContext): Promise<bigint> {
    return readApsContract(aps, {
      address: aps.chain.contracts.contractFactory,
      abi: contractFactoryAbi,
      functionName: 'deploymentNonce',
    })
  },

  /**
   * The address `deploy` creates for `deployer` at `deploymentNonce`, computed locally. The
   * deployment nonce is the one `deploymentNonce` reads, not the private transaction nonce.
   * Throws `InvalidHexError` for a malformed `deployer`, `initCode`, or `initCodeHash`, and
   * `InvalidApsPayloadError` for a `deploymentNonce` outside `uint64`.
   */
  predictAddress(
    aps: { readonly chain: ApsChain },
    parameters: { readonly deployer: Address.Address; readonly deploymentNonce: bigint } & InitCodeOrHash,
  ): Address.Address {
    const deployer = toAddress(parameters.deployer, 'deployer')
    if (
      typeof parameters.deploymentNonce !== 'bigint' ||
      parameters.deploymentNonce < 0n ||
      parameters.deploymentNonce > MAX_UINT64
    ) {
      throw new InvalidApsPayloadError(`deploymentNonce ${String(parameters.deploymentNonce)} does not fit uint64`)
    }
    const bytecodeHash = initCodeHashOf(parameters)
    const salt = Hash.keccak256(
      AbiParameters.encode(SALT_PARAMETERS, [DEPLOY_TAG, deployer, parameters.deploymentNonce]),
    )
    return ContractAddress.fromCreate2({
      from: aps.chain.contracts.contractFactory,
      salt,
      bytecodeHash,
    })
  },

  /**
   * The address `deployDeterministic` creates for `deployer` under `salt`, computed locally.
   * Throws `InvalidHexError` for a malformed `deployer`, `salt`, `initCode`, or `initCodeHash`.
   */
  predictDeterministicAddress(
    aps: { readonly chain: ApsChain },
    parameters: { readonly deployer: Address.Address; readonly salt: Hex.Hex } & InitCodeOrHash,
  ): Address.Address {
    const deployer = toAddress(parameters.deployer, 'deployer')
    const deterministicSalt = toBytes32(parameters.salt, 'salt')
    const bytecodeHash = initCodeHashOf(parameters)
    const salt = Hash.keccak256(
      AbiParameters.encode(DETERMINISTIC_SALT_PARAMETERS, [DEPLOY_DETERMINISTIC_TAG, deployer, deterministicSalt]),
    )
    return ContractAddress.fromCreate2({
      from: aps.chain.contracts.contractFactory,
      salt,
      bytecodeHash,
    })
  },
}
