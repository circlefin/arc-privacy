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

import type { ApsChain } from '../chains'
import type { ApsContext, ApsSendTransaction, ArcTransactionRequest } from '../context'
import { InvalidApsPayloadError, InvalidPayloadSizesError } from '../errors'
import { ApsGasTier } from '../generated'
import type { ArcReceipt } from '../transaction'
import type { WaitOptions } from '../utils'
import { gasTiersAbi } from './abis'
import { arcContractRequest, readArcContract, writeArcContract } from './generic'

/** The gas limit of every tier. */
export type GasTierLimits = { readonly Low: bigint; readonly Medium: bigint; readonly High: bigint }

/** The payload size of every tier, in bytes. */
export type GasTierPayloadSizes = { readonly Low: number; readonly Medium: number; readonly High: number }

/**
 * The payload sizes of a context, kept until `refresh` reads them again. Contexts spread from one
 * connection share the same object, so a refresh updates all of them.
 */
export type PayloadSizesContext = {
  /** The kept payload size of every tier. */
  readonly current: GasTierPayloadSizes
  /** The kept payload size of `tier`. */
  of(tier: ApsGasTier): number
  /**
   * Reads every payload size from GasTiers again and keeps them. Calls made while a refresh runs
   * share it. On a failed read the old sizes stay. It reads through the transport this object was
   * created with, so a context moved to a new `transport` needs a new `PayloadSizesContext`.
   */
  refresh(): Promise<GasTierPayloadSizes>
}

const TIER_NAMES = {
  [ApsGasTier.Low]: 'Low',
  [ApsGasTier.Medium]: 'Medium',
  [ApsGasTier.High]: 'High',
} as const satisfies { [K in ApsGasTier]: keyof GasTierPayloadSizes }
const MAX_UINT32 = 2 ** 32 - 1

/** Whether `value` is a known `ApsGasTier` (`Low`, `Medium`, or `High`). */
export function isApsGasTier(value: unknown): value is ApsGasTier {
  return typeof value === 'number' && value in TIER_NAMES
}

function tierName(tier: ApsGasTier): keyof GasTierPayloadSizes {
  if (!isApsGasTier(tier)) throw new InvalidApsPayloadError(`gas tier ${String(tier)} is not Low, Medium, or High`)
  return TIER_NAMES[tier]
}

function checkedPayloadSizes(sizes: GasTierPayloadSizes): GasTierPayloadSizes {
  if (typeof sizes !== 'object' || sizes === null) {
    throw new InvalidPayloadSizesError(`payload sizes must be an object, got ${sizes === null ? 'null' : typeof sizes}`)
  }
  for (const name of Object.values(TIER_NAMES)) {
    const size = sizes[name]
    if (!Number.isSafeInteger(size) || size < 0 || size > MAX_UINT32) {
      throw new InvalidPayloadSizesError(
        `the ${name} payload size must be a uint32 number, got ${typeof size} ${String(size)}`,
      )
    }
  }
  return Object.freeze({ Low: sizes.Low, Medium: sizes.Medium, High: sizes.High })
}

/**
 * Builds the payload sizes of a context. Keeps `sizes` when given, else reads them from GasTiers on
 * `aps.transport`. `refresh` always reads from GasTiers. Throws `InvalidPayloadSizesError` for
 * sizes that are not an object of uint32 numbers.
 */
export async function createPayloadSizesContext(
  aps: Pick<ApsContext, 'transport' | 'chain'>,
  sizes?: GasTierPayloadSizes,
): Promise<PayloadSizesContext> {
  let current = checkedPayloadSizes(sizes === undefined ? await gasTiers.getPayloadSizes(aps) : sizes)
  let refreshing: Promise<GasTierPayloadSizes> | undefined
  return Object.freeze({
    get current() {
      return current
    },
    of: (tier: ApsGasTier) => current[tierName(tier)],
    refresh() {
      refreshing ??= gasTiers
        .getPayloadSizes(aps)
        .then((fresh) => (current = checkedPayloadSizes(fresh)))
        .finally(() => (refreshing = undefined))
      return refreshing
    },
  })
}

/**
 * Helpers for GasTiers on Arc. `transact` charges at least the selected tier's limit on Arc, and
 * the enclave runs the private transaction with that limit. `sealApsTransaction` pads every
 * transaction to its tier's payload size, so every ciphertext in a tier has the same length. These
 * helpers read GasTiers on every call. A context keeps the sizes in `aps.payloadSizes` instead.
 */
export const gasTiers = {
  /** The gas limit of `tier`. A limit of 0 means `transact` reverts for that tier. */
  async getLimit(aps: Pick<ApsContext, 'transport' | 'chain'>, tier: ApsGasTier): Promise<bigint> {
    return readArcContract(aps, {
      address: aps.chain.contracts.gasTiers,
      abi: gasTiersAbi,
      functionName: 'gasTierLimit',
      args: [tier],
    })
  },

  /** The gas limit of every tier. */
  async getLimits(aps: Pick<ApsContext, 'transport' | 'chain'>): Promise<GasTierLimits> {
    const [Low, Medium, High] = await Promise.all(
      [ApsGasTier.Low, ApsGasTier.Medium, ApsGasTier.High].map((tier) => gasTiers.getLimit(aps, tier)),
    )
    return { Low, Medium, High }
  },

  /**
   * The Arc transaction that sets the gas limit of `tier`. Only the GasTiers owner may send it. The
   * limits must stay strictly increasing from `Low` to `High`, and `Low` must be above 0. On a
   * deployment with every limit at 0, set `High` first, then `Medium`, then `Low`.
   */
  setLimitRequest(aps: { readonly chain: ApsChain }, tier: ApsGasTier, limit: bigint): ArcTransactionRequest {
    return arcContractRequest({
      address: aps.chain.contracts.gasTiers,
      abi: gasTiersAbi,
      functionName: 'setGasTierLimit',
      args: [tier, limit],
    })
  },

  /** Sets the gas limit of `tier` through `send` and waits for the receipt. GasTiers owner only. */
  setLimit(
    aps: Pick<ApsContext, 'transport' | 'chain'> & { readonly send: ApsSendTransaction },
    tier: ApsGasTier,
    limit: bigint,
    options?: WaitOptions,
  ): Promise<ArcReceipt> {
    return writeArcContract(
      aps,
      { address: aps.chain.contracts.gasTiers, abi: gasTiersAbi, functionName: 'setGasTierLimit', args: [tier, limit] },
      options,
    )
  },

  /**
   * The size in bytes that a transaction of `tier` is padded to before sealing. `transact` accepts
   * only a ciphertext of this size plus `TRANSACTION_HPKE_OVERHEAD_SIZE`. When GasTiers emits
   * `GasTierPayloadSizeUpdated`, call `aps.payloadSizes.refresh()` so contexts seal to the new size.
   */
  async getPayloadSize(aps: Pick<ApsContext, 'transport' | 'chain'>, tier: ApsGasTier): Promise<number> {
    return readArcContract(aps, {
      address: aps.chain.contracts.gasTiers,
      abi: gasTiersAbi,
      functionName: 'gasTierPayloadSize',
      args: [tier],
    })
  },

  /** The payload size of every tier. */
  async getPayloadSizes(aps: Pick<ApsContext, 'transport' | 'chain'>): Promise<GasTierPayloadSizes> {
    const [Low, Medium, High] = await Promise.all(
      [ApsGasTier.Low, ApsGasTier.Medium, ApsGasTier.High].map((tier) => gasTiers.getPayloadSize(aps, tier)),
    )
    return { Low, Medium, High }
  },

  /**
   * The Arc transaction that sets the payload size of `tier`. Only the GasTiers owner may send it.
   * The sizes must stay strictly increasing from `Low` to `High`, and `Low` must be above 0. A
   * ciphertext sealed to the old size then makes `transact` revert, so its sender must call
   * `aps.payloadSizes.refresh()` and seal again.
   */
  setPayloadSizeRequest(aps: { readonly chain: ApsChain }, tier: ApsGasTier, size: number): ArcTransactionRequest {
    return arcContractRequest({
      address: aps.chain.contracts.gasTiers,
      abi: gasTiersAbi,
      functionName: 'setGasTierPayloadSize',
      args: [tier, size],
    })
  },

  /** Sets the payload size of `tier` through `send` and waits for the receipt. GasTiers owner only. */
  setPayloadSize(
    aps: Pick<ApsContext, 'transport' | 'chain'> & { readonly send: ApsSendTransaction },
    tier: ApsGasTier,
    size: number,
    options?: WaitOptions,
  ): Promise<ArcReceipt> {
    return writeArcContract(
      aps,
      {
        address: aps.chain.contracts.gasTiers,
        abi: gasTiersAbi,
        functionName: 'setGasTierPayloadSize',
        args: [tier, size],
      },
      options,
    )
  },
}
