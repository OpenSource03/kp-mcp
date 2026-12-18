# kp-mcp

[🇷🇸 Srpski](README.md) · 🇬🇧 **English**

[![Deploy](https://github.com/OpenSource03/kp-mcp/actions/workflows/deploy.yml/badge.svg)](https://github.com/OpenSource03/kp-mcp/actions/workflows/deploy.yml)
[![CI](https://github.com/OpenSource03/kp-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenSource03/kp-mcp/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/@opensource03/kp-mcp?color=cb3837&logo=npm)](https://www.npmjs.com/package/@opensource03/kp-mcp)
[![npm downloads](https://img.shields.io/npm/dm/@opensource03/kp-mcp?color=cb3837)](https://www.npmjs.com/package/@opensource03/kp-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node](https://img.shields.io/badge/node-%E2%89%A520-brightgreen)](https://nodejs.org)
[![MCP](https://img.shields.io/badge/MCP-compatible-7c3aed)](https://modelcontextprotocol.io)

MCP (Model Context Protocol) server for [kupujemprodajem.com](https://www.kupujemprodajem.com), Serbia's largest classifieds site. Any MCP-capable AI assistant (Claude, ChatGPT, Cursor, Continue, Cline, Windsurf, Zed and others) can search KP, read full listing details and show the chosen listings to the user in an interactive view.

## Tools

| Tool | What it does |
|---|---|
| `search_kp` | Listing search: total count, EUR price statistics, the groups the matches fall into, filters for price, condition, location, ad type and attributes (year, km, fuel, m², rooms). |
| `get_kp_listings` | Full details for 1 to 10 listings in one call: description, specs, delivery and the seller (reviews, verification, member since). |
| `list_kp_categories` | Category and group ids; lookup in Serbian or English ("graphics card", "fridge") and live groups for given keywords. |
| `get_kp_filters` | The attribute filters KP offers for a category or group (cars, real estate), with their options. |
| `show_kp_listings` | Shows the chosen listings to the user: a detail page with a gallery, cards or a comparison table, with the AI's verdict, pros and cons. |
| `kp_load_images` | View-only (hidden from the model): loads listing photos into the view. |

The first four tools return data for the model only, with no UI and no images. Only `show_kp_listings` renders a view, in hosts that support MCP Apps (Claude Desktop, claude.ai); other hosts get the same content as text.

## How the model uses it

1. **Search**: `search_kp` with 1 to 3 words. If the item is mixed with parts or accessories, search again with the `groupId` from the "Groups" line or with `exclude`. For cars and real estate, `attributes` instead of specs in the query.
2. **Details**: `get_kp_listings` for the candidates, before any recommendation.
3. **Show**: `show_kp_listings` with the final pick and commentary.

## Example prompts

- "Find an RTX 3090 under €900 in Belgrade and recommend the best one."
- "Diesel Golf 7, 2015 or newer, under 150,000 km. Compare the top three."
- "Two-room apartment in Novi Sad, 50 to 60 m², under €150,000."
- "Used iPhone 13, priced ads only, posted in the last 7 days."

## Usage

### Hosted endpoint (recommended)

**`https://kp.osrc.io/mcp`** (streamable HTTP, no auth)

Add it as a "Custom Connector" (claude.ai → Settings → Connectors, Cursor → MCP Servers, etc.).

### Local via npx

Only needs Node 20+:

```jsonc
// .mcp.json (Claude Code) or claude_desktop_config.json
{
  "mcpServers": {
    "kp": { "command": "npx", "args": ["-y", "@opensource03/kp-mcp"] }
  }
}
```

Cursor, Continue, Cline, Windsurf, Zed and others use the same shape. From a terminal:

```bash
npx -y @opensource03/kp-mcp                              # stdio
PORT=3000 npx -y -p @opensource03/kp-mcp kp-mcp-http     # HTTP on :3000/mcp, health on /health
```

KP serves a stripped page to some data-center IPs; if you get empty results locally or on your own server, use the hosted endpoint.

### Self-hosting settings

Environment variables; all are optional.

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | HTTP server port. |
| `CORS_ORIGIN` | `*` | Value of `Access-Control-Allow-Origin`. |
| `KP_MAX_CONCURRENCY` | `2` | Most KP requests in flight at once. |
| `KP_MIN_INTERVAL_MS` | `250` | Least time between two KP request starts. |
| `KP_SESSION_MAX_AGE_MINUTES` | `30` | A KP session (cookies) older than this is dropped and a fresh one started. |
| `KP_MAX_PAGES_PER_MINUTE` | `60` | KP pages per minute across all users; beyond it a tool answers at once that the server is busy. |
| `KP_MAX_IMAGES_PER_MINUTE` | `240` | Image downloads per minute (cached images are free). |
| `KP_MAX_REQUESTS_PER_MINUTE_PER_IP` | `60` | Tool calls per minute per client; beyond it HTTP 429 with `Retry-After`. |
| `KP_MAX_SESSIONS` | `1000` | Most open MCP sessions; when full, the least recently used one is closed. |
| `KP_SESSION_IDLE_MINUTES` | `720` | An idle session is closed after this many minutes. |

A client is identified by the `cf-connecting-ip` header, else by the connection address. Without Cloudflare in front, strip that header at your proxy, since a client can forge it.

## What's new in 2.0

- **`fetch_listing` is removed**; `get_kp_listings` replaces it (up to 10 listings per call, with seller data).
- **Search and details no longer render widgets** or send images to the model. The old search and listing views are replaced by one `show_kp_listings` view.
- **Attribute filters** (`attributes`, `get_kp_filters`): year, km, fuel, gearbox, m², rooms, floor, always resolved against KP's current options.
- **Group facets**: search reports which groups the matches fall into, so the model can see when parts or accessories dominate.
- **Totals, multi-page fetches, EUR price statistics**, promoted-ad flags, folding of one seller's duplicates, location with radius.
- **English category search** and a refreshed taxonomy (89 categories, 2,096 groups; cars are now `2919`).
- **Safer listing references**: the server accepts only an id or a KP link and builds the URL itself; it never fetches an arbitrary URL.

## Development

```bash
git clone https://github.com/OpenSource03/kp-mcp.git
cd kp-mcp && pnpm install && pnpm build

pnpm dev:stdio        # tsx, no build step
pnpm dev:http
pnpm typecheck
pnpm test             # vitest, offline (fixtures)
pnpm smoke            # a few real requests to KP (not run in CI)
pnpm widget:dev       # the view in a browser with test data
pnpm inspect          # MCP Inspector on dist/stdio.js
```

Registering a local build: `{ "command": "node", "args": ["/absolute/path/to/kp-mcp/dist/stdio.js"] }`.

## License

MIT
