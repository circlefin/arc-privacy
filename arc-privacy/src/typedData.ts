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

import { Secp256k1, Signature, TypedData, type Address, type Hex } from 'ox'

import type { ApsSignTypedData } from './context'
import type { ApsDomain } from './domain'
import { InvalidSignatureError, SignerMismatchError } from './errors'
import type { APS_EIP712_TYPES } from './generated'
import type { ApsPermitPrimaryType } from './permit'
import type { ApsQueryPrimaryType } from './query'
import { normalizeApsSignature } from './signature'

/** One field of an EIP-712 struct type. */
export type ApsTypedDataField = { name: string; type: string }

/**
 * The EIP-712 types an APS payload is signed as: the transaction type, `ApsQueryRequest`, which every
 * signed query kind uses, and `ApsPermit`.
 */
export type ApsPrimaryType = keyof typeof APS_EIP712_TYPES | ApsQueryPrimaryType | ApsPermitPrimaryType

/**
 * EIP-712 typed data for one APS payload, in the shape viem's `signTypedData` takes. `types` holds
 * only the signed type and no `EIP712Domain`, which is the shape ethers' `signTypedData(domain,
 * types, message)` takes.
 */
export type ApsTypedData<primaryType extends ApsPrimaryType = ApsPrimaryType, message = Record<string, unknown>> = {
  domain: ApsDomain
  types: Record<string, ApsTypedDataField[]>
  primaryType: primaryType
  message: message
}

/** A mutable copy of a generated field list, for libraries that do not take readonly arrays. */
export function typedDataFields(
  fields: readonly { readonly name: string; readonly type: string }[],
): ApsTypedDataField[] {
  return fields.map(({ name, type }) => ({ name, type }))
}

/**
 * Signs `typedData` with `aps.sign` and normalizes the signature. When `aps.address` is set, throws
 * `InvalidSignatureError` if the signature recovers no public key, and `SignerMismatchError` if it
 * recovers another address.
 */
export async function signApsTypedData(
  aps: { readonly sign: ApsSignTypedData; readonly address?: Address.Address | undefined },
  typedData: ApsTypedData,
): Promise<Hex.Hex> {
  const signature = normalizeApsSignature(await aps.sign(typedData))
  if (aps.address !== undefined) {
    const recovered = recoverApsSigner(typedData, signature)
    if (recovered !== aps.address.toLowerCase()) throw new SignerMismatchError(aps.address, recovered)
  }
  return signature
}

/**
 * The address that signed `typedData`, in lower case. Throws `InvalidSignatureError` if the
 * signature recovers no public key.
 */
export function recoverApsSigner(typedData: ApsTypedData, signature: Hex.Hex): Address.Address {
  const payload = TypedData.getSignPayload(typedData as never)
  try {
    const recovered = Secp256k1.recoverAddress({ payload, signature: Signature.fromHex(signature) })
    return recovered.toLowerCase() as Address.Address
  } catch {
    throw new InvalidSignatureError('signature does not recover a secp256k1 public key')
  }
}
