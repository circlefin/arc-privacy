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

import { readFileSync } from 'node:fs'
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  defineChain,
  encodeDeployData,
  formatUnits,
  http,
  maxUint64,
  parseAbi,
  parseUnits,
  toEventSelector,
  toFunctionSelector,
  zeroAddress,
  type Abi,
  type Address,
  type Hex,
} from 'viem'
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts'
import {
  ARC_NATIVE_CURRENCY,
  ApsCallError,
  ApsGasTier,
  EventVisibility,
  FunctionVisibility,
  GrantResourceKind,
  apsLocaldev,
  contractFactory,
  contractFactoryAbi,
  createApsConnection,
  grantRegistry,
  queryApsLogs,
  readApsContract,
  readApsContractPublic,
  accessPolicy,
  writeApsContract,
  type ApsPublicQueryContext,
  type ApsSendContext,
  type ContractCall,
  type SubmitApsTransactionResult,
  type WriteFunctionName,
} from '@circle-fin/arc-privacy'

const RPC_URL = process.env.ARC_RPC ?? 'http://127.0.0.1:8545'
// Accounts 0 and 8 of the localdev `test … junk` mnemonic. Account 0 has Arc funds. Account 8 is the
// genesis admin, which owns ContractFactory and AccessPolicy.
const RELAYER_KEY = (process.env.RELAYER_PRIVATE_KEY ??
  '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80') as Hex
const ADMIN_KEY = (process.env.ADMIN_PRIVATE_KEY ??
  '0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97') as Hex

const ARTIFACT = 'out/PrivateERC20.sol/PrivateERC20.json'
const DECIMALS = 6

const TOKEN_ABI = parseAbi([
  'constructor(address minter)',
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function totalSupply() view returns (uint256)',
  'function minter() view returns (address)',
  'function balanceOf(address account) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function mint(address to, uint256 amount)',
  'function transfer(address to, uint256 value) returns (bool)',
  'function approve(address spender, uint256 value) returns (bool)',
  'function transferFrom(address from, address to, uint256 value) returns (bool)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
])

// Views are queryable. A write is not: a query is free, and a write can show a balance through how it
// reverts before it writes, so writes run only in transactions.
const RESTRICTED_VIEWS = ['balanceOf(address)', 'allowance(address,address)'].map((signature) =>
  toFunctionSelector(signature),
)
const PUBLIC_VIEWS = ['name()', 'symbol()', 'decimals()', 'totalSupply()', 'minter()'].map((signature) =>
  toFunctionSelector(signature),
)
const PUBLIC_WRITES = [
  'mint(address,uint256)',
  'transfer(address,uint256)',
  'approve(address,uint256)',
  'transferFrom(address,address,uint256)',
].map((signature) => toFunctionSelector(signature))
const TRANSFER = toEventSelector('Transfer(address,address,uint256)')
const APPROVAL = toEventSelector('Approval(address,address,uint256)')
// AccessPolicy reverts a denied call with this error. No contract ABI declares it.
const ACCESS_DENIED = toFunctionSelector('AccessPolicyDenied()')

const arcLocaldev = defineChain({
  id: 1337,
  name: 'Arc Localdev',
  nativeCurrency: ARC_NATIVE_CURRENCY,
  rpcUrls: { default: { http: [RPC_URL] } },
})

type Account = PrivateKeyAccount

/** The context in which `account` signs inside APS, while the relayer pays the Arc gas. */
type ContextFor = (account: Account) => ApsSendContext

async function main() {
  const { contextFor, publicAps } = await connect()
  const admin = createAccount('admin', ADMIN_KEY)
  const issuer = createAccount('issuer')
  const alice = createAccount('alice')
  const bob = createAccount('bob')
  const carol = createAccount('carol')
  const dave = createAccount('dave')

  const token = await setup(contextFor, { admin, issuer, alice, bob })

  console.log('3. Balances')
  console.log(`  alice reads her balance: ${format(await token.balanceOf(alice, alice))}`)
  console.log(`  alice reads bob's balance: ${await denied(token.balanceOf(alice, bob))}`)

  console.log('4. alice sends 250 pTOKN to bob')
  const transfer = await token.transfer(alice, bob, units(250))
  const aliceBalance = await token.balanceOf(alice, alice)
  const bobBalance = await token.balanceOf(bob, bob)
  console.log(`  alice: ${format(aliceBalance)}, bob: ${format(bobBalance)}`)

  console.log('5. Transfer logs')
  await printTransfers(token, alice, transfer.arcBlockNumber)
  await printTransfers(token, bob, transfer.arcBlockNumber)
  await printTransfers(token, carol, transfer.arcBlockNumber)

  console.log('6. alice approves carol for 300 pTOKN')
  await token.approve(alice, carol, units(300))
  console.log(`  carol reads the allowance: ${format(await token.allowance(carol, alice, carol))}`)
  console.log(`  dave reads the allowance: ${await denied(token.allowance(dave, alice, carol))}`)
  await token.transferFrom(carol, alice, carol, units(120))
  console.log(`  carol spends 120 pTOKN: allowance ${format(await token.allowance(carol, alice, carol))} left`)

  console.log('7. Public fields, read with public queries and no signer')
  const { name, symbol, decimals, totalSupply } = await token.publicFields(publicAps)
  console.log(`  name: ${name}, symbol: ${symbol}, decimals: ${decimals}, totalSupply: ${format(totalSupply)}`)

  console.log('8. alice grants dave, an auditor, her Transfer logs')
  const grantBlock = await grantTransferLogs(contextFor, token, alice, dave)
  await printTransfers(token, dave, grantBlock)
  console.log(`  dave reads alice's balance: ${await denied(token.balanceOf(dave, alice))}`)
}

/**
 * Connects to the testnet with one relayer that sends every private transaction. `publicAps` holds
 * only the transport, which is all that a public query needs.
 */
async function connect(): Promise<{ contextFor: ContextFor; publicAps: ApsPublicQueryContext }> {
  const publicClient = createPublicClient({ chain: arcLocaldev, transport: http(RPC_URL) })
  const relayer = createWalletClient({
    account: privateKeyToAccount(RELAYER_KEY),
    chain: arcLocaldev,
    transport: http(RPC_URL),
  })
  const connection = await createApsConnection({ transport: publicClient, chain: apsLocaldev })

  return {
    contextFor: (account) => ({
      ...connection,
      address: account.address,
      sign: (typedData) => account.signTypedData(typedData),
      send: (request) => relayer.sendTransaction(request),
    }),
    publicAps: { transport: publicClient },
  }
}

/** Deploys the token, enrolls it in AccessPolicy, and mints to alice and bob. */
async function setup(
  contextFor: ContextFor,
  accounts: { admin: Account; issuer: Account; alice: Account; bob: Account },
): Promise<Token> {
  const { admin, issuer, alice, bob } = accounts

  console.log('1. Approve the issuer as a deployer, deploy the token, and enroll it in AccessPolicy')
  await writeApsContract(
    contextFor(admin),
    {
      address: apsLocaldev.contracts.contractFactory,
      abi: contractFactoryAbi,
      functionName: 'addDeployer',
      args: [issuer.address],
      gasTier: ApsGasTier.Low,
    },
    { throwOnRevert: true },
  )
  const token = await deployToken(contextFor, issuer)
  await enrollToken(contextFor, token, admin, issuer)

  console.log('2. The issuer mints to alice and bob')
  await token.mint(issuer, alice, units(1000))
  await token.mint(issuer, bob, units(500))

  return token
}

/** Deploys the token through ContractFactory, with `issuer` as its minter. */
async function deployToken(contextFor: ContextFor, issuer: Account): Promise<Token> {
  const artifact = JSON.parse(readFileSync(ARTIFACT, 'utf8')) as { bytecode: { object: Hex } }
  const initCode = encodeDeployData({ abi: TOKEN_ABI, bytecode: artifact.bytecode.object, args: [issuer.address] })

  const deployment = await contractFactory.deploy(contextFor(issuer), {
    initCode,
    gasTier: ApsGasTier.High,
  })
  console.log(`  deployed at ${deployment.address} in Arc block ${deployment.arcBlockNumber}`)

  return new Token(deployment.address, deployment.arcBlockNumber, contextFor)
}

/**
 * The AccessPolicy owner names `policyManager` the token's policy manager. The manager sets every
 * policy before the owner enrolls the token, so the token is never enrolled without a policy.
 */
async function enrollToken(contextFor: ContextFor, token: Token, owner: Account, policyManager: Account) {
  const asOwner = contextFor(owner)
  const asManager = contextFor(policyManager)
  const target = token.address

  await accessPolicy.setPolicyManager(
    asOwner,
    { target, policyManager: policyManager.address, gasTier: ApsGasTier.Low },
    { throwOnRevert: true },
  )
  for (const [functionSelectors, visibility, queryable] of [
    [PUBLIC_VIEWS, FunctionVisibility.Public, true],
    [PUBLIC_WRITES, FunctionVisibility.Public, false],
    [RESTRICTED_VIEWS, FunctionVisibility.Restricted, true],
  ] as const) {
    await accessPolicy.setFunctionPolicies(
      asManager,
      { target, functionSelectors, visibility, queryable, gasTier: ApsGasTier.Low },
      { throwOnRevert: true },
    )
  }
  await accessPolicy.setEventPolicies(
    asManager,
    {
      target,
      eventSignatureHashes: [TRANSFER, APPROVAL],
      visibility: EventVisibility.Restricted,
      gasTier: ApsGasTier.Low,
    },
    { throwOnRevert: true },
  )
  await accessPolicy.enroll(asOwner, { target, gasTier: ApsGasTier.Low }, { throwOnRevert: true })
  console.log('  enrolled: balanceOf, allowance, Transfer, and Approval are Restricted, the rest is Public')
  console.log('  queries may run only the views')
}

/** Lets `grantee` read the token's Transfer logs that name `grantor`, for one hour. Returns the Arc block of the grant. */
async function grantTransferLogs(contextFor: ContextFor, token: Token, grantor: Account, grantee: Account) {
  const oneHourFromNow = BigInt(Math.floor(Date.now() / 1000) + 3600)

  const grant = await grantRegistry.registerGrant(
    contextFor(grantor),
    {
      grantee: grantee.address,
      resource: { kind: GrantResourceKind.EventLog, target: token.address, selector: TRANSFER },
      constraints: { dataFromBlock: token.deployBlock, dataToBlock: maxUint64, expiresAt: oneHourFromNow },
      gasTier: ApsGasTier.Low,
    },
    { throwOnRevert: true },
  )

  return grant.arcBlockNumber
}

/** The deployed token. Each method signs as the account it takes first. */
class Token {
  constructor(
    readonly address: Address,
    readonly deployBlock: bigint,
    private readonly contextFor: ContextFor,
  ) {}

  balanceOf(reader: Account, account: Account): Promise<bigint> {
    return readApsContract(this.contextFor(reader), {
      address: this.address,
      abi: TOKEN_ABI,
      functionName: 'balanceOf',
      args: [account.address],
    })
  }

  allowance(reader: Account, owner: Account, spender: Account): Promise<bigint> {
    return readApsContract(this.contextFor(reader), {
      address: this.address,
      abi: TOKEN_ABI,
      functionName: 'allowance',
      args: [owner.address, spender.address],
    })
  }

  /** Reads the `Public` view functions with public queries: no signer and no encryption. */
  async publicFields(aps: ApsPublicQueryContext) {
    const [name, symbol, decimals, totalSupply] = await Promise.all([
      readApsContractPublic(aps, { address: this.address, abi: TOKEN_ABI, functionName: 'name' }),
      readApsContractPublic(aps, { address: this.address, abi: TOKEN_ABI, functionName: 'symbol' }),
      readApsContractPublic(aps, { address: this.address, abi: TOKEN_ABI, functionName: 'decimals' }),
      readApsContractPublic(aps, { address: this.address, abi: TOKEN_ABI, functionName: 'totalSupply' }),
    ])
    return { name, symbol, decimals, totalSupply }
  }

  mint(minter: Account, to: Account, amount: bigint) {
    return write(this.contextFor(minter), {
      address: this.address,
      abi: TOKEN_ABI,
      functionName: 'mint',
      args: [to.address, amount],
    })
  }

  transfer(from: Account, to: Account, amount: bigint) {
    return write(this.contextFor(from), {
      address: this.address,
      abi: TOKEN_ABI,
      functionName: 'transfer',
      args: [to.address, amount],
    })
  }

  approve(owner: Account, spender: Account, amount: bigint) {
    return write(this.contextFor(owner), {
      address: this.address,
      abi: TOKEN_ABI,
      functionName: 'approve',
      args: [spender.address, amount],
    })
  }

  transferFrom(spender: Account, from: Account, to: Account, amount: bigint) {
    return write(this.contextFor(spender), {
      address: this.address,
      abi: TOKEN_ABI,
      functionName: 'transferFrom',
      args: [from.address, to.address, amount],
    })
  }

  /**
   * The Transfer logs from the deployment block to `toBlock` that `reader` may see. The enclave
   * refuses a range wider than `MAX_LOG_RANGE_BLOCKS` (1,024 blocks), so this works only for a
   * recently deployed token.
   */
  async transfers(reader: Account, toBlock: bigint) {
    const logs = await queryApsLogs(this.contextFor(reader), {
      fromBlock: this.deployBlock,
      toBlock,
      emitter: this.address,
      topics: [TRANSFER],
    })
    return logs.map((log) => {
      const topics = log.topics as [Hex, ...Hex[]]
      return decodeEventLog({ abi: TOKEN_ABI, eventName: 'Transfer', topics, data: log.data }).args
    })
  }
}

/** Calls a token function as a private transaction, and throws unless it succeeded. */
function write<const abi extends Abi, name extends WriteFunctionName<abi>>(
  context: ApsSendContext,
  call: ContractCall<abi, name>,
): Promise<SubmitApsTransactionResult> {
  // Each write waits for its APS receipt, so the signer's finalized nonce is its next one.
  return writeApsContract(context, { ...call, gasTier: ApsGasTier.Low }, { throwOnRevert: true })
}

/** True when AccessPolicy refused a read with `AccessPolicyDenied()`. */
function isAccessDenied(error: unknown): boolean {
  return error instanceof ApsCallError && 'Revert' in error.result && error.result.Revert === ACCESS_DENIED
}

/** Returns a label when AccessPolicy denies the read, and throws if the read succeeds or fails another way. */
async function denied(read: Promise<unknown>) {
  try {
    await read
  } catch (error) {
    if (isAccessDenied(error)) return 'denied (AccessPolicyDenied)'
    throw error
  }
  throw new Error('the read was expected to be denied')
}

async function printTransfers(token: Token, reader: Account, toBlock: bigint) {
  const transfers = await token.transfers(reader, toBlock)
  console.log(`  ${nameOf(reader.address)} sees ${transfers.length} transfer(s)`)
  for (const { from, to, value } of transfers) {
    console.log(`    ${nameOf(from)} -> ${nameOf(to)}: ${format(value)}`)
  }
}

const names = new Map<string, string>([[zeroAddress, '0x0']])

function createAccount(name: string, privateKey: Hex = generatePrivateKey()): Account {
  const account = privateKeyToAccount(privateKey)
  names.set(account.address.toLowerCase(), name)
  return account
}

function nameOf(address: Address) {
  return names.get(address.toLowerCase()) ?? address
}

function units(amount: number) {
  return parseUnits(amount.toString(), DECIMALS)
}

function format(amount: bigint) {
  return `${formatUnits(amount, DECIMALS)} pTOKN`
}

main().catch((error: unknown) => {
  // Error fields can hold private data, so log only the name and the message.
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : 'p-erc20 failed')
  process.exit(1)
})
