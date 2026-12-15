# Transactions and Receipts

Read your private nonce, send private transactions, handle errors, and wait for receipts.

## Read your private nonce

Each account has an APS nonce separate from its public Arc nonce. Fresh accounts start at `0n`:

```ts
import { queryApsNonce } from '@circle-fin/arc-privacy'

const nonce = await queryApsNonce(aps) // bigint
```

`queryApsNonce` reads finalized blocks only. If you send multiple transactions before earlier blocks finalize, increment the nonce locally. Passing a second argument (`queryApsNonce(aps, account)`) reads another account's nonce when you hold a grant for it.

## Send a private transaction

Use `writeApsContract` for ABI-typed contract calls. It encodes calldata, signs and seals the transaction, sends it to `PrivacySector.transact`, and waits for the APS receipt:

```ts
import { ApsGasTier, apsExecuted, isSuccess, writeApsContract } from '@circle-fin/arc-privacy'

const { receipt } = await writeApsContract(aps, {
  address: counter,
  abi: counterAbi,
  functionName: 'increment',
  nonce,
  gasTier: ApsGasTier.Low,
})
if (!isSuccess(apsExecuted(receipt))) throw new Error('increment() did not succeed')
```

For raw calldata, use `submitApsTransaction` with an `ApsTransaction`:

```ts
import {
  ApsGasTier,
  apsExecuted,
  apsExpiry,
  isSuccess,
  submitApsTransaction,
  type ApsTransaction,
} from '@circle-fin/arc-privacy'

const transaction: ApsTransaction = {
  nonce,
  to: '0x0000000000000000000000000000000000002000',
  data: '0xdeadbeef',
  expiry: apsExpiry(), // defaults to 120 seconds from now
  gasTier: ApsGasTier.Low,
}

const { receipt, commitment, arcTransactionHash, arcBlockNumber } = await submitApsTransaction(aps, transaction)
const executed = apsExecuted(receipt)
if (!isSuccess(executed)) {
  throw new Error(`Private transaction failed: ${Object.keys(executed)[0]}`)
}
```

Both helpers return whenever the transaction ran inside APS, even if it reverted or halted. Always check `isSuccess(apsExecuted(receipt))`. Use `apsReturnData(executed)` to read return bytes (throws `ApsExecutionError` on revert or halt).

### Choosing `expiry` and `ApsGasTier`

- `apsExpiry(windowSeconds = 120)` sets the Arc block timestamp deadline. Pass a wider window (such as `apsExpiry(300)`) when a browser or hardware wallet waits for user confirmation.
- Pick the smallest tier that fits your call: `ApsGasTier.Low` (`0`) for everyday calls, `ApsGasTier.Medium` (`1`) for unshields and medium calls, and `ApsGasTier.High` (`2`) for contract deploys and large batches. See [Gas Tiers and Padding](../primitives/gas-tiers-and-padding.md#default-tier-settings) for exact gas limits, payload sizes, and calldata caps.

## Step-by-step and hardware-wallet signing

If you need to split sealing and sending, use `sealApsTransaction` and `privacySector.transactRequest`:

```ts
import {
  privacySector,
  sealApsTransaction,
  waitForApsTransactionReceipt,
  waitForArcReceipt,
} from '@circle-fin/arc-privacy'

const { ciphertext, commitment } = await sealApsTransaction(aps, transaction)
const hash = await walletClient.sendTransaction(privacySector.transactRequest(aps, ciphertext, transaction.gasTier))
await waitForArcReceipt(aps, hash)
const receipt = await waitForApsTransactionReceipt(aps, commitment, { expiry: transaction.expiry })
```

`sendApsTransaction` seals, submits on Arc, and returns `{ commitment, arcTransactionHash, arcBlockNumber }` without waiting for the APS receipt.

For external or hardware wallets that `aps.sign` cannot wrap, build and seal the wire manually:

```ts
import {
  apsCommitment,
  apsTransactionTypedData,
  encodeSignedApsTransaction,
  padTransactionWire,
  sealTransactionWire,
} from '@circle-fin/arc-privacy'

const payloadSize = aps.payloadSizes.of(transaction.gasTier)
const signature = await hardwareWallet.signTypedData(apsTransactionTypedData(aps, transaction))
const wire = encodeSignedApsTransaction(transaction, signature)
const ciphertext = await sealTransactionWire(aps, padTransactionWire(wire, payloadSize))
const commitment = apsCommitment(ciphertext)
```

## Errors and payload-size refresh

The SDK checks malformed inputs locally (`InvalidHexError` or `InvalidApsPayloadError`). Invalid `to` (`address(0)`), `nonce` (`2^64 - 1`), past `expiry`, a `0` tier payload size, or an encoded wire that exceeds the cached tier payload size all fail before signing.

Once sealed, any failure from `send` onward in `sendApsTransaction` and `submitApsTransaction` throws `ApsSubmissionError` with `commitment`, `arcTransactionHash` (if sent), and `cause` (such as `ArcTransactionRevertedError`, `WaitTimeoutError`, or `ApsTransactionExpiredError`).

If `transact` reverts because on-chain `GasTiers` payload sizes changed, refresh the cache and submit again:

```ts
await aps.payloadSizes.refresh()
const { receipt } = await submitApsTransaction(aps, transaction)
```

See [Gas Tiers and Padding](../primitives/gas-tiers-and-padding.md) and [Transactions Reference](../sdk-reference/transactions.md) for full submission and rejection rules.

## Wait for a receipt

`waitForApsTransactionReceipt` polls until the block finalizes or `timeoutMs` passes. Pass `expiry` so a rejected transaction fails fast with `ApsTransactionExpiredError` instead of waiting for the full timeout:

```ts
import { apsExecuted, waitForApsTransactionReceipt } from '@circle-fin/arc-privacy'

const receipt = await waitForApsTransactionReceipt(aps, commitment, {
  timeoutMs: 30_000, // default: 60_000
  intervalMs: 500,   // default: 1_000
  expiry: transaction.expiry,
})
const executed = apsExecuted(receipt)
```

For a single non-polling check, call `queryApsReceipt(aps, commitment)`.

### Retry and restart rules

Anyone can copy a published ciphertext from Arc and resubmit it until `expiry`. Before signing a replacement transaction with the same nonce:

1. Wait for `ApsTransactionExpiredError`, or check `queryApsReceipt(aps, commitment)` after a timeout.
2. Check `queryApsNonce(aps)`. If your nonce has not advanced, sign again with the same nonce and a fresh `expiry`.

> Receipts, logs, and commitment histories currently live only in enclave memory. After an enclave restart, older receipts answer `null`, so check `queryApsNonce(aps)` or contract state before resending.

## Read all receipts in a block

Use `queryApsBlockReceipts(aps, blockNumber)` to fetch every receipt you are authorized to see in one finalized block:

```ts
import { ApsBlockReceiptsRejectedError, queryApsBlockReceipts } from '@circle-fin/arc-privacy'

try {
  const match = await queryApsBlockReceipts(aps, 10n)
  if (match !== null) {
    console.log(`Receipts: ${match.receipts.length}, grants used: ${match.grants.length}`)
  }
} catch (error) {
  if (error instanceof ApsBlockReceiptsRejectedError) {
    // The answer exceeds its size cap; query individual commitments with queryApsReceipt instead.
  } else {
    throw error
  }
}
```

It returns `null` when the block is not finalized yet, or `{ receipts, grants }` once finalized. See [Queries and History](../primitives/queries-and-history.md) for block-receipt limits and grant metadata details.

## Next steps

- Deploy smart contracts in [Deploying Contracts](deploying-contracts.md).
- Read private state, logs, and grants in [Reading State and Logs](reading-state-and-logs.md).
- Inspect every transaction helper in [Transactions Reference](../sdk-reference/transactions.md).
