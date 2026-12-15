# Queries and Results

This page documents every private query helper, public query helper, low-level query builder and sealing function, result accessor, and query/result DTO type.

All APS queries read from finalized enclave state. Proposals and pending transactions are not visible. For usage examples, see [Reading State and Logs](../getting-started/reading-state-and-logs.md). For conceptual rules, see [Queries and History](../primitives/queries-and-history.md).

<details>
<summary>Quick index</summary>

- Private queries: [`queryAps`](#queryaps), [`queryApsNonce`](#queryapsnonce), [`queryApsReceipt`](#queryapsreceipt), [`queryApsBlockReceipts`](#queryapsblockreceipts), [`queryApsCall`](#queryapscall), [`queryApsLogs`](#queryapslogs), [`queryApsCode`](#queryapscode), [`queryApsCommitments`](#queryapscommitments), [`listApsCommitments`](#listapscommitments), [`queryApsTransaction`](#queryapstransaction), [`waitForApsTransactionReceipt`](#waitforapstransactionreceipt)
- Public queries: [`queryApsPublicCall`](#queryapspubliccall), [`queryApsPublicLogs`](#queryapspubliclogs), [`apsPublicLogsFilter`](#apspubliclogsfilter), [`queryApsPublicCode`](#queryapspubliccode), [`queryApsPublicReceipt`](#queryapspublicreceipt)
- Low-level builders: [`apsQueryBody`](#apsquerybody), [`apsQueryTimestamp`](#apsquerytimestamp), [`apsQueryStructParameters`](#apsquerystructparameters), [`encodeApsQuery`](#encodeapsquery), [`decodeApsQuery`](#decodeapsquery), [`buildApsQuery`](#buildapsquery), [`apsQueryTypedData`](#apsquerytypeddata), [`apsQueryEncodeType`](#apsqueryencodetype), [`encodeSignedApsQuery`](#encodesignedapsquery), [`signApsQuery`](#signapsquery), [`sealApsQuery`](#sealapsquery), [`openApsQueryResult`](#openapsqueryresult)
- Accessors and types: [Result accessors](#result-accessors), [Query wrapper and option types](#query-wrapper-and-option-types), [Generated query request DTOs](#generated-query-request-dtos), [Generated public RPC DTOs](#generated-public-rpc-dtos), [Generated decrypted result and grant DTOs](#generated-decrypted-result-and-grant-dtos)

</details>

## High-level private queries

Every private query helper accepts `ApsQueryContext`. When `aps.permit` is set, the query is sent unsigned under that permit (`arc_privacySector_permitQuery`). When `aps.permit` is absent, the query is signed with `aps.sign` using a fresh X-Wing result key pair (`arc_privacySector_privateQuery`).

### `queryAps`

```ts
function queryAps(aps: ApsQueryContext, body: ApsQueryBody): Promise<ApsQueryResult>
```

Performs one full private query round trip: seals `body`, sends it to the node, and decrypts the JSON `ApsQueryResult`.

- Throws `SignerMismatchError` if `aps.permit` and `aps.address` are both set and refer to different accounts.
- Throws `ApsPermitError` if `aps.permit` is discarded, expired, or does not list `body.kind`.

### `queryApsNonce`

```ts
function queryApsNonce(aps: ApsQueryContext, account?: Address.Address): Promise<bigint>
```

Returns the finalized private nonce of `account` as a `bigint` suitable for `ApsTransaction.nonce`.

- `account` defaults to `aps.address`, or `address(0)` (which instructs the enclave to use the recovered signer) when `aps.address` is omitted.
- Does not include unfinalized transactions.
- Throws `ApsUnauthorizedError` when querying another account without a grant.

### `queryApsReceipt`

```ts
function queryApsReceipt(
  aps: ApsQueryContext,
  commitment: Hex.Hex,
): Promise<ApsTransactionReceipt | undefined>
```

Reads the receipt for `commitment` once. Returns `undefined` when the enclave has no readable receipt (not finalized yet, rejected before execution, dropped after restart, or another signer's receipt without a grant). Throws `UnexpectedApsAnswerError` if the enclave returns a receipt for a different commitment.

### `queryApsBlockReceipts`

```ts
function queryApsBlockReceipts(
  aps: ApsQueryContext,
  blockNumber: bigint,
): Promise<ApsBlockReceiptsMatch | null>
```

Reads all finalized receipts authorized for the signer in `blockNumber`, along with the `grants` used to authorize them.

- Returns `null` if `blockNumber` has not finalized yet.
- Throws `ApsBlockReceiptsRejectedError` if the serialized answer exceeds `MAX_BLOCK_RECEIPTS_ANSWER_BYTES` (16 MiB).
- Throws `UnexpectedApsAnswerError` if any returned receipt has a `blockNumber` different from the requested one.

### `queryApsCall`

```ts
function queryApsCall(
  aps: ApsQueryContext,
  to: Address.Address,
  data: Hex.Hex,
  grantor?: Address.Address,
): Promise<Hex.Hex>
```

Runs a read-only EVM call against finalized APS state and returns the raw return bytes.

- When `grantor` is omitted (or `address(0)`), the call runs as the query signer.
- When `grantor` is another address, the call runs as `grantor` only if the function is `Restricted` and `queryable`, `grantor` is a subject, and a grant from `grantor` covers the call for the signer.
- Throws `ApsCallError` when the call reverts, halts, or is refused by the EVM or AccessPolicy.
- Throws `ApsUnauthorizedError` when the enclave refuses a delegated call through `grantor`.

### `queryApsLogs`

```ts
function queryApsLogs(aps: ApsQueryContext, filter: ApsLogsFilter): Promise<ApsLog[]>
```

Returns finalized logs matching `filter` that the signer is allowed to read. In `ApsLogsFilter`, a zero `emitter` or zero topic matches any value. Throws `ApsLogsRejectedError` if the block range exceeds `MAX_LOG_RANGE_BLOCKS` (1,024) or the serialized answer exceeds `MAX_LOGS_ANSWER_BYTES` (16 MiB).

### `queryApsCode`

```ts
function queryApsCode(aps: ApsQueryContext, account: Address.Address): Promise<Hex.Hex>
```

Returns the finalized runtime bytecode of `account` (`'0x'` if empty). Always requires a signed query: throws `ApsPermitError` (`KindNotPermitted`) on a context with `aps.permit`, because no permit can include `Code`.

### `queryApsCommitments`

```ts
function queryApsCommitments(
  aps: ApsQueryContext,
  options?: ApsCommitmentsOptions,
): Promise<ApsCommitmentPage>
```

Reads one page of executed commitments signed by `account` (default: `aps.address` or signer) across finalized blocks `fromBlock..=toBlock` (defaults: `0n` to `MAX_UINT64`).

- Continue paging from `page.next_block`. Stop when `BigInt(page.next_block) > toBlock` or `page.entries.length < MAX_COMMITMENT_PAGE_ENTRIES` (1,024).
- Each page includes `grants` describing the authorized grant conditions. When reading another account's history, inspect `grants` so newly authorized blocks below a saved cursor can be re-queried later.
- Throws `ApsUnauthorizedError` if no grant allows reading another account's commitment history.

### `listApsCommitments`

```ts
function listApsCommitments(
  aps: ApsQueryContext,
  options?: ApsCommitmentsOptions,
): Promise<ApsCommitmentListing>
```

Pages through `queryApsCommitments` automatically until `toBlock` or the finalized tip, returning `{ entries, nextBlock }`. Throws `ApsUnauthorizedError` as `queryApsCommitments` does, and `InvalidResponseError` if a page returns `next_block` below the requested block or equal to it with non-empty entries. For another account where grant coverage changes over time, prefer `queryApsCommitments` to inspect each page's `grants`.

### `queryApsTransaction`

```ts
function queryApsTransaction(
  aps: ApsQueryContext,
  encryptedTx: Hex.Hex,
): Promise<SignedApsTransaction | undefined>
```

Reads back and decodes the original signed transaction inside `encryptedTx` (the ciphertext submitted to `transact`). Returns `undefined` when the enclave has no readable finalized transaction for `keccak256(encryptedTx)`.

### `waitForApsTransactionReceipt`

```ts
function waitForApsTransactionReceipt(
  aps: ApsQueryContext,
  commitment: Hex.Hex,
  options?: ApsReceiptWaitOptions,
): Promise<ApsTransactionReceipt>
```

Polls `Receipt` queries until a receipt arrives (default `intervalMs: 1_000`, `timeoutMs: 60_000`).

Polling and retry behavior:

- With `options.expiry`: whenever a poll returns no receipt, checks Arc's `finalized` block timestamp. Once a finalized Arc block is past `expiry`, sends a `Commitments` query for that block to confirm the enclave finalized it, reads the receipt one last time, and throws `ApsTransactionExpiredError` if still absent. Under a permit that omits `Commitments`, `options.expiry` is ignored and polling continues until `timeoutMs`.
- Transient RPC errors (`-32005`, `-32006`, `-32007`, `-32603`) retry until `timeoutMs`.
- On `-32602` (`InvalidRequest`), signs a new query of the kind that failed (`Receipt` or `Commitments`) and retries once; a second consecutive `-32602` from the same kind throws (only a successful read of that kind resets its retry budget).
- Without a permit, one signed query is reused for 60 seconds (`QUERY_FRESHNESS_PAST_SECS - 30`) before signing a fresh one. A still-fresh query (under 90 seconds old) is reused for the last poll at `timeoutMs`, while a query that has reached 90 seconds is always re-signed before sending. No new query is signed once `timeoutMs` passes; each sleep is capped to the remaining time so one final poll runs at `timeoutMs`. With a permit, each poll seals a fresh permit query without prompting the wallet.
- Throws `WaitTimeoutError` on timeout, `ApsPermitError` immediately on a permit error, and `UnexpectedApsAnswerError` if another commitment's receipt arrives.

```ts
import { queryApsCall, queryApsNonce, waitForApsTransactionReceipt } from '@circle-fin/arc-privacy'

const nonce = await queryApsNonce(aps)
const receipt = await waitForApsTransactionReceipt(aps, commitment, { expiry, timeoutMs: 30_000 })
const rawReturn = await queryApsCall(aps, contractAddress, calldata)
```

## Public queries

Public queries accept `ApsPublicQueryContext` (`{ transport }`). They are unsigned, unsealed, and visible to the RPC node. Do not pass user-identifying calldata or topics through public queries when privacy matters.

### `queryApsPublicCall`

```ts
function queryApsPublicCall(
  aps: ApsPublicQueryContext,
  to: Address.Address,
  data: Hex.Hex,
): Promise<Hex.Hex>
```

Calls `arc_privacySector_call` from the fixed public query caller (`0x360000000000000000000000000000000000000c`).

- Validates `to` and `data` locally (`InvalidHexError`).
- Converts RPC revert error `3` into `ApsCallError` with `{ Revert }`.
- Other RPC errors (such as `-32000` for a halted or rejected call) pass through unchanged.

### `queryApsPublicLogs`

```ts
function queryApsPublicLogs(
  aps: ApsPublicQueryContext,
  filter: ApsPublicLogsFilter,
): Promise<ApsLog[]>
```

Reads `Public` logs over finalized blocks `fromBlock..=toBlock` via `arc_privacySector_getLogs` and returns them normalized as `ApsLog[]`.

Local validation (before sending):

- Throws `InvalidApsPayloadError` if `fromBlock` or `toBlock` is outside `uint64`, `fromBlock > toBlock`, the span exceeds `MAX_LOG_RANGE_BLOCKS` (1,024 blocks), `topics.length > 4`, or `emitter` is the zero address (`0x0000...0000`). Omit `emitter` to match any contract.
- Throws `InvalidHexError` if `emitter` is not a valid address or a non-null topic is not 32 bytes.
- Unlike `ApsLogsFilter`, a zero topic (`0x00...00`) matches only zero, matching `eth_getLogs` semantics. Use `null` as a topic wildcard, or convert an `ApsLogsFilter` with `apsPublicLogsFilter`.
- Throws `InvalidResponseError` if any returned log field is malformed.

### `apsPublicLogsFilter`

```ts
function apsPublicLogsFilter(filter: ApsLogsFilter): ApsPublicLogsFilter
```

Converts a private `ApsLogsFilter` into an `ApsPublicLogsFilter` with matching semantics: a zero `emitter` becomes `undefined`, and every zero topic becomes `null`.

### `queryApsPublicCode`

```ts
function queryApsPublicCode(aps: ApsPublicQueryContext, account: Address.Address): Promise<Hex.Hex>
```

Calls `arc_privacySector_getCode` for `account` at the finalized tip. Validates `account` locally (`InvalidHexError`) and returns `'0x'` when the account has no code.

### `queryApsPublicReceipt`

```ts
function queryApsPublicReceipt(
  aps: ApsPublicQueryContext,
  commitment: Hex.Hex,
): Promise<ApsPublicReceipt | undefined>
```

Calls `arc_privacySector_getTransactionReceipt` for a finalized transaction that succeeded and emitted at least one `Public` log.

- Validates `commitment` as 32-byte hex (`InvalidHexError`).
- Returns `undefined` when the node returns `null` (unknown, pending, rejected, reverted, halted, or succeeded with no `Public` logs). Do not treat `undefined` as a pending signal or poll it for private transactions.
- Strictly validates the raw RPC response before returning: checks that raw `status === '0x1'`, `logs` is non-empty, `commitment` matches, and every log carries `{ Transaction: commitment }` with the same `blockNumber`, `blockHash`, and `submissionIndex`. Throws `InvalidResponseError` if any check fails.
- Because only successful transactions have a public receipt, `status` is validated and then omitted from the returned `ApsPublicReceipt` object.

```ts
import { queryApsPublicLogs, queryApsPublicReceipt } from '@circle-fin/arc-privacy'

const pub = { transport }
const logs = await queryApsPublicLogs(pub, { fromBlock: 100n, toBlock: 120n, emitter: tokenAddress })
const publicReceipt = await queryApsPublicReceipt(pub, commitment)
```

## Low-level query builders and sealing

### `apsQueryBody`

Namespace with 8 builders returning typed `ApsQueryBody` values:

| Method | Signature | Notes |
| --- | --- | --- |
| `apsQueryBody.nonce` | `(account?: Address.Address) => ApsQueryBody` | Defaults `account` to `address(0)` (signer) |
| `apsQueryBody.receipt` | `(commitment: Hex.Hex) => ApsQueryBody` | Single transaction receipt by 32-byte commitment |
| `apsQueryBody.call` | `(to: Address.Address, data: Hex.Hex, grantor?: Address.Address) => ApsQueryBody` | Defaults `grantor` to `address(0)` (direct call) |
| `apsQueryBody.logs` | `(filter: ApsLogsFilter) => ApsQueryBody` | Finalized log filter; zero emitter/topic is wildcard |
| `apsQueryBody.code` | `(account: Address.Address) => ApsQueryBody` | Runtime bytecode (signed queries only, no permits) |
| `apsQueryBody.commitments` | `(fromBlock: bigint, toBlock: bigint, account?: Address.Address) => ApsQueryBody` | Defaults `account` to `address(0)` (signer) |
| `apsQueryBody.transaction` | `(encryptedTx: Hex.Hex) => ApsQueryBody` | Read back signed transaction from submitted ciphertext |
| `apsQueryBody.blockReceipts` | `(blockNumber: bigint) => ApsQueryBody` | All authorized receipts of one finalized block (`kind: ApsQueryKind.Receipt`) |

### `apsQueryTimestamp`

```ts
function apsQueryTimestamp(): bigint
```

Returns the current local time in Unix seconds. The enclave accepts `signedAt` up to 90 seconds behind and 30 seconds ahead of its clock.

### `apsQueryStructParameters`

```ts
function apsQueryStructParameters(kind: ApsQueryKind)
```

Returns the single-tuple ABI parameter definition for the default struct of `kind` (`Receipt` returns the single-commitment `ApsReceiptQuery` tuple). Throws `InvalidApsPayloadError` for an unknown kind.

### `encodeApsQuery`

```ts
function encodeApsQuery(body: ApsQueryBody): { kind: ApsQueryKind; query: Hex.Hex }
```

ABI-encodes `body` as a single tuple matching the enclave schema (`ApsBlockReceiptsQuery` automatically sets `byBlock: true`). Throws `InvalidHexError` for malformed addresses or hex, and `InvalidApsPayloadError` for unknown kinds, out-of-range fields, or a `Receipt` body that sets both or neither of `commitment` and `blockNumber`.

### `decodeApsQuery`

```ts
function decodeApsQuery(kind: ApsQueryKind, query: string): ApsQueryBody
```

Inverse of `encodeApsQuery`. Enforces canonical ABI round-trip equality (rejects trailing bytes or dirty address words) and distinguishes 64-byte `ApsBlockReceiptsQuery` (`byBlock: true`) from 32-byte `ApsReceiptQuery`. Throws `InvalidHexError` if `query` is not whole-byte hex, and `InvalidApsPayloadError` for an unknown kind or bytes that fail to decode.

### `buildApsQuery`

```ts
function buildApsQuery(
  body: ApsQueryBody,
  resultPublicKey: string,
  signedAt?: bigint,
): ApsQuery
```

Encodes `body`, hashes `resultPublicKey` into `resultKeyHash`, validates `signedAt` as `uint64` (defaults to `apsQueryTimestamp()`), and returns `{ message, resultPublicKey }`.

### `apsQueryTypedData`

```ts
function apsQueryTypedData(aps: { readonly chain: ApsChain }, query: ApsQuery): ApsQueryTypedData
```

Returns EIP-712 typed data with `primaryType: 'ApsQueryRequest'` and `types` containing only `ApsQueryRequest`.

### `apsQueryEncodeType`

```ts
function apsQueryEncodeType(): string
```

Returns `'ApsQueryRequest(uint8 kind,bytes query,bytes32 resultKeyHash,uint64 signedAt)'`.

### `encodeSignedApsQuery`

```ts
function encodeSignedApsQuery(query: ApsQuery, signature: string): Hex.Hex
```

Normalizes `signature` and ABI-encodes `SignedApsQueryWire` (`(request, resultPublicKey, signature)`). Throws `InvalidSignatureError` or `InvalidApsPayloadError` on invalid fields.

### `signApsQuery`

```ts
function signApsQuery(
  aps: Pick<ApsQueryContext, 'chain' | 'sign' | 'address'>,
  query: ApsQuery,
): Promise<{ signature: Hex.Hex; wire: Hex.Hex }>
```

Signs `query` with `aps.sign`, checks `aps.address` if set, and returns `{ signature, wire }`.

### `sealApsQuery`

```ts
function sealApsQuery(
  aps: Pick<ApsQueryContext, 'chain' | 'sign' | 'address' | 'enclavePublicKey'>,
  body: ApsQueryBody,
  options?: {
    readonly signedAt?: bigint | undefined
    readonly resultKeyPair?: ResultKeyPair | undefined
  },
): Promise<SealedApsQuery>
```

Generates a fresh `ResultKeyPair` (unless provided), calls `buildApsQuery`, `signApsQuery`, and `sealQueryWire`, and returns `{ ciphertext, query, resultKeyPair }`.

### `openApsQueryResult`

```ts
function openApsQueryResult(
  resultKeyPair: { readonly privateKey: CryptoKey },
  answer: string,
): Promise<ApsQueryResult>
```

Decrypts an encrypted answer from `arc_privacySector_privateQuery` or `arc_privacySector_permitQuery` and parses its UTF-8 JSON. Throws `InvalidHexError` if `answer` is not whole-byte hex, `ApsDecryptionError` if decryption fails, and `InvalidResponseError` if the plaintext is not valid JSON.

## Result accessors

Enclave answers are externally tagged JSON enums (data variants are single-key objects; unit variants like `'Unauthorized'` are bare strings). Every accessor narrows the variant once and throws `UnexpectedApsAnswerError` if another variant arrived.

| Function | Signature | Behavior and errors |
| --- | --- | --- |
| `apsTransactionReceipt` | `(answer: ApsQueryResult) => ApsTransactionReceipt \| null` | Unwraps `TransactionReceipt` and validates `receipt.commitment` and that `receipt.result` is a valid `Success`, `Revert`, or `Halt` outcome |
| `apsBlockReceiptsResult` | `(answer: ApsQueryResult) => ApsBlockReceiptsResult \| null` | Unwraps `BlockReceipts` (`null` if block not finalized) |
| `apsBlockReceipts` | `(answer: ApsQueryResult) => ApsBlockReceiptsMatch \| null` | Unwraps `BlockReceipts`; throws `ApsBlockReceiptsRejectedError` on `Rejected`, validates `grants` and `receipts` arrays and every receipt's `commitment` and `result` |
| `apsNonce` | `(answer: ApsQueryResult) => number` | Unwraps `Nonce` (validates non-negative safe integer); throws `ApsUnauthorizedError('Nonce')` on `'Unauthorized'` |
| `apsCallResult` | `(answer: ApsQueryResult) => ApsCallResult` | Unwraps `Call` (validates object shape); throws `ApsUnauthorizedError('Call')` on `'Unauthorized'` |
| `apsLogsResult` | `(answer: ApsQueryResult) => ApsLogsResult` | Unwraps `Logs` and validates `Matched.logs` and `Matched.grants` shapes |
| `apsLogs` | `(answer: ApsQueryResult) => ApsLog[]` | Unwraps `Logs.Matched.logs`; throws `ApsLogsRejectedError` on `Rejected` |
| `apsLogsRejection` | `(result: ApsLogsResult) => ApsLogsRejection` | Unwraps `Rejected` from an `ApsLogsResult`; throws `UnexpectedApsAnswerError` if `Matched` |
| `apsCode` | `(answer: ApsQueryResult) => Hex.Hex` | Unwraps `Code` bytecode hex string |
| `apsCommitments` | `(answer: ApsQueryResult) => ApsCommitmentPage` | Unwraps `Commitments`; throws `ApsUnauthorizedError('Commitments')` on `'Unauthorized'` and validates `grants` array, `entries` array, and non-negative safe integer `next_block` |
| `apsTransaction` | `(answer: ApsQueryResult) => Hex.Hex \| null` | Unwraps `Transaction` padded wire hex (or `null`); pass non-null values to `decodeApsTransactionAnswer` |
| `apsExecuted` | `(receipt: ApsTransactionReceipt) => ApsReceiptExecutionResult` | Returns `receipt.result` |
| `isSuccess` | `(result: ApsReceiptExecutionResult \| ApsCallResult) => boolean` | Returns `'Success' in result` |
| `assertApsSuccess` | `(result: ApsReceiptExecutionResult \| ApsTransactionReceipt \| SubmitApsTransactionResult) => ApsExecutionSuccess \| SuccessfulApsTransactionReceipt \| SuccessfulSubmitApsTransactionResult` | Throws `ApsExecutionError` (carrying non-enumerable `receipt` and `submission` when given one) if the execution reverted or halted; otherwise returns `result` narrowed to its `Success` shape |
| `apsReturnData` | `(result: ApsReceiptExecutionResult) => Hex.Hex` | Returns `Success.output.Call` bytes; throws `ApsExecutionError` on `Revert`/`Halt` and `UnexpectedApsAnswerError` on `Create` output |
| `apsGasSpent` | `(result: ApsReceiptExecutionResult) => number` | Returns `gas.gasSpent` (the Arc tier gas limit charged for the submission) across `Success`, `Revert`, and `Halt` |

## Query, filter, and result types

### Query wrapper and option types

```ts
type ApsQueryPrimaryType = 'ApsQueryRequest'

type ApsQuery = {
  message: ApsQueryRequest
  resultPublicKey: Hex.Hex
}

type ApsQueryTypedData = ApsTypedData<ApsQueryPrimaryType, ApsQueryRequest>

type SealedApsQuery = {
  readonly ciphertext: Hex.Hex
  readonly query: ApsQuery
  readonly resultKeyPair: ResultKeyPair
}

type ApsLogsFilter = ApsLogsQuery

type ApsPublicLogsFilter = {
  readonly fromBlock: bigint
  readonly toBlock: bigint
  readonly emitter?: Address.Address | undefined
  readonly topics?: readonly (Hex.Hex | null)[] | undefined
}

type ApsPublicReceipt = {
  readonly commitment: Hex.Hex
  readonly blockNumber: number
  readonly blockHash: Hex.Hex
  readonly submissionIndex: number
  readonly logs: ApsLog[]
}

type ApsCommitmentsOptions = {
  readonly account?: Address.Address
  readonly fromBlock?: bigint
  readonly toBlock?: bigint
}

type ApsCommitmentListing = {
  readonly entries: readonly ApsCommitment[]
  readonly nextBlock: bigint
}

type ApsReceiptWaitOptions = WaitOptions & {
  readonly expiry?: bigint | undefined
}

type ApsBlockReceiptsMatch = {
  receipts: ApsTransactionReceipt[]
  grants: ApsGrant[]
}

type ApsQueryBody =
  | { kind: ApsQueryKind.Nonce; account: Address.Address }
  | { kind: ApsQueryKind.Receipt; commitment: Hex.Hex; blockNumber?: never }
  | { kind: ApsQueryKind.Receipt; blockNumber: bigint; commitment?: never }
  | { kind: ApsQueryKind.Call; to: Address.Address; data: Hex.Hex; grantor: Address.Address }
  | ({ kind: ApsQueryKind.Logs } & ApsLogsQuery)
  | { kind: ApsQueryKind.Code; account: Address.Address }
  | ({ kind: ApsQueryKind.Commitments } & ApsCommitmentsQuery)
  | { kind: ApsQueryKind.Transaction; encryptedTx: Hex.Hex }
```

### Generated query request DTOs

```ts
type ApsQueryRequest = {
  kind: ApsQueryKind
  query: Hex.Hex
  resultKeyHash: Hex.Hex
  signedAt: bigint
}

type ApsNonceQuery = { account: Address.Address }
type ApsReceiptQuery = { commitment: Hex.Hex }
type ApsBlockReceiptsQuery = { byBlock: boolean; blockNumber: bigint }
type ApsCallQuery = { to: Address.Address; data: Hex.Hex; grantor: Address.Address }
type ApsLogsQuery = { fromBlock: bigint; toBlock: bigint; emitter: Address.Address; topics: Hex.Hex[] }
type ApsCodeQuery = { account: Address.Address }
type ApsCommitmentsQuery = { account: Address.Address; fromBlock: bigint; toBlock: bigint }
type ApsTransactionQuery = { encryptedTx: Hex.Hex }
```

### Generated public RPC DTOs

```ts
type ApsPublicCallRequest = { to: Address.Address; data: Hex.Hex }

type ApsPublicLogFilter = {
  fromBlock: Hex.Hex
  toBlock: Hex.Hex
  address?: Address.Address | null
  topics?: (Hex.Hex | null)[] | null
}

type ApsPublicLog = {
  address: Address.Address
  topics: Hex.Hex[]
  data: Hex.Hex
  blockNumber: Hex.Hex
  blockHash: Hex.Hex
  source: ApsLogSource
  submissionIndex: Hex.Hex
  logIndex: Hex.Hex
}

type ApsPublicTransactionReceipt = {
  commitment: Hex.Hex
  blockNumber: Hex.Hex
  blockHash: Hex.Hex
  submissionIndex: Hex.Hex
  status: ApsReceiptStatus
  logs: ApsPublicLog[]
}
```

### Generated decrypted result and grant DTOs

```ts
type EvmSuccessReason = 'Stop' | 'Return' | 'SelfDestruct'

type EvmResultGas = {
  gasSpent: number
  stateGasSpent: number
  gasRefunded: number
  floorGas: number
}

type EvmOutput = { Call: Hex.Hex } | { Create: [Hex.Hex, Address.Address | null] }

type ApsReceiptStatus = '0x0' | '0x1'

type ApsReceiptExecutionResult =
  | { Success: { reason: EvmSuccessReason; gas: EvmResultGas; logs: ApsLog[]; output: EvmOutput } }
  | { Revert: { gas: EvmResultGas; logs: ApsLog[]; output: Hex.Hex } }
  | { Halt: { reason: string | Record<string, unknown>; gas: EvmResultGas; logs: ApsLog[] } }

type ApsTransactionReceipt = {
  commitment: Hex.Hex
  blockNumber: number
  blockHash: Hex.Hex
  submissionIndex: number
  from: Address.Address
  status: ApsReceiptStatus
  result: ApsReceiptExecutionResult
}

type ApsCallResult =
  | { Success: Hex.Hex }
  | { Revert: Hex.Hex }
  | { Halt: string | Record<string, unknown> }
  | { Rejected: string | Record<string, unknown> }

type ApsLogSource = { Transaction: Hex.Hex } | { Message: Hex.Hex }

type ApsLog = {
  blockNumber: number
  blockHash: Hex.Hex
  source: ApsLogSource
  submissionIndex: number
  logIndex: Hex.Hex
  address: Address.Address
  topics: Hex.Hex[]
  data: Hex.Hex
}

type ApsGrantResource = {
  kind: number
  target: Address.Address
  selector: Hex.Hex
}

type ApsGrant = {
  grantor: Address.Address
  resource: ApsGrantResource
  dataFromBlock: Hex.Hex
  dataToBlock: Hex.Hex
  expiresAt: Hex.Hex
}

// Backwards-compatible alias for ApsGrant
type ApsReceiptGrant = ApsGrant

type ApsLogsRejection = 'RangeTooWide' | 'AnswerTooLarge'

type ApsLogsResult =
  | { Matched: { logs: ApsLog[]; grants: ApsGrant[] | null } }
  | { Rejected: ApsLogsRejection }

type ApsBlockReceiptsRejection = 'AnswerTooLarge'

type ApsBlockReceiptsResult =
  | { Matched: { receipts: ApsTransactionReceipt[]; grants: ApsGrant[] } }
  | { Rejected: ApsBlockReceiptsRejection }

type ApsCommitment = {
  block_number: number
  commitment: Hex.Hex
  submission_index: number
}

type ApsCommitmentPage = {
  entries: ApsCommitment[]
  next_block: number
  grants: ApsGrant[]
}

type ApsQueryResult =
  | { TransactionReceipt: ApsTransactionReceipt | null }
  | { Nonce: number }
  | { Call: ApsCallResult }
  | { Logs: ApsLogsResult }
  | { Code: Hex.Hex }
  | 'Unauthorized'
  | { Commitments: ApsCommitmentPage }
  | { Transaction: Hex.Hex | null }
  | { BlockReceipts: ApsBlockReceiptsResult | null }
```
