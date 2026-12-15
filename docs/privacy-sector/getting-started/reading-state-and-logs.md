# Reading State and Logs

Read private and public contract state, fetch logs, share data with `GrantRegistry`, list your commitments, and recover past transactions. All APS queries read finalized enclave state.

## Private calls

Use `readApsContract` for ABI-typed private reads:

```ts
import { ApsCallError, readApsContract } from '@circle-fin/arc-privacy'

try {
  const count = await readApsContract(aps, {
    address: counter,
    abi: counterAbi,
    functionName: 'count',
  })
  console.log(`count = ${count}`)
} catch (error) {
  if (error instanceof ApsCallError) {
    console.error(`Call failed (${Object.keys(error.result)[0]})`)
  } else {
    throw error
  }
}
```

For raw calldata, use `queryApsCall(aps, to, data)` (throws `ApsCallError` on failure), or call `queryAps` with `apsCallResult` to inspect reverts without throwing:

```ts
import { encodeFunctionData } from 'viem'
import { apsCallResult, apsQueryBody, queryAps } from '@circle-fin/arc-privacy'

const data = encodeFunctionData({ abi: counterAbi, functionName: 'count' })
const result = apsCallResult(await queryAps(aps, apsQueryBody.call(counter, data)))
if ('Success' in result) {
  console.log('Return data:', result.Success)
}
```

Queries are read-only and can only call functions marked `queryable` and visible to your caller in [AccessPolicy](../primitives/access-policy.md).

### Delegated reads with `runAs`

To read another account's `Restricted` view with a grant, pass `{ runAs: grantor }` to `readApsContract` (or `grantor` as the fourth argument to `queryApsCall`):

```ts
const balance = await readApsContract(
  aps,
  { address: apsUsdc, abi: erc20Abi, functionName: 'balanceOf', args: [grantor] },
  { runAs: grantor },
)
```

Without a matching `ContractCallResult` or `Global` grant, the SDK throws `ApsUnauthorizedError`. See [AccessPolicy](../primitives/access-policy.md) and [GrantRegistry](../primitives/grant-registry.md) for nested call rules.

## Public reads with no signer

Public queries read finalized `Public` state without signing or encryption. They need only `{ transport: publicClient }`:

```ts
import { decodeFunctionResult, encodeFunctionData, erc20Abi } from 'viem'
import {
  APS_USDC_ADDRESS_LOCALDEV,
  queryApsPublicCall,
  queryApsPublicCode,
  queryApsPublicLogs,
  queryApsPublicReceipt,
} from '@circle-fin/arc-privacy'

const publicAps = { transport: publicClient }

// 1. Public call
const rawSupply = await queryApsPublicCall(
  publicAps,
  APS_USDC_ADDRESS_LOCALDEV,
  encodeFunctionData({ abi: erc20Abi, functionName: 'totalSupply' }),
)
const totalSupply = decodeFunctionResult({ abi: erc20Abi, functionName: 'totalSupply', data: rawSupply })

// 2. Public logs (max 1,024 blocks; omit emitter to match any contract)
const toBlock = await publicClient.getBlockNumber()
const fromBlock = toBlock > 1023n ? toBlock - 1023n : 0n
const logs = await queryApsPublicLogs(publicAps, { fromBlock, toBlock, emitter: APS_USDC_ADDRESS_LOCALDEV })

// 3. Public contract code
const code = await queryApsPublicCode(publicAps, APS_USDC_ADDRESS_LOCALDEV)

// 4. Public receipt (only exists for succeeded txs with at least one Public log)
const commitments = logs.flatMap((log) => ('Transaction' in log.source ? [log.source.Transaction] : []))
const publicReceipt = commitments.length > 0 ? await queryApsPublicReceipt(publicAps, commitments[0]) : undefined
```

Public queries are unencrypted and unsigned, so a pinned enclave key does not protect them from a dishonest RPC node. Do not poll `queryApsPublicReceipt` waiting for your own transaction (most private transactions emit no `Public` logs); use `waitForApsTransactionReceipt`. See [Queries and History](../primitives/queries-and-history.md) for exact public-query limits and error codes.

## Private logs

Use `queryApsLogs` to fetch finalized logs you are authorized to see (`Public` logs, your own subject logs, and grant-shared logs):

```ts
import { ApsLogsRejectedError, queryApsLogs } from '@circle-fin/arc-privacy'

try {
  const logs = await queryApsLogs(aps, {
    fromBlock: 0n,
    toBlock: 1023n,
    emitter: tokenAddress,
    topics: [],
  })
  for (const log of logs) {
    console.log(log.blockNumber, log.logIndex, log.source)
  }
} catch (error) {
  if (error instanceof ApsLogsRejectedError) {
    console.error(`Logs rejected: ${error.rejection}`) // 'RangeTooWide' or 'AnswerTooLarge'
  } else {
    throw error
  }
}
```

- Pass `address(0)` for `emitter` or an all-zero `bytes32` topic as wildcards (or convert a private filter for public logs with `apsPublicLogsFilter`).
- Ranges span at most 1,024 blocks. Key logs by `(blockHash, logIndex)` rather than sorting by `logIndex`, which is pseudorandom.
- To inspect the grant metadata used to authorize logs, call `queryAps` with `apsQueryBody.logs(...)` and `apsLogsResult`. See [GrantRegistry](../primitives/grant-registry.md) and [Queries and History](../primitives/queries-and-history.md) for metadata limits and fallback rules.

## Share data through `GrantRegistry`

A subject of a `Restricted` resource can grant read access to another account with `grantRegistry.registerGrant` (or `registerGlobalGrant`), update constraints with `updateGrant`, and revoke access with `deactivateGrant`:

```ts
import { pad, toEventSelector } from 'viem'
import {
  APS_USDC_ADDRESS_LOCALDEV,
  ApsGasTier,
  GrantResourceKind,
  apsExecuted,
  grantRegistry,
  isSuccess,
  queryApsLogs,
  queryApsNonce,
} from '@circle-fin/arc-privacy'

const TRANSFER = toEventSelector('Transfer(address,address,uint256)')
const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 3600)

const { receipt, key } = await grantRegistry.registerGrant(asAlice, {
  grantee: carolAddress,
  resource: { kind: GrantResourceKind.EventLog, target: APS_USDC_ADDRESS_LOCALDEV, selector: TRANSFER },
  constraints: { dataFromBlock: fromBlock, dataToBlock: toBlock, expiresAt },
  nonce: await queryApsNonce(asAlice),
  gasTier: ApsGasTier.Low,
})
if (!isSuccess(apsExecuted(receipt)) || key === undefined) throw new Error('registerGrant did not succeed')

// Carol queries Alice's Transfer logs directly; the enclave checks the grant automatically.
const logs = await queryApsLogs(asCarol, {
  fromBlock,
  toBlock,
  emitter: APS_USDC_ADDRESS_LOCALDEV,
  topics: [TRANSFER, pad(aliceAddress)],
})
```

You can also grant access to nonces (`AccountNonce`), specific view calls (`ContractCallResult`), single or block-range receipts (`TransactionReceipt` with `RECEIPT_RANGE_SELECTOR`), commitment histories (`CommitmentHistory`), and signed transactions (`SignedTransaction` / `AccountTransactions`). See [GrantRegistry](../primitives/grant-registry.md) for all resource kinds and examples.

## List commitments and recover past transactions

Use `listApsCommitments` to page through your executed transaction commitments up to the finalized tip:

```ts
import { listApsCommitments, queryApsCommitments } from '@circle-fin/arc-privacy'

const { entries, nextBlock } = await listApsCommitments(aps)

// Single page (for example when reading another account's history with a grant):
const page = await queryApsCommitments(aps, { account: grantorAddress, fromBlock: 0n, toBlock: 500n })
```

To decrypt a past transaction, pass its original `ciphertext` (cached locally or fetched from Arc `TransactSubmitted` logs) to `queryApsTransaction`:

```ts
import { privacySector, queryApsTransaction } from '@circle-fin/arc-privacy'

if (entries.length > 0) {
  const logs = await publicClient.getLogs({
    address: aps.chain.contracts.privacySector,
    fromBlock: BigInt(entries[0].block_number),
    toBlock: BigInt(entries[entries.length - 1].block_number),
  })
  // Fetch a broad range and verify keccak256(ciphertext) === commitment locally.
  const submitted = privacySector.parseTransactSubmitted(aps, logs)
  const ciphertexts = new Map(submitted.map((log) => [log.commitment, log.ciphertext]))

  for (const entry of entries) {
    const ciphertext = ciphertexts.get(entry.commitment)
    if (ciphertext === undefined) continue
    const decoded = await queryApsTransaction(aps, ciphertext)
    if (decoded !== undefined) {
      console.log(decoded.transaction.nonce, decoded.transaction.to, decoded.transaction.data)
    }
  }
}
```

Fetching a broad range instead of filtering `eth_getLogs` by one commitment avoids linking your RPC requests to specific transactions. See [Queries and History](../primitives/queries-and-history.md) and [Privacy Model and Pitfalls](../architecture/privacy-model.md) for pagination and privacy details.

## Next steps

- Avoid repeated wallet prompts in browser apps with [Browser Permits](browser-permits.md).
- Move USDC between Arc and APS in [Bridging USDC](bridging-usdc.md).
- Browse all query helpers in [Queries and Results Reference](../sdk-reference/queries-and-results.md).
