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

import { Hex } from 'ox'

import type { ApsChain } from './chains'
import { XWING_PUBLIC_KEY_SIZE } from './constants'
import { EnclavePublicKeyMismatchError, InvalidEnclavePublicKeyError, MissingEnclavePublicKeyError } from './errors'
import { deserializePublicKey } from './hpke'
import { APS_RPC_METHODS, type ApsTransport } from './rpc'

/** A parsed enclave public key: its raw wire bytes and the key HPKE seals to. */
export type EnclavePublicKey = {
  readonly hex: Hex.Hex
  readonly cryptoKey: CryptoKey
}

/**
 * Returns `value` as lowercase `0x` hex. A string must be non-empty hex of whole bytes, with or
 * without `0x`, in any case. `parseEnclavePublicKey` checks the length and the key itself.
 */
export function normalizeEnclavePublicKeyHex(value: string | Uint8Array): Hex.Hex {
  if (typeof value !== 'string') {
    if (value.length === 0) {
      throw new InvalidEnclavePublicKeyError('enclave public key must not be empty')
    }
    return Hex.fromBytes(value)
  }
  const digits = value.replace(/^0x/i, '')
  if (digits.length === 0 || digits.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(digits)) {
    throw new InvalidEnclavePublicKeyError('enclave public key is not non-empty byte-aligned hex')
  }
  return `0x${digits.toLowerCase()}`
}

/**
 * Parses an enclave public key so it can be used to seal transactions and queries. Throws
 * `InvalidEnclavePublicKeyError` for a key that is not an X-Wing public key.
 */
export async function parseEnclavePublicKey(value: string | Uint8Array): Promise<EnclavePublicKey> {
  const hex = normalizeEnclavePublicKeyHex(value)
  try {
    return { hex, cryptoKey: await deserializePublicKey(hex) }
  } catch {
    const size = Hex.size(hex)
    throw new InvalidEnclavePublicKeyError(
      size === XWING_PUBLIC_KEY_SIZE
        ? 'enclave public key is not an X-Wing public key'
        : `enclave public key must be ${XWING_PUBLIC_KEY_SIZE} bytes, got ${size}`,
    )
  }
}

/**
 * Runs `arc_privacySector_getPublicKey`. The node does not sign the answer, so an RPC endpoint can
 * return a key of its own and then read every request sealed to it. Pin the network's key on the
 * chain to have `resolveEnclavePublicKey` check the answer.
 */
export async function getEnclavePublicKey(transport: ApsTransport): Promise<Hex.Hex> {
  const key = await transport.request({ method: APS_RPC_METHODS.getPublicKey, params: [] })
  if (typeof key !== 'string') {
    throw new InvalidEnclavePublicKeyError(`${APS_RPC_METHODS.getPublicKey} returned ${JSON.stringify(key)}`)
  }
  return normalizeEnclavePublicKeyHex(key)
}

/**
 * Picks the enclave public key to seal to:
 * - a chain with a pinned key and a transport: fetches the key and throws
 *   `EnclavePublicKeyMismatchError` if it differs from the pinned key;
 * - a pinned key and no transport: the pinned key;
 * - no pinned key and a transport: the fetched key;
 * - neither: throws `MissingEnclavePublicKeyError`.
 */
export async function resolveEnclavePublicKey(parameters: {
  readonly chain: ApsChain
  readonly transport?: ApsTransport | undefined
}): Promise<EnclavePublicKey> {
  const { chain, transport } = parameters
  const pinned = chain.enclavePublicKey === undefined ? undefined : normalizeEnclavePublicKeyHex(chain.enclavePublicKey)
  if (transport === undefined) {
    if (pinned === undefined) {
      throw new MissingEnclavePublicKeyError(
        `${chain.name} pins no enclave public key; pass a transport to fetch it, or pin one with defineApsChain`,
      )
    }
    return parseEnclavePublicKey(pinned)
  }
  const fetched = await getEnclavePublicKey(transport)
  if (pinned !== undefined && fetched !== pinned) throw new EnclavePublicKeyMismatchError(pinned, fetched)
  return parseEnclavePublicKey(fetched)
}
