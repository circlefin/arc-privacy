<p align="center">
  <a href="https://www.arc.io/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/arc-logo-light.svg">
      <img alt="Arc" src="docs/assets/arc-logo-dark.svg" height="104">
    </picture>
  </a>
</p>

<h1 align="center">Arc Privacy</h1>

<p align="center">
  Build private, auditable applications on Arc with the Arc Privacy Sector.
</p>

<p align="center">
  <a href="https://www.arc.io/"><img src="https://img.shields.io/badge/Arc-Website-0052FF" alt="Arc website"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache%202.0-blue.svg" alt="Apache 2.0 license"></a>
  <img src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white" alt="Node.js 20 or later">
  <img src="https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white" alt="TypeScript">
</p>

> [!NOTE]
> Arc Privacy Sector (APS) is under active development. Its interfaces may change before the first release.

APS runs EVM transactions and keeps contract state inside an enclave. Clients sign transactions and queries with EIP-712 and encrypt them to the enclave with HPKE, so Arc sees ciphertext rather than private execution data.

## What's here

| | Resource | Description |
| --- | --- | --- |
| **SDK** | [`@circle-fin/arc-privacy`](arc-privacy/) | TypeScript primitives for signing, encryption, RPC, wallets, query permits, token bridging, and APS contracts, plus enclave test helpers at `@circle-fin/arc-privacy/testing`. Works with viem, ethers, and EIP-1193 wallets. |
| **Guides** | [Getting started](docs/privacy-sector/getting-started/setup-and-context.md) | Set up a context, send private transactions, deploy contracts, read state and logs, use browser permits, and bridge USDC. |
| **Docs** | [APS documentation](docs/privacy-sector/README.md) | Full docs covering the [SDK reference](docs/privacy-sector/sdk-reference/README.md), [APS primitives](docs/privacy-sector/primitives/README.md), [architecture](docs/privacy-sector/architecture/README.md), and [protocol reference](docs/privacy-sector/architecture/protocol-reference.md). |
| **Example** | [Private ERC-20](examples/p-erc20/) | Runnable local example with `AccessPolicy`, private balances, restricted logs, transfers, and auditor grants. |

## How it works

```mermaid
flowchart LR
    App["Your application<br/>EIP-712 + HPKE"]
    Arc["Arc L1<br/>PrivacySector.transact"]
    RPC["Arc RPC<br/>privateQuery / permitQuery"]
    APS["Arc Privacy Sector<br/>Private EVM and state"]

    App -->|"Encrypted tx"| Arc
    Arc -->|"On-chain ciphertext"| APS
    App <-->|"Encrypted query and result"| RPC
    RPC <-->|"Off-chain relay"| APS
```

APS supports familiar EVM workflows while separating the public transaction used to submit ciphertext from the private signer and execution inside the enclave. Privacy is policy-driven through `AccessPolicy`: applications decide which contract functions and events are public, restricted, or private.

## Get started

Requires Node.js 20 or later. Build and type-check the SDK from source:

```sh
cd arc-privacy
npm install
npm run build
npm run typecheck
node scripts/smoke-pack.mjs
```

Then follow [Setup and Context](docs/privacy-sector/getting-started/setup-and-context.md) to connect to an Arc RPC endpoint with APS enabled, or run the [private ERC-20 example](examples/p-erc20/README.md).

Generated SDK files live under `arc-privacy/src/generated/` and in `arc-privacy/src/contracts/generated.ts`. Do not edit them by hand.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for guidance and [SECURITY.md](SECURITY.md) for reporting security issues.

## License

Apache 2.0. See [LICENSE](LICENSE) and [COPYRIGHT](COPYRIGHT).
