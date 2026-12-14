# Protocol Reference

This page is the authoritative wire, JSON, and RPC reference for `@circle-fin/arc-privacy` users and custom or non-TypeScript clients.

Non-TypeScript integrators should load protocol constants (precompile address, X-Wing key sizes, HPKE `(info, aad)` labels, and padding marker) from the exported `constants.json` file shipped with the protocol package rather than hardcoding them.

## EIP-712 domain and type strings

Transactions, signed queries, and permits share one EIP-712 domain and are separated by their type hashes:

| Field | Value |
| ----- | ----- |
| `name` | `Arc Privacy Sector` |
| `version` | `1` |
| `chainId` | The Arc network chain ID (`1337` on `localdev`, `5042003` on `privacynet`) |
| `verifyingContract` | `0x18000000000000000000000000000000000000ff` |

Arc and APS share one `chainId` per network. A payload signed with the wrong `chainId` recovers a different signer address without returning a "wrong chain" error.

Exact EIP-712 type strings:

```text
ApsTransaction(uint64 nonce,address to,bytes data,uint64 expiry,uint8 gasTier)
ApsQueryRequest(uint8 kind,bytes query,bytes32 resultKeyHash,uint64 signedAt)
ApsPermit(string[] resources,bytes32 resultKeyHash,uint64 signedAt)
```

Every signed query uses `ApsQueryRequest`, where `kind` is the numeric `ApsQueryKind` and `query` is the single-tuple ABI encoding `abi.encode(<struct of kind>)`.

Signing `kind` prevents cross-kind confusion: two query kinds can share identical `query` bytes (for example, `ApsNonceQuery` and `ApsCodeQuery` both encode a single `address`). Because the EIP-712 signature covers `kind`, a signature for one kind never authorizes another kind with the same bytes.

Because wallets display `ApsQueryRequest.query` as opaque hex, human wallet users cannot verify what an `ApsQueryRequest` reads. Use `ApsQueryRequest` for programmatic and backend signers, and use `ApsPermit` for browser wallets (see [Query Permits](../primitives/query-permits.md)).

## Wire envelopes and canonical encoding

After signing the inner EIP-712 struct, ABI-encode the matching wire struct as a single tuple before HPKE sealing:

```solidity
struct SignedApsTransactionWire {
    ApsTransaction transaction;
    bytes signature; // 65 bytes: r || s || v (v in {27, 28}, low s)
}

struct SignedApsQueryWire {
    ApsQueryRequest request; // the signed struct
    bytes resultPublicKey;   // raw 1,216-byte X-Wing public key matching resultKeyHash
    bytes signature;         // 65 bytes: r || s || v (v in {27, 28}, low s)
}

struct PermitApsQueryWire {
    uint8 kind;            // ApsQueryKind
    bytes query;           // abi.encode(<struct of kind>), not signed
    bytes resultPublicKey; // raw 1,216-byte X-Wing public key matching permit.resultKeyHash
    ApsPermit permit;      // the signed struct
    bytes permitSignature; // 65 bytes: r || s || v (v in {27, 28}, low s)
}
```

The enclave verifies canonical encoding by decoding the payload, re-encoding it, and requiring byte-for-byte equality. For transactions, it removes ISO/IEC 7816-4 padding (`0x80` followed by zero bytes) first, then checks canonical encoding on the unpadded wire.

The enclave rejects:

- Any wire struct or inner query struct encoded as a flat parameter list instead of a single ABI tuple (`abi.encode(struct)`).
- Trailing bytes, non-minimal head offsets, out-of-order dynamic tails, or aliased offsets.
- Any signature parity byte `v` other than `27` or `28` (raw `0`/`1` and EIP-155 values fail).
- Any signature with `s` in the upper half of the secp256k1 curve order.
- A `resultPublicKey` whose `keccak256(resultPublicKey)` does not equal `resultKeyHash`.
- A `Logs` filter with more than 4 topics or with `fromBlock > toBlock`.
- A `Commitments` query with `fromBlock > toBlock`.
- A `kind` outside `0..6`, or `query` bytes that do not canonically decode as a valid struct for that `kind`.

In `@circle-fin/arc-privacy`, [`encodeSignedApsTransaction`](../sdk-reference/transactions.md#encodesignedapstransaction), [`encodeApsQuery`](../sdk-reference/queries-and-results.md#encodeapsquery), [`encodeSignedApsQuery`](../sdk-reference/queries-and-results.md#encodesignedapsquery), and [`encodeApsPermitQuery`](../sdk-reference/permits.md#encodeapspermitquery) normalize `v` and low `s` and produce canonical single-tuple encodings.

## Query kinds and inner ABI structs

| `kind` | Name | Inner ABI struct | Answer variant |
| ------ | ---- | ---------------- | -------------- |
| `0` | `Nonce` | `ApsNonceQuery(address account)` | `Nonce` or `Unauthorized` |
| `1` | `Receipt` (single) | `ApsReceiptQuery(bytes32 commitment)` (exactly 32 bytes) | `TransactionReceipt` |
| `1` | `Receipt` (by block) | `ApsBlockReceiptsQuery(bool byBlock, uint64 blockNumber)` (exactly 64 bytes, `byBlock == true`) | `BlockReceipts` |
| `2` | `Call` | `ApsCallQuery(address to, bytes data, address grantor)` | `Call` or `Unauthorized` |
| `3` | `Logs` | `ApsLogsQuery(uint64 fromBlock, uint64 toBlock, address emitter, bytes32[] topics)` | `Logs` |
| `4` | `Code` | `ApsCodeQuery(address account)` | `Code` |
| `5` | `Commitments` | `ApsCommitmentsQuery(address account, uint64 fromBlock, uint64 toBlock)` | `Commitments` or `Unauthorized` |
| `6` | `Transaction` | `ApsTransactionQuery(bytes encryptedTx)` | `Transaction` |

Both receipt forms use `ApsQueryKind.Receipt` (`1`). A 32-byte body always selects one commitment (including zero and one); a 64-byte body must carry a canonical `byBlock = true` and a `uint64` `blockNumber`. `byBlock = false`, invalid padding, trailing bytes, or any other length is rejected. In the SDK, [`apsQueryBody.blockReceipts(blockNumber)`](../sdk-reference/queries-and-results.md#apsquerybody) inserts `byBlock: true` during encoding and strips it on decode.

For permit resource tags (`APS_PERMIT_RESOURCES`), ordering rules, grant-metadata coverage, and permit validation order, see [Query Permits](../primitives/query-permits.md#resource-mapping-aps_permit_resources).

## `ApsQueryResult` JSON schemas

Every decrypted private or permit query answer is a UTF-8 JSON `ApsQueryResult`: either an object with one variant key or the bare string `"Unauthorized"`.

**Numeric versus hex encoding rules:**

- Existing numeric fields (`Nonce`, `blockNumber`, `submissionIndex`, `block_number`, `submission_index`, `next_block`, `gasSpent`, `stateGasSpent`, `gasRefunded`, `floorGas`, `resource.kind`) serialize as JSON numbers.
- `ApsGrant` constraint fields (`dataFromBlock`, `dataToBlock`, `expiresAt`) serialize as canonical `0x`-prefixed hex quantity strings with no leading zeros (for example `"0x1"`, `"0xffffffffffffffff"`). Parse them with `BigInt`.
- Public RPC log and receipt fields (`blockNumber`, `submissionIndex`) serialize as `0x`-prefixed hex quantity strings.

### All 9 `ApsQueryResult` variants

| Variant | JSON shape |
| ------- | ---------- |
| `TransactionReceipt` | `{ "TransactionReceipt": <ApsTransactionReceipt> }` or `{ "TransactionReceipt": null }` |
| `Nonce` | `{ "Nonce": 7 }` |
| `Call` | `{ "Call": <ApsCallResult> }` |
| `Logs` | `{ "Logs": <ApsLogsResult> }` |
| `Code` | `{ "Code": "0x6080..." }` or `{ "Code": "0x" }` |
| `Unauthorized` | `"Unauthorized"` |
| `Commitments` | `{ "Commitments": <ApsCommitmentPage> }` |
| `Transaction` | `{ "Transaction": "0x..." }` (padded `SignedApsTransactionWire`) or `{ "Transaction": null }` |
| `BlockReceipts` | `{ "BlockReceipts": <ApsBlockReceiptsResult> }` or `{ "BlockReceipts": null }` |

### `ApsCallResult`

```json
{ "Success": "0x01" }
{ "Revert": "0x08c379a0..." }
{ "Halt": "OpcodeNotFound" }
{ "Halt": { "OutOfGas": "Basic" } }
{ "Rejected": { "GasFloorMoreThanGasLimit": { "gas_floor": 12000000, "gas_limit": 10000000 } } }
```

`Halt` reasons and `Rejected` values serialize as a string when the variant has no fields, or as a single-key object when it carries fields.

### `ApsGrant` and `ApsGrantResource`

Shared grant metadata object returned in `Logs`, `Commitments`, and `BlockReceipts`:

```json
{
  "grantor": "0x00000000000000000000000000000000000000a1",
  "resource": {
    "kind": 3,
    "target": "0x0000000000000000000000000000000000000100",
    "selector": "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
  },
  "dataFromBlock": "0x1",
  "dataToBlock": "0x32",
  "expiresAt": "0xffffffffffffffff"
}
```

| Field | Wire format |
| ----- | ----------- |
| `grantor` | 20-byte `0x`-prefixed lowercase hex address |
| `resource.kind` | JSON number (`uint8`, `GrantResourceKind`) |
| `resource.target` | 20-byte `0x`-prefixed lowercase hex address |
| `resource.selector` | 32-byte `0x`-prefixed lowercase hex string |
| `dataFromBlock` | Canonical `0x` hex `uint64` quantity (inclusive first Arc block) |
| `dataToBlock` | Canonical `0x` hex `uint64` quantity (inclusive last Arc block) |
| `expiresAt` | Canonical `0x` hex `uint64` quantity (Unix seconds) |

Every record preserves its original resource, full block range, and expiry without trimming to the query. Metadata adds no read authority.

### `ApsLogsResult` and `ApsLog`

```json
{
  "Matched": {
    "logs": [
      {
        "blockNumber": 3,
        "blockHash": "0x...",
        "source": { "Transaction": "0x..." },
        "submissionIndex": 0,
        "logIndex": "0x...",
        "address": "0x...",
        "topics": ["0x..."],
        "data": "0x..."
      },
      {
        "blockNumber": 3,
        "blockHash": "0x...",
        "source": { "Message": "0x..." },
        "submissionIndex": 1,
        "logIndex": "0x...",
        "address": "0x...",
        "topics": ["0x..."],
        "data": "0x..."
      }
    ],
    "grants": [ /* ApsGrant[] or null */ ]
  }
}
{ "Rejected": "RangeTooWide" }
{ "Rejected": "AnswerTooLarge" }
```

- `source` is `{ "Transaction": commitment }` for a transaction log or `{ "Message": messageId }` for a delivered `MessageBridge` message (`keccak256(abi.encodePacked(sectorId, index))`).
- `logIndex` is a 32-byte pseudorandom hex string unique within the block.
- `grants` is `null` if received-grant enumeration failed, exceeded its 1,024-key raw scan limit, or had to be dropped to fit within the 16 MiB serialized answer cap.
- `RangeTooWide`: signed range exceeds 1,024 blocks. `AnswerTooLarge`: serialized answer exceeds 16 MiB even with `grants: null`.

### `ApsTransactionReceipt` and `ApsReceiptExecutionResult`

```json
{
  "commitment": "0x...",
  "blockNumber": 3,
  "blockHash": "0x...",
  "submissionIndex": 0,
  "from": "0x...",
  "status": "0x1",
  "result": {
    "Success": {
      "reason": "Return",
      "gas": { "gasSpent": 500000, "stateGasSpent": 0, "gasRefunded": 0, "floorGas": 0 },
      "logs": [ /* ApsLog[] */ ],
      "output": { "Call": "0x01" }
    }
  }
}
```

Alternative `result` variants:

```json
{ "Revert": { "gas": { "gasSpent": 500000, "stateGasSpent": 0, "gasRefunded": 0, "floorGas": 0 }, "logs": [], "output": "0x08c379a0..." } }
{ "Halt": { "reason": { "OutOfGas": "Basic" }, "gas": { "gasSpent": 500000, "stateGasSpent": 0, "gasRefunded": 0, "floorGas": 0 }, "logs": [] } }
```

- `status` is `"0x1"` for `Success` and `"0x0"` for `Revert` or `Halt`.
- `gas` is masked: `gasSpent` is the gas limit Arc charged for the submission (recorded in `TransactSubmitted`), and `stateGasSpent`, `gasRefunded`, and `floorGas` are always `0`.
- `Revert` and `Halt` always carry `logs: []`, and `Halt` omits `output`.

### `ApsBlockReceiptsResult`

For an unfinalized height above the enclave's finalized tip, the outer variant is `{ "BlockReceipts": null }`. For a finalized height:

```json
{
  "Matched": {
    "receipts": [ /* ApsTransactionReceipt[] in submissionIndex order */ ],
    "grants": [ /* ApsGrant[] used to authorize returned receipts; [] if none */ ]
  }
}
{ "Rejected": "AnswerTooLarge" }
```

- A `TransactionReceipt` grant (kind `2`, target `address(0)`, selector `keccak256("arc.aps.receipt.range.v1")`, exported as `RECEIPT_RANGE_SELECTOR`) authorizes all of the grantor's receipts within its block range.
- `grants` is always a required array (never `null`), deduplicated and sorted by Registry key, containing only the grants that decided the returned receipts themselves (not embedded logs). A receipt is decided by the first grant that covers it in the order global, exact receipt, receipt-range, and a grant that decides no returned receipt is not listed, even when it covers one.
- The complete outer JSON answer is capped at 16 MiB (`MAX_BLOCK_RECEIPTS_ANSWER_BYTES`). A larger answer returns `{ "Rejected": "AnswerTooLarge" }` with no partial receipts.

### `ApsCommitmentPage`

```json
{
  "entries": [
    { "block_number": 3, "commitment": "0x...", "submission_index": 0 }
  ],
  "next_block": 4,
  "grants": []
}
```

- Entry fields and `next_block` use `snake_case`.
- Pages never split a block and stop after the block that reaches 1,024 entries (or at `toBlock` clamped to the finalized tip).
- `grants` is always required: `[]` for own history, or at most two effective `ApsGrant` records (`CommitmentHistory` and `Global`) for another account's history.

## RPC methods, precompile, and public query rules

| Entry point | Parameters | Returns |
| ----------- | ---------- | ------- |
| `arc_privacySector_getPublicKey` | none | 1,216-byte enclave X-Wing public key (`0x` hex) |
| `arc_privacySector_privateQuery` | `[encryptedQuery: Hex]` | Sealed `ApsQueryResult` (`0x` hex) |
| `arc_privacySector_permitQuery` | `[encryptedQuery: Hex]` | Sealed `ApsQueryResult` (`0x` hex) |
| `arc_privacySector_call` | `[{ to, data }, block?]` | Return data (`0x` hex) |
| `arc_privacySector_getLogs` | `[{ fromBlock, toBlock, address?, topics? }]` | `Public` logs (JSON array) |
| `arc_privacySector_getCode` | `[address, block?]` | Runtime bytecode (`0x` hex, or `"0x"` if none) |
| `arc_privacySector_getTransactionReceipt` | `[commitment]` | Public receipt JSON object, or `null` |
| `PrivacySector.transact` | `(Ciphertext encryptedPayload, uint8 gasTier)` where `struct Ciphertext { bytes ciphertext; }` (ABI signature `transact((bytes),uint8)`) | `bytes32 commitment` (`keccak256(ciphertext)`) |
| `GasTiers.gasTierLimit` | `(uint8 gasTier)` | `uint64 limit` |
| `GasTiers.gasTierPayloadSize` | `(uint8 gasTier)` | `uint32 size` |

`GasTiers` (`0x360000000000000000000000000000000000000b`, readable via `gasTiers.getLimits` and `gasTiers.getPayloadSizes`) defines the active tier limits and padded payload sizes. Every sealed transaction ciphertext must have exact length `payloadSize + 1,136` bytes. For default tier limits, payload sizes, and padding rules, see [Gas Tiers and Padding](../primitives/gas-tiers-and-padding.md#default-tier-settings).

### Exact rules for public RPC methods

- Block parameter (`call`, `getCode`): optional block tag must be `"latest"`, `"safe"`, or `"finalized"`. All three name the enclave's latest finalized tip. Any block number or other tag returns `-32602` (`block must be latest, safe, or finalized`).
- `arc_privacySector_call`: runs from the public caller (`0x360000000000000000000000000000000000000c`) as both `msg.sender` and `tx.origin`, with every frame static and a 10,000,000 gas limit. Accepts `data` or `input` (or both if equal); rejects calldata over 1 MiB. Third and fourth parameters (state/block overrides) must be omitted, `null`, or empty, or the node returns `-32602`. At the top level, the call gate admits only queryable `Public` entries (`AccessPolicyDenied()` `0xc025b49b` on `Restricted`, `AccessPolicyNotQueryable()` `0x96c3419c` on non-queryable). Public queries cannot use nested grants. A nested frame retains its immediate caller's direct subject access. Reverts return error `3`; halts and EVM rejections return `-32000`.
- `arc_privacySector_getLogs`: `fromBlock` and `toBlock` are required `0x`-prefixed hex quantities. Caps are 1,024 blocks (counted as sent), 4 topics, and 16 MiB serialized logs. Rejects `toBlock` past the node's head or the enclave's finalized tip with `-32602` (never silently clamps). `address` takes a single address (absent matches any), `topics` takes up to 4 single topics or `null` (no OR arrays; a log must have at least as many topics as the filter). Raw `arc_privacySector_getLogs` matches zero `address` and zero topics exactly (as in `eth_getLogs`), whereas the SDK helper [`queryApsPublicLogs`](../sdk-reference/queries-and-results.md#queryapspubliclogs) rejects a zero `emitter` before sending (use [`apsPublicLogsFilter`](../sdk-reference/queries-and-results.md#apspubliclogsfilter) to convert a private filter). Returns only `Public` logs with hex quantities for `blockNumber` and `submissionIndex`, 32-byte `logIndex`, and `source` (`Transaction` or `Message`); no `transactionHash`, `transactionIndex`, or `removed`.
- `arc_privacySector_getCode`: returns runtime bytecode at the finalized tip for any address without `AccessPolicy` gating.
- `arc_privacySector_getTransactionReceipt`: returns a receipt only for a finalized `Success` transaction that emitted at least one `Public` log; returns `null` for every other case (unknown, pending, rejected, reverted, halted, no `Public` logs, or block past node head). `null` is not a pending signal. Raw JSON-RPC always includes `"status": "0x1"` along with `commitment`, `blockNumber` (hex), `blockHash`, `submissionIndex` (hex), and non-empty `logs`. The SDK's [`queryApsPublicReceipt`](../sdk-reference/queries-and-results.md#queryapspublicreceipt) validates `status === '0x1'` and returns `ApsPublicReceipt` without a `status` field (converting `blockNumber` and `submissionIndex` to numbers). Standard Ethereum receipt formatters (viem/ethers) do not fit this shape because `logIndex` is 32-byte hex and eth fields like `transactionHash` and `from` are absent.

### Example `curl` calls

```sh
# Private query (sealed SignedApsQueryWire)
curl -s "$ARC_RPC" -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"arc_privacySector_privateQuery","params":["0x..."]}'
# {"jsonrpc":"2.0","id":1,"result":"0x..."}

# Public call: APS USDC totalSupply() on localdev (0x3600...0000)
curl -s "$ARC_RPC" -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"arc_privacySector_call","params":[{"to":"0x3600000000000000000000000000000000000000","data":"0x18160ddd"}]}'
# {"jsonrpc":"2.0","id":1,"result":"0x..."}

# Public logs over blocks 1..1024 (end at or below eth_blockNumber on a young chain)
curl -s "$ARC_RPC" -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"arc_privacySector_getLogs","params":[{"fromBlock":"0x1","toBlock":"0x400","address":"0x3600000000000000000000000000000000000000"}]}'

# Public runtime code
curl -s "$ARC_RPC" -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"arc_privacySector_getCode","params":["0x3600000000000000000000000000000000000000"]}'

# Public transaction receipt
curl -s "$ARC_RPC" -X POST -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"arc_privacySector_getTransactionReceipt","params":["0x..."]}'
```

## JSON-RPC error codes

| Code | Message | Cause |
| ---- | ------- | ----- |
| `-32602` | `privacy sector request is invalid` | Private or permit query fails decryption, canonical decoding, `kind` check (`0..6`), signer recovery, `signedAt` freshness (`[-90s, +30s]`), permit resource/lifetime checks, `Logs` topic count (`> 4`), or `fromBlock > toBlock` on `Logs`/`Commitments`. Also returned when an older enclave does not support a query kind yet. |
| `-32602` | `query is too large` | Sealed query ciphertext exceeds 1 MiB (`MAX_ENCRYPTED_QUERY_LEN`). |
| `-32602` | `call data is too large` | `arc_privacySector_call` calldata exceeds 1 MiB. |
| `-32602` | `log filter names <n> topics, more than the 4 an EVM log can carry` | `arc_privacySector_getLogs` filter has more than 4 topics. |
| `-32602` | `block range is reversed: fromBlock <from> is after toBlock <to>` | `arc_privacySector_getLogs` has `fromBlock > toBlock`. |
| `-32602` | `block range spans <n> blocks, more than the 1024 a log query scans` | `arc_privacySector_getLogs` range exceeds 1,024 blocks as sent. |
| `-32602` | `block range extends beyond current head block: requested <toBlock>, head <head>` | `arc_privacySector_getLogs` `toBlock` is past the node's head. |
| `-32602` | `block range extends beyond the enclave's finalized tip` | `arc_privacySector_getLogs` `toBlock` is past the enclave's finalized tip (which can trail the node's head). |
| `-32602` | `block must be latest, safe, or finalized` | `arc_privacySector_call` or `arc_privacySector_getCode` names any block other than `latest`, `safe`, or `finalized`. |
| `-32602` | `state and block overrides are not supported` | `arc_privacySector_call` carries a non-empty state or block override. |
| `-32602` | `Invalid params` | Public request has an unexpected field, missing required field, wrong type, non-hex block number, or non-32-byte commitment. |
| `-32602` | `privacy sector answer is too large` | Public `getLogs` answer exceeds 16 MiB, or any response exceeds the node's 64 MiB gRPC decode cap. |
| `3` | `execution reverted` or `execution reverted: <reason>` | `arc_privacySector_call` reverted. Revert bytes are in `error.data`; Solidity `Error(string)` and `Panic(uint256)` append `: <reason>`. |
| `-32000` | `execution halted: <reason>` or `call rejected: <reason>` | `arc_privacySector_call` halted (for example `opcode not found` or `out of gas`) or was refused by the EVM. |
| `-32005` | `privacy sector service unavailable` | Enclave sidecar is unreachable. |
| `-32005` | `privacy sector enclave awaits a restore` | Enclave has not finished restoring its state yet. |
| `-32006` | `privacy sector service overloaded` | Enclave sidecar is shedding load. |
| `-32007` | `privacy sector request timed out` | Enclave timed out or the node's gRPC request deadline expired. |
| `-32601` | `privacy sector enclave does not serve this method` | Enclave release does not serve the requested method (such as `permitQuery` on an older enclave). |
| `-32601` | `Method not found` | Node has `arc_privacySector` RPC disabled or predates the method. |
| `-32603` | `privacy sector request failed` | Any other internal failure. |

**Sealed non-error responses:** Missing receipts (`{ "TransactionReceipt": null }`, `{ "BlockReceipts": null }`), missing transactions (`{ "Transaction": null }`), missing grants (`"Unauthorized"`), and private `Logs` / `BlockReceipts` rejections (`RangeTooWide`, `AnswerTooLarge`) are normal sealed `ApsQueryResult` answers, not JSON-RPC errors. Public `arc_privacySector_getTransactionReceipt` likewise returns `null` rather than an error.

**SDK helpers and viem retry caveats:** `@circle-fin/arc-privacy` exports these codes as [`APS_RPC_ERROR_CODES`](../sdk-reference/crypto-rpc-and-errors.md#aps_rpc_error_codes) along with [`apsRpcErrorCode`](../sdk-reference/crypto-rpc-and-errors.md#rpc-error-inspection-helpers) and [`apsRpcRevertData`](../sdk-reference/crypto-rpc-and-errors.md#rpc-error-inspection-helpers). The Arc node itself retries signed and permit queries while its enclave is unreachable or overloaded, and forwards each public request once. Retry `-32005`, `-32006`, and `-32007` with backoff (always signing a fresh `ApsQueryRequest` if the window may expire). A `-32007` on a signed `Logs` query can come from many matching logs you cannot read, and the same query repeats that scan, so narrow its range or filter on a grantor's address before you send it again. Viem transports automatically retry `-32005` and `-32603` up to 3 times, and `-32007` too from viem 2.56.6, and a `custom()` transport over an EIP-1193 provider also retries unrecognized codes such as `3` (reverts). Pass `retryCount: 0` on your viem transport if you want full control over retries.

## Token Bridge ABI and `zeroFeeQuote`

The Token Bridge (`contracts.tokenBridge` on an `ApsChain`: `arcService`, `apsService`, `tokenId`) moves tokens between Arc and APS via `crossChainTransfer` (see [Bridging USDC](../getting-started/bridging-usdc.md) and [`tokenBridge`](../sdk-reference/contracts-and-abis.md#tokenbridge-namespace-and-zerofeequote)). Before calling `crossChainTransfer`, the sender must grant an ERC-20 `approve(tokenManager, amount)` allowance on that sector's token to the sector's `TokenManager` (resolved via `resolveTokenManager(tokenId)`).

```solidity
function crossChainTransfer(
    bytes32 tokenId,
    uint256 amount,
    uint32 destinationDomain,
    bytes destinationAddress,
    bytes32 destinationCaller,
    uint32 minFinalityThreshold,
    (bytes signedQuote, address refundAddress) claim,
    bool autoExecuteHookData,
    bytes hookData
) payable;
```

Default arguments set by the SDK helpers:

| Argument | Value |
| -------- | ----- |
| `destinationDomain` | `APS_SECTOR_ID` (`2`) for shield (Arc to APS), `ARC_SECTOR_ID` (`1`) for unshield (APS to Arc) |
| `destinationAddress` | 20-byte recipient address (zero address rejected) |
| `destinationCaller` | `bytes32(0)` (any caller may deliver) |
| `minFinalityThreshold` | `2000` |
| `claim.signedQuote` | `zeroFeeQuote()` by default |
| `claim.refundAddress` | Caller's refund address, or `address(0)` |
| `autoExecuteHookData` | `false` |
| `hookData` | Empty (`0x`) |

### `zeroFeeQuote` binary layout

A signed quote is the version byte `0x01` concatenated with the single-tuple ABI encoding of `SignedQuote` (which prepends the 32-byte `0x00...0020` tuple offset word before the struct head):

```text
0x01 || abi.encode(SignedQuote(
    QuoteItem[] items,      // QuoteItem = (string quoteType, bytes32 quoteArgsHash, uint256 amount)
    uint256 expiry,
    address feeToken,
    uint256 nonce,
    bytes signature
))
```

The PrivacySector fee service accepts only a quote whose total fee and `feeToken` are zero and skips signature verification. [`zeroFeeQuote()`](../sdk-reference/contracts-and-abis.md#zerofeequote) encodes `items = []`, `expiry = 0`, `feeToken = address(0)`, `nonce = 0`, and 65 zero bytes for `signature`.

With `zeroFeeQuote()`, an unshield `SignedApsTransactionWire` is **1,312 bytes**, which exceeds the default `Low` tier payload capacity of 1,279 bytes (1,280 minus the `0x80` marker byte). Always submit unshields on `Medium` or `High` tier.

### Delivery events and `messageStatus`

When the destination service delivers tokens, it emits:

```solidity
event TransferDelivered(
    bytes32 indexed tokenId,
    address indexed transferRecipient,
    uint32 sourceDomain,
    uint256 amount,
    bytes32 hookDataHash
);
```

For an unshield, watch `TransferDelivered` on Arc's `arcService` (`sourceDomain == APS_SECTOR_ID`). For a shield, APS records no transaction receipt for a protocol delivery; inspect the recipient's balance with a `Call` query or check `MessageBridge.messageStatus(messageId)` on APS using the `messageId` from Arc's `MessageSent` log (see [Message and Token Bridge](../primitives/message-and-token-bridge.md) for status values and retry rules).

## Related pages

- [Encryption and Keys](encryption-and-keys.md) for X-Wing HPKE parameters, domain labels, and key pinning.
- [Execution and Finality](execution-and-finality.md) for block-batch execution and certificate-gated finality.
- [Privacy Model and Pitfalls](privacy-model.md) for metadata boundaries and integration pitfalls.
- [SDK Reference](../sdk-reference/README.md) for TypeScript helpers that produce these wire and RPC payloads.
