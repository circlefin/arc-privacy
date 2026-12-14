# ContractFactory and APS EVM

APS has no top-level contract creation transaction. All top-level deployments go through the `ContractFactory` predeploy (`0x360000000000000000000000000000000000000a`), and contracts run under a small set of APS-specific EVM rules.

## Why top-level `CREATE` is disabled

Sending an `ApsTransaction` with `to: address(0)` is rejected by the enclave before execution (`ZeroAddressTarget`), saves no receipt, and does not advance the private nonce. `@circle-fin/arc-privacy` refuses to sign a transaction with `to: address(0)` (`InvalidApsPayloadError`).

Disabling top-level `CREATE` prevents two problems:

- Cross-sector address collisions: Arc and APS share the 160-bit address format and chain ID. Standard `CREATE` (`keccak256(rlp(sender, nonce))`) would let the same signer and nonce land at identical addresses on both Arc and APS, risking signature replay across sectors (for example on `Permit2`).
- Nonce disclosure: standard `CREATE` addresses let observers derive a deployer's private account nonce.

## How `ContractFactory` works

`ContractFactory` is an upgradeable proxy at `0x3600...000a`, enrolled `AllPublic` in `AccessPolicy`. It deploys contracts using `CREATE2` with caller-namespaced salts so different deployers cannot collide or squat on each other's addresses.

### Deployment modes and salt formulas

Every deployment mixes a 1-byte mode tag and `msg.sender` (`deployer`) into the effective `CREATE2` salt using standard 96-byte `abi.encode` (not `abi.encodePacked`):

| Method | Effective salt | Behavior |
| --- | --- | --- |
| `deploy(bytes initCode)` | `keccak256(abi.encode(uint8(0), deployer, uint256(deploymentNonce)))` | Sequential deployment using a per-caller factory nonce (independent of the private transaction nonce). Counter increments only on success. |
| `deployDeterministic(bytes32 salt, bytes initCode)` | `keccak256(abi.encode(uint8(1), deployer, salt))` | Deterministic deployment. Does not touch `deploymentNonce`. |
| `deployAndMultiCall(bytes initCode, bytes[] calls)` | Sequential salt | Deploys and executes `calls` against the new contract atomically in one transaction. |
| `deployDeterministicAndMultiCall(bytes32 salt, bytes initCode, bytes[] calls)` | Deterministic salt | Deploys deterministically and executes `calls` atomically in one transaction. |

The deployed address follows standard EIP-1014:

```text
address = last20(keccak256(0xff || CONTRACT_FACTORY || effective_salt || keccak256(initCode)))
```

### Permissioned deployer allowlist

Only accounts approved by the `ContractFactory` owner (`addDeployer` / `removeDeployer`) can deploy contracts through the factory. Permissioned deployment prevents untrusted contracts from probing private state through gas side channels (such as measuring `gasleft()` around token calls).

- Any unapproved caller reverts with `CallerIsNotDeployer()`.
- Check approval with `contractFactory.isDeployer(aps, account)` (the list is public).
- Approval checks `msg.sender` and does not inherit to child contracts. If a deployed contract calls `ContractFactory` from its constructor or a post-deploy call, the owner must pre-approve that contract's predicted deterministic address first; otherwise the outer deployment reverts with `DeploymentFailed()` or `PostDeployCallFailed(index)`.
- Removing a deployer stops only future deployments. Existing contracts remain active and the deployer's `deploymentNonce` is preserved.

### Privacy, pre-enrollment, and failure rules

- Hide deploy counts with random salts: `isDeployer` is public, and a sequential address confirms `(deployer, deploymentNonce)` to anyone who knows `initCode`. Use `deployDeterministic` with a random 32-byte salt when you want to avoid revealing your deployment count.
- No factory deployment logs: `ContractFactory` emits no event on deployment (only `DeployerAdded` and `DeployerRemoved`), so deployments do not leak deployer-to-contract links in public logs. Read the deployed address from the call's return value.
- Pre-enrolling for `*AndMultiCall`: on networks that deny unenrolled targets, `AccessPolicy` checks the post-deploy `calls` in `*AndMultiCall` against parent-state enrollment. Precompute the address with `predictDeterministicAddress`, have the policy manager stage an allowing policy (such as `Public` on `initialize`), and have the `AccessPolicy` owner enroll that address at least one block before running `deployDeterministicAndMultiCall`.
- Failure errors and dropped revert data: empty `initCode` reverts with `EmptyInitCode()`. `initCode` larger than `49,152` bytes halts behind the proxy and surfaces as an empty revert (`output: "0x"`) rather than `DeploymentFailed()`. If the constructor fails, hits an occupied address, returns empty runtime code, or executes a disallowed opcode, the factory reverts with `DeploymentFailed()`. If a post-deploy call fails, it reverts with `PostDeployCallFailed(index)`. Neither `DeploymentFailed()` nor `PostDeployCallFailed(index)` forwards inner revert bytes.
- Constructor `msg.sender`: during the constructor and all `*AndMultiCall` calls, `msg.sender` is `ContractFactory`, not the transaction signer. Pass initial owners and role holders as explicit constructor arguments instead of assigning `owner = msg.sender` (which would lock ownership on the factory or require a post-deploy `transferOwnership` call). For `Ownable2Step` contracts that set `owner = msg.sender` in the constructor, a post-deploy `transferOwnership` call only nominates `pendingOwner`; `newOwner` must call `acceptOwnership()` in a later transaction, and nominating the wrong address locks ownership.

## APS EVM differences summary

Contracts deployed on APS run standard EVM bytecode with these differences from Arc L1:

| Area | Behavior on APS |
| --- | --- |
| Gas and value | Execution is gasless and zero-value inside the enclave (`msg.value == 0`, gas price `0`). Gas is prepaid on Arc L1 via the selected gas tier. |
| `BALANCE` and `SELFBALANCE` | Disabled. Executing either opcode halts with `OpcodeNotFound`. Avoid helpers that read `address(this).balance` (such as OpenZeppelin's `Address.functionCall` or `Create2.deploy`, or `Multicall3.getEthBalance`). |
| Private nonces | Every account has a private APS nonce separate from its Arc L1 nonce. Read it with `queryApsNonce`. Executed transactions (including reverts and halts) increment it; rejected or dropped submissions do not. `nonce == 2^64 - 1` (`MAX_UINT64`) is rejected before execution (and by the SDK with `InvalidApsPayloadError`) because the EVM cannot increment it. |
| Top-level `CREATE` | Disabled (`to: address(0)` is rejected before execution). Use `ContractFactory`. Deployed contracts can still execute nested `CREATE` / `CREATE2`. |
| Precompiles | Standard Ethereum precompiles plus PQ (`0x1800...0004`) and `ApsMessenger` (`0x1800...0005`). The entire `0x1800...0000` through `0x1800...00ff` range holds `0xef` placeholder code in genesis (so `getCode` / `Code` returns `0xef` for all of them), while only `0x1800...0004` and `0x1800...0005` execute as active precompiles and calls to any other address in the range fail. |
| Queries | Every `Call` query (private, permit, or public) runs in `STATICCALL` mode with a fixed `10,000,000` gas limit and can enter only functions marked `queryable` in `AccessPolicy`. |
| Initcode size limit | Standard EIP-3860 limit (`49,152` bytes) applies, though default `High` tier padding limits calldata to `32,320` bytes (~32 KB of initcode). |
| Contract code visibility | Contract bytecode (including `immutable` values) is public via `arc_privacySector_getCode` and `Code` queries. Never embed secrets in bytecode or immutables. |
| `tx.origin` | In a delegated `Call` query with `runAs`, `tx.origin` is the `grantor` for the entire call tree. Never use `tx.origin` for authorization. |

## SDK usage (`contractFactory.*`)

```ts
import { ApsGasTier, contractFactory, queryApsNonce } from '@circle-fin/arc-privacy'
import { encodeDeployData, toHex, type Hex } from 'viem'

// 1. Check whether your signer is an approved deployer
const allowed = await contractFactory.isDeployer(aps, account.address)
if (!allowed) throw new Error('Account is not an approved APS deployer')

// 2. Build initCode with explicit owner argument (do not rely on constructor msg.sender)
const initCode = encodeDeployData({
  abi: myContractAbi,
  bytecode: myContractBytecode,
  args: [account.address],
})

// 3. Predict a deterministic address locally before deploying (or for pre-enrollment)
const salt: Hex = toHex(crypto.getRandomValues(new Uint8Array(32)))
const predicted = contractFactory.predictDeterministicAddress(aps, {
  deployer: account.address,
  salt,
  initCode,
})

// 4. Deploy deterministically (returns deployed address + full APS receipt)
const nonce = await queryApsNonce(aps)
const { address, receipt } = await contractFactory.deployDeterministic(aps, {
  salt,
  initCode,
  nonce,
  gasTier: ApsGasTier.High,
})
console.log('Deployed at:', address, 'matches prediction:', address === predicted)

// Sequential deployment alternative:
const factoryNonce = await contractFactory.deploymentNonce(aps)
const predictedSeq = contractFactory.predictAddress(aps, {
  deployer: account.address,
  deploymentNonce: factoryNonce,
  initCode,
})
const seqResult = await contractFactory.deploy(aps, {
  initCode,
  nonce: nonce + 1n,
  gasTier: ApsGasTier.High,
})
```

For `deployAndMultiCall` or `deployDeterministicAndMultiCall`, call `writeApsContract` with `contractFactoryAbi` and `aps.chain.contracts.contractFactory`.

## Related pages

- [Deploying Contracts](../getting-started/deploying-contracts.md) for a step-by-step deployment walkthrough.
- [AccessPolicy](access-policy.md) for pre-enrollment and policy setup before calling a deployed contract.
- [Gas Tiers and Padding](gas-tiers-and-padding.md) for initcode size limits per tier.
