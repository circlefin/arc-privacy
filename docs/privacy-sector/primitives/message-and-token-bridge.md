# Message and Token Bridge

Cross-sector messaging moves data and tokens between public Arc L1 (`ARC_SECTOR_ID = 1`) and private APS (`APS_SECTOR_ID = 2`). Both sectors share a `MessageBridge` contract at `0x3600000000000000000000000000000000000005` backed by the `ApsMessenger` precompile at `0x1800000000000000000000000000000000000005`.

## Architecture and message lifecycle

Each sector deploys two components:

- `MessageBridge` (`0x3600...0005`): pure Solidity bridge handling `sendMessage`, `approveMessage`, `receiveMessage`, `deliverMessageBatch`, sector signers, and message status tracking. Enrolled `AllPublic` on APS.
- `ApsMessenger` (`0x1800...0005`): protocol precompile callable only by the local `MessageBridge`. It assigns the monotonic outbound `index`, emits `MessageSent` under the `MessageBridge` address, charges destination gas upfront, and dispatches or queues the message.

Every message has a canonical ID and content digest:

```text
messageId = keccak256(abi.encodePacked(sectorId, index))
digest    = keccak256(abi.encode(message))
```

### Two-step ingress (`UNKNOWN` -> digest -> `RECEIVED`)

Inbound delivery on the destination `MessageBridge` splits into two steps:

1. `approveMessage(message)`: callable only by the registered sector signer for `message.sectorId`. Stores `digest(message)` under `messageStatus[messageId]`. Reverts with `MessageAlreadyApproved` if the ID is already approved.
2. `receiveMessage(message)`: callable by anyone once approved. Checks that `messageStatus[messageId]` equals `digest(message)`, sets `messageStatus[messageId]` to `RECEIVED` (`1`) before forwarding to prevent re-entrancy, verifies `target` has code, emits `MessageReceived`, and calls `IMessageExecutable.receiveMessage(messageId, sectorId, sender, payload)`. The receiver must return `IMessageExecutable.receiveMessage.selector`. On the unbounded `receiveMessage` path, if the receiver reverts with non-empty revert data up to 1,024 bytes, `MessageBridge` reverts with `MessageDeliveryReverted(message, reason)`. It reverts with `MessageDeliveryFailed(message)` for empty reverts (such as out-of-gas), reverts larger than 1,024 bytes, codeless targets, wrong or short return selectors, or on the bounded batch delivery path. Either revert rolls back the `RECEIVED` write and the log so the message stays approved and retryable.

Inspect ingress state with `messageStatus(bytes32 messageId)`:

| `messageStatus(messageId)` | Meaning |
| --- | --- |
| `0x0000...0000` (`UNKNOWN`) | Message has not been approved on the destination sector yet. |
| `0x0000...0001` (`RECEIVED`) | Message was delivered to `target`. Further calls revert with `MessageAlreadyReceived`. |
| Any other `bytes32` value | The approved `digest(message)`. Approval succeeded, but delivery has not succeeded yet (or reverted). Any caller can retry by calling `receiveMessage(message)`. |

### Delivery stipend and permissionless retry

Protocol-funded first delivery gives each destination handler a bounded `200,000`-gas stipend (`MAX_MESSAGE_GAS`) in both directions, and reads the receiver acknowledgement through a fixed 32-byte return buffer so a hostile target cannot burn extra gas with huge return data.

If a receiver reverts or exceeds the `200,000`-gas stipend, approval stays committed as `digest(message)`. Any EOA can read the original `Message` from the source sector's `MessageSent` log and call `receiveMessage(message)` on the destination `MessageBridge`, which forwards all available caller-funded gas.

## Arc-to-APS vs APS-to-Arc delivery

| Property | Arc -> APS (Inbound) | APS -> Arc (Outbound) |
| --- | --- | --- |
| Timing | Synchronous, delivered in the same Arc block | Asynchronous, delivered at the start of Arc block `N+1` |
| Max payload | `2,048` bytes (`MAX_PAYLOAD_LENGTH`) | `2,048` bytes (`MAX_PAYLOAD_LENGTH`) |
| Delivery mechanism | Two enclave system calls from `APS_PROTOCOL_CALLER` (`0x3600...0006`): `approveMessage`, then `receiveMessage` | One fee-exempt leading Arc system transaction calling `MessageBridge.deliverMessageBatch(Message[])` |
| Batch limit | Delivered per `MessageSent` log in block log order | Up to `16` messages per leading batch system transaction |
| Receipts and logs | No APS transaction receipt. Successful delivery logs appear in `Logs` queries with `source: { Message: messageId }` and the message's `submissionIndex`. Failed `receiveMessage` adds no logs. | Ordinary Arc system transaction receipt on Arc L1. Per-message failures emit `MessageDeliveryDeferred` without failing the rest of the batch. |
| Retry path | Call `receiveMessage(message)` in a private APS transaction (produces a receipt with `Transaction`-sourced logs). | Call `receiveMessage(message)` in a public Arc transaction. |

Notes on delivery behavior:

- `AccessPolicy` always admits the protocol's `approveMessage` call into APS `MessageBridge`, even if `MessageBridge` is frozen (`AllPrivate`). The receiver contract itself must still be enrolled with `receiveMessage` allowed as `Public`, or delivery reverts and awaits retry.
- In an APS-to-Arc batch, `deliverMessageBatch` runs all `approveMessage` calls first before attempting any delivery leg, so a failing handler never blocks approval of later messages in the batch.
- Because `sendMessage` charges destination gas (at least `270,480` gas) upfront, a single protocol-funded first delivery (`200,000`-gas stipend) cannot trigger a nested cross-sector reply on its own; a caller-funded `receiveMessage` retry can.

## Token Bridge (shielding and unshielding USDC)

The Token Bridge is built on `CrossChainTokenService` and per-token `TokenManager` contracts over `MessageBridge`. It is deployed after genesis, so its addresses vary by network and must be configured on your chain object via `defineApsChain`:

- `contracts.tokenBridge.arcService`: `CrossChainTokenService` proxy on Arc L1 (called for shields).
- `contracts.tokenBridge.apsService`: `CrossChainTokenService` proxy on APS (called for unshields).
- `contracts.tokenBridge.tokenId`: `bytes32` token identifier. Each service resolves its sector's token address (`resolveTokenAddress`) and `TokenManager` (`resolveTokenManager`) from `tokenId`.

### Fee quotes and `zeroFeeQuote()`

Every `crossChainTransfer` call takes a version-prefixed signed fee quote. The bridge's PrivacySector fee service charges zero fees and accepts only a quote with zero total and zero fee token. `zeroFeeQuote()` returns that exact quote (version byte `0x01` followed by an empty `QuoteItem[]`, zero expiry, zero fee token, zero nonce, and 65 zero bytes of signature).

### Key constraints and privacy notes

- Separate allowances: `tokenBridge.shield` and `tokenBridge.unshield` only send `crossChainTransfer`. Approve the source sector's `TokenManager` first with `tokenBridge.ensureArcAllowance` or `tokenBridge.ensureApsAllowance`.
- Low-tier unshield size limit: with `zeroFeeQuote()`, the ABI-encoded signed wire of an unshield `crossChainTransfer` is `1,312` bytes. The default `Low` tier payload holds at most `1,279` bytes before the `0x80` padding marker, so an unshield never fits `Low`. Calling `tokenBridge.unshield` with `ApsGasTier.Low` throws `InvalidApsPayloadError` before signing. `tokenBridge.unshield` defaults `gasTier` to `ApsGasTier.High` (`ApsGasTier.Medium` also fits the wire).
- Enrolled APS fee service: every unshield calls the APS fee service even at zero fee. If that fee service is not enrolled in `AccessPolicy`, unshields revert.
- Cross-sector transfers are public: `MessageBridge` carries the amount and recipient in public messages (`MessageSent` and `TransferDelivered`). A shield links the Arc sender to the APS recipient, and an unshield links the APS signer to the Arc recipient.

## SDK usage (`tokenBridge.*` and `messageBridge.*`)

Ensure the source sector's `TokenManager` allowance (`ensureArcAllowance` or `ensureApsAllowance`), call `tokenBridge.shield` or `tokenBridge.unshield`, extract the `messageId` with `messageBridge.parseMessageSent`, and poll delivery with `messageBridge.waitForApsDelivery` (public, no permit needed) or `messageBridge.waitForArcDelivery`:

```ts
import {
  messageBridge,
  tokenBridge,
} from '@circle-fin/arc-privacy'

const amount = 1_000_000n // 1 USDC (6 decimals)

// Shield from Arc to APS and wait for APS delivery (no permit needed)
await tokenBridge.ensureArcAllowance(aps, { amount })
const shieldReceipt = await tokenBridge.shield(aps, { amount, recipient: account.address })
const [shieldMsg] = messageBridge.parseMessageSent(aps, shieldReceipt.logs)
await messageBridge.waitForApsDelivery(aps, shieldMsg.messageId)

// Unshield from APS to Arc (auto-fetches nonce, defaults to ApsGasTier.High) and wait for Arc delivery
await tokenBridge.ensureApsAllowance(aps, { amount })
const unshield = await tokenBridge.unshield(
  aps,
  { amount, recipient: account.address },
  { throwOnRevert: true },
)
const [unshieldMsg] = messageBridge.parseMessageSent(aps, unshield.receipt.result.Success.logs)
await messageBridge.waitForArcDelivery(aps, unshieldMsg.messageId)
```

See [Bridging USDC](../getting-started/bridging-usdc.md) for the full end-to-end walkthrough, including chain configuration and token approvals.

## Related pages

- [Bridging USDC Walkthrough](../getting-started/bridging-usdc.md) for a complete end-to-end bridging example.
- [AccessPolicy](access-policy.md) for `MessageBridge` enrollment and `approveMessage` gate exceptions.
- [Gas Tiers and Padding](gas-tiers-and-padding.md) for why unshields require `Medium` or `High`.
