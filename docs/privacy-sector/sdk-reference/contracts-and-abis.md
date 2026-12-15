# Contracts and ABIs

This page documents every protocol enum, contract ABI, generic Arc and APS contract helper, and built-in contract namespace (`privacySector`, `messageBridge`, `gasTiers`, `contractFactory`, `accessPolicy`, `grantRegistry`, and `tokenBridge`).

<details>
<summary>Quick index</summary>

- Enums: [`ApsGasTier`](#apsgastier), [`ApsQueryKind`](#apsquerykind), [`ContractVisibility`](#contractvisibility), [`FunctionVisibility`](#functionvisibility), [`EventVisibility`](#eventvisibility), [`GrantResourceKind`](#grantresourcekind), [`GrantStatus`](#grantstatus)
- ABIs: [Contract ABIs](#contract-abis)
- Generic helpers: [`readArcContract`](#readarccontract), [`arcContractRequest`](#arccontractrequest), [`writeArcContract`](#writearccontract), [`apsContractData`](#apscontractdata), [`readApsContract`](#readapscontract), [`readApsContractPublic`](#readapscontractpublic), [`writeApsContract`](#writeapscontract), [Generic helper types](#generic-helper-types)
- Namespaces: [`privacySector`](#privacysector-namespace), [`messageBridge`](#messagebridge-namespace), [`gasTiers`](#gastiers-methods) and [`createPayloadSizesContext`](#createpayloadsizescontext), [`contractFactory`](#contractfactory-namespace), [`accessPolicy`](#accesspolicy-namespace) ([reads](#read-methods), [writes](#write-methods)), [`grantRegistry`](#grantregistry-namespace) ([writes](#write-methods-1), [reads](#read-methods-1)), [`tokenBridge`](#tokenbridge-methods) and [`zeroFeeQuote`](#zerofeequote)

</details>

## Protocol enums

### `ApsGasTier`

Gas tier selected on an `ApsTransaction` and `PrivacySector.transact`.

| Member | Value |
| --- | --- |
| `ApsGasTier.Low` | `0` |
| `ApsGasTier.Medium` | `1` |
| `ApsGasTier.High` | `2` |

### `ApsQueryKind`

Query kind byte included in `ApsQueryRequest.kind` and `PermitApsQueryWire.kind`.

| Member | Value |
| --- | --- |
| `ApsQueryKind.Nonce` | `0` |
| `ApsQueryKind.Receipt` | `1` |
| `ApsQueryKind.Call` | `2` |
| `ApsQueryKind.Logs` | `3` |
| `ApsQueryKind.Code` | `4` |
| `ApsQueryKind.Commitments` | `5` |
| `ApsQueryKind.Transaction` | `6` |

### `ContractVisibility`

Contract-level visibility in `AccessPolicy`. See [AccessPolicy](../primitives/access-policy.md).

| Member | Value | Meaning |
| --- | --- | --- |
| `ContractVisibility.PerEntry` | `0` | Each function and event uses its own policy |
| `ContractVisibility.AllPublic` | `1` | Every function and event is `Public` (queries still require `queryable`) |
| `ContractVisibility.AllPrivate` | `2` | Every function and event is `Private` |

### `FunctionVisibility`

Function-level visibility in `AccessPolicy`.

| Member | Value | Meaning |
| --- | --- | --- |
| `FunctionVisibility.Private` | `0` | Only internal or owner-level rules permit access |
| `FunctionVisibility.Public` | `1` | Any caller may invoke the function |
| `FunctionVisibility.Restricted` | `2` | Only a subject of the function (or an authorized grantee) may call |

### `EventVisibility`

Event-level visibility in `AccessPolicy`.

| Member | Value | Meaning |
| --- | --- | --- |
| `EventVisibility.Private` | `0` | Hidden from external disclosure |
| `EventVisibility.Public` | `1` | Visible to anyone, including public RPC queries |
| `EventVisibility.Restricted` | `2` | Visible only to subjects in the event's subject topics or grantees |

### `GrantResourceKind`

Built-in resource kind ordinals for `GrantRegistry`. See [GrantRegistry](../primitives/grant-registry.md).

| Member | Value |
| --- | --- |
| `GrantResourceKind.AccountNonce` | `0` |
| `GrantResourceKind.ContractCallResult` | `1` |
| `GrantResourceKind.TransactionReceipt` | `2` |
| `GrantResourceKind.EventLog` | `3` |
| `GrantResourceKind.Global` | `4` (registered only via `registerGlobalGrant`) |
| `GrantResourceKind.CommitmentHistory` | `5` |
| `GrantResourceKind.SignedTransaction` | `6` |
| `GrantResourceKind.AccountTransactions` | `7` |

### `GrantStatus`

Grant lifecycle status returned in `Grant.status`. An `Active` grant past `constraints.expiresAt` authorizes nothing.

| Member | Value |
| --- | --- |
| `GrantStatus.Active` | `0` |
| `GrantStatus.Deactivated` | `1` |

## Contract ABIs

All ABIs are exported as `const` arrays typed for ABI inference in generic contract helpers, viem, and ox:

| Export | Contract | Sector |
| --- | --- | --- |
| `privacySectorAbi` | `IPrivacySector` (`transact`, `TransactSubmitted`) | Arc |
| `gasTiersAbi` | `GasTiers` (`gasTierLimit`, `gasTierPayloadSize`, setters, events, errors) | Arc |
| `messageBridgeAbi` | `IMessageBridge` (`sendMessage`, `receiveMessage`, `messageStatus`, `MessageSent`, `MessageReceived`, etc.) | Arc and APS |
| `contractFactoryAbi` | `IContractFactory` (`deploy`, `deployDeterministic`, `isDeployer`, `deploymentNonce`, etc.) | APS |
| `accessPolicyAbi` | `IAccessPolicy` (enrollment, visibilities, queryable flags, policy managers) | APS |
| `grantRegistryAbi` | `IGrantRegistry` (register, update, deactivate, read, list grants, key helpers) | APS |
| `tokenBridgeAbi` | `ICrossChainTokenService` subset (`crossChainTransfer`, `resolveTokenManager`, `resolveTokenAddress`, `TransferDelivered`) | Arc and APS |
| `bridgedTokenAbi` | ERC-20 subset (`allowance`, `approve`, `balanceOf`) | Arc and APS |

## Generic contract helpers

Use these functions to read or write any custom contract on Arc or APS with full ABI type inference. Argument encoding validates address checksums and whole-byte hex (`InvalidHexError`), and wraps other mismatches in `InvalidContractCallError` without quoting private arguments.

### `readArcContract`

```ts
function readArcContract<const abi extends Abi.Abi, name extends ReadFunctionName<abi>>(
  aps: Pick<ApsContext, 'transport'>,
  call: ContractCall<abi, name>,
): Promise<FunctionResult<abi, name>>
```

Calls a `view` or `pure` function on Arc via `eth_call` at `'latest'` and decodes the output. Throws `InvalidHexError` if `eth_call` returns non-hex data, and `InvalidResponseError` if the returned bytes fail to decode.

### `arcContractRequest`

```ts
function arcContractRequest<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  call: ContractCall<abi, name>,
): ArcTransactionRequest
```

Encodes a state-changing Arc contract call into `{ to, data }`.

### `writeArcContract`

```ts
function writeArcContract<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  aps: Pick<ApsContext, 'transport'> & { readonly send: ApsSendTransaction },
  call: ContractCall<abi, name>,
  options?: WaitOptions,
): Promise<ArcReceipt>
```

Sends `arcContractRequest(call)` through `aps.send` and waits for a successful `ArcReceipt` via `waitForArcReceipt`.

### `apsContractData`

```ts
function apsContractData<const abi extends Abi.Abi, name extends AbiFunction.ExtractNames<abi>>(
  call: ContractFunction<abi, name>,
): Hex.Hex
```

ABI-encodes calldata for any function in `abi`, ready for `ApsTransaction.data` or `queryApsCall`.

### `readApsContract`

```ts
function readApsContract<const abi extends Abi.Abi, name extends ReadFunctionName<abi>>(
  aps: ApsQueryContext,
  call: ContractCall<abi, name>,
  options?: ApsReadOptions,
): Promise<FunctionResult<abi, name>>
```

Runs a private `Call` query against finalized APS state (as the query signer, or as `options.runAs` through a grant) and decodes the return value.

- Throws `ApsCallError` if the call reverts, halts, or is refused.
- Throws `ApsUnauthorizedError` if a delegated `runAs` call is unauthorized.
- Throws `ApsReturnDataError` if the return bytes do not match the ABI output types (without leaking raw return data in the message).

### `readApsContractPublic`

```ts
function readApsContractPublic<const abi extends Abi.Abi, name extends ReadFunctionName<abi>>(
  aps: ApsPublicQueryContext,
  call: ContractCall<abi, name>,
): Promise<FunctionResult<abi, name>>
```

Runs a public `arc_privacySector_call` against finalized APS state with no signer or encryption and decodes the output. The RPC node sees `call.address` and all encoded arguments in plaintext and returns an unsigned answer.

- Throws `ApsCallError` with `{ Revert }` if the call reverts (for example when AccessPolicy denies a `Restricted` function).
- Throws `ApsReturnDataError` if the return bytes do not match the ABI output types.

### `writeApsContract`

```ts
function writeApsContract<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  aps: ApsSendContext,
  call: ContractCall<abi, name> & ApsWriteOptions,
  options: SubmitApsTransactionOptions & { readonly throwOnRevert: true },
): Promise<SuccessfulSubmitApsTransactionResult>
function writeApsContract<const abi extends Abi.Abi, name extends WriteFunctionName<abi>>(
  aps: ApsSendContext,
  call: ContractCall<abi, name> & ApsWriteOptions,
  options?: SubmitApsTransactionOptions,
): Promise<SubmitApsTransactionResult>
```

Encodes `call` and calls `submitApsTransaction` (auto-fetching `nonce` and defaulting `expiry` to `apsExpiry()` after the nonce read when omitted). Resolves for every executed outcome (including `Revert` or `Halt`) unless `options.throwOnRevert` is `true`, in which case it throws `ApsExecutionError` and narrows the return type to `SuccessfulSubmitApsTransactionResult`.

```ts
import { ApsGasTier, bridgedTokenAbi, readApsContract, writeApsContract } from '@circle-fin/arc-privacy'

const balance = await readApsContract(aps, {
  address: apsUsdcAddress,
  abi: bridgedTokenAbi,
  functionName: 'balanceOf',
  args: [aps.address!],
})

const res = await writeApsContract(aps, {
  address: apsUsdcAddress,
  abi: bridgedTokenAbi,
  functionName: 'approve',
  args: [spender, 1_000_000n],
  nonce,
  gasTier: ApsGasTier.Low,
})
```

### Generic helper types

```ts
type ReadFunctionName<abi extends Abi.Abi> = AbiFunction.ExtractNames<abi, 'pure' | 'view'>
type WriteFunctionName<abi extends Abi.Abi> = AbiFunction.ExtractNames<abi, 'nonpayable' | 'payable'>
type FunctionResult<abi extends Abi.Abi, name extends AbiFunction.ExtractNames<abi>> =
  AbiFunction.decodeResult.ReturnType<AbiFunction.FromAbi<abi, name>>

type ContractFunction<abi extends Abi.Abi, name extends AbiFunction.ExtractNames<abi>> = {
  readonly abi: abi
  readonly functionName: name
} & (AbiFunction.encodeData.Args<AbiFunction.FromAbi<abi, name>> extends readonly []
  ? { readonly args?: readonly [] | undefined }
  : { readonly args: Exclude<AbiFunction.encodeData.Args<AbiFunction.FromAbi<abi, name>>, readonly []>[0] })

type ContractCall<abi extends Abi.Abi, name extends AbiFunction.ExtractNames<abi>> = {
  readonly address: Address.Address
} & ContractFunction<abi, name>

type ApsReadOptions = {
  readonly runAs?: Address.Address | undefined
}

type ApsWriteOptions = {
  readonly nonce?: bigint | undefined
  readonly gasTier: ApsGasTier
  readonly expiry?: bigint | undefined
}
```

In `ContractFunction` (and `ContractCall`), `args` is required whenever the ABI function has inputs and optional only for zero-argument functions.

## `privacySector` namespace

Helpers for the `PrivacySector` precompile on Arc (`0x1800...00ff`).

| Method | Signature | Behavior |
| --- | --- | --- |
| `privacySector.transactRequest` | `(aps: { readonly chain: ApsChain }, ciphertext: Hex.Hex, gasTier: ApsGasTier) => ArcTransactionRequest` | Encodes `transact({ ciphertext }, gasTier)`. Must be sent from a plain EOA (calls from contracts, delegated EOAs, `STATICCALL`, or `DELEGATECALL` revert). |
| `privacySector.parseTransactSubmitted` | `(aps: { readonly chain: ApsChain }, logs: readonly { readonly address: string; readonly topics: readonly string[]; readonly data: string }[]) => TransactSubmitted[]` | Decodes every `TransactSubmitted` log emitted by the precompile and verifies `keccak256(event.ciphertext) === event.commitment` (throws `InvalidResponseError` on mismatch or decode failure). |

```ts
type TransactSubmitted = {
  readonly commitment: Hex.Hex
  readonly ciphertext: Hex.Hex
  readonly gasTier: number
  readonly gasLimit: bigint
}
```

## `messageBridge` namespace

Helpers for the cross-sector `MessageBridge` contract (`0x3600...0005`) on Arc and APS. `apsStatus` and `waitForApsDelivery` read `MessageBridge.messageStatus(bytes32)` through `readApsContractPublic` (no signer or permit needed).

| Method | Signature | Behavior |
| --- | --- | --- |
| `messageBridge.parseMessageSent` | `(aps: { readonly chain: ApsChain }, logs: readonly { readonly address: string; readonly topics: readonly string[]; readonly data: string }[]) => MessageSent[]` | Decodes `MessageSent` logs emitted by `MessageBridge`, verifying 4 topics, 32-byte topic lengths, indexed `sender`/`target`, and `messageId === keccak256(sectorId, index)` (`InvalidResponseError` on mismatch or decode failure). |
| `messageBridge.arcStatus` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>, messageId: Hex.Hex) => Promise<MessageBridgeStatus>` | Reads `messageStatus(messageId)` on Arc via `eth_call`, returning `'unknown'`, `'approved'`, or `'received'`. |
| `messageBridge.apsStatus` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>, messageId: Hex.Hex) => Promise<MessageBridgeStatus>` | Reads `messageStatus(messageId)` on APS via `readApsContractPublic` (no signer or permit needed). |
| `messageBridge.waitForArcDelivery` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>, messageId: Hex.Hex, options?: WaitOptions) => Promise<void>` | Polls `arcStatus` until `'received'`, retrying transient RPC errors until `timeoutMs` (`WaitTimeoutError`) or `signal` abort. |
| `messageBridge.waitForApsDelivery` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>, messageId: Hex.Hex, options?: WaitOptions) => Promise<void>` | Polls `apsStatus` until `'received'` without a permit, retrying transient RPC errors until `timeoutMs` (`WaitTimeoutError`) or `signal` abort. |

```ts
type CrossSectorMessage = {
  readonly index: bigint
  readonly timestamp: bigint
  readonly sectorId: bigint
  readonly sender: Address.Address
  readonly target: Address.Address
  readonly payload: Hex.Hex
}

type MessageSent = {
  readonly sender: Address.Address
  readonly target: Address.Address
  readonly messageId: Hex.Hex
  readonly message: CrossSectorMessage
}

type MessageBridgeStatus = 'unknown' | 'approved' | 'received'
```

## `gasTiers` namespace and payload sizes

Helpers for `GasTiers` on Arc (`0x3600...000b`) and the per-context payload size cache. See [Gas Tiers and Padding](../primitives/gas-tiers-and-padding.md).

### `gasTiers` methods

| Method | Signature | Behavior |
| --- | --- | --- |
| `gasTiers.getLimit` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>, tier: ApsGasTier) => Promise<bigint>` | Reads `gasTierLimit(tier)`. `0n` means `transact` reverts for that tier. |
| `gasTiers.getLimits` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>) => Promise<GasTierLimits>` | Reads `Low`, `Medium`, and `High` gas limits in parallel. |
| `gasTiers.setLimitRequest` | `(aps: { readonly chain: ApsChain }, tier: ApsGasTier, limit: bigint) => ArcTransactionRequest` | Encodes `setGasTierLimit(tier, limit)`. Owner only; limits must stay strictly increasing (`Low > 0`). |
| `gasTiers.setLimit` | `(aps: Pick<ApsContext, 'transport' \| 'chain'> & { readonly send: ApsSendTransaction }, tier: ApsGasTier, limit: bigint, options?: WaitOptions) => Promise<ArcReceipt>` | Sends `setGasTierLimit` and waits for the Arc receipt. |
| `gasTiers.getPayloadSize` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>, tier: ApsGasTier) => Promise<number>` | Reads `gasTierPayloadSize(tier)` in bytes. |
| `gasTiers.getPayloadSizes` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>) => Promise<GasTierPayloadSizes>` | Reads all three payload sizes in parallel. |
| `gasTiers.setPayloadSizeRequest` | `(aps: { readonly chain: ApsChain }, tier: ApsGasTier, size: number) => ArcTransactionRequest` | Encodes `setGasTierPayloadSize(tier, size)`. Owner only; sizes must stay strictly increasing (`Low > 0`). |
| `gasTiers.setPayloadSize` | `(aps: Pick<ApsContext, 'transport' \| 'chain'> & { readonly send: ApsSendTransaction }, tier: ApsGasTier, size: number, options?: WaitOptions) => Promise<ArcReceipt>` | Sends `setGasTierPayloadSize` and waits for the Arc receipt. |

### `createPayloadSizesContext`

```ts
function createPayloadSizesContext(
  aps: Pick<ApsContext, 'transport' | 'chain'>,
  sizes?: GasTierPayloadSizes,
): Promise<PayloadSizesContext>
```

Creates the frozen `PayloadSizesContext` stored on `ApsConnection` and `ApsContext`. Uses `sizes` if given, otherwise fetches them from `GasTiers`. Validates every tier size as a `uint32` integer (`InvalidPayloadSizesError`). Concurrent `refresh()` calls coalesce into one RPC fetch, and a failed `refresh()` preserves the previously cached values.

### Gas tier types

```ts
type GasTierLimits = { readonly Low: bigint; readonly Medium: bigint; readonly High: bigint }
type GasTierPayloadSizes = { readonly Low: number; readonly Medium: number; readonly High: number }

type PayloadSizesContext = {
  readonly current: GasTierPayloadSizes
  of(tier: ApsGasTier): number
  refresh(): Promise<GasTierPayloadSizes>
}
```

## `contractFactory` namespace

Helpers for `ContractFactory` on APS (`0x3600...000a`). All APS deployments go through `ContractFactory` with CREATE2. During construction, `msg.sender` is the factory. See [Deploying Contracts](../getting-started/deploying-contracts.md) and [ContractFactory and APS EVM](../primitives/contract-factory-and-evm.md).

| Method | Signature | Behavior |
| --- | --- | --- |
| `contractFactory.deployRequest` | `(aps: { readonly chain: ApsChain }, initCode: Hex.Hex) => { to: Address.Address; data: Hex.Hex }` | Builds `{ to, data }` for `deploy(initCode)`. |
| `contractFactory.deployDeterministicRequest` | `(aps: { readonly chain: ApsChain }, salt: Hex.Hex, initCode: Hex.Hex) => { to: Address.Address; data: Hex.Hex }` | Builds `{ to, data }` for `deployDeterministic(salt, initCode)`. `salt` must be 32 bytes. |
| `contractFactory.deploy` | `(aps: ApsSendContext, parameters: { readonly initCode: Hex.Hex } & ApsWriteOptions, options?: Omit<SubmitApsTransactionOptions, 'throwOnRevert'>) => Promise<DeployResult>` | Deploys `initCode` and decodes the deployed `address`. Throws `ApsDeploymentError` on revert, halt, or missing return address. |
| `contractFactory.deployDeterministic` | `(aps: ApsSendContext, parameters: { readonly salt: Hex.Hex; readonly initCode: Hex.Hex } & ApsWriteOptions, options?: Omit<SubmitApsTransactionOptions, 'throwOnRevert'>) => Promise<DeployResult>` | Deterministic deployment under 32-byte `salt`. Throws `ApsDeploymentError` on failure. |
| `contractFactory.isDeployer` | `(aps: ApsQueryContext, account: Address.Address) => Promise<boolean>` | Checks whether `account` is approved to deploy. |
| `contractFactory.deploymentNonce` | `(aps: ApsQueryContext) => Promise<bigint>` | Reads the signer's factory deployment nonce (distinct from the private tx nonce). |
| `contractFactory.predictAddress` | `(aps: { readonly chain: ApsChain }, parameters: { readonly deployer: Address.Address; readonly deploymentNonce: bigint } & InitCodeOrHash) => Address.Address` | Computes the CREATE2 address of `deploy` locally. Throws `InvalidHexError` for malformed `deployer`/`initCode`/`initCodeHash` and `InvalidApsPayloadError` for `deploymentNonce` outside `uint64`. |
| `contractFactory.predictDeterministicAddress` | `(aps: { readonly chain: ApsChain }, parameters: { readonly deployer: Address.Address; readonly salt: Hex.Hex } & InitCodeOrHash) => Address.Address` | Computes the CREATE2 address of `deployDeterministic` locally. Throws `InvalidHexError` for malformed `deployer`, `salt`, `initCode`, or `initCodeHash`. |

```ts
type InitCodeOrHash = { readonly initCode: Hex.Hex } | { readonly initCodeHash: Hex.Hex }
type DeployResult = SuccessfulSubmitApsTransactionResult & { readonly address: Address.Address }
```

## `accessPolicy` namespace

Helpers for `AccessPolicy` on APS (`0x3600...0007`). Every method throws `MissingContractError` on a chain without `contracts.accessPolicy`. Write methods return `SubmitApsTransactionResult` for every executed outcome by default (check `isSuccess(res.receipt.result)`, or pass `{ throwOnRevert: true }`). See [AccessPolicy](../primitives/access-policy.md).

### Read methods

| Method | Signature | Returns |
| --- | --- | --- |
| `accessPolicy.enrolled` | `(aps: ApsQueryContext, target: Address.Address) => Promise<boolean>` | Whether `target` is enrolled |
| `accessPolicy.contractVisibility` | `(aps: ApsQueryContext, target: Address.Address) => Promise<ContractVisibility>` | Target's contract visibility (`InvalidResponseError` on unknown ordinal) |
| `accessPolicy.functionPolicy` | `(aps: ApsQueryContext, target: Address.Address, functionSelector: Hex.Hex) => Promise<FunctionVisibility>` | Visibility of 4-byte `functionSelector` on `target` |
| `accessPolicy.functionQueryable` | `(aps: ApsQueryContext, target: Address.Address, functionSelector: Hex.Hex) => Promise<boolean>` | Whether APS queries may run `functionSelector` on `target` |
| `accessPolicy.eventPolicy` | `(aps: ApsQueryContext, target: Address.Address, eventSignatureHash: Hex.Hex) => Promise<EventVisibility>` | Visibility of 32-byte `eventSignatureHash` (topic 0) on `target` |
| `accessPolicy.enrolledCount` | `(aps: ApsQueryContext) => Promise<bigint>` | Total number of currently enrolled targets |
| `accessPolicy.enrolledAt` | `(aps: ApsQueryContext, index: bigint) => Promise<Address.Address>` | Enrolled target address at `index` |
| `accessPolicy.enrollmentLimit` | `(aps: ApsQueryContext) => Promise<bigint>` | Maximum number of targets that can be enrolled at once |
| `accessPolicy.policyManagerOf` | `(aps: ApsQueryContext, target: Address.Address) => Promise<Address.Address>` | Policy manager address for `target` (zero address if none) |
| `accessPolicy.pendingPolicyManagerOf` | `(aps: ApsQueryContext, target: Address.Address) => Promise<Address.Address>` | Pending policy manager in a two-step handoff (zero address if none) |

### Write methods

All write methods take `(aps: ApsSendContext, call: <fields> & ApsWriteOptions, options?: SubmitApsTransactionOptions)` and return `Promise<SubmitApsTransactionResult>` (or `Promise<SuccessfulSubmitApsTransactionResult>` when `options.throwOnRevert` is `true`). Pass `{ throwOnRevert: true }` to throw `ApsExecutionError` on revert or halt.

| Method | Additional `call` fields | Authorized caller |
| --- | --- | --- |
| `accessPolicy.enroll` | `{ target: Address.Address }` | AccessPolicy owner |
| `accessPolicy.unenroll` | `{ target: Address.Address }` | AccessPolicy owner |
| `accessPolicy.setEnrollmentLimit` | `{ newLimit: bigint }` (`newLimit > 0` and `>= enrolledCount`) | AccessPolicy owner |
| `accessPolicy.setPolicyManager` | `{ target: Address.Address; policyManager: Address.Address }` | AccessPolicy owner |
| `accessPolicy.setContractVisibility` | `{ targets: readonly Address.Address[]; visibility: ContractVisibility }` | Policy manager of every target in `targets` |
| `accessPolicy.setFunctionPolicies` | `{ target: Address.Address; functionSelectors: readonly Hex.Hex[]; visibility: FunctionVisibility; queryable: boolean }` | Policy manager of `target` |
| `accessPolicy.setEventPolicies` | `{ target: Address.Address; eventSignatureHashes: readonly Hex.Hex[]; visibility: EventVisibility }` | Policy manager of `target` |
| `accessPolicy.transferPolicyManager` | `{ target: Address.Address; newPolicyManager: Address.Address }` | Policy manager of `target` (zero address cancels) |
| `accessPolicy.acceptPolicyManager` | `{ target: Address.Address }` | Pending policy manager of `target` |

## `grantRegistry` namespace

Helpers for `GrantRegistry` on APS (`0x3600...0008`). Every method throws `MissingContractError` on a chain without `contracts.grantRegistry`. See [GrantRegistry](../primitives/grant-registry.md).

### Write methods

All write methods take `(aps: ApsSendContext, call: <fields> & ApsWriteOptions, options?: SubmitApsTransactionOptions)`. Pass `{ throwOnRevert: true }` to throw `ApsExecutionError` on revert or halt and narrow the return type (`SuccessfulRegisterGrantResult` with non-optional `key` for register methods, `SuccessfulSubmitApsTransactionResult` for the rest).

| Method | Additional `call` fields | Return type and notes |
| --- | --- | --- |
| `grantRegistry.registerGrant` | `{ grantee: Address.Address; resource: GrantResource; constraints: GrantConstraints }` | `Promise<RegisterGrantResult>`: `key` is decoded when execution succeeds (`InvalidResponseError` if success lacks a key), or `undefined` on revert/halt. |
| `grantRegistry.registerGlobalGrant` | `{ grantee: Address.Address; constraints: GrantConstraints }` | `Promise<RegisterGrantResult>`: grants every resource the signer is a subject of. |
| `grantRegistry.updateGrant` | `{ key: Hex.Hex; constraints: GrantConstraints }` | `Promise<SubmitApsTransactionResult>`: replaces constraints and reactivates the grant under the same `key`. |
| `grantRegistry.registerResourceKind` | `{ kind: number }` | `Promise<SubmitApsTransactionResult>`: Registry owner only; allows `registerGrant` to accept a new resource kind ordinal. |
| `grantRegistry.deactivateGrant` | `{ key: Hex.Hex }` | `Promise<SubmitApsTransactionResult>`: callable by either the grantor or the grantee. |

### Read methods

| Method | Signature | Notes |
| --- | --- | --- |
| `grantRegistry.readGrant` | `(aps: ApsQueryContext, key: Hex.Hex, grantor: Address.Address, grantee: Address.Address, options?: ApsReadOptions) => Promise<Grant>` | Sign as `grantor` or `grantee`, or pass `options.runAs` with a covering grant |
| `grantRegistry.listIssuedGrantKeys` | `(aps: ApsQueryContext, grantor: Address.Address, offset: bigint, limit: bigint, options?: ApsReadOptions) => Promise<readonly [readonly Hex.Hex[], readonly Address.Address[]]>` | Returns `[grantKeys, grantees]` for `grantor` |
| `grantRegistry.listReceivedGrantKeys` | `(aps: ApsQueryContext, grantee: Address.Address, offset: bigint, limit: bigint, options?: ApsReadOptions) => Promise<readonly [readonly Hex.Hex[], readonly Address.Address[]]>` | Returns `[grantKeys, grantors]` for `grantee` |
| `grantRegistry.grantKey` | `(aps: ApsQueryContext, grantor: Address.Address, grantee: Address.Address, resource: GrantResource) => Promise<Hex.Hex>` | Derives the exact grant key on chain |
| `grantRegistry.isResourceKindRegistered` | `(aps: ApsQueryContext, kind: number) => Promise<boolean>` | Checks whether `registerGrant` accepts `kind` |
| `grantRegistry.globalGrantKey` | `(aps: ApsQueryContext, grantor: Address.Address, grantee: Address.Address) => Promise<Hex.Hex>` | Derives the global grant key on chain |

### Grant types

```ts
type GrantResource = {
  readonly kind: GrantResourceKind
  readonly target: Address.Address
  readonly selector: Hex.Hex
}

type GrantConstraints = {
  readonly dataFromBlock: bigint
  readonly dataToBlock: bigint
  readonly expiresAt: bigint
}

type Grant = FunctionResult<typeof grantRegistryAbi, 'readGrant'>
// Decodes to: { grantor, grantee, resource: { kind, target, selector }, constraints: { dataFromBlock, dataToBlock, expiresAt }, status }

type RegisterGrantResult = SubmitApsTransactionResult & {
  readonly key: Hex.Hex | undefined
}

type SuccessfulRegisterGrantResult = SuccessfulSubmitApsTransactionResult & {
  readonly key: Hex.Hex
}
```

## `tokenBridge` namespace and `zeroFeeQuote`

Helpers for shielding tokens from Arc to APS and unshielding from APS to Arc through Token Bridge. Every `tokenBridge` method throws `MissingContractError` if `aps.chain.contracts.tokenBridge` is not configured. See [Bridging USDC](../getting-started/bridging-usdc.md) and [Message and Token Bridge](../primitives/message-and-token-bridge.md).

Before calling `shield` or `unshield`, approve the corresponding TokenManager with `ensureArcAllowance` or `ensureApsAllowance`. Track cross-sector delivery afterward with `messageBridge.parseMessageSent` and `messageBridge.waitForApsDelivery` / `waitForArcDelivery`.

### `tokenBridge` methods

| Method | Signature | Behavior |
| --- | --- | --- |
| `tokenBridge.arcTokenManager` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>) => Promise<Address.Address>` | Resolves the Arc TokenManager spender for `shield` |
| `tokenBridge.apsTokenManager` | `(aps: ApsQueryContext) => Promise<Address.Address>` | Resolves the APS TokenManager spender for `unshield` |
| `tokenBridge.arcToken` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>) => Promise<Address.Address>` | Resolves the Arc ERC-20 token address (for example, USDC) |
| `tokenBridge.apsToken` | `(aps: ApsQueryContext) => Promise<Address.Address>` | Resolves the APS ERC-20 token address (for example, APS USDC) |
| `tokenBridge.resolveArc` | `(aps: Pick<ApsContext, 'transport' \| 'chain'>) => Promise<ArcTokenBridgeSide>` | Resolves `{ sector: 'arc', token, tokenManager }` on Arc in parallel |
| `tokenBridge.resolveAps` | `(aps: ApsQueryContext) => Promise<ApsTokenBridgeSide>` | Resolves `{ sector: 'aps', token, tokenManager }` on APS (in parallel with `aps.permit`, sequentially without) |
| `tokenBridge.ensureArcAllowance` | `(aps: Pick<ApsContext, 'transport' \| 'chain' \| 'address'> & { readonly send: ApsSendTransaction }, parameters: EnsureArcAllowanceParameters, options?: WaitOptions) => Promise<ArcReceipt \| undefined>` | Checks Arc allowance and approves `amount` if needed; returns `undefined` when already sufficient |
| `tokenBridge.ensureApsAllowance` | `(aps: ApsSendContext, parameters: EnsureApsAllowanceParameters, options?: Omit<SubmitApsTransactionOptions, 'throwOnRevert'>) => Promise<SuccessfulSubmitApsTransactionResult \| undefined>` | Checks APS allowance and sends a private `approve` (default `ApsGasTier.Medium`) if needed; throws `ApsExecutionError` on revert or halt; returns `undefined` when already sufficient |
| `tokenBridge.shieldRequest` | `(aps: { readonly chain: ApsChain }, transfer: TokenBridgeTransfer) => ArcTransactionRequest` | Builds the Arc `crossChainTransfer` request to `APS_SECTOR_ID` |
| `tokenBridge.unshieldRequest` | `(aps: { readonly chain: ApsChain }, transfer: TokenBridgeTransfer) => { to: Address.Address; data: Hex.Hex }` | Builds the APS `{ to, data }` for `crossChainTransfer` to `ARC_SECTOR_ID` |
| `tokenBridge.shield` | `(aps: Pick<ApsContext, 'transport' \| 'chain'> & { readonly send: ApsSendTransaction }, transfer: TokenBridgeTransfer, options?: WaitOptions) => Promise<ArcReceipt>` | Sends `shieldRequest` on Arc and waits for the Arc receipt |
| `tokenBridge.unshield` | `(aps: ApsSendContext, transfer: UnshieldTransfer, options?: SubmitApsTransactionOptions) => Promise<SubmitApsTransactionResult>` | Sends `unshieldRequest` as a private transaction (default `gasTier: ApsGasTier.High`; auto-fetches `nonce` when omitted; narrows to `SuccessfulSubmitApsTransactionResult` when `options.throwOnRevert` is `true`) |

Validation: `shieldRequest`, `unshieldRequest`, `shield`, and `unshield` throw `InvalidTokenBridgeTransferError` if `amount <= 0n` or `recipient` is `address(0)`, and `InvalidHexError` if an address or `signedQuote` is malformed. `ensureArcAllowance` and `ensureApsAllowance` reject wrong `resolved.sector`, zero `resolved` addresses, and missing `owner` (plus mismatched `owner` on APS).

### Token bridge types

```ts
type TokenBridgeSector = 'arc' | 'aps'

type TokenBridgeSide<Sector extends TokenBridgeSector = TokenBridgeSector> = {
  readonly sector: Sector
  readonly token: Address.Address
  readonly tokenManager: Address.Address
}

type ArcTokenBridgeSide = TokenBridgeSide<'arc'>
type ApsTokenBridgeSide = TokenBridgeSide<'aps'>

type EnsureArcAllowanceParameters = {
  readonly amount: bigint
  readonly owner?: Address.Address | undefined
  readonly resolved?: ArcTokenBridgeSide | undefined
}

type EnsureApsAllowanceParameters = {
  readonly amount: bigint
  readonly owner?: Address.Address | undefined
  readonly resolved?: ApsTokenBridgeSide | undefined
  readonly nonce?: bigint | undefined
  readonly gasTier?: ApsGasTier | undefined
  readonly expiry?: bigint | undefined
}

type UnshieldTransfer = TokenBridgeTransfer &
  Omit<ApsWriteOptions, 'gasTier'> & {
    readonly gasTier?: ApsGasTier | undefined
  }
```

### `zeroFeeQuote`

```ts
function zeroFeeQuote(): Hex.Hex
```

Builds the version-prefixed (`0x01`) empty signed quote accepted by the PrivacySector fee service (empty `items`, `0n` expiry and nonce, zero `feeToken`, 65 zero bytes signature). Used as the default `signedQuote` in `TokenBridgeTransfer`.

### `TokenBridgeTransfer`

```ts
type TokenBridgeTransfer = {
  readonly amount: bigint
  readonly recipient: Address.Address
  readonly signedQuote?: Hex.Hex | undefined
  readonly refundAddress?: Address.Address | undefined
}
```
