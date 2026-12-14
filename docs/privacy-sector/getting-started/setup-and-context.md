# Setup and Context

Install `@circle-fin/arc-privacy`, pick a chain, and build an APS context for viem, ethers, or a browser wallet.

> The APS interface is under active development and can change before the first release.

## Prerequisites

- An Arc RPC endpoint with `arc_privacySector_*` enabled.
- A funded Arc account to pay gas for `PrivacySector.transact` calls.
- An APS signing key for private transactions and signed queries (needs no Arc funds; public queries need no key).
- Node.js 20 or later, or a browser with WebCrypto.
- `@circle-fin/arc-privacy`, plus `viem` or `ethers`.

Using a separate Arc account or relayer to pay gas keeps your APS signing address off public Arc transactions. See [Privacy Model and Pitfalls](../architecture/privacy-model.md) for what stays private on Arc.

## Install

Build the package first so `dist/` is present:

```sh
cd arc-privacy
npm install
npm run build
```

Then install from your local copy with `install-links=true` in `.npmrc` so npm copies the package into `node_modules`:

```sh
echo 'install-links=true' >> .npmrc
npm install <path-to>/arc-privacy
```

After updating the package source, rebuild it, delete `node_modules/@circle-fin/arc-privacy`, and run `npm install` again.

## Choose a chain

The SDK includes two built-in chains:

| Chain | Chain ID | Notes |
| --- | --- | --- |
| `apsLocaldev` | `1337` | Includes `AccessPolicy`, `GrantRegistry`, and genesis APS USDC |
| `apsPrivacynet` | `5042003` | Includes `AccessPolicy` and `GrantRegistry` |

Look up a built-in chain with `getApsChain(chainId)`, or customize a chain with `defineApsChain` to pin the enclave public key or add post-genesis contracts (`apsUsdc`, `tokenBridge`):

```ts
import { apsPrivacynet, defineApsChain } from '@circle-fin/arc-privacy'

const privacynet = defineApsChain({
  ...apsPrivacynet,
  enclavePublicKey: '0x...', // published aps_public_key from the network key ceremony
  contracts: {
    ...apsPrivacynet.contracts,
    apsUsdc: '0x...',
  },
})
```

Pinning `enclavePublicKey` protects private transactions and signed queries from a dishonest RPC node substituting its own key. When pinned, `createApsContext` checks the RPC's key and throws `EnclavePublicKeyMismatchError` on a mismatch. See [Encryption and Keys](../architecture/encryption-and-keys.md) for how enclave keys work.

## Create a context

`createApsContext` checks the RPC chain ID, resolves the enclave public key, and caches the tier payload sizes from `GasTiers`. Pass `address` to verify signatures locally before sending, and `send` if the context will submit transactions.

### With viem

```ts
import { createPublicClient, createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { apsLocaldev, createApsContext } from '@circle-fin/arc-privacy'

const transport = http('http://127.0.0.1:8545')
const account = privateKeyToAccount('0x...') // funded on Arc
const publicClient = createPublicClient({ transport })
const walletClient = createWalletClient({ account, transport })

const aps = await createApsContext({
  transport: publicClient,
  chain: apsLocaldev,
  address: account.address,
  sign: (typedData) => account.signTypedData(typedData),
  send: (request) => walletClient.sendTransaction({ ...request, chain: null }),
})
```

### With ethers

```ts
import { JsonRpcProvider, Wallet } from 'ethers'
import { apsLocaldev, createApsContext } from '@circle-fin/arc-privacy'

const provider = new JsonRpcProvider('http://127.0.0.1:8545')
const wallet = new Wallet('0x...', provider)

const aps = await createApsContext({
  transport: { request: ({ method, params }) => provider.send(method, params ?? []) },
  chain: apsLocaldev,
  address: wallet.address as `0x${string}`,
  sign: (typedData) => wallet.signTypedData(typedData.domain, typedData.types, typedData.message),
  send: async (request) => (await wallet.sendTransaction(request)).hash,
})
```

### With a browser wallet

Use `createApsWallet` for an injected EIP-1193 provider (`window.ethereum`), paired with an Arc RPC client for `transport` (many wallets do not forward `arc_privacySector_*` methods):

```ts
import { createPublicClient, http } from 'viem'
import { apsLocaldev, createApsContext, createApsWallet } from '@circle-fin/arc-privacy'

const publicClient = createPublicClient({ transport: http('http://127.0.0.1:8545') })
const wallet = await createApsWallet({ provider: window.ethereum, chain: apsLocaldev })

const aps = await createApsContext({
  transport: publicClient,
  chain: apsLocaldev,
  ...wallet,
})
```

Override `send` after `...wallet` to pay Arc gas from a relayer, and subscribe to account, chain, or disconnect changes with `wallet.onChange`. See [Browser Permits](browser-permits.md) to avoid prompting the wallet on every read.

## Share one connection across signers

When a backend serves multiple APS signers through one Arc relayer, call `createApsConnection` once and spread it into each signer's context:

```ts
import { createApsConnection, type ApsSendContext } from '@circle-fin/arc-privacy'

const connection = await createApsConnection({ transport: publicClient, chain: apsLocaldev })

const contextFor = (signer: typeof account): ApsSendContext => ({
  ...connection,
  address: signer.address,
  sign: (typedData) => signer.signTypedData(typedData),
  send: (request) => relayerWalletClient.sendTransaction({ ...request, chain: null }),
})
```

All contexts created from `connection` share one cached `payloadSizes` instance. For manual context construction without calling `arc_privacySector_getPublicKey` or `GasTiers`, see [Setup and Wallets Reference](../sdk-reference/setup-and-wallets.md).

## Safe error logging

All SDK errors extend `ArcPrivacyError`. Some errors (`ApsCallError`, `ApsExecutionError`, `ApsDeploymentError`) carry private response fields as non-enumerable properties, so log only `error.name` and `error.message`:

```ts
try {
  // APS call or transaction
} catch (error: unknown) {
  console.error(error instanceof Error ? `${error.name}: ${error.message}` : 'APS operation failed')
}
```

## Next steps

- Send your first private transaction in [Transactions and Receipts](transactions-and-receipts.md).
- Browse every setup and wallet helper in [Setup and Wallets Reference](../sdk-reference/setup-and-wallets.md).
- Read how enclave keys and encryption work in [Encryption and Keys](../architecture/encryption-and-keys.md).
