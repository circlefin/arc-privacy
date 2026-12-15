# Arc Privacy Sector (APS)

The Arc Privacy Sector (APS) is a private EVM execution environment built alongside Arc L1. It runs inside attested hardware enclaves so smart contract calls, state, and logs stay encrypted on the wire and hidden from the public chain, while still anchoring every state transition to Arc consensus.

> The APS interface is under active development and can change before the first release.

## What APS does

On public Arc L1, every transaction's sender, target, calldata, state changes, and logs are visible to anyone reading the chain. APS adds a second EVM state tree with opt-in privacy:

- Private transactions are signed with EIP-712, padded to fixed sizes, encrypted to the enclave's post-quantum hybrid public key (X-Wing), and submitted through the `PrivacySector` precompile on Arc L1.
- Validators execute the same batch of private transactions deterministically inside their enclaves and commit an APS state-root commitment into each Arc block header.
- Contract access and log visibility are private by default through `AccessPolicy`. Accounts can selectively delegate read access through `GrantRegistry` or authorize browser-wallet read sessions through Query Permits.
- Public state and public events remain readable without keys or encryption through dedicated public JSON-RPC endpoints.
- Assets and messages move between public Arc and private APS through `MessageBridge` and the Token Bridge.

## How it works at a glance

```mermaid
flowchart LR
    Client["Client / dApp (@circle-fin/arc-privacy)"]
    ArcL1["Arc L1 (PrivacySector precompile & GasTiers)"]
    Enclave["APS Enclave (Private EVM, AccessPolicy, GrantRegistry)"]

    Client -->|"1. Sign, pad, HPKE-seal tx -> transact()"| ArcL1
    ArcL1 -->|"2. Committed block batch"| Enclave
    Enclave -->|"3. APS state-root commitment in block header"| ArcL1
    Client -->|"4. Encrypted query or public RPC"| Enclave
    Enclave -->|"5. Encrypted answer (or public JSON)"| Client
```

1. Your application uses `@circle-fin/arc-privacy` to fetch the enclave's X-Wing public key and the gas-tier payload sizes.
2. To write state, the SDK signs an `ApsTransaction`, pads it to the chosen gas tier's exact payload size, seals it with HPKE, and sends it to `PrivacySector.transact` on Arc L1. The outer Arc account pays gas for the tier; the inner APS signer needs no Arc balance.
3. Every validator feeds the committed Arc block's `TransactSubmitted` and `MessageSent` logs into its enclave, computes the next APS state root, and verifies the encrypted root in the Arc block header.
4. Once consensus finalizes the block, clients read private state, receipts, logs, and history through encrypted queries (`arc_privacySector_privateQuery` or `arc_privacySector_permitQuery`), or read public state through unauthenticated `arc_privacySector_*` RPC methods.

## Next steps

Start with [Setup and Context](getting-started/setup-and-context.md) to install `@circle-fin/arc-privacy`, configure a chain and enclave key, and send your first private transaction.

For reference material and deeper topics, browse the sidebar or jump straight to a section:

- [SDK Function Directory](sdk-reference/README.md)
- [APS Primitives](primitives/README.md)
- [Encryption and Architecture](architecture/README.md)
