# Encryption and Keys

APS protects private transactions, queries, state-root commitments, and log indices using keys derived from one 32-byte Master Secret Key (MSK) that never leaves enclave memory in plaintext. This page explains how the MSK is created and recovered through distributed AWS KMS threshold sharing, how enclave policy approval prevents host substitution, how protocol keys are derived, and how clients encrypt requests and verify the enclave key.

## Distributed key ceremony and KMS protection

The MSK is created once per network deployment during a key ceremony and split across independent share holders using Shamir secret sharing:

1. A temporary dealer enclave generates a random 32-byte MSK inside enclave memory and derives the network's X-Wing public key (`aps_public_key`).
2. For `N` share holders (`N >= 4`), the dealer validates the threshold `T` satisfies `floor(2N/3) + 1 <= T <= N` and splits the MSK into `N` Shamir shares:
   - Fewer than `T` shares reveal no information about the MSK.
   - Any `T` valid shares reconstruct the exact MSK.
   - Recovery tolerates up to `N - T` unavailable KMS paths at bootstrap time.
3. For each share, the dealer calls AWS KMS `GenerateDataKey` on that share holder's symmetric KMS key using **Nitro Enclaves Recipient mode**. The dealer passes a fresh enclave-generated RSA public key inside a hardware-signed Nitro attestation document. AWS KMS encrypts the plaintext data key to that ephemeral RSA key before returning it, so neither the parent host nor the host's network proxy can read it.
4. Inside the enclave, the dealer decrypts the data key, encrypts the serialized Shamir share with AES-256-GCM and a fresh nonce, and returns only the encrypted share, nonce, KMS-wrapped data key, and `aps_public_key`.
5. The operator saves these fields plus `T` as the ceremony artifact (`ceremony.json`) and stops the dealer enclave. No plaintext MSK, Shamir share, or data key ever leaves the enclave.

On every restart, a runtime enclave starts uninitialized and receives the ceremony artifact, KMS role configuration, and short-lived AWS credentials through `Initialize`. The runtime calls KMS `Decrypt` in Recipient mode for each available share, decrypts at least `T` shares in enclave memory, reconstructs the MSK, checks that the derived `aps_public_key` matches the ceremony artifact, and zeroizes the shares and data keys.

## Enclave role separation and transport security

Ceremony generation and runtime execution are split into two separate binaries and two separate Nitro Enclave Image Files (EIFs) with distinct platform configuration register measurements (PCR0, PCR1, PCR2):

- Dealer EIF: serves only `GenerateMSK`. It links no runtime state or query code and stops permanently once the ceremony completes.
- Runtime EIF: serves `Initialize` and normal APS runtime RPCs. It refuses `GenerateMSK` (`UNIMPLEMENTED`) and refuses runtime RPCs (`FAILED_PRECONDITION`) until `Initialize` completes.

Each share holder's AWS KMS key policy enforces this role separation directly against the hardware attestation:

- An explicit `Deny` blocks `kms:Decrypt` and `kms:GenerateDataKey` whenever `kms:RecipientAttestation:PCR0` is absent.
- `kms:GenerateDataKey` is permitted only for the ceremony role and the approved dealer PCR0, PCR1, and PCR2, and only while the ceremony window is open.
- `kms:Decrypt` is permitted only for approved target roles and approved runtime PCR0, PCR1, and PCR2 values.
- All other cryptographic KMS operations (`Encrypt`, `ReEncrypt`, `GenerateDataKeyWithoutPlaintext`, grants, and key deletion) are prohibited so nobody outside an approved dealer enclave can wrap a chosen key under a share key.

All production AWS KMS connections from enclaves require **TLS 1.3 with hybrid post-quantum key exchange (`X25519MLKEM768`)** and fail closed with no classical fallback. TLS terminates inside the enclave, so the parent host forwards the AWS TLS traffic but cannot read it.

## Signed enclave policy approval

KMS attestation proves what code is running inside an enclave, but it does not stop an untrusted host from passing a rogue ceremony, unapproved KMS keys, or a fake Arc L1 genesis to `Initialize`. Signed enclave policy approval closes that gap.

After a ceremony completes, human security reviewers check the ceremony output and the network's genesis files, then sign the SHA-256 digest of a JSON policy file using a human-only secp256k1 signing key (`ecdsa-secp256k1-sha256`, held in AWS KMS with access denied to release automation). Dealer attestation document verification is not yet enforced automatically. The signed policy binds:

- `chain_id`
- `genesis_hash` (L1 block 0 hash) and `genesis_validator_set_hash` (Keccak-256 of the SSZ-encoded block-1 validator set)
- Monotonic `policy_revision` counter
- Ceremony `threshold` and the exact allowlist of share-holder KMS key ARNs (`kms_key_arn`)
- Ceremony output: `aps_public_key` and `artifact_sha256` (SHA-256 of the canonical `ceremony.json` encoding)

Each runtime enclave compiles in the trusted approver public key and minimum accepted `policy_revision` floor per verified chain. During `Initialize`, before making its first KMS call, the runtime:

1. Verifies the policy signature against its compiled approver public key and checks `policy_revision` against its compiled floor.
2. Checks that the host-supplied `chain_id`, `genesis_hash`, and genesis validator set match the signed policy.
3. Checks that the ceremony artifact's canonical SHA-256, threshold, share IDs, and `aps_public_key` match the signed policy.
4. Decrypts each share exclusively against the `kms_key_arn` listed in the verified policy rather than trusting any key ARN from the host.

> On `localdev`, the runtime verifies the signed enclave policy against a compiled non-secret test approver key. On `privacynet`, the runtime currently runs without policy enforcement.

## Deterministic keys derived from the MSK

Once the runtime recovers the 32-byte MSK in memory, it derives four protocol keys deterministically via HKDF-SHA256:

| Key | Size / Type | HKDF-SHA256 derivation | Purpose |
| --- | ----------- | ---------------------- | ------- |
| X-Wing HPKE keypair (`aps_public_key`) | 1,216-byte public key, 32-byte private seed | Step 1: salt = `be32(version)`, info = `arc-aps-communication-hkdf-global-key-seed-info-v1` (96-byte seed). Step 2: salt = none, info = `arc-aps-communication-hkdf-global-keypair-info-v1` (96-byte IKM) into X-Wing `derive_key_pair`. | Decrypts client transactions, signed queries, and permit queries. |
| State-root key (`StateRootKey`) | 32-byte HMAC-SHA256 key | Salt = none, info = `arc-aps-state-root-hkdf-key-info-v1`. | Computes and verifies the HMAC-SHA256 commitment to the 32-byte APS state root in Arc block headers. |
| Log-index key (`LogIndexKey`) | 32-byte HMAC-SHA256 key | Salt = none, info = `arc-aps-log-index-hkdf-key-info-v1`. | Computes pseudorandom 32-byte `logIndex` values as `HMAC-SHA256(key, be64(chain_id) \|\| be64(block_number) \|\| be64(log_position))` so gaps do not reveal hidden logs. |
| Sector signer (`SystemAccount`) | 32-byte secp256k1 private key | Salt = `be32(version) \|\| be32(counter)` (starting at `0`, retrying if not a valid secp256k1 scalar), info = `arc-aps-message-bridge-hkdf-system-account-info-v1`. | Signs deterministic RFC 6979 APS-to-Arc message batch transactions on `MessageBridge`. |

Every enclave that reconstructs the same MSK derives the exact same keys.

## Client-enclave HPKE suite

All private traffic between clients and the enclave uses RFC 9180 HPKE in base mode with a post-quantum hybrid KEM:

| Parameter | Value | SDK constant |
| --------- | ----- | ------------ |
| KEM | X-Wing (draft 06: hybrid ML-KEM-768 + X25519) | |
| KDF | HKDF-SHA256 | |
| AEAD | AES-256-GCM | |
| Mode | RFC 9180 base mode | |
| Public key length | 1,216 bytes | `XWING_PUBLIC_KEY_SIZE` |
| Encapsulated key length | 1,120 bytes | `XWING_ENCAPSULATED_KEY_SIZE` |
| AEAD authentication tag | 16 bytes | |
| Wire layout | `encapsulated_key (1,120 B) \|\| aead_ciphertext` (no length prefix) | |
| Total HPKE overhead | 1,136 bytes per ciphertext | `TRANSACTION_HPKE_OVERHEAD_SIZE` |

Each protocol direction uses a distinct `(info, aad)` domain-separation pair so a ciphertext sealed for one path cannot open on another:

| Direction | `info` | `aad` | SDK constants | SDK helper |
| --------- | ------ | ----- | ------------- | ---------- |
| Transaction request | `arc-aps-transaction-hpke-global-key-info-v1` | `arc-aps-transaction-hpke-global-key-aad-v1` | `TRANSACTION_HPKE_GLOBAL_KEY_INFO`, `TRANSACTION_HPKE_GLOBAL_KEY_AAD` | [`sealTransactionWire`](../sdk-reference/crypto-rpc-and-errors.md#sealtransactionwire) |
| Signed query request | `arc-aps-query-hpke-global-key-info-v1` | `arc-aps-query-hpke-global-key-aad-v1` | `QUERY_HPKE_GLOBAL_KEY_INFO`, `QUERY_HPKE_GLOBAL_KEY_AAD` | [`sealQueryWire`](../sdk-reference/crypto-rpc-and-errors.md#sealquerywire) |
| Permit query request | `arc-aps-permit-query-hpke-global-key-info-v1` | `arc-aps-permit-query-hpke-global-key-aad-v1` | `PERMIT_QUERY_HPKE_GLOBAL_KEY_INFO`, `PERMIT_QUERY_HPKE_GLOBAL_KEY_AAD` | [`sealPermitQueryWire`](../sdk-reference/crypto-rpc-and-errors.md#sealpermitquerywire) |
| Query response | `arc-aps-query-hpke-user-response-info-v1` | `arc-aps-query-hpke-user-response-aad-v1` | `QUERY_HPKE_USER_RESPONSE_INFO`, `QUERY_HPKE_USER_RESPONSE_AAD` | [`openApsQueryResult`](../sdk-reference/queries-and-results.md#openapsqueryresult) |

## Two-layer sign-then-seal envelopes

Every private transaction, signed query, and permit query uses two layers:

1. Inner signed ABI wire: the client signs an EIP-712 struct (`ApsTransaction`, `ApsQueryRequest`, or `ApsPermit`) with its secp256k1 EOA key and ABI-encodes the matching wire struct (`SignedApsTransactionWire`, `SignedApsQueryWire`, or `PermitApsQueryWire`) as a single canonical ABI tuple.
2. Outer HPKE ciphertext: the client seals that wire to `aps_public_key` using the matching `(info, aad)` label pair.

Transactions have one extra step between encoding and sealing: **ISO/IEC 7816-4 padding**. Before sealing, the client appends a single `0x80` marker byte (`TRANSACTION_PADDING_MARKER`) followed by zero bytes up to the chosen tier's payload size (`GasTiers.gasTierPayloadSize(gasTier)`). The resulting HPKE ciphertext is always `payloadSize + 1,136` bytes. In `@circle-fin/arc-privacy`, [`padTransactionWire`](../sdk-reference/transactions.md#padtransactionwire) and [`sealApsTransaction`](../sdk-reference/transactions.md#sealapstransaction) apply padding automatically, and [`decodeApsTransactionAnswer`](../sdk-reference/transactions.md#decodeapstransactionanswer) strips padding when decoding a `Transaction` query answer. Queries and query answers are not padded.

Public query methods (`arc_privacySector_call`, `arc_privacySector_getLogs`, `arc_privacySector_getCode`, `arc_privacySector_getTransactionReceipt`) use neither layer: they send and return plaintext JSON.

## Ephemeral query keys versus permit session keys

To receive an encrypted answer, every private query carries a 1,216-byte X-Wing `resultPublicKey` in its wire envelope whose Keccak-256 hash matches the signed `resultKeyHash`:

- Signed queries (`arc_privacySector_privateQuery`): generate a fresh random X-Wing key pair per query with [`generateResultKeyPair`](../sdk-reference/crypto-rpc-and-errors.md#generateresultkeypair) (never derive it from a seed). Because each query has a unique result key, an attacker cannot replay an older encrypted answer from a different query.
- Permit queries (`arc_privacySector_permitQuery`): a browser wallet signs one `ApsPermit` that commits to a single ephemeral X-Wing `resultKeyHash` generated in the browser session. All queries sent under that permit reuse that result key pair for the permit's lifetime (see [`withApsPermit`](../sdk-reference/permits.md#withapspermit) and [Query Permits](../primitives/query-permits.md)). Keep the session's private result key in memory only and discard it when the session ends.

## Enclave public key trust and pinning

Clients fetch `aps_public_key` through `arc_privacySector_getPublicKey`, which returns a 1,216-byte `0x`-prefixed hex string. **That RPC response is not signed.** A compromised or malicious RPC endpoint that substitutes its own X-Wing public key can decrypt every transaction and query sent through it and forge every private query answer.

Protect against key substitution by using an RPC endpoint you trust or by pinning the network's published `aps_public_key` from the key ceremony output:

```ts
import { apsPrivacynet, defineApsChain } from '@circle-fin/arc-privacy'

const pinnedChain = defineApsChain({
  ...apsPrivacynet,
  enclavePublicKey: '0x...', // 1,216-byte published aps_public_key
})
```

When a chain defines `enclavePublicKey`, [`createApsContext`](../sdk-reference/setup-and-wallets.md#createapscontext) and [`createApsConnection`](../sdk-reference/setup-and-wallets.md#createapsconnection) compare the RPC response against the pinned key and throw `EnclavePublicKeyMismatchError` if they differ. Built-in chain definitions pin no key yet, so without pinning the client trusts the fetched key. `aps_public_key` stays unchanged across enclave restarts and changes only when a network runs a new key ceremony.

## Freshness windows and replay protection

Transactions and queries prevent replay differently because only transactions reach consensus:

| Payload | Mechanism | Rule |
| ------- | --------- | ---- |
| `ApsTransaction` | `nonce` + `expiry` | Private `nonce` must equal the signer's current APS nonce. Block timestamp must not exceed `expiry`. Both fields are signed. |
| `ApsQueryRequest` | `signedAt` + `resultKeyHash` | Checked against the enclave's wall clock `now` (Unix seconds): `now - 90 <= signedAt <= now + 30`. Sign immediately before sending. |
| `ApsPermit` | `signedAt` + `resultKeyHash` | Checked against the enclave's wall clock `now` (Unix seconds): valid on `[signedAt - 30, signedAt + 1800)` (`PERMIT_LIFETIME_SECS`, 30 minutes). |

The query window is intentionally asymmetric: 90 seconds in the past leaves room for signing latency, while 30 seconds in the future limits pre-signed batches. Checking against the enclave's wall clock rather than block timestamps keeps block producers out of query freshness and keeps queries working during a chain stall. In a Nitro Sandbox the enclave requires only that it reads its clock from `kvm-clock`, which is assumed, pending AWS confirmation, to come from the instance that hosts it; treat that clock as one the host may be able to move. Always sign a fresh `ApsQueryRequest` when retrying a failed query.

## Related pages

- [Execution and Finality](execution-and-finality.md) for how `StateRootKey` verifies state-root commitments in Arc headers.
- [Privacy Model and Pitfalls](privacy-model.md) for HPKE trust boundaries, key pinning risks, and metadata limits.
- [Protocol Reference](protocol-reference.md) for EIP-712 domains, wire structs, and canonical encoding rules.
- [Crypto, RPC, and Errors](../sdk-reference/crypto-rpc-and-errors.md) for HPKE helpers and protocol constants in the SDK.
