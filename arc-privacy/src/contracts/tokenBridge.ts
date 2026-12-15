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

import { AbiParameters, Hex, type Address } from 'ox'

import type { ApsChain, ApsTokenBridge } from '../chains'
import { APS_SECTOR_ID, ARC_SECTOR_ID } from '../constants'
import type { ApsContext, ApsQueryContext, ApsSendContext, ApsSendTransaction, ArcTransactionRequest } from '../context'
import { InvalidTokenBridgeTransferError, MissingContractError } from '../errors'
import { ApsGasTier } from '../generated'
import { apsPermitOf } from '../query'
import type { SuccessfulSubmitApsTransactionResult } from '../result'
import {
  apsExpiry,
  assertExecutable,
  assertTransactionFitsTier,
  canonicalTransaction,
  type ArcReceipt,
  type SubmitApsTransactionOptions,
  type SubmitApsTransactionResult,
} from '../transaction'
import { assertWaitOptions, throwIfAborted, toAddress, toHex, type WaitOptions } from '../utils'
import { bridgedTokenAbi, tokenBridgeAbi } from './abis'
import {
  apsContractData,
  arcContractRequest,
  readApsContract,
  readArcContract,
  writeApsContract,
  writeArcContract,
  type ApsWriteOptions,
} from './generic'

/** The `minFinalityThreshold` of every transfer: CCTP's threshold for a finalized source block. */
const FINALITY_THRESHOLD_FINALIZED = 2000
const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'
const ZERO_BYTES32 = `0x${'00'.repeat(32)}` as const

const QUOTE_VERSION = '0x01'
const SIGNED_QUOTE_PARAMETERS = [
  {
    type: 'tuple',
    components: [
      {
        type: 'tuple[]',
        name: 'items',
        components: [
          { type: 'string', name: 'quoteType' },
          { type: 'bytes32', name: 'quoteArgsHash' },
          { type: 'uint256', name: 'amount' },
        ],
      },
      { type: 'uint256', name: 'expiry' },
      { type: 'address', name: 'feeToken' },
      { type: 'uint256', name: 'nonce' },
      { type: 'bytes', name: 'signature' },
    ],
  },
] as const

/** The fields of a shield or an unshield. */
export type TokenBridgeTransfer = {
  /** The amount to move, in the token's base units. Must be above 0. */
  readonly amount: bigint
  /** The account that receives the tokens on the other side. Must not be the zero address. */
  readonly recipient: Address.Address
  /**
   * The version-prefixed signed fee quote. Defaults to `zeroFeeQuote()`. The helpers send no
   * value and pay no fee, so they work only with the PrivacySector fee service, which charges
   * nothing.
   */
  readonly signedQuote?: Hex.Hex | undefined
  /** The account the fee service attributes a refund to. Defaults to the zero address, which means no refund target. */
  readonly refundAddress?: Address.Address | undefined
}

/**
 * The signed quote that the bridge's PrivacySectorFeeService accepts: version byte `0x01`, then a
 * quote with no items, zero expiry, the zero fee token, zero nonce, and a zeroed 65-byte signature.
 * That fee service charges nothing and does not check the signature. It reverts for a quote with a
 * non-zero total or fee token.
 */
export function zeroFeeQuote(): Hex.Hex {
  const quote = AbiParameters.encode(SIGNED_QUOTE_PARAMETERS, [
    {
      items: [],
      expiry: 0n,
      feeToken: ZERO_ADDRESS,
      nonce: 0n,
      signature: `0x${'00'.repeat(65)}`,
    },
  ])
  return Hex.concat(QUOTE_VERSION, quote)
}

function tokenBridgeOf(chain: ApsChain): ApsTokenBridge {
  if (chain.contracts.tokenBridge === undefined) {
    // A bridge is deployed after genesis, so it is often deployed but missing from the chain.
    throw new MissingContractError(
      'Token bridge',
      chain.name,
      `Token bridge is not set on ${chain.name}: set \`contracts.tokenBridge\``,
    )
  }
  return chain.contracts.tokenBridge
}

/** Sector tag identifying whether a resolved token bridge side belongs to Arc or APS. */
export type TokenBridgeSector = 'arc' | 'aps'

/** The resolved token address and TokenManager (allowance spender) for one side of the token bridge. */
export type TokenBridgeSide<Sector extends TokenBridgeSector = TokenBridgeSector> = {
  readonly sector: Sector
  readonly token: Address.Address
  readonly tokenManager: Address.Address
}

/** The resolved Arc token address and Arc TokenManager returned by `tokenBridge.resolveArc`. */
export type ArcTokenBridgeSide = TokenBridgeSide<'arc'>

/** The resolved APS token address and APS TokenManager returned by `tokenBridge.resolveAps`. */
export type ApsTokenBridgeSide = TokenBridgeSide<'aps'>

/** What `tokenBridge.ensureArcAllowance` takes. */
export type EnsureArcAllowanceParameters = {
  /** Minimum allowance required, in the token's base units. Must be above 0. */
  readonly amount: bigint
  /**
   * Token owner whose allowance is checked. Defaults to `aps.address`. Pass the Arc sender account
   * explicitly when `aps.send` submits from a different account than `aps.address`.
   */
  readonly owner?: Address.Address | undefined
  /** Pre-resolved Arc token and TokenManager. Resolved via `resolveArc` when omitted. */
  readonly resolved?: ArcTokenBridgeSide | undefined
}

/** What `tokenBridge.ensureApsAllowance` takes. */
export type EnsureApsAllowanceParameters = {
  /** Minimum allowance required, in the token's base units. Must be above 0. */
  readonly amount: bigint
  /** Token owner whose allowance is checked. Defaults to `aps.address` or `aps.permit.signer`. */
  readonly owner?: Address.Address | undefined
  /** Pre-resolved APS token and TokenManager. Resolved via `resolveAps` when omitted. */
  readonly resolved?: ApsTokenBridgeSide | undefined
  /** Signer's private nonce for the `approve` transaction. Auto-fetched via `queryApsNonce` when omitted. */
  readonly nonce?: bigint | undefined
  /** Gas tier for the private `approve` transaction. Defaults to `ApsGasTier.Medium`. */
  readonly gasTier?: ApsGasTier | undefined
  /** Expiry for the private `approve` transaction. Defaults to `apsExpiry()`. */
  readonly expiry?: bigint | undefined
}

/** What `tokenBridge.unshield` takes as its transfer and private-write parameters. */
export type UnshieldTransfer = TokenBridgeTransfer &
  Omit<ApsWriteOptions, 'gasTier'> & {
    /** Gas tier for the unshield transaction. Defaults to `ApsGasTier.High`. */
    readonly gasTier?: ApsGasTier | undefined
  }

function assertPositiveAmount(amount: bigint): void {
  if (typeof amount !== 'bigint' || amount <= 0n) {
    throw new InvalidTokenBridgeTransferError('amount must be a bigint above 0')
  }
}

function resolveOwner(
  owner: Address.Address | undefined,
  fallback: Address.Address | undefined,
  missingMessage: string,
): Address.Address {
  const candidate = owner ?? fallback
  if (candidate === undefined) {
    throw new InvalidTokenBridgeTransferError(missingMessage)
  }
  return toAddress(candidate, 'owner')
}

function prepareAllowanceCheck<Sector extends TokenBridgeSector>(
  chain: ApsChain,
  sector: Sector,
  parameters: {
    readonly amount: bigint
    readonly owner?: Address.Address | undefined
    readonly resolved?: TokenBridgeSide<Sector> | undefined
  },
  fallbackOwner: Address.Address | undefined,
  missingOwnerMessage: string,
  options?: WaitOptions,
): { readonly owner: Address.Address; readonly resolved: TokenBridgeSide<Sector> | undefined } {
  tokenBridgeOf(chain)
  assertPositiveAmount(parameters.amount)
  const owner = resolveOwner(parameters.owner, fallbackOwner, missingOwnerMessage)
  let resolved: TokenBridgeSide<Sector> | undefined
  const side = parameters.resolved
  if (side !== undefined) {
    if (typeof side !== 'object' || side === null) {
      throw new InvalidTokenBridgeTransferError(`resolved must be a ${sector} TokenBridgeSide object`)
    }
    if (side.sector !== sector) {
      throw new InvalidTokenBridgeTransferError(
        `resolved.sector must be '${sector}', got ${JSON.stringify(side.sector)}`,
      )
    }
    const token = toAddress(side.token, 'resolved.token')
    const tokenManager = toAddress(side.tokenManager, 'resolved.tokenManager')
    if (token === ZERO_ADDRESS) {
      throw new InvalidTokenBridgeTransferError('resolved.token must not be the zero address')
    }
    if (tokenManager === ZERO_ADDRESS) {
      throw new InvalidTokenBridgeTransferError('resolved.tokenManager must not be the zero address')
    }
    resolved = { sector, token, tokenManager }
  }
  assertWaitOptions(options ?? {})
  throwIfAborted(options?.signal)
  return { owner, resolved }
}

function transferCall(
  service: Address.Address,
  tokenId: Hex.Hex,
  destinationDomain: number,
  transfer: TokenBridgeTransfer,
) {
  const recipient = toAddress(transfer.recipient, 'recipient')
  if (recipient === ZERO_ADDRESS) {
    throw new InvalidTokenBridgeTransferError('recipient must not be the zero address: its delivery reverts')
  }
  assertPositiveAmount(transfer.amount)
  const signedQuote = transfer.signedQuote === undefined ? zeroFeeQuote() : toHex(transfer.signedQuote, 'signedQuote')
  return {
    address: service,
    abi: tokenBridgeAbi,
    functionName: 'crossChainTransfer',
    args: [
      tokenId,
      transfer.amount,
      destinationDomain,
      recipient,
      ZERO_BYTES32,
      FINALITY_THRESHOLD_FINALIZED,
      {
        signedQuote,
        refundAddress: toAddress(transfer.refundAddress ?? ZERO_ADDRESS, 'refundAddress'),
      },
      false,
      '0x',
    ],
  } as const
}

/**
 * Unshields with a private transaction. `gasTier` defaults to `ApsGasTier.High` for execution gas
 * headroom. `Medium` also fits the 1,312-byte unshield wire, while `Low` does not. Returns for
 * every executed outcome unless `options.throwOnRevert` is `true`. Approve the APS TokenManager
 * first with `ensureApsAllowance`.
 */
function unshield(
  aps: ApsSendContext,
  transfer: UnshieldTransfer,
  options: SubmitApsTransactionOptions & { readonly throwOnRevert: true },
): Promise<SuccessfulSubmitApsTransactionResult>
function unshield(
  aps: ApsSendContext,
  transfer: UnshieldTransfer,
  options?: SubmitApsTransactionOptions,
): Promise<SubmitApsTransactionResult>
async function unshield(
  aps: ApsSendContext,
  transfer: UnshieldTransfer,
  options?: SubmitApsTransactionOptions,
): Promise<SubmitApsTransactionResult> {
  const { nonce, gasTier = ApsGasTier.High, expiry } = transfer
  const { apsService, tokenId } = tokenBridgeOf(aps.chain)
  const call = transferCall(apsService, tokenId, ARC_SECTOR_ID, transfer)
  return writeApsContract(aps, { ...call, nonce, gasTier, expiry }, options)
}

/**
 * The CCTPx token bridge between Arc and APS. A shield moves a token from Arc to APS with one Arc
 * transaction: `crossChainTransfer` to the APS sector. An unshield moves it back with the same call
 * as a private transaction. Each service resolves the token and its TokenManager from the bridge's
 * `tokenId`. The helpers throw `MissingContractError` on a chain without `contracts.tokenBridge`.
 *
 * `shield` and `unshield` send only the transfer. Call `ensureArcAllowance` or `ensureApsAllowance`
 * to approve the TokenManager first. MessageBridge delivers the transfer to the other sector later.
 * Track delivery with `messageBridge.parseMessageSent` and `messageBridge.waitForApsDelivery` or
 * `waitForArcDelivery`.
 *
 * The helpers support only the PrivacySector fee service, which charges nothing. An unshield calls
 * that fee service on APS, so it reverts on a network where AccessPolicy has not enrolled it.
 */
export const tokenBridge = {
  /** The Arc TokenManager of the bridge's token: the spender a shield needs an allowance for. */
  async arcTokenManager(aps: Pick<ApsContext, 'transport' | 'chain'>): Promise<Address.Address> {
    const { arcService, tokenId } = tokenBridgeOf(aps.chain)
    return readArcContract(aps, {
      address: arcService,
      abi: tokenBridgeAbi,
      functionName: 'resolveTokenManager',
      args: [tokenId],
    })
  },

  /** The APS TokenManager of the bridge's token: the spender an unshield needs an allowance for. */
  async apsTokenManager(aps: ApsQueryContext): Promise<Address.Address> {
    const { apsService, tokenId } = tokenBridgeOf(aps.chain)
    return readApsContract(aps, {
      address: apsService,
      abi: tokenBridgeAbi,
      functionName: 'resolveTokenManager',
      args: [tokenId],
    })
  },

  /** The bridge's token on Arc, such as USDC. */
  async arcToken(aps: Pick<ApsContext, 'transport' | 'chain'>): Promise<Address.Address> {
    const { arcService, tokenId } = tokenBridgeOf(aps.chain)
    return readArcContract(aps, {
      address: arcService,
      abi: tokenBridgeAbi,
      functionName: 'resolveTokenAddress',
      args: [tokenId],
    })
  },

  /** The bridge's token on APS, such as APS USDC. */
  async apsToken(aps: ApsQueryContext): Promise<Address.Address> {
    const { apsService, tokenId } = tokenBridgeOf(aps.chain)
    return readApsContract(aps, {
      address: apsService,
      abi: tokenBridgeAbi,
      functionName: 'resolveTokenAddress',
      args: [tokenId],
    })
  },

  /** Resolves the Arc token and its TokenManager in parallel. */
  async resolveArc(aps: Pick<ApsContext, 'transport' | 'chain'>): Promise<ArcTokenBridgeSide> {
    tokenBridgeOf(aps.chain)
    const [token, tokenManager] = await Promise.all([tokenBridge.arcToken(aps), tokenBridge.arcTokenManager(aps)])
    return { sector: 'arc', token, tokenManager }
  },

  /**
   * Resolves the APS token and its TokenManager. Runs in parallel when `aps.permit` is set, and
   * sequentially otherwise so interactive wallets do not receive concurrent signing prompts.
   */
  async resolveAps(aps: ApsQueryContext): Promise<ApsTokenBridgeSide> {
    tokenBridgeOf(aps.chain)
    if (apsPermitOf(aps) !== undefined) {
      const [token, tokenManager] = await Promise.all([tokenBridge.apsToken(aps), tokenBridge.apsTokenManager(aps)])
      return { sector: 'aps', token, tokenManager }
    }
    const token = await tokenBridge.apsToken(aps)
    const tokenManager = await tokenBridge.apsTokenManager(aps)
    return { sector: 'aps', token, tokenManager }
  },

  /**
   * Ensures the Arc TokenManager has at least `amount` allowance for `owner`, approving on Arc if
   * needed. Returns the approval receipt, or `undefined` if the allowance is already enough.
   */
  async ensureArcAllowance(
    aps: Pick<ApsContext, 'transport' | 'chain' | 'address'> & { readonly send: ApsSendTransaction },
    parameters: EnsureArcAllowanceParameters,
    options?: WaitOptions,
  ): Promise<ArcReceipt | undefined> {
    const { owner, resolved } = prepareAllowanceCheck(
      aps.chain,
      'arc',
      parameters,
      aps.address,
      'owner is required when aps.address is not set',
      options,
    )
    const { token, tokenManager } = resolved ?? (await tokenBridge.resolveArc(aps))
    throwIfAborted(options?.signal)
    const allowance = await readArcContract(aps, {
      address: token,
      abi: bridgedTokenAbi,
      functionName: 'allowance',
      args: [owner, tokenManager],
    })
    throwIfAborted(options?.signal)
    if (allowance >= parameters.amount) return undefined
    return writeArcContract(
      aps,
      { address: token, abi: bridgedTokenAbi, functionName: 'approve', args: [tokenManager, parameters.amount] },
      options,
    )
  },

  /**
   * Ensures the APS TokenManager has at least `amount` allowance for `owner`, sending a private
   * `approve` if needed. Throws `ApsExecutionError` if the approval reverts or halts. Returns the
   * successful submission result, or `undefined` if the allowance is already enough.
   */
  async ensureApsAllowance(
    aps: ApsSendContext,
    parameters: EnsureApsAllowanceParameters,
    options?: Omit<SubmitApsTransactionOptions, 'throwOnRevert'>,
  ): Promise<SuccessfulSubmitApsTransactionResult | undefined> {
    tokenBridgeOf(aps.chain)
    assertPositiveAmount(parameters.amount)
    const approveGasTier = parameters.gasTier ?? ApsGasTier.Medium
    const approveData = apsContractData({
      abi: bridgedTokenAbi,
      functionName: 'approve',
      args: [ZERO_ADDRESS, parameters.amount],
    })
    if (parameters.expiry !== undefined) assertExecutable({ expiry: parameters.expiry })
    assertTransactionFitsTier(aps.payloadSizes, approveGasTier, approveData)
    if (parameters.nonce !== undefined) {
      // Placeholder non-zero target: validates nonce and expiry bounds before resolving token addresses.
      canonicalTransaction({
        to: aps.chain.contracts.messageBridge,
        data: approveData,
        gasTier: approveGasTier,
        nonce: parameters.nonce,
        expiry: parameters.expiry ?? apsExpiry(),
      })
    }
    const permit = apsPermitOf(aps)
    const knownSigner = aps.address !== undefined ? toAddress(aps.address, 'signer address') : permit?.signer
    const { owner, resolved } = prepareAllowanceCheck(
      aps.chain,
      'aps',
      parameters,
      knownSigner,
      'owner is required when aps.address and aps.permit are not set',
      options,
    )
    if (knownSigner !== undefined && owner !== knownSigner) {
      throw new InvalidTokenBridgeTransferError('owner must match the APS signer')
    }
    const { token, tokenManager } = resolved ?? (await tokenBridge.resolveAps(aps))
    throwIfAborted(options?.signal)
    const allowance = await readApsContract(aps, {
      address: token,
      abi: bridgedTokenAbi,
      functionName: 'allowance',
      args: [owner, tokenManager],
    })
    throwIfAborted(options?.signal)
    if (allowance >= parameters.amount) return undefined
    return writeApsContract(
      aps,
      {
        address: token,
        abi: bridgedTokenAbi,
        functionName: 'approve',
        args: [tokenManager, parameters.amount],
        nonce: parameters.nonce,
        gasTier: approveGasTier,
        expiry: parameters.expiry,
      },
      { ...options, throwOnRevert: true },
    )
  },

  /** The Arc transaction of a shield, for any wallet to send. */
  shieldRequest(aps: { readonly chain: ApsChain }, transfer: TokenBridgeTransfer): ArcTransactionRequest {
    const { arcService, tokenId } = tokenBridgeOf(aps.chain)
    return arcContractRequest(transferCall(arcService, tokenId, APS_SECTOR_ID, transfer))
  },

  /** The `to` and `data` of an `ApsTransaction` that unshields. */
  unshieldRequest(
    aps: { readonly chain: ApsChain },
    transfer: TokenBridgeTransfer,
  ): { to: Address.Address; data: Hex.Hex } {
    const { apsService, tokenId } = tokenBridgeOf(aps.chain)
    const call = transferCall(apsService, tokenId, ARC_SECTOR_ID, transfer)
    return { to: call.address, data: apsContractData(call) }
  },

  /**
   * Shields through `send` and waits for the Arc receipt. The Arc sender moves its own tokens, and
   * the transfer reverts without an allowance of at least `amount` for the Arc TokenManager. Approve
   * the Arc TokenManager first with `ensureArcAllowance`.
   */
  async shield(
    aps: Pick<ApsContext, 'transport' | 'chain'> & { readonly send: ApsSendTransaction },
    transfer: TokenBridgeTransfer,
    options?: WaitOptions,
  ): Promise<ArcReceipt> {
    const { arcService, tokenId } = tokenBridgeOf(aps.chain)
    return writeArcContract(aps, transferCall(arcService, tokenId, APS_SECTOR_ID, transfer), options)
  },

  unshield,
}
