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

// Adapts an EIP-1193 browser wallet provider (such as `window.ethereum`) to the fields
// `createApsContext` takes, plus a change listener for account, chain, and disconnect events.

import { Address, Hex } from 'ox'

import type { ApsChain } from './chains'
import { ARC_NATIVE_CURRENCY } from './constants'
import type { ApsSendTransaction, ApsSignTypedData } from './context'
import { InvalidChainError, InvalidResponseError, InvalidWalletError } from './errors'
import type { ApsTypedData } from './typedData'
import { HEX_QUANTITY, assertChainId, toAddress } from './utils'

/**
 * The parts of an EIP-1193 provider the adapter uses, such as `window.ethereum`. A provider
 * without `on` and `removeListener` works, but `onChange` hears no wallet events.
 */
export type ApsWalletProvider = {
  request(args: { method: string; params?: readonly unknown[] | object | undefined }): Promise<unknown>
  on?(event: string, listener: (payload: unknown) => void): unknown
  removeListener?(event: string, listener: (payload: unknown) => void): unknown
}

/** Why a wallet stopped serving its account on its chain: the EIP-1193 event that reported it. */
export type ApsWalletChange = 'accountsChanged' | 'chainChanged' | 'disconnect'

/**
 * A connected wallet ready for `createApsContext`. Spread `...wallet` into `createApsContext` or a
 * connection, or pass `address` and `sign` alone when a relayer sends the Arc transactions.
 */
export type ApsWallet = {
  /** The APS signer, in lower case. */
  readonly address: Address.Address
  /** Signs APS typed data as `address` with `eth_signTypedData_v4`. */
  readonly sign: ApsSignTypedData
  /** Sends an Arc transaction from `address` with `eth_sendTransaction`. */
  readonly send: ApsSendTransaction
  /**
   * Calls `listener` when the wallet stops serving `address` on its chain, and returns a function
   * that removes the listener.
   */
  onChange(listener: (change: ApsWalletChange) => void): () => void
}

/** What `createApsWallet` takes. */
export type CreateApsWalletParameters = {
  readonly provider: ApsWalletProvider
  /**
   * The Arc network the wallet must be on. `eth_chainId` on `provider` must match `chain.id`,
   * because browser wallets sign typed data only for their active chain and send `transact` there.
   */
  readonly chain: ApsChain
  /**
   * The account to use when the wallet lists more than one. Must be a 20-byte address with a valid
   * checksum. Defaults to the wallet's active account (`accounts[0]`).
   */
  readonly address?: string | undefined
  /**
   * Calls `eth_requestAccounts` when `true` (the default), which can open a wallet prompt, or
   * `eth_accounts` when `false` to check an already-connected wallet without prompting.
   */
  readonly requestAccounts?: boolean | undefined
  /**
   * When `true` and the wallet is on another chain, switches with `wallet_switchEthereumChain` and
   * falls back to `wallet_addEthereumChain` on code `4902` when `rpcUrls` is non-empty. Defaults to
   * `false`.
   */
  readonly switchChain?: boolean | undefined
  /** RPC URLs passed to `wallet_addEthereumChain` when `switchChain` falls back on code `4902`. */
  readonly rpcUrls?: readonly string[] | undefined
}

/** The `EIP712Domain` type of the APS domain, which `eth_signTypedData_v4` needs spelled out. */
const EIP712_DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
]

/** The JSON `eth_signTypedData_v4` takes: every `bigint` field is a decimal string. */
function typedDataJson(typedData: ApsTypedData): string {
  const { domain, types, primaryType, message } = typedData
  return JSON.stringify(
    { domain, types: { EIP712Domain: EIP712_DOMAIN, ...types }, primaryType, message },
    (_, value) => (typeof value === 'bigint' ? value.toString() : (value as unknown)),
  )
}

function isSameAddress(candidate: unknown, address: Address.Address): boolean {
  return typeof candidate === 'string' && candidate.toLowerCase() === address
}

function isSameChain(payload: unknown, chainId: number): boolean {
  if (typeof payload === 'number') return Number.isSafeInteger(payload) && payload === chainId
  if (typeof payload === 'string' && HEX_QUANTITY.test(payload)) return BigInt(payload) === BigInt(chainId)
  return false
}

const UNRECOGNIZED_CHAIN_ERROR_CODE = 4902

function isUnrecognizedChainError(error: unknown): boolean {
  const seen = new Set<object>()
  const pending: unknown[] = [error]
  while (pending.length > 0) {
    const current = pending.shift()
    if (typeof current !== 'object' || current === null || seen.has(current)) continue
    seen.add(current)
    const record = current as {
      code?: unknown
      cause?: unknown
      error?: unknown
      info?: { error?: unknown }
      data?: { code?: unknown; originalError?: { code?: unknown } }
    }
    if (record.code === UNRECOGNIZED_CHAIN_ERROR_CODE) return true
    if (record.data?.code === UNRECOGNIZED_CHAIN_ERROR_CODE) return true
    if (record.data?.originalError?.code === UNRECOGNIZED_CHAIN_ERROR_CODE) return true
    pending.push(record.cause, record.error, record.info?.error)
  }
  return false
}

function assertRpcUrls(rpcUrls: readonly string[] | undefined): void {
  if (rpcUrls === undefined) return
  const invalid = () => new InvalidChainError('rpcUrls entries must be valid http(s) URLs without credentials')
  if (!Array.isArray(rpcUrls)) throw invalid()
  for (const entry of rpcUrls) {
    if (typeof entry !== 'string') throw invalid()
    let parsed: URL
    try {
      parsed = new URL(entry)
    } catch {
      throw invalid()
    }
    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      parsed.username.length > 0 ||
      parsed.password.length > 0
    ) {
      throw invalid()
    }
  }
}

function resolveWalletAccount(
  accounts: unknown,
  method: string,
  requested: Address.Address | undefined,
): { readonly account: string; readonly address: Address.Address } {
  if (!Array.isArray(accounts) || accounts.length === 0) {
    throw new InvalidWalletError(`${method} returned no account`)
  }
  if (requested === undefined) {
    const first: unknown = accounts[0]
    if (typeof first !== 'string' || !Address.validate(first)) {
      throw new InvalidWalletError(`${method} returned an invalid account`)
    }
    return { account: first, address: first.toLowerCase() as Address.Address }
  }
  const matched = accounts.find((entry): entry is string => isSameAddress(entry, requested))
  if (matched === undefined) {
    throw new InvalidWalletError('the wallet does not list the requested address')
  }
  return { account: matched, address: requested }
}

async function ensureWalletChain(
  provider: ApsWalletProvider,
  chain: ApsChain,
  switchChain: boolean,
  rpcUrls: readonly string[] | undefined,
): Promise<boolean> {
  const current = await provider.request({ method: 'eth_chainId' })
  if (typeof current !== 'string' || !HEX_QUANTITY.test(current) || !switchChain) {
    assertChainId(current, chain, 'wallet')
    return false
  }
  if (BigInt(current) === BigInt(chain.id)) return false

  const chainId = Hex.fromNumber(chain.id)
  let added = false
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
  } catch (error) {
    if (!isUnrecognizedChainError(error) || rpcUrls === undefined || rpcUrls.length === 0) throw error
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId,
          chainName: chain.name,
          nativeCurrency: { ...ARC_NATIVE_CURRENCY },
          rpcUrls: [...rpcUrls],
        },
      ],
    })
    added = true
  }
  let after = await provider.request({ method: 'eth_chainId' })
  if (added && typeof after === 'string' && HEX_QUANTITY.test(after) && BigInt(after) !== BigInt(chain.id)) {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId }] })
    after = await provider.request({ method: 'eth_chainId' })
  }
  assertChainId(after, chain, 'wallet')
  return true
}

/**
 * Connects an EIP-1193 provider on `chain`. Calls `eth_requestAccounts` by default, or
 * `eth_accounts` when `requestAccounts` is `false`. Uses `address` when given, or `accounts[0]`
 * otherwise, and checks `eth_chainId` against `chain.id`. When `switchChain` is `true` and the
 * wallet is on another chain, switches with `wallet_switchEthereumChain` and falls back to
 * `wallet_addEthereumChain` on code `4902` when `rpcUrls` is non-empty.
 *
 * `onChange` fires on `accountsChanged` when the wallet leaves the bound account (`accounts[0]`
 * when `address` was omitted, or any entry when `address` was given), on `chainChanged` for
 * another chain, and on `disconnect`.
 *
 * Throws `InvalidHexError` for a malformed `address` before any RPC call, `InvalidWalletError`
 * when the provider returns no valid account or does not list `address`, and `InvalidChainError`
 * when `rpcUrls` has an invalid entry or `eth_chainId` does not match `chain.id`.
 */
export async function createApsWallet(parameters: CreateApsWalletParameters): Promise<ApsWallet> {
  const { provider, chain, requestAccounts = true, switchChain = false, rpcUrls } = parameters
  const requested = parameters.address === undefined ? undefined : toAddress(parameters.address, 'wallet address')
  assertRpcUrls(rpcUrls)
  const method = requestAccounts ? 'eth_requestAccounts' : 'eth_accounts'
  let { account, address } = resolveWalletAccount(await provider.request({ method }), method, requested)

  const switched = await ensureWalletChain(provider, chain, switchChain, rpcUrls)
  if (switched) {
    ;({ account, address } = resolveWalletAccount(
      await provider.request({ method: 'eth_accounts' }),
      'eth_accounts',
      requested,
    ))
  }

  return {
    address,
    async sign(typedData) {
      const signature = await provider.request({
        method: 'eth_signTypedData_v4',
        params: [account, typedDataJson(typedData)],
      })
      if (typeof signature !== 'string') throw new InvalidResponseError('eth_signTypedData_v4 returned no signature')
      return signature
    },
    async send({ to, data }) {
      const hash = await provider.request({ method: 'eth_sendTransaction', params: [{ from: account, to, data }] })
      if (typeof hash !== 'string') throw new InvalidResponseError('eth_sendTransaction returned no transaction hash')
      return hash
    },
    onChange(listener) {
      const handlers: Record<ApsWalletChange, (payload: unknown) => void> = {
        accountsChanged: (payload) => {
          const active =
            Array.isArray(payload) &&
            (requested === undefined
              ? isSameAddress(payload[0], address)
              : payload.some((entry) => isSameAddress(entry, address)))
          if (!active) listener('accountsChanged')
        },
        chainChanged: (payload) => {
          if (!isSameChain(payload, chain.id)) listener('chainChanged')
        },
        disconnect: () => listener('disconnect'),
      }
      for (const [event, handler] of Object.entries(handlers)) provider.on?.(event, handler)
      return () => {
        for (const [event, handler] of Object.entries(handlers)) provider.removeListener?.(event, handler)
      }
    },
  }
}
