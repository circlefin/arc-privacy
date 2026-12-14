/**
 * Copyright (c) 2026, Circle Internet Group, Inc. All rights reserved.
 *
 * SPDX-License-Identifier: Apache-2.0
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

export const PRIVACY_SECTOR = {
  "privacy_sector_precompile_address": "0x18000000000000000000000000000000000000ff",
  "version": 0,
  "xwing_public_key_size": 1216,
  "xwing_private_key_size": 32,
  "xwing_encapsulated_key_size": 1120,
  "xwing_derive_ikm_len": 96,
  "transaction_hpke_overhead_size": 1136,
  "communication_hkdf_global_key_seed_info": "arc-aps-communication-hkdf-global-key-seed-info-v1",
  "communication_hkdf_global_keypair_info": "arc-aps-communication-hkdf-global-keypair-info-v1",
  "persistence_hkdf_emission_info": "arc-aps-persistence-hkdf-emission-info-v1",
  "persistence_aead_aad": "arc-aps-persistence-aead-aad-v1",
  "state_root_hkdf_key_info": "arc-aps-state-root-hkdf-key-info-v1",
  "dealer_share_aead_aad": "arc-aps-dealer-share-aead-aad-v1",
  "message_bridge_hkdf_system_account_info": "arc-aps-message-bridge-hkdf-system-account-info-v1",
  "log_index_hkdf_key_info": "arc-aps-log-index-hkdf-key-info-v1",
  "transaction_hpke_global_key_info": "arc-aps-transaction-hpke-global-key-info-v1",
  "transaction_hpke_global_key_aad": "arc-aps-transaction-hpke-global-key-aad-v1",
  "query_hpke_global_key_info": "arc-aps-query-hpke-global-key-info-v1",
  "query_hpke_global_key_aad": "arc-aps-query-hpke-global-key-aad-v1",
  "permit_query_hpke_global_key_info": "arc-aps-permit-query-hpke-global-key-info-v1",
  "permit_query_hpke_global_key_aad": "arc-aps-permit-query-hpke-global-key-aad-v1",
  "query_hpke_user_response_info": "arc-aps-query-hpke-user-response-info-v1",
  "query_hpke_user_response_aad": "arc-aps-query-hpke-user-response-aad-v1",
  "transaction_padding_marker": 128
} as const

export const APS_EIP712_DOMAIN_NAME = "Arc Privacy Sector"
export const APS_EIP712_DOMAIN_VERSION = "1"

export const PRIVACY_SECTOR_PRECOMPILE_ADDRESS = "0x18000000000000000000000000000000000000ff" as `0x${string}`
export const APS_MESSENGER_ADDRESS = "0x1800000000000000000000000000000000000005" as `0x${string}`
export const APS_PROTOCOL_CALLER = "0x3600000000000000000000000000000000000006" as `0x${string}`
export const MESSAGE_BRIDGE_CONTRACT_ADDRESS = "0x3600000000000000000000000000000000000005" as `0x${string}`
export const GAS_TIERS_ADDRESS = "0x360000000000000000000000000000000000000b" as `0x${string}`
export const ACCESS_POLICY_ADDRESS = "0x3600000000000000000000000000000000000007" as `0x${string}`
export const GRANT_REGISTRY_ADDRESS = "0x3600000000000000000000000000000000000008" as `0x${string}`
export const CONTRACT_FACTORY_ADDRESS = "0x360000000000000000000000000000000000000a" as `0x${string}`
export const APS_DENYLIST_ADDRESS = "0x3600000000000000000000000000000000000009" as `0x${string}`
export const APS_USDC_ADDRESS_LOCALDEV = "0x3600000000000000000000000000000000000000" as `0x${string}`
export const RECEIPT_RANGE_SELECTOR = "0x45da98ee0ebfef2e6eed98dbb12759ab7753ae571579bc56affe4421f6edce4f" as `0x${string}`

export const QUERY_FRESHNESS_PAST_SECS = 90
export const QUERY_FRESHNESS_FUTURE_SECS = 30
export const MAX_LOG_RANGE_BLOCKS = 1024
export const MAX_LOGS_ANSWER_BYTES = 16777216
export const MAX_ENCRYPTED_QUERY_LEN = 1048576
export const MAX_BLOCK_RECEIPTS_ANSWER_BYTES = 16777216
export const MAX_COMMITMENT_PAGE_ENTRIES = 1024
export const PERMIT_LIFETIME_SECS = 1800
export const ARC_SECTOR_ID = 1
export const APS_SECTOR_ID = 2
