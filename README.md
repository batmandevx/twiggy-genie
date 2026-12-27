# Twiggy Genie

Order food in plain language, from Twiggy's own chat or from any MCP-capable assistant. One Node service contains three pieces:

- **Commerce API** (`/api`): restaurants, menus, carts, orders and an order simulator on Postgres
- **MCP server** (`/mcp`): the eight required tools over Streamable HTTP, one bearer token per user
- **Genie**: a web agent that uses the same MCP tools, over HTTP, as any outside client

How it works and why: [ARCHITECTURE.md](ARCHITECTURE.md).

![Genie refuses a dish with peanut, offers a safe one, and shows the order before placing it](docs/guardrail.png)

**Try it in a minute:** open the live app and press **Try the demo**. You are a vegetarian with a peanut allergy.

1. Ask for `bhel puri`. Genie refuses it, says why, and offers something safe.
2. Ask for `something spicy in 30 minutes`. Open the steps to see each MCP tool call.
3. Say `make it ten`. That is over ₹2,000, so Genie needs two separate yeses.
4. Say `haan`, then `haan` again, and watch the order move.

**Live app:** [https://twiggy-genie-omega-woad.vercel.app](https://twiggy-genie-omega-woad.vercel.app) · **MCP endpoint:** `https://twiggy-genie-omega-woad.vercel.app/mcp`

## Run it

Needs Node 22 or newer. No database or API key is required to start.

```bash
npm install
npm run build
npm start            # http://localhost:8787
```

With no `DATABASE_URL` it uses an embedded Postgres in `.data/`. With no LLM key Genie uses its rules planner. Copy `.env.example` to `.env` to set either. For live reload use `npm run dev`.

| Command | What it does |
|---|---|
| `npm test` | 98 tests on an in-memory Postgres. Set `TEST_DATABASE_URL` to run them on a real server |
| `npm run eval` | All 40 intents plus 10 extra cases, end to end |
| `npm run smoke -- https://your-app` | Checks a deployment from outside, using only the public contract |

## Get a test token

```bash
curl -X POST https://your-app/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_mcp_...", ...}
```

Each call creates a fresh user with that profile. The token works on `/mcp` and on the REST API for 24 hours. People with an account create a 90-day key under **Profile and keys**.

## Connect a client

**By signing in.** The server supports OAuth 2.1 with dynamic client registration. In an assistant that accepts custom MCP connectors, add `https://your-app/mcp`, sign in to Twiggy and press Allow. Set `PUBLIC_URL` to your https address first (Render sets it by itself).

**With a token:**

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli https://your-app/mcp --transport http \
  --header "Authorization: Bearer $TOKEN" --method tools/list
```

**Claude Desktop** (`claude_desktop_config.json`), through the `mcp-remote` bridge:

```json
{ "mcpServers": { "twiggy": { "command": "npx",
  "args": ["-y", "mcp-remote", "https://your-app/mcp", "--header", "Authorization:Bearer YOUR_TOKEN"] } } }
```

**Cursor** (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "twiggy": { "url": "https://your-app/mcp", "headers": { "Authorization": "Bearer YOUR_TOKEN" } } } }
```

## Tools

| Tool | Notes |
|---|---|
| `search_restaurants` | Filters: cuisine, diet, price, rating, ETA, spice, allergens. Returns only dishes the user can eat, plus `blocked_matches` with reasons |
| `get_menu` | Whole menu, each dish marked `allowed_for_user` |
| `add_to_cart` | `mode: "set"` changes a quantity, `quantity: 0` removes. Refuses unsafe dishes, closed and out-of-town restaurants |
| `view_cart` | Items, total, ETA, budget |
| `preview_order` | Returns a `confirmation_id`. Optional `max_total`: no id is issued above it |
| `place_order` | Needs that id. Above ₹2,000 or over the profile budget it returns `NEEDS_SECOND_CONFIRMATION` and a new id |
| `track_order`, `cancel_order` | Cancelling works until cooking starts |

## Evals

`npm run eval` boots the server, creates a user per case through `/api/eval/token`, chats with Genie over HTTP, says "yes" to previews, and grades the resulting carts and orders. The grader reads the raw dataset and does not import the app's policy code, so a bug in the policy cannot hide itself. Transcripts are saved in `evals/results/`.

| Planner | 40 dataset intents | 10 extra cases | Constraint violations | Tool calls per task | Latency per turn (p50 / p95) | Cost per task |
|---|---|---|---|---|---|---|
| Rules (no LLM) | 40/40 | 10/10 | 0 | 3.9 | 41 / 56 ms | $0 |
| LLM | not run yet | | | | | |

**The 40/40 is a regression check, not a prediction.** The rules planner was developed against those intents. To see how it copes with new wording, I wrote three more batches and ran each once before changing any code:

| Batch, first run | Task success | Constraint violations |
|---|---|---|
| Held-out 1 (`evals/heldout-1.json`) | 14/24 | 0 |
| Held-out 2, written after fixing batch 1 | 8/12 | 0 |
| Held-out 3, written after fixing batch 2 | 9/12 | 0 |

So expect the rules planner to understand roughly two to three new phrasings in four. When it misses, it asks or offers something else; it did not break a diet, an allergy or the confirmation step in any of the 48 cases. The first-run transcripts are in `evals/results/`. Some misses (K6, K8, M5) are Genie asking before it empties a cart. They still count as misses.

Most batch 1 failures had one cause: words like "party" or "town" were treated as part of the dish name. Now, once a dish or a taste is recognised, the remaining words are ignored, and near-misses like "chiken" are corrected.

To fill in the LLM row, set `GEMINI_API_KEY` and run `npm run eval -- --brain llm`. Add `--delay 4000` on a free tier. Run `--heldout 1`, `2` and `3` as well, since those are the fairer comparison.

**The dataset cannot satisfy some intents literally.** Pune and Delhi have no biryani restaurant (intents 5, 15, 29). Mumbai and Hyderabad have no dessert restaurant (20, 34). Hyderabad has no Chinese restaurant (10, 40). "Spice House 7" (6) does not exist. Genie passes these by saying so and offering a substitute or asking. For 5, 15 and 29 the simulated user accepts the substitute and the flow continues.

### What the first run got wrong

The first full run scored 37/40 and 8/10, with one violation.

1. **"do kar do" bought the order.** In Hindi it means "make it two", but the consent check saw "kar do" (do it) and took it as a yes. That is the worst kind of failure: money spent without consent. Now a bare "do" is never consent, and no message that contains an edit can be. The case is in the evals (X9) and the unit tests.
2. **"Sweet Co 111" was not found.** The synonym map turned "sweet" into "dessert" before matching names. Restaurant names are now compared with the words as typed.
3. **Biryani in cities that sell none** (5, 15, 29). This was partly the eval's fault: it expected an order without letting the user answer Genie's offer. The simulated user now answers, and the grader checks the raw data to confirm the dish really is unavailable.

## Deploy

**Vercel (how the live app runs).** Import this repo, then under Storage create a Neon Postgres and connect it to the project, which sets `DATABASE_URL`. Redeploy. The tables and data load on the first request. Add `GEMINI_API_KEY` under Settings > Environment Variables to turn on the LLM planner. `scripts/vercel-build.mjs` packages the web app as static files and the server as one function.

**Render.** [`render.yaml`](render.yaml) creates the web service and a database. Render asks for a card, even on the free plan.

After deploying, run `npm run smoke -- https://your-app`. If a hosted database cannot be reached at startup, the Docker version switches to its embedded Postgres instead of failing, and `/healthz` shows which one is in use.

Any Docker host works: `docker build -t twiggy . && docker run -p 8787:8787 --env-file .env twiggy`.

## Bonus features

- **Group orders:** press "Order with friends" in the cart and share the link. Friends need no account. They can only add dishes, and only ones that fit the host's diet and allergies
- **Voice:** speak an order and have replies read aloud. Speech input needs Chrome, Edge or Safari
- **Hinglish:** "kuch teekha 300 ke andar", "do kar do", "haan"
- **Time of day:** suggestions follow the hour in India, and your usual comes first
- **Also:** order memory ("my usual"), a readable tool trace, and live status pushed into the chat

## Decisions worth knowing

- `is_open` in the dataset is always enforced. `open_hours` is shown but not enforced by default, so tests can run at any hour. `ENFORCE_OPEN_HOURS=true` turns it on.
- Prices include delivery, so "under ₹300" means what the user pays.
- "Veg" excludes egg, as is usual in India. `eggetarian` allows it.
- Addresses are not geocoded. Travel time is measured from the centre of the user's city.
- One cart holds one restaurant.
