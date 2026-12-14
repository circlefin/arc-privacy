# Queries and History

APS supports two query surfaces: encrypted private queries (signed per request or authorized by a Query Permit) and unauthenticated plaintext public queries. Both read strictly from the enclave's finalized tip.

## Finalized-tip read model and retention

Every APS query reads from the enclave's latest finalized block. Proposals and pending blocks are invisible:

- `Nonce` queries count finalized transactions only. Wait for finality or track pending nonces locally.
- `Call` and `arc_privacySector_call` read finalized state and never see unfinalized writes.
- `Receipt` queries return `null` (`undefined` in `queryApsReceipt`) until the carrying Arc block finalizes. Poll with `waitForApsTransactionReceipt`.
- `AccessPolicy` and `GrantRegistry` state are evaluated at the same finalized snapshot pinned when the query runs, including for historical logs and receipts.
- Retention: the enclave stores finalized receipts, logs, commitment histories, and block receipts with the blocks that finalized them, so they survive a restart. Send paginated reads to the same enclave endpoint, because another enclave may not hold the results of blocks it finalized on an older release.

## Private queries vs public queries

### Private queries (`privateQuery` and `permitQuery`)

Private queries encrypt the request to the enclave's X-Wing public key and encrypt the JSON `ApsQueryResult` back to a client-generated result key. Backends sign each `ApsQueryRequest` (`arc_privacySector_privateQuery`, checked against a `[-90s, +30s]` freshness window on `signedAt`). Browser frontends use a 30-minute [Query Permit](query-permits.md) (`arc_privacySector_permitQuery`).

| `ApsQueryKind` | Tag | SDK helper | Answer variant |
| --- | --- | --- | --- |
| `Nonce` | `0` | `queryApsNonce(aps, account?)` | `Nonce` (`number`) or `"Unauthorized"` |
| `Receipt` (single) | `1` | `queryApsReceipt(aps, commitment)` | `TransactionReceipt` (`ApsTransactionReceipt` or `null`) |
| `Receipt` (block) | `1` | `queryApsBlockReceipts(aps, blockNumber)` | `BlockReceipts` (`Matched`, `Rejected`, or `null`) |
| `Call` | `2` | `queryApsCall(aps, to, data, grantor?)` / `readApsContract` | `Call` (`Success`, `Revert`, `Halt`, `Rejected`) or `"Unauthorized"` |
| `Logs` | `3` | `queryApsLogs(aps, filter)` / `apsLogsResult` | `Logs` (`Matched: { logs, grants }` or `Rejected`) |
| `Code` | `4` | `queryApsCode(aps, account)` | `Code` (`Hex`, `0x` if codeless; signed only, no permit) |
| `Commitments` | `5` | `queryApsCommitments` / `listApsCommitments` | `Commitments` (`{ entries, next_block, grants }`) or `"Unauthorized"` |
| `Transaction` | `6` | `queryApsTransaction(aps, encryptedTx)` | `Transaction` (padded wire `Hex` or `null`) |

### Public queries (`arc_privacySector_*`)

Public queries send plain JSON with no signature and no encryption. They need only `{ transport }` and never use grants. Because answers are unsigned plaintext, the RPC node sees every parameter and can alter the answer; use a signed query when you need integrity or want to hide the queried address, commitment, or topics from the RPC node.

| RPC method | SDK helper | Behavior |
| --- | --- | --- |
| `arc_privacySector_call` | `queryApsPublicCall`, `readApsContractPublic` | Runs from keyless public caller `0x3600...000c` as `msg.sender` and `tx.origin`, static, 10,000,000 gas, queryable entries only. At the top level, `Restricted` functions revert with `AccessPolicyDenied()`. A nested frame keeps its immediate caller's direct subject access. For example, a public query through C can read `balanceOf(C)`. Block tag must be omitted or one of `latest`, `safe`, `finalized`; non-empty state and block overrides are rejected (`-32602`), while `null` or empty overrides pass. |
| `arc_privacySector_getLogs` | `queryApsPublicLogs` | Returns only `Public` logs (`AccessPolicy` events, `AllPublic` targets, `Public` event policies). No grants apply; unenrolled emitters are always hidden. |
| `arc_privacySector_getCode` | `queryApsPublicCode` | Accepts an optional `latest`, `safe`, or `finalized` block tag and returns runtime bytecode (`0x` if codeless). Contract code is public; use signed `queryApsCode` to hide the queried address from the RPC node. Private `Code` answers are unpadded, so answer length still reveals code size (codeless accounts answer `0x`). |
| `arc_privacySector_getTransactionReceipt` | `queryApsPublicReceipt` | Returns the public receipt (only `Public` logs, no signer, gas, or output) for succeeded transactions that emitted at least one `Public` log; otherwise `null` / `undefined`. |

### Two key differences between public and private queries

#### 1. Public receipt shape and `null` semantics

- Wire vs SDK shape: raw `arc_privacySector_getTransactionReceipt` returns JSON with `"status": "0x1"`, hex `blockNumber` and `submissionIndex`, `commitment`, `blockHash`, and non-empty `logs`. The SDK helper `queryApsPublicReceipt` validates that `"status" === "0x1"` and returns an `ApsPublicReceipt` object (`{ commitment, blockNumber, blockHash, submissionIndex, logs }`) without a `status` field and with numeric `blockNumber` and `submissionIndex`.
- Existence rule: only a finalized transaction that succeeded and emitted at least one `Public` log has a public receipt. Every other transaction (unknown, pending, in a block past the node's head, dropped, rejected, reverted, halted, or succeeded with only `Restricted`/`Private` logs such as APS USDC transfers) returns `null` (`undefined` in the SDK).
- Never poll `queryApsPublicReceipt` as a pending signal: `undefined` is the permanent answer for most private transactions. Wait for your own transactions with `waitForApsTransactionReceipt`. A later `AccessPolicy` change can also turn `undefined` into a public receipt or vice versa.

#### 2. Public logs vs private logs filtering and range bounds

- Zero address and zero topics: private `Logs` (`queryApsLogs`) treats `emitter = address(0)` and `topics[i] = 0x00..00` as wildcards, so a private query cannot filter specifically for a zero topic (such as a mint `Transfer`'s zero `from` address; filter those client-side). Raw public `arc_privacySector_getLogs` matches zero literally (like `eth_getLogs`), using omitted `address` and `null` topics as wildcards. The SDK's `queryApsPublicLogs` rejects a zero `emitter` locally (`InvalidApsPayloadError`) to prevent accidental wildcard mistakes; use `apsPublicLogsFilter(filter)` to convert a private filter into a public filter.
- Range, size, and filter limits: private `Logs` clamps `toBlock` silently to the enclave's finalized tip without error (and returns `Rejected: "RangeTooWide"` if the signed range spans more than 1,024 blocks). Public `arc_privacySector_getLogs` never clamps: a `toBlock` past the node's head or past the enclave's finalized tip (which can trail the node's head), a range over 1,024 blocks, or an answer larger than 16 MiB returns JSON-RPC error `-32602` (not a sealed `Logs` rejection). It also accepts only a single `address` and no OR lists in `topics`.

## Commitment History Index and transaction recovery

When a relayer submits your `transact` calls on Arc, your Arc address does not appear in public history. Two query kinds let you rebuild your full private transaction history from your APS signing key alone.

### Commitment history (`Commitments`)

An `ApsCommitmentsQuery` lists the commitments executed by `account` (defaulting to the signer, or another account through a `CommitmentHistory` or `Global` grant) over `[fromBlock, toBlock]`:

- Block-aligned pages: each page targets `1,024` entries (`MAX_COMMITMENT_PAGE_ENTRIES`) and never splits a block, so its final block can take a page above 1,024 entries.
- Pagination cursor: pass `page.next_block` as `fromBlock` on the next call. Stop when `next_block > toBlock` or when `entries.length < 1024` (meaning the enclave read through its finalized tip).
- `queryApsCommitments` vs `listApsCommitments`: `queryApsCommitments` returns one full `ApsCommitmentPage` (`{ entries, next_block, grants }`). `listApsCommitments` loops pages automatically and returns `{ entries, nextBlock }` without aggregating `grants` across pages. For delegated reads of another account, use `queryApsCommitments` so you can record each page's `grants` coverage; `next_block` is only a cursor and does not prove absence of transactions in blocks a grant did not cover. If a grant is widened later to cover blocks below a saved cursor, query those earlier blocks again.
- Only executed transactions (including reverts and halts) appear in history, listed once at the height of their finalized receipt.

### Transaction decryption recovery (`Transaction`)

The enclave does not store signed transaction bodies. Because ciphertexts are logged publicly in Arc's `TransactSubmitted` event, `queryApsTransaction(aps, encryptedTx)` decrypts a ciphertext back into its `ApsTransaction` and signature for its signer (or a grantee with a `SignedTransaction`, `AccountTransactions`, or `Global` grant covering its block).

Privacy rule when fetching ciphertexts:

- Avoid querying `eth_getLogs` for a single commitment (`topics[1]`) or a single entry's block, because that reveals to the Arc RPC node which commitments belong to you. Keep ciphertexts locally when sending, use a trusted RPC node, or fetch all `TransactSubmitted` logs across one wide block range covering your entries and filter locally.
- Always verify `keccak256(ciphertext) === commitment` before sending `encryptedTx` to the enclave (`privacySector.parseTransactSubmitted` checks this automatically). Because a `null` `Transaction` answer is shorter than a real transaction answer, a malicious node that swaps in another ciphertext could otherwise learn whether you can decrypt it.

## `BlockReceipts`, `submissionIndex`, and `logIndex`

### Block receipts (`queryApsBlockReceipts`)

`queryApsBlockReceipts(aps, blockNumber)` uses query kind `1` (`Receipt`) with a 64-byte ABI body (`{ byBlock: true, blockNumber }`) to fetch all receipts you are authorized to read in one finalized Arc block:

- Returns `null` only when `blockNumber` is past the enclave's finalized tip.
- For a finalized block, returns `{ receipts, grants }`. An empty `receipts` array means no receipt in that block is readable by you, not that the block is pending.
- `grants` lists the deduplicated grants that decided the returned receipts (exact receipt, receipt-range, or global), excluding grants used only for embedded logs. A receipt is decided by the first grant that covers it in the order global, exact receipt, receipt-range.
- The serialized answer is capped at 16 MiB (`MAX_BLOCK_RECEIPTS_ANSWER_BYTES`). A larger answer throws `ApsBlockReceiptsRejectedError` (`AnswerTooLarge`) with no partial receipts.

### `submissionIndex`

Receipts, logs, and commitment entries carry `submissionIndex` (`submission_index` in `Commitments`), a 0-based index across all entries of the Arc block's canonical APS batch: the union of `PrivacySector` `TransactSubmitted` logs and `MessageBridge` `MessageSent` logs in block log order.

- It is not the Arc `transactionIndex`: a single Arc transaction can call `transact` multiple times, and dropped submissions and bridge messages also increment `submissionIndex`.
- Anyone can resubmit a public ciphertext, repeating a commitment across `TransactSubmitted` logs. Match on `(blockNumber, submissionIndex)` to identify the exact copy that executed.
- Sort entries across separate queries or signers by `(blockNumber, submissionIndex)` for canonical execution order.

### `logIndex`

Every `ApsLog` carries `logIndex` as a `0x`-prefixed 32-byte pseudorandom hex string rather than a sequential integer:

- Unique within its block, so `(blockHash, logIndex)` uniquely keys a log and matches between a receipt and a `Logs` query.
- Pseudorandom so gaps never reveal how many hidden logs occurred in the block.
- Never sort a block's logs by `logIndex`; preserve the emission order returned in the response array.

## SDK usage

To recover past transactions, page through `listApsCommitments`, fetch `TransactSubmitted` logs across one broad Arc block range, verify commitments with `privacySector.parseTransactSubmitted`, and decrypt matching ciphertexts with `queryApsTransaction`. See [Reading State and Logs](../getting-started/reading-state-and-logs.md) for the complete recovery script.

```ts
import {
  APS_USDC_ADDRESS_LOCALDEV,
  apsPublicLogsFilter,
  queryApsBlockReceipts,
  queryApsPublicLogs,
  queryApsPublicReceipt,
} from '@circle-fin/arc-privacy'

// 1. Fetch all readable receipts in one finalized block
const blockAnswer = await queryApsBlockReceipts(aps, 10n)
if (blockAnswer !== null) {
  console.log('Receipts:', blockAnswer.receipts.length, 'Grants used:', blockAnswer.grants.length)
}

// 2. Public queries (unauthenticated, no signer needed)
const publicAps = { transport: publicClient }
const head = await publicClient.getBlockNumber()
const publicFilter = apsPublicLogsFilter({
  fromBlock: head > 100n ? head - 100n : 0n,
  toBlock: head,
  emitter: APS_USDC_ADDRESS_LOCALDEV,
  topics: [],
})
const publicLogs = await queryApsPublicLogs(publicAps, publicFilter)

const txCommitment = publicLogs.find((log) => 'Transaction' in log.source)?.source
if (txCommitment && 'Transaction' in txCommitment) {
  // Returns ApsPublicReceipt (no `status` field; SDK already checked wire status === "0x1")
  const publicReceipt = await queryApsPublicReceipt(publicAps, txCommitment.Transaction)
  console.log('Public receipt logs:', publicReceipt?.logs.length)
}
```

## Related pages

- [Reading State and Logs](../getting-started/reading-state-and-logs.md) for practical call and log walkthroughs.
- [Queries and Results SDK Reference](../sdk-reference/queries-and-results.md) for all query helpers, accessors, and types.
- [Protocol Reference](../architecture/protocol-reference.md) for wire encodings, JSON schemas, and RPC error codes.
