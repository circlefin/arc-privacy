# Execution and Finality

APS anchors every private state transition to an Arc L1 block. This page describes how Arc L1 and the enclave stay separate, how block batches execute without revert bugs, how validators verify APS state-root commitments, how BFT certificates gate finalization, and how the host persists enclave snapshots.

## Arc L1 and enclave separation

Arc L1 and APS share one network chain ID (for example `1337` on `localdev` and `5042003` on `privacynet`) and the same 20-byte Ethereum address format, so the same EOA key can sign on both sectors. Their execution environments and state trees are completely separate:

- APS maintains its own accounts, contract storage, bytecode, and private nonces. An account's Arc nonce (`eth_getTransactionCount`) is independent of its APS nonce (read with [`queryApsNonce`](../sdk-reference/queries-and-results.md#queryapsnonce)).
- APS transactions run with `value = 0` and `gas_price = 0` inside the enclave. Gas is paid on Arc L1 when submitting to the `PrivacySector` precompile, so the inner APS signer needs no Arc balance (see [Gas Tiers and Padding](../primitives/gas-tiers-and-padding.md)).
- The parent host is untrusted for confidentiality and integrity. The host is trusted only for availability: a malicious host can withhold traffic, stall local execution, or drop local snapshots, but it cannot read enclave memory or forge a valid APS state transition.

## Revert-correct block-batch execution

The `PrivacySector` precompile (`0x18000000000000000000000000000000000000ff`) and `ApsMessenger` precompile (`0x1800000000000000000000000000000000000005`) perform no inline network or enclave I/O during Arc EVM execution. Instead, they validate public inputs and emit canonical EVM logs:

- `PrivacySector.transact({ ciphertext }, gasTier)` checks the tier gas limit and exact padded ciphertext length against `GasTiers`, charges the tier gas, and emits `TransactSubmitted`.
- `MessageBridge` calls `ApsMessenger`, which emits `MessageSent` for Arc-to-APS cross-sector messages.

Because both precompiles emit standard EVM logs, any call frame that reverts on Arc drops its logs automatically. Reverted Arc transactions never enter APS.

After executing all transactions in an Arc block, the node derives one canonical whole-block batch from the committed receipts: the union of all `TransactSubmitted` logs from `PrivacySector` and all `MessageSent` logs from `MessageBridge`, strictly in block transaction order and log order. Each entry's 0-based position in this canonical batch is its `submissionIndex` (see [Queries and History](../primitives/queries-and-history.md)).

Inside the enclave, every validator processes the same batch in the same order:

- If a private transaction decrypts and decodes validly, and passes expiry, target, denylist, nonce, and intrinsic/floor gas checks, the enclave executes it in the APS EVM (`Success`, `Revert`, or `Halt`), increments the signer's private nonce, and records its receipt.
- If a private transaction fails decryption, padding, canonical decoding, or pre-execution validation (for example, expired, target is `address(0)`, denylisted signer or target, wrong nonce, or gas limit below intrinsic/floor gas), the enclave skips it without failing the batch or invalidating the Arc block. No receipt, log, or commitment history entry is saved for a skipped or refused transaction, and the signer's private nonce does not advance.

## Proposal build versus block import

Block building and block validation use separate enclave sessions so abandoned proposals never pollute finalized state:

```mermaid
sequenceDiagram
    participant BFT as BFT Consensus
    participant Arc as Arc L1 Execution
    participant APS as APS Enclave

    Note over Arc,APS: 1. Proposal build (proposer only)
    Arc->>Arc: Execute Arc txs and derive whole-block batch
    Arc->>APS: ApplyBlockBatch (disposable build session)
    APS-->>Arc: APS state-root commitment
    Arc->>Arc: Stamp commitment in Arc block header

    Note over Arc,APS: 2. Block import (every validator, including proposer)
    Arc->>Arc: Execute imported block and derive same batch
    Arc->>APS: ApplyBlockBatch (RLP header + batch, committable session)
    APS-->>Arc: Verification of header's APS state-root commitment
    Arc->>BFT: Block valid (or invalid on root mismatch)

    Note over BFT,APS: 3. Certificate-gated finalization
    BFT->>Arc: Decide block with commit certificate
    Arc->>APS: FinalizeBlock (signing validator set, commit certificate)
    APS->>APS: Verify validator set & certificate, commit session durably
```

- During proposal build, the proposer executes the candidate block, derives the whole-block batch, and calls `ApplyBlockBatch` in a disposable build session. The enclave returns the APS state-root commitment, which the proposer stamps into the Arc header before sealing the block. If the payload job is polled again or rebuilt, each attempt runs in a fresh disposable build session.
- During block import, every validator (including the proposer re-importing its own block) executes the imported block, derives the same batch, and calls `ApplyBlockBatch` with the RLP block header and batch in a committable session keyed by the block hash. Batch application is idempotent per session: re-sending the same batch to the same session returns the same result without duplicate effects.
- Failure handling separates invalid blocks from local faults:
  - A mismatch between the enclave's computed APS state root and the header's state-root commitment is deterministic evidence that the block is invalid. The validator rejects the block.
  - An enclave availability failure, timeout, or internal error is a local fault, not evidence that the block is invalid. The node must not convert a local enclave outage into an invalid vote; it stops advancing until its local enclave can complete the operation.

## Batch commitment account

Arc block headers commit to the APS state root, and importers verify that root. Without binding the batch inputs into APS state, two different batches could produce the same state root, such as independent transactions in swapped order or a batch containing a rejected transaction compared with an empty batch. An untrusted host could exploit that equivalence to test whether a private transaction was rejected (for example, probing a sender's nonce).

Before sealing a block's state root, the enclave computes a Keccak-256 batch commitment over:

1. Parent block hash
2. Block number
3. Block timestamp
4. System-transaction success bit
5. All canonical batch entries in order

The enclave writes this 32-byte commitment into storage slot 0 of the reserved protocol account `0x18000000000000000000000000000000000000fe` (an APS-only account that runs no code). Because all inputs are already public on Arc, storing the hash reveals no private data, while forcing every distinct nonempty batch to produce a distinct APS state root even when every entry in the batch is skipped or rejected.

The enclave skips this storage write only when the batch has zero entries and no APS-to-Arc system transaction was due from the committed parent. Such an empty block preserves the parent's private state root and existing slot 0 commitment. When a system transaction is due, its signer nonce advances on both success and revert, so the commitment write still runs.

## APS state-root commitment in Arc headers

Each Arc block header carries `aps_state_root_commitment` as a fixed 64-byte field. The field holds a commitment to the APS state root, not a ciphertext. Nothing in the header decrypts to the root.

| Segment | Length | Contents |
| ------- | ------ | -------- |
| Tag | 32 bytes | HMAC-SHA256 tag over `nonce \|\| state_root` |
| Nonce | 32 bytes | Fresh random bytes from the proposer's enclave RNG |

The enclave derives the 32-byte `StateRootKey` from the MSK with HKDF-SHA256 (see [Encryption and Keys](encryption-and-keys.md)). The tag is `HMAC-SHA256(StateRootKey, nonce || state_root)`, where `state_root` is the 32-byte APS Merkle state root. Only the proposer draws a nonce, when it builds the block.

Importing validators verify the header as follows:

1. The importer's enclave executes the block batch and computes the local 32-byte APS state root.
2. It computes the HMAC-SHA256 tag over the header's nonce and the local state root, with the same `StateRootKey`.
3. It compares that tag with the header's tag in constant time. A mismatch makes the block invalid.

An all-zero `aps_state_root_commitment` field is always rejected when `PrivacySector` is active, and a non-zero field is always rejected when `PrivacySector` is inactive. A fresh random nonce on every `PrivacySector` block makes sure that two consecutive blocks with identical private state publish different commitments in their headers.

## BFT certificate-gated finalization

Candidate proposals and build attempts never become durable APS state. Only a block decided by Arc BFT consensus commits.

When the execution client receives a forkchoice update for a finalized block `h`:

1. It reads the active validator set that signed block `h` from the validator registry on canonical block `h - 1`.
2. It sends `FinalizeBlock` to the enclave with the signing validator set and BFT commit certificate (the RLP block header already arrived during import `ApplyBlockBatch`).
3. Inside the enclave, `FinalizeBlock` checks that the signing validator set matches either the trusted genesis validator set hash (for block 1, authenticated by the signed enclave policy) or the parent header's `next_block_validator_set_hash` (for height `h > 1`).
4. The enclave verifies the BFT commit certificate signatures against that validator set.
5. Only after verification succeeds does the enclave atomically commit the block's import session to finalized APS state, update its finalized tip, and make the block's receipts, logs, nonces, and state visible to queries.

All APS queries (private, permit, and public) read strictly from the enclave's latest finalized block. Proposals and pending blocks are never visible to queries (see [`waitForApsTransactionReceipt`](../sdk-reference/queries-and-results.md#waitforapstransactionreceipt) and [Queries and History](../primitives/queries-and-history.md)).

## Host persistence and restore lifecycle

AWS Nitro Enclaves hold all state in memory and have no local disk. Every enclave restart wipes in-memory state, so the execution node persists compacted snapshots on the host disk:

- Snapshot streaming: after committed blocks, the enclave streams compacted state snapshots in chunks to the execution node. The host stores each chunk durably under its data directory, staging and committing each chunk before indexing it so the index only points to complete files. Retention keeps the newest snapshot heights and reclaims older blobs in the background.
- Boot-gated restore: when a node starts on a chain that schedules `PrivacySector`, startup fails if the host persistence store cannot open. Before launch, the node restores stored snapshots into the enclave. Once `PrivacySector` is active at the execution layer head, startup requires both the restore and tip alignment with the enclave to succeed.
- Tip alignment: during startup alignment, if the restored enclave tip trails the execution layer head within the configured unwind bound, the execution layer unwinds to the enclave tip and replays forward. If the enclave tip is ahead of the execution layer head, the enclave reverts to match the execution layer head. If the enclave restarts while the node is running, a restore supervisor restores it from host storage. When alignment requires an unwind, the node exits non-zero so its process supervisor restarts it into the startup sync path.
- Query history: finalized receipts, logs, and commitment histories live in the enclave store with the blocks that finalized them. A snapshot carries them, so a restored enclave answers queries about older blocks.

> Version 0 persistence envelopes are unencrypted and unauthenticated, and are for testing and development only. Anyone with access to the host disk can read v0 snapshot chunks, and the envelope format does not detect tampered chunks.

## Related pages

- [Encryption and Keys](encryption-and-keys.md) for key derivation, `StateRootKey`, and signed enclave policy approval.
- [Privacy Model and Pitfalls](privacy-model.md) for side channels, trust boundaries, and integration pitfalls.
- [Protocol Reference](protocol-reference.md) for wire encodings, JSON schemas, and RPC error codes.
- [Queries and History](../primitives/queries-and-history.md) for the finalized-tip read model and `submissionIndex`.
