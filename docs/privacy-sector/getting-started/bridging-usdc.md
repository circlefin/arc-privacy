# Bridging USDC

Configure the token bridge on an `ApsChain`, shield USDC from Arc into APS, unshield APS USDC back to Arc, or run a complete end-to-end script on `apsLocaldev`.

## Configure `contracts.tokenBridge`

Because token bridges are deployed after genesis, add `contracts.tokenBridge` with `defineApsChain`:

```ts
import { apsLocaldev, createApsContext, defineApsChain } from '@circle-fin/arc-privacy'

const chain = defineApsChain({
  ...apsLocaldev,
  contracts: {
    ...apsLocaldev.contracts,
    tokenBridge: {
      arcService: '0x...', // CrossChainTokenService proxy on Arc
      apsService: '0x...', // CrossChainTokenService proxy on APS
      tokenId: '0x...',    // 32-byte bridge ID for USDC
    },
  },
})

const aps = await createApsContext({
  transport: publicClient,
  chain,
  address: account.address,
  sign: (typedData) => account.signTypedData(typedData),
  send: (request) => walletClient.sendTransaction({ ...request, chain: null }),
})
```

Calling a `tokenBridge` helper without `contracts.tokenBridge` configured throws `MissingContractError`. Transfers default to `zeroFeeQuote()` (zero bridge fee, zero native value).

## Shield USDC (Arc to APS)

Approve the Arc `TokenManager`, call `tokenBridge.shield`, and confirm arrival by reading the recipient's APS balance:

```ts
import { bridgedTokenAbi, readApsContract, tokenBridge } from '@circle-fin/arc-privacy'

const amount = 1_000_000n // 1 USDC (6 decimals)

// 1. Approve the Arc TokenManager.
const arcToken = await tokenBridge.arcToken(aps)
const arcTokenManager = await tokenBridge.arcTokenManager(aps)
const approveHash = await walletClient.writeContract({
  address: arcToken,
  abi: bridgedTokenAbi,
  functionName: 'approve',
  args: [arcTokenManager, amount],
})
await publicClient.waitForTransactionReceipt({ hash: approveHash })

// 2. Shield on Arc and wait for the Arc receipt.
await tokenBridge.shield(aps, { amount, recipient: account.address })

// 3. Check the recipient's APS USDC balance.
const apsToken = await tokenBridge.apsToken(aps)
const balance = await readApsContract(aps, {
  address: apsToken,
  abi: bridgedTokenAbi,
  functionName: 'balanceOf',
  args: [account.address],
})
```

## Unshield USDC (APS to Arc)

Approve the APS `TokenManager` privately, call `tokenBridge.unshield` on `ApsGasTier.Medium` or `ApsGasTier.High`, and verify the `TransferDelivered` event on Arc:

```ts
import {
  APS_SECTOR_ID,
  ApsGasTier,
  apsExecuted,
  apsExpiry,
  bridgedTokenAbi,
  isSuccess,
  queryApsNonce,
  tokenBridge,
  tokenBridgeAbi,
  writeApsContract,
} from '@circle-fin/arc-privacy'

const amount = 1_000_000n
const nonce = await queryApsNonce(aps)
const expiry = apsExpiry()

// 1. Approve the APS TokenManager privately.
const apsToken = await tokenBridge.apsToken(aps)
const apsTokenManager = await tokenBridge.apsTokenManager(aps)
const approve = await writeApsContract(aps, {
  address: apsToken,
  abi: bridgedTokenAbi,
  functionName: 'approve',
  args: [apsTokenManager, amount],
  nonce,
  gasTier: ApsGasTier.Medium,
  expiry,
})
if (!isSuccess(apsExecuted(approve.receipt))) throw new Error('APS approve did not succeed')

// 2. Submit the private unshield (use Medium or High; Low is too small for the transfer payload).
const fromBlock = await publicClient.getBlockNumber()
const unshield = await tokenBridge.unshield(aps, {
  amount,
  recipient: account.address,
  nonce: nonce + 1n,
  gasTier: ApsGasTier.Medium,
  expiry,
})
if (!isSuccess(apsExecuted(unshield.receipt))) throw new Error('APS unshield did not succeed')

// 3. Once the next Arc block lands, verify TransferDelivered on `arcService`.
const deliveries = await publicClient.getContractEvents({
  address: chain.contracts.tokenBridge!.arcService,
  abi: tokenBridgeAbi,
  eventName: 'TransferDelivered',
  args: { transferRecipient: account.address },
  fromBlock,
})
const delivered = deliveries.some(
  ({ args }) => args.sourceDomain === APS_SECTOR_ID && args.amount === amount,
)
```

## Caveats

- `tokenBridge` helpers throw `InvalidTokenBridgeTransferError` if `amount <= 0n` or `recipient` is the zero address.
- Unshielding on `ApsGasTier.Low` throws `InvalidApsPayloadError` before signing. Always use `Medium` or `High` (the default).
- Cross-sector transfers are public on both sectors: shielding links the Arc sender to the APS recipient, and unshielding links the APS signer to the Arc recipient.
- See [Message and Token Bridge](../primitives/message-and-token-bridge.md) for `MessageBridge.messageStatus`, failed-delivery retries, and fee-service enrollment rules.

## End-to-end example on `apsLocaldev`

This script connects with a shared relayer, approves a deployer, deploys `Counter`, configures `AccessPolicy`, sends a private write, and reads back finalized state:

```ts
import { createPublicClient, createWalletClient, http, parseAbi, toFunctionSelector, type Hex } from 'viem'
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts'
import {
  ApsGasTier,
  FunctionVisibility,
  accessPolicy,
  apsLocaldev,
  contractFactory,
  contractFactoryAbi,
  createApsConnection,
  queryApsNonce,
  readApsContract,
  writeApsContract,
  type ApsSendContext,
} from '@circle-fin/arc-privacy'

const COUNTER_ABI = parseAbi(['function count() view returns (uint256)', 'function increment()'])
const COUNTER_INITCODE: Hex = '0x6080604052...' // compiled creation bytecode (<= 32,320 bytes)

const transport = http('http://127.0.0.1:8545')
const publicClient = createPublicClient({ transport })
const relayer = createWalletClient({ account: privateKeyToAccount('0x...'), transport })
const connection = await createApsConnection({ transport: publicClient, chain: apsLocaldev })

const contextFor = (signer: ReturnType<typeof privateKeyToAccount>): ApsSendContext => ({
  ...connection,
  address: signer.address,
  sign: (typedData) => signer.signTypedData(typedData),
  send: (request) => relayer.sendTransaction({ ...request, chain: null }),
})

const asAdmin = contextFor(privateKeyToAccount('0x...')) // ContractFactory & AccessPolicy owner
const user = privateKeyToAccount(generatePrivateKey())   // needs no Arc funds
const asUser = contextFor(user)

// 1. Approve `user` and deploy Counter through ContractFactory.
await writeApsContract(asAdmin, {
  address: apsLocaldev.contracts.contractFactory,
  abi: contractFactoryAbi,
  functionName: 'addDeployer',
  args: [user.address],
  nonce: await queryApsNonce(asAdmin),
  gasTier: ApsGasTier.Low,
})
const { address: counter } = await contractFactory.deploy(asUser, {
  initCode: COUNTER_INITCODE,
  nonce: await queryApsNonce(asUser),
  gasTier: ApsGasTier.High,
})

// 2. Stage AccessPolicy rules and enroll Counter.
await accessPolicy.setPolicyManager(asAdmin, {
  target: counter,
  policyManager: user.address,
  nonce: await queryApsNonce(asAdmin),
  gasTier: ApsGasTier.Low,
})
await accessPolicy.setFunctionPolicies(asUser, {
  target: counter,
  functionSelectors: [toFunctionSelector('count()')],
  visibility: FunctionVisibility.Public,
  queryable: true,
  nonce: await queryApsNonce(asUser),
  gasTier: ApsGasTier.Low,
})
await accessPolicy.setFunctionPolicies(asUser, {
  target: counter,
  functionSelectors: [toFunctionSelector('increment()')],
  visibility: FunctionVisibility.Public,
  queryable: false,
  nonce: await queryApsNonce(asUser),
  gasTier: ApsGasTier.Low,
})
await accessPolicy.enroll(asAdmin, {
  target: counter,
  nonce: await queryApsNonce(asAdmin),
  gasTier: ApsGasTier.Low,
})

// 3. Write privately and read back from finalized state.
await writeApsContract(asUser, {
  address: counter,
  abi: COUNTER_ABI,
  functionName: 'increment',
  nonce: await queryApsNonce(asUser),
  gasTier: ApsGasTier.Low,
})
const count = await readApsContract(asUser, {
  address: counter,
  abi: COUNTER_ABI,
  functionName: 'count',
})
console.log(`count = ${count}`)
```

In production code, check `isSuccess(apsExecuted(receipt))` after each write and log only `error.name` and `error.message` on failure.

## Next steps

- Learn how `MessageBridge` and the Token Bridge work in [Message and Token Bridge](../primitives/message-and-token-bridge.md).
- Browse all contract helpers and ABIs in [Contracts and ABIs Reference](../sdk-reference/contracts-and-abis.md).
- Review the full trust model and pitfalls in [Privacy Model and Pitfalls](../architecture/privacy-model.md).
