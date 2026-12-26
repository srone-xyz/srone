# SRONE

SRONE is a trading terminal for [Pons](https://ponsfamily.com) tokens on Robinhood Chain, for people who do not want each trade to point at their wallet. On this chain anybody can look up a wallet and see all it ever did. SRONE puts one shared contract, SroneVault, between the wallet and the trade: you pay ETH in, keep a private note, and prove in your browser that the note covers an order. The vault trades, and the chain does not learn whose note paid.

Trade more. Reveal less. See the trade. Not the trader.

## Read this before anything else

This repository is the working code behind https://srone.xyz.

- **What runs today without a contract of ours.** The exposure check (what a wallet shows to everybody, with links to the transactions of its own trades and movements) and the terminal with live Pons tokens and paper trading. Both read Robinhood Chain directly. Paper trading is play money at real prices.
- **The vault is deployed, for the team only.** Its address is below. Only the team wallet named at deployment can deposit until the owner opens it to everybody, and no deposit, trade or withdrawal had run on the real chain on 26 December 2026.
- **Nobody outside has reviewed the contract or the circuit.** A mistake in either could cost everything in the vault. It takes at most 5 ETH of deposits, and withdrawals and buys are each limited to 1 ETH an hour (or a quarter of its ETH, if that is more). These limits slow a thief down; they do not stop one, and nobody can halt withdrawals, not even the owner. If proofs could be forged, about 2.5 ETH could leave a full vault at once and all of it in about an hour and a quarter, because buys are a second way out. Tokens held for users have no hourly limit. `contracts/test/SroneVaultDrain.t.sol` works these numbers out.
- **It hides you only a little, and at first hardly at all.** You are hidden among the people who paid in, and a vault of 5 ETH keeps that group small. Deposits, trades and withdrawals are public; amount and time give people away. The relayer sees IP addresses. In a test with ten simulated users at a time, a simple program linked 33 of 40 withdrawals and 65 of 104 trades to the right depositor from public data alone (`scripts/linking.mts`).
- **Planned and not built:** sign-in with a passkey, a pocket for programs that may only buy and sell, tokens still on their bonding curve, and a larger vault after an outside review.
- **Not claimed:** that this cannot fail, that you cannot be traced, that the proofs resist a quantum computer (they use the curve BN254), or that $SRONE has any value.

## Layout

| Path | What it is |
|---|---|
| `src/app/` | Pages and API routes (Next.js App Router). |
| `src/components/` | Interface: `home/`, `app/` (terminal, account, withdraw, exposure), `wallet/`, `site/`. |
| `src/config/` | `brand.ts` (name, ticker, token address, links), `contracts.ts` (addresses and limits), `evidence.ts` (what was tested). |
| `src/lib/zk/` | Keys, notes, Merkle tree, building a spend, provers for browser and Node. |
| `src/lib/server/` | Market data, exposure check, event list, relayer. |
| `circuits/` | The circuit in Noir, with its tests. |
| `contracts/` | `SroneVault.sol`, `PonsPools.sol`, the generated verifier, and Foundry tests. |
| `scripts/` | Local fork, end-to-end runs, deployment check, recovery without the site. |
| `public/zk/` | Prover files. The browser compares circuit, key, setup and the program of the prover with fixed checksums. |

## Run the tests

Node.js 22 or newer.

```
npm install
npm run typecheck
npm test
```

Contracts use [Foundry](https://book.getfoundry.sh/):

```
cd contracts
bash setup.sh
forge test --no-match-contract Fork
```

The circuit uses Noir 1.0.0-beta.22: `cd circuits && nargo test`.

**Against the real pools.** These runs copy the state of Robinhood Chain into a local chain. No real money is involved, and the keys in them are the public test keys of Foundry.

```
npx tsx --conditions=react-server scripts/fork-cycle.mts      # every action with real proofs, and attacks on the vault
npm run e2e                                                   # the same through the site in Google Chrome (needs playwright)
npx tsx --conditions=react-server scripts/relayer-load.mts    # the relayer under load and abuse
npx tsx scripts/linking.mts <token> <token> <token>           # simulated users, and a program that links them
npm run deploy-local                                          # a local vault to attack yourself
```

`ANVIL=/path/to/anvil` and `PLAYWRIGHT=/path/to/node_modules/playwright` help when they are not found.

### What was checked for this snapshot

26 December 2026, Node.js 25.8.2, Foundry 1.5.1, Noir 1.0.0-beta.22, macOS:

- `npm run typecheck` exit code 0, `npm test` 137 of 137, `npm run build` with every route.
- `nargo test` 23 of 23. `forge test --no-match-contract Fork` 52 of 52: 34 rules and attacks, 12 with real proofs, 5 on how fast a broken vault could be emptied, 1 random campaign of 9,000 calls.
- On a copy of Robinhood Chain: fork suite 4 of 4 with five Pons tokens; `fork-cycle.mts` 23 of 23, once with an instant and once with a graduated token; `e2e-browser.mts` 41 of 41; `relayer-load.mts` 24 of 24 and, with `PART=abuse`, 9 of 9; `linking.mts` with forty simulated users; `verify-deployment` 41 of 41, and it noticed a false owner.
- Deployment of all six contracts used 18,280,248 gas there. A trade uses about 4 million gas, a shared exit of three 9.8 million.

Not run: a deposit, trade or withdrawal on the real chain, a proof on a phone, a browser other than Chrome, a real wallet extension, real attack traffic on the relayer. Nobody outside the team has reviewed the code.

## Look at the site

```
npm install
npm run build
npm start
```

Open http://localhost:7640. Everything but the vault works with no configuration. The relayer says "not configured" until it has a key (see below).

## Contracts

| Contract | Address |
|---|---|
| SroneVault | [`0x6a8b86b0ea7cc661877024dfc29c9daf68d2ac55`](https://robinhoodchain.blockscout.com/address/0x6a8b86b0ea7cc661877024dfc29c9daf68d2ac55) |
| SroneSpendVerifier (proof check) | [`0x528a6dcd386a5d7aa1ba9327d1121d2c47e6236d`](https://robinhoodchain.blockscout.com/address/0x528a6dcd386a5d7aa1ba9327d1121d2c47e6236d) |
| RelationsLib | [`0xf5981e2a6ee731ee480dc0d4f319b1769a100c06`](https://robinhoodchain.blockscout.com/address/0xf5981e2a6ee731ee480dc0d4f319b1769a100c06) |
| ZKTranscriptLib | [`0x74b5de3899ef296c636cdf34ea2abc3cfc672160`](https://robinhoodchain.blockscout.com/address/0x74b5de3899ef296c636cdf34ea2abc3cfc672160) |
| PoseidonT3 (hash library) | [`0x212b06760563eae4b507b55c629aff30269e0e6e`](https://robinhoodchain.blockscout.com/address/0x212b06760563eae4b507b55c629aff30269e0e6e) |
| PoseidonT4 (hash library) | [`0x1ac063e970cee70890a085f6bd738c471bce8cb0`](https://robinhoodchain.blockscout.com/address/0x1ac063e970cee70890a085f6bd738c471bce8cb0) |

Deployed on 26 December 2026 on Robinhood Chain (4663). The source of all six is verified on the explorer.

SroneVault holds the money of its users. It cannot be upgraded and takes no fee. Its owner can pause deposits and trades and can open deposits to everybody, once and for good. The owner cannot move a deposit, cannot stop a withdrawal and cannot change a limit. A withdrawal needs neither this site nor the relayer.

The vault only trades tokens that a Pons factory launched against ETH and that trade in their Uniswap v4 pool. One of the two factories can be upgraded by Pons, after a delay of eight hours. The guide explains what that could do.

## Verify a deployment

```
npm run verify-deployment -- contracts/deployed.json
```

The file lists address and transaction of the six contracts and the constructor values. The script compares creation code, code on the chain, addresses and limits with this repository. It prints PASS or FAIL for each and ends with exit code 0 only if all pass.

## Get your money without this site

```
npm run recover -- <key-file.json>
npm run recover -- <key-file.json> ETH all <receiver>
```

It needs your key file, its password and an RPC of the chain that serves event logs. It prints a transaction that any wallet can send. It sends nothing itself.

## Add the network to your wallet

| Field | Value |
|---|---|
| Network | Robinhood Chain |
| Chain ID | 4663 |
| Currency | ETH |
| RPC | https://rpc.mainnet.chain.robinhood.com |
| Explorer | https://robinhoodchain.blockscout.com |

The site offers to add it when you connect.

## Data sources and limits

- **Tokens and trades:** launch events of the two Pons factories and Swap events of the Uniswap v4 PoolManager, read from the chain RPC and kept in memory. The list shows the busiest tokens of the last minutes. Any other Pons token opens by its address.
- **Dollar prices:** the Chainlink ETH/USD feed on Robinhood Chain. Without an answer, prices are shown in ETH.
- **Exposure check:** token movements of about the last day and the present balance. It counts only what the wallet signed, or what a contract it had allowed did with a Pons token; everything that others only reported stands apart. It is not a full history, says so when something was left out, names nobody, and does not store the address.
- **Vault events:** the site keeps a copy for speed. The browser rebuilds the tree from it and compares the result with the contract. If the copy fails, it reads the chain itself.
- **Rate limits** protect the public RPC. Under heavy use an answer can take longer, and the page shows its age.

## Token

$SRONE is the SRONE token on Robinhood Chain. Contract address: `0xa746edaf2a83d9b46705a1284e3b00ec048f4da9`, also shown on https://srone.xyz. Any other address is not ours. 28,317,601 $SRONE (2.83% of the supply) are in HoodLock lock 872 until 9 January 2027, 08:13 UTC: https://hoodlock.tech/proof/lock/872. It has no promised value. Its features (advanced alerts, extra agent slots, automatic strategies) are a Concept: none exists yet. The vault works the same without the token.

## Deploy your own

1. Build the Docker image, or import the repository into a Next.js host. Run one instance: withdrawals that wait for a shared exit are kept in memory.
2. Set what you need. Nothing is required for the exposure check and paper trading.

| Variable | What it is for | Format |
|---|---|---|
| `SRONE_RELAYER_KEY` | Key of the relayer's own wallet. Without it the relayer is off. Use a new wallet with little ETH. | `0x` and 64 hex characters |
| `SRONE_RELAYER_DAILY_ETH` | Most gas money the relayer may lose in a day: what its fees did not pay back. Default 0.02. | a number such as `0.02` |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Shared store for rate limits and the daily limit. Without it both are kept in memory. | URL and token of an Upstash-compatible store |
| `TRUST_PROXY_HEADERS`, `CLIENT_IP_HEADER` | Behind a proxy: where the visitor's address stands, for rate limits. | `1` and a header name |
| `ROBINHOOD_RPC_URL` | An RPC of your own for the server. | URL |
| `NEXT_PUBLIC_ROBINHOOD_RPC_URL` | An RPC of your own for browsers. Public, so without a secret key in it. | URL |

3. Contracts: the site points at the vault above. For a vault of your own, deploy the six contracts in the order of `src/lib/contracts/creation.json` (`scripts/chain-lib.mts` does it on a local chain), put the addresses and the block into `src/config/contracts.ts` and `contracts/deployed.json`, and run `verify-deployment`.
4. Check that `/` answers 200 and `/api/health` answers ok on your domain.

## Contributing

Fork the repository, branch from `main`, and run `npm run typecheck`, `npm test`, `npm run build` and `forge test` before opening a pull request. For a bug, open an issue with the expected and the actual behaviour and the fewest steps that show it. Keep private keys, key files, passwords and environment values out of issues.

## Security

Please do not open a public issue for a suspected vulnerability. Use GitHub private vulnerability reporting: open the **Security** tab of this repository and choose **Report a vulnerability**. The contracts, the circuit, the relayer and the way the site builds transactions are in scope; wallets, RPC providers, explorers, Pons and Uniswap are not. There is no bug bounty.

## Notices and license

This project's original code is released under the [MIT License](LICENSE). The verifier in `contracts/src/verifiers/` is generated by Barretenberg (Aztec) under Apache-2.0. The fonts Funnel Display, Geist and Geist Mono are under the SIL Open Font License; their texts lie next to the files in `src/fonts/`. Wallet logos belong to their projects and only identify the wallet. The SRONE name, logo and artwork belong to the project and are not licensed for reuse as a brand.

Robinhood, Uniswap and Pons did not make, check or endorse this project.
