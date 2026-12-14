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

import { Hex, type Address } from 'ox'

import {
  APS_DENYLIST_ADDRESS,
  APS_MESSENGER_ADDRESS,
  APS_USDC_ADDRESS_LOCALDEV,
  ARC_USDC_ADDRESS,
  CONTRACT_FACTORY_ADDRESS,
  GAS_TIERS_ADDRESS,
  GRANT_REGISTRY_ADDRESS,
  MESSAGE_BRIDGE_CONTRACT_ADDRESS,
  PRIVACY_SECTOR_PRECOMPILE_ADDRESS,
  ACCESS_POLICY_ADDRESS,
} from './constants'
import { normalizeEnclavePublicKeyHex } from './enclaveKey'
import { InvalidChainError } from './errors'
import { toAddress, toHex } from './utils'

/**
 * The CCTPx token bridge between Arc and APS for one token. The bridge is deployed after genesis,
 * so its addresses depend on the deployer and no built-in chain sets them.
 */
export type ApsTokenBridge = {
  /** The CrossChainTokenService proxy on Arc. */
  readonly arcService: Address.Address
  /** The CrossChainTokenService proxy on APS. */
  readonly apsService: Address.Address
  /**
   * The bridge's bytes32 ID of the token. Each service resolves its TokenManager and its token,
   * such as USDC on Arc and APS USDC on APS, from it.
   */
  readonly tokenId: Hex.Hex
}

/** The contracts and precompiles a client talks to on one network. */
export type ApsContracts = {
  /** The PrivacySector precompile on Arc. It takes `transact`. */
  readonly privacySector: Address.Address
  /** GasTiers on Arc. It holds the gas limit of each tier. */
  readonly gasTiers: Address.Address
  /** NativeFiatToken (USDC ERC-20 interface) on Arc, at `ARC_USDC_ADDRESS` on every network. */
  readonly arcUsdc: Address.Address
  /** MessageBridge, at the same address on Arc and APS. */
  readonly messageBridge: Address.Address
  /** The APS messenger precompile that MessageBridge calls. */
  readonly apsMessenger: Address.Address
  /** ContractFactory on APS. Every APS contract deployment is a call to it. */
  readonly contractFactory: Address.Address
  /** The APS denylist. A denylisted signer or target is rejected before the transaction runs. */
  readonly apsDenylist: Address.Address
  /**
   * APS USDC on APS, where the chain names it. The localdev APS genesis predeploys it at Arc USDC's
   * address; other networks deploy it after genesis at an address of their own.
   */
  readonly apsUsdc?: Address.Address | undefined
  /** AccessPolicy on APS. Only networks whose APS genesis predeploys it have one. */
  readonly accessPolicy?: Address.Address | undefined
  /** The Grant Registry on APS. Only networks whose APS genesis predeploys it have one. */
  readonly grantRegistry?: Address.Address | undefined
  /** The token bridge that shields and unshields, where the chain names it. */
  readonly tokenBridge?: ApsTokenBridge | undefined
}

/** An Arc network with the Privacy Sector. */
export type ApsChain = {
  /** The Arc chain ID. It is also the EIP-712 `chainId`: APS has no chain ID of its own. */
  readonly id: number
  readonly name: string
  /** The enclave public key pinned for this network, as lowercase `0x` hex. */
  readonly enclavePublicKey?: Hex.Hex | undefined
  readonly contracts: ApsContracts
}

/**
 * The contracts a chain definition opts into. AccessPolicy and the Grant Registry take a flag: when
 * a network's APS genesis predeploys them, as every built-in chain's does, they sit at fixed
 * addresses, because the enclave reads them only there. APS USDC and the token bridge take their
 * addresses, because no fixed address holds them on every network.
 */
export type ApsNetworkContracts = {
  readonly accessPolicy?: boolean | undefined
  readonly grantRegistry?: boolean | undefined
  readonly apsUsdc?: Address.Address | undefined
  readonly tokenBridge?: ApsTokenBridge | undefined
}

/** What `defineApsChain` takes. */
export type ApsChainParameters = {
  readonly id: number
  readonly name: string
  readonly enclavePublicKey?: string | Uint8Array | undefined
  /** The contracts the network has. The `contracts` of an `ApsChain` also fit, so a chain can be copied. */
  readonly contracts?: ApsNetworkContracts | ApsContracts | undefined
}

const PROTOCOL_CONTRACTS = {
  privacySector: PRIVACY_SECTOR_PRECOMPILE_ADDRESS,
  gasTiers: GAS_TIERS_ADDRESS,
  arcUsdc: ARC_USDC_ADDRESS,
  messageBridge: MESSAGE_BRIDGE_CONTRACT_ADDRESS,
  apsMessenger: APS_MESSENGER_ADDRESS,
  contractFactory: CONTRACT_FACTORY_ADDRESS,
  apsDenylist: APS_DENYLIST_ADDRESS,
} as const satisfies ApsContracts

const NETWORK_CONTRACTS = {
  accessPolicy: ACCESS_POLICY_ADDRESS,
  grantRegistry: GRANT_REGISTRY_ADDRESS,
} as const satisfies Required<Pick<ApsContracts, 'accessPolicy' | 'grantRegistry'>>

const FIXED_ADDRESSES: Readonly<Record<string, Address.Address>> = { ...PROTOCOL_CONTRACTS, ...NETWORK_CONTRACTS }

/** `value` as a frozen `ApsTokenBridge` with lowercase addresses. Throws `InvalidChainError` for a bad field. */
function toTokenBridge(value: unknown): ApsTokenBridge {
  if (typeof value !== 'object' || value === null) {
    throw new InvalidChainError(`tokenBridge must be an object, got ${typeof value}`)
  }
  const bridge = value as Record<string, unknown>
  try {
    const tokenId = toHex(bridge.tokenId, 'tokenBridge.tokenId')
    if (Hex.size(tokenId) !== 32) {
      throw new InvalidChainError(`tokenBridge.tokenId must be 32 bytes, got ${Hex.size(tokenId)}`)
    }
    return Object.freeze({
      arcService: toAddress(bridge.arcService, 'tokenBridge.arcService'),
      apsService: toAddress(bridge.apsService, 'tokenBridge.apsService'),
      tokenId,
    })
  } catch (error) {
    if (error instanceof InvalidChainError) throw error
    throw new InvalidChainError(error instanceof Error ? error.message : String(error))
  }
}

/**
 * Builds an `ApsChain` with the fixed protocol addresses, with AccessPolicy and the Grant Registry
 * when `contracts` sets them to `true`, with APS USDC at the address `contracts.apsUsdc` gives, and with
 * the token bridge `contracts.tokenBridge` gives. Throws `InvalidChainError` for a chain ID that is
 * not a positive integer, an empty name, an unknown contract, a contract at an address other than
 * its fixed one, an `apsUsdc` that is not an address, a `tokenBridge` with a service that is not
 * an address or a `tokenId` that is not 32 bytes, or a pinned key that is not byte-aligned hex. A
 * context checks that the key is an X-Wing public key when it parses the key.
 */
export function defineApsChain(parameters: ApsChainParameters): ApsChain {
  const { id, name, enclavePublicKey } = parameters
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new InvalidChainError(`chain id must be a positive integer, got ${String(id)}`)
  }
  if (typeof name !== 'string' || name.length === 0) {
    throw new InvalidChainError('chain name must be a non-empty string')
  }
  const contracts: Record<string, Address.Address | ApsTokenBridge> = { ...PROTOCOL_CONTRACTS }
  for (const [contract, value] of Object.entries(parameters.contracts ?? {})) {
    if (value === undefined || value === false) continue
    if (contract === 'tokenBridge') {
      contracts.tokenBridge = toTokenBridge(value)
      continue
    }
    if (contract === 'apsUsdc') {
      try {
        contracts.apsUsdc = toAddress(value, 'apsUsdc')
      } catch (error) {
        throw new InvalidChainError(error instanceof Error ? error.message : String(error))
      }
      continue
    }
    const fixed = FIXED_ADDRESSES[contract]
    if (fixed === undefined) throw new InvalidChainError(`${contract} is not an APS contract`)
    if (typeof value === 'object') throw new InvalidChainError(`${contract} takes an address or true, got an object`)
    if (value === true) {
      if (!(contract in NETWORK_CONTRACTS)) {
        throw new InvalidChainError(`${contract} is on every network; only accessPolicy and grantRegistry take a flag`)
      }
    } else if (String(value).toLowerCase() !== fixed) {
      throw new InvalidChainError(`${contract} sits at ${fixed} on every network, got ${String(value)}`)
    }
    contracts[contract] = fixed
  }
  let pinned: Hex.Hex | undefined
  try {
    pinned = enclavePublicKey === undefined ? undefined : normalizeEnclavePublicKeyHex(enclavePublicKey)
  } catch (error) {
    throw new InvalidChainError(`${name}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return Object.freeze({
    id,
    name,
    enclavePublicKey: pinned,
    contracts: Object.freeze(contracts as ApsContracts),
  })
}

/** Arc localdev, chain ID 1337. Its APS genesis predeploys AccessPolicy, the Grant Registry, and APS USDC. */
export const apsLocaldev: ApsChain = defineApsChain({
  id: 1337,
  name: 'Arc localdev',
  contracts: { accessPolicy: true, grantRegistry: true, apsUsdc: APS_USDC_ADDRESS_LOCALDEV },
})

/** Arc privacynet, chain ID 5042003. Its APS genesis predeploys AccessPolicy and the Grant Registry, but not APS USDC. */
export const apsPrivacynet: ApsChain = defineApsChain({
  id: 5042003,
  name: 'Arc privacynet',
  contracts: { accessPolicy: true, grantRegistry: true },
})

/** Every built-in chain. */
export const apsChains: readonly ApsChain[] = [apsLocaldev, apsPrivacynet]

/** The built-in chain with this chain ID, or `undefined`. */
export function getApsChain(chainId: number | bigint): ApsChain | undefined {
  return apsChains.find((chain) => chain.id === Number(chainId))
}
