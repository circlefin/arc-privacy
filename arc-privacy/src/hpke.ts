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

// Arc Privacy Sector Appendix A.2: Table 3
// The HPKE suite the enclave runs: RFC 9180 base mode with X-Wing draft 06 (ML-KEM-768 + X25519),
// HKDF-SHA256, and AES-256-GCM. A ciphertext on the wire is `encapsulated_key || aead_ciphertext`
// with no length prefix.
// Arc Privacy Sector Appendix A.2: Table 4
// Every direction has its own `info` and `aad` labels.

import { Aes256Gcm, CipherSuite, HkdfSha256 } from '@hpke/core'
import { XWing } from '@hpke/hybridkem-x-wing'
import { Bytes, Hex } from 'ox'

import {
  PERMIT_QUERY_HPKE_GLOBAL_KEY_AAD,
  PERMIT_QUERY_HPKE_GLOBAL_KEY_INFO,
  QUERY_HPKE_GLOBAL_KEY_AAD,
  QUERY_HPKE_GLOBAL_KEY_INFO,
  QUERY_HPKE_USER_RESPONSE_AAD,
  QUERY_HPKE_USER_RESPONSE_INFO,
  TRANSACTION_HPKE_GLOBAL_KEY_AAD,
  TRANSACTION_HPKE_GLOBAL_KEY_INFO,
  XWING_ENCAPSULATED_KEY_SIZE,
} from './constants'
import type { EnclavePublicKey } from './enclaveKey'
import { ApsDecryptionError } from './errors'
import { toHex } from './utils'

const suite = new CipherSuite({ kem: new XWing(), kdf: new HkdfSha256(), aead: new Aes256Gcm() })
const textEncoder = new TextEncoder()

/** An X-Wing key pair that receives one query answer. Only `privateKey` can open the answer. */
export type ResultKeyPair = {
  readonly publicKey: CryptoKey
  readonly privateKey: CryptoKey
  /** The raw 1,216-byte public key, as the query carries it. */
  readonly publicKeyHex: Hex.Hex
}

/**
 * Generates a random result key pair. Never derive one from a seed: `@hpke/hybridkem-x-wing`
 * derives a different key pair than the enclave does for the same seed.
 */
export async function generateResultKeyPair(): Promise<ResultKeyPair> {
  const { publicKey, privateKey } = await suite.kem.generateKeyPair()
  return { publicKey, privateKey, publicKeyHex: await serializePublicKey(publicKey) }
}

/** The raw wire bytes of an X-Wing public key. */
export async function serializePublicKey(publicKey: CryptoKey): Promise<Hex.Hex> {
  return Hex.fromBytes(new Uint8Array(await suite.kem.serializePublicKey(publicKey)))
}

/**
 * Parses raw X-Wing public key bytes. The KEM checks only the length, so a trial encapsulation
 * checks the ML-KEM key, which would otherwise fail on the first seal.
 */
export async function deserializePublicKey(publicKey: Hex.Hex): Promise<CryptoKey> {
  const recipientPublicKey = await suite.kem.deserializePublicKey(Bytes.fromHex(publicKey))
  await suite.kem.encap({ recipientPublicKey })
  return recipientPublicKey
}

/**
 * Seals an encoded signed APS transaction to the enclave key. `transact` accepts the ciphertext only
 * if `wire` was padded to its tier's payload size with `padTransactionWire` first.
 */
export async function sealTransactionWire(
  aps: { readonly enclavePublicKey: EnclavePublicKey },
  wire: Hex.Hex,
): Promise<Hex.Hex> {
  return seal(aps.enclavePublicKey.cryptoKey, wire, TRANSACTION_HPKE_GLOBAL_KEY_INFO, TRANSACTION_HPKE_GLOBAL_KEY_AAD)
}

/** Seals an encoded signed APS query to the enclave key: the ciphertext `arc_privacySector_privateQuery` takes. */
export async function sealQueryWire(
  aps: { readonly enclavePublicKey: EnclavePublicKey },
  wire: Hex.Hex,
): Promise<Hex.Hex> {
  return seal(aps.enclavePublicKey.cryptoKey, wire, QUERY_HPKE_GLOBAL_KEY_INFO, QUERY_HPKE_GLOBAL_KEY_AAD)
}

/**
 * Seals an encoded permit query to the enclave key: the ciphertext `arc_privacySector_permitQuery`
 * takes. The permit labels differ from the signed-query labels, so neither path opens the other's
 * ciphertext.
 */
export async function sealPermitQueryWire(
  aps: { readonly enclavePublicKey: EnclavePublicKey },
  wire: Hex.Hex,
): Promise<Hex.Hex> {
  return seal(aps.enclavePublicKey.cryptoKey, wire, PERMIT_QUERY_HPKE_GLOBAL_KEY_INFO, PERMIT_QUERY_HPKE_GLOBAL_KEY_AAD)
}

/** Opens a query answer with the private half of the query's result key. */
export async function openQueryResponse(
  resultKeyPair: { readonly privateKey: CryptoKey },
  sealed: Hex.Hex,
): Promise<Uint8Array> {
  return open(resultKeyPair.privateKey, sealed, QUERY_HPKE_USER_RESPONSE_INFO, QUERY_HPKE_USER_RESPONSE_AAD)
}

/** A random enclave key pair, for a test that stands in for the enclave. */
export async function generateEnclaveKeyPair(): Promise<{ publicKey: EnclavePublicKey; privateKey: CryptoKey }> {
  const { publicKey, privateKey } = await suite.kem.generateKeyPair()
  return { publicKey: { hex: await serializePublicKey(publicKey), cryptoKey: publicKey }, privateKey }
}

/** Opens a sealed transaction as the enclave does and returns the encoded signed transaction. */
export async function openTransaction(enclavePrivateKey: CryptoKey, ciphertext: string): Promise<Hex.Hex> {
  const wire = await open(
    enclavePrivateKey,
    toHex(ciphertext, 'ciphertext'),
    TRANSACTION_HPKE_GLOBAL_KEY_INFO,
    TRANSACTION_HPKE_GLOBAL_KEY_AAD,
  )
  return Hex.fromBytes(wire)
}

/** Opens a sealed query as the enclave does and returns the encoded signed query. */
export async function openQuery(enclavePrivateKey: CryptoKey, ciphertext: string): Promise<Hex.Hex> {
  const wire = await open(
    enclavePrivateKey,
    toHex(ciphertext, 'ciphertext'),
    QUERY_HPKE_GLOBAL_KEY_INFO,
    QUERY_HPKE_GLOBAL_KEY_AAD,
  )
  return Hex.fromBytes(wire)
}

/** Opens a sealed permit query as the enclave does and returns the encoded permit query wire. */
export async function openPermitQuery(enclavePrivateKey: CryptoKey, ciphertext: string): Promise<Hex.Hex> {
  const wire = await open(
    enclavePrivateKey,
    toHex(ciphertext, 'ciphertext'),
    PERMIT_QUERY_HPKE_GLOBAL_KEY_INFO,
    PERMIT_QUERY_HPKE_GLOBAL_KEY_AAD,
  )
  return Hex.fromBytes(wire)
}

/** Seals `plaintext` to a query's result public key, as the enclave seals an answer. */
export async function sealUserResponse(resultPublicKey: string, plaintext: Uint8Array): Promise<Hex.Hex> {
  const recipient = await deserializePublicKey(toHex(resultPublicKey, 'result public key'))
  return seal(recipient, Hex.fromBytes(plaintext), QUERY_HPKE_USER_RESPONSE_INFO, QUERY_HPKE_USER_RESPONSE_AAD)
}

async function seal(recipientPublicKey: CryptoKey, plaintext: Hex.Hex, info: string, aad: string): Promise<Hex.Hex> {
  const sender = await suite.createSenderContext({ recipientPublicKey, info: textEncoder.encode(info) })
  const ciphertext = new Uint8Array(await sender.seal(Bytes.fromHex(plaintext), textEncoder.encode(aad)))
  return Hex.concat(Hex.fromBytes(new Uint8Array(sender.enc)), Hex.fromBytes(ciphertext))
}

async function open(recipientKey: CryptoKey, sealed: Hex.Hex, info: string, aad: string): Promise<Uint8Array> {
  const bytes = Bytes.fromHex(sealed)
  if (bytes.length < XWING_ENCAPSULATED_KEY_SIZE) {
    throw new ApsDecryptionError(
      `ciphertext too short: expected at least ${XWING_ENCAPSULATED_KEY_SIZE} bytes, got ${bytes.length}`,
    )
  }
  try {
    const recipient = await suite.createRecipientContext({
      recipientKey,
      enc: bytes.subarray(0, XWING_ENCAPSULATED_KEY_SIZE),
      info: textEncoder.encode(info),
    })
    return new Uint8Array(await recipient.open(bytes.subarray(XWING_ENCAPSULATED_KEY_SIZE), textEncoder.encode(aad)))
  } catch {
    throw new ApsDecryptionError('ciphertext does not open with this key and these labels')
  }
}
