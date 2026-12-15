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

import type { Address } from 'ox'

import type { ApsChain } from './chains'
import { APS_EIP712_DOMAIN_NAME, APS_EIP712_DOMAIN_VERSION, PRIVACY_SECTOR_PRECOMPILE_ADDRESS } from './constants'

/** The EIP-712 domain of every APS transaction and query. */
export type ApsDomain = {
  readonly name: string
  readonly version: string
  readonly chainId: number
  readonly verifyingContract: Address.Address
}

/**
 * The EIP-712 domain the enclave checks signatures against. A signature made for another chain ID
 * does not fail: it recovers a different signer, and the enclave answers for that signer.
 */
export function apsDomain(aps: { readonly chain: ApsChain }): ApsDomain {
  return {
    name: APS_EIP712_DOMAIN_NAME,
    version: APS_EIP712_DOMAIN_VERSION,
    chainId: aps.chain.id,
    verifyingContract: PRIVACY_SECTOR_PRECOMPILE_ADDRESS,
  }
}
