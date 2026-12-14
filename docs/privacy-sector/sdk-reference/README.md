# SDK Overview

`@circle-fin/arc-privacy` is the TypeScript client for the Arc Privacy Sector (APS). It covers chain definitions, enclave key resolution, EIP-712 typed data, ABI wire encoding, X-Wing HPKE encryption, JSON-RPC wrappers, query permits, and typed contract helpers.

## Entrypoints

The package exposes two entrypoints:

- `@circle-fin/arc-privacy`: the runtime SDK for browsers, Node.js backends, and scripts.
- `@circle-fin/arc-privacy/testing`: test helpers that simulate the enclave side (key generation, decryption, unpadding, wire decoding, and response sealing). See [Crypto, RPC, and Errors](crypto-rpc-and-errors.md#testing-subpath).

## Design principles

- Stateless by default: every function takes a plain context object as its first argument. The only mutable state inside a context is the cached tier sizes in `payloadSizes` and an optional `permit` session. High-level submission (`submitApsTransaction` and `writeApsContract`) auto-fetches the finalized nonce via `queryApsNonce` when `nonce` is omitted; for pipelined sends, callers own and increment nonces explicitly.
- Library agnostic: the SDK does not depend on viem or ethers at runtime. It accepts any EIP-1193 `request` transport, any typed-data signer callback, and any transaction sender callback. Viem clients fit directly, and ethers providers or wallets need one-line wrappers.
- Strict local validation: addresses (including EIP-55 checksums), whole-byte hex values, `uint64` bounds, zero targets, expired deadlines, and wait options are validated before any wallet prompt opens or any RPC request leaves the client.
- Private data hygiene: error messages avoid quoting private calldata, return data, or revert bytes. Structured errors that carry private execution data store those fields as non-enumerable properties so loggers skip them.

## Context shape hierarchy

Every function types its first parameter (`aps`) with only the fields it actually reads. That lets you pass a full context everywhere, or construct minimal objects for narrower flows like public reads or offline signing.

```text
ApsPublicQueryContext
  └─ transport

ApsConnection
  ├─ transport
  ├─ chain
  ├─ enclavePublicKey
  └─ payloadSizes

ApsQueryContext
  ├─ transport
  ├─ chain
  ├─ enclavePublicKey
  ├─ sign
  ├─ address?
  └─ permit?

ApsContext (returned by createApsContext without send)
  ├─ ApsConnection fields
  ├─ sign
  ├─ address?
  ├─ send?
  └─ permit?

ApsSendContext (required by write helpers)
  ├─ ApsQueryContext fields
  ├─ payloadSizes
  └─ send (required)
```

### Compile-time safety for `send`

`createApsContext` has two TypeScript overloads:

- When you pass `send`, the return type narrows to `ApsContext & { readonly send: ApsSendTransaction }`, which satisfies `ApsSendContext`.
- When you omit `send`, the return type is `ApsContext` (where `send` is optional). Passing that context to `submitApsTransaction`, `sendApsTransaction`, `writeApsContract`, or any contract write helper fails at compile time.

You can also create one shared `ApsConnection` per network and spread per-user signer or wallet fields onto it:

```ts
import { apsLocaldev, createApsConnection, submitApsTransaction } from '@circle-fin/arc-privacy'

const connection = await createApsConnection({ transport, chain: apsLocaldev })
const userContext = { ...connection, address, sign, send }

await submitApsTransaction(userContext, tx)
```

## Error model

Every error thrown by `@circle-fin/arc-privacy` extends `ArcPrivacyError`.

- Errors from your own `transport`, `sign`, or `send` functions pass through unchanged, except inside `sendApsTransaction` and `submitApsTransaction`. From the `send` call onward, those two functions wrap every failure (including receipt polling timeouts or permit errors) in `ApsSubmissionError`, which preserves the `commitment`, the `arcTransactionHash` (if `send` returned one), and the original `cause`.
- Three execution-related errors attach sensitive properties with `Object.defineProperty(..., { enumerable: false })`:
  - `ApsCallError`: `address`, `selector`, `result`
  - `ApsExecutionError`: `result`, optional `receipt`, optional `submission`
  - `ApsDeploymentError`: `submission`

Because those properties are non-enumerable, `console.error`, `util.inspect`, and `JSON.stringify` omit them, while your application code can still read them directly by property name (for example, `err.result.Revert`).

See the full 31-class catalog in [Crypto, RPC, and Errors](crypto-rpc-and-errors.md#error-catalog).

## Reference directory

Expand any page to jump directly to a section.

<details>
<summary><strong>Setup and Wallets</strong></summary>

- [Chains](setup-and-wallets.md#chains) (`apsLocaldev`, `apsPrivacynet`, `defineApsChain`, `getApsChain`)
- [EIP-712 domain](setup-and-wallets.md#eip-712-domain) (`apsDomain`)
- [Enclave public keys](setup-and-wallets.md#enclave-public-keys) (`getEnclavePublicKey`, `parseEnclavePublicKey`, `resolveEnclavePublicKey`)
- [Connections and contexts](setup-and-wallets.md#connections-and-contexts) (`createApsConnection`, `createApsContext`)
- [Browser wallets (EIP-1193)](setup-and-wallets.md#browser-wallets-eip-1193) (`createApsWallet`)
- [Shared utilities](setup-and-wallets.md#shared-utilities) (`MAX_UINT64`, `WaitOptions`)

</details>

<details>
<summary><strong>Transactions</strong></summary>

- [High-level submission](transactions.md#high-level-submission) (`submitApsTransaction`, `sendApsTransaction`, `waitForArcReceipt`, `apsExpiry`)
- [Signing and wire encoding](transactions.md#signing-and-wire-encoding) (`apsTransactionTypedData`, `signApsTransaction`, `encodeSignedApsTransaction`, `decodeSignedApsTransaction`)
- [Padding, sealing, and decoding](transactions.md#padding-sealing-and-decoding) (`padTransactionWire`, `apsCommitment`, `sealApsTransaction`, `decodeApsTransactionAnswer`)

</details>

<details>
<summary><strong>Queries and Results</strong></summary>

- [High-level private queries](queries-and-results.md#high-level-private-queries) (`queryAps*`, `listApsCommitments`, `waitForApsTransactionReceipt`)
- [Public queries](queries-and-results.md#public-queries) (`queryApsPublicCall`, `queryApsPublicLogs`, `queryApsPublicCode`, `queryApsPublicReceipt`)
- [Low-level query builders and sealing](queries-and-results.md#low-level-query-builders-and-sealing) (`apsQueryBody`, `buildApsQuery`, `sealApsQuery`, `openApsQueryResult`)
- [Result accessors](queries-and-results.md#result-accessors) (`apsTransactionReceipt`, `apsCallResult`, `apsLogs`, `apsExecuted`, `isSuccess`, `apsReturnData`)
- [Query, filter, and result types](queries-and-results.md#query-filter-and-result-types) (filter options and generated DTOs)

</details>

<details>
<summary><strong>Permits</strong></summary>

- [High-level permit sessions](permits.md#high-level-permit-sessions) (`withApsPermit`, `createApsPermit`, `ApsPermitSession`)
- [Resource mapping and low-level helpers](permits.md#resource-mapping-and-low-level-helpers) (`APS_PERMIT_RESOURCES`, `buildApsPermit`, `signApsPermit`, `sealApsPermitQuery`)
- [Permit types](permits.md#permit-types) (`ApsPermit`, `UnsignedApsPermit`, `SignedApsPermit`)

</details>

<details>
<summary><strong>Contracts and ABIs</strong></summary>

- [Protocol enums](contracts-and-abis.md#protocol-enums) (`ApsGasTier`, `ApsQueryKind`, visibility and grant enums)
- [Contract ABIs](contracts-and-abis.md#contract-abis) (`privacySectorAbi`, `gasTiersAbi`, `messageBridgeAbi`, `accessPolicyAbi`, `grantRegistryAbi`, `tokenBridgeAbi`)
- [Generic contract helpers](contracts-and-abis.md#generic-contract-helpers) (`readArcContract`, `writeArcContract`, `readApsContract`, `readApsContractPublic`, `writeApsContract`)
- [`privacySector` namespace](contracts-and-abis.md#privacysector-namespace) (`transactRequest`, `parseTransactSubmitted`)
- [`messageBridge` namespace](contracts-and-abis.md#messagebridge-namespace) (`parseMessageSent`, `arcStatus`, `apsStatus`, `waitForArcDelivery`, `waitForApsDelivery`)
- [`gasTiers` namespace and payload sizes](contracts-and-abis.md#gastiers-namespace-and-payload-sizes) (`gasTiers`, `createPayloadSizesContext`)
- [`contractFactory` namespace](contracts-and-abis.md#contractfactory-namespace) (`deploy`, `deployDeterministic`, `predictAddress`)
- [`accessPolicy` namespace](contracts-and-abis.md#accesspolicy-namespace) (enrollment, visibility, and policy manager methods)
- [`grantRegistry` namespace](contracts-and-abis.md#grantregistry-namespace) (register, update, deactivate, and read grants)
- [`tokenBridge` namespace and `zeroFeeQuote`](contracts-and-abis.md#tokenbridge-namespace-and-zerofeequote) (`resolveArc`, `resolveAps`, `ensureArcAllowance`, `ensureApsAllowance`, `shield`, `unshield`, `zeroFeeQuote`)

</details>

<details>
<summary><strong>Crypto, RPC, and Errors</strong></summary>

- [HPKE, signatures, and typed data](crypto-rpc-and-errors.md#hpke-signatures-and-typed-data) (`generateResultKeyPair`, `seal*Wire`, `normalizeApsSignature`)
- [RPC wrappers and helpers](crypto-rpc-and-errors.md#rpc-wrappers-and-helpers) (`ApsTransport`, `APS_RPC_METHODS`, `APS_RPC_ERROR_CODES`, `requestAps*`)
- [Protocol constants](crypto-rpc-and-errors.md#protocol-constants) (addresses, limits, HPKE labels, EIP-712 type tables)
- [Error catalog](crypto-rpc-and-errors.md#error-catalog) (31 error classes: `ArcPrivacyError` and 30 subclasses)
- [Testing subpath](crypto-rpc-and-errors.md#testing-subpath) (`@circle-fin/arc-privacy/testing` enclave mocks)

</details>

## Related guides

- For step-by-step usage walkthroughs, start with [Setup and Context](../getting-started/setup-and-context.md).
- For conceptual rules behind AccessPolicy, GrantRegistry, and GasTiers, see [Primitives Overview](../primitives/README.md).
- For wire schemas and cryptographic details, see [Protocol Reference](../architecture/protocol-reference.md).
