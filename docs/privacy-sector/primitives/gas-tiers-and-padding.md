# Gas Tiers and Padding

Every private APS transaction is submitted through `PrivacySector.transact(ciphertext, gasTier)` on Arc L1. Because that outer call is public, APS couples both the execution gas limit and the padded payload size into three fixed buckets (`Low`, `Medium`, `High`) managed by the `GasTiers` contract (`0x360000000000000000000000000000000000000b`).

## Why gas limits and payload sizes are coupled

Gas tiers hide how much gas a private transaction uses by charging a fixed gas limit on Arc L1. Without payload padding, however, the ciphertext length equals the plaintext length plus a fixed HPKE overhead, revealing calldata length to within 32 bytes. That leaks call shapes: an ERC-20 transfer, a swap, and a contract deployment all have distinct lengths.

APS ties one fixed payload size directly to each gas tier rather than adding a separate payload-size tier:

- Three tiers create three public anonymity sets instead of up to nine.
- Within a tier, every transaction has the exact same ciphertext length and the same tier gas charge.
- `Low` is sized to fit everyday traffic (transfers, approvals, permits, small swaps, 2-to-3 signer multisigs, and small payroll batches) so common calls blend together.
- Callers choose the lowest tier that fits both their gas requirement and their calldata size.

## Default tier settings

The `GasTiers` contract stores the live limits and payload sizes on Arc L1. Its owner can update them without a hardfork while keeping values strictly ordered (`0 < Low < Medium < High`).

| Tier | `ApsGasTier` | Default gas limit | Default padded payload size | Max calldata | Exact ciphertext size | Typical traffic |
| --- | --- | --- | --- | --- | --- | --- |
| `Low` | `0` | `500,000` | `1,280` B | `832` B | `2,416` B | Transfers, approvals, permits, small swaps, multisigs, small batches |
| `Medium` | `1` | `2,000,000` | `6,144` B | `5,696` B | `7,280` B | Unshields, larger batches, aggregator swaps, medium deploys |
| `High` | `2` | `10,000,000` | `32,768` B | `32,320` B | `33,904` B | Large contract deploys, large batches, compute-heavy calls |

Every sealed transaction ciphertext adds `1,136` bytes of HPKE overhead (`TRANSACTION_HPKE_OVERHEAD_SIZE`): `1,120` bytes for the X-Wing encapsulated key plus `16` bytes for the AES-256-GCM authentication tag.

Max calldata leaves room for the fixed `SignedApsTransactionWire` fields and the required 1-byte padding marker. When the encoded wire exceeds the cached tier payload size (including any payload larger than `High` at default sizes) or the tier payload size is `0`, `sealApsTransaction` throws `InvalidApsPayloadError` before signing.

## ISO/IEC 7816-4 padding

Before HPKE encryption, the client pads the ABI-encoded `SignedApsTransactionWire` to the tier's payload size using ISO/IEC 7816-4 padding:

```text
padded_plaintext = wire_bytes || 0x80 || 0x00 ... 0x00   (total length == tier payload size)
```

- `0x80` (`TRANSACTION_PADDING_MARKER`) marks the end of the wire bytes, followed by zero bytes up to the tier's payload size. At least one byte must remain free for `0x80`.
- Padding sits inside the encryption layer and outside the EIP-712 `ApsTransaction` struct, so wallet signing prompts are unaffected.
- On Arc L1, `PrivacySector.transact` verifies only the ciphertext length (`payloadSize + 1,136`), not the inner padding bytes.
- Inside the enclave, decryption strips the padding and validates canonical ABI encoding. If a ciphertext has the exact required length on Arc L1 but malformed padding inside, Arc still charges the tier gas, while the enclave discards the submission without saving a receipt or incrementing the private nonce.
- Only transaction ciphertexts are padded. Queries and their answers keep their real length (except a non-null `Transaction` answer, which returns the padded plaintext of the original transaction).

## `PrivacySector.transact` submission rules

Calls to `PrivacySector.transact(ciphertext, gasTier)` on Arc (`0x1800...00ff`) follow strict on-chain rules:

- Plain EOA callers only: calls from smart contracts, EIP-7702 delegated EOAs, `STATICCALL`, or `DELEGATECALL` revert on Arc.
- Non-zero tier limit: `transact` reverts if `GasTiers.gasTierLimit(gasTier)` is `0`.
- Exact ciphertext length: `transact` reverts with `ciphertext length does not match gas tier payload size` unless `ciphertext.length == GasTiers.gasTierPayloadSize(gasTier) + 1136`. A reverted `transact` emits no log, nothing reaches the enclave, and your private nonce is untouched.
- Upfront gas charge: the outer Arc transaction pays at least the tier's gas limit plus calldata, `GasTiers` slot read, and `TransactSubmitted` log costs, regardless of how much gas the private execution uses.
- Public commitment: on success, `transact` returns `commitment = keccak256(ciphertext)` and emits `TransactSubmitted(commitment, ciphertext, gasTier, gasLimit)`. It succeeds on Arc even if the enclave later drops or rejects the payload (for example due to a mismatched signed `gasTier`, bad padding, stale nonce, expired timestamp, or denylisted signer/target).

## Masked receipt gas

To prevent gas side channels through receipts, private transaction receipts do not expose real execution gas:

- `gas.gasSpent` reports the gas limit that Arc charged for that submission and logged in `TransactSubmitted`, not actual EVM gas used and not the tier's current limit if `GasTiers` was updated later.
- `gas.stateGasSpent`, `gas.gasRefunded`, and `gas.floorGas` are always `0`.

## Handling live `GasTiers` updates

When you create an APS context (`createApsContext` or `createApsConnection`), the SDK reads all three payload sizes from `GasTiers` once and caches them in `aps.payloadSizes`. Contexts spread from the same connection share one `payloadSizes` object, so refreshing one updates all of them.

If the `GasTiers` owner updates a tier size, `GasTiers` emits `GasTierPayloadSizeUpdated(gasTier, size)`. Any transaction sealed to the old size reverts at `transact` with `ciphertext length does not match gas tier payload size`. Call `aps.payloadSizes.refresh()` and re-seal the transaction.

### Replay hazard after a size revert

A `transact` revert caused by a stale payload size does not cancel the signed `ApsTransaction`. Its ciphertext was submitted on Arc and may be observed in the mempool or block. If `GasTiers` later changes back to the old size before the transaction's `expiry`, anyone can resubmit the old ciphertext and execute it while your private nonce still matches.

Only spending the nonce (with a replacement transaction) or letting `expiry` pass invalidates a signed transaction. Keep `expiry` windows short.

## SDK usage (`aps.payloadSizes` and `gasTiers.*`)

```ts
import {
  ApsGasTier,
  gasTiers,
  padTransactionWire,
  TRANSACTION_HPKE_OVERHEAD_SIZE,
} from '@circle-fin/arc-privacy'

// Read cached payload sizes from the context (no RPC call)
const cachedLow = aps.payloadSizes.of(ApsGasTier.Low)
const allCached = aps.payloadSizes.current // { Low, Medium, High }

// Refresh cached payload sizes after a GasTierPayloadSizeUpdated event or length revert
const refreshed = await aps.payloadSizes.refresh()
console.log('Updated Low ciphertext length:', refreshed.Low + TRANSACTION_HPKE_OVERHEAD_SIZE)

// Read live limits and payload sizes directly from GasTiers on Arc L1
const limits = await gasTiers.getLimits(aps)           // { Low, Medium, High } (bigint)
const sizes = await gasTiers.getPayloadSizes(aps)      // { Low, Medium, High } (number)
const highLimit = await gasTiers.getLimit(aps, ApsGasTier.High)
const highSize = await gasTiers.getPayloadSize(aps, ApsGasTier.High)

// Low-level manual padding helper (sealApsTransaction calls this automatically)
const padded = padTransactionWire(encodedWire, aps.payloadSizes.of(ApsGasTier.Low))
```

## Related pages

- [Transactions and Receipts](../getting-started/transactions-and-receipts.md) for sending transactions and handling submission errors.
- [Encryption and Keys](../architecture/encryption-and-keys.md) for X-Wing HPKE parameters and overhead layout.
- [Contracts and ABIs](../sdk-reference/contracts-and-abis.md) for the full `gasTiers` helper API.
