# Denylist and Compliance

APS includes an independent `Denylist` contract checked before every private transaction executes. Applications integrating APS USDC or `Permit2` also need to follow specific nonce and allowance rules to preserve privacy.

## Independent APS `Denylist`

The APS `Denylist` (`0x3600000000000000000000000000000000000009`) is an upgradeable genesis predeploy separate from Arc L1's mempool denylist. It has its own proxy admin, owner (`addDenylister`, `removeDenylister`), and denylister (`denylist`, `unDenylist`) roles, seeded as distinct keys so compromising a denylister does not grant roster control.

### Pre-execution check

Arc L1 cannot see the inner APS signer inside an encrypted `transact` payload. To block denylisted accounts even when a clean EOA relays the outer transaction, the enclave checks the APS `Denylist` before running any private transaction:

1. The enclave decrypts the ciphertext, checks canonical encoding, and recovers the APS signer.
2. After checking `expiry` and rejecting `to == address(0)`, the enclave reads `denylisted[signer]` and `denylisted[to]` directly from `Denylist` storage (no EVM gas is charged).
3. If either the recovered signer or the top-level target `to` is denylisted, the enclave rejects the transaction before EVM execution.

When a transaction is rejected by the denylist:

- The outer Arc `transact` call still succeeded and paid the tier's gas on Arc L1.
- The enclave saves no receipt (`queryApsReceipt` returns `undefined`), adds no entry to commitment history, and does not increment the signer's private nonce.
- `@circle-fin/arc-privacy` cannot pre-check the APS `Denylist` before signing because denylist membership is private.

### Privacy of denylist state

`Denylist` is enrolled `PerEntry` in `AccessPolicy`:

- `isDenylisted(account)` is `Restricted` to `account` (and any authorized grantee).
- `Denylisted(address indexed account)` and `UnDenylisted(address indexed account)` events are `Restricted` to `account`.
- Because the enclave's pre-execution check reads `Denylist` storage directly, `AccessPolicy` visibility rules do not affect enforcement.

`AccessPolicy` hides direct reads of `isDenylisted`, but the target check can still reveal membership indirectly. If anyone sends a private transaction targeting an address, a clean address produces a receipt once finalized, while a denylisted target is rejected and never produces a receipt before expiry.

### Scope boundary

The APS `Denylist` check covers only the recovered APS signer and the top-level `to` address of `PrivacySector.transact` submissions. It does not cover:

- Inbound `MessageBridge` deliveries: protocol-injected Arc-to-APS deliveries run under `APS_PROTOCOL_CALLER` (`0x3600...0006`) with no recovered user signer, so they bypass this check.
- Inner token-transfer recipients and nested call targets: an APS USDC `transfer(recipient, amount)` sets top-level `to` to APS USDC, not `recipient`. Blocking a recipient from receiving or holding APS USDC is handled by APS USDC's own `blacklister` role.
- Arc-denylisted carrier EOAs: Arc L1 enforces its own denylist at mempool admission, separate from APS.
- Cross-sector synchronization: Arc's denylist and APS's denylist are independent lists and must be kept in sync operationally.

## APS USDC and `Permit2` privacy and security notes

Applications that interact with APS USDC (`FiatTokenV2_2`) or `Permit2` (`0x000000000022D473030F116dDEE9F6B43aC78BA3`) should follow four rules to avoid cross-sector replay and state probing.

### 1. `localdev` EIP-712 domain overlap with Arc USDC

Sign APS USDC `permit` and EIP-3009 authorizations under APS USDC's EIP-712 domain (`name()`, `version()`, network `chainId`, and APS USDC's address as `verifyingContract`).

On `localdev`, APS USDC is predeployed at `0x3600000000000000000000000000000000000000` with `name: "USDC"` and `version: "2"`, which is identical to Arc USDC's address and domain. Because both sectors share the same chain ID:

- An Arc USDC `permit` or EIP-3009 signature also verifies on APS USDC on `localdev`, and vice versa.
- A `Permit2` signature for `0x3600...0000` also verifies on both sectors on `localdev`.

On other networks (including `privacynet`), APS USDC is deployed after genesis at its own address so signatures for one sector do not verify on the other.

### 2. EIP-3009 nonce probing

On APS USDC, `authorizationState(authorizer, nonce)` is `Restricted` to `authorizer`, but `transferWithAuthorization`, `receiveWithAuthorization`, and `cancelAuthorization` are `Public`. Those write functions check whether `(authorizer, nonce)` is unused before verifying the signature, so an invalid signature reverts with a different reason for a used or canceled nonce than for an unused one.

Because write functions are not `queryable`, an attacker cannot probe them with free `Call` queries, but can test many pairs in one gas-paying `Multicall3` transaction. Always generate EIP-3009 nonces as cryptographically random 32-byte values rather than counters. On `localdev`, `AuthorizationCanceled(authorizer, nonce)` is `Public`, so calling `cancelAuthorization` reveals `authorizer` and `nonce` to any `Logs` querier.

### 3. `Permit2` `SignatureTransfer` nonce probing

On `Permit2`, `nonceBitmap(owner, wordPos)` is `Restricted` to `owner`, and all `Permit2` events are `Restricted` to `owner` (and `spender`, where present). However, `permitTransferFrom` and `permitWitnessTransferFrom` mark an owner's nonce bit as used before verifying the signature.

A gas-paying transaction (or a `Multicall3` batch) submitting a guessed nonce with an invalid signature can tell whether that nonce was already used. Always generate `Permit2` `SignatureTransfer` nonces randomly rather than sequentially.

### 4. `transferFrom` allowance probing

An approved spender can probe an owner's APS USDC balance up to its approved allowance by submitting `transferFrom` transactions, because APS USDC checks the balance before writing state. `transferFrom` is not `queryable`, so each probe costs a transaction, and APS USDC revert strings do not reveal exact balances, but the receipt status still reveals whether `balance >= amount`. Approve only the allowance a spender actually needs.

## Checking your own denylist status with the SDK

Because `isDenylisted(account)` is `Restricted` to `account`, any signer can check its own status with `readApsContract`:

```ts
import { APS_DENYLIST_ADDRESS, readApsContract } from '@circle-fin/arc-privacy'
import { parseAbi } from 'viem'

const denylistAbi = parseAbi([
  'function isDenylisted(address account) view returns (bool)',
])

const isBlocked = await readApsContract(aps, {
  address: APS_DENYLIST_ADDRESS,
  abi: denylistAbi,
  functionName: 'isDenylisted',
  args: [account.address],
})
```

An authorized grantee can read another account's status by passing `{ runAs: targetAccount }` as the third argument to `readApsContract`.

## Related pages

- [AccessPolicy](access-policy.md) for `AccessPolicy` visibility rules, `queryable` flags, and governance roles.
- [GrantRegistry](grant-registry.md) for subject-issued read delegation.
- [Privacy Model and Pitfalls](../architecture/privacy-model.md) for broader metadata and side-channel considerations.
