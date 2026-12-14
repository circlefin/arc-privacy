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

import type { ApsChain } from './chains'
import { createPayloadSizesContext, type GasTierPayloadSizes, type PayloadSizesContext } from './contracts/gasTiers'
import { resolveEnclavePublicKey, type EnclavePublicKey } from './enclaveKey'
import type { ApsPermitSession } from './permit'
import type { ApsTransport } from './rpc'
import type { ApsTypedData } from './typedData'
import { assertChainId, toAddress } from './utils'

/**
 * Signs APS typed data and returns the 65-byte signature as hex. The signer is the APS identity: it
 * needs no Arc funds. With viem: `(typedData) => account.signTypedData(typedData)`. With ethers:
 * `(typedData) => wallet.signTypedData(typedData.domain, typedData.types, typedData.message)`.
 */
export type ApsSignTypedData = (typedData: ApsTypedData) => Promise<string>

/** An Arc transaction to send: the call `send` makes. */
export type ArcTransactionRequest = {
  readonly to: Address.Address
  readonly data: Hex.Hex
}

/**
 * Sends an Arc transaction and returns its hash. The sender pays the Arc gas and can be a different
 * account from the APS signer. With viem: `(request) => walletClient.sendTransaction(request)`.
 * With ethers: `async (request) => (await wallet.sendTransaction(request)).hash`.
 */
export type ApsSendTransaction = (request: ArcTransactionRequest) => Promise<string>

/**
 * Everything a call needs, passed as the first argument. It is a plain object. Its only state is
 * the payload sizes in `payloadSizes` and, when set, the permit in `permit`. Nonces are the
 * caller's to track. Each function types it as only the fields it reads.
 */
export type ApsContext = {
  readonly transport: ApsTransport
  readonly chain: ApsChain
  readonly enclavePublicKey: EnclavePublicKey
  /**
   * The payload size of every tier, kept so a seal does not read GasTiers. Call
   * `payloadSizes.refresh()` after the GasTiers owner changes them.
   */
  readonly payloadSizes: PayloadSizesContext
  readonly sign: ApsSignTypedData
  /**
   * The APS signer's address. When set, every signature is checked to recover it, so a wrong
   * signer or domain throws `SignerMismatchError` before anything is sent.
   */
  readonly address?: Address.Address | undefined
  readonly send?: ApsSendTransaction | undefined
  /**
   * A permit, set by `withApsPermit`. When set, every query through this context is a
   * permit query: it is not signed, and the enclave answers it as the permit's signer. A query the
   * permit cannot send throws `ApsPermitError`, and is not signed in its place. To sign a query,
   * use a context without `permit`. The permit sends through the transport and the enclave key of
   * the context it was created with. A private transaction is still signed with `sign`. When
   * `address` is set and another account signed the permit, a query throws `SignerMismatchError`.
   */
  readonly permit?: ApsPermitSession | undefined
}

/** The fields a query needs. The query is signed with `sign`, or sent under `permit` when it is set. */
export type ApsQueryContext = Pick<
  ApsContext,
  'transport' | 'chain' | 'sign' | 'address' | 'enclavePublicKey' | 'permit'
>

/** The fields a public query needs: it has no signer, and it is sent unsealed, so it needs no chain or enclave key. */
export type ApsPublicQueryContext = Pick<ApsContext, 'transport'>

/** The fields a call that sends an Arc transaction needs. */
export type ApsSendContext = ApsQueryContext & Pick<ApsContext, 'payloadSizes'> & { readonly send: ApsSendTransaction }

/** What every context on one network shares. */
export type ApsConnection = Pick<ApsContext, 'transport' | 'chain' | 'enclavePublicKey' | 'payloadSizes'>

/** What `createApsConnection` takes. */
export type CreateApsConnectionParameters = {
  readonly transport: ApsTransport
  readonly chain: ApsChain
  /**
   * The payload sizes to keep. When omitted, they are read from GasTiers on `transport`. A
   * `PayloadSizesContext` is kept as is, so contexts built with it share one refresh, which reads
   * through the transport that context was created with.
   */
  readonly payloadSizes?: GasTierPayloadSizes | PayloadSizesContext | undefined
}

/** What `createApsContext` takes. */
export type CreateApsContextParameters = CreateApsConnectionParameters & {
  readonly sign: ApsSignTypedData
  readonly address?: Address.Address | undefined
  readonly send?: ApsSendTransaction | undefined
}

/**
 * Checks that `transport` is on `chain`, resolves the enclave public key, and reads the payload
 * sizes from GasTiers unless `payloadSizes` gives them, with no signer. If the chain pins a key, the
 * key the RPC returns must match it, or this throws `EnclavePublicKeyMismatchError`. If the chain
 * pins none, the fetched key is used as is. Throws `InvalidPayloadSizesError` for a given size that
 * is not a uint32, before any RPC call. Throws `InvalidChainError` if `eth_chainId` on `transport`
 * is not `chain.id`, before any key or GasTiers error.
 */
export async function createApsConnection(parameters: CreateApsConnectionParameters): Promise<ApsConnection> {
  const { transport, chain } = parameters
  const given = await givenPayloadSizes({ transport, chain }, parameters.payloadSizes)
  const [chainId, enclavePublicKey, payloadSizes] = await Promise.allSettled([
    transport.request({ method: 'eth_chainId' }),
    resolveEnclavePublicKey({ chain, transport }),
    given ?? createPayloadSizesContext({ transport, chain }),
  ])
  if (chainId.status === 'rejected') throw chainId.reason
  assertChainId(chainId.value, chain, 'transport')
  if (enclavePublicKey.status === 'rejected') throw enclavePublicKey.reason
  if (payloadSizes.status === 'rejected') throw payloadSizes.reason
  return { transport, chain, enclavePublicKey: enclavePublicKey.value, payloadSizes: payloadSizes.value }
}

/** Builds a context: `createApsConnection` plus the signer and the sender. */
export async function createApsContext(
  parameters: CreateApsContextParameters & { readonly send: ApsSendTransaction },
): Promise<ApsContext & { readonly send: ApsSendTransaction }>
export async function createApsContext(parameters: CreateApsContextParameters): Promise<ApsContext>
export async function createApsContext(parameters: CreateApsContextParameters): Promise<ApsContext> {
  const { transport, chain, sign, send } = parameters
  const address = parameters.address === undefined ? undefined : toAddress(parameters.address, 'signer address')
  return {
    ...(await createApsConnection({ transport, chain, payloadSizes: parameters.payloadSizes })),
    sign,
    address,
    send,
  }
}

async function givenPayloadSizes(
  aps: Pick<ApsContext, 'transport' | 'chain'>,
  sizes: GasTierPayloadSizes | PayloadSizesContext | undefined,
): Promise<PayloadSizesContext | undefined> {
  if (sizes === undefined) return undefined
  if (typeof sizes === 'object' && sizes !== null && 'refresh' in sizes) return sizes
  return createPayloadSizesContext(aps, sizes)
}
