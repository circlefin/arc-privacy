# Architecture Overview

The Arc Privacy Sector (APS) runs a private EVM execution environment inside attested hardware enclaves alongside public Arc L1. Every validator pairs its Arc execution client with an APS enclave sidecar so private state transitions stay encrypted on the wire and hidden from the host, while still settling under Arc BFT consensus.

> The APS interface is under active development and can change before the first release.

## Why APS uses attested enclaves

Public blockchains require every validator to inspect transaction inputs and state to reach consensus. APS separates confidentiality from ordering by placing private execution inside AWS Nitro Enclaves:

- Hardware isolation keeps the Master Secret Key (MSK), decrypted transactions, private state, and query plaintexts inside enclave memory. The parent host OS, hypervisor, and node operator cannot read enclave memory.
- Cryptographic attestation binds AWS KMS share decryption to exact enclave image measurements (PCR0, PCR1, PCR2). Only approved enclave code can reconstruct the MSK.
- Deterministic execution inside every validator's enclave guarantees that all validators compute the same APS state root for each Arc block, with no centralized sequencer or off-chain committee deciding state transitions.

## How confidentiality and consensus fit together

Arc L1 handles transaction ordering, gas accounting, and BFT finality. The enclave handles decryption, private EVM execution, access control, and encrypted reads:

1. A client signs an `ApsTransaction` with EIP-712, pads it to a fixed tier size, encrypts it to the enclave's X-Wing public key, and submits the ciphertext to the `PrivacySector` precompile on Arc L1. The SDK helpers in [`@circle-fin/arc-privacy`](../sdk-reference/transactions.md) handle encoding, padding, and sealing.
2. Arc L1 validates the outer transaction, charges gas for the chosen tier, and emits a `TransactSubmitted` log. Cross-sector transfers emit `MessageSent` logs on `MessageBridge`.
3. During block proposal and block import, each validator extracts the committed block's canonical batch of `TransactSubmitted` and `MessageSent` logs and sends it to its local enclave sidecar.
4. The enclave executes the batch against APS state, writes a batch commitment to protocol storage, and commits to the resulting 32-byte APS state root with an HMAC-SHA256 tag over a fresh random nonce and the root. The proposer stamps the tag and nonce into the Arc block header. Every importing validator recomputes the tag from its own root and the header's nonce, and compares the two tags.
5. Once Arc BFT consensus decides the block, the execution client passes the block's commit certificate to the enclave. The enclave verifies the validator set and certificate before committing the block's APS state durably.
6. Clients read finalized private state through HPKE-encrypted queries (`arc_privacySector_privateQuery` or `arc_privacySector_permitQuery`) or read public state through plaintext `arc_privacySector_*` RPC methods.

## System architecture

```mermaid
flowchart TB
    Client["Client / dApp (@circle-fin/arc-privacy)"]

    subgraph ValidatorNode["Arc Validator / RPC Node (Untrusted Host)"]
        RPC["Arc JSON-RPC"]
        EL["Arc L1 Execution (EVM, PrivacySector, GasTiers)"]
        CL["BFT Consensus (Proposal, voting, certificates)"]
        Persist["Host Persistence Store (Chunked snapshots)"]
    end

    subgraph Enclave["Attested Enclave Sidecar (AWS Nitro Enclave)"]
        APS["APS Runtime (Private EVM, AccessPolicy, GrantRegistry, MSK)"]
    end

    KMS["Distributed AWS KMS (Threshold Shamir shares, Nitro attestation)"]

    Client -->|"Sealed tx or private / public query RPC"| RPC
    RPC --> EL
    RPC -->|"Private and public queries"| APS
    CL <-->|"Engine API (build, import, finalize)"| EL
    EL -->|"Canonical block batch and BFT certificate"| APS
    APS -->|"APS state-root commitment"| EL
    APS -->|"Chunked snapshots"| Persist
    Persist -.->|"Boot restore"| APS
    APS <-->|"Hybrid PQ TLS 1.3 / KMS Decrypt"| KMS
```

## Deep-dive pages

Use the four pages in this section to inspect each layer of the protocol:

- [Execution and Finality](execution-and-finality.md): Arc and enclave separation, revert-correct block-batch execution, build versus import sessions, the batch commitment account, state-root commitments, certificate-gated finalization, and host persistence.
- [Encryption and Keys](encryption-and-keys.md): Distributed threshold key ceremony, KMS role separation, signed enclave policy approval, deterministic HKDF keys, the X-Wing HPKE suite, sign-then-seal envelopes, key pinning, and freshness windows.
- [Privacy Model and Pitfalls](privacy-model.md): What APS hides, what remains observable to on-chain watchers and RPC operators, side channels, trust boundaries, and the complete checklist of integration pitfalls.
- [Protocol Reference](protocol-reference.md): Authoritative EIP-712 domains and types, Solidity wire structs, canonical encoding rules, query kinds, `ApsQueryResult` JSON schemas, `arc_privacySector_*` RPC methods, JSON-RPC error codes, and the Token Bridge ABI.
