# Permits

This page documents every export for building, signing, encoding, sealing, and managing APS query permits.

A query permit lets a browser wallet sign once for a 30-minute read session covering specific query kinds (`arc_privacySector_permitQuery`). Every subsequent query under that session runs without another wallet prompt. For a walkthrough, see [Browser Permits](../getting-started/browser-permits.md). For security rules and session lifecycle details, see [Query Permits](../primitives/query-permits.md).

<details>
<summary>Quick index</summary>

- Sessions: [`withApsPermit`](#withapspermit), [`createApsPermit`](#createapspermit), [`ApsPermitSession`](#apspermitsession), [`CreateApsPermitOptions`](#createapspermitoptions), [Permit kind presets](#permit-kind-presets)
- Low-level helpers: [`APS_PERMIT_RESOURCES`](#aps_permit_resources), [`apsPermitResource`](#apspermitresource), [`buildApsPermit`](#buildapspermit), [`apsPermitKinds`](#apspermitkinds), [`apsPermitExpiresAt`](#apspermitexpiresat), [`apsPermitTypedData`](#apspermittypeddata), [`apsPermitEncodeType`](#apspermitencodetype), [`signApsPermit`](#signapspermit), [`encodeApsPermitQuery`](#encodeapspermitquery), [`sealApsPermitQuery`](#sealapspermitquery), [Permit types](#permit-types)

</details>

## High-level permit sessions

### `withApsPermit`

```ts
function withApsPermit<
  context extends Pick<ApsQueryContext, 'transport' | 'chain' | 'sign' | 'address' | 'enclavePublicKey'>,
>(
  aps: context,
  kinds: readonly ApsQueryKind[],
  options?: CreateApsPermitOptions,
): Promise<Omit<context, 'permit'> & { readonly permit: ApsPermitSession }>
```

Calls `createApsPermit` for `kinds` and returns a shallow copy of `aps` with `permit` attached.

- Every private query helper called with the returned context sends under the permit.
- The original `aps` object is untouched and continues signing individual queries.
- Private transactions (`submitApsTransaction`, `sendApsTransaction`) still prompt `sign` for each transaction. APS receipt polling in `submitApsTransaction` uses `permit`, while `sendApsTransaction` only polls the public Arc receipt.

```ts
import { ApsQueryKind, queryApsCall, queryApsNonce, withApsPermit } from '@circle-fin/arc-privacy'

const reader = await withApsPermit(aps, [
  ApsQueryKind.Nonce,
  ApsQueryKind.Receipt,
  ApsQueryKind.Call,
  ApsQueryKind.Commitments,
])

const nonce = await queryApsNonce(reader)
const data = await queryApsCall(reader, contractAddress, calldata)

// Clear key material on wallet disconnect or logout.
reader.permit.discard()
```

### `createApsPermit`

```ts
function createApsPermit(
  aps: Pick<ApsQueryContext, 'transport' | 'chain' | 'sign' | 'address' | 'enclavePublicKey'>,
  kinds: readonly ApsQueryKind[],
  options?: CreateApsPermitOptions,
): Promise<ApsPermitSession>
```

Generates a fresh X-Wing `ResultKeyPair` (unless `options.resultKeyPair` is provided), builds an `ApsPermit` for `kinds`, asks `aps.sign` to sign it once, recovers `signer`, and returns an `ApsPermitSession`.

Before calling `createApsPermit`, tell the user which query kinds the permit covers and that it lasts 30 minutes (`PERMIT_LIFETIME_SECS`). Throws as `buildApsPermit` and `signApsPermit` do (`InvalidApsPayloadError`, `InvalidSignatureError`, `SignerMismatchError`), and throws `ApsPermitError('Discarded')` if `options.wallet` changes account, switches chains, or disconnects while creation is pending.

### `ApsPermitSession`

Holds the signed permit, its signature, and the result private key in closure memory without exposing them as properties. Keep sessions in page memory only; never persist them or send them to a backend, logs, or analytics.

| Member | Type / Signature | Behavior |
| --- | --- | --- |
| `signer` | `readonly Address.Address` | Lowercase address recovered from the permit signature. The enclave answers every permit query as this account. |
| `kinds` | `readonly ApsQueryKind[]` | Frozen list of allowed query kinds, sorted in table order. |
| `signedAt` | `readonly bigint` | Signing timestamp (Unix seconds) of the active permit. Updates on `refresh()`, remains readable after `discard()`. |
| `expiresAt` | `readonly bigint` | First Unix second at which the enclave refuses the active permit (`signedAt + 1800n`). Updates on `refresh()`. |
| `allows(kind)` | `(kind: ApsQueryKind) => boolean` | Returns `true` if `kind` is in `kinds`. |
| `remainingSecs(nowSecs?)` | `(nowSecs?: number \| bigint) => number` | Usable seconds remaining before `isExpired()` turns `true`, clamped at `0` (includes the 30-second `QUERY_FRESHNESS_FUTURE_SECS` margin). Returns `0` after `discard()`. |
| `isExpired()` | `() => boolean` | Returns `true` if discarded or within 30 seconds (`QUERY_FRESHNESS_FUTURE_SECS`) of `expiresAt` by the local clock. |
| `isUsable(kind, forSecs?)` | `(kind: ApsQueryKind, forSecs?: number) => boolean` | Returns `true` if the permit is not discarded, lists `kind`, and has more than `forSecs` (default `0`) usable seconds remaining. |
| `assertAllows(kind, forSecs?)` | `(kind: ApsQueryKind, forSecs?: number) => void` | Throws `ApsPermitError` (`Discarded`, `KindNotPermitted`, or `Expired`) before sending anything. When `forSecs` is given, also throws `Expired` when `isExpired()` turns `true` within `forSecs` seconds (within `forSecs + 30` seconds of `expiresAt`, including the 30-second `QUERY_FRESHNESS_FUTURE_SECS` margin). |
| `query(body)` | `(body: ApsQueryBody) => Promise<ApsQueryResult>` | Checks `assertAllows(body.kind)`, seals `body` under the permit, sends `arc_privacySector_permitQuery`, and opens the answer. Never prompts the wallet. |
| `refresh()` | `() => Promise<void>` | Generates a new `ResultKeyPair`, asks the wallet to sign a fresh permit for the same `kinds`, and updates the session in place so every context sharing it uses the new permit. Concurrent calls coalesce into one wallet prompt. Throws `ApsPermitError('Discarded')` if discarded before or during the prompt, and `SignerMismatchError` if a different account signs (keeping the previous permit intact on failure). |
| `discard()` | `() => void` | Clears the permit, signature, and result key pair from memory. Every later `query()` or `refresh()` throws `ApsPermitError('Discarded')`. |

### `CreateApsPermitOptions`

```ts
type CreateApsPermitOptions = {
  readonly signedAt?: bigint | undefined
  readonly resultKeyPair?: ResultKeyPair | undefined
  readonly wallet?: Pick<ApsWallet, 'onChange'> | undefined
}
```

When `wallet` is provided, the session subscribes to `wallet.onChange` and calls `discard()` automatically on account change, chain switch, or disconnect, unsubscribing when `discard()` runs. If `wallet.onChange` fires while `createApsPermit` is still pending, creation rejects with `ApsPermitError('Discarded')`.

### Permit kind presets

- `APS_STANDARD_PERMIT_KINDS`: frozen `[ApsQueryKind.Nonce, ApsQueryKind.Receipt, ApsQueryKind.Call, ApsQueryKind.Commitments]`.
- `APS_ALL_PERMIT_KINDS`: frozen list of every query kind a permit can allow (all kinds except `ApsQueryKind.Code`).

## Resource mapping and low-level helpers

### `APS_PERMIT_RESOURCES`

```ts
const APS_PERMIT_RESOURCES: { readonly [K in ApsQueryKind]: ApsPermitResource | null }
```

Maps each `ApsQueryKind` to its canonical `ApsPermit.resources` string, or `null` when permits cannot authorize that kind:

| `ApsQueryKind` | Numeric value | Resource string |
| --- | --- | --- |
| `ApsQueryKind.Nonce` | `0` | `'aps:nonce'` |
| `ApsQueryKind.Receipt` | `1` | `'aps:receipt'` |
| `ApsQueryKind.Call` | `2` | `'aps:call'` |
| `ApsQueryKind.Logs` | `3` | `'aps:logs'` |
| `ApsQueryKind.Code` | `4` | `null` (not permitted) |
| `ApsQueryKind.Commitments` | `5` | `'aps:commitments'` |
| `ApsQueryKind.Transaction` | `6` | `'aps:transaction'` |

### `apsPermitResource`

```ts
function apsPermitResource(kind: ApsQueryKind): ApsPermitResource
```

Returns the resource string for `kind`. Throws `InvalidApsPayloadError` for an unknown kind or for `ApsQueryKind.Code`.

### `buildApsPermit`

```ts
function buildApsPermit(
  kinds: readonly ApsQueryKind[],
  resultPublicKey: string,
  signedAt?: bigint,
): UnsignedApsPermit
```

Builds an `UnsignedApsPermit` for `kinds`, deduplicating kinds and sorting them into table order (required by the enclave). Computes `resultKeyHash = keccak256(resultPublicKey)` and defaults `signedAt` to `apsQueryTimestamp()`.

Throws `InvalidApsPayloadError` if `kinds` is empty, contains an unknown kind or `Code`, or if `signedAt` is outside `uint64`. Throws `InvalidHexError` if `resultPublicKey` is not whole-byte hex.

### `apsPermitKinds`

```ts
function apsPermitKinds(permit: Pick<ApsPermit, 'resources'>): ApsQueryKind[]
```

Returns the `ApsQueryKind` values listed in `permit.resources` in table order, skipping unrecognized resource names.

### `apsPermitExpiresAt`

```ts
function apsPermitExpiresAt(permit: Pick<ApsPermit, 'signedAt'>): bigint
```

Returns `permit.signedAt + BigInt(PERMIT_LIFETIME_SECS)` (`signedAt + 1800n`), the first Unix second at which the enclave rejects the permit.

### `apsPermitTypedData`

```ts
function apsPermitTypedData(aps: { readonly chain: ApsChain }, permit: UnsignedApsPermit): ApsPermitTypedData
```

Returns the EIP-712 typed data object for `permit` under `apsDomain(aps)`, with `primaryType: 'ApsPermit'` and `types` containing only `ApsPermit`.

### `apsPermitEncodeType`

```ts
function apsPermitEncodeType(): string
```

Returns `'ApsPermit(string[] resources,bytes32 resultKeyHash,uint64 signedAt)'`.

### `signApsPermit`

```ts
function signApsPermit(
  aps: Pick<ApsQueryContext, 'chain' | 'sign' | 'address'>,
  permit: UnsignedApsPermit,
): Promise<SignedApsPermit>
```

Signs `permit` through `aps.sign`, normalizes the signature, checks `aps.address` if set (`SignerMismatchError`), and returns `{ ...permit, signature }`.

### `encodeApsPermitQuery`

```ts
function encodeApsPermitQuery(body: ApsQueryBody, permit: SignedApsPermit): Hex.Hex
```

ABI-encodes `PermitApsQueryWire`: `(kind, query, resultPublicKey, permit, permitSignature)`. Does not check whether `permit` allows `body.kind` or is unexpired (use `ApsPermitSession` for session checks). Throws as `encodeApsQuery` and `normalizeApsSignature` do.

### `sealApsPermitQuery`

```ts
function sealApsPermitQuery(
  aps: Pick<ApsQueryContext, 'enclavePublicKey'>,
  body: ApsQueryBody,
  permit: SignedApsPermit,
): Promise<Hex.Hex>
```

Encodes `body` with `encodeApsPermitQuery` and HPKE-seals it using the permit query labels (`sealPermitQueryWire`), returning the ciphertext for `arc_privacySector_permitQuery`.

```ts
import {
  ApsQueryKind,
  apsQueryBody,
  buildApsPermit,
  generateResultKeyPair,
  openApsQueryResult,
  requestApsPermitQuery,
  sealApsPermitQuery,
  signApsPermit,
} from '@circle-fin/arc-privacy'

const resultKeyPair = await generateResultKeyPair()
const permit = buildApsPermit([ApsQueryKind.Nonce], resultKeyPair.publicKeyHex)
const signedPermit = await signApsPermit(aps, permit)
const ciphertext = await sealApsPermitQuery(aps, apsQueryBody.nonce(), signedPermit)
const answer = await openApsQueryResult(resultKeyPair, await requestApsPermitQuery(aps, ciphertext))
```

## Permit types

```ts
type ApsPermitResource =
  | 'aps:nonce'
  | 'aps:receipt'
  | 'aps:call'
  | 'aps:logs'
  | 'aps:commitments'
  | 'aps:transaction'

type ApsPermitPrimaryType = 'ApsPermit'

type ApsPermit = {
  resources: string[]
  resultKeyHash: Hex.Hex
  signedAt: bigint
}

type UnsignedApsPermit = {
  message: ApsPermit
  resultPublicKey: Hex.Hex
}

type SignedApsPermit = UnsignedApsPermit & {
  signature: Hex.Hex
}

type ApsPermitTypedData = ApsTypedData<ApsPermitPrimaryType, ApsPermit>
```
