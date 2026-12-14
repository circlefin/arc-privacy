# APS Primitives Overview

The Arc Privacy Sector (APS) runs a private EVM alongside Arc L1. A small set of protocol contracts and enclave rules work together to hide private activity while keeping public hooks for consensus, compliance, and bridging.

## How the primitives fit together

Each primitive handles one part of the APS lifecycle:

- [AccessPolicy](access-policy.md) enforces default-private access control for contract calls and event logs. A contract with code is unreachable until enrolled, and every function and event defaults to `Private`.
- [GrantRegistry](grant-registry.md) lets a subject delegate revocable read access to another account for `Restricted` logs, nonces, calls, receipts, commitment history, and transaction plaintexts.
- [Query Permits](query-permits.md) give browser frontends a 30-minute read session from one wallet prompt, without exposing opaque hex query payloads or registering an explorer key as a grantee.
- [Gas Tiers and Padding](gas-tiers-and-padding.md) bundle each transaction's gas limit and padded payload size into three fixed buckets (`Low`, `Medium`, `High`) so observers cannot tell call types apart from gas use or ciphertext length.
- [ContractFactory and APS EVM](contract-factory-and-evm.md) replace top-level `CREATE` with permissioned, caller-namespaced `CREATE2` deployments and define how the APS EVM differs from Arc L1.
- [Denylist and Compliance](denylist-and-compliance.md) enforce an APS-local denylist before transaction execution and document privacy rules for APS USDC and `Permit2`.
- [Message and Token Bridge](message-and-token-bridge.md) connect Arc L1 (`ARC_SECTOR_ID = 1`) and APS (`APS_SECTOR_ID = 2`) for arbitrary messages and USDC shielding and unshielding.
- [Queries and History](queries-and-history.md) define finalized-tip reads across private and public queries, commitment history pagination, transaction decryption recovery, and block-level receipts.

```mermaid
flowchart TB
    User["Wallet / dApp (@circle-fin/arc-privacy)"]

    subgraph Arc["Arc L1 (Public)"]
        PS["PrivacySector (0x1800..00ff)"]
        GT["GasTiers (0x3600..000b)"]
        ArcBridge["MessageBridge (0x3600..0005)"]
    end

    subgraph APS["APS Enclave (Private EVM)"]
        DL["Denylist (0x3600..0009)"]
        AP["AccessPolicy (0x3600..0007)"]
        GR["GrantRegistry (0x3600..0008)"]
        CF["ContractFactory (0x3600..000a)"]
        ApsBridge["MessageBridge (0x3600..0005)"]
        Apps["Enrolled Contracts (APS USDC, Permit2, dApps)"]
    end

    User -->|"transact(ciphertext, tier)"| PS
    PS -->|"read limit & payload size"| GT
    PS -->|"TransactSubmitted batch"| DL
    DL -->|"clean signer & target"| AP
    AP -->|"call gate & log filter"| Apps
    AP -->|"deploy"| CF
    User -->|"privateQuery / permitQuery"| AP
    AP <-->|"read grants"| GR
    ArcBridge <-->|"ApsMessenger (0x1800..0005)"| ApsBridge
```

## Canonical key addresses

Protocol contracts sit at fixed addresses across Arc and APS because the enclave reads them only at those addresses. The `@circle-fin/arc-privacy` package exports these addresses as constants and binds them into built-in chains (`apsLocaldev`, `apsPrivacynet`).

| Address | Name | Sector | Purpose |
| --- | --- | --- | --- |
| `0x000000000022D473030F116dDEE9F6B43aC78BA3` | `Permit2` | Arc and APS | Canonical Permit2. Predeployed in every APS genesis and enrolled `PerEntry` in `AccessPolicy`. |
| `0x18000000000000000000000000000000000000ff` | `PrivacySector` | Arc | Stateful precompile (`transact`) that checks tier payload length, charges tier gas, and emits `TransactSubmitted`. Also the EIP-712 `verifyingContract`. |
| `0x1800000000000000000000000000000000000005` | `ApsMessenger` | Arc and APS | Shared cross-sector message transport precompile called only by `MessageBridge`. |
| `0x3600000000000000000000000000000000000000` | APS USDC | APS (`localdev` only) | Private USDC (`FiatTokenV2_2` behind `FiatTokenProxy`), predeployed on `localdev` only. Shares Arc USDC's address and EIP-712 domain on `localdev`; other networks deploy APS USDC after genesis at a separate address. |
| `0x3600000000000000000000000000000000000005` | `MessageBridge` | Arc and APS | Pure Solidity cross-sector bridge (`sendMessage`, `approveMessage`, `receiveMessage`, `messageStatus`). Enrolled `AllPublic` on APS. |
| `0x3600000000000000000000000000000000000007` | `AccessPolicy` | APS | Contract, function, and event visibility registry and `queryable` flags. Always callable; all its events and direct query outputs are `Public`. |
| `0x3600000000000000000000000000000000000008` | `GrantRegistry` | APS | Subject-issued revocable read grants for `Restricted` data. Predeployed and enrolled `PerEntry` in `AccessPolicy`. |
| `0x3600000000000000000000000000000000000009` | `Denylist` | APS | Independent APS denylist predeploy checked before execution for both the recovered signer and transaction target `to`. Enrolled `PerEntry`. |
| `0x360000000000000000000000000000000000000a` | `ContractFactory` | APS | Permissioned `CREATE2` contract deployer with caller-namespaced salts. Enrolled `AllPublic`. |
| `0x360000000000000000000000000000000000000b` | `GasTiers` | Arc | Holds per-tier gas limits and padded payload sizes read by `PrivacySector.transact`. |
| `0x360000000000000000000000000000000000000c` | Public caller | APS | Keyless system address used as `msg.sender` and `tx.origin` for `arc_privacySector_call`. Holds no code and never matches any `Restricted` subject rule. |
| `0xcA11bde05977b3631167028862bE2a173976CA11` | `Multicall3` | Arc and APS | Canonical Multicall3. Predeployed in every APS genesis and enrolled `AllPublic` with `aggregate3` marked queryable. `getEthBalance` halts on APS because `BALANCE` is disabled. |

Inbound Arc-to-APS bridge deliveries also use the keyless system address `0x3600000000000000000000000000000000000006` (`APS_PROTOCOL_CALLER`) as `msg.sender` when invoking `MessageBridge.approveMessage` and `MessageBridge.receiveMessage`.

## Reserved APS precompile range

Inside APS, the entire address range from `0x1800000000000000000000000000000000000000` through `0x18000000000000000000000000000000000000ff` is reserved in genesis with placeholder bytecode `0xef` (which is an invalid EVM opcode):

- Active APS precompiles in this range are limited to the post-quantum verification precompile (`0x1800000000000000000000000000000000000004`) and `ApsMessenger` (`0x1800000000000000000000000000000000000005`). Standard Ethereum precompiles (`0x01` through the active Ethereum precompile set) remain available.
- Calling any other address in the `0x1800...0000` to `0x1800...00ff` range (such as an Arc-only precompile that APS does not run) fails and burns all forwarded gas. When unenrolled targets are denied, `AccessPolicy` rejects those calls first with `AccessPolicyDenied()` because they hold code (`0xef`) and are neither active precompiles nor enrolled contracts.
- Reading code for any address in this range via `queryApsCode` or `arc_privacySector_getCode` returns `0xef`.
- Address `0x18000000000000000000000000000000000000fe` is reserved as the APS batch commitment account. No code executes there; before sealing any non-empty block batch or any block with a due system transaction, the enclave writes the Keccak-256 commitment of the block's batch (parent hash, block number, timestamp, system-tx status, and batch entries) into storage slot `0`. Only an empty batch with no due system transaction skips the write.

## Next steps

- Start with [AccessPolicy](access-policy.md) to understand how APS gates every call and event log.
- See [Setup and Context](../getting-started/setup-and-context.md) for configuring `@circle-fin/arc-privacy` against a network.
- See [Architecture Overview](../architecture/README.md) for the cryptographic and consensus layers underneath these primitives.
