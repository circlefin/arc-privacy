# Crypto, RPC, and Errors

This page documents the HPKE sealing primitives, signature normalization, typed-data types, raw JSON-RPC wrappers, protocol constants, EIP-712 type tables, all 31 error classes, and the `@circle-fin/arc-privacy/testing` subpath.

For cryptographic rationale and wire layouts, see [Encryption and Keys](../architecture/encryption-and-keys.md) and [Protocol Reference](../architecture/protocol-reference.md).

<details>
<summary>Quick index</summary>

- HPKE and signatures: [`ResultKeyPair`](#resultkeypair), [`generateResultKeyPair`](#generateresultkeypair), [`sealTransactionWire`](#sealtransactionwire), [`sealQueryWire`](#sealquerywire), [`sealPermitQueryWire`](#sealpermitquerywire), [`normalizeApsSignature`](#normalizeapssignature), [Typed-data types](#typed-data-types)
- RPC wrappers: [`ApsTransport`](#apstransport), [`APS_RPC_METHODS`](#aps_rpc_methods), [`APS_RPC_ERROR_CODES`](#aps_rpc_error_codes), [Low-level RPC request functions](#low-level-rpc-request-functions), [RPC error inspection helpers](#rpc-error-inspection-helpers)
- Constants: [Addresses](#addresses), [Sector IDs, selectors, and EIP-712 domain](#sector-ids-selectors-and-eip-712-domain), [Limits and timing](#limits-and-timing), [HPKE sizes, padding, and labels](#hpke-sizes-padding-and-labels), [EIP-712 type tables](#eip-712-type-tables)
- Errors and testing: [Error catalog](#error-catalog), [Testing subpath](#testing-subpath)

</details>

## HPKE, signatures, and typed data

APS uses RFC 9180 HPKE base mode with X-Wing (ML-KEM-768 + X25519), HKDF-SHA256, and AES-256-GCM. Wire ciphertexts are `encapsulated_key || aead_ciphertext` with no length prefix.

### `ResultKeyPair`

```ts
type ResultKeyPair = {
  readonly publicKey: CryptoKey
  readonly privateKey: CryptoKey
  readonly publicKeyHex: Hex.Hex // 1,216-byte raw X-Wing public key
}
```

### `generateResultKeyPair`

```ts
function generateResultKeyPair(): Promise<ResultKeyPair>
```

Generates a fresh random X-Wing key pair for receiving one query response (or one permit session). Always generate randomly; never derive from a seed.

### `sealTransactionWire`

```ts
function sealTransactionWire(
  aps: { readonly enclavePublicKey: EnclavePublicKey },
  wire: Hex.Hex,
): Promise<Hex.Hex>
```

HPKE-seals a padded transaction wire to `aps.enclavePublicKey` using `TRANSACTION_HPKE_GLOBAL_KEY_INFO` and `TRANSACTION_HPKE_GLOBAL_KEY_AAD`. Pad `wire` with `padTransactionWire` first, or `PrivacySector.transact` will reject the ciphertext length.

### `sealQueryWire`

```ts
function sealQueryWire(
  aps: { readonly enclavePublicKey: EnclavePublicKey },
  wire: Hex.Hex,
): Promise<Hex.Hex>
```

HPKE-seals an encoded `SignedApsQueryWire` using `QUERY_HPKE_GLOBAL_KEY_INFO` and `QUERY_HPKE_GLOBAL_KEY_AAD` for `arc_privacySector_privateQuery`.

### `sealPermitQueryWire`

```ts
function sealPermitQueryWire(
  aps: { readonly enclavePublicKey: EnclavePublicKey },
  wire: Hex.Hex,
): Promise<Hex.Hex>
```

HPKE-seals an encoded `PermitApsQueryWire` using `PERMIT_QUERY_HPKE_GLOBAL_KEY_INFO` and `PERMIT_QUERY_HPKE_GLOBAL_KEY_AAD` for `arc_privacySector_permitQuery`. Because the labels differ from signed queries, neither RPC path can decrypt the other's ciphertext.

### `normalizeApsSignature`

```ts
function normalizeApsSignature(signature: string): Hex.Hex
```

Validates a 65-byte secp256k1 signature and normalizes it to `r || s || v` with `v` in `{27, 28}` and low `s` (`s <= n / 2`), flipping `yParity` when negating `s`. Throws `InvalidSignatureError` if the hex is malformed or `r` or `s` is outside `1..n-1`.

### Typed-data types

```ts
type ApsTypedDataField = { name: string; type: string }

type ApsPrimaryType = 'ApsTransaction' | 'ApsQueryRequest' | 'ApsPermit'

type ApsTypedData<
  primaryType extends ApsPrimaryType = ApsPrimaryType,
  message = Record<string, unknown>,
> = {
  domain: ApsDomain
  types: Record<string, ApsTypedDataField[]>
  primaryType: primaryType
  message: message
}
```

## RPC wrappers and helpers

### `ApsTransport`

```ts
interface ApsTransport {
  request(args: { method: string; params?: readonly unknown[] | undefined }): Promise<unknown>
}
```

Minimal EIP-1193 transport interface. A viem `PublicClient` or `WalletClient` satisfies `ApsTransport` directly. With ethers:

```ts
const transport: ApsTransport = {
  request: ({ method, params }) => provider.send(method, params ?? []),
}
```

### `APS_RPC_METHODS`

| Key | JSON-RPC method string |
| --- | --- |
| `getPublicKey` | `'arc_privacySector_getPublicKey'` |
| `privateQuery` | `'arc_privacySector_privateQuery'` |
| `permitQuery` | `'arc_privacySector_permitQuery'` |
| `call` | `'arc_privacySector_call'` |
| `getLogs` | `'arc_privacySector_getLogs'` |
| `getCode` | `'arc_privacySector_getCode'` |
| `getTransactionReceipt` | `'arc_privacySector_getTransactionReceipt'` |

### `APS_RPC_ERROR_CODES`

| Key | Code | Meaning |
| --- | --- | --- |
| `ServiceUnavailable` | `-32005` | Enclave sidecar unreachable or not yet restored |
| `ServiceOverloaded` | `-32006` | Enclave sidecar overloaded |
| `RequestTimedOut` | `-32007` | Sidecar or node request deadline exceeded |
| `InvalidRequest` | `-32602` | Malformed, stale, oversized, or rejected parameters/answer, or block range past finalized tip |
| `RequestFailed` | `-32603` | Internal node or enclave sidecar failure |
| `MethodNotServed` | `-32601` | Method disabled on node or not supported by this release |
| `ExecutionReverted` | `3` | `arc_privacySector_call` reverted (error `data` holds revert bytes) |
| `ExecutionFailed` | `-32000` | `arc_privacySector_call` halted or rejected by EVM |

### Low-level RPC request functions

Each wrapper checks the outer response shape (`InvalidResponseError` on mismatch) and lets JSON-RPC transport errors pass through unchanged:

| Function | Signature | Notes |
| --- | --- | --- |
| `requestApsPrivateQuery` | `(aps: { readonly transport: ApsTransport }, ciphertext: Hex.Hex) => Promise<Hex.Hex>` | Sends `arc_privacySector_privateQuery` and returns sealed hex |
| `requestApsPermitQuery` | `(aps: { readonly transport: ApsTransport }, ciphertext: Hex.Hex) => Promise<Hex.Hex>` | Sends `arc_privacySector_permitQuery` and returns sealed hex |
| `requestApsCall` | `(aps: { readonly transport: ApsTransport }, request: ApsPublicCallRequest) => Promise<Hex.Hex>` | Sends `arc_privacySector_call` at finalized tip |
| `requestApsLogs` | `(aps: { readonly transport: ApsTransport }, filter: ApsPublicLogFilter) => Promise<ApsPublicLog[]>` | Sends `arc_privacySector_getLogs`; array elements are unchecked |
| `requestApsCode` | `(aps: { readonly transport: ApsTransport }, address: Address.Address) => Promise<Hex.Hex>` | Sends `arc_privacySector_getCode` at finalized tip |
| `requestApsTransactionReceipt` | `(aps: { readonly transport: ApsTransport }, commitment: Hex.Hex) => Promise<ApsPublicTransactionReceipt \| null>` | Sends `arc_privacySector_getTransactionReceipt`; fields are unchecked |

### RPC error inspection helpers

| Function | Signature | Behavior |
| --- | --- | --- |
| `apsRpcErrorCode` | `(error: unknown) => number \| undefined` | Walks raw EIP-1193 errors, viem `cause` chains, and ethers `error` / `info.error` chains, returning the first JSON-RPC code in `-32768..-32000` or `3` (`ExecutionReverted`). |
| `apsRpcRevertData` | `(error: unknown) => Hex.Hex \| undefined` | Walks the same error chain and returns lowercase hex `data` from an `ExecutionReverted` (`3`) error, or `undefined`. |

## Protocol constants

### Addresses

| Constant | Value |
| --- | --- |
| `PRIVACY_SECTOR_PRECOMPILE_ADDRESS` | `'0x18000000000000000000000000000000000000ff'` |
| `APS_MESSENGER_ADDRESS` | `'0x1800000000000000000000000000000000000005'` |
| `ARC_USDC_ADDRESS` | `'0x3600000000000000000000000000000000000000'` |
| `APS_USDC_ADDRESS_LOCALDEV` | `'0x3600000000000000000000000000000000000000'` |
| `MESSAGE_BRIDGE_CONTRACT_ADDRESS` | `'0x3600000000000000000000000000000000000005'` |
| `APS_PROTOCOL_CALLER` | `'0x3600000000000000000000000000000000000006'` |
| `ACCESS_POLICY_ADDRESS` | `'0x3600000000000000000000000000000000000007'` |
| `GRANT_REGISTRY_ADDRESS` | `'0x3600000000000000000000000000000000000008'` |
| `APS_DENYLIST_ADDRESS` | `'0x3600000000000000000000000000000000000009'` |
| `CONTRACT_FACTORY_ADDRESS` | `'0x360000000000000000000000000000000000000a'` |
| `GAS_TIERS_ADDRESS` | `'0x360000000000000000000000000000000000000b'` |

### Sector IDs, selectors, and EIP-712 domain

| Constant | Value |
| --- | --- |
| `ARC_SECTOR_ID` | `1` |
| `APS_SECTOR_ID` | `2` |
| `RECEIPT_RANGE_SELECTOR` | `'0x45da98ee0ebfef2e6eed98dbb12759ab7753ae571579bc56affe4421f6edce4f'` |
| `APS_EIP712_DOMAIN_NAME` | `'Arc Privacy Sector'` |
| `APS_EIP712_DOMAIN_VERSION` | `'1'` |
| `ARC_NATIVE_CURRENCY` | `{ name: 'USDC', symbol: 'USDC', decimals: 18 }` (frozen; for EIP-3085 `wallet_addEthereumChain` and viem `defineChain`) |

### Limits and timing

| Constant | Value | Meaning |
| --- | --- | --- |
| `QUERY_FRESHNESS_PAST_SECS` | `90` | Maximum seconds a signed query `signedAt` may trail the enclave clock |
| `QUERY_FRESHNESS_FUTURE_SECS` | `30` | Maximum seconds a signed query or permit `signedAt` may lead the enclave clock |
| `PERMIT_LIFETIME_SECS` | `1800` | Permit lifetime in seconds (30 minutes) |
| `MAX_LOG_RANGE_BLOCKS` | `1024` | Maximum inclusive block span of a log query |
| `MAX_LOGS_ANSWER_BYTES` | `16777216` | Maximum serialized byte size of a `Logs` answer (16 MiB) |
| `MAX_BLOCK_RECEIPTS_ANSWER_BYTES` | `16777216` | Maximum serialized byte size of a `BlockReceipts` answer (16 MiB) |
| `MAX_ENCRYPTED_QUERY_LEN` | `1048576` | Maximum encrypted query ciphertext length in bytes (1 MiB) |
| `MAX_COMMITMENT_PAGE_ENTRIES` | `1024` | Maximum entries returned per `Commitments` page |

### HPKE sizes, padding, and labels

| Constant | Value |
| --- | --- |
| `XWING_PUBLIC_KEY_SIZE` | `1216` |
| `XWING_ENCAPSULATED_KEY_SIZE` | `1120` |
| `TRANSACTION_HPKE_OVERHEAD_SIZE` | `1136` (1,120-byte encapsulated key + 16-byte AES-256-GCM tag) |
| `TRANSACTION_PADDING_MARKER` | `128` (`0x80`) |
| `TRANSACTION_HPKE_GLOBAL_KEY_INFO` | `'arc-aps-transaction-hpke-global-key-info-v1'` |
| `TRANSACTION_HPKE_GLOBAL_KEY_AAD` | `'arc-aps-transaction-hpke-global-key-aad-v1'` |
| `QUERY_HPKE_GLOBAL_KEY_INFO` | `'arc-aps-query-hpke-global-key-info-v1'` |
| `QUERY_HPKE_GLOBAL_KEY_AAD` | `'arc-aps-query-hpke-global-key-aad-v1'` |
| `PERMIT_QUERY_HPKE_GLOBAL_KEY_INFO` | `'arc-aps-permit-query-hpke-global-key-info-v1'` |
| `PERMIT_QUERY_HPKE_GLOBAL_KEY_AAD` | `'arc-aps-permit-query-hpke-global-key-aad-v1'` |
| `QUERY_HPKE_USER_RESPONSE_INFO` | `'arc-aps-query-hpke-user-response-info-v1'` |
| `QUERY_HPKE_USER_RESPONSE_AAD` | `'arc-aps-query-hpke-user-response-aad-v1'` |

### EIP-712 type tables

All 11 schema objects are exported as readonly typed-data field tables:

| Export | Struct key and fields |
| --- | --- |
| `APS_EIP712_TYPES` | `ApsTransaction`: `nonce: uint64`, `to: address`, `data: bytes`, `expiry: uint64`, `gasTier: uint8` |
| `APS_QUERY_REQUEST_EIP712_TYPES` | `ApsQueryRequest`: `kind: uint8`, `query: bytes`, `resultKeyHash: bytes32`, `signedAt: uint64` |
| `APS_PERMIT_EIP712_TYPES` | `ApsPermit`: `resources: string[]`, `resultKeyHash: bytes32`, `signedAt: uint64` |
| `APS_NONCE_QUERY_TYPES` | `ApsNonceQuery`: `account: address` |
| `APS_RECEIPT_QUERY_TYPES` | `ApsReceiptQuery`: `commitment: bytes32` |
| `APS_BLOCK_RECEIPTS_QUERY_TYPES` | `ApsBlockReceiptsQuery`: `byBlock: bool`, `blockNumber: uint64` |
| `APS_CALL_QUERY_TYPES` | `ApsCallQuery`: `to: address`, `data: bytes`, `grantor: address` |
| `APS_LOGS_QUERY_TYPES` | `ApsLogsQuery`: `fromBlock: uint64`, `toBlock: uint64`, `emitter: address`, `topics: bytes32[]` |
| `APS_CODE_QUERY_TYPES` | `ApsCodeQuery`: `account: address` |
| `APS_COMMITMENTS_QUERY_TYPES` | `ApsCommitmentsQuery`: `account: address`, `fromBlock: uint64`, `toBlock: uint64` |
| `APS_TRANSACTION_QUERY_TYPES` | `ApsTransactionQuery`: `encryptedTx: bytes` |

## Error catalog

All 30 error subclasses extend `ArcPrivacyError` (31 exported error classes total). `ApsPermitErrorReason` is `'KindNotPermitted' | 'Expired' | 'Discarded'`.

| Class | Extra properties | When thrown |
| --- | --- | --- |
| `ArcPrivacyError` | none | Base class of every error thrown by this package |
| `InvalidResponseError` | none | A node, wallet, enclave, or contract returned malformed data or an unparseable response |
| `InvalidWalletError` | none | `createApsWallet`: EIP-1193 provider returned no valid account or does not list the requested `address` |
| `InvalidContractCallError` | none | Contract call `args` do not match the ABI function inputs |
| `InvalidApsPayloadError` | none | Out-of-range EIP-712 field, `to == address(0)`, `nonce == MAX_UINT64`, `expiry <= now`, zero tier size, bad padding, invalid log filter, or disallowed permit kind (`Code`) |
| `InvalidPayloadSizesError` | none | Payload sizes passed to a context or read from `GasTiers` are not an object of `uint32` numbers |
| `ApsDecryptionError` | none | HPKE ciphertext is shorter than 1,120 bytes or fails AEAD decryption with the key and labels |
| `SignerMismatchError` | `expected: Address.Address`, `recovered: Address.Address` | Signature recovers an address different from `aps.address`, a permit signer differs from `aps.address`, or `permit.refresh()` was signed by another account |
| `InvalidHexError` | none | Value is not `0x`-prefixed whole-byte hex, fails fixed-byte-size validation, or is an address with an invalid checksum |
| `InvalidChainError` | none | Invalid `defineApsChain` parameters, invalid `createApsWallet` `rpcUrls` entries (non-HTTP(S) or credential-bearing URLs), or `eth_chainId` on transport or wallet does not match `chain.id` |
| `InvalidEnclavePublicKeyError` | none | Enclave public key is not valid byte-aligned hex, is not 1,216 bytes, or fails X-Wing deserialization |
| `MissingEnclavePublicKeyError` | none | `resolveEnclavePublicKey` received neither a pinned key on `chain` nor a `transport` |
| `EnclavePublicKeyMismatchError` | `pinned: Hex.Hex`, `fetched: Hex.Hex` | Key returned by `arc_privacySector_getPublicKey` does not match `chain.enclavePublicKey` |
| `InvalidSignatureError` | none | Signer output is not a valid 65-byte secp256k1 `r \|\| s \|\| v` signature or recovers no public key |
| `ApsUnauthorizedError` | `query: 'Nonce' \| 'Call' \| 'Commitments'` | Enclave returned `'Unauthorized'` (missing grant, wrong signer/chain, or non-queryable/non-restricted delegated call) |
| `ApsLogsRejectedError` | `rejection: ApsLogsRejection` | Enclave rejected a private `Logs` query (`'RangeTooWide'` or `'AnswerTooLarge'`) |
| `ApsBlockReceiptsRejectedError` | `rejection: ApsBlockReceiptsRejection` | Enclave rejected a `BlockReceipts` query (`'AnswerTooLarge'`) |
| `ApsPermitError` | `reason: ApsPermitErrorReason`, `kind?: ApsQueryKind` | Permit session blocked a query, `createApsPermit`, or `refresh()` (`Discarded`, `KindNotPermitted`, or `Expired`). `kind` is `undefined` when thrown by `createApsPermit` or `refresh()` |
| `UnexpectedApsAnswerError` | `expected: string`, `actual: string` | Decrypted `ApsQueryResult` has a different variant, receipt commitment, block number, or output type than expected |
| `ApsCallError` | `address: Address.Address`, `selector: Hex.Hex`, `result: ApsCallResult` (all non-enumerable) | Private `Call` reverted, halted, or was refused, or `queryApsPublicCall` reverted. Message names only the variant so loggers skip private details |
| `ApsExecutionError` | `result: ApsReceiptExecutionResult`, `receipt?: ApsTransactionReceipt`, `submission?: SubmitApsTransactionResult` (all non-enumerable) | `apsReturnData`, `assertApsSuccess`, `tokenBridge.ensureApsAllowance`, or `submitApsTransaction` / `writeApsContract` with `{ throwOnRevert: true }` on a reverted or halted execution. Message names only the variant |
| `ApsReturnDataError` | none | `readApsContract` or `readApsContractPublic` succeeded on APS, but the returned bytes failed ABI decoding |
| `ArcTransactionRevertedError` | `transactionHash: Hex.Hex` | `waitForArcReceipt` received an Arc receipt with `status === '0x0'` |
| `ApsSubmissionError` | `commitment: Hex.Hex`, `arcTransactionHash: string \| undefined`, `cause: unknown` | `sendApsTransaction` or `submitApsTransaction` failed during or after `aps.send` (including receipt polling or post-`send` `signal` aborts). If `cause` is `ApsPermitError` or an abort, only receipt polling failed; do not resubmit, poll `commitment` with a valid context |
| `ApsDeploymentError` | `submission: SubmitApsTransactionResult` (non-enumerable) | `contractFactory.deploy` or `deployDeterministic` reverted, halted, or succeeded without returning an address |
| `InvalidTokenBridgeTransferError` | none | `tokenBridge` transfer has `amount <= 0n` or `recipient === address(0)`, or an allowance helper got a missing/mismatched `owner`, wrong `resolved.sector`, or zero `resolved` address |
| `InvalidWaitOptionsError` | none | `timeoutMs` is `NaN`, or `intervalMs` is not a finite number above `0` |
| `WaitTimeoutError` | none | `waitForArcReceipt`, `waitForApsTransactionReceipt`, `messageBridge.waitForArcDelivery`, or `messageBridge.waitForApsDelivery` reached `timeoutMs` |
| `ApsTransactionExpiredError` | `commitment: Hex.Hex`, `expiry: bigint`, `arcBlockNumber: bigint` | A finalized Arc block past `expiry` was finalized by the enclave with no receipt for `commitment` |
| `TransactNotSubmittedError` | `commitment: Hex.Hex`, `arcTransactionHash: Hex.Hex` | Arc receipt succeeded but contained no `TransactSubmitted` event for `commitment` |
| `MissingContractError` | `contract: string`, `chainName: string` | Helper requires `accessPolicy`, `grantRegistry`, or `tokenBridge`, which is not configured on `aps.chain` |

## Testing subpath

Import from `@circle-fin/arc-privacy/testing` to write unit tests that stand in for the enclave without running a node.

| Export | Signature | Purpose |
| --- | --- | --- |
| `generateEnclaveKeyPair` | `() => Promise<{ publicKey: EnclavePublicKey; privateKey: CryptoKey }>` | Generates a random X-Wing enclave key pair |
| `openTransaction` | `(enclavePrivateKey: CryptoKey, ciphertext: string) => Promise<Hex.Hex>` | HPKE-opens a sealed transaction and returns the padded wire hex |
| `unpadTransactionWire` | `(padded: string) => Hex.Hex` | Removes ISO/IEC 7816-4 trailing zeros and `0x80` marker (`InvalidApsPayloadError` if missing) |
| `openQuery` | `(enclavePrivateKey: CryptoKey, ciphertext: string) => Promise<Hex.Hex>` | HPKE-opens a sealed signed query and returns the `SignedApsQueryWire` hex |
| `openPermitQuery` | `(enclavePrivateKey: CryptoKey, ciphertext: string) => Promise<Hex.Hex>` | HPKE-opens a sealed permit query and returns the `PermitApsQueryWire` hex |
| `decodeSignedApsQuery` | `(wire: string) => { query: ApsQuery; signature: Hex.Hex }` | Inverse of `encodeSignedApsQuery`; decode `query.message.query` with `decodeApsQuery` |
| `decodeApsPermitQuery` | `(wire: string) => { kind: ApsQueryKind; query: Hex.Hex; permit: SignedApsPermit }` | Inverse of `encodeApsPermitQuery`; decode `query` with `decodeApsQuery` |
| `sealUserResponse` | `(resultPublicKey: string, plaintext: Uint8Array) => Promise<Hex.Hex>` | HPKE-seals a UTF-8 JSON answer to a query's `resultPublicKey` |

### Unit-test mock example

```ts
import {
  APS_RPC_METHODS,
  apsLocaldev,
  createPayloadSizesContext,
  decodeApsQuery,
  queryApsNonce,
  type ApsContext,
  type ApsTransport,
} from '@circle-fin/arc-privacy'
import {
  decodeSignedApsQuery,
  generateEnclaveKeyPair,
  openQuery,
  sealUserResponse,
} from '@circle-fin/arc-privacy/testing'

const enclave = await generateEnclaveKeyPair()
const transport: ApsTransport = {
  async request({ method, params }) {
    if (method === APS_RPC_METHODS.privateQuery) {
      const wire = await openQuery(enclave.privateKey, (params as [string])[0])
      const { query } = decodeSignedApsQuery(wire)
      const body = decodeApsQuery(query.message.kind, query.message.query)
      const json = new TextEncoder().encode(JSON.stringify({ Nonce: body.kind === 0 ? 7 : 0 }))
      return sealUserResponse(query.resultPublicKey, json)
    }
    throw new Error(`unexpected RPC method: ${method}`)
  },
}

const payloadSizes = await createPayloadSizesContext({ transport, chain: apsLocaldev }, { Low: 1024, Medium: 4096, High: 16384 })
const aps: ApsContext = { transport, chain: apsLocaldev, enclavePublicKey: enclave.publicKey, payloadSizes, sign }

const nonce = await queryApsNonce(aps) // 7n
```
