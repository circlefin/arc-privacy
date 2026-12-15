# Deploying Contracts

APS does not allow top-level contract creation (`to: address(0)`). Instead, approved deployers create contracts through the `ContractFactory` predeploy (`0x360000000000000000000000000000000000000a`) using `CREATE2`.

## Check approval and predict addresses

Only accounts approved by the `ContractFactory` owner can deploy (other callers revert with `CallerIsNotDeployer()`). Check your approval first:

```ts
import { contractFactory } from '@circle-fin/arc-privacy'

const approved = await contractFactory.isDeployer(aps, account.address)
```

Compute the `CREATE2` address locally before deploying with `predictAddress` (sequential) or `predictDeterministicAddress` (custom 32-byte `salt`). Both accept either `initCode` or a 32-byte `initCodeHash`:

```ts
import { encodeDeployData } from 'viem'
import { contractFactory } from '@circle-fin/arc-privacy'

const initCode = encodeDeployData({ abi, bytecode, args: [account.address] })

const sequentialAddr = contractFactory.predictAddress(aps, {
  deployer: account.address,
  deploymentNonce: await contractFactory.deploymentNonce(aps),
  initCode,
})

const deterministicAddr = contractFactory.predictDeterministicAddress(aps, {
  deployer: account.address,
  salt,
  initCode,
})
```

Use `deployDeterministic` with a random salt if you want deployed addresses unlinked from your deployment count.

## Deploy a contract

`contractFactory.deploy` and `contractFactory.deployDeterministic` submit the deployment transaction, wait for the APS receipt, and return `{ address, receipt, commitment, arcTransactionHash, arcBlockNumber }`:

```ts
import { ApsDeploymentError, ApsGasTier, contractFactory, queryApsNonce } from '@circle-fin/arc-privacy'

try {
  const { address, receipt } = await contractFactory.deploy(aps, {
    initCode,
    nonce: await queryApsNonce(aps),
    gasTier: ApsGasTier.High,
  })
  console.log(`Deployed at ${address} in Arc block ${receipt.blockNumber}`)
} catch (error) {
  if (error instanceof ApsDeploymentError) {
    const outcome = Object.keys(error.submission.receipt.result)[0]
    console.error(`Deployment failed: ${outcome}`)
  } else {
    throw error
  }
}
```

`ApsDeploymentError` means the deployment executed in APS and reverted or halted (inspect `error.submission.receipt`). `ApsSubmissionError` means the transaction failed before execution (no receipt). For manual transaction building, use `contractFactory.deployRequest` or `contractFactory.deployDeterministicRequest`.

## Solidity rules for APS contracts

Keep four rules in mind when writing contracts for APS:

1. `msg.sender` in the constructor is `ContractFactory`, not your deployer key. Pass initial owners and roles as explicit constructor arguments instead of using `owner = msg.sender`.
2. Do not use `BALANCE` or `SELFBALANCE`. APS has no native balances, so either opcode halts execution (`OpcodeNotFound`). Avoid helpers that check `address(this).balance`.
3. Keep `initCode` within the gas tier's calldata cap (32,320 bytes at default `High` tier).
4. If you deploy and initialize in one transaction (`*AndMultiCall`), predict the address and enroll it in `AccessPolicy` in an earlier block first.

See [ContractFactory and APS EVM](../primitives/contract-factory-and-evm.md) for salt formulas, failure modes, and all EVM differences on APS.

## Enroll the contract in `AccessPolicy`

APS contracts are private by default. On networks that deny unenrolled contracts, stage visibility and `queryable` rules through the contract's policy manager before the `AccessPolicy` owner enrolls it:

```ts
import { toEventSelector, toFunctionSelector } from 'viem'
import {
  ApsGasTier,
  EventVisibility,
  FunctionVisibility,
  accessPolicy,
  queryApsNonce,
} from '@circle-fin/arc-privacy'

// 1. AccessPolicy owner assigns the policy manager for `target`.
await accessPolicy.setPolicyManager(asOwner, {
  target,
  policyManager: managerAddress,
  nonce: await queryApsNonce(asOwner),
  gasTier: ApsGasTier.Low,
})

// 2. Policy manager sets function visibility and `queryable` flags.
//    Mark only read-only views queryable; writes run only in transactions.
await accessPolicy.setFunctionPolicies(asManager, {
  target,
  functionSelectors: [toFunctionSelector('balanceOf(address)'), toFunctionSelector('allowance(address,address)')],
  visibility: FunctionVisibility.Restricted,
  queryable: true,
  nonce: await queryApsNonce(asManager),
  gasTier: ApsGasTier.Low,
})
await accessPolicy.setFunctionPolicies(asManager, {
  target,
  functionSelectors: [toFunctionSelector('transfer(address,uint256)'), toFunctionSelector('approve(address,uint256)')],
  visibility: FunctionVisibility.Public,
  queryable: false,
  nonce: await queryApsNonce(asManager),
  gasTier: ApsGasTier.Low,
})

// 3. Policy manager sets event visibility.
await accessPolicy.setEventPolicies(asManager, {
  target,
  eventSignatureHashes: [toEventSelector('Transfer(address,address,uint256)')],
  visibility: EventVisibility.Restricted,
  nonce: await queryApsNonce(asManager),
  gasTier: ApsGasTier.Low,
})

// 4. AccessPolicy owner enrolls `target`.
await accessPolicy.enroll(asOwner, {
  target,
  nonce: await queryApsNonce(asOwner),
  gasTier: ApsGasTier.Low,
})
```

For proxies, enroll the proxy address (not its implementation). Transactions see a new enrollment in the next block, and queries see it once that block finalizes.

## Next steps

- Query your contract's state and logs in [Reading State and Logs](reading-state-and-logs.md).
- Read full factory and EVM rules in [ContractFactory and APS EVM](../primitives/contract-factory-and-evm.md).
- Read full visibility and gas rules in [AccessPolicy](../primitives/access-policy.md).
