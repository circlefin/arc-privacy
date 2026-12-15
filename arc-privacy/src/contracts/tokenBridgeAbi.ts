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

// The CCTPx contracts live in evm-cctpx-contracts, outside this repository, so `make
// arc-privacy-abis` cannot generate their ABI. `tokenBridgeAbi` is copied from
// `ICrossChainTokenService` at the commit that scripts/hardhat/token-bridge/package.json pins, and
// must change with it. `bridgedTokenAbi` is the ERC-20 subset that a token bridge caller uses.

/** The part of the CCTPx `ICrossChainTokenService` ABI that shield and unshield use. */
export const tokenBridgeAbi = [
  {
    type: 'function',
    name: 'crossChainTransfer',
    stateMutability: 'payable',
    inputs: [
      { name: 'tokenId', type: 'bytes32' },
      { name: 'amount', type: 'uint256' },
      { name: 'destinationDomain', type: 'uint32' },
      { name: 'destinationAddress', type: 'bytes' },
      { name: 'destinationCaller', type: 'bytes32' },
      { name: 'minFinalityThreshold', type: 'uint32' },
      {
        name: 'claim',
        type: 'tuple',
        components: [
          { name: 'signedQuote', type: 'bytes' },
          { name: 'refundAddress', type: 'address' },
        ],
      },
      { name: 'autoExecuteHookData', type: 'bool' },
      { name: 'hookData', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'resolveTokenManager',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'bytes32' }],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'function',
    name: 'resolveTokenAddress',
    stateMutability: 'view',
    inputs: [{ name: 'tokenId', type: 'bytes32' }],
    outputs: [{ name: '', type: 'address' }],
  },
  {
    type: 'event',
    name: 'TransferDelivered',
    anonymous: false,
    inputs: [
      { name: 'tokenId', type: 'bytes32', indexed: true },
      { name: 'transferRecipient', type: 'address', indexed: true },
      { name: 'sourceDomain', type: 'uint32', indexed: false },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'hookDataHash', type: 'bytes32', indexed: false },
    ],
  },
] as const

/** The ERC-20 entries of a bridged token, such as USDC or APS USDC: the allowance a transfer needs, and the balance. */
export const bridgedTokenAbi = [
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const
