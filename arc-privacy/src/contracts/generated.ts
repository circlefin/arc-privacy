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

//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// GasTiers
//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

export const gasTiersAbi = [
  { type: 'constructor', inputs: [], stateMutability: 'nonpayable' },
  {
    type: 'function',
    inputs: [],
    name: 'GAS_TIERS_STORAGE_LOCATION',
    outputs: [{ name: '', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [],
    name: 'acceptOwnership',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'gasTier', internalType: 'enum GasTiers.GasTier', type: 'uint8' },
    ],
    name: 'gasTierLimit',
    outputs: [{ name: 'limit', internalType: 'uint64', type: 'uint64' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'gasTier', internalType: 'enum GasTiers.GasTier', type: 'uint8' },
    ],
    name: 'gasTierPayloadSize',
    outputs: [{ name: 'size', internalType: 'uint32', type: 'uint32' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'initialOwner', internalType: 'address', type: 'address' },
      { name: 'limits', internalType: 'uint64[3]', type: 'uint64[3]' },
      { name: 'payloadSizes', internalType: 'uint32[3]', type: 'uint32[3]' },
    ],
    name: 'initialize',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [],
    name: 'owner',
    outputs: [{ name: '', internalType: 'address', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [],
    name: 'pendingOwner',
    outputs: [{ name: '', internalType: 'address', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [],
    name: 'renounceOwnership',
    outputs: [],
    stateMutability: 'pure',
  },
  {
    type: 'function',
    inputs: [
      { name: 'gasTier', internalType: 'enum GasTiers.GasTier', type: 'uint8' },
      { name: 'limit', internalType: 'uint64', type: 'uint64' },
    ],
    name: 'setGasTierLimit',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'gasTier', internalType: 'enum GasTiers.GasTier', type: 'uint8' },
      { name: 'size', internalType: 'uint32', type: 'uint32' },
    ],
    name: 'setGasTierPayloadSize',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [{ name: 'newOwner', internalType: 'address', type: 'address' }],
    name: 'transferOwnership',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'gasTier',
        internalType: 'enum GasTiers.GasTier',
        type: 'uint8',
        indexed: true,
      },
      { name: 'limit', internalType: 'uint64', type: 'uint64', indexed: false },
    ],
    name: 'GasTierLimitUpdated',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'gasTier',
        internalType: 'enum GasTiers.GasTier',
        type: 'uint8',
        indexed: true,
      },
      { name: 'size', internalType: 'uint32', type: 'uint32', indexed: false },
    ],
    name: 'GasTierPayloadSizeUpdated',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'version',
        internalType: 'uint64',
        type: 'uint64',
        indexed: false,
      },
    ],
    name: 'Initialized',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'previousOwner',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'newOwner',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
    ],
    name: 'OwnershipTransferStarted',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'previousOwner',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'newOwner',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
    ],
    name: 'OwnershipTransferred',
  },
  {
    type: 'error',
    inputs: [
      { name: 'gasTier', internalType: 'enum GasTiers.GasTier', type: 'uint8' },
      { name: 'limit', internalType: 'uint64', type: 'uint64' },
    ],
    name: 'GasTierLimitsNotIncreasing',
  },
  {
    type: 'error',
    inputs: [
      { name: 'gasTier', internalType: 'enum GasTiers.GasTier', type: 'uint8' },
      { name: 'size', internalType: 'uint32', type: 'uint32' },
    ],
    name: 'GasTierPayloadSizesNotIncreasing',
  },
  { type: 'error', inputs: [], name: 'InvalidInitialization' },
  { type: 'error', inputs: [], name: 'NotInitializing' },
  {
    type: 'error',
    inputs: [{ name: 'owner', internalType: 'address', type: 'address' }],
    name: 'OwnableInvalidOwner',
  },
  {
    type: 'error',
    inputs: [{ name: 'account', internalType: 'address', type: 'address' }],
    name: 'OwnableUnauthorizedAccount',
  },
  { type: 'error', inputs: [], name: 'RenounceDisabled' },
  { type: 'error', inputs: [], name: 'ZeroAddress' },
] as const

//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// IAccessPolicy
//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

export const iAccessPolicyAbi = [
  {
    type: 'function',
    inputs: [{ name: 'target', internalType: 'address', type: 'address' }],
    name: 'acceptPolicyManager',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [{ name: 'target', internalType: 'address', type: 'address' }],
    name: 'contractVisibility',
    outputs: [
      {
        name: '',
        internalType: 'enum IAccessPolicy.ContractVisibility',
        type: 'uint8',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [{ name: 'target', internalType: 'address', type: 'address' }],
    name: 'enroll',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [{ name: 'target', internalType: 'address', type: 'address' }],
    name: 'enrolled',
    outputs: [{ name: '', internalType: 'bool', type: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [{ name: 'index', internalType: 'uint256', type: 'uint256' }],
    name: 'enrolledAt',
    outputs: [{ name: '', internalType: 'address', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [],
    name: 'enrolledCount',
    outputs: [{ name: '', internalType: 'uint256', type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [],
    name: 'enrollmentLimit',
    outputs: [{ name: '', internalType: 'uint256', type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'target', internalType: 'address', type: 'address' },
      { name: 'eventSignatureHash', internalType: 'bytes32', type: 'bytes32' },
    ],
    name: 'eventPolicy',
    outputs: [
      {
        name: '',
        internalType: 'enum IAccessPolicy.EventVisibility',
        type: 'uint8',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'target', internalType: 'address', type: 'address' },
      { name: 'functionSelector', internalType: 'bytes4', type: 'bytes4' },
    ],
    name: 'functionPolicy',
    outputs: [
      {
        name: '',
        internalType: 'enum IAccessPolicy.FunctionVisibility',
        type: 'uint8',
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'target', internalType: 'address', type: 'address' },
      { name: 'functionSelector', internalType: 'bytes4', type: 'bytes4' },
    ],
    name: 'functionQueryable',
    outputs: [{ name: '', internalType: 'bool', type: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [{ name: 'target', internalType: 'address', type: 'address' }],
    name: 'pendingPolicyManagerOf',
    outputs: [{ name: '', internalType: 'address', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [{ name: 'target', internalType: 'address', type: 'address' }],
    name: 'policyManagerOf',
    outputs: [{ name: '', internalType: 'address', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'targets', internalType: 'address[]', type: 'address[]' },
      {
        name: 'visibility',
        internalType: 'enum IAccessPolicy.ContractVisibility',
        type: 'uint8',
      },
    ],
    name: 'setContractVisibility',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [{ name: 'newLimit', internalType: 'uint256', type: 'uint256' }],
    name: 'setEnrollmentLimit',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'target', internalType: 'address', type: 'address' },
      {
        name: 'eventSignatureHashes',
        internalType: 'bytes32[]',
        type: 'bytes32[]',
      },
      {
        name: 'visibility',
        internalType: 'enum IAccessPolicy.EventVisibility',
        type: 'uint8',
      },
    ],
    name: 'setEventPolicies',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'target', internalType: 'address', type: 'address' },
      { name: 'functionSelectors', internalType: 'bytes4[]', type: 'bytes4[]' },
      {
        name: 'visibility',
        internalType: 'enum IAccessPolicy.FunctionVisibility',
        type: 'uint8',
      },
      { name: 'queryable', internalType: 'bool', type: 'bool' },
    ],
    name: 'setFunctionPolicies',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'target', internalType: 'address', type: 'address' },
      { name: 'policyManager', internalType: 'address', type: 'address' },
    ],
    name: 'setPolicyManager',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'target', internalType: 'address', type: 'address' },
      { name: 'newPolicyManager', internalType: 'address', type: 'address' },
    ],
    name: 'transferPolicyManager',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [{ name: 'target', internalType: 'address', type: 'address' }],
    name: 'unenroll',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'visibility',
        internalType: 'enum IAccessPolicy.ContractVisibility',
        type: 'uint8',
        indexed: false,
      },
    ],
    name: 'ContractVisibilitySet',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
    ],
    name: 'Enrolled',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'previousLimit',
        internalType: 'uint256',
        type: 'uint256',
        indexed: false,
      },
      {
        name: 'newLimit',
        internalType: 'uint256',
        type: 'uint256',
        indexed: false,
      },
    ],
    name: 'EnrollmentLimitUpdated',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'eventSignatureHash',
        internalType: 'bytes32',
        type: 'bytes32',
        indexed: true,
      },
      {
        name: 'visibility',
        internalType: 'enum IAccessPolicy.EventVisibility',
        type: 'uint8',
        indexed: false,
      },
    ],
    name: 'EventPolicySet',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'functionSelector',
        internalType: 'bytes4',
        type: 'bytes4',
        indexed: true,
      },
      {
        name: 'visibility',
        internalType: 'enum IAccessPolicy.FunctionVisibility',
        type: 'uint8',
        indexed: false,
      },
      { name: 'queryable', internalType: 'bool', type: 'bool', indexed: false },
    ],
    name: 'FunctionPolicySet',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'newPolicyManager',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
    ],
    name: 'PolicyManagerTransferStarted',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'previousPolicyManager',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'newPolicyManager',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
    ],
    name: 'PolicyManagerTransferred',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
    ],
    name: 'Unenrolled',
  },
] as const

//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// IContractFactory
//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

export const iContractFactoryAbi = [
  {
    type: 'function',
    inputs: [{ name: 'account', internalType: 'address', type: 'address' }],
    name: 'addDeployer',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'deployer', internalType: 'address', type: 'address' },
      { name: 'nonce', internalType: 'uint64', type: 'uint64' },
      { name: 'initCodeHash', internalType: 'bytes32', type: 'bytes32' },
    ],
    name: 'computeAddress',
    outputs: [{ name: '', internalType: 'address', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'deployer', internalType: 'address', type: 'address' },
      { name: 'salt', internalType: 'bytes32', type: 'bytes32' },
      { name: 'initCodeHash', internalType: 'bytes32', type: 'bytes32' },
    ],
    name: 'computeDeterministicAddress',
    outputs: [{ name: '', internalType: 'address', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'initCodeHash', internalType: 'bytes32', type: 'bytes32' },
    ],
    name: 'computeNextDeployedAddress',
    outputs: [{ name: '', internalType: 'address', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [{ name: 'initCode', internalType: 'bytes', type: 'bytes' }],
    name: 'deploy',
    outputs: [{ name: 'deployed', internalType: 'address', type: 'address' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'initCode', internalType: 'bytes', type: 'bytes' },
      { name: 'calls', internalType: 'bytes[]', type: 'bytes[]' },
    ],
    name: 'deployAndMultiCall',
    outputs: [{ name: 'deployed', internalType: 'address', type: 'address' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'salt', internalType: 'bytes32', type: 'bytes32' },
      { name: 'initCode', internalType: 'bytes', type: 'bytes' },
    ],
    name: 'deployDeterministic',
    outputs: [{ name: 'deployed', internalType: 'address', type: 'address' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'salt', internalType: 'bytes32', type: 'bytes32' },
      { name: 'initCode', internalType: 'bytes', type: 'bytes' },
      { name: 'calls', internalType: 'bytes[]', type: 'bytes[]' },
    ],
    name: 'deployDeterministicAndMultiCall',
    outputs: [{ name: 'deployed', internalType: 'address', type: 'address' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [],
    name: 'deploymentNonce',
    outputs: [{ name: '', internalType: 'uint64', type: 'uint64' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [{ name: 'account', internalType: 'address', type: 'address' }],
    name: 'isDeployer',
    outputs: [{ name: '', internalType: 'bool', type: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [{ name: 'account', internalType: 'address', type: 'address' }],
    name: 'removeDeployer',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'account',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
    ],
    name: 'DeployerAdded',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'account',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
    ],
    name: 'DeployerRemoved',
  },
  { type: 'error', inputs: [], name: 'CallerIsNotDeployer' },
  { type: 'error', inputs: [], name: 'DeploymentFailed' },
  { type: 'error', inputs: [], name: 'EmptyInitCode' },
  {
    type: 'error',
    inputs: [{ name: 'index', internalType: 'uint256', type: 'uint256' }],
    name: 'PostDeployCallFailed',
  },
  { type: 'error', inputs: [], name: 'RenounceDisabled' },
  { type: 'error', inputs: [], name: 'ZeroAddress' },
] as const

//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// IGrantRegistry
//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

export const iGrantRegistryAbi = [
  {
    type: 'function',
    inputs: [],
    name: 'MAX_PAGE_LIMIT',
    outputs: [{ name: '', internalType: 'uint256', type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [{ name: 'key', internalType: 'bytes32', type: 'bytes32' }],
    name: 'deactivateGrant',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'grantor', internalType: 'address', type: 'address' },
      { name: 'grantee', internalType: 'address', type: 'address' },
    ],
    name: 'globalGrantKey',
    outputs: [{ name: '', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'pure',
  },
  {
    type: 'function',
    inputs: [
      { name: 'grantor', internalType: 'address', type: 'address' },
      { name: 'grantee', internalType: 'address', type: 'address' },
      {
        name: 'resource',
        internalType: 'struct IGrantRegistry.Resource',
        type: 'tuple',
        components: [
          { name: 'kind', internalType: 'uint8', type: 'uint8' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'selector', internalType: 'bytes32', type: 'bytes32' },
        ],
      },
    ],
    name: 'grantKey',
    outputs: [{ name: '', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'pure',
  },
  {
    type: 'function',
    inputs: [{ name: 'kind', internalType: 'uint8', type: 'uint8' }],
    name: 'isResourceKindRegistered',
    outputs: [{ name: '', internalType: 'bool', type: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'grantor', internalType: 'address', type: 'address' },
      { name: 'offset', internalType: 'uint256', type: 'uint256' },
      { name: 'limit', internalType: 'uint256', type: 'uint256' },
    ],
    name: 'listIssuedGrantKeys',
    outputs: [
      { name: 'grantKeys', internalType: 'bytes32[]', type: 'bytes32[]' },
      { name: 'grantees', internalType: 'address[]', type: 'address[]' },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'grantee', internalType: 'address', type: 'address' },
      { name: 'offset', internalType: 'uint256', type: 'uint256' },
      { name: 'limit', internalType: 'uint256', type: 'uint256' },
    ],
    name: 'listReceivedGrantKeys',
    outputs: [
      { name: 'grantKeys', internalType: 'bytes32[]', type: 'bytes32[]' },
      { name: 'grantors', internalType: 'address[]', type: 'address[]' },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'key', internalType: 'bytes32', type: 'bytes32' },
      { name: 'grantor', internalType: 'address', type: 'address' },
      { name: 'grantee', internalType: 'address', type: 'address' },
    ],
    name: 'readGrant',
    outputs: [
      {
        name: '',
        internalType: 'struct IGrantRegistry.Grant',
        type: 'tuple',
        components: [
          { name: 'grantor', internalType: 'address', type: 'address' },
          { name: 'grantee', internalType: 'address', type: 'address' },
          {
            name: 'resource',
            internalType: 'struct IGrantRegistry.Resource',
            type: 'tuple',
            components: [
              { name: 'kind', internalType: 'uint8', type: 'uint8' },
              { name: 'target', internalType: 'address', type: 'address' },
              { name: 'selector', internalType: 'bytes32', type: 'bytes32' },
            ],
          },
          {
            name: 'constraints',
            internalType: 'struct IGrantRegistry.GrantConstraints',
            type: 'tuple',
            components: [
              { name: 'dataFromBlock', internalType: 'uint64', type: 'uint64' },
              { name: 'dataToBlock', internalType: 'uint64', type: 'uint64' },
              { name: 'expiresAt', internalType: 'uint64', type: 'uint64' },
            ],
          },
          {
            name: 'status',
            internalType: 'enum IGrantRegistry.GrantStatus',
            type: 'uint8',
          },
        ],
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'grantee', internalType: 'address', type: 'address' },
      { name: 'grantKeys', internalType: 'bytes32[]', type: 'bytes32[]' },
    ],
    name: 'readGrants',
    outputs: [
      { name: 'found', internalType: 'uint256', type: 'uint256' },
      {
        name: 'grants',
        internalType: 'struct IGrantRegistry.Grant[]',
        type: 'tuple[]',
        components: [
          { name: 'grantor', internalType: 'address', type: 'address' },
          { name: 'grantee', internalType: 'address', type: 'address' },
          {
            name: 'resource',
            internalType: 'struct IGrantRegistry.Resource',
            type: 'tuple',
            components: [
              { name: 'kind', internalType: 'uint8', type: 'uint8' },
              { name: 'target', internalType: 'address', type: 'address' },
              { name: 'selector', internalType: 'bytes32', type: 'bytes32' },
            ],
          },
          {
            name: 'constraints',
            internalType: 'struct IGrantRegistry.GrantConstraints',
            type: 'tuple',
            components: [
              { name: 'dataFromBlock', internalType: 'uint64', type: 'uint64' },
              { name: 'dataToBlock', internalType: 'uint64', type: 'uint64' },
              { name: 'expiresAt', internalType: 'uint64', type: 'uint64' },
            ],
          },
          {
            name: 'status',
            internalType: 'enum IGrantRegistry.GrantStatus',
            type: 'uint8',
          },
        ],
      },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'grantee', internalType: 'address', type: 'address' },
      {
        name: 'constraints',
        internalType: 'struct IGrantRegistry.GrantConstraints',
        type: 'tuple',
        components: [
          { name: 'dataFromBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'dataToBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'expiresAt', internalType: 'uint64', type: 'uint64' },
        ],
      },
    ],
    name: 'registerGlobalGrant',
    outputs: [{ name: '', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'grantee', internalType: 'address', type: 'address' },
      {
        name: 'resource',
        internalType: 'struct IGrantRegistry.Resource',
        type: 'tuple',
        components: [
          { name: 'kind', internalType: 'uint8', type: 'uint8' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'selector', internalType: 'bytes32', type: 'bytes32' },
        ],
      },
      {
        name: 'constraints',
        internalType: 'struct IGrantRegistry.GrantConstraints',
        type: 'tuple',
        components: [
          { name: 'dataFromBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'dataToBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'expiresAt', internalType: 'uint64', type: 'uint64' },
        ],
      },
    ],
    name: 'registerGrant',
    outputs: [{ name: '', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [{ name: 'kind', internalType: 'uint8', type: 'uint8' }],
    name: 'registerResourceKind',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'key', internalType: 'bytes32', type: 'bytes32' },
      {
        name: 'constraints',
        internalType: 'struct IGrantRegistry.GrantConstraints',
        type: 'tuple',
        components: [
          { name: 'dataFromBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'dataToBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'expiresAt', internalType: 'uint64', type: 'uint64' },
        ],
      },
    ],
    name: 'updateGrant',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'grantKey',
        internalType: 'bytes32',
        type: 'bytes32',
        indexed: true,
      },
      {
        name: 'grantor',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'grantee',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'resource',
        internalType: 'struct IGrantRegistry.Resource',
        type: 'tuple',
        components: [
          { name: 'kind', internalType: 'uint8', type: 'uint8' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'selector', internalType: 'bytes32', type: 'bytes32' },
        ],
        indexed: false,
      },
      {
        name: 'constraints',
        internalType: 'struct IGrantRegistry.GrantConstraints',
        type: 'tuple',
        components: [
          { name: 'dataFromBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'dataToBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'expiresAt', internalType: 'uint64', type: 'uint64' },
        ],
        indexed: false,
      },
    ],
    name: 'GrantDeactivated',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'grantKey',
        internalType: 'bytes32',
        type: 'bytes32',
        indexed: true,
      },
      {
        name: 'grantor',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'grantee',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'resource',
        internalType: 'struct IGrantRegistry.Resource',
        type: 'tuple',
        components: [
          { name: 'kind', internalType: 'uint8', type: 'uint8' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'selector', internalType: 'bytes32', type: 'bytes32' },
        ],
        indexed: false,
      },
      {
        name: 'constraints',
        internalType: 'struct IGrantRegistry.GrantConstraints',
        type: 'tuple',
        components: [
          { name: 'dataFromBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'dataToBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'expiresAt', internalType: 'uint64', type: 'uint64' },
        ],
        indexed: false,
      },
    ],
    name: 'GrantRegistered',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'grantKey',
        internalType: 'bytes32',
        type: 'bytes32',
        indexed: true,
      },
      {
        name: 'grantor',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'grantee',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'resource',
        internalType: 'struct IGrantRegistry.Resource',
        type: 'tuple',
        components: [
          { name: 'kind', internalType: 'uint8', type: 'uint8' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'selector', internalType: 'bytes32', type: 'bytes32' },
        ],
        indexed: false,
      },
      {
        name: 'constraints',
        internalType: 'struct IGrantRegistry.GrantConstraints',
        type: 'tuple',
        components: [
          { name: 'dataFromBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'dataToBlock', internalType: 'uint64', type: 'uint64' },
          { name: 'expiresAt', internalType: 'uint64', type: 'uint64' },
        ],
        indexed: false,
      },
    ],
    name: 'GrantUpdated',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      { name: 'kind', internalType: 'uint8', type: 'uint8', indexed: true },
    ],
    name: 'ResourceKindRegistered',
  },
] as const

//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// IMessageBridge
//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

export const iMessageBridgeAbi = [
  {
    type: 'function',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'approveMessage',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      {
        name: 'messages',
        internalType: 'struct IMessageBridge.Message[]',
        type: 'tuple[]',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'deliverMessageBatch',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'digest',
    outputs: [{ name: '', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'pure',
  },
  {
    type: 'function',
    inputs: [
      { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
      { name: 'index', internalType: 'uint256', type: 'uint256' },
    ],
    name: 'isMessageApproved',
    outputs: [{ name: '', internalType: 'bool', type: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
      { name: 'index', internalType: 'uint256', type: 'uint256' },
    ],
    name: 'isMessageReceived',
    outputs: [{ name: '', internalType: 'bool', type: 'bool' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'messageId',
    outputs: [{ name: '', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'pure',
  },
  {
    type: 'function',
    inputs: [{ name: 'messageId', internalType: 'bytes32', type: 'bytes32' }],
    name: 'messageStatus',
    outputs: [{ name: 'status', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'receiveMessage',
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    inputs: [
      { name: 'destSectorId', internalType: 'uint256', type: 'uint256' },
      { name: 'target', internalType: 'address', type: 'address' },
      { name: 'payload', internalType: 'bytes', type: 'bytes' },
    ],
    name: 'sendMessage',
    outputs: [{ name: 'messageId', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'messageId',
        internalType: 'bytes32',
        type: 'bytes32',
        indexed: true,
      },
      { name: 'reason', internalType: 'bytes', type: 'bytes', indexed: false },
    ],
    name: 'MessageDeliveryDeferred',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'sender',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'messageId',
        internalType: 'bytes32',
        type: 'bytes32',
        indexed: true,
      },
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
        indexed: false,
      },
    ],
    name: 'MessageReceived',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'sender',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'target',
        internalType: 'address',
        type: 'address',
        indexed: true,
      },
      {
        name: 'messageId',
        internalType: 'bytes32',
        type: 'bytes32',
        indexed: true,
      },
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
        indexed: false,
      },
    ],
    name: 'MessageSent',
  },
  {
    type: 'error',
    inputs: [
      { name: 'expected', internalType: 'uint256', type: 'uint256' },
      { name: 'actual', internalType: 'uint256', type: 'uint256' },
    ],
    name: 'BatchSectorMismatch',
  },
  { type: 'error', inputs: [], name: 'EmptyBatch' },
  {
    type: 'error',
    inputs: [
      { name: 'available', internalType: 'uint256', type: 'uint256' },
      { name: 'required', internalType: 'uint256', type: 'uint256' },
    ],
    name: 'InsufficientDeliveryGas',
  },
  {
    type: 'error',
    inputs: [{ name: 'sectorId', internalType: 'uint256', type: 'uint256' }],
    name: 'InvalidDestinationSector',
  },
  {
    type: 'error',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'MessageAlreadyApproved',
  },
  {
    type: 'error',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'MessageAlreadyReceived',
  },
  {
    type: 'error',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'MessageContentMismatch',
  },
  {
    type: 'error',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'MessageDeliveryFailed',
  },
  {
    type: 'error',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
      { name: 'reason', internalType: 'bytes', type: 'bytes' },
    ],
    name: 'MessageDeliveryReverted',
  },
  {
    type: 'error',
    inputs: [
      {
        name: 'message',
        internalType: 'struct IMessageBridge.Message',
        type: 'tuple',
        components: [
          { name: 'index', internalType: 'uint256', type: 'uint256' },
          { name: 'timestamp', internalType: 'uint256', type: 'uint256' },
          { name: 'sectorId', internalType: 'uint256', type: 'uint256' },
          { name: 'sender', internalType: 'address', type: 'address' },
          { name: 'target', internalType: 'address', type: 'address' },
          { name: 'payload', internalType: 'bytes', type: 'bytes' },
        ],
      },
    ],
    name: 'MessageNotApproved',
  },
  {
    type: 'error',
    inputs: [{ name: 'length', internalType: 'uint256', type: 'uint256' }],
    name: 'PayloadTooLarge',
  },
  { type: 'error', inputs: [], name: 'ZeroTarget' },
] as const

//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////
// IPrivacySector
//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

export const iPrivacySectorAbi = [
  {
    type: 'function',
    inputs: [
      {
        name: 'encryptedPayload',
        internalType: 'struct IPrivacySector.Ciphertext',
        type: 'tuple',
        components: [
          { name: 'ciphertext', internalType: 'bytes', type: 'bytes' },
        ],
      },
      { name: 'gasTier', internalType: 'uint8', type: 'uint8' },
    ],
    name: 'transact',
    outputs: [{ name: 'commitment', internalType: 'bytes32', type: 'bytes32' }],
    stateMutability: 'nonpayable',
  },
  {
    type: 'event',
    anonymous: false,
    inputs: [
      {
        name: 'commitment',
        internalType: 'bytes32',
        type: 'bytes32',
        indexed: true,
      },
      {
        name: 'ciphertext',
        internalType: 'bytes',
        type: 'bytes',
        indexed: false,
      },
      { name: 'gasTier', internalType: 'uint8', type: 'uint8', indexed: false },
      {
        name: 'gasLimit',
        internalType: 'uint64',
        type: 'uint64',
        indexed: false,
      },
    ],
    name: 'TransactSubmitted',
  },
] as const
