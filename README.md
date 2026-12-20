# attest (veille)

Full-auto agent that attests to official Moroccan announcements — Hijri
months, zakat amounts, fuel prices, public holidays, Hajj logistics,
satellite launches — with verbatim quote + source, verified through a
four-lock pipeline: strict extraction, code sanity check, adversarial
LLM verify, multi-source corroboration.

> **Status: early development.** Bootstrapping the monorepo, Session 2
> focuses on the end-to-end loop on a Hijri-MA fixture. See `PLAN.md`
> for architecture + prompt library.

## Reference documents

- [`PLAN.md`](./PLAN.md) — architecture, layout, sequence, prompt library.
- [`PLAN-AMENDMENT-A1.md`](./PLAN-AMENDMENT-A1.md) — full-auto on the event
  pipeline (2026-07-12 amendment).

## Pipeline — four locks

1. **Extract** — pull the claim verbatim with page/line citation.
2. **Code check** — deterministic sanity rules (dates, numbers, ranges).
3. **Adversarial LLM verify** — a second model tries to break the claim.
4. **Corroborate** — ≥ 2 independent sources must agree before publish.
