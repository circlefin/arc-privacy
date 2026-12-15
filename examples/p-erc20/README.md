# Private ERC-20 on the Arc Privacy Sector

This example deploys `PrivateERC20` (`pTOKN`, 6 decimals) to the Arc Privacy Sector (APS) and uses it with `@circle-fin/arc-privacy` and viem. `src/main.ts` runs these steps on a localdev APS testnet:

1. Approve the issuer as a deployer on `ContractFactory`, deploy the token, set its policies in `AccessPolicy`, and enroll it. `balanceOf` and `allowance` are `Restricted`, every other function is `Public`, and `Transfer` and `Approval` are `Restricted` events. Queries may run only the views.
2. Mint to alice and bob.
3. alice reads her balance. She cannot read bob's.
4. alice sends tokens to bob.
5. alice, bob, and carol read the `Transfer` logs. Only the sender and the recipient see a transfer.
6. alice approves carol. carol reads the allowance, dave cannot, and carol spends part of it.
7. Public queries read the public fields `name`, `symbol`, `decimals`, and `totalSupply`, with no signer.
8. alice grants dave, an auditor, a read of her `Transfer` logs. dave still cannot call `balanceOf` for her account.

A relayer key pays the Arc gas for every private transaction. The token accounts (issuer, alice, bob, carol, dave) are fresh keys with no Arc funds. The `ContractFactory` and `AccessPolicy` owner on localdev is the genesis admin.

The [Arc Privacy Sector documentation book](../../docs/privacy-sector/README.md) explains each SDK call.

## How the token works

### How are balances protected?

`PrivateERC20` is a plain OpenZeppelin ERC-20 with no access checks on reads. The protection comes from its policies in `AccessPolicy`.

On APS the state lives inside the enclave, and a caller reads its own balance only through a signed `Call` query:

1. The caller signs an EIP-712 `ApsQueryRequest`. Its `query` field encodes a `Call` query: an `ApsCallQuery` with `to`, `data`, and a `grantor` (zero to call as itself). The request also holds the hash of a one-time result key and a timestamp.
2. The SDK encrypts the signed query to the enclave public key, and the Arc node relays the ciphertext to the enclave with `arc_privacySector_privateQuery`.
3. The enclave decrypts the query, recovers the signer from the signature, and runs the call as a `STATICCALL` against finalized state, with `msg.sender` set to the signer, because the example sends a zero `grantor`.
4. The enclave encrypts the result to the caller's result key. The node sees only ciphertext, and only the caller can open the answer.

The enclave checks every call into an enrolled contract against `AccessPolicy` before the contract runs. `balanceOf` is `Restricted`, so the enclave allows the call only when the caller is the `account` argument. Any other caller gets a revert with `AccessPolicyDenied()` (`0xc025b49b`), and the token code never runs. A query also runs only the functions marked queryable, here the views, so it cannot run a write. With a zero `grantor`, the caller is the address that signed the query. A nonzero `grantor` makes that account the caller, and only when it has given the signer a grant that covers the call, the function is `Restricted` and queryable, and the grantor is one of its subjects, here the `account` argument of `balanceOf`. Otherwise the enclave answers `Unauthorized` and nothing runs.

`readApsContract` signs and encrypts the query, sends it, and opens the result. `Token.balanceOf` in `src/main.ts` calls it as the reader:

```ts
balanceOf(reader: Account, account: Account): Promise<bigint> {
  return readApsContract(this.contextFor(reader), {
    address: this.address,
    abi: TOKEN_ABI,
    functionName: 'balanceOf',
    args: [account.address],
  })
}
```

### How are allowances protected?

`allowance` is `Restricted` too, so the enclave allows `allowance(owner, spender)` only when the caller is the owner or the spender. `transferFrom` reads the allowance inside the token, without a new call, so the policy does not apply to that read.

### Why enroll after setting the policies?

Once the token is enrolled, the enclave denies every function without a policy. The example sets the policies first, then enrolls, and mints only after that, so the token never holds a balance that its policy does not protect.

### How are transfers hidden?

A transfer is a private transaction. alice signs an EIP-712 `ApsTransaction` and the SDK encrypts it to the enclave. Arc sees only the relayer's `transact` call with the ciphertext. The enclave runs the transfer and keeps the new balances.

`Transfer` and `Approval` are `Restricted` events. The enclave returns a `Transfer` log only to the accounts in topics 1 and 2 (`from` and `to`), and an `Approval` log only to the owner and the spender. For everyone else a `Logs` query leaves the log out, as if it did not exist. Only the signer of a transaction can read its receipt, and the accounts it gives a grant that covers the receipt: a `TransactionReceipt` grant for it, or a global grant.

An account named in a `Restricted` log can share the log with a grant in the Grant Registry. alice's grant lets dave read every `Transfer` that names alice, but not the mint to bob. The grant covers only those logs, so dave still cannot call `balanceOf(alice)`: that needs a grant that covers the call, and a call that names alice as its `grantor`.

The grant still reveals alice's balance. It covers every `Transfer` since the deployment, so dave can add up her mint and her transfers: 1000 - 250 - 120 = 630 pTOKN in the sample run. A later `dataFromBlock` hides the earlier transfers, but dave still sees each change to her balance after that block.

### What is public?

- `name`, `symbol`, `decimals`, `totalSupply`, and `minter` return the same value to every caller. A public query (`readApsContractPublic`, wrapping `queryApsPublicCall`) reads them with only a transport: no signer and no encryption. The call runs from the public caller, the fixed system address `0x360000000000000000000000000000000000000c`, which `AccessPolicy` never admits to a `Restricted` function, so a public query of `balanceOf` gets `AccessPolicyDenied()`.
- `mint`, `transfer`, `approve`, and `transferFrom` are `Public`, so anyone can call them. The contract's checks decide what a call can do: only the minter can mint, and a transfer moves only the caller's tokens or an allowance the caller holds. They are not queryable, so they run only in transactions: queries are free, and a write could show a balance through how it reverts.
- The contract code and its immutable `minter` are readable by anyone, through `arc_privacySector_getCode` or a private `Code` query.
- On Arc, every `transact` call is public (see [What leaks](#what-leaks)).

## Requirements

- Node.js 20 or later
- Foundry
- A localdev APS testnet with its RPC at `http://127.0.0.1:8545`

The example runs only on a localdev APS testnet. Set `ARC_RPC` to change the URL of that testnet. The relayer and the admin default to localdev accounts 0 and 8 of the `test … junk` mnemonic. Set `RELAYER_PRIVATE_KEY` and `ADMIN_PRIVATE_KEY` to change them. The admin key must own both `ContractFactory` and `AccessPolicy`, because only the owner can call `addDeployer`, `setPolicyManager`, and `enroll`.

## Run

Build `@circle-fin/arc-privacy` from the repository root:

```sh
cd arc-privacy
npm install
npm run build
cd ../examples/p-erc20
```

Then install and run the example:

```sh
npm install
forge build
npm start
```

`npm install` copies the built SDK into `node_modules`, and `npm start` runs that copy. After changing the SDK, rebuild it, delete `node_modules/@circle-fin/arc-privacy`, and run `npm install` again.

## Sample output

```text
1. Approve the issuer as a deployer, deploy the token, and enroll it in AccessPolicy
  deployed at 0x42855d16aa5127d00db5a8b5aea8def60bc70a13 in Arc block 3767
  enrolled: balanceOf, allowance, Transfer, and Approval are Restricted, the rest is Public
  queries may run only the views
2. The issuer mints to alice and bob
3. Balances
  alice reads her balance: 1000 pTOKN
  alice reads bob's balance: denied (AccessPolicyDenied)
4. alice sends 250 pTOKN to bob
  alice: 750 pTOKN, bob: 750 pTOKN
5. Transfer logs
  alice sees 2 transfer(s)
    0x0 -> alice: 1000 pTOKN
    alice -> bob: 250 pTOKN
  bob sees 2 transfer(s)
    0x0 -> bob: 500 pTOKN
    alice -> bob: 250 pTOKN
  carol sees 0 transfer(s)
6. alice approves carol for 300 pTOKN
  carol reads the allowance: 300 pTOKN
  dave reads the allowance: denied (AccessPolicyDenied)
  carol spends 120 pTOKN: allowance 180 pTOKN left
7. Public fields, read with public queries and no signer
  name: Private Token, symbol: pTOKN, decimals: 6, totalSupply: 1500 pTOKN
8. alice grants dave, an auditor, her Transfer logs
  dave sees 3 transfer(s)
    0x0 -> alice: 1000 pTOKN
    alice -> bob: 250 pTOKN
    alice -> carol: 120 pTOKN
  dave reads alice's balance: denied (AccessPolicyDenied)
```

The deployed address changes on every run because the issuer is a fresh key. The block number grows as the chain runs.

## What leaks

- Privacy depends on `AccessPolicy`, because the contract has no checks of its own. The token's policy manager can make `balanceOf` `Public` or the whole token `AllPublic`, and each change opens the balances. A policy change also opens past `Transfer` and `Approval` logs, because the enclave reads the policy when it answers a `Logs` query.
- The `AccessPolicy` owner can name a new policy manager for the token at any time, and the new manager can change every policy. The owner can also unenroll the token. On a node that allows unenrolled contracts, this opens the balances. On a node that denies them, as the localdev APS testnet does, it blocks every call into the token instead.
- `totalSupply` is public, so anyone sees each mint as a change in supply. A holder can also subtract its own balance from `totalSupply` and get the sum of all other balances. With two holders, that is the other holder's balance: in the sample run, alice reads 1000 and `totalSupply` is 1500, so she knows bob holds 500. Set `totalSupply` to `Private` in `AccessPolicy` if the supply must stay hidden.
- A spender can learn the owner's exact balance whenever the balance is below the allowance. A `Call` query cannot run `transferFrom`, because it is not queryable, but the spender can send a real `transferFrom` for more than the balance. It reverts with `ERC20InsufficientBalance`, which carries the balance, and the spender's receipt keeps the revert data. The revert also undoes any allowance change, so the spender can repeat this, paying for each transaction.

  Approve only the amount a spender needs. The leak needs an allowance above the owner's balance.
- Receipts include the gas each transaction used. A storage write costs more when the slot was zero, so the gas of a `transfer` shows the sender whether the recipient held pTOKN before.
- The outer `transact` call on Arc is public: the relayer address, the time and the gas tier. In this example one relayer sends every transaction, so an observer can count them and see when each one happened.
