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

// Helpers for tests that stand in for the enclave: a random enclave key pair, opening sealed
// requests, decoding the signed wires, and sealing answers.

import { AbiParameters, type Hex } from 'ox'

import type { ApsQueryKind } from './generated'
import { PERMIT_APS_QUERY_WIRE, type SignedApsPermit } from './permit'
import { SIGNED_APS_QUERY_WIRE, type ApsQuery } from './query'
import { toHex } from './utils'

export { generateEnclaveKeyPair, openPermitQuery, openQuery, openTransaction, sealUserResponse } from './hpke'
export { unpadTransactionWire } from './transaction'

/**
 * The inverse of `encodeSignedApsQuery`: the query the wire carries and its signature. Read what
 * the query asks with `decodeApsQuery(query.message.kind, query.message.query)`.
 */
export function decodeSignedApsQuery(wire: string): { query: ApsQuery; signature: Hex.Hex } {
  const [{ request, resultPublicKey, signature }] = AbiParameters.decode(SIGNED_APS_QUERY_WIRE, toHex(wire, 'wire'))
  return { query: { message: request, resultPublicKey }, signature }
}

/**
 * The inverse of `encodeApsPermitQuery`: the query encoding the wire carries and the signed permit.
 * Read what the query asks with `decodeApsQuery(kind, query)`.
 */
export function decodeApsPermitQuery(wire: string): { kind: ApsQueryKind; query: Hex.Hex; permit: SignedApsPermit } {
  const [{ kind, query, resultPublicKey, permit, permitSignature }] = AbiParameters.decode(
    PERMIT_APS_QUERY_WIRE,
    toHex(wire, 'wire'),
  )
  return {
    kind: kind as ApsQueryKind,
    query,
    permit: { message: { ...permit, resources: [...permit.resources] }, resultPublicKey, signature: permitSignature },
  }
}
