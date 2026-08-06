# Site Intent Scraper

Apify Actor that runs a **one-shot qualification scrape per B2B domain** and returns one structured JSON row (`CompanyIntent`) per company.

Use it when you need fast, deterministic signals from a public marketing site: blog cadence, pricing shape, agency vs SaaS positioning, AEO/AI-search copy, careers hiring hints, and more — without a full-site crawl or LLM calls inside the Actor.

Built with [Crawlee](https://crawlee.dev/) + Playwright (TypeScript). Designed to be called from the Apify API, Console, or [Apify MCP](https://docs.apify.com/platform/integrations/mcp) in AI agent workflows.

## What it does

| Capability | Description |
|------------|-------------|
| **One row per domain** | Dataset is company-level, not one row per page. |
| **Homepage discovery** | Scores internal links and enqueues pricing, blog index, careers, and (when relevant) about pages. |
| **Nested blogs** | Finds paths like `/learn/blog`, `/resources`, `/company/insights` — not only `/blog`. |
| **Blog post sampling** | Fetches up to `max_post_pages` article URLs for dates and snippets. |
| **RSS cadence** | Optional feed fetch from the home page for latest post date. |
| **Sitemap hints** | Seeds `sitemap.xml`, follows child blog sitemaps inline, derives blog index URLs. |
| **URL budget** | `max_urls_per_domain` caps total HTTP fetches per company. |
| **Rollup signals** | `qualify_ready`, `pre_segment`, `qualification_signals`, `scrape_coverage`, and more. |

## What it does not do

- Firmographics (employee count, revenue)
- Email or contact discovery
- Full-site or docs/help-center crawl
- LLM inference inside the Actor

## Quick start (Apify)

**Input (intent profile):**

```json
{
  "crawl_profile": "intent",
  "domains": ["example.com", "growsurf.com"],
  "mode": "auto",
  "max_urls_per_domain": 16,
  "max_post_pages": 4,
  "discover_from_home": true,
  "parse_rss": true,
  "fetch_sitemap": true,
  "include_careers": true
}
```

**Crawl profiles**

- `intent` (default) — one `CompanyIntent` row per domain in `domains[]` or `start_urls[]`
- `audit` (legacy) — BFS crawl from `start_url`; one dataset row per page

## Crawl modes

| Mode | Behavior |
|------|----------|
| `fast` | Cheerio only — cheapest for static sites |
| `auto` | Cheerio first, Playwright retry for dynamic pages (recommended) |
| `headless` | Playwright only — heavy JS sites |

## Key output fields

Each dataset item is a `CompanyIntent` object. Useful fields for downstream filtering:

| Field | Meaning |
|-------|---------|
| `domain` | Apex domain |
| `qualify_ready` | Home has substance and (pricing page or substantive blog index) |
| `scrape_status` | `ok` \| `partial` \| `failed` |
| `scrape_coverage` | `high` \| `medium` \| `low` |
| `pre_segment` | Rule bucket: `agency`, `aeo_curious`, `no_blog`, `blog_stall`, `blog_active`, `unknown` |
| `business_model` | `saas` \| `agency` \| `services` \| `unknown` |
| `blog_cadence_band` | `none` \| `stall` \| `active` \| `unknown` |
| `qualification_signals` | Tags like `aeo_copy`, `blog_stall`, `hiring_content` |
| `content_snippet` | ~800 char merged snippet (home + blog + pricing) for LLM prompts |

Filter out wrong-profile rows (audit pages mixed in):

```js
items.filter((r) => r.domain && r.qualify_ready !== undefined)
```

## Local development

```bash
npm install
npm run build
```

Create `storage/key_value_stores/default/INPUT.json`:

```json
{
  "crawl_profile": "intent",
  "domains": ["example.com"],
  "mode": "fast",
  "max_urls_per_domain": 16,
  "max_post_pages": 4
}
```

```powershell
$env:APIFY_LOCAL_STORAGE_DIR = "$PWD\storage"
$env:CRAWLEE_STORAGE_DIR = $env:APIFY_LOCAL_STORAGE_DIR
npm run start:dev
```

Output: `storage/datasets/default/*.json` (one file per company).

### Tests (no network)

```bash
npm test
npm run test:rollup
npm run test:discovery
```

## Project layout

| Path | Role |
|------|------|
| `src/main.ts` | Actor entry, queue setup, profile routing |
| `src/intent-handler.ts` | Per-page logic: discovery, RSS, posts, sitemap |
| `src/url-discovery.ts` | Homepage link scoring |
| `src/intent-rollup.ts` | `CompanyIntent` builder |
| `src/dynamic-queue.ts` | Per-run request queue (Apify + local) |
| `.actor/input_schema.json` | Apify Console input UI |

## Deploy to Apify

```bash
npm run build
npx apify-cli login
npx apify-cli push
```

Point the CLI at your Actor in the Apify Console on first push, or set `actorId` in `.actor/actor.json` if you use a project link.

## License

ISC
