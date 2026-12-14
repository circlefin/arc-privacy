# Privacy Model and Pitfalls

APS hides private transaction inputs, account state, nonces, and non-public logs from on-chain observers and relaying RPC nodes. It does not hide every piece of network or on-chain metadata. This page maps what stays private versus what remains observable, explains side channels and trust boundaries, and collects the full checklist of integration pitfalls.

## What stays private versus what is observable

| Information | Hidden from public observers? | Hidden from relaying RPC node? | Notes |
| ----------- | ----------------------------- | ------------------------------ | ----- |
| APS signer, target contract, calldata, and private nonce | Yes | Yes (if enclave key is pinned or RPC is trusted) | Sealed inside HPKE `SignedApsTransactionWire`. |
| Private contract storage and balances | Yes | Yes | Held inside enclave memory and encrypted behind `AccessPolicy`. |
| Exact transaction calldata length (within a tier) | Yes | Yes | ISO/IEC 7816-4 padded to the gas tier's fixed payload size. |
| `Private` and `Restricted` logs (to unauthorized accounts) | Yes | Yes | Filtered per requester by `AccessPolicy` and `GrantRegistry`; `logIndex` is pseudorandom HMAC-SHA256. |
| Arc carrier EOA, chosen gas tier, submission time, ciphertext commitment | No | No | Published in the Arc `TransactSubmitted` log. |
| Cross-sector bridge amounts and recipients | No | No | `MessageSent` and `TransferDelivered` are public on Arc. |
| Contract runtime bytecode and `immutable` values | No | No | Readable via `arc_privacySector_getCode` and `Code` queries. |
| Private query and answer ciphertext lengths | N/A | No | Queries and answers (except non-null `Transaction` answers) are not padded. |
| Public queries (`call`, `getLogs`, `getCode`, `getTransactionReceipt`) | N/A | No | Plaintext and unsigned over JSON-RPC. |

## Metadata and side-channel boundaries

### On-chain Arc metadata and relayers

Submitting a private transaction calls `PrivacySector.transact({ ciphertext }, gasTier)` on Arc L1. That Arc transaction publishes:

- The outer Arc `msg.sender` (the carrier EOA paying Arc gas)
- The selected `gasTier` (`Low`, `Medium`, or `High`), which reveals the payload size bucket
- The block timestamp and submission position
- The `ciphertext` and its indexed `commitment` (`keccak256(ciphertext)`) in `TransactSubmitted`

If you submit `transact` from the same EOA that signs the inner `ApsTransaction`, on-chain observers can link your public Arc activity to the timing and tier of your APS transactions. Submit `transact` through a separate carrier EOA or a relayer so your Arc address is not reused as your APS signer.

Cross-sector transfers through `MessageBridge` and the Token Bridge also publish amounts, token IDs, and recipient addresses on Arc (`MessageSent` for shields, `TransferDelivered` for unshields). See [Message and Token Bridge](../primitives/message-and-token-bridge.md).

### Log commitment linkage and transaction read-back

Every `ApsLog` carries a `source`:

- `{ "Transaction": commitment }` names the emitting transaction's `keccak256(ciphertext)`. Anyone authorized to read that log (including the other subject of a `Restricted` event, or anyone reading a `Public` event) can look up `commitment` in Arc `TransactSubmitted` logs and learn the carrier EOA, gas tier, and submission index.
- Logs emitted by the same transaction share the same `source.Transaction` commitment. A reader who sees both a `Restricted` log naming an account and a `Public` log with the same commitment learns that the account's transaction emitted the `Public` log.
- `{ "Message": messageId }` links to the public Arc `MessageSent` and APS `MessageReceived` events, exposing the Arc sender, target, and payload.

When reading a transaction back with [`queryApsTransaction`](../sdk-reference/queries-and-results.md#queryapstransaction), the client must supply the original `encryptedTx` bytes from Arc's `TransactSubmitted` log. Calling `eth_getLogs` for one commitment (`topics[1]`) or for the single block from a `Commitments` entry tells the Arc RPC node which commitments belong to you. Keep the ciphertexts you seal locally, query a trusted node, or fetch all `TransactSubmitted` logs across a broad block range and filter locally.

### Unpadded query and answer lengths

Only transaction ciphertexts are padded to fixed tier sizes. Private queries and their sealed `ApsQueryResult` answers are not padded, so a relaying RPC node observes their exact ciphertext length (1,136 bytes of HPKE overhead plus plaintext JSON length). From ciphertext length alone, the RPC node can infer:

- Short fixed-length answers such as `"Unauthorized"`, `{ "TransactionReceipt": null }`, `{ "Transaction": null }`, `{ "BlockReceipts": null }`, `{ "Logs": { "Rejected": "RangeTooWide" } }`, and `{ "Logs": { "Rejected": "AnswerTooLarge" } }`.
- Approximate number of returned logs in `Logs`, receipts in `BlockReceipts`, and entries in `Commitments`.
- Whether relevant grant metadata was returned in `Logs`, `Commitments`, or `BlockReceipts` (and roughly how many grants), even when `logs` or `entries` is empty.
- Approximate bytecode size on a private `Code` query, which can identify which contract the wallet checked (every account without code returns the same `0x`).
- The gas tier of a non-null `Transaction` answer, because the enclave returns the padded wire unchanged (matching the tier's payload size), whereas `null` has a short fixed length.

### Unauthenticated base-mode HPKE responses

Query answers use RFC 9180 HPKE base mode sealed to the query's `resultPublicKey`. Base mode does not authenticate the enclave and does not bind the answer to a specific request in its AAD:

- For signed queries (`arc_privacySector_privateQuery`), generating a fresh random result key pair per query (`generateResultKeyPair`) stops a malicious RPC from replaying an answer from a different query.
- For permit queries (`arc_privacySector_permitQuery`), every query in a permit session shares the permit's `resultPublicKey`. A malicious RPC node that knows `aps_public_key` cannot read the query, but it could replay an older encrypted answer from the same permit session (or, if `resultPublicKey` leaks outside the sealed request, encrypt a forged JSON answer to it). In `@circle-fin/arc-privacy`, query helpers validate the expected `ApsQueryResult` variant and cross-check returned fields such as commitment and block alignment where possible.

### Public contract bytecode and `immutable` values

Contract code is not private on APS. `AccessPolicy` does not gate `Code` queries or `arc_privacySector_getCode`, and any deployed contract can inspect bytecode via `EXTCODECOPY`. Anyone can read the runtime bytecode, `immutable` values, and function selectors of any contract on APS. Never place secrets in contract bytecode or `immutable` variables.

### Gas and timing side channels

- Masked receipt gas: private receipts mask real EVM execution gas (`gasSpent` reports the tier limit charged on Arc and logged in `TransactSubmitted`; `stateGasSpent`, `gasRefunded`, and `floorGas` are always `0`). `Call` queries return no gas and no logs.
- Response timing: looking up a receipt for an executed transaction takes longer to answer `null` than an unknown commitment, and filtering a receipt's logs takes longer as the transaction emits more hidden logs. A signed `Logs` or `BlockReceipts` query also takes longer as its range holds more matching logs or receipts that the requester cannot read, because the enclave looks for a grant for each of them. Public and private receipt queries, and signed `Logs` and `BlockReceipts` queries, can therefore leak timing hints about whether a finalized commitment executed and roughly how much hidden activity a transaction or block range produced.

### Unsigned `getPublicKey` and public query trust boundary

- `arc_privacySector_getPublicKey` is unsigned. Pin the ceremony's published `aps_public_key` in [`defineApsChain`](../sdk-reference/setup-and-wallets.md#defineapschain) so the SDK throws `EnclavePublicKeyMismatchError` if an RPC node substitutes another key.
- Public queries (`arc_privacySector_call`, `arc_privacySector_getLogs`, `arc_privacySector_getCode`, `arc_privacySector_getTransactionReceipt`) are neither signed nor encrypted. The RPC node sees every parameter and can modify the plaintext answer even if you pinned `aps_public_key`. Use a private query or a trusted RPC node whenever you need integrity or request privacy.

## Common pitfalls

Review this checklist before going live with an APS integration.

### Encoding and signing

- The EIP-712 `chainId` must match the target Arc network. A wrong `chainId` silently recovers a different signer address without returning an error. Use a built-in chain (`apsLocaldev`, `apsPrivacynet`) or [`defineApsChain`](../sdk-reference/setup-and-wallets.md#defineapschain).
- Signed requests are single-tuple ABI-encoded, whereas decrypted private answers are JSON (`ApsQueryResult`) with JSON numbers for `blockNumber`, `submissionIndex`, `block_number`, `submission_index`, `next_block`, and `Nonce` (and hex strings for `ApsGrant` constraint fields). Public methods (`arc_privacySector_getLogs`, `arc_privacySector_getTransactionReceipt`) return plain JSON with `0x` hex quantities for `blockNumber` and `submissionIndex`.

### Transactions and retries

- `PrivacySector.transact` succeeds on Arc and returns a commitment even if the enclave later drops or rejects the private transaction. Always poll the receipt after finality with [`waitForApsTransactionReceipt`](../sdk-reference/queries-and-results.md#waitforapstransactionreceipt). Rejected or dropped transactions produce no receipt.
- Submit `transact` from a separate carrier EOA or relayer instead of reusing your APS signer (see [On-chain Arc metadata and relayers](#on-chain-arc-metadata-and-relayers)).
- Pad every transaction to `GasTiers.gasTierPayloadSize(gasTier)` before sealing. `sealApsTransaction` uses cached sizes in `aps.payloadSizes`, which can go stale after a governance update; call `aps.payloadSizes.refresh()` if `transact` reverts with a length mismatch. Wrong ciphertext length reverts `transact` without using your nonce; right length with invalid padding still pays tier gas, is discarded by the enclave, and leaves no receipt.
- Private nonces are separate from Arc nonces (`eth_getTransactionCount`). Read yours with [`queryApsNonce`](../sdk-reference/queries-and-results.md#queryapsnonce). Every executed transaction (including `Revert` and `Halt`) increments your private nonce; a dropped or rejected transaction does not.
- Do not query `eth_getLogs` for a single commitment or single block on an untrusted RPC node (see [Log commitment linkage and transaction read-back](#log-commitment-linkage-and-transaction-read-back)).
- Because `TransactSubmitted` publishes the ciphertext on Arc, any third party can resubmit it. A copy can still execute until `expiry` even after earlier copies were rejected (for example, after an earlier nonce lands). Signing a replacement with the same nonce guarantees at most one executes, but does not cancel the original until one of them executes or `expiry` passes (see [Transactions and Receipts](../getting-started/transactions-and-receipts.md)).

### Contracts and AccessPolicy

- Deploy contracts only through `ContractFactory` (`0x360000000000000000000000000000000000000a`); the enclave rejects transactions to `address(0)` with no receipt. Only owner-approved deployers may deploy (`CallerIsNotDeployer()`). A contract that calls `ContractFactory` inside its constructor or post-deploy call needs its predicted deterministic address approved first (`DeploymentFailed()` or `PostDeployCallFailed(index)`). `msg.sender` is `ContractFactory` during the constructor and `*AndMultiCall` calls. Any `BALANCE` or `SELFBALANCE` opcode halts with `OpcodeNotFound` (see [ContractFactory and APS EVM](../primitives/contract-factory-and-evm.md)).
- On APS, every address from `0x1800000000000000000000000000000000000000` to `0x18000000000000000000000000000000000000ff` holds runtime code `0xef`, so `Code` and `arc_privacySector_getCode` return `0xef`. Only the PQ precompile (`0x1800...0004`) and `ApsMessenger` (`0x1800...0005`) execute there. Calling any other address in the range fails and burns forwarded gas, or reverts with `AccessPolicyDenied()` where unenrolled targets are denied.
- On `privacynet` (and on `localdev` when unenrolled targets are denied), a newly deployed contract cannot be called until `AccessPolicy` enrolls it. Calls revert with `AccessPolicyDenied()`, and its logs are hidden from everyone, including the signer. Only the `AccessPolicy` owner can enroll contracts.
- `AccessPolicy` checks the immediate caller on `Restricted` functions. Your subject status or personal grant does not replace an intermediary's authorization. A nested `Call` query can use a matching grant to an intermediary such as `Multicall3` only when the original requester is also a resource subject or holds a matching grant from any actual subject. Both checks cover the nested call's actual target and complete calldata at the same pinned height and grant clock. Public queries cannot use nested grants. The immediate caller's direct subject access stays unchanged. See [AccessPolicy](../primitives/access-policy.md#multicall3-grant-checks).
- If a shared intermediary lets anyone forward Registry reads through a queryable entry and receive their results, its received grant records become readable. Multicall3's queryable `aggregate3` lets anyone, including an unsigned public query, forward `listReceivedGrantKeys`, `readGrant`, and `readGrants` as Multicall3, the grantee. The records reveal the grantor, resource, block range, expiry, and status. The record does not reveal the balance. Reading Alice's balance through an intermediary still requires both authorizations.
- A private `Call` or public `arc_privacySector_call` runs only functions marked queryable on enrolled contracts (typically `view` and `pure`). You cannot preview writes such as `transfer` or `transferFrom`: the call reverts with `AccessPolicyNotQueryable()` before the function runs. Send the transaction and inspect its receipt instead.
- A `Call` query through a nonzero `grantor` runs as the grantor at the top level, and `tx.origin` stays set to the grantor across every nested call. The original verified requester stays unchanged for nested grant checks. Grants are not inherited through the call chain. A contract that authorizes reads by `tx.origin` answers the grantee as if the grantor called directly. Do not authorize reads by `tx.origin`.
- `arc_privacySector_call` sets `msg.sender` and `tx.origin` to the public caller (`0x360000000000000000000000000000000000000c`). `Restricted` functions such as `balanceOf` deny it with `AccessPolicyDenied()`. Use a signed `Call` to read your own balance. Any `Public` view that inspects `msg.sender` answers for the public caller, and non-queryable functions revert with `AccessPolicyNotQueryable()`.
- Never store secrets in contract bytecode or `immutable` variables (see [Public contract bytecode and `immutable` values](#public-contract-bytecode-and-immutable-values)).

### Queries and logs

- In a signed or permit `Logs` query, a zero `emitter` or zero topic acts as a wildcard, so a private `Logs` query cannot filter for exact zero values (such as mints from `address(0)`). In `arc_privacySector_getLogs` (as in `eth_getLogs`), zero matches only zero, so the same filter can return different results. Use [`apsPublicLogsFilter`](../sdk-reference/queries-and-results.md#apspubliclogsfilter) when converting a private filter for public queries.
- An `ApsLog`'s `logIndex` is a pseudorandom 32-byte hex string, not a sequential position. Key logs by `(blockHash, logIndex)` and never sort a block's logs by `logIndex`; keep the emission order returned by the enclave.
- `submissionIndex` counts entries in the Arc block's canonical APS batch (`TransactSubmitted` and `MessageSent` logs combined), not Arc transactions. Do not look up an Arc transaction by `(blockHash, submissionIndex)`. Find it using the commitment in `source.Transaction`, and when duplicate ciphertexts appear in the same block, match on `(blockNumber, submissionIndex)` to identify the copy that actually executed.
- A `TransactionReceipt` or `BlockReceipts` answer filters its `logs` array using the current `AccessPolicy` event policies. A receipt omits `Restricted` events (such as a mint's `Transfer`) when the reader is neither a subject nor a grantee of a subject, even if a grant authorizes reading the receipt itself.

### Grants and permits

- Grant block ranges (`dataFromBlock`, `dataToBlock`) use inclusive Arc block numbers, not Unix timestamps. Nonce and call queries are checked against the latest finalized block number (so they stop working once the chain passes `dataToBlock`), while receipts, transactions, and commitment entries are checked against the block they finalized in. `expiresAt` is checked against both the enclave wall clock and the latest finalized block timestamp; a grant expires as soon as either clock reaches `expiresAt`, so a grant can expire between two consecutive queries.
- While `GrantRegistry` is enrolled in `AccessPolicy`, chain-spec rules keep its four reads (`readGrant`, `listIssuedGrantKeys`, `listReceivedGrantKeys`, `readGrants`) and three lifecycle events (`GrantRegistered`, `GrantUpdated`, `GrantDeactivated`) `Restricted` or stricter regardless of `AccessPolicy` settings. Neither `AllPublic` nor a `Public` policy makes them public. A global grant lets its grantee call all four reads as the grantor (revealing every grant that party issued or received); a `ContractCallResult` grant opens only the single read it names; `EventLog`, `AccountNonce`, `TransactionReceipt`, `CommitmentHistory`, `SignedTransaction`, and `AccountTransactions` grants open none of them. Lifecycle events reach only the grantor and grantee, never through a global grant.

## Related pages

- [Encryption and Keys](encryption-and-keys.md) for HPKE parameters, key pinning, and freshness windows.
- [Execution and Finality](execution-and-finality.md) for block-batch execution and host trust boundaries.
- [Protocol Reference](protocol-reference.md) for canonical encoding, JSON schemas, and RPC error codes.
- [AccessPolicy](../primitives/access-policy.md) and [GrantRegistry](../primitives/grant-registry.md) for enrollment, visibility, and delegated read rules.
