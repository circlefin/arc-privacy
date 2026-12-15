# Setup and Wallets

This page documents every export used to define networks, compute EIP-712 domains, resolve enclave public keys, build connections and contexts, adapt browser wallets, and configure polling waits.

<details>
<summary>Quick index</summary>

- Chains: [Built-in chains](#built-in-chains), [`defineApsChain`](#defineapschain), [`getApsChain`](#getapschain), [Chain types](#chain-types)
- EIP-712 domain: [`apsDomain`](#apsdomain), [`ApsDomain`](#apsdomain-1)
- Enclave keys: [`EnclavePublicKey`](#enclavepublickey), [`normalizeEnclavePublicKeyHex`](#normalizeenclavepublickeyhex), [`parseEnclavePublicKey`](#parseenclavepublickey), [`getEnclavePublicKey`](#getenclavepublickey), [`resolveEnclavePublicKey`](#resolveenclavepublickey)
- Contexts: [`createApsConnection`](#createapsconnection), [`createApsContext`](#createapscontext), [Context and callback types](#context-and-callback-types)
- Browser wallets: [`createApsWallet`](#createapswallet), [Wallet types](#wallet-types)
- Utilities: [`MAX_UINT64`](#max_uint64), [`WaitOptions`](#waitoptions)

</details>

## Chains

### Built-in chains

| Export | Type | Chain ID | Predeployed network contracts |
| --- | --- | --- | --- |
| `apsLocaldev` | `ApsChain` | `1337` | `accessPolicy`, `grantRegistry`, `apsUsdc` (`0x3600...0000`) |
| `apsPrivacynet` | `ApsChain` | `5042003` | `accessPolicy`, `grantRegistry` (no predeployed `apsUsdc`) |
| `apsChains` | `readonly ApsChain[]` | `1337`, `5042003` | Read-only list `[apsLocaldev, apsPrivacynet]` |

Built-in chains do not pin an `enclavePublicKey` or set `tokenBridge`. Use `defineApsChain` to clone a built-in chain with a pinned key or deployed token bridge addresses.

### `defineApsChain`

```ts
function defineApsChain(parameters: ApsChainParameters): ApsChain
```

Creates a frozen `ApsChain` with all fixed protocol contract addresses, optional network predeploys (`accessPolicy`, `grantRegistry`), optional `apsUsdc`, optional `tokenBridge`, and an optional pinned `enclavePublicKey`.

Validation and errors:

- Throws `InvalidChainError` if `id` is not a positive safe integer, `name` is empty, an unknown contract key is provided, a fixed protocol contract is given a non-matching address, `apsUsdc` is not a valid address, `tokenBridge` has an invalid service address or a `tokenId` that is not 32 bytes, or `enclavePublicKey` is not non-empty byte-aligned hex.
- Passing an existing chain's `contracts` object works directly, so `{ ...apsPrivacynet, enclavePublicKey }` is valid.
- Cryptographic X-Wing validation of `enclavePublicKey` runs later when `parseEnclavePublicKey` or `resolveEnclavePublicKey` parses it.

```ts
import { apsPrivacynet, defineApsChain } from '@circle-fin/arc-privacy'

const chain = defineApsChain({
  ...apsPrivacynet,
  enclavePublicKey: publishedKeyHex,
  contracts: {
    ...apsPrivacynet.contracts,
    tokenBridge: { arcService, apsService, tokenId },
  },
})
```

### `getApsChain`

```ts
function getApsChain(chainId: number | bigint): ApsChain | undefined
```

Looks up a built-in chain in `apsChains` by numeric or `bigint` chain ID. Returns `undefined` when no built-in chain matches.

### Chain types

```ts
type ApsTokenBridge = {
  readonly arcService: Address.Address
  readonly apsService: Address.Address
  readonly tokenId: Hex.Hex // 32-byte token identifier
}

type ApsContracts = {
  readonly privacySector: Address.Address
  readonly gasTiers: Address.Address
  readonly arcUsdc: Address.Address
  readonly messageBridge: Address.Address
  readonly apsMessenger: Address.Address
  readonly contractFactory: Address.Address
  readonly apsDenylist: Address.Address
  readonly apsUsdc?: Address.Address | undefined
  readonly accessPolicy?: Address.Address | undefined
  readonly grantRegistry?: Address.Address | undefined
  readonly tokenBridge?: ApsTokenBridge | undefined
}

type ApsNetworkContracts = {
  readonly accessPolicy?: boolean | undefined
  readonly grantRegistry?: boolean | undefined
  readonly apsUsdc?: Address.Address | undefined
  readonly tokenBridge?: ApsTokenBridge | undefined
}

type ApsChain = {
  readonly id: number
  readonly name: string
  readonly enclavePublicKey?: Hex.Hex | undefined
  readonly contracts: ApsContracts
}

type ApsChainParameters = {
  readonly id: number
  readonly name: string
  readonly enclavePublicKey?: string | Uint8Array | undefined
  readonly contracts?: ApsNetworkContracts | ApsContracts | undefined
}
```

## EIP-712 domain

### `apsDomain`

```ts
function apsDomain(aps: { readonly chain: ApsChain }): ApsDomain
```

Returns the EIP-712 domain shared by every APS transaction, signed query, and permit on `aps.chain`.

- `name`: `'Arc Privacy Sector'`
- `version`: `'1'`
- `chainId`: `aps.chain.id`
- `verifyingContract`: `0x18000000000000000000000000000000000000ff`

Signing against the wrong `chainId` does not produce an invalid signature error on the enclave. Instead, `ecrecover` derives a different signer address and answers for that address. Set `address` on your context to catch mismatches locally before sending.

### `ApsDomain`

```ts
type ApsDomain = {
  readonly name: string
  readonly version: string
  readonly chainId: number
  readonly verifyingContract: Address.Address
}
```

## Enclave public keys

### `EnclavePublicKey`

```ts
type EnclavePublicKey = {
  readonly hex: Hex.Hex
  readonly cryptoKey: CryptoKey
}
```

Holds the raw lowercase 1,216-byte X-Wing public key hex alongside the parsed WebCrypto `CryptoKey` used by HPKE sealing.

### `normalizeEnclavePublicKeyHex`

```ts
function normalizeEnclavePublicKeyHex(value: string | Uint8Array): Hex.Hex
```

Converts a byte array or hex string (with or without `0x`, any case) to lowercase `0x`-prefixed hex. Throws `InvalidEnclavePublicKeyError` if a `Uint8Array` is empty, or if a string is empty, odd-length, or contains non-hex characters. Does not check X-Wing key length or validity.

### `parseEnclavePublicKey`

```ts
function parseEnclavePublicKey(value: string | Uint8Array): Promise<EnclavePublicKey>
```

Normalizes `value` and deserializes it as an X-Wing public key (including a trial encapsulation to verify the ML-KEM-768 component). Throws `InvalidEnclavePublicKeyError` if the length is not 1,216 bytes or the key is invalid.

### `getEnclavePublicKey`

```ts
function getEnclavePublicKey(transport: ApsTransport): Promise<Hex.Hex>
```

Calls `arc_privacySector_getPublicKey` on `transport` and returns the normalized hex string. Throws `InvalidEnclavePublicKeyError` if the RPC answer is not a valid hex string.

The RPC answer is unsigned. Pin the network's published key on `chain` and use `resolveEnclavePublicKey` (or `createApsConnection` / `createApsContext`) to verify the node's key against the pinned value.

### `resolveEnclavePublicKey`

```ts
function resolveEnclavePublicKey(parameters: {
  readonly chain: ApsChain
  readonly transport?: ApsTransport | undefined
}): Promise<EnclavePublicKey>
```

Resolves and parses the enclave public key according to these rules:

- Both `chain.enclavePublicKey` and `transport` provided: fetches the key from `transport`, throws `EnclavePublicKeyMismatchError` if it differs from the pinned key, then parses and returns it.
- Only `chain.enclavePublicKey` provided: parses and returns the pinned key with no RPC call.
- Only `transport` provided: fetches, parses, and returns the RPC key.
- Neither provided: throws `MissingEnclavePublicKeyError`.

## Connections and contexts

### `createApsConnection`

```ts
function createApsConnection(parameters: CreateApsConnectionParameters): Promise<ApsConnection>
```

Initializes the shared network state for an `ApsChain` without a signer:

1. Validates any caller-provided `payloadSizes` locally first (throws `InvalidPayloadSizesError` before making RPC calls).
2. Runs `eth_chainId`, `resolveEnclavePublicKey`, and (unless `payloadSizes` was passed) `createPayloadSizesContext` in parallel.
3. Checks `eth_chainId` against `chain.id` first, throwing `InvalidChainError` before surfacing key or GasTiers failures.

If you pass an existing `PayloadSizesContext`, it is kept by reference so calling `payloadSizes.refresh()` updates every context sharing that connection.

### `createApsContext`

```ts
function createApsContext(
  parameters: CreateApsContextParameters & { readonly send: ApsSendTransaction },
): Promise<ApsContext & { readonly send: ApsSendTransaction }>
function createApsContext(parameters: CreateApsContextParameters): Promise<ApsContext>
```

Calls `createApsConnection` and attaches `sign`, optional `address` (validated and lowercased; throws `InvalidHexError` on a bad checksum), and optional `send`.

When `address` is set, every signature produced by `sign` is checked locally to recover `address`, throwing `SignerMismatchError` before anything is sent.

```ts
import { apsLocaldev, createApsContext } from '@circle-fin/arc-privacy'

const aps = await createApsContext({
  transport: publicClient,
  chain: apsLocaldev,
  address: account.address,
  sign: (typedData) => account.signTypedData(typedData),
  send: (req) => walletClient.sendTransaction(req),
})
```

### Context and callback types

```ts
type ApsSignTypedData = (typedData: ApsTypedData) => Promise<string>

type ArcTransactionRequest = {
  readonly to: Address.Address
  readonly data: Hex.Hex
}

type ApsSendTransaction = (request: ArcTransactionRequest) => Promise<string>

type ApsContext = {
  readonly transport: ApsTransport
  readonly chain: ApsChain
  readonly enclavePublicKey: EnclavePublicKey
  readonly payloadSizes: PayloadSizesContext
  readonly sign: ApsSignTypedData
  readonly address?: Address.Address | undefined
  readonly send?: ApsSendTransaction | undefined
  readonly permit?: ApsPermitSession | undefined
}

type ApsConnection = Pick<ApsContext, 'transport' | 'chain' | 'enclavePublicKey' | 'payloadSizes'>

type ApsQueryContext = Pick<
  ApsContext,
  'transport' | 'chain' | 'sign' | 'address' | 'enclavePublicKey' | 'permit'
>

type ApsPublicQueryContext = Pick<ApsContext, 'transport'>

type ApsSendContext = ApsQueryContext &
  Pick<ApsContext, 'payloadSizes'> & {
    readonly send: ApsSendTransaction
  }

type CreateApsConnectionParameters = {
  readonly transport: ApsTransport
  readonly chain: ApsChain
  readonly payloadSizes?: GasTierPayloadSizes | PayloadSizesContext | undefined
}

type CreateApsContextParameters = CreateApsConnectionParameters & {
  readonly sign: ApsSignTypedData
  readonly address?: Address.Address | undefined
  readonly send?: ApsSendTransaction | undefined
}
```

## Browser wallets (EIP-1193)

### `createApsWallet`

```ts
function createApsWallet(parameters: CreateApsWalletParameters): Promise<ApsWallet>
```

Adapts an EIP-1193 browser wallet provider (such as `window.ethereum`) into `{ address, sign, send, onChange }`.

Behavior:

- Calls `eth_requestAccounts` by default (`requestAccounts: true`), or `eth_accounts` when `requestAccounts: false` to check an already-connected wallet without prompting.
- Uses `parameters.address` if given (checking that the wallet lists it), or `accounts[0]` otherwise.
- Checks `eth_chainId` against `chain.id`. When `switchChain` is `true` and the wallet is on another chain, calls `wallet_switchEthereumChain`, falls back to `wallet_addEthereumChain` (using `ARC_NATIVE_CURRENCY` and `rpcUrls`) on code `4902` when `rpcUrls` is non-empty, switches again if the wallet added without switching, verifies `eth_chainId`, and re-reads `eth_accounts`.
- `sign` formats the typed data with an explicit `EIP712Domain` type and decimal-string `bigint` values, then calls `eth_signTypedData_v4`.
- `send` calls `eth_sendTransaction` with `{ from, to, data }`.
- `onChange` registers listeners for `accountsChanged`, `chainChanged`, and `disconnect` (when the provider supports `on` and `removeListener`) and returns an unsubscribe function.

Errors:

- `InvalidHexError`: `parameters.address` is not a valid 20-byte address (thrown before any RPC call).
- `InvalidWalletError`: the wallet returned no valid accounts or does not list `parameters.address`.
- `InvalidChainError`: `parameters.rpcUrls` contains an entry that is not an `http:`/`https:` URL without credentials (thrown before any RPC call), or the wallet's `eth_chainId` does not match `chain.id`.
- `InvalidResponseError`: `eth_signTypedData_v4` or `eth_sendTransaction` did not return a string.

```ts
import { apsLocaldev, ApsQueryKind, createApsContext, createApsWallet, withApsPermit } from '@circle-fin/arc-privacy'

const wallet = await createApsWallet({ provider: window.ethereum, chain: apsLocaldev })
const base = await createApsContext({ transport, chain: apsLocaldev, ...wallet })
const aps = await withApsPermit(base, [ApsQueryKind.Nonce, ApsQueryKind.Receipt, ApsQueryKind.Call])

const stop = wallet.onChange(() => {
  aps.permit.discard()
})
```

To use a separate relayer for Arc gas while keeping the browser wallet as the APS signer, spread `wallet` and override `send`: `{ transport, chain, ...wallet, send: relayerSend }`.

### Wallet types

```ts
type ApsWalletProvider = {
  request(args: { method: string; params?: readonly unknown[] | object | undefined }): Promise<unknown>
  on?(event: string, listener: (payload: unknown) => void): unknown
  removeListener?(event: string, listener: (payload: unknown) => void): unknown
}

type ApsWalletChange = 'accountsChanged' | 'chainChanged' | 'disconnect'

type ApsWallet = {
  readonly address: Address.Address
  readonly sign: ApsSignTypedData
  readonly send: ApsSendTransaction
  onChange(listener: (change: ApsWalletChange) => void): () => void
}

type CreateApsWalletParameters = {
  readonly provider: ApsWalletProvider
  readonly chain: ApsChain
  readonly address?: string | undefined
  readonly requestAccounts?: boolean | undefined
  readonly switchChain?: boolean | undefined
  readonly rpcUrls?: readonly string[] | undefined
}
```

## Shared utilities

### `MAX_UINT64`

```ts
const MAX_UINT64: bigint // 18446744073709551615n (2n ** 64n - 1n)
```

The largest `uint64` value. Used as the default upper `toBlock` in commitment queries. `MAX_UINT64` cannot be used as an `ApsTransaction.nonce`, because the EVM cannot increment a nonce past `2^64 - 1`.

### `WaitOptions`

```ts
type WaitOptions = {
  readonly timeoutMs?: number | undefined
  readonly intervalMs?: number | undefined
  readonly signal?: AbortSignal | undefined
}
```

Polling options accepted by `waitForArcReceipt`, `waitForApsTransactionReceipt`, `sendApsTransaction`, `submitApsTransaction`, `messageBridge.waitFor*`, and all contract write helpers.

- `timeoutMs`: total wait time in milliseconds (default `60_000`; `Infinity` is allowed; `NaN` throws `InvalidWaitOptionsError`).
- `intervalMs`: delay between polls in milliseconds (defaults: `500` for Arc receipts, `1_000` for APS receipts and message delivery; must be a finite number greater than `0`, otherwise throws `InvalidWaitOptionsError`).
- `signal`: optional `AbortSignal` that cancels the wait, clears any active sleep timer, and rejects with `signal.reason` directly (matching `signal.throwIfAborted()`).
