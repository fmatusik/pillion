# Pillion agent

The owner writes in plain language what should happen with calls ("gdy jadę, odbieraj od żony, a resztę tylko
pokazuj"). The agent turns that into rules, tests them on simulated calls, looks for conflicts, asks when something is
unclear, and shows a proposal. After the owner approves it, the Android phone downloads the rules and applies them
without this server.

One owner, one process, one JSON file. TypeScript on `node:http`; Ajv is the only production dependency.

## Who decides what

The model only drafts. These points are enforced in code, not in the prompt:

- Every draft is validated against `contracts/rule.schema.json`. The id, the version and `declineConfirmed` never come
  from the model.
- The server tests the final set of drafts itself before it shows a proposal ([proposal.ts](src/agent/proposal.ts)), so
  no draft is offered untested and no result is out of date. This does not cost a model call.
- Only a request of the logged-in owner approves a proposal. If it contains a `decline` rule, the request also needs
  `confirmDecline: true`, which is a separate checkbox on the page.
- The page describes rules from their data, not in the model's words.
- One message uses at most 6 model calls, and a day (UTC) at most `DAILY_MODEL_LIMIT`. Failed attempts count too.
- If the agent runs out of calls or no model answers, the drafts so far are tested, shown and marked as unfinished.

The conversation, including the contact names in it, is sent to OpenRouter and to the provider of the chosen model.

## Environment

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPENROUTER_BASE_URL` | none, required | Everything before `/chat/completions`. It must point to a gateway that adds the key: this server has no key and sends no `Authorization` header. |
| `OPENROUTER_MODELS` | `nvidia/nemotron-3.5-super-vl:free`, `recursive/flint-v1.1:free`, `nvidia/nemotron-3.5-lightning:free` | Separated by commas or spaces, tried in order. The server does not start if one does not end in `:free`. |
| `DAILY_MODEL_LIMIT` | `45` | Model calls per UTC day. |
| `DEMO_MODEL_LIMIT` | off | Turns on the public demo at `/demo`. The number is how many model calls per UTC day all visitors share, apart from `DAILY_MODEL_LIMIT`; `0` is a demo with the fixed script only. |
| `PUBLIC_URL` | `http://localhost:<PORT>` | The origin that browsers and the phone use. Requests from another origin are refused, so it must be exact. With `https` the session cookie is `Secure`. |
| `DATA_DIR` | `data` in the working directory | Holds `state.json` and `owner.json`, readable only by their owner. |
| `PORT` | `8080` | |
| `FAKE_MODEL` | off | `1` uses a fixed script instead of a model, and the page says so. Refused with `NODE_ENV=production`. |

## Run it locally

Node 22.18 or newer runs the tests from the TypeScript sources. The built server needs Node 20 or newer.

```sh
npm ci
npm test
npm run build
FAKE_MODEL=1 npm start
```

In another terminal, in the same directory and with the same `DATA_DIR`, `PORT` and `PUBLIC_URL`:

```sh
node dist/owner-link.js
```

This prints a login link. Every new link ends older links and all web sessions; paired phones stay connected. The
running server notices the change at once.

The scripted model understands only a few words: `odbieraj`/`odrzucaj`, `gdy jadę`, `żona`, `ważni`, `nieznane`,
`wszystkie`, `resztę`, the same in English, and names in quotes.

## Public demo

`/demo` is the same page for anyone, without a login. Every visitor gets their own rules and conversation, which exist
only in memory and are removed after two hours without use. A test call shows what the phone would do with it. The demo
has no way to the owner's rules, conversation, sessions or phones ([demo.ts](src/demo.ts)).

A visitor gets a real model while at least 6 of the shared calls are left, and at most 18 calls. After that, and for ten
minutes after no model answered, the fixed script answers and the page says so. There are at most 200 visitors at a time
and 60 messages for each.

## Package it

```sh
scripts/package.sh
```

This writes `build/pillion-agent.tar.gz` with one folder, `pillion-agent`: the compiled server, the page, the schema and
the production dependencies. Unpack it anywhere and run `node dist/server.js` inside. It needs the npm registry or a
warm npm cache while packaging, nothing afterwards.

## On a Fly.io Sprite

The agent runs on one Sprites 2 Sprite, with 1 CPU and 1 GB of memory.

1. Create the Sprite, cap its cost and open its address. The agent itself lets in only the owner and paired phones.

   ```sh
   fly sprites create pillion --skip-console --max-cpus 1 --max-ram-gb 1
   fly sprites spend-limit set pillion 1
   fly sprites config update pillion --url-auth public
   ```

2. In the Fly.io dashboard, under **Connectors**, add a **Custom API** connector named `openrouter`: base URL
   `https://openrouter.ai/api/v1`, your OpenRouter key as a `Bearer` token in the `Authorization` header, and the name
   prefix `pillion` as Sprite access. The key stays with Fly.io. The Sprite never sees it.
3. Deploy. Run this again for every update.

   ```sh
   scripts/package.sh
   scripts/deploy.sh pillion
   ```

4. Print a login link:

   ```sh
   scripts/login-link.sh pillion
   ```

The link is needed once, on the first device. After pairing, the button **Change rules** in the Android app opens the
chat already logged in ([contracts/api.md](../contracts/api.md)). A new login link does not stop a paired phone from
doing this. To shut out a lost phone, disconnect it on the page.

`deploy.sh` asks the Sprite for the address of the connector and of the Sprite itself, and stops if one is missing.
`DAILY_MODEL_LIMIT` and `DEMO_MODEL_LIMIT` are passed on if they are set. The data is in `/home/sprite/data`, outside the unpacked folder.

A Sprite stays awake while a request is open, so the answer to a message is streamed as one JSON object per line, from
the first moment to the end.

## Data file

Every change replaces `state.json` as a whole. If the file is damaged the server says so and does not start, and it
does not touch the file. Delete or repair it by hand. A damaged `owner.json` is replaced by `owner-link`.

Only SHA-256 hashes of the owner token, sessions, phone tokens and the pairing code are stored. The log has the route,
status and duration of requests, and never text, names, tokens or codes.
