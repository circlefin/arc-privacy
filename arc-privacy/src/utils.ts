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

import { Address, Hex } from 'ox'

import type { ApsChain } from './chains'
import { InvalidChainError, InvalidHexError, InvalidResponseError, InvalidWaitOptionsError } from './errors'

/**
 * How long a wait may take and how often it polls, in milliseconds. `timeoutMs` may be `Infinity`;
 * `intervalMs` must be finite and above 0. When `signal` aborts, the wait rejects with
 * `signal.reason`.
 */
export type WaitOptions = {
  readonly timeoutMs?: number | undefined
  readonly intervalMs?: number | undefined
  readonly signal?: AbortSignal | undefined
}

/** The `timeoutMs` of a wait that sets none. */
export const DEFAULT_WAIT_TIMEOUT_MS = 60_000

/** Throws `InvalidWaitOptionsError` for a `timeoutMs` that is `NaN` or an `intervalMs` that `WaitOptions` forbids. */
export function assertWaitOptions({ timeoutMs, intervalMs }: WaitOptions): void {
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || Number.isNaN(timeoutMs))) {
    throw new InvalidWaitOptionsError(`timeoutMs must be a number, got ${String(timeoutMs)}`)
  }
  if (intervalMs !== undefined && (typeof intervalMs !== 'number' || !Number.isFinite(intervalMs) || intervalMs <= 0)) {
    throw new InvalidWaitOptionsError(`intervalMs must be a finite number above 0, got ${String(intervalMs)}`)
  }
}

/** The largest `uint64`. The EVM cannot increment a nonce at this value. */
export const MAX_UINT64 = 2n ** 64n - 1n

const HEX_BYTES = /^0x(?:[0-9a-fA-F]{2})*$/

// What a rejected input was, without its content: the input can be private calldata.
function describeRejected(value: unknown): string {
  return typeof value === 'string' ? `${value.length} characters` : typeof value
}

/** Whether `value` is `0x`-prefixed hex of whole bytes, in any case. */
export function isHexBytes(value: unknown): value is string {
  return typeof value === 'string' && HEX_BYTES.test(value)
}

/** Returns `value` as lowercase `0x` hex, or throws if it is not hex of whole bytes. */
export function toHex(value: unknown, what: string): Hex.Hex {
  if (!isHexBytes(value)) {
    throw new InvalidHexError(`${what} must be 0x-prefixed hex of whole bytes, got ${describeRejected(value)}`)
  }
  return value.toLowerCase() as Hex.Hex
}

/** Returns `value` as a lowercase address, or throws if it is not an address with a valid checksum. */
export function toAddress(value: unknown, what: string): Address.Address {
  if (typeof value !== 'string' || !Address.validate(value)) {
    throw new InvalidHexError(
      `${what} must be a 20-byte 0x address with a valid checksum, got ${describeRejected(value)}`,
    )
  }
  return value.toLowerCase() as Address.Address
}

/** Returns `value` as lowercase 32-byte `0x` hex, or throws `InvalidHexError`. */
export function toBytes32(value: unknown, what: string): Hex.Hex {
  const hex = toHex(value, what)
  if (Hex.size(hex) !== 32) {
    throw new InvalidHexError(`${what} must be 32 bytes, got ${Hex.size(hex)}`)
  }
  return hex
}

/**
 * Returns `value`, a field of a node's answer, as lowercase `0x` hex of whole bytes, of `size`
 * bytes when given. Throws `InvalidResponseError`, not `InvalidHexError`: the node sent the value,
 * not the caller.
 */
export function answerHex(value: unknown, what: string, size?: number): Hex.Hex {
  if (!isHexBytes(value)) {
    throw new InvalidResponseError(`${what} must be 0x-prefixed hex of whole bytes, got ${describeRejected(value)}`)
  }
  const hex = value.toLowerCase() as Hex.Hex
  if (size !== undefined && Hex.size(hex) !== size) {
    throw new InvalidResponseError(`${what} must be ${size} bytes, got ${Hex.size(hex)}`)
  }
  return hex
}

export const HEX_QUANTITY = /^0x[0-9a-fA-F]+$/

export function parseQuantity(value: unknown, what: string): bigint {
  if (typeof value !== 'string' || !HEX_QUANTITY.test(value)) {
    throw new InvalidResponseError(`${what} must be a hex quantity, got ${JSON.stringify(value)}`)
  }
  return BigInt(value)
}

export function assertChainId(chainId: unknown, chain: ApsChain, what: string): void {
  if (typeof chainId !== 'string' || !HEX_QUANTITY.test(chainId)) {
    throw new InvalidChainError(`eth_chainId must be a hex quantity, got ${JSON.stringify(chainId)}`)
  }
  if (BigInt(chainId) !== BigInt(chain.id)) {
    throw new InvalidChainError(`${what} is on chain ${BigInt(chainId)}, but chain ${chain.name} has id ${chain.id}`)
  }
}

export function abortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason
  const error = new Error('The operation was aborted')
  error.name = 'AbortError'
  return error
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError(signal)
}

/**
 * Sleeps until the next poll interval or `deadline`, whichever is sooner. Throws `timedOut()`
 * without sleeping when `deadline` has already passed.
 */
export async function sleepUntilNextPoll(
  deadline: number,
  intervalMs: number,
  timedOut: () => Error,
  signal?: AbortSignal,
): Promise<void> {
  const remainingMs = deadline - Date.now()
  if (remainingMs <= 0) throw timedOut()
  await sleep(Math.min(intervalMs, remainingMs), signal)
}

export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal)
  await new Promise<void>((resolve) => {
    if (signal === undefined) {
      setTimeout(resolve, ms)
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal.addEventListener('abort', onAbort, { once: true })
  })
  throwIfAborted(signal)
}
