# Transactions

This page documents every export for building, signing, padding, sealing, submitting, waiting on, and decoding APS transactions.

For a walkthrough of sending a private transaction end to end, see [Transactions and Receipts](../getting-started/transactions-and-receipts.md). For gas tier limits and padding sizes, see [Gas Tiers and Padding](../primitives/gas-tiers-and-padding.md).

<details>
<summary>Quick index</summary>

- Submission: [`submitApsTransaction`](#submitapstransaction), [`sendApsTransaction`](#sendapstransaction), [`waitForArcReceipt`](#waitforarcreceipt), [`apsExpiry`](#apsexpiry), [Submission and receipt types](#submission-and-receipt-types)
- Signing and encoding: [`ApsTransaction` and `ApsTransactionTypedData`](#apstransaction-and-apstransactiontypeddata), [`apsTransactionTypedData`](#apstransactiontypeddata), [`apsTransactionEncodeType`](#apstransactionencodetype), [`signApsTransaction`](#signapstransaction), [`encodeSignedApsTransaction`](#encodesignedapstransaction), [`decodeSignedApsTransaction`](#decodesignedapstransaction)
- Padding, sealing, and answers: [`padTransactionWire`](#padtransactionwire), [`apsCommitment`](#apscommitment), [`sealApsTransaction`](#sealapstransaction), [`decodeApsTransactionAnswer`](#decodeapstransactionanswer)

</details>

## High-level submission

### `submitApsTransaction`

```ts
function submitApsTransaction(
  aps: ApsSendContext,
  transaction: ApsTransactionInput,
  options: SubmitApsTransactionOptions & { readonly throwOnRevert: true },
): Promise<SuccessfulSubmitApsTransactionResult>
function submitApsTransaction(
  aps: ApsSendContext,
  transaction: ApsTransactionInput,
  options?: SubmitApsTransactionOptions,
): Promise<SubmitApsTransactionResult>
```

Runs the full private transaction lifecycle in one call:

1. Checks `aps.permit` (if attached) before signing: throws `ApsPermitError` if the permit is discarded, does not allow `ApsQueryKind.Receipt` (or `ApsQueryKind.Nonce` when `nonce` is omitted), or expires before the combined Arc + APS wait window can finish (for waits shorter than a fresh permit lifetime).
2. Fetches the signer's finalized nonce via `queryApsNonce(aps)` when `transaction.nonce` is omitted, and defaults `expiry` to `apsExpiry()` after the nonce read.
3. Calls `sendApsTransaction` to validate, sign, pad, seal, submit through `aps.send`, and wait for the Arc receipt with `TransactSubmitted`.
4. Awaits `options.onArcConfirmed?.(sent)` once the Arc carrier transaction is confirmed.
5. Calls `waitForApsTransactionReceipt` with `{ ...options, expiry }`.

Error handling:

- Failures before `aps.send` throw directly (`ApsPermitError`, `InvalidHexError`, `InvalidApsPayloadError`, `InvalidWaitOptionsError`, `SignerMismatchError`, `InvalidSignatureError`, or an abort error from `options.signal`).
- Failures from `aps.send` onward (including post-`send` aborts via `options.signal`, Arc receipt timeouts, `ArcTransactionRevertedError`, `TransactNotSubmittedError`, `ApsTransactionExpiredError`, `WaitTimeoutError`, or a mid-wait `ApsPermitError`) are wrapped in `ApsSubmissionError`, which exposes `commitment`, `arcTransactionHash`, and `cause`.
- If the transaction executes on APS and reverts or halts, `submitApsTransaction` resolves normally with the receipt unless `options.throwOnRevert` is `true`, in which case it throws `ApsExecutionError` directly (not wrapped in `ApsSubmissionError`), carrying non-enumerable `receipt` and `submission` fields, and narrows the success return type to `SuccessfulSubmitApsTransactionResult`. Inspect `isSuccess(receipt.result)`, `assertApsSuccess(result)`, or `apsReturnData(receipt.result)`.

```ts
import { ApsGasTier, apsExpiry, isSuccess, queryApsNonce, submitApsTransaction } from '@circle-fin/arc-privacy'

const nonce = await queryApsNonce(aps)
const { commitment, arcTransactionHash, receipt } = await submitApsTransaction(aps, {
  nonce,
  to: targetAddress,
  data: calldata,
  expiry: apsExpiry(120),
  gasTier: ApsGasTier.Low,
})

if (!isSuccess(receipt.result)) {
  throw new Error(`APS execution failed: ${Object.keys(receipt.result)[0]}`)
}
```

### `sendApsTransaction`

```ts
function sendApsTransaction(
  aps: ApsSendContext,
  transaction: ApsTransaction,
  options?: WaitOptions,
): Promise<SendApsTransactionResult>
```

Seals `transaction`, sends `PrivacySector.transact` through `aps.send`, waits for a successful Arc receipt, and verifies that the receipt logs contain a `TransactSubmitted` event for `commitment`. Does not wait for the APS receipt (use `waitForApsTransactionReceipt` afterward).

Pre-flight checks:

- Before signing: throws `InvalidWaitOptionsError` for bad `options`, `InvalidHexError` for malformed `to` or `data`, `InvalidApsPayloadError` if `expiry <= now`, `to` is `address(0)`, `nonce === MAX_UINT64`, `nonce`/`expiry` is outside `uint64`, the tier's cached payload size is `0`, or the encoded wire exceeds `payloadSize - 1` bytes, and rejects immediately if `options.signal` is already aborted.
- After signing and before encryption/sending: checks `expiry` and `options.signal` again so a slow wallet prompt cannot spend Arc gas on an expired or aborted transaction.
- From `aps.send` onward: wraps all errors (including post-`send` aborts) in `ApsSubmissionError`.

### `waitForArcReceipt`

```ts
function waitForArcReceipt(
  aps: { readonly transport: ApsTransport },
  transactionHash: string,
  options?: WaitOptions,
): Promise<ArcReceipt>
```

Polls `eth_getTransactionReceipt` (default `intervalMs: 500`, `timeoutMs: 60_000`) until the Arc transaction is included, capping each sleep to the remaining time so one final poll runs at `timeoutMs`.

- Throws `ArcTransactionRevertedError` when the receipt has `status: '0x0'`.
- Throws `InvalidResponseError` when `status` is neither `'0x0'` nor `'0x1'`, `blockNumber` is malformed, or receipt log `address`, `topics`, or `data` is malformed hex.
- Throws `InvalidHexError` when `transactionHash` is malformed hex.
- Throws `WaitTimeoutError` when `timeoutMs` elapses.

### `apsExpiry`

```ts
function apsExpiry(windowSeconds = 120): bigint
```

Returns a Unix timestamp deadline `windowSeconds` from the current local clock (`BigInt(Math.floor(Date.now() / 1000) + windowSeconds)`). The enclave compares `expiry` against the Arc block timestamp carrying the transaction, so choose a window wide enough to cover wallet signing, submission, and block inclusion.

### Submission and receipt types

```ts
type ArcLog = {
  readonly address: Address.Address
  readonly topics: readonly Hex.Hex[]
  readonly data: Hex.Hex
}

type ArcReceipt = {
  readonly transactionHash: Hex.Hex
  readonly blockNumber: bigint
  readonly logs: readonly ArcLog[]
}

type SendApsTransactionResult = {
  readonly commitment: Hex.Hex
  readonly arcTransactionHash: Hex.Hex
  readonly arcBlockNumber: bigint
}

type ApsTransactionInput = Omit<ApsTransaction, 'nonce' | 'expiry'> & {
  readonly nonce?: bigint | undefined
  readonly expiry?: bigint | undefined
}

type SubmitApsTransactionOptions = WaitOptions & {
  readonly onArcConfirmed?: ((sent: SendApsTransactionResult) => void | Promise<void>) | undefined
  readonly throwOnRevert?: boolean | undefined
}

type SubmitApsTransactionResult = SendApsTransactionResult & {
  readonly receipt: ApsTransactionReceipt
}
```

## Signing and wire encoding

Use these functions when signing on a separate device or building a pre-signed transaction wire.

### `ApsTransaction` and `ApsTransactionTypedData`

```ts
type ApsTransaction = {
  nonce: bigint
  to: Address.Address
  data: Hex.Hex
  expiry: bigint
  gasTier: ApsGasTier
}

type ApsTransactionTypedData = ApsTypedData<'ApsTransaction', ApsTransaction>

type SignedApsTransaction = {
  readonly transaction: ApsTransaction
  readonly signature: Hex.Hex
}
```

### `apsTransactionTypedData`

```ts
function apsTransactionTypedData(
  aps: { readonly chain: ApsChain },
  transaction: ApsTransaction,
): ApsTransactionTypedData
```

Builds the EIP-712 typed data object for `transaction` under `apsDomain(aps)`. Validates `to` (non-zero, valid checksum), `nonce` (fits `uint64` and is not `MAX_UINT64`), `expiry` (fits `uint64`), `gasTier` (`Low`, `Medium`, or `High`), and `data` (whole-byte `0x` hex), throwing `InvalidHexError` or `InvalidApsPayloadError` on invalid input.

### `apsTransactionEncodeType`

```ts
function apsTransactionEncodeType(): string
```

Returns the canonical EIP-712 `encodeType` string:

```text
ApsTransaction(uint64 nonce,address to,bytes data,uint64 expiry,uint8 gasTier)
```

### `signApsTransaction`

```ts
function signApsTransaction(
  aps: Pick<ApsQueryContext, 'chain' | 'sign' | 'address'>,
  transaction: ApsTransaction,
): Promise<{ signature: Hex.Hex; wire: Hex.Hex }>
```

Signs `transaction` through `aps.sign`, normalizes the signature to low-`s` 65-byte `r || s || v`, verifies the recovered signer when `aps.address` is set (`SignerMismatchError`), and returns both `signature` and the ABI-encoded `SignedApsTransactionWire` (`wire`).

### `encodeSignedApsTransaction`

```ts
function encodeSignedApsTransaction(transaction: ApsTransaction, signature: string): Hex.Hex
```

Normalizes `signature` (`InvalidSignatureError` if invalid) and ABI-encodes `(transaction, signature)` as the single-tuple `SignedApsTransactionWire`. Throws `InvalidApsPayloadError` if any field is out of range (such as `nonce > MAX_UINT64`), `gasTier` is unknown, `to` is `address(0)`, or `nonce === MAX_UINT64`.

### `decodeSignedApsTransaction`

```ts
function decodeSignedApsTransaction(wire: string): SignedApsTransaction
```

Inverse of `encodeSignedApsTransaction`. Decodes an unpadded `SignedApsTransactionWire` into `{ transaction, signature }` and verifies canonical re-encoding via `encodeSignedApsTransaction`. Throws `InvalidHexError` if `wire` is not whole-byte hex, or `InvalidApsPayloadError` if ABI decoding fails or the wire is non-canonical (trailing bytes, dirty address high bytes, unknown `gasTier`, or non-normalized signature).

## Padding, sealing, and decoding

### `padTransactionWire`

```ts
function padTransactionWire(wire: string, payloadSize: number): Hex.Hex
```

Pads an encoded signed transaction wire to `payloadSize` bytes using ISO/IEC 7816-4 padding: appends one `0x80` (`TRANSACTION_PADDING_MARKER`) byte followed by `0x00` bytes.

- Throws `InvalidApsPayloadError` if `payloadSize` is not a safe integer or if `wire` has length `>= payloadSize` (at least 1 byte is needed for the end marker).
- The inverse `unpadTransactionWire` is exported from `@circle-fin/arc-privacy/testing`.

### `apsCommitment`

```ts
function apsCommitment(ciphertext: string): Hex.Hex
```

Computes `keccak256(ciphertext)`, the 32-byte commitment returned by `PrivacySector.transact` and used to look up receipts. Throws `InvalidHexError` if `ciphertext` is not whole-byte hex.

### `sealApsTransaction`

```ts
function sealApsTransaction(
  aps: Pick<ApsContext, 'chain' | 'sign' | 'address' | 'enclavePublicKey' | 'payloadSizes'>,
  transaction: ApsTransaction,
): Promise<{ ciphertext: Hex.Hex; commitment: Hex.Hex }>
```

Signs `transaction`, pads the wire to `aps.payloadSizes.of(transaction.gasTier)`, HPKE-seals it to `aps.enclavePublicKey`, and returns `{ ciphertext, commitment }`.

- Checks the cached payload size and wire fit before calling `aps.sign`, throwing `InvalidApsPayloadError` if the tier's size is `0` or the encoded wire exceeds `payloadSize - 1` bytes.
- Does not read GasTiers on chain. If the GasTiers owner updated sizes, call `aps.payloadSizes.refresh()` first.
- Every call uses a fresh ephemeral HPKE key, so sealing the same transaction twice yields different ciphertexts and commitments.

```ts
import { ApsGasTier, apsExpiry, privacySector, sealApsTransaction } from '@circle-fin/arc-privacy'

const { ciphertext, commitment } = await sealApsTransaction(aps, {
  nonce: 0n,
  to: targetAddress,
  data: calldata,
  expiry: apsExpiry(),
  gasTier: ApsGasTier.Low,
})

const arcReq = privacySector.transactRequest(aps, ciphertext, ApsGasTier.Low)
```

### `decodeApsTransactionAnswer`

```ts
function decodeApsTransactionAnswer(padded: string): SignedApsTransaction
```

Unpads and decodes the hex string returned by a `Transaction` query (`apsTransaction(answer)`). Throws `InvalidHexError` if `padded` is not whole-byte hex, or `InvalidApsPayloadError` if the bytes lack a valid padding marker or do not decode as a `SignedApsTransactionWire`.
