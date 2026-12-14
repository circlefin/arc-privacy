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

// `npm run typecheck` compiles this file without running it. The cases verify compatibility with
// viem, ethers, and EIP-1193 providers; `@ts-expect-error` cases verify rejected API usage.

import { JsonRpcProvider, Wallet, type Eip1193Provider as EthersEip1193Provider } from 'ethers'
import { createPublicClient, createWalletClient, defineChain, http, type EIP1193Provider } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'

import {
  APS_ALL_PERMIT_KINDS,
  APS_BLOCK_RECEIPTS_QUERY_TYPES,
  APS_STANDARD_PERMIT_KINDS,
  ARC_NATIVE_CURRENCY,
  ARC_USDC_ADDRESS,
  ApsExecutionError,
  ApsGasTier,
  ApsQueryKind,
  GrantResourceKind,
  accessPolicy,
  apsBlockReceipts,
  apsBlockReceiptsResult,
  apsLocaldev,
  assertApsSuccess,
  bridgedTokenAbi,
  contractFactory,
  createApsConnection,
  createApsContext,
  createApsWallet,
  gasTiers,
  grantRegistry,
  messageBridge,
  messageBridgeAbi,
  queryApsBlockReceipts,
  queryApsCall,
  queryApsPublicCall,
  queryApsPublicCode,
  queryApsPublicLogs,
  queryApsPublicReceipt,
  readApsContractPublic,
  sealApsTransaction,
  sendApsTransaction,
  submitApsTransaction,
  tokenBridge,
  withApsPermit,
  writeApsContract,
  type ApsBlockReceiptsMatch,
  type ApsBlockReceiptsQuery,
  type ApsBlockReceiptsRejection,
  type ApsBlockReceiptsResult,
  type ApsCallResult,
  type ApsContext,
  type ApsExecutionSuccess,
  type ApsGrant,
  type ApsGrantResource,
  type ApsQueryBody,
  type ApsQueryResult,
  type ApsReceiptGrant,
  type ApsSendTransaction,
  type ApsSignTypedData,
  type ApsTokenBridgeSide,
  type ApsTransaction,
  type ApsTransactionInput,
  type ApsTransactionReceipt,
  type ApsTransport,
  type ApsWalletProvider,
  type ArcReceipt,
  type ArcTokenBridgeSide,
  type CrossSectorMessage,
  type EnsureArcAllowanceParameters,
  type EnsureApsAllowanceParameters,
  type MessageBridgeStatus,
  type MessageSent,
  type SubmitApsTransactionOptions,
  type SubmitApsTransactionResult,
  type SuccessfulApsTransactionReceipt,
  type SuccessfulRegisterGrantResult,
  type SuccessfulSubmitApsTransactionResult,
  type TokenBridgeSector,
  type TokenBridgeSide,
  type UnshieldTransfer,
} from '../src'

// This file is never run, so any key types the calls below.
const PRIVATE_KEY = generatePrivateKey()
const RPC_URL = 'http://127.0.0.1:8545'
const chain = defineChain({
  id: 1337,
  name: 'Arc localdev',
  nativeCurrency: ARC_NATIVE_CURRENCY,
  rpcUrls: { default: { http: [RPC_URL] } },
})

const account = privateKeyToAccount(PRIVATE_KEY)
const publicClient = createPublicClient({ chain, transport: http(RPC_URL) })
const walletClient = createWalletClient({ account, chain, transport: http(RPC_URL) })
const provider = new JsonRpcProvider(RPC_URL)
const wallet = new Wallet(PRIVATE_KEY, provider)

// A viem public client is a transport as is; an ethers provider needs a one-line wrapper.
export const viemTransport: ApsTransport = publicClient
export const ethersTransport: ApsTransport = { request: ({ method, params }) => provider.send(method, params ?? []) }

// viem and ethers signers and senders, one line each.
export const viemAccountSign: ApsSignTypedData = (typedData) => account.signTypedData(typedData)
export const viemWalletSign: ApsSignTypedData = (typedData) => walletClient.signTypedData(typedData)
export const ethersSign: ApsSignTypedData = (typedData) =>
  wallet.signTypedData(typedData.domain, typedData.types, typedData.message)
export const viemSend: ApsSendTransaction = (request) => walletClient.sendTransaction(request)
export const ethersSend: ApsSendTransaction = async (request) => (await wallet.sendTransaction(request)).hash

declare const transaction: ApsTransaction
declare const queryOnly: ApsContext

export async function sendingNeedsSend(): Promise<void> {
  const withSend = await createApsContext({
    transport: viemTransport,
    chain: apsLocaldev,
    sign: viemAccountSign,
    send: viemSend,
  })
  await submitApsTransaction(withSend, transaction)
  await gasTiers.setLimit(withSend, 0, 600_000n)
  // @ts-expect-error A context without payload sizes cannot seal a private transaction.
  await submitApsTransaction({ ...withSend, payloadSizes: undefined }, transaction)

  const withoutSend = await createApsContext({ transport: ethersTransport, chain: apsLocaldev, sign: ethersSign })
  await gasTiers.getLimit(withoutSend, 0)
  await tokenBridge.resolveArc({ transport: ethersTransport, chain: apsLocaldev })
  await tokenBridge.resolveAps(withoutSend)
  // @ts-expect-error A context created without `send` cannot send an Arc transaction.
  await submitApsTransaction(withoutSend, transaction)
  // @ts-expect-error `send` is optional on `ApsContext`, so a plain context cannot send either.
  await gasTiers.setLimit(queryOnly, 0, 600_000n)
  // @ts-expect-error tokenBridge write helpers require `send`.
  await tokenBridge.shield(withoutSend, { amount: 1n, recipient: account.address })
  // @ts-expect-error tokenBridge write helpers require `send`.
  await tokenBridge.unshield(withoutSend, { amount: 1n, recipient: account.address })
  // @ts-expect-error tokenBridge allowance helpers require `send`.
  await tokenBridge.ensureArcAllowance(withoutSend, { amount: 1n })
  // @ts-expect-error tokenBridge allowance helpers require `send`.
  await tokenBridge.ensureApsAllowance(withoutSend, { amount: 1n })
}

declare const arcReceipt: ArcReceipt
declare const callResult: ApsCallResult

export async function publicQueriesNeedOnlyATransport(): Promise<void> {
  await queryApsPublicCall({ transport: viemTransport }, account.address, '0x')
  await queryApsPublicLogs({ transport: ethersTransport }, { fromBlock: 0n, toBlock: 1n })
  await queryApsPublicCode({ transport: viemTransport }, account.address)
  await queryApsPublicCode({ transport: ethersTransport }, account.address)
  await queryApsPublicReceipt({ transport: viemTransport }, `0x${'11'.repeat(32)}`)
  const messageId = `0x${'22'.repeat(32)}` as const
  const rawStatus: `0x${string}` = await readApsContractPublic(
    { transport: viemTransport },
    {
      address: apsLocaldev.contracts.messageBridge,
      abi: messageBridgeAbi,
      functionName: 'messageStatus',
      args: [messageId],
    },
  )
  const balance: bigint = await readApsContractPublic(
    { transport: ethersTransport },
    { address: ARC_USDC_ADDRESS, abi: bridgedTokenAbi, functionName: 'balanceOf', args: [account.address] },
  )
  const arcStatus: MessageBridgeStatus = await messageBridge.arcStatus(
    { transport: viemTransport, chain: apsLocaldev },
    messageId,
  )
  const apsStatus: MessageBridgeStatus = await messageBridge.apsStatus(
    { transport: ethersTransport, chain: apsLocaldev },
    messageId,
  )
  const controller = new AbortController()
  await messageBridge.waitForArcDelivery({ transport: viemTransport, chain: apsLocaldev }, messageId, {
    signal: controller.signal,
  })
  await messageBridge.waitForApsDelivery({ transport: ethersTransport, chain: apsLocaldev }, messageId, {
    signal: controller.signal,
  })
  const parsed: MessageSent[] = messageBridge.parseMessageSent({ chain: apsLocaldev }, arcReceipt.logs)
  const msg: CrossSectorMessage | undefined = parsed[0]?.message
  void [rawStatus, balance, arcStatus, apsStatus, msg]
  // @ts-expect-error A signed query needs a signer and the enclave key, so a transport alone cannot send it.
  await queryApsCall({ transport: viemTransport }, account.address, '0x')
  // @ts-expect-error messageBridge.arcStatus requires `chain` in addition to `transport`.
  await messageBridge.arcStatus({ transport: viemTransport }, messageId)
  // @ts-expect-error tokenBridge.resolveAps requires a query context with signer and enclave key.
  await tokenBridge.resolveAps({ transport: viemTransport, chain: apsLocaldev })
  await readApsContractPublic(
    { transport: viemTransport },
    {
      address: ARC_USDC_ADDRESS,
      abi: bridgedTokenAbi,
      // @ts-expect-error readApsContractPublic accepts only pure/view functions, not writes.
      functionName: 'approve',
      args: [account.address, account.address],
    },
  )
}

// An injected provider such as `window.ethereum`, as viem and as ethers type it, fits as it is.
declare const viemInjected: EIP1193Provider
declare const ethersInjected: EthersEip1193Provider
export const viemProvider: ApsWalletProvider = viemInjected
export const ethersProvider: ApsWalletProvider = ethersInjected
export const providerAsTransport: ApsTransport = viemProvider

export async function apsWallet(): Promise<void> {
  const browserWallet = await createApsWallet({
    provider: viemProvider,
    chain: apsLocaldev,
    switchChain: true,
    rpcUrls: [RPC_URL],
  })
  const ethersBrowserWallet = await createApsWallet({
    provider: ethersProvider,
    chain: apsLocaldev,
    switchChain: true,
    rpcUrls: [RPC_URL],
  })
  const aps = await createApsContext({ transport: viemTransport, chain: apsLocaldev, ...browserWallet })
  const reader = await withApsPermit(aps, APS_STANDARD_PERMIT_KINDS, { wallet: browserWallet })
  const fullReader = await withApsPermit(aps, APS_ALL_PERMIT_KINDS, { wallet: ethersBrowserWallet })
  const left: number = reader.permit.remainingSecs()
  const leftAt: number = reader.permit.remainingSecs(100n)
  const usable: boolean = reader.permit.isUsable(ApsQueryKind.Receipt, 60)
  const stop = browserWallet.onChange(() => reader.permit.discard())
  const controller = new AbortController()
  const submitOptions: SubmitApsTransactionOptions = {
    signal: controller.signal,
    throwOnRevert: true,
    onArcConfirmed: async (sent) => {
      void sent.commitment
      void sent.arcTransactionHash
      void sent.arcBlockNumber
    },
  }
  const withoutNonce: ApsTransactionInput = {
    to: account.address,
    data: '0x',
    gasTier: ApsGasTier.Low,
  }
  const submitted = await submitApsTransaction(reader, withoutNonce, submitOptions)
  const strictSubmitted: SuccessfulSubmitApsTransactionResult = await submitApsTransaction(reader, withoutNonce, {
    signal: controller.signal,
    throwOnRevert: true,
  })
  const strictLogs = strictSubmitted.receipt.result.Success.logs
  const checkedSubmission: SuccessfulSubmitApsTransactionResult = assertApsSuccess(submitted)
  const checkedReceipt: SuccessfulApsTransactionReceipt = assertApsSuccess(submitted.receipt)
  const succeeded: ApsExecutionSuccess = assertApsSuccess(submitted.receipt.result)
  const checkedSubLogs = checkedSubmission.receipt.result.Success.logs
  const checkedReceiptLogs = checkedReceipt.result.Success.logs
  const apsParsed: MessageSent[] = messageBridge.parseMessageSent(aps, succeeded.Success.logs)
  const execError = new ApsExecutionError(submitted.receipt.result, { submission: submitted })
  const errReceipt: ApsTransactionReceipt | undefined = execError.receipt
  const errSubmission: SubmitApsTransactionResult | undefined = execError.submission
  void [
    left,
    leftAt,
    usable,
    fullReader,
    strictLogs,
    checkedSubLogs,
    checkedReceiptLogs,
    apsParsed,
    errReceipt,
    errSubmission,
  ]
  // @ts-expect-error assertApsSuccess accepts execution results/receipts/submissions, not ApsCallResult.
  assertApsSuccess(callResult)
  // @ts-expect-error sendApsTransaction requires an explicit nonce and expiry.
  await sendApsTransaction(reader, withoutNonce)
  // @ts-expect-error sendApsTransaction requires an explicit expiry even when nonce is set.
  await sendApsTransaction(reader, { ...withoutNonce, nonce: 0n })
  // @ts-expect-error sealApsTransaction requires an explicit nonce and expiry.
  await sealApsTransaction(reader, withoutNonce)
  // @ts-expect-error sealApsTransaction requires an explicit expiry even when nonce is set.
  await sealApsTransaction(reader, { ...withoutNonce, nonce: 0n })

  const strictContractWrite: SuccessfulSubmitApsTransactionResult = await writeApsContract(
    reader,
    {
      address: apsLocaldev.contracts.arcUsdc,
      abi: bridgedTokenAbi,
      functionName: 'approve',
      args: [account.address, 1n],
      gasTier: ApsGasTier.Low,
    },
    { throwOnRevert: true },
  )
  const strictEnroll: SuccessfulSubmitApsTransactionResult = await accessPolicy.enroll(
    reader,
    { target: account.address, gasTier: ApsGasTier.Low },
    { throwOnRevert: true },
  )
  const strictGrant: SuccessfulRegisterGrantResult = await grantRegistry.registerGrant(
    reader,
    {
      grantee: account.address,
      resource: { kind: GrantResourceKind.AccountNonce, target: account.address, selector: `0x${'00'.repeat(32)}` },
      constraints: { dataFromBlock: 0n, dataToBlock: 1n, expiresAt: 100n },
      gasTier: ApsGasTier.Low,
    },
    { throwOnRevert: true },
  )
  const guaranteedGrantKey: `0x${string}` = strictGrant.key
  const strictDeactivate: SuccessfulSubmitApsTransactionResult = await grantRegistry.deactivateGrant(
    reader,
    { key: `0x${'11'.repeat(32)}`, gasTier: ApsGasTier.Low },
    { throwOnRevert: true },
  )
  const deployed = await contractFactory.deploy(reader, { initCode: '0x6080', gasTier: ApsGasTier.High }, submitOptions)
  const deployedSuccess: ApsExecutionSuccess = deployed.receipt.result
  void [strictContractWrite, strictEnroll, guaranteedGrantKey, strictDeactivate, deployedSuccess]
  await contractFactory.deploy(
    reader,
    { initCode: '0x6080', gasTier: ApsGasTier.High },
    // @ts-expect-error contractFactory.deploy always throws ApsDeploymentError and omits throwOnRevert.
    { throwOnRevert: true },
  )

  const arcSide: ArcTokenBridgeSide = await tokenBridge.resolveArc(aps)
  const apsSide: ApsTokenBridgeSide = await tokenBridge.resolveAps(reader)
  const genericSide: TokenBridgeSide = arcSide
  const sector: TokenBridgeSector = genericSide.sector
  void sector
  const arcAllowanceParams: EnsureArcAllowanceParameters = { amount: 1n, resolved: arcSide }
  const apsAllowanceParams: EnsureApsAllowanceParameters = { amount: 1n, resolved: apsSide }
  const unshieldTransfer: UnshieldTransfer = { amount: 1n, recipient: account.address }
  await tokenBridge.ensureArcAllowance(aps, arcAllowanceParams, { signal: controller.signal })
  const ensuredAps: SuccessfulSubmitApsTransactionResult | undefined = await tokenBridge.ensureApsAllowance(
    reader,
    apsAllowanceParams,
    { signal: controller.signal },
  )
  void ensuredAps
  await tokenBridge.ensureApsAllowance(
    reader,
    apsAllowanceParams,
    // @ts-expect-error ensureApsAllowance always throws ApsExecutionError on revert and omits throwOnRevert.
    { throwOnRevert: false },
  )
  // @ts-expect-error ensureArcAllowance rejects an APS TokenBridgeSide.
  await tokenBridge.ensureArcAllowance(aps, { amount: 1n, resolved: apsSide })
  // @ts-expect-error ensureApsAllowance rejects an Arc TokenBridgeSide.
  await tokenBridge.ensureApsAllowance(reader, { amount: 1n, resolved: arcSide })
  await tokenBridge.shield(aps, { amount: 1n, recipient: account.address }, { signal: controller.signal })
  await tokenBridge.shield(
    aps,
    { amount: 1n, recipient: account.address },
    // @ts-expect-error shield is an Arc transaction and does not accept throwOnRevert.
    { throwOnRevert: true },
  )
  await tokenBridge.unshield(reader, unshieldTransfer, submitOptions)
  const strictUnshield: SuccessfulSubmitApsTransactionResult = await tokenBridge.unshield(reader, unshieldTransfer, {
    signal: controller.signal,
    throwOnRevert: true,
  })
  const unshieldLogs = strictUnshield.receipt.result.Success.logs
  void unshieldLogs

  const connection = await createApsConnection({ transport: viemTransport, chain: apsLocaldev })
  await submitApsTransaction({ ...connection, ...browserWallet }, transaction)

  const relayed = await createApsContext({
    transport: viemTransport,
    chain: apsLocaldev,
    ...browserWallet,
    send: viemSend,
  })
  await submitApsTransaction(relayed, transaction)
  stop()
}

type Generated = typeof import('../src/generated')
declare const blockReceiptsTypes: [
  canonicalGrant: ApsGrant,
  schema: typeof APS_BLOCK_RECEIPTS_QUERY_TYPES,
  query: ApsBlockReceiptsQuery,
  rejection: ApsBlockReceiptsRejection,
  result: ApsBlockReceiptsResult,
  resource: ApsGrantResource,
  grant: ApsReceiptGrant,
  match: ApsBlockReceiptsMatch,
  accessor: ReturnType<typeof apsBlockReceipts>,
  resultAccessor: ReturnType<typeof apsBlockReceiptsResult>,
  queryHelper: ReturnType<typeof queryApsBlockReceipts>,
  queryParameters: Parameters<typeof queryApsBlockReceipts>,
  accessorParameters: Parameters<typeof apsBlockReceipts>,
  grants: ApsBlockReceiptsMatch['grants'],
]
declare const expectedBlockReceiptsTypes: [
  canonicalGrant: import('../src/generated').ApsGrant,
  schema: Generated['APS_BLOCK_RECEIPTS_QUERY_TYPES'],
  query: import('../src/generated').ApsBlockReceiptsQuery,
  rejection: import('../src/generated').ApsBlockReceiptsRejection,
  result: import('../src/generated').ApsBlockReceiptsResult,
  resource: import('../src/generated').ApsGrantResource,
  grant: import('../src/generated').ApsGrant,
  match: Extract<ApsBlockReceiptsResult, { Matched: unknown }>['Matched'],
  accessor: ApsBlockReceiptsMatch | null,
  resultAccessor: ApsBlockReceiptsResult | null,
  queryHelper: Promise<ApsBlockReceiptsMatch | null>,
  queryParameters: [aps: import('../src').ApsQueryContext, blockNumber: bigint],
  accessorParameters: [answer: ApsQueryResult],
  grants: ApsGrant[],
]
export const checkedBlockReceiptsTypes: typeof expectedBlockReceiptsTypes = blockReceiptsTypes
export const checkedBlockReceiptsContracts: typeof blockReceiptsTypes = expectedBlockReceiptsTypes

export const singleReceiptBody: ApsQueryBody = {
  kind: ApsQueryKind.Receipt,
  commitment: '0x0000000000000000000000000000000000000000000000000000000000000001',
}
export const blockReceiptBody: ApsQueryBody = { kind: ApsQueryKind.Receipt, blockNumber: 0n }
export const bothReceiptInputs: ApsQueryBody = {
  kind: ApsQueryKind.Receipt,
  commitment: singleReceiptBody.commitment,
  // @ts-expect-error A Receipt query accepts one input.
  blockNumber: 0n,
}
// @ts-expect-error A Receipt query requires an input.
export const missingReceiptInput: ApsQueryBody = { kind: ApsQueryKind.Receipt }
