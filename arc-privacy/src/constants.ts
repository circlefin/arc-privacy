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

import { PRIVACY_SECTOR } from './generated'

export {
  APS_DENYLIST_ADDRESS,
  APS_EIP712_DOMAIN_NAME,
  APS_EIP712_DOMAIN_VERSION,
  APS_MESSENGER_ADDRESS,
  APS_PROTOCOL_CALLER,
  APS_SECTOR_ID,
  APS_USDC_ADDRESS_LOCALDEV,
  ARC_SECTOR_ID,
  CONTRACT_FACTORY_ADDRESS,
  GAS_TIERS_ADDRESS,
  GRANT_REGISTRY_ADDRESS,
  MAX_BLOCK_RECEIPTS_ANSWER_BYTES,
  MAX_COMMITMENT_PAGE_ENTRIES,
  MAX_ENCRYPTED_QUERY_LEN,
  MAX_LOG_RANGE_BLOCKS,
  MAX_LOGS_ANSWER_BYTES,
  MESSAGE_BRIDGE_CONTRACT_ADDRESS,
  PERMIT_LIFETIME_SECS,
  PRIVACY_SECTOR_PRECOMPILE_ADDRESS,
  QUERY_FRESHNESS_FUTURE_SECS,
  QUERY_FRESHNESS_PAST_SECS,
  RECEIPT_RANGE_SELECTOR,
  ACCESS_POLICY_ADDRESS,
} from './generated'

/** Arc NativeFiatToken (USDC ERC-20 interface, 6 decimals), predeployed on every Arc network. */
export const ARC_USDC_ADDRESS = '0x3600000000000000000000000000000000000000' as `0x${string}`

/**
 * Arc's native gas currency, for EIP-3085 `wallet_addEthereumChain` and viem `defineChain`. Native
 * balances use 18 decimals; the ERC-20 interface at `ARC_USDC_ADDRESS` uses 6 decimals.
 */
export const ARC_NATIVE_CURRENCY = Object.freeze({
  name: 'USDC',
  symbol: 'USDC',
  decimals: 18,
} as const)

/** Size in bytes of an X-Wing public key: the enclave key and every query result key. */
export const XWING_PUBLIC_KEY_SIZE = PRIVACY_SECTOR.xwing_public_key_size

/** Size in bytes of the X-Wing encapsulated key at the start of every HPKE ciphertext. */
export const XWING_ENCAPSULATED_KEY_SIZE = PRIVACY_SECTOR.xwing_encapsulated_key_size

/**
 * Bytes HPKE adds to a padded transaction: the X-Wing encapsulated key plus the AEAD tag. `transact`
 * accepts only a ciphertext of the tier's payload size plus this. Arc Privacy Sector Appendix A.2: Table 3
 */
export const TRANSACTION_HPKE_OVERHEAD_SIZE = PRIVACY_SECTOR.transaction_hpke_overhead_size

/**
 * ISO/IEC 7816-4 marker terminating the transaction in its padded HPKE plaintext. Pending addition
 * to Arc Privacy Sector Appendix A.
 */
export const TRANSACTION_PADDING_MARKER = PRIVACY_SECTOR.transaction_padding_marker

/** HPKE `info` label for a transaction sealed to the enclave. Arc Privacy Sector Appendix A.2: Table 4 */
export const TRANSACTION_HPKE_GLOBAL_KEY_INFO = PRIVACY_SECTOR.transaction_hpke_global_key_info

/** HPKE `aad` label for a transaction sealed to the enclave. Arc Privacy Sector Appendix A.2: Table 4 */
export const TRANSACTION_HPKE_GLOBAL_KEY_AAD = PRIVACY_SECTOR.transaction_hpke_global_key_aad

/** HPKE `info` label for a query sealed to the enclave. Pending addition to Arc Privacy Sector Appendix A.2: Table 4 */
export const QUERY_HPKE_GLOBAL_KEY_INFO = PRIVACY_SECTOR.query_hpke_global_key_info

/** HPKE `aad` label for a query sealed to the enclave. Pending addition to Arc Privacy Sector Appendix A.2: Table 4 */
export const QUERY_HPKE_GLOBAL_KEY_AAD = PRIVACY_SECTOR.query_hpke_global_key_aad

/**
 * HPKE `info` label for a permit query sealed to the enclave. Pending addition to Arc Privacy
 * Sector Appendix A.2: Table 4
 */
export const PERMIT_QUERY_HPKE_GLOBAL_KEY_INFO = PRIVACY_SECTOR.permit_query_hpke_global_key_info

/**
 * HPKE `aad` label for a permit query sealed to the enclave. Pending addition to Arc Privacy
 * Sector Appendix A.2: Table 4
 */
export const PERMIT_QUERY_HPKE_GLOBAL_KEY_AAD = PRIVACY_SECTOR.permit_query_hpke_global_key_aad

/** HPKE `info` label for a query answer sealed to the result key. Arc Privacy Sector Appendix A.2: Table 4 */
export const QUERY_HPKE_USER_RESPONSE_INFO = PRIVACY_SECTOR.query_hpke_user_response_info

/** HPKE `aad` label for a query answer sealed to the result key. Arc Privacy Sector Appendix A.2: Table 4 */
export const QUERY_HPKE_USER_RESPONSE_AAD = PRIVACY_SECTOR.query_hpke_user_response_aad
