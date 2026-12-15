# GrantRegistry

`GrantRegistry` (`0x3600000000000000000000000000000000000008`) lets an account delegate revocable read access to its `Restricted` APS data to another account. It is designed for custodial services, indexers, and authorized third-party readers that sign queries with their own key.

## Core properties

- Read-only delegation: a grant never confers write authority and cannot submit or sign transactions on the grantor's behalf.
- Respects `AccessPolicy`: a grant only authorizes `Restricted` resources where the grantor is an actual subject. It never exposes `Private` resources or `GrantRegistry` lifecycle events (`GrantRegistered`, `GrantUpdated`, `GrantDeactivated`).
- Single-transaction activation: the grantor registers and activates a grant in one private transaction without grantee participation. Because any grantor can name any grantee, unsolicited grants can appear in a grantee's received list. Either party can deactivate a grant.
- Browser apps should not use grants: for non-custodial web apps and explorers, use [Query Permits](query-permits.md) instead of registering an explorer or session key as a grantee.

## Resource kinds (`GrantResourceKind`)

Every exact grant specifies a `GrantResource` (`{ kind, target, selector }`). Zero fields are literal and never act as wildcards, except where the table specifies a zero address or zero hash as the canonical field value.

| Ordinal | `GrantResourceKind` | Canonical `target` | Canonical `selector` | What it covers |
| --- | --- | --- | --- | --- |
| `0` | `AccountNonce` | Grantor's own address | `zeroHash` | Reading the grantor's private nonce (`queryApsNonce(aps, grantor)`). |
| `1` | `ContractCallResult` | Target contract address | `keccak256(fullCalldata)` | Running one exact read-only call as the grantor (`runAs: grantor`). A nested `Call` frame from the grantee contract also requires the original requester's subject or matching grant authorization. `selector` is the Keccak-256 hash of the complete ABI calldata, not the 4-byte function selector. |
| `2` | `TransactionReceipt` | `zeroAddress` | Transaction `commitment`, or `RECEIPT_RANGE_SELECTOR` | Either one receipt by its `commitment`, or (with `RECEIPT_RANGE_SELECTOR`) every receipt signed by the grantor in the grant's block range. |
| `3` | `EventLog` | Emitting contract address | Event signature hash (`topic0`) | `Restricted` logs matching `(target, topic0)` where the grantor is a subject. |
| `4` | `Global` | `zeroAddress` | `zeroHash` | Registered only via `registerGlobalGrant`. Covers every supported `Restricted` resource where the grantor is a subject (excluding Registry lifecycle events). |
| `5` | `CommitmentHistory` | Grantor's own address | `zeroHash` | Paging through the grantor's commitment history (`queryApsCommitments`). |
| `6` | `SignedTransaction` | `zeroAddress` | Transaction `commitment` | Decrypting one transaction ciphertext signed by the grantor (`queryApsTransaction`). |
| `7` | `AccountTransactions` | Grantor's own address | `zeroHash` | Decrypting any transaction ciphertext signed by the grantor within the grant's block range. |

`RECEIPT_RANGE_SELECTOR` is exported by `@circle-fin/arc-privacy` and equals `keccak256("arc.aps.receipt.range.v1")` (`0x45da98ee0ebfef2e6eed98dbb12759ab7753ae571579bc56affe4421f6edce4f`). Every other `TransactionReceipt` selector, including `zeroHash`, matches a single commitment literally.

### Non-overlapping scopes

Resource kinds do not imply each other:

- A `TransactionReceipt` grant (exact or receipt-range) does not authorize embedded `Restricted` logs inside the receipt. Each log is filtered independently as an `EventLog` resource.
- A `TransactionReceipt` grant does not authorize reading the transaction plaintext (`SignedTransaction` / `AccountTransactions`) or listing the grantor's history (`CommitmentHistory`).
- A `CommitmentHistory` grant lists commitments without decrypting their plaintexts or receipts. An `AccountTransactions` grant decrypts plaintexts without listing commitments. To share both, register both grants over the same block range.
- A `SignedTransaction` or `AccountTransactions` grant reveals everything the grantor signed: `to`, `data`, `nonce`, `expiry`, `gasTier`, and `signature`.
- An `EventLog` grant reveals each disclosed transaction log's `commitment` (in `source.Transaction`), which links to the public Arc `TransactSubmitted` log even for transactions sent by the grantor's counterparties.
- The `GrantRegistry` owner can enable new resource kinds in future protocol releases with `registerResourceKind(kind)`. Check support with `grantRegistry.isResourceKindRegistered(aps, kind)`.

## Exact vs global grants, keys, and lifecycle

### Deterministic keys

Exact grants and global grants use separate domain separators and deterministic keys:

- Exact grant key: `keccak256(abi.encode(GRANT_DOMAIN, resource.kind, grantor, grantee, resource.target, resource.selector))` where `GRANT_DOMAIN = keccak256("arc.aps.grant.v1")`.
- Global grant key: `keccak256(abi.encode(GLOBAL_GRANT_DOMAIN, grantor, grantee))` where `GLOBAL_GRANT_DOMAIN = keccak256("arc.aps.grant.global.v1")`.

Keys exclude mutable constraints (`dataFromBlock`, `dataToBlock`, `expiresAt`). There is one key per `(grantor, grantee, resource)` and at most one global grant per `(grantor, grantee)` pair. Compute keys through `grantRegistry.grantKey` and `grantRegistry.globalGrantKey`.

### Constraints and dual-clock expiry

Every grant carries `GrantConstraints`:

- `dataFromBlock` and `dataToBlock`: inclusive Arc block numbers (`uint64`; pass `MAX_UINT64` for an unbounded upper bound). For `AccountNonce` and `ContractCallResult`, the enclave compares the latest finalized block number against this range, so those grants stop working once the chain passes `dataToBlock`. For `EventLog`, `TransactionReceipt`, `CommitmentHistory`, `SignedTransaction`, and `AccountTransactions`, the enclave checks the log's emitting block or the transaction's finalized inclusion block.
- `expiresAt`: Unix timestamp in seconds (`uint64`). `registerGrant`, `registerGlobalGrant`, and `updateGrant` reject any `expiresAt` not in the future. At query time, the enclave checks `expiresAt` against both its own wall clock and the timestamp of the pinned finalized block. If either clock has reached `expiresAt`, the grant is expired. Neither a slow enclave clock nor a stalled chain can extend a grant.

### Updates, reactivation, and deactivation

- Registering a key that already exists reverts with `GrantAlreadyRegistered()`, even if the existing grant is expired or deactivated.
- Call `updateGrant(key, constraints)` as the grantor to replace constraints and set `status` back to `GrantStatus.Active`. Updating reactivates an expired grant or a grant previously deactivated by the grantee, keeping the same key.
- Either the grantor or the grantee can call `deactivateGrant(key)`. Deactivation sets `status` to `GrantStatus.Deactivated` without changing stored constraints or deleting the record. A second deactivation reverts with `GrantInactive()`.
- Issued and received grant key sets are append-only: expiration, updates, and deactivation never remove a key from `listIssuedGrantKeys` or `listReceivedGrantKeys`.

## Implicit grant resolution and metadata

Requesters never pass grant keys to authorize queries:

- For `Logs`, `Receipt`, `BlockReceipts`, and `Transaction`, the enclave identifies each candidate's subjects and derives the possible global, exact, and receipt-range keys. At the pinned finalized snapshot, it calls `readGrants` as the requester, which returns the records of the keys that exist, and checks those records itself. The first record that authorizes a candidate decides it, with every subject's global grant checked before any exact or receipt-range grant.
- For `Nonce`, `Commitments`, and `Call`, the requester names the grantor (`account` or `grantor` / `runAs`). If no effective grant matches, the enclave returns `"Unauthorized"` (the SDK throws `ApsUnauthorizedError`).

For a nested `Restricted` `Call` frame that uses the immediate caller's grant, the original requester must also be an actual resource subject or hold a valid exact or global grant. That grant can come from any actual subject, independently of the subject that authorized the immediate caller. Both checks cover the same actual target and complete calldata at the same pinned height and grant clock. Both authorization checks use the same query state and share the gas forwarded to the nested call. The original requester stays unchanged when a nonzero top-level `grantor` changes the EVM caller. Grants are not inherited through ancestors. Public queries cannot use nested grants, and the immediate caller's direct subject access stays unchanged.

### `ApsGrant` metadata in query answers

Three query answers include `ApsGrant` metadata describing active, verified grants evaluated at the same pinned snapshot and query clock:

```ts
type ApsGrant = {
  grantor: `0x${string}`
  resource: {
    kind: number
    target: `0x${string}`
    selector: `0x${string}`
  }
  dataFromBlock: `0x${string}` // hex uint64 quantity, parse with BigInt()
  dataToBlock: `0x${string}`   // hex uint64 quantity, parse with BigInt()
  expiresAt: `0x${string}`     // hex uint64 quantity, parse with BigInt()
}
```

Each record preserves its original resource (a global grant keeps `kind: 4`, `target: zeroAddress`, `selector: zeroHash`) and its full original block range and expiry without trimming to the query window. Metadata adds no read authority.

| Query | What `grants` contains |
| --- | --- |
| `Logs` (`Matched.grants`) | Relevant active `EventLog` and `Global` grants matching the filter's `emitter` and `topics[0]` (block range and other topics do not narrow metadata). Returns `grants: []` if the first topic names a Registry lifecycle event. May return `grants: null` on fallback (see below). |
| `BlockReceipts` (`Matched.grants`) | The grants that decided the returned receipts (exact receipt, receipt-range, or global), each listed once and sorted by Registry key. A receipt is decided by the first grant that covers it in the order global, exact receipt, receipt-range. Excludes grants used only for embedded logs. Always an array (`[]` when only own receipts or no receipts returned). |
| `Commitments` (`page.grants`) | For own history, `[]` with no Registry reads. For another account, at most 2 effective grants (the exact `CommitmentHistory` grant and/or the `Global` grant), present even if `entries` is empty or ranges are disjoint. |

### Batched grant reads and the `grants: null` fallback

- `Logs` reads the derived keys of the candidates among each 64 matching logs of a block together, one `readGrants` call per 256 keys. A receipt reads the keys of all the logs it embeds together, and `BlockReceipts` reads the keys of the receipts at its height, then of the logs embedded in the receipts the requester can read. Once a record decides a candidate, the query keeps it and decides later candidates that it authorizes without another call. A `Logs` scan reads any other record again in each later group of logs that derives its key. A requester that has received no grant makes no `readGrants` call. Logs and receipts that the requester cannot read never cause a rejection: `Rejected: "AnswerTooLarge"` means only that the serialized answer exceeds 16 MiB. They can still make a query slow: a `Logs` range with many matching logs the requester cannot read can outlast the node's request timeout and fail with `-32007`. Narrow the range or filter on a grantor's address instead of retrying the same query. A viem transport retries `-32007` up to 3 times by default from viem 2.56.6, so set its `retryCount` to `0` to avoid running the same scan again.
- `Logs` metadata runs after log authorization. The enclave enumerates the requester's received keys with `listReceivedGrantKeys` in pages of 64 and scans at most 1,024 raw keys, which also bounds the keys whose records it reads for metadata. With a concrete nonzero `emitter` and nonzero `topics[0]`, the enclave compares keys locally and reads only matching `EventLog` and `Global` keys, through `readGrants`, skipping records that already decided a returned log. If received-key enumeration is denied, fails to decode, or exceeds 1,024 raw keys (including expired, deactivated, or unsolicited keys), the enclave returns `grants: null` while preserving all readable logs. When the serialized `ApsLogsResult` exceeds 16 MiB, APS retries with `grants: null`; if the logs alone still exceed 16 MiB, it returns `Rejected: "AnswerTooLarge"`. Because received histories are append-only, once an account exceeds 1,024 received keys, narrowing filters or deactivating grants does not restore `Logs` metadata.
- `BlockReceipts` returns `Rejected: "AnswerTooLarge"` with no partial receipts when its answer exceeds 16 MiB. Its `grants` metadata reuses already-validated receipt grants without extra Registry reads.

## Registry self-privacy

`GrantRegistry` protects its own grant records and relationships:

- `readGrant`, `listIssuedGrantKeys`, `listReceivedGrantKeys`, and `readGrants` are `Restricted` to the named grantor and grantee. Chain-spec floors keep them `Restricted` or stricter even if `AccessPolicy` is set to `AllPublic`. Calling `readGrant` as a non-party is denied by `AccessPolicy` (`AccessPolicyDenied()`); calling it as a claimed party for a nonexistent or mismatched key reverts with `GrantNotFound()`.
- `readGrants(grantee, keys)` returns the records of the keys that name a grant stored for `grantee`, active or not. `found` has bit `i` (the bit `1 << i`) set when `keys[i]` names such a grant, and `grants` holds those records in key order. It takes at most 256 keys and reverts with `TooManyGrantKeys()` for more. Its EVM caller must be `grantee`, so it reveals no more than `listReceivedGrantKeys` and `readGrant`. The enclave reads grants through it, and a client can call it through the Grant Registry ABI.
- A `Global` grant lets the grantee invoke `readGrant`, `listIssuedGrantKeys`, `listReceivedGrantKeys`, and `readGrants` as the grantor by passing `{ runAs: grantor }`, revealing every grant that party issued or received.
- A `ContractCallResult` grant targeting `GrantRegistry` opens only the exact read calldata it hashes (including exact `offset` and `limit` pagination arguments).
- None of the other six kinds (`EventLog`, `AccountNonce`, `TransactionReceipt`, `CommitmentHistory`, `SignedTransaction`, `AccountTransactions`) open any `GrantRegistry` read.
- `GrantRegistered`, `GrantUpdated`, and `GrantDeactivated` lifecycle events reach only the direct grantor and grantee. A `Global` grant does not disclose them.

## SDK usage (`grantRegistry.*`)

### Registering, updating, and deactivating grants

```ts
import {
  APS_USDC_ADDRESS_LOCALDEV,
  ApsGasTier,
  GrantResourceKind,
  RECEIPT_RANGE_SELECTOR,
  grantRegistry,
  queryApsNonce,
} from '@circle-fin/arc-privacy'
import { encodeFunctionData, erc20Abi, keccak256, toEventSelector, zeroAddress } from 'viem'

let nonce = await queryApsNonce(asAlice)
const constraints = { dataFromBlock: 1n, dataToBlock: 1000n, expiresAt: BigInt(Math.floor(Date.now() / 1000) + 3600) }

// Exact EventLog grant for APS USDC Transfer logs
const logGrant = await grantRegistry.registerGrant(asAlice, {
  grantee: carolAddress,
  resource: {
    kind: GrantResourceKind.EventLog,
    target: APS_USDC_ADDRESS_LOCALDEV,
    selector: toEventSelector('Transfer(address,address,uint256)'),
  },
  constraints,
  nonce: nonce++,
  gasTier: ApsGasTier.Low,
})

// Exact ContractCallResult grant (selector is keccak256 of full calldata)
const balanceCalldata = encodeFunctionData({ abi: erc20Abi, functionName: 'balanceOf', args: [aliceAddress] })
await grantRegistry.registerGrant(asAlice, {
  grantee: carolAddress,
  resource: { kind: GrantResourceKind.ContractCallResult, target: APS_USDC_ADDRESS_LOCALDEV, selector: keccak256(balanceCalldata) },
  constraints,
  nonce: nonce++,
  gasTier: ApsGasTier.Low,
})

// Receipt-range grant for all of Alice's receipts in blocks 1..1000
await grantRegistry.registerGrant(asAlice, {
  grantee: carolAddress,
  resource: { kind: GrantResourceKind.TransactionReceipt, target: zeroAddress, selector: RECEIPT_RANGE_SELECTOR },
  constraints,
  nonce: nonce++,
  gasTier: ApsGasTier.Low,
})

// Update constraints or deactivate a grant
if (logGrant.key !== undefined) {
  await grantRegistry.updateGrant(asAlice, {
    key: logGrant.key,
    constraints: { ...constraints, dataToBlock: 2000n },
    nonce: nonce++,
    gasTier: ApsGasTier.Low,
  })
  await grantRegistry.deactivateGrant(asAlice, { key: logGrant.key, nonce: nonce++, gasTier: ApsGasTier.Low })
}
```

### Reading and listing grants

```ts
import { grantRegistry } from '@circle-fin/arc-privacy'

// List keys Alice issued (max page limit is 64)
const [issuedKeys, grantees] = await grantRegistry.listIssuedGrantKeys(asAlice, aliceAddress, 0n, 64n)

// Read one grant directly as Alice
if (issuedKeys.length > 0) {
  const record = await grantRegistry.readGrant(asAlice, issuedKeys[0], aliceAddress, grantees[0])
  console.log(record.status, record.constraints.dataFromBlock, record.constraints.expiresAt)
}

// Compute a global grant key and read Alice's received grants via a Global grant held by Carol
const globalKey = await grantRegistry.globalGrantKey(asCarol, aliceAddress, carolAddress)
const [aliceReceived] = await grantRegistry.listReceivedGrantKeys(asCarol, aliceAddress, 0n, 64n, {
  runAs: aliceAddress,
})
```

## Related pages

- [AccessPolicy](access-policy.md) for visibility levels, subject rules, and nested call grants.
- [Query Permits](query-permits.md) for single-prompt browser wallet sessions without grants.
- [Queries and History](queries-and-history.md) for reading logs, commitments, transactions, and block receipts.
