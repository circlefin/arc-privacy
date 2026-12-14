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

import { Hex, Secp256k1, Signature } from 'ox'

import { InvalidSignatureError } from './errors'

const CURVE_ORDER = Secp256k1.noble.CURVE.n

/**
 * Returns `signature` as the 65-byte `r || s || v` the enclave accepts, with `v` as 27 or 28 and a
 * low `s`. Throws `InvalidSignatureError` for a signature it cannot normalize.
 */
export function normalizeApsSignature(signature: string): Hex.Hex {
  let parsed: Signature.Signature
  try {
    Hex.assert(signature, { strict: true })
    parsed = Signature.fromHex(signature)
    Signature.assert(parsed, { recovered: true })
  } catch (error) {
    throw new InvalidSignatureError(error instanceof Error ? error.message : String(error))
  }
  const { r, s, yParity } = parsed
  if (r === 0n || r >= CURVE_ORDER || s === 0n || s >= CURVE_ORDER) {
    throw new InvalidSignatureError('signature r and s must be in 1..n-1 of the secp256k1 curve order')
  }
  return Signature.toHex(s > CURVE_ORDER / 2n ? { r, s: CURVE_ORDER - s, yParity: yParity === 0 ? 1 : 0 } : parsed)
}
