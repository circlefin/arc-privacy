# AccessPolicy

`AccessPolicy` (`0x3600000000000000000000000000000000000007`) is the on-chain policy registry that controls which contracts can be called on APS, which functions queries can run, and which event logs are disclosed. Every contract on APS is private by default.

## Default-private enrollment model

Deploying a contract grants no access to it. Before callers can reach a contract or read its logs, the `AccessPolicy` owner must enroll its state-holding address.

Key enrollment rules:

- Enroll the state-holding address callers target. For an upgradeable proxy, enroll the proxy address, not its implementation. Libraries and implementations reached only via `DELEGATECALL` do not need enrollment.
- Policy writes succeed on unenrolled targets and stay inert until enrollment takes effect. Stage the complete policy (contract visibility, function policies, `queryable` flags, and event policies) before enrolling so a contract is never enrolled without its rules.
- Enrollment timing differs between transactions and queries. Transactions use an immutable enrollment set loaded from parent state, so an enrollment or unenrollment written in block `N` applies to transaction calls starting in block `N+1`. Live changes to contract visibility or function policy on an already-enrolled target apply immediately to later frames and transactions in block `N`. Queries evaluate enrollment, visibility, and policy at their latest finalized tip, so a query pinned to block `N` observes an enrollment written in block `N` before transactions in `N` did.
- Policy and manager state survive unenrollment. Review them again before re-enrolling a target.

### Always-allowed targets

The enclave call gate skips enrollment and policy checks for four target classes:

1. `AccessPolicy` itself. It is never enrolled, and all its direct query outputs and emitted events are `Public`. Because genesis seeds initial policies directly into storage without emitting events, read current state through view calls instead of replaying logs from block `0`.
2. Active APS precompiles (standard Ethereum precompiles, the PQ precompile at `0x1800...0004`, and `ApsMessenger` at `0x1800...0005`). Each precompile's own caller and static-call checks still apply.
3. Accounts without code (EOAs and empty addresses). Calls pass the gate, while direct `Call` query results stay `Private`.
4. The protocol's `approveMessage` system call (`CALL` from `APS_PROTOCOL_CALLER` `0x3600...0006` into `MessageBridge` `0x3600...0005` with the `approveMessage` selector). This guarantees no enrollment change or `AllPrivate` freeze on `MessageBridge` can break inbound block approval.

### Unenrolled targets on `privacynet` and `localdev`

- On `privacynet`, and on any `localdev` node started with `--deny-unenrolled-targets`, every `CALL` or `STATICCALL` into an unenrolled contract with code reverts with `AccessPolicyDenied()` (`0xc025b49b`) before reading policy. All logs emitted by an unenrolled contract are hidden from everyone, including the transaction signer.
- On a `localdev` node running without `--deny-unenrolled-targets`, calls into unenrolled contracts pass and their logs are visible only to the account that signed the emitting transaction. Public queries and protocol-delivered messages have no user signer, so they never expose logs from unenrolled contracts even in that mode.

## Three visibility layers and the `queryable` flag

`AccessPolicy` governs enrolled targets across three visibility levels plus a per-function `queryable` flag.

### 1. Contract visibility (`ContractVisibility`)

Contract visibility sets the effective level of every function and event on a target before per-selector policies are checked:

| Value | Enum | Effect |
| --- | --- | --- |
| `0` | `ContractVisibility.PerEntry` | Default. Applies each function's and event's stored policy. |
| `1` | `ContractVisibility.AllPublic` | Effective level of every function and event is `Public` (except `GrantRegistry` chain-spec floors). Queries still require the `queryable` flag on every called function. |
| `2` | `ContractVisibility.AllPrivate` | Emergency freeze. Denies every call (including queries and admin calls, except protocol `approveMessage`) with `AccessPolicyDenied()` and hides every log. Stored per-entry policies remain intact for when the target returns to `PerEntry`. |

Because disclosure reads policy at the query's finalized tip, switching a target to `AllPublic` exposes logs it emitted earlier, including logs without topics. Switching to `AllPrivate` hides all of its historical logs on future queries (though previously disclosed logs and receipt outputs cannot be retracted).

### 2. Function visibility (`FunctionVisibility`)

Under `PerEntry`, each 4-byte function selector defaults to `Private` (`0`):

| Value | Enum | Effect |
| --- | --- | --- |
| `0` | `FunctionVisibility.Private` | Default when unset. Denies all callers. Grants cannot override `Private`. |
| `1` | `FunctionVisibility.Public` | Any caller may invoke the function (subject to the contract's Solidity checks). |
| `2` | `FunctionVisibility.Restricted` | The immediate caller must match the selector's subject rule. A nested `Call` query can instead use that caller's grant with independent subject or grant authorization for the original requester. Selectors without a subject rule are denied under `Restricted`. |

Calldata shorter than 4 bytes uses the zero selector (`0x00000000`).

### 3. Event visibility (`EventVisibility`)

Under `PerEntry`, each event signature hash (`topic0`) defaults to `Private` (`0`):

| Value | Enum | Effect |
| --- | --- | --- |
| `0` | `EventVisibility.Private` | Default when unset. Hidden from all requesters, including the transaction signer. Logs without topics are `Private` under `PerEntry`. |
| `1` | `EventVisibility.Public` | Visible to any requester, including unauthenticated public queries (`arc_privacySector_getLogs` and `arc_privacySector_getTransactionReceipt`). |
| `2` | `EventVisibility.Restricted` | Visible only to an address named in the event's subject topics or a grantee with an active grant from a subject. `GrantRegistry` lifecycle events are restricted strictly to the direct grantor and grantee. |

Signing a transaction does not automatically grant access to `Restricted` logs emitted during that transaction. For example, on `localdev`, APS USDC's `mint(recipient, amount)` emits a `Public` `Mint` log and a `Restricted` `Transfer(0x0, recipient, amount)` log. Unless the minter is also `recipient` (or holds a grant from `recipient`), the minter's receipt includes `Mint` and omits `Transfer`.

### 4. The `queryable` flag

Each function policy stores a boolean `queryable` flag alongside its visibility (`false` by default). Every call to `setFunctionPolicies` sets both visibility and `queryable` together.

- Transactions and protocol system calls ignore `queryable`.
- Every query (`Call`, permit `Call`, public `arc_privacySector_call`, and internal grant lookups) checks `queryable` on every `CALL` and `STATICCALL` frame into an enrolled contract, under every `ContractVisibility`, including `AllPublic`.
- If the caller passes the visibility check but `queryable` is `false`, the frame reverts with `AccessPolicyNotQueryable()` (`0x96c3419c`).
- Why it exists: even in `STATICCALL` mode, a write entry point like `transferFrom` can leak private balances or nonces through whether and how it reverts before writing state, and queries are free to repeat.
- Only `view` and `pure` functions (plus `Multicall3.aggregate3`, which holds no state and forwards calls through the gate) are marked queryable by default. Mark a write function queryable only if nothing it does before writing in its own frame depends on private state.

## Subject rules and genesis-enrolled contracts

Subject checks apply to the immediate EVM frame caller. The enclave checks the full 32-byte ABI word so non-canonical encodings never match. The keyless public caller (`0x3600...000c`) never matches any subject rule.

In a top-level `Call` query with a nonzero `grantor` (`runAs`), the enclave verifies the grant first. It then executes with `msg.sender` and `tx.origin` set to `grantor`. The original verified requester stays unchanged.

Grants are not inherited through the call chain. A nested `Restricted` `Call` query frame can instead use an active exact or global grant to its immediate caller. The original requester must also be an actual resource subject or hold an active exact or global grant from any actual subject. Both checks cover the nested frame's actual target and complete calldata at the same pinned height and grant clock. Public queries cannot use nested grants. The immediate caller's direct subject access stays unchanged. Transactions and protocol system calls always enforce the immediate-caller subject check.

### Function subject rules

| Selector | Subject |
| --- | --- |
| `balanceOf(address account)` | `account` |
| `allowance(address owner, address spender)` | `owner` or `spender` |
| `nonces(address owner)` | `owner` |
| `authorizationState(address authorizer, bytes32 nonce)` | `authorizer` |
| `receiveWithAuthorization(address from, address to, ...)` (both overloads) | `to` |
| `transfer(address to, uint256 value)`, `approve(address spender, uint256 value)` | Immediate caller (any caller except `0x3600...000c`) |
| `readGrant(bytes32 key, address grantor, address grantee)` | `grantor` or `grantee` |
| `listIssuedGrantKeys(address grantor, uint256 offset, uint256 limit)` | `grantor` |
| `listReceivedGrantKeys(address grantee, uint256 offset, uint256 limit)` | `grantee` |
| `readGrants(address grantee, bytes32[] grantKeys)` | `grantee` |
| `isDenylisted(address account)` | `account` |
| Permit2 `allowance(address owner, address token, address spender)` | `owner` or `spender` |
| Permit2 `nonceBitmap(address owner, uint256 wordPos)` | `owner` |

### Event subject topics

| Event | Subject topics |
| --- | --- |
| `Transfer(address,address,uint256)` | Topic 1 (`from`), Topic 2 (`to`) |
| `Approval(address,address,uint256)` | Topic 1 (`owner`), Topic 2 (`spender`) |
| `AuthorizationUsed(address,bytes32)` | Topic 1 (`authorizer`) |
| `Denylisted(address)`, `UnDenylisted(address)` | Topic 1 (`account`) |
| Permit2 `Approval`, `NonceInvalidation`, `Permit` | Topic 1 (`owner`), Topic 3 (`spender`) |
| Permit2 `Lockdown`, `UnorderedNonceInvalidation` | Topic 1 (`owner`) |
| GrantRegistry `GrantRegistered`, `GrantUpdated`, `GrantDeactivated` | Topic 2 (`grantor`), Topic 3 (`grantee`); no grants apply |

### Genesis-enrolled contracts

Every APS genesis enrolls six protocol contracts, and `localdev` also enrolls APS USDC:

| Contract | Visibility | Restricted entries | Queryable entries |
| --- | --- | --- | --- |
| `GrantRegistry` | `PerEntry` | Reads (`readGrant`, `listIssuedGrantKeys`, `listReceivedGrantKeys`, `readGrants`) and lifecycle events (`GrantRegistered`, `GrantUpdated`, `GrantDeactivated`) | `view` and `pure` functions |
| `MessageBridge` | `AllPublic` | None | `view` and `pure` functions |
| `ContractFactory` | `AllPublic` | None | `view` and `pure` functions |
| `Denylist` | `PerEntry` | `isDenylisted`, `Denylisted`, `UnDenylisted` | `view` and `pure` functions |
| `Multicall3` | `AllPublic` | None | `view` and `pure` functions plus `aggregate3` |
| `Permit2` | `PerEntry` | `allowance`, `nonceBitmap`, and all Permit2 events | `view` and `pure` functions |
| APS USDC (`localdev` only) | `PerEntry` | `balanceOf`, `allowance`, `nonces`, `authorizationState`; `Transfer`, `Approval`, `AuthorizationUsed` (`Mint`, `Burn`, and `totalSupply` are `Public`) | `view` and `pure` functions |

### Chain-spec privacy floors for `GrantRegistry`

While `GrantRegistry` is enrolled, the enclave enforces a hard floor keeping its four reads (`readGrant`, `listIssuedGrantKeys`, `listReceivedGrantKeys`, `readGrants`) and three lifecycle events (`GrantRegistered`, `GrantUpdated`, `GrantDeactivated`) at `Restricted` or stricter. Setting `ContractVisibility.AllPublic` or a `Public` policy on `GrantRegistry` never makes those entries `Public`. Setting `ContractVisibility.AllPrivate` still freezes them as `Private`, suspending grant lookups and grant management until unfrozen.

## Governance roles

Three roles control `AccessPolicy`:

- Proxy admin: EIP-1967 admin of the `AccessPolicy` proxy. Can upgrade the implementation.
- Owner (`Ownable2Step`, cannot renounce ownership): calls `enroll`, `unenroll`, `setEnrollmentLimit` (default 256 enrolled targets), and `setPolicyManager`.
- Policy manager (`policyManagerOf[target]`): assigned per target by the owner. Calls `setContractVisibility` (accepts multiple targets that share the same manager so related contracts can be frozen atomically in one transaction), `setFunctionPolicies`, `setEventPolicies`, and two-step `transferPolicyManager` / `acceptPolicyManager`.

During protocol-injected system calls (inbound `MessageBridge` deliveries), the enclave executes every frame into `AccessPolicy` as static so no bridge receiver can mutate policies during message delivery.

## Critical hazards and gas rules

### `DELEGATECALL` bypass

The call gate skips `DELEGATECALL` and `CALLCODE` frames because they run in the caller's already-checked context. A contract function that dispatches to other functions of the same contract via self-`DELEGATECALL` (such as OpenZeppelin's `multicall`) reaches `Private`, `Restricted`, and non-queryable functions under its own visibility and `queryable` flag. Under `PerEntry`, keep self-`DELEGATECALL` dispatchers `Private` unless every reachable entry is `Public`, and mark them `queryable` only when every reachable entry is safe to query.

### `Multicall3` grant checks

When a caller batches reads through `Multicall3.aggregate3`, `Multicall3` is the immediate caller of each inner call. Your subject status or personal grant does not replace `Multicall3`'s own authorization. If Alice grants `Multicall3` access to `balanceOf(Alice)`, the original requester must also be Alice or hold a matching grant from Alice. For `allowance(Alice, Carol)`, Alice can authorize `Multicall3` while Carol authorizes the requester. An unrelated requester and an unsigned public query cannot use the grant to `Multicall3`.

The grant record itself remains readable through Multicall3, including through an unsigned public query. Its queryable `aggregate3` lets anyone forward `listReceivedGrantKeys`, `readGrant`, and `readGrants` as Multicall3, the grantee, and receive their results. The records reveal the grantor, resource, block range, expiry, and status. Reading a grant record does not reveal Alice's balance, which still requires both authorizations. The same exposure applies to any shared intermediary with a queryable entry that lets anyone forward these Registry reads and receive their results.

### Denial errors and the EIP-150 1/64 gas-burn cascade

When the call gate denies a frame, the target does not run. The frame reverts with one of two fixed selectors (neither appears in contract ABIs) and consumes all gas forwarded to that frame:

- `AccessPolicyDenied()` (`0xc025b49b`): target is unenrolled, frozen (`AllPrivate`), `Private`, or fails the `Restricted` subject/grant check.
- `AccessPolicyNotQueryable()` (`0x96c3419c`): in a query, the visibility check passed but the function's `queryable` flag is `false`.

Because a denied frame consumes all forwarded gas, only the 1/64 stub retained by EIP-150 remains for the caller. In a 10,000,000-gas `Call` query through `Multicall3.aggregate3`:

- After the first denied entry, about 156,000 gas remains.
- After the second denied entry, about 2,400 gas remains.
- A third denied entry runs the query out of gas even when `allowFailure: true` is set.
- `Low` and `Medium` transactions run out of gas on the second denied entry.

### Policy-read `SLOAD` overhead

Checking enrollment and reading `contractVisibility` charge no transaction gas and do not change storage warmth. Reading a per-selector policy slot is metered in regular transaction gas before the target runs:

| Condition | Gas charged to forwarded frame |
| --- | --- |
| First selector read in a transaction (`AccessPolicy` cold + selector slot cold) | 4,600 (2,500 cold account + 2,100 cold `SLOAD`) |
| Additional cold selector (`AccessPolicy` already warm) | 2,100 |
| Repeated check of the same selector (slot warm) | 100 |

This overhead applies to every `PerEntry` frame in transactions and queries, and to every `AllPublic` frame in queries (to read the `queryable` flag). Gas estimates from Forge, Hardhat, or public Arc do not include it, so add gas headroom when calling `PerEntry` contracts with fixed gas stipends.

In nested `Call` query frames that resolve a subject grant, hashing the complete calldata and executing `GrantRegistry` lookups also consume the frame's forwarded gas. Both authorization checks use the same query state and share the gas forwarded to the nested call. If forwarded gas runs out during either the policy read or a nested grant check, the frame halts out of gas with empty return data rather than returning `AccessPolicyDenied()`.

## SDK usage (`accessPolicy.*`)

Every read helper in `accessPolicy` executes a `Call` query against finalized state. Every write helper sends a private transaction and waits for the APS receipt.

### Reading enrollment and policy state

```ts
import {
  ContractVisibility,
  FunctionVisibility,
  accessPolicy,
} from '@circle-fin/arc-privacy'
import { toEventSelector, toFunctionSelector } from 'viem'

const token = aps.chain.contracts.apsUsdc
if (token === undefined) throw new Error('chain has no genesis APS USDC')

const isEnrolled = await accessPolicy.enrolled(aps, token)
const visibility = await accessPolicy.contractVisibility(aps, token)
// visibility === ContractVisibility.PerEntry

const balanceOfSelector = toFunctionSelector('balanceOf(address)')
const fnPolicy = await accessPolicy.functionPolicy(aps, token, balanceOfSelector)
const isQueryable = await accessPolicy.functionQueryable(aps, token, balanceOfSelector)
// fnPolicy === FunctionVisibility.Restricted, isQueryable === true

const transferTopic = toEventSelector('Transfer(address,address,uint256)')
const evPolicy = await accessPolicy.eventPolicy(aps, token, transferTopic)

const manager = await accessPolicy.policyManagerOf(aps, token)
const totalEnrolled = await accessPolicy.enrolledCount(aps)
```

### Configuring policies and freezing a target

Stage function and event policies as the target's policy manager before enrolling. You can also freeze one or more targets sharing a policy manager atomically with `setContractVisibility`:

```ts
import {
  ApsGasTier,
  ContractVisibility,
  EventVisibility,
  FunctionVisibility,
  accessPolicy,
  queryApsNonce,
} from '@circle-fin/arc-privacy'
import { toEventSelector, toFunctionSelector } from 'viem'

let nonce = await queryApsNonce(asManager)

await accessPolicy.setFunctionPolicies(asManager, {
  target,
  functionSelectors: [toFunctionSelector('balanceOf(address)')],
  visibility: FunctionVisibility.Restricted,
  queryable: true,
  nonce: nonce++,
  gasTier: ApsGasTier.Low,
})

await accessPolicy.setEventPolicies(asManager, {
  target,
  eventSignatureHashes: [toEventSelector('Transfer(address,address,uint256)')],
  visibility: EventVisibility.Restricted,
  nonce: nonce++,
  gasTier: ApsGasTier.Low,
})

// Emergency freeze of one or more targets sharing the same policy manager:
await accessPolicy.setContractVisibility(asManager, {
  targets: [target],
  visibility: ContractVisibility.AllPrivate,
  nonce: nonce++,
  gasTier: ApsGasTier.Low,
})
```

See [Deploying Contracts](../getting-started/deploying-contracts.md) for the full deploy, manager assignment, policy staging, and enrollment walkthrough.

## Related pages

- [GrantRegistry](grant-registry.md) for delegating read access to `Restricted` resources.
- [Reading State and Logs](../getting-started/reading-state-and-logs.md) for practical call and log queries.
- [Contracts and ABIs](../sdk-reference/contracts-and-abis.md) for the full `accessPolicy` SDK reference.
