# Cloudflare setup — A2 free-tier stack

_Draft for Session 3. This document is committed early so the
LLM-routing choices in `PLAN-AMENDMENT-A2.md` map cleanly to concrete
Cloudflare resources when we deploy._

## Bindings the Worker needs

| Binding | Purpose | Notes |
|---|---|---|
| `env.AI` | Workers AI Llama 3.3 70B for verification | 10k neurons/day free |
| `env.DB` | D1 database (events, snapshots, pending_corroboration) | shared with the dev SQLite schema |
| `env.MEDIA` | R2 bucket for raw + cleaned snapshots | one blob per capture |
| `env.QUOTA` | KV namespace for per-provider daily quota counters | see `packages/agent/src/quota.ts` |

## Secrets to set (`wrangler secret put …`)

- `GEMINI_API_KEY` — AI Studio free-tier key.
- `GEMINI_PAID_API_KEY` — optional, kept unset until we flip
  `LLM_EMERGENCY_PAID`.
- `ANTHROPIC_API_KEY` — optional, for eval reference or manual paid
  emergency (Haiku ~$2/an at current volumes).
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` — Session 3.

Cloudflare account/token pairs (`CLOUDFLARE_ACCOUNT_ID`,
`CLOUDFLARE_API_TOKEN`) are NOT needed inside the Worker itself — the
`env.AI` binding handles auth. They are only used by the CLI / eval
harness when hitting Workers AI over REST.

## Emergency switch

If a free tier collapses:

```bash
# Assume Gemini AI Studio killed the free tier on us.
wrangler secret put LLM_EMERGENCY_PAID  # "true"
wrangler secret put GEMINI_PAID_API_KEY # <paid key>
```

That is it — the Gemini provider will silently start hitting the same
endpoints with the paid key. The routing table does not change; A1
verrou 3 still holds because families do not change.

If **Workers AI Llama 3.3 collapses** and Gemini is still free:
verification cannot decorrelate from Gemini extraction under the free
plan. Fallback path:

```bash
# Enable paid Anthropic Haiku as verify fallback.
wrangler secret put ANTHROPIC_API_KEY  # <key>
# TODO Session 3: promote anthropicHaiku into the verify ROUTING array
# when LLM_EMERGENCY_PAID=true.
```

Cost impact: ~$2/an at expected volumes. Well under the "buffer"
category in the original estimate.
