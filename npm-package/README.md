# verisa

Is the model behind an AI API the one you pay for?

`verisa` sends the same prompts to an endpoint and to the model maker's own API, then compares the answers statistically. It works with any OpenAI-compatible API, on your own keys. It uses the same open maths as [verisa.xyz](https://verisa.xyz).

## Test an endpoint

```sh
npm install -g verisa

export VERISA_KEY=...        # the endpoint you want to test
export VERISA_REF_KEY=...    # the model maker's own API
verisa check --model my-model --url https://api.provider.com/v1 --ref-url https://api.maker.com/v1 -n 60
```

Both sides through OpenRouter, each pinned to one provider:

```sh
export OPENROUTER_API_KEY=...
verisa check --model moonshotai/kimi-k3 --provider <provider-tag> --ref-provider moonshotai -n 200
```

In PowerShell, set a key with `$env:VERISA_KEY = "..."`.

Every prompt makes 3 calls: one to the target, two to the reference. The reference is asked twice to learn how much it varies by itself.

| Reading | Meaning |
|---|---|
| `match` | no difference found |
| `inconclusive` | p < 0.01, run more probes |
| `different` | p < 0.001 with at least 200 probes |
| `pending` | fewer than 30 usable answers |

A reading is your own measurement, not a published Verisa verdict. "Different" does not say why: a quantized copy, a system prompt or other settings can cause it too. "Match" means no difference was found, not proof that there is none.

Keys are read from the environment and sent only to the URL they belong to. Nothing is sent to Verisa.

## Check Verisa's own results

```sh
verisa status            # the live board
verisa proof             # what was tested, and when
verisa verify <epoch>    # download a closed epoch, rebuild the prompts, recompute every result
```

`status` and `verify` have data once epochs are running and closed.

## Library

```js
import { check, verify } from 'verisa';

const { reading, result } = await check({
  target:    { url: 'https://api.provider.com/v1', key: process.env.VERISA_KEY, model: 'my-model' },
  reference: { url: 'https://api.maker.com/v1', key: process.env.VERISA_REF_KEY, model: 'my-model' },
  probes: 60,
});
```

Also exported: `evaluate`, `generateProbes`, `similarity`, `verifyEpoch`, `status`, `proof`.

Node 18 or newer. MIT. Code: https://github.com/verisaxyz/verisa
