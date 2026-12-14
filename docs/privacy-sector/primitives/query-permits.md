# Query Permits

Query Permits allow a browser frontend to run multiple private APS queries from a single wallet signature prompt, using the `arc_privacySector_permitQuery` RPC method.

## Why Query Permits exist

Standard private queries (`arc_privacySector_privateQuery`) require signing a fresh `ApsQueryRequest` for every read. That creates two problems in a browser:

- Wallet UX and transparency: a page showing balances, nonces, logs, and receipts triggers many wallet prompts, and every `ApsQueryRequest` displays its `query` field as opaque hex bytes that a user cannot verify.
- Custody risk with grants: granting an explorer or browser session key access in `GrantRegistry` lets that key keep reading data for the life of the grant and requires an on-chain transaction.

A Query Permit solves both problems. The user's wallet signs one human-readable EIP-712 `ApsPermit` naming the allowed query kinds and binding one ephemeral X-Wing result public key. The frontend keeps the permit, its signature, and the result private key in page memory and queries the enclave directly until the session expires or the user disconnects.

Use Query Permits only in browser frontends. Automated services and backends should sign each `ApsQueryRequest` directly.

## `ApsPermit` structure and resource mapping

An `ApsPermit` is signed under the standard APS EIP-712 domain (`name: "Arc Privacy Sector"`, `version: "1"`, network `chainId`, `verifyingContract: 0x1800...00ff`):

```solidity
struct ApsPermit {
    string[] resources;    // resource tags in strict table order, non-empty, no duplicates
    bytes32 resultKeyHash; // keccak256 of the 1,216-byte X-Wing result public key
    uint64 signedAt;       // Unix seconds
}
```

Each permit query sends a `PermitApsQueryWire` encrypted to the enclave under dedicated permit HPKE labels (separate from standard signed-query labels). The inner query body (`kind` and ABI-encoded `query`) is unsigned; the enclave recovers the permit signer and authorizes the query as that signer, including any grants held by that signer.

### Resource mapping (`APS_PERMIT_RESOURCES`)

| `ApsQueryKind` | Tag | Permit resource | Notes |
| --- | --- | --- | --- |
| `Nonce` | `0` | `aps:nonce` | Reads own or granted private nonce. |
| `Receipt` | `1` | `aps:receipt` | Covers both single-commitment receipts (`queryApsReceipt`) and block receipts (`queryApsBlockReceipts`), including receipt grant metadata. |
| `Call` | `2` | `aps:call` | Executes read-only `STATICCALL` queries on queryable functions. |
| `Logs` | `3` | `aps:logs` | Reads authorized logs and their related `ApsGrant` metadata without needing `aps:call`. |
| `Code` | `4` | none | Excluded. Contract code is public (`queryApsPublicCode`); use a signed `Code` query if you must hide the target address from the RPC node. |
| `Commitments` | `5` | `aps:commitments` | Pages through commitment history and commitment grant metadata. |
| `Transaction` | `6` | `aps:transaction` | Decrypts own or granted transaction ciphertexts. |

Rules for `resources`:

- `resources` must be non-empty, contain only tags from the table above, appear in strict tag order (`0` through `6`), and contain no duplicates.
- No permit allows `Code`. `withApsPermit` and `createApsPermit` throw `InvalidApsPayloadError` if you pass `ApsQueryKind.Code`, an empty list, or an unknown kind. They deduplicate and sort valid kinds automatically.
- Request only the kinds your page needs.

### Receipt and log grant metadata coverage

- `aps:receipt` authorizes both receipt query shapes (`ApsReceiptQuery` by commitment and `ApsBlockReceiptsQuery` by block height), plus the `grants` array returned in `BlockReceipts` answers (grantors, resources, full block ranges, and expiries). Tell the user before prompting that receipt access includes those grant details.
- `aps:logs` authorizes reading the `grants` metadata returned in `Logs` answers alongside matched logs. No separate `aps:call` permission is required.

## Lifetime, verification, and security rules

### Fixed 30-minute window

A permit is valid by the enclave's wall clock from `signedAt - 30` seconds (allowing 30 seconds of client clock skew) until `signedAt + 1800` seconds (`PERMIT_LIFETIME_SECS`, 30 minutes), exclusive.

- The lifetime is fixed at 30 minutes and cannot be shortened or extended.
- Permits cannot be revoked on-chain. Calling `permit.refresh()` or creating a second permit does not invalidate an earlier permit at the enclave; it remains usable until it expires.
- To guard against local clock skew behind the enclave, the SDK session treats a permit as expired 30 seconds before `expiresAt`.

### Signing rules and enclave verification

Only EOA signatures are accepted. Smart-contract wallets cannot sign an `ApsPermit`.

On arrival, the enclave checks canonical encoding, `resultKeyHash`, the resource list and order, clock bounds and expiry, EOA signature recovery, and X-Wing key validity before running the query. Any failed check returns JSON-RPC error `-32602` (`privacy sector request is invalid`) without revealing which check failed, and an enclave without permit support returns `-32601`. See [Protocol Reference](../architecture/protocol-reference.md) for the exact validation order and wire schema.

### Security and browser handling

- Memory only: keep the permit session strictly in page memory. Anyone who obtains the permit, its signature, and the result private key can query the listed kinds as the user until expiry. Never persist it in `localStorage`, cookies, logs, analytics, or backend storage.
- Discard on state changes: call `permit.discard()` when the user disconnects, switches accounts, or switches chains.
- Wallet display notice: wallets display the `Arc Privacy Sector` domain, primary type `ApsPermit`, the `resources` strings, `resultKeyHash`, and `signedAt` in Unix seconds (not the expiry time or individual query filters), so explain the 30-minute read-only session to the user before triggering the prompt.
- Answer replay and traffic observation: because every answer under a permit encrypts to the same result key, `queryApsReceipt` and `waitForApsTransactionReceipt` check that the returned `commitment` matches and `queryApsBlockReceipts` checks that `blockNumber` matches (throwing `UnexpectedApsAnswerError` on mismatch). Non-receipt permit queries (`Nonce`, `Call`, `Logs`, `Commitments`, `Transaction`) have no per-query answer binding yet, so a relaying node can replay an earlier answer of the same kind or replay a captured permit query for 30 minutes to observe unpadded answer sizes.

## Session management with `@circle-fin/arc-privacy`

Use `withApsPermit` to attach a permit session to a context, or `createApsPermit` to create the session object directly. Once attached, every query helper (`queryApsNonce`, `queryApsReceipt`, `queryApsBlockReceipts`, `readApsContract`, `queryApsLogs`, `listApsCommitments`, `queryApsTransaction`, `waitForApsTransactionReceipt`, and `submitApsTransaction`) sends queries under the permit without prompting the wallet again.

```ts
import {
  APS_STANDARD_PERMIT_KINDS,
  ApsQueryKind,
  apsLocaldev,
  createApsContext,
  createApsWallet,
  queryApsNonce,
  withApsPermit,
} from '@circle-fin/arc-privacy'

const wallet = await createApsWallet({ provider: window.ethereum, chain: apsLocaldev })
const aps = await createApsContext({ transport: publicClient, chain: apsLocaldev, ...wallet })
// Auto-discards if the wallet switches accounts, switches chains, or disconnects
const reader = await withApsPermit(aps, APS_STANDARD_PERMIT_KINDS, { wallet })

const nonce = await queryApsNonce(reader)

const secsLeft = reader.permit.remainingSecs()
if (!reader.permit.isUsable(ApsQueryKind.Receipt, 120)) await reader.permit.refresh()

reader.permit.discard()
```

Spreading a permit-backed context with a different `transport` or `sign` still uses the session's original `transport`, `enclavePublicKey`, `chain`, and `sign`. Changing `address` to a different account throws `SignerMismatchError`.

### Using permits with `submitApsTransaction`

When you pass a permit-backed context to `submitApsTransaction`:

- The wallet still signs the `ApsTransaction` itself, while receipt polling (and auto-fetched nonce reads when `nonce` is omitted) runs under the permit.
- The permit must include `ApsQueryKind.Receipt` (and `ApsQueryKind.Nonce` when `nonce` is omitted), must not be discarded, and must have enough lifetime left to cover both waits (by default, more than 150 seconds before `expiresAt`). Otherwise `submitApsTransaction` throws `ApsPermitError` before the wallet signs.
- Waits longer than a fresh permit lasts (`2 * timeoutMs / 1000 >= 1770`, such as `timeoutMs: Infinity`) skip the lifetime preflight check. If the permit expires mid-wait, `submitApsTransaction` throws `ApsSubmissionError` with `cause: ApsPermitError` after the Arc transaction was already sent; refresh the permit and poll `waitForApsTransactionReceipt` instead of sending a replacement.
- Include `ApsQueryKind.Commitments` in the permit if you want `waitForApsTransactionReceipt` or `submitApsTransaction` to detect expired transactions early (`ApsTransactionExpiredError`). Without `Commitments`, the wait skips the expiry check and polls until `timeoutMs`.

## Related pages

- [Browser Permits Walkthrough](../getting-started/browser-permits.md) for a step-by-step frontend integration guide.
- [Permits SDK Reference](../sdk-reference/permits.md) for all permit helpers and error types.
- [Queries and History](queries-and-history.md) for all query kinds and answer shapes.
