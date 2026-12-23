<p align="center">
  <a href="https://verisa.xyz"><img src="brand/verisa-x-kit/banner/verisa-banner-x-1500x500.jpg" alt="Verisa: the touchstone for AI models" width="100%"></a>
</p>

<p align="center"><img src="brand/verisa-x-kit/logo/verisa-logo-512.jpg" alt="Verisa logo" width="112"></p>

<h1 align="center">Verisa</h1>

<p align="center">
  <a href="https://verisa.xyz">Website</a> · <a href="https://x.com/verisaxyz">X</a> · <a href="https://www.npmjs.com/package/verisa">npm</a>
</p>

**The touchstone for AI models.** Live at [verisa.xyz](https://verisa.xyz). Verisa checks whether the model behind a third-party AI API is the one you pay for.

The same prompts go to a provider's endpoint and to the model maker's own API. The answers are compared statistically, and the results are published with the raw data. Once the contracts are deployed, verdicts are also posted on Robinhood Chain (chain id 4663).

Live: **https://verisa.xyz** · status board, raw data, on-chain links · machine-readable summary at [`/llms.txt`](https://verisa.xyz/llms.txt)

## Test an endpoint yourself

```
npm install -g verisa
verisa check --model <id> --url <provider base URL> --ref-url <maker base URL>
```

Runs on your own keys, with the same maths. Source in [`npm-package`](npm-package), package on [npm](https://www.npmjs.com/package/verisa).

## How a verdict is made

- **Probes.** Every epoch uses a fresh probe set (maths, code output, strict JSON, logic, counting, facts) generated from a secret seed. The set's hash is published when the epoch opens (and committed on-chain once the contracts are live); the set itself is revealed at close, so nobody can change the test afterwards.
- **Calls.** Each probe goes to the target endpoint and twice to the maker's reference API, at the same time. Background runs ask every endpoint of a model at that same moment, so they share the two reference answers (marked `shared` in the raw data). `temperature 0`, `top_p 1`, fixed `max_tokens`. OpenRouter calls pin the provider with `allow_fallbacks: false`. Access is bought the normal way, like any user.
- **Test 1, similarity.** Exact match, first-8-token agreement and character 3-gram cosine. Gap = sim(ref, ref) − sim(target, ref). One-sided paired sign-flip permutation, 20 000 rounds, seeded.
- **Test 2, embeddings.** Deterministic hashed n-gram embedding (256 dims), linear-kernel MMD on paired answers, sign-flip permutation, 4 000 rounds.
- **Decision.** Combined p = Bonferroni (2 × min).
  `match` p ≥ 0.01 · `inconclusive` p < 0.01 · `mismatch` p < 0.001 **and** ≥ 200 probes **and** ≥ 3 independent hunters · `pending` under 30 probes.
- **Validation first.** A model only enters an epoch after the detector passes on it: reference vs itself must match, a different model must be caught (`engine/validate.mjs`).
- **Records.** Every call is committed in a Merkle `dataRoot` and published with the raw answers after the reveal.

## Contracts (Robinhood Chain, 4663)

Not deployed yet. Addresses will be listed here after the Verisa contracts are deployed.

Providers stake USDG to be listed; a confirmed mismatch is slashed and shared with the hunters whose probes found it. Source in [`chain/contracts`](chain/contracts), addresses in `chain/deploy-4663.json` once deployed.

## Layout

```
server.mjs        web + JSON API (no build step)
public/           the site
engine/
  lib/            config, probes, llm, runner, stats, merkle, chain, epoch, store
  cli.mjs         operator commands
  keeper.mjs      the loop: open, house runs, close, settle
  validate.mjs    detector check before any model is listed
  test/           unit + end-to-end (local chain + mock API)
chain/            Solidity contracts, Hardhat tests, deploy script
npm-package/      the `verisa` CLI and library on npm
deploy/           keeper service and activation script
```

## Run it

```
npm install && (cd chain && npm install && npx hardhat compile)
npm test                         # engine: unit + end-to-end on a local chain with a mock API
(cd chain && npx hardhat test)   # contracts
cp .env.example .env             # add an OpenRouter key to run real checks
npm start                        # http://localhost:5995
npm run doctor                   # what is configured (never prints secrets)
```

Operator commands: `npm run engine -- targets | open [days] | house [n] | close | settle | hunters <epoch> | smoke [model] [n] | status`.

## Token page and studio

- `GET /api/token` is public: CA (once set), links, burned share of supply, and the buyback & burn log.
- `/studio` is the owner's panel: it sets the CA and links, and runs manual buybacks and burns. It is a separate service with its own system user, not part of this repository, because it can hold a buyback wallet. The site only reads its public view over localhost (`STUDIO_URL`), and every buyback and burn is shown with its transaction.

## Trust points, stated openly

- The aggregator computes verdicts off-chain and posts them; the raw data is public so anyone can recompute.
- An arbiter resolves disputes. The owner can rotate roles.
- "Independent hunters" means different wallets. One person can hold several; free Scans are limited per network, but that is not proof of identity.
- Nothing on-chain proves who runs an endpoint. A tag claimed by two addresses counts for neither until the operator names the right one in `data/providers.json`.
- The contracts are not audited.
- Verisa is a test for AI models. It is not an investment and makes no promise of returns.

## License

MIT
