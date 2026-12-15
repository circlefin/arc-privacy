# Browser Permits

Without a permit, every private query prompts the user's wallet for an EIP-712 signature. A Query Permit lets a browser wallet sign once for a 30-minute read session so later queries run with no extra prompt.

> Use permits in browser frontends only. Backends and CLI tools should sign individual queries.

## Create a permit session

Call `withApsPermit` to prompt the wallet once for the query kinds your app needs and get a permit-backed copy of `aps`:

```ts
import {
  ApsQueryKind,
  queryApsNonce,
  queryApsReceipt,
  withApsPermit,
} from '@circle-fin/arc-privacy'

// Tell the user which read permissions you are requesting before opening the prompt.
const reader = await withApsPermit(aps, [
  ApsQueryKind.Nonce,
  ApsQueryKind.Receipt,
  ApsQueryKind.Call,
  ApsQueryKind.Logs,
])

// All query helpers use the permit automatically with no extra wallet prompt.
const nonce = await queryApsNonce(reader)
const receipt = await queryApsReceipt(reader, commitment)
```

`aps` itself stays unchanged. To create only the session object, use `createApsPermit(aps, kinds)`.

## Refresh and discard on wallet changes

The SDK never refreshes an expired permit automatically. Check `isExpired()` before querying after an idle period, and discard the session whenever the wallet switches accounts, changes chains, or disconnects:

```ts
const stop = wallet.onChange(() => {
  reader.permit.discard()
})

if (reader.permit.isExpired()) {
  await reader.permit.refresh()
}
```

Use `reader.permit.assertAllows(kind, forSecs)` before an irreversible step that needs a follow-up query.

## Handling `ApsPermitError`

If a permit cannot send a query, the SDK throws `ApsPermitError` locally and never falls back to signing the query individually:

| `error.reason` | Cause | Recovery |
| --- | --- | --- |
| `'KindNotPermitted'` | The permit does not include `error.kind`. | Use a non-permit context or request a permit with that kind. |
| `'Expired'` | The permit is expired or within its clock-skew margin. | Explain the renewal to the user and call `reader.permit.refresh()`. |
| `'Discarded'` | `discard()` was called. | Call `withApsPermit` to start a new session. |

## Key rules for browser apps

- Permits last 30 minutes (`PERMIT_LIFETIME_SECS`) and cannot be revoked early. Keep `ApsPermitSession` in page memory only; never save permits or keys to `localStorage`, cookies, or a server.
- `ApsQueryKind.Code` cannot be included in a permit; use `queryApsPublicCode` or a non-permit context instead.
- If you pass `reader` to `submitApsTransaction`, the wallet still signs the transaction and uses the permit to poll the APS receipt. Include `ApsQueryKind.Commitments` as well as `ApsQueryKind.Receipt` if you want expiry detection during receipt waits.
- Wallets show the `Arc Privacy Sector` domain, `ApsPermit` primary type, resource names, `resultKeyHash`, and `signedAt`, but hide the expiry time and individual query filters. Explain in your UI before opening the prompt what read access the session requests and that it lasts 30 minutes.

See [Query Permits](../primitives/query-permits.md) for the full security model and edge cases, and [Permits Reference](../sdk-reference/permits.md) for every `ApsPermitSession` method and low-level helper.

## Next steps

- Move USDC between Arc and APS in [Bridging USDC](bridging-usdc.md).
- Inspect all permit helpers in [Permits Reference](../sdk-reference/permits.md).
- Read the full permit specification in [Query Permits](../primitives/query-permits.md).
