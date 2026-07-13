# @veille/hijri-engine

Deterministic Hijri-calendar estimation for the `attest` stack.

## What it does

Given the latest confirmed `hijri_month_start` (an anchor from a real
Habous communiqué), estimate the Gregorian date of any future Hijri
month or holiday within a ±1-day precision, without ever calling an
astronomy library at runtime.

## What it does NOT do

- No 29.53-day approximation. That formula slips ~4 days after 20 months.
- No runtime dependency on `astronomy-engine`. The table below is
  committed and the library is only used offline.
- No back-computation for months prior to the anchor. The widget
  rejects past dates upstream.

## Data

`data/new-moons-2026-2046.json` — an array of RFC3339 UTC timestamps
for every new-moon conjunction (Moon-Sun ecliptic longitude
difference = 0°) between 2026-01-01 and 2046-12-31. Generated once
by `scripts/generate-moons.ts` using `astronomy-engine` (MIT, JS-only,
sub-minute precision). Regenerate only if we extend the horizon.

## Visibility rule

Islamic months begin on the evening of the crescent sighting. The
astronomical conjunction happens ~24–48h before the crescent becomes
visible. As a deterministic proxy for empirical sighting, we apply:

- if the conjunction happens **before 18:00 local Casablanca time**
  on day D, then day 1 of the Hijri month is day **D+1** (Gregorian);
- otherwise, day 1 is day **D+2**.

Casablanca timezone (`Africa/Casablanca`) handles the Morocco
year-round GMT+1 + temporary GMT-during-Ramadan transitions
transparently via tzdata.

### Calibration

The rule is validated against every confirmed row in the events DB
by `src/estimate.test.ts`. Every retro-validation must fall within
±1 day of the actual `gregorian_start`.

Rule for revising the cutoff:

- If a new confirmed row breaks the ±1 day tolerance, **do not remove
  the rule**. Instead:
  1. Add the failing row as an explicit test case in
     `estimate.test.ts`.
  2. Adjust `LATE_CONJUNCTION_HOUR` in `src/estimate.ts` (or, if
     needed, refine the rule to account for the specific month) until
     ALL known rows pass.
  3. Comment in `estimate.ts` explaining which observed month drove
     the change.
- The rule can only get more nuanced. It never disappears.

## Public API

```ts
import { estimateMonthStart, HijriAnchor, HOLIDAYS, monthNumberFromArabic } from "@veille/hijri-engine";

const anchor: HijriAnchor = {
  hijri_month: 9,          // 1..12
  hijri_year: 1447,
  gregorian_start: "2026-02-18",
};

const eidAlFitr1447 = estimateMonthStart(
  { hijri_month: 10, hijri_year: 1447 },
  anchor,
);
// → { gregorian_start: "2026-03-20", certainty: "estimated", ... }
```

## Scripts

```bash
pnpm --filter @veille/hijri-engine gen:moons   # regenerate the 20y table
pnpm --filter @veille/hijri-engine test        # retro-validation
pnpm --filter @veille/hijri-engine typecheck
```
