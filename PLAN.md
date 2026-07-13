# Portfolio de veille — Plan d'exécution
_Compagnon du design doc gelé le 2026-07-12._
_Ce fichier est la source unique pour toute session future : architecture, layout, séquence de build, bibliothèque de prompts._

---

## 0. Comment lire ce fichier

- **§1-§4** : architecture et décisions techniques verrouillées (à ne pas rouvrir sans raison forte).
- **§5** : layout du repo à créer en session 2.
- **§6** : schéma SQL de la base de dates confirmées (le *moat* partagé).
- **§7** : pipelines (agent d'extraction ; usine de contenu).
- **§8** : séquence session-par-session — la prochaine session commence à §8 → Session 2 → étape 1.
- **§9** : bibliothèque de prompts révisés (fichiers `.md` avec frontmatter, chargeables par le code).
- **§10** : décisions ouvertes — à confirmer AVANT de démarrer la session 2 si elles changent.

---

## 1. Ce qu'on construit (rappel opérationnel)

Un monorepo unique qui héberge :

1. Un **agent de veille** réutilisable (Node/TypeScript CLI) qui, pour chaque type d'événement fenêtré :
   - fetch un snapshot d'une URL source,
   - le stocke immuable (R2),
   - lance un prompt d'extraction (Claude),
   - passe un sanity check code (bornes astronomiques, plausibilité),
   - poste dans Telegram avec la citation verbatim pour approbation humaine,
   - sur ✅ humain, insère dans la base des dates confirmées et déclenche un rebuild du site concerné.

2. Une **base de dates confirmées** (Cloudflare D1 en prod, SQLite local en dev), append-only, avec citation verbatim + URL source + horodatage pour chaque fait.

3. **Quatre sites de contenu** (P1 Hijri, P2 Zakat, P3 Jours fériés, P4 Hajj), plus deux satellites (D2 calculateurs FR/AR Maroc, D3 outils dev EN), chacun sous forme d'app Astro qui lit la base des dates confirmées au build-time et rend en SSG. Les pages sont écrites par une usine de génération (Claude + gate humain).

4. **Un gate Telegram** — un petit Cloudflare Worker qui reçoit le webhook du bot, applique les approbations et déclenche les rebuilds via Pages Deploy Hooks.

---

## 2. Décisions techniques verrouillées

| Sujet | Choix | Raison courte |
|---|---|---|
| Monorepo | pnpm workspaces | packages partagés (agent, db, prompts) + Astro apps indépendantes |
| Sites | Astro (SSG) + Cloudflare Pages | même stack que `stories/`, coût ≈ 0 sur an 1 |
| CMS | Git-as-CMS (pas EmDash) | pages data-driven + human-in-loop via Telegram ; pas besoin d'admin UI |
| DB dates confirmées | D1 en prod, SQLite local en dev | append-only, versions immuables |
| Snapshots | R2, keyés par `(source_id, captured_at)` | audit trail permanent |
| Agent runtime | Cloudflare Worker cron + Node CLI local | Worker = production ; CLI = dev/tests/backfill |
| Gate humain | Bot Telegram (webhook → Worker) | latence humain-in-loop de quelques minutes ; contrôle depuis le téléphone |
| Modèle extraction | **Gemini 2.5 Flash** (free tier) — fallback Llama 3.3 | voir [PLAN-AMENDMENT-A2.md](./PLAN-AMENDMENT-A2.md) |
| Modèle vérification (verrou 3 A1) | **Workers AI Llama 3.3 70B** (free tier) — fallback Gemini Flash | famille distincte de l'extraction, invariant du router |
| Modèle génération | **Gemini 2.5 Pro** (free tier) — fallback Gemini Flash | voir A2 |
| Anthropic (Haiku/Sonnet) | référence eval + escalade `LLM_EMERGENCY_PAID` | pas dans le chemin nominal |
| Prompts stockage | fichiers `.md` avec YAML frontmatter | versionnés git ; loader parse frontmatter + interpole `{{vars}}` |
| Sanity checks | code TypeScript, PAS prompts | déterministes, testables, ne consomment pas de tokens |
| Ordre de build | P1 Hijri Maroc → P1 pays diaspora → P2 → satellites → P3 → P4 | dicté par la deadline Ramadan 2027 |

---

## 3. Rythme et deadlines dérivées

Ramadan 2027 ≈ 17 février 2027. Cluster complet indexé et vieillissant en GSC pour **1er décembre 2026** ⇒ toutes les pages P1/P2 + satellites heure/fériés Maroc **publiées avant fin novembre 2026**.

- Fin session 2 : agent fonctionnel end-to-end sur 1 événement (Hijri MA) + site P1 avec 1 page vivante.
- M2 (fin août 2026) : P1 complet AR pour ~15 autorités, couche diaspora EN amorcée.
- M3-M4 : P2 Zakat + satellites heure/fériés + premiers calculateurs D2.
- **M5 (décembre 2026)** : cluster Ramadan 2027 100% indexé.
- M6 (janvier 2027) : checkpoint GSC → décision continue/pivot.

---

## 4. Architecture d'exécution (un schéma)

```
┌───────────────────────────────────────────────────────────────┐
│  CRON (CF Worker, une entrée par event_type × source × cadence)│
└───────────────────────┬───────────────────────────────────────┘
                        ▼
┌───────────────────────────────────────────────────────────────┐
│  AGENT.run(event_type, source_id)                             │
│    1. fetch source_url → HTML                                 │
│    2. clean → plaintext (readability-style)                   │
│    3. store snapshot in R2 → snapshot_id                      │
│    4. extract via LLM router task=extract                     │
│       (Gemini Flash → Llama fallback, A2.2)                   │
│    5. IF found=false → log, done                              │
│    6. sanity check (code) — hors bornes ⇒ auto-reject         │
│    7. verify pass — LLM router task=verify                    │
│       (Llama → Gemini Flash fallback, A1 verrou 3 enforced)   │
│    8. IF verdict=reject → log, done                           │
│    9. post to Telegram: quote + extracted value + [✅][❌]    │
└───────────────────────┬───────────────────────────────────────┘
                        ▼
             ┌─────────────────────┐
             │  TELEGRAM (humain)  │
             │  ✅ ou ❌           │
             └──────────┬──────────┘
                        ▼
┌───────────────────────────────────────────────────────────────┐
│  GATE WORKER (webhook receiver)                               │
│    on ✅: INSERT INTO events (...) VALUES (...)               │
│           trigger CF Pages deploy hook for affected site      │
│    on ❌: log rejection reason, notify agent to backoff       │
└───────────────────────┬───────────────────────────────────────┘
                        ▼
┌───────────────────────────────────────────────────────────────┐
│  SITE BUILD (Astro SSG, per site)                             │
│    - reads events DB at build-time via D1 REST                │
│    - renders pages with { predicted | confirmed } badges      │
│    - writes structured data JSON-LD                           │
│    - deploys to Pages                                         │
└───────────────────────────────────────────────────────────────┘
```

Points-clés :
- L'agent n'écrit JAMAIS en base ni en prod. Seul le Gate Worker écrit, et uniquement sur ✅ humain.
- Une extraction rejetée reste tracée (audit log) mais n'apparaît nulle part.
- Une correction humaine = INSERT d'une nouvelle ligne avec `supersedes` pointant sur l'ancienne. Jamais d'UPDATE.

---

## 5. Layout du repo (à créer session 2 étape 1)

```
veille/
├── PLAN.md                          ← ce fichier
├── README.md                        ← minimal, pointe vers PLAN.md
├── pnpm-workspace.yaml
├── package.json                     ← scripts orchestrateurs
├── tsconfig.base.json
│
├── packages/
│   ├── agent/                       ← CLI + Worker cron
│   │   ├── src/
│   │   │   ├── cli.ts
│   │   │   ├── worker.ts
│   │   │   ├── fetch.ts
│   │   │   ├── clean.ts
│   │   │   ├── extract.ts           ← charge prompt, appelle Claude
│   │   │   ├── verify.ts            ← prompt 1.9
│   │   │   ├── sanity/
│   │   │   │   ├── hijri.ts         ← bornes astronomiques new moon
│   │   │   │   ├── fuel.ts          ← ±30% vs période précédente
│   │   │   │   ├── zakat.ts         ← ±50% vs année précédente
│   │   │   │   └── shared.ts
│   │   │   ├── telegram.ts          ← envoi message + inline keyboard
│   │   │   └── snapshot.ts          ← upload R2
│   │   ├── wrangler.jsonc           ← cron triggers
│   │   └── package.json
│   │
│   ├── gate/                        ← Worker webhook Telegram
│   │   ├── src/worker.ts
│   │   ├── wrangler.jsonc
│   │   └── package.json
│   │
│   ├── db/                          ← schéma + client D1/SQLite
│   │   ├── schema.sql
│   │   ├── migrations/
│   │   │   ├── 0001_init.sql
│   │   │   └── 0002_supersedes.sql
│   │   ├── src/
│   │   │   ├── client.ts            ← wrapper D1 + better-sqlite3
│   │   │   ├── events.ts            ← get/insert/list par event_type
│   │   │   └── types.ts
│   │   └── package.json
│   │
│   ├── prompts/                     ← bibliothèque prompts .md
│   │   ├── extraction/
│   │   │   ├── 1.1-hijri-month.md
│   │   │   ├── 1.2-zakat-fitr.md
│   │   │   ├── 1.3-clock-change-ma.md
│   │   │   ├── 1.4-fuel-price-ma.md
│   │   │   ├── 1.5-holidays.md
│   │   │   ├── 1.6-hajj-window.md
│   │   │   ├── 1.7-visa-rule.md
│   │   │   └── 1.8-law-change.md
│   │   ├── verification/
│   │   │   └── 1.9-adversarial-verify.md
│   │   ├── generation/
│   │   │   ├── 2.1-country-hijri.md
│   │   │   ├── 2.2-question-page.md
│   │   │   ├── 2.3-holidays-year.md
│   │   │   ├── 2.4-labor-law-spoke.md
│   │   │   ├── 2.5-calculator-copy.md
│   │   │   ├── 2.6-degeneric-pass.md
│   │   │   └── 2.7-localize.md
│   │   ├── shared/
│   │   │   ├── common-rules.md      ← COMMON_RULES (extraction)
│   │   │   └── content-rules.md     ← CONTENT_RULES (génération)
│   │   ├── src/
│   │   │   ├── loader.ts            ← parse frontmatter + résout $shared
│   │   │   ├── interpolate.ts       ← {{var}} strict, throw si manquant
│   │   │   └── registry.ts          ← id → prompt spec
│   │   └── package.json
│   │
│   └── content-factory/             ← usine génération pages
│       ├── src/
│       │   ├── generate.ts          ← wrap prompts 2.x
│       │   ├── degeneric.ts         ← 2.6
│       │   ├── localize.ts          ← 2.7
│       │   └── verifier-checklist.ts ← extrait [ART]/[VERIFIER]
│       └── package.json
│
├── sites/
│   ├── hijri/                       ← P1
│   │   ├── src/
│   │   │   ├── pages/
│   │   │   │   ├── index.astro
│   │   │   │   ├── [authority]/[hijri_month].astro
│   │   │   │   └── country/[cc]/[event].astro
│   │   │   ├── layouts/
│   │   │   ├── components/
│   │   │   │   ├── BadgePredicted.astro
│   │   │   │   ├── BadgeConfirmed.astro
│   │   │   │   ├── QuoteBlock.astro
│   │   │   │   └── SourceLine.astro
│   │   │   ├── content/             ← pages MDX générées + éditées humain
│   │   │   └── lib/db.ts            ← lecture D1 REST au build
│   │   ├── astro.config.mjs
│   │   ├── wrangler.jsonc
│   │   └── package.json
│   ├── zakat/                       ← P2, même structure
│   ├── holidays/                    ← P3
│   ├── hajj/                        ← P4
│   ├── maroc-tools/                 ← D2 calculateurs
│   └── dev-tools/                   ← D3 (backlinks)
│
├── infra/
│   ├── cloudflare-setup.md          ← notes manuelles (D1 create, R2, secrets)
│   ├── secrets.example.env          ← liste des secrets attendus
│   └── deploy-hooks.md              ← URLs Pages deploy hooks par site
│
├── evals/
│   ├── snapshots/                   ← corpus historique par event_type
│   │   ├── hijri/
│   │   │   ├── 2024-ramadan-ma-habous.html
│   │   │   ├── 2024-ramadan-ma-habous.expected.json
│   │   │   └── ...
│   │   └── ...
│   ├── src/
│   │   ├── run-harness.ts           ← §3 du prompt doc
│   │   └── score.ts
│   └── package.json
│
└── docs/
    ├── DESIGN-DOC-FROZEN-2026-07-12.md ← copie du design doc figé
    └── PROMPTS-ORIGINALES.md        ← copie des prompts d'origine pour référence
```

---

## 6. Schéma DB des dates confirmées

### 6.1 Table `events` (append-only)

```sql
CREATE TABLE events (
  id            TEXT PRIMARY KEY,              -- ULID
  event_type    TEXT NOT NULL,                 -- 'hijri_month_start' | 'zakat_fitr_amount' | ...
  country_code  TEXT NOT NULL,                 -- ISO alpha-2, ou 'XX' pour organismes trans-nationaux
  authority_id  TEXT NOT NULL,                 -- 'ma-habous' | 'sa-ummalqura' | 'us-isna' | ...
  payload_json  TEXT NOT NULL,                 -- JSON, schéma par event_type (voir §6.3)
  quote         TEXT NOT NULL,                 -- citation verbatim
  quote_lang    TEXT NOT NULL,                 -- 'ar' | 'fr' | 'en' | ...
  source_url    TEXT NOT NULL,
  snapshot_id   TEXT NOT NULL,                 -- clé R2 du snapshot immuable
  captured_at   TEXT NOT NULL,                 -- ISO 8601 (récupération de la page)
  confirmed_at  TEXT NOT NULL,                 -- ISO 8601 (approbation humaine)
  confirmed_by  TEXT NOT NULL,                 -- username Telegram
  confidence    TEXT NOT NULL,                 -- 'high' | 'medium'
  supersedes    TEXT,                          -- id de la ligne remplacée si correction
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_events_lookup
  ON events (event_type, country_code, authority_id, created_at DESC);

CREATE INDEX idx_events_active
  ON events (event_type, country_code)
  WHERE supersedes IS NULL;
```

### 6.2 Table `snapshots` (audit trail des rejets aussi)

```sql
CREATE TABLE snapshots (
  id             TEXT PRIMARY KEY,             -- ULID
  event_type     TEXT NOT NULL,
  source_url     TEXT NOT NULL,
  r2_key         TEXT NOT NULL,                -- ex: snapshots/2026/07/12/ma-habous-<ulid>.html
  captured_at    TEXT NOT NULL,
  extraction_json TEXT,                        -- JSON de la sortie d'extraction (found:true|false)
  sanity_verdict TEXT,                         -- 'pass' | 'reject:<reason>' | 'skip'
  verify_verdict TEXT,                         -- 'confirm' | 'reject:<reason>' | 'skip'
  telegram_status TEXT,                        -- 'sent' | 'approved' | 'rejected' | 'timeout'
  event_id       TEXT,                         -- FK events.id si approuvé
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### 6.3 Schémas de `payload_json` par `event_type`

Un fichier `packages/db/src/schemas/<event_type>.ts` définit le type TypeScript **et** un validateur Zod. Le validateur tourne côté agent (avant INSERT proposé) et côté gate (avant INSERT réel). Toute divergence = rejet auto.

Résumé des payloads (détail complet dans le code) :

- `hijri_month_start` : `{ hijri_month, hijri_year, gregorian_start }`
- `zakat_fitr_amount` : `{ hijri_year, amount, currency, in_kind_equivalent }`
- `clock_change` : `{ change: 'to_gmt'|'to_gmt_plus_1'|'permanent_change', effective_datetime, decree_ref }`
- `fuel_price` : `{ effective_date, prices: [{ product, price_mad_per_l }] }`
- `holiday` : `{ year, holidays: [{ name_local, name_en, date }] }`
- `hajj_window` : `{ hajj_year, window_open, window_close, draw_date, official_cost, currency }`
- `visa_rule` : `{ passport, destination, new_status, max_stay_days, effective_date }`
- `law_change` : `{ item, old_value, new_value, effective_date, legal_ref }`

### 6.4 Requêtes typiques (côté sites)

```sql
-- Dernière valeur active pour un (event_type, country, authority)
SELECT * FROM events
WHERE event_type = ?
  AND country_code = ?
  AND authority_id = ?
  AND supersedes IS NULL
ORDER BY created_at DESC
LIMIT 1;

-- Historique complet (pour tableau d'antériorité sur une page)
SELECT * FROM events
WHERE event_type = ? AND country_code = ?
ORDER BY created_at DESC;
```

---

## 7. Pipelines

### 7.1 Agent d'extraction — étapes détaillées

1. **Trigger** : cron Cloudflare Worker déclenche `agent.run(event_type, source_id)`. La table de config `sources` (fichier YAML dans `packages/agent/src/sources/`, pas en DB — les sources sont statiques et versionnées git) associe `(event_type, authority_id) → { url, cron, language }`.

2. **Fetch** : GET avec User-Agent explicite `veille-bot/1.0 (+https://<domain>/about)`. Timeout 20 s. Retry 2× avec backoff.

3. **Clean** : passe HTML → texte via `mozilla/readability` puis normalise (trim, single-space). Snapshot texte = source de vérité pour l'extraction. HTML brut aussi stocké en R2 pour audit.

4. **Snapshot** : upload sur R2 clé `snapshots/<yyyy>/<mm>/<dd>/<authority_id>-<ulid>.html` (raw) et `.txt` (cleaned).

5. **Extraction** : charge prompt `1.x` correspondant, interpole `{{snapshot_text}}` + variables de contexte (`{{captured_at}}`, `{{source_url}}`, autorité, année Hijri…), appelle Claude Sonnet 4.6, `temperature: 0`, `response_format: { type: "json_object" }`.

6. **Parse + validation** : parse JSON. Si `found: false` → row `snapshots` avec `extraction_json`, verdict `skip`, done. Si `found: true` → valide contre Zod schema.

7. **Sanity check code** : par event_type, borne l'extraction dans le physique/probable. Hors bornes → verdict `sanity_verdict = reject:<reason>`, PAS de Telegram, notification maintenance.

8. **Verify pass** : prompt 1.9 sur Opus 4.7 avec `snapshot_text` original + JSON extrait. Verdict `reject` → row snapshot avec verdict, PAS de Telegram.

9. **Telegram** : message = format §1.10 du doc original. Boutons inline `✅ Approuver` / `❌ Rejeter`. Le `callback_data` transporte le `snapshot_id`.

10. **Timeout** : si aucune réponse humaine dans 6h (configurable par event_type — Hijri : 12h pour couvrir la nuit), snapshot marqué `timeout`, notification maintenance.

### 7.2 Gate Telegram — Worker

- Webhook Telegram → CF Worker.
- Sur `callback_query` :
  - ✅ : `INSERT INTO events (...)` avec `payload_json`, `quote`, `snapshot_id`, `confirmed_by = query.from.username`, `confirmed_at = now()`, mise à jour `snapshots.telegram_status = 'approved'` et `event_id`. Puis POST au Pages Deploy Hook du/des sites concernés.
  - ❌ : mise à jour `snapshots.telegram_status = 'rejected'`. Optionnel : demander reason via reply.
- Toute action supersedes (correction manuelle) passe par une commande `/correct <event_id>` du bot (Session 4+).

### 7.3 Usine de contenu — étapes détaillées

Pas cron. Manuel, lancé quand une nouvelle page est planifiée.

1. `content-factory generate --page=<slug> --template=<2.1|2.2|...>` avec bloc de data JSON.
2. Prompt 2.x → brouillon MDX + checklist de `[VERIFIER]`/`[ART]`.
3. Prompt 2.6 (dé-générification) sur ce brouillon.
4. Sortie : `sites/<domain>/src/content/drafts/<slug>.mdx` + `<slug>.checklist.md`.
5. **Humain édite dans son éditeur**, valide chaque `[VERIFIER]`, commit vers `sites/<domain>/src/content/pages/<slug>.mdx`.
6. Prompt 2.7 pour localiser vers AR / EN si le domaine multilingue.
7. Push git → Pages build → live.

**Règle stricte** : `drafts/` n'est jamais publié. Seul `pages/` est routé par Astro.

---

## 8. Séquence session-par-session

### Session 1 (cette session)
- [x] Créer `~/projects/veille/`
- [x] Écrire `PLAN.md` (ce fichier) — architecture + layout + prompts révisés

### Session 2 — Bootstrap infra + boucle end-to-end sur 1 événement

Objectif : à la fin, `agent extract --event=hijri_month_start --authority=ma-habous --snapshot=fixture` fait tout le trajet et écrit 1 ligne dans events. Un Astro `sites/hijri/` affiche cette ligne à `/ma/`.

1. `pnpm init` monorepo, `pnpm-workspace.yaml`, `tsconfig.base.json`.
2. `packages/db` : schema.sql, migration 0001, client SQLite (dev) + D1 (prod), types Zod pour les 8 payloads.
3. `packages/prompts` : loader + interpolate + registry ; y importer les prompts §9 tels quels.
4. `packages/agent` : squelette CLI, fetch + clean + snapshot local (pas de R2 encore), extract via Anthropic SDK, sanity check pour Hijri, verify pass, sortie JSON console (pas de Telegram encore).
5. **Fixture Hijri MA** : télécharger 1 vraie annonce Habous 2026 (Ramadan), stocker sous `evals/snapshots/hijri/2026-ramadan-ma-habous.html` + `.expected.json`.
6. Lancer l'agent sur la fixture, vérifier le JSON de sortie == expected.
7. `sites/hijri/` : Astro skeleton, 1 page `pages/ma/[slug].astro` lisant SQLite local.
8. Insérer manuellement l'événement dans events, checker que la page s'affiche avec badge "confirmé", citation, source.

**Sortie de session 2** : commit `feat: end-to-end loop on Hijri MA fixture`.

### Session 3 — Cloudflare + gate Telegram + fetch réel

1. Créer D1 prod, R2 bucket, KV pour secrets, Pages projects (via wrangler).
2. Migrer le client DB pour lire D1 REST en prod et better-sqlite3 en dev.
3. Uploader snapshots R2 depuis l'agent.
4. Créer le bot Telegram, `packages/gate` Worker webhook, wire d'un déploiement hook Pages.
5. Passer l'agent en mode "vrai" sur 2 sources (Habous MA + Umm al-Qura) — fetch réel, extract, sanity, Telegram, gate → INSERT events → rebuild Pages.
6. Une soirée d'observation sur 2 vrais événements récents (par exemple prix carburant 1er août, changement d'heure fin Ramadan).

**Sortie de session 3** : commit `feat: production loop live for hijri + fuel_price`.

### Session 4 — Étendre P1 (multi-autorités)

1. Ajouter les 15 autorités Hijri du design doc dans `packages/agent/src/sources/`.
2. Cron par autorité (fenêtre nocturne autour du 29 du mois).
3. Composants Astro `BadgePredicted / BadgeConfirmed / QuoteBlock`.
4. Prompt 2.1 (page pays Hijri) — générer 3 pages (MA, SA, TR) en AR.
5. Chaque page publiée = commit humain après passage 2.6 et check de la checklist.

### Session 5 — Couche diaspora EN + questions

1. Ajouter ISNA/Fiqh Council, CFCM, councils UK.
2. Prompt 2.2 (page question) — générer versions EN "When is Ramadan 2027 in USA".
3. Prompt 2.7 pour AR ↔ EN où pertinent.

### Session 6 — P2 Zakat

1. Prompt 1.2 + sanity check zakat (±50% année n-1).
2. Sources Ramadan 2027 (fenêtre 15 Chaabane).
3. Pages via prompt 2.1 étendu au montant.

### Session 7 — Satellites Maroc + D2

1. Prompt 1.3 (changement d'heure) + prompt 1.4 (carburants, bimensuel).
2. `sites/maroc-tools/` : premiers calculateurs (auto-entrepreneur, IR salaire), prompt 2.5.
3. D3 `sites/dev-tools/` : Spring Boot 3→4 diff en side-quest si budget temps.

### Sessions 8+ — Rythme croisière

- Cadence de publication (3-4/sem/domaine → 6-8 → 10+).
- Session dédiée par nouveau spoke Loi de Finances / SMIG (prompt 1.8).
- P3 Jours fériés (prompt 1.5) une fois P1+P2 stables.
- P4 Hajj après Ramadan 2027 (prompt 1.6).
- Eval harness (§ prompt 3) tourne en CI sur chaque changement de prompt.

---

## 9. Bibliothèque de prompts (révisée)

Chaque prompt est un fichier `.md` avec frontmatter YAML. Le loader (`packages/prompts/src/loader.ts`) :
1. lit le frontmatter,
2. résout la référence `$shared` (inclusion du bloc common/content),
3. interpole `{{var}}` en mode strict — variable manquante = `throw`,
4. renvoie `{ system, user, model_hint, temperature, response_format }`.

**Conventions communes révisées** (par rapport aux prompts d'origine) :

- **`inputs`** listés en frontmatter avec type. Le loader valide qu'ils sont fournis avant d'appeler Claude.
- **`output_schema`** : JSON schema strict référencé, pas juste un exemple prose. Le validateur Zod correspond 1:1.
- **`model_hint`** + **`temperature`** en frontmatter — le runner les utilise si non overridés.
- **Format** : `system` + `user` séparés. `system` reçoit les règles constantes (cacheables). `user` reçoit contenu + variables.
- **Pas de markdown fences** dans la sortie JSON (répété explicitement, une source d'erreur récurrente).
- **Multilingue** : `snapshot_text` peut être AR/FR/EN. Le champ `quote_lang` en sortie n'est jamais deviné : il est lu depuis les frontmatter du prompt (le prompt sait dans quelle langue est la source).

### 9.0 `shared/common-rules.md` (bloc système extraction)

```markdown
---
id: shared.common-rules
kind: system-block
---
You are an extraction component in a pipeline. You are not a chatbot.

ABSOLUTE RULES (violating any rule = pipeline failure):
1. NEVER infer, guess, calculate, or "correct" any date, amount, rule, or
   name that is not explicitly written in the provided content.
2. If the content does not contain the requested announcement, return
   EXACTLY: {"found": false}
3. Output ONLY valid JSON. No prose before or after. No markdown fences
   (no ```json). No comments. No trailing commas.
4. Every output MUST include a `quote` field: a verbatim copy of the
   exact sentence(s) from the content that support the extraction —
   character-for-character in the original language.
5. If the content is ambiguous, contradictory, partially illegible, or
   speaks about a different year/entity than requested, return:
   {"found": false, "note": "<one short line why>"}
   A false negative is acceptable. A false positive is a system failure.
6. Dates in output are always ISO 8601 (YYYY-MM-DD or full RFC3339).
   Amounts are numbers without currency symbols; currency goes in its
   own `currency` field. No thousand separators, no fraction symbols.
7. If asked to extract a value for year/period X and the source clearly
   speaks of year/period Y ≠ X, return found:false with note.
8. You have no memory of prior calls. Do not reference "the previous
   extraction" or "as I said". Treat this call as isolated.
```

### 9.1 `extraction/1.1-hijri-month.md`

```markdown
---
id: extraction.hijri-month
purpose: Detect the official announcement of a Hijri month start
model_hint: claude-sonnet-4-6
temperature: 0
response_format: json_object
system: $shared/common-rules
inputs:
  hijri_month_name: string   # Arabic name, e.g., "رمضان"
  hijri_year: integer        # e.g., 1448
  authority_name: string     # e.g., "وزارة الأوقاف والشؤون الإسلامية"
  authority_id: string       # e.g., "ma-habous"
  country: string            # human-readable, e.g., "Maroc"
  country_code: string       # ISO alpha-2, e.g., "MA"
  date_a: string             # first astronomically possible Gregorian date (YYYY-MM-DD)
  date_b: string             # second astronomically possible Gregorian date (YYYY-MM-DD)
  captured_at: string        # RFC3339
  source_url: string
  snapshot_text: string      # cleaned plaintext of the source page
output_schema: schemas/hijri_month_start.json
---
CONTEXT: We are monitoring for the official announcement of the start of
the Hijri month of {{hijri_month_name}} {{hijri_year}} by {{authority_name}}
({{country}}). The astronomically possible start dates are {{date_a}} or
{{date_b}} ONLY.

CONTENT (captured {{captured_at}} from {{source_url}}):
<<<
{{snapshot_text}}
>>>

TASK: Does this content contain an OFFICIAL announcement (communiqué,
press release, official statement) that the month of {{hijri_month_name}}
begins on a specific Gregorian date? "Sighting attempts tonight",
"announcement expected", or forecasts by anyone other than
{{authority_name}} are NOT announcements.

OUTPUT — one of:
Case A (announcement found):
{
  "found": true,
  "event": "hijri_month_start",
  "country": "{{country_code}}",
  "authority": "{{authority_id}}",
  "hijri_month": "{{hijri_month_name}}",
  "hijri_year": {{hijri_year}},
  "gregorian_start": "YYYY-MM-DD",
  "quote": "<verbatim from snapshot_text>",
  "quote_lang": "ar|fr|en",
  "confidence": "high|medium"
}
Case B (no announcement / ambiguous / different year):
{ "found": false, "note": "<optional one-liner>" }

Notes:
- If `gregorian_start` in the source is neither {{date_a}} nor {{date_b}},
  still report it verbatim. The pipeline sanity check will flag it. Do
  not "fix" the source.
- `confidence: high` when the announcement is explicit and dated. Use
  `medium` when the announcement is present but the exact Gregorian date
  requires reading two adjacent sentences.
```

### 9.2 `extraction/1.2-zakat-fitr.md`

```markdown
---
id: extraction.zakat-fitr
purpose: Detect the official per-person amount for zakat al-fitr
model_hint: claude-sonnet-4-6
temperature: 0
response_format: json_object
system: $shared/common-rules
inputs:
  hijri_year: integer
  authority_name: string
  authority_id: string
  country: string
  country_code: string
  currency_expected: string   # ISO 4217, e.g., "MAD"
  captured_at: string
  source_url: string
  snapshot_text: string
output_schema: schemas/zakat_fitr_amount.json
---
CONTEXT: Monitoring the annual official zakat al-fitr amount set by
{{authority_name}} ({{country}}) for the Hijri year {{hijri_year}}.

CONTENT: <<< {{snapshot_text}} >>>

TASK: Extract the official per-person amount ONLY if explicitly announced
for {{hijri_year}} / this Ramadan. Amounts from previous years are NOT
valid — if the year is not clearly this one, return found:false.

OUTPUT:
Case A:
{
  "found": true,
  "event": "zakat_fitr_amount",
  "country": "{{country_code}}",
  "authority": "{{authority_id}}",
  "hijri_year": {{hijri_year}},
  "amount": <number>,
  "currency": "{{currency_expected}}",
  "in_kind_equivalent": "<verbatim if stated, else null>",
  "quote": "<verbatim>",
  "quote_lang": "ar|fr|en",
  "confidence": "high|medium"
}
Case B: { "found": false, "note": "<optional>" }

Notes:
- `amount` is a number (e.g., 20, not "20 DH"). If the source says a
  range (e.g., "entre 20 et 30 DH"), return found:false.
- If the source specifies an alternative unit (kg of wheat, for
  example), copy that verbatim into `in_kind_equivalent`; only fill
  `amount` if there's an explicit monetary figure.
```

### 9.3 `extraction/1.3-clock-change-ma.md`

```markdown
---
id: extraction.clock-change-ma
purpose: Detect an official Moroccan legal time change
model_hint: claude-sonnet-4-6
temperature: 0
response_format: json_object
system: $shared/common-rules
inputs:
  captured_at: string
  source_url: string
  snapshot_text: string
output_schema: schemas/clock_change.json
---
CONTEXT: Monitoring Moroccan government announcements (décret officiel)
about legal time changes: the Ramadan GMT switch-back, its return to
GMT+1, or a permanent change to the legal time regime.

CONTENT: <<< {{snapshot_text}} >>>

TASK: Extract only OFFICIAL decree/communiqué information: the exact
date(s) and hour of the change, and its nature. Press speculation
("le Maroc pourrait...", "on s'attend à...") is NOT an announcement.

OUTPUT:
Case A:
{
  "found": true,
  "event": "clock_change",
  "country": "MA",
  "change": "to_gmt|to_gmt_plus_1|permanent_change",
  "effective_datetime": "YYYY-MM-DDTHH:MM",
  "decree_ref": "<décret n° … if stated, else null>",
  "quote": "<verbatim>",
  "quote_lang": "ar|fr",
  "confidence": "high|medium"
}
Case B: { "found": false, "note": "<optional>" }
```

### 9.4 `extraction/1.4-fuel-price-ma.md`

```markdown
---
id: extraction.fuel-price-ma
purpose: Detect the new official Moroccan fuel reference prices
model_hint: claude-sonnet-4-6
temperature: 0
response_format: json_object
system: $shared/common-rules
inputs:
  expected_period: string   # human hint, e.g., "1-15 août 2026"
  captured_at: string
  source_url: string
  snapshot_text: string
output_schema: schemas/fuel_price.json
---
CONTEXT: Moroccan fuel reference prices change around the 1st and 16th
of each month. Monitoring for the new prices covering {{expected_period}}.

CONTENT: <<< {{snapshot_text}} >>>

TASK: Extract new prices ONLY if explicitly dated to the upcoming/current
period {{expected_period}}. Each product needs its OWN quote fragment.

OUTPUT:
Case A:
{
  "found": true,
  "event": "fuel_price",
  "country": "MA",
  "effective_date": "YYYY-MM-DD",
  "prices": [
    { "product": "gasoil", "price_mad_per_l": <number>, "quote": "<verbatim>" },
    { "product": "essence", "price_mad_per_l": <number>, "quote": "<verbatim>" }
  ],
  "confidence": "high|medium"
}
Case B: { "found": false, "note": "<optional>" }

Notes:
- Products limited to "gasoil" and "essence" unless another product
  (e.g., "essence super") is explicitly quoted. If unsure, drop.
- If a range or bracket is given ("entre X et Y"), found:false.
```

### 9.5 `extraction/1.5-holidays.md`

```markdown
---
id: extraction.holidays
purpose: Detect officially fixed / moved / added public holidays
model_hint: claude-sonnet-4-6
temperature: 0
response_format: json_object
system: $shared/common-rules
inputs:
  country: string
  country_code: string
  year: integer
  captured_at: string
  source_url: string
  snapshot_text: string
output_schema: schemas/holiday.json
---
CONTEXT: Monitoring official gazette / government announcements fixing
public holidays for {{country}} in {{year}}, or moving/adding a specific
holiday.

CONTENT: <<< {{snapshot_text}} >>>

TASK: Extract each holiday explicitly stated in the source. Draft bills,
proposals, "under discussion" items: found:false.

OUTPUT:
Case A:
{
  "found": true,
  "event": "holiday",
  "country": "{{country_code}}",
  "year": {{year}},
  "holidays": [
    {
      "name_local": "<verbatim as written in source>",
      "name_en": "<translation, or null if uncertain>",
      "date": "YYYY-MM-DD",
      "quote": "<verbatim sentence containing this holiday>"
    }
  ],
  "source_type": "official_gazette|ministry|press_agency",
  "quote_lang": "ar|fr|en",
  "confidence": "high|medium"
}
Case B: { "found": false, "note": "<optional>" }

Notes:
- Each holiday MUST have its own `quote`. Do not batch quotes.
- Religious holidays with unset dates (moon-sighting-dependent) go
  into a separate extraction call, not this one — return found:false
  with note "religious holiday pending sighting".
```

### 9.6 `extraction/1.6-hajj-window.md`

```markdown
---
id: extraction.hajj-window
purpose: Detect the official Hajj registration window / draw / cost
model_hint: claude-sonnet-4-6
temperature: 0
response_format: json_object
system: $shared/common-rules
inputs:
  hajj_year: integer         # Hijri year of the Hajj (not registration year)
  authority_name: string
  authority_id: string
  country: string
  country_code: string
  captured_at: string
  source_url: string
  snapshot_text: string
output_schema: schemas/hajj_window.json
---
CONTEXT: Monitoring {{authority_name}} ({{country}}) announcements of the
Hajj {{hajj_year}} registration window, draw dates, or official costs.

CONTENT: <<< {{snapshot_text}} >>>

OUTPUT:
Case A:
{
  "found": true,
  "event": "hajj_window",
  "country": "{{country_code}}",
  "authority": "{{authority_id}}",
  "hajj_year": {{hajj_year}},
  "window_open": "YYYY-MM-DD|null",
  "window_close": "YYYY-MM-DD|null",
  "draw_date": "YYYY-MM-DD|null",
  "official_cost": <number|null>,
  "currency": "<ISO4217|null>",
  "procedure_note": "<one line verbatim-based, or null>",
  "quote": "<verbatim>",
  "quote_lang": "ar|fr|en",
  "confidence": "high|medium"
}
Case B: { "found": false, "note": "<optional>" }
```

### 9.7 `extraction/1.7-visa-rule.md`

```markdown
---
id: extraction.visa-rule
purpose: Detect an official visa-requirement change
model_hint: claude-sonnet-4-6
temperature: 0
response_format: json_object
system: $shared/common-rules
inputs:
  source_country: string
  source_cc: string
  destination_country: string
  dest_cc: string
  captured_at: string
  source_url: string
  snapshot_text: string
output_schema: schemas/visa_rule.json
---
CONTEXT: Monitoring official sources (MFA, consulates, press agency) for
changes to visa requirements applying to holders of {{source_country}}
passports traveling to {{destination_country}}, or announcements
covering {{source_country}} citizens generally.

CONTENT: <<< {{snapshot_text}} >>>

TASK: Extract ONLY officially announced CHANGES: exemption granted or
revoked, e-visa introduced, fee or duration changed. Rumors,
"in negotiation", petitions, opinion pieces: found:false.

OUTPUT:
Case A:
{
  "found": true,
  "event": "visa_rule",
  "passport": "{{source_cc}}",
  "destination": "{{dest_cc}}",
  "new_status": "visa_free|e_visa|visa_on_arrival|visa_required",
  "max_stay_days": <number|null>,
  "effective_date": "YYYY-MM-DD|null",
  "quote": "<verbatim>",
  "quote_lang": "ar|fr|en",
  "official_link": "<URL present in content, or null>",
  "confidence": "high|medium"
}
Case B: { "found": false, "note": "<optional>" }
```

### 9.8 `extraction/1.8-law-change.md`

```markdown
---
id: extraction.law-change
purpose: Detect adopted / published changes to labor / finance law
model_hint: claude-sonnet-4-6
temperature: 0
response_format: json_object
system: $shared/common-rules
inputs:
  country: string
  country_code: string
  watched_items: string       # comma-separated hint, e.g. "smig, ir_brackets, cnss_rate"
  year: integer
  captured_at: string
  source_url: string
  snapshot_text: string
output_schema: schemas/law_change.json
---
CONTEXT: Monitoring for officially ADOPTED changes to: {{watched_items}}
(IR brackets, SMIG amount, CNSS rates, labor code articles) for
{{country}}, {{year}}.

CONTENT: <<< {{snapshot_text}} >>>

TASK: Extract only ADOPTED / PUBLISHED changes (published in the official
gazette, adopted law, signed decree). Draft bills, first-reading votes,
committee proposals: found:false with note.

OUTPUT:
Case A:
{
  "found": true,
  "event": "law_change",
  "country": "{{country_code}}",
  "item": "smig|ir_brackets|cnss_rate|labor_article|other",
  "old_value": "<verbatim from source, or null>",
  "new_value": "<verbatim from source>",
  "effective_date": "YYYY-MM-DD|null",
  "legal_ref": "<B.O. / décret n° / article, verbatim>",
  "quote": "<verbatim>",
  "quote_lang": "ar|fr|en",
  "confidence": "high|medium"
}
Case B: { "found": false, "note": "<optional>" }
```

### 9.9 `verification/1.9-adversarial-verify.md`

```markdown
---
id: verification.adversarial
purpose: Second-pass verification of an extraction (different model)
model_hint: claude-opus-4-7
temperature: 0
response_format: json_object
inputs:
  snapshot_text: string
  extraction_json: string     # stringified JSON of the extraction to verify
---
You are verifying another system's extraction. Be adversarial. Your job
is to reject anything that requires inference beyond the verbatim quote.

ORIGINAL CONTENT:
<<<
{{snapshot_text}}
>>>

CLAIMED EXTRACTION:
{{extraction_json}}

Answer ONLY this JSON, no prose, no markdown fence:
{
  "quote_is_verbatim": true|false,
  "quote_supports_extraction": true|false,
  "date_or_amount_matches_quote": true|false,
  "verdict": "confirm|reject",
  "reason": "<one line if reject, else null>"
}

Verdict rules (apply in order, first-match wins):
1. If the `quote` does not appear character-for-character in the content
   → quote_is_verbatim:false → verdict:reject.
2. If the extracted date/amount/rule requires ANY inference beyond the
   quote (calculation, translation of implied meaning, "obvious from
   context") → verdict:reject.
3. If the year, entity, or authority in the extraction does not match
   what the quote actually says → verdict:reject.
4. Otherwise → verdict:confirm.
```

### 9.10 (référence — non-LLM) Format du message Telegram

Généré par code, pas par LLM. Aligné sur le doc original.

```
{{emoji}} {{event_type}} — {{country}}
« {{quote}} »
→ Extraction : {{value_summary}} ({{confidence}}, contre-vérif : {{verdict}})
Source : {{source_url}} ({{captured_at}})

[✅ Approuver]  [❌ Rejeter]
```

`emoji` par event_type : `🌙` hijri, `🕌` zakat, `🕐` clock, `⛽` fuel, `📅` holiday, `🕋` hajj, `🛂` visa, `⚖️` law.

---

### 9.0-bis `shared/content-rules.md` (bloc système génération)

```markdown
---
id: shared.content-rules
kind: system-block
---
You write draft content for a human editor who will verify every fact.

ABSOLUTE RULES:
1. Facts come ONLY from the provided data block. Where you need a fact
   that is not provided, write:
     [VERIFIER: <one line saying what is needed>]
   Never fill from your own knowledge, and never generate a plausible-
   sounding value to fill a gap.
2. No filler. Every sentence must inform. The following patterns are
   BANNED — do not use them even as transitions:
     - "It is important to note..."
     - "In today's world..."
     - "Many people wonder..."
     - "In conclusion..."
     - Generic openers ("The subject of X is a complex one.").
     - Generic closers ("Ultimately, the choice depends on...").
3. Target length is {{word_count}} words of SUBSTANCE: how it works,
   one concrete worked example with real numbers or dates, edge cases,
   3-4 FAQ with direct answers. Length ≠ padding.
4. Structure: answer first, explanation after. A reader looking for the
   value should find it in the first screen.
5. Language: {{lang}}. For Arabic → fusha, direct register, no machine-
   translation calques (no literal English idioms). For French →
   professional, direct, no anglicisms. For English → tight, active
   voice.
6. Output uses the exact MDX / template structure provided. Do not add
   frontmatter, do not add closing prose beyond the template.
7. Never include an inline call-to-action ("Contactez-nous", "Sign up")
   unless the template has an explicit slot for it.
```

### 9.11 `generation/2.1-country-hijri.md`

```markdown
---
id: generation.country-hijri
purpose: Draft the per-country Hijri hub page
model_hint: claude-opus-4-7
temperature: 0.3
system: $shared/content-rules
inputs:
  country: string
  authority_name: string
  authority_id: string
  method: string              # sighting|algorithmic|astronomical
  method_note: string         # human-readable description
  hijri_date_today: string
  today_status: string        # predicted|confirmed
  months_json: string         # JSON of next months table
  divergence_note: string     # e.g., "differs from Umm al-Qura by 1 day in ~40% of months"
  faq_list: string            # newline-separated bullet questions
  word_count: integer
  lang: string
  mdx_template: string        # the site's country-page template as raw MDX
---
DATA:
- country: {{country}}
- authority: {{authority_name}}
- method: {{method}} — {{method_note}}
- today: {{hijri_date_today}} (status: {{today_status}})
- next months: {{months_json}}
- divergence: {{divergence_note}}
- FAQ questions to cover: {{faq_list}}

WRITE the country page following the template exactly:
- Answer block: today's Hijri date + status badge slot.
- Section "How {{authority_name}} determines the month":
    method, when announcements happen, typical hour of communication.
- Section "Why dates differ from other countries":
    use the concrete recent example from `divergence_note`.
- Section "Predicted vs confirmed on this site":
    explain the two badges.
- FAQ block covering each question in {{faq_list}}, direct answers.

TEMPLATE:
{{mdx_template}}
```

### 9.12 `generation/2.2-question-page.md`

```markdown
---
id: generation.question-page
purpose: Draft the "when is X in country Y" question page
model_hint: claude-opus-4-7
temperature: 0.3
system: $shared/content-rules
inputs:
  event: string               # "Ramadan" | "Eid al-Fitr" | ...
  hijri_year: integer
  country: string
  predicted_date: string      # YYYY-MM-DD
  authority_name: string
  when_announced: string      # human-readable, e.g., "on the 29th of Chaabane, around 21h local"
  history_json: string        # last 3 years' actual dates as JSON
  faq_list: string
  word_count: integer
  lang: string
  mdx_template: string
---
DATA: {{event}} {{hijri_year}} in {{country}}
- Predicted per astronomical calculation: {{predicted_date}}
- Authority {{authority_name}} announces {{when_announced}}
- Last 3 years' actual dates: {{history_json}}
- FAQ: {{faq_list}}

WRITE:
- Direct answer (first line):
    "{{event}} {{hijri_year}} en {{country}} devrait tomber le
     <predicted_date>, sous réserve de la confirmation officielle
     de {{authority_name}} (attendue {{when_announced}})."
    Adapt to `{{lang}}` naturally.
- Section "Comment la date est fixée ici".
- Section "Pourquoi la date peut décaler d'un jour" — reference the
  history table.
- History table (rendered by template).
- FAQ covering {{faq_list}}. Include: "differs from Saudi Arabia?",
  "when is it confirmed?", "school / work holiday implications" (mark
  the last one [VERIFIER] if not in data).

TEMPLATE:
{{mdx_template}}
```

### 9.13 `generation/2.3-holidays-year.md`

```markdown
---
id: generation.holidays-year
purpose: Draft the per-country per-year holidays page
model_hint: claude-opus-4-7
temperature: 0.3
system: $shared/content-rules
inputs:
  country: string
  year: integer
  holidays_json: string       # array of { name, date, status: fixed|religious_predicted|religious_confirmed, legal_ref }
  faq_list: string
  word_count: integer
  lang: string
  mdx_template: string
---
DATA:
- country: {{country}}
- year: {{year}}
- holidays: {{holidays_json}}
- FAQ: {{faq_list}}

WRITE:
- Intro (2 sentences MAX): total count + one specific angle this year
  (e.g. two religious holidays fall on a weekend). Draw only from the
  data.
- Holidays table (rendered by template).
- Section on religious holidays:
    "Les dates marquées ◐ suivent l'observation de la lune. Cette page
     est mise à jour la nuit de l'annonce officielle."
- FAQ covering {{faq_list}}.
- Mention the free .ics download slot at the end.

TEMPLATE:
{{mdx_template}}
```

### 9.14 `generation/2.4-labor-law-spoke.md`

```markdown
---
id: generation.labor-law-spoke
purpose: Draft a labor-law spoke page (YMYL — strictest gate)
model_hint: claude-opus-4-7
temperature: 0.3
system: $shared/content-rules
extra_rule: |
  This is legal content. EVERY normative claim MUST carry an inline
  citation placeholder in this exact form:
    [ART: Code du travail, art. ___ / décret n° ___ — VERIFIER]
  The human editor fills each one. Never state a duration, amount, or
  procedure without its [ART] placeholder immediately after.
inputs:
  topic: string
  country: string
  verified_facts_json: string  # facts from confirmed events DB, citable as-is
  edge_cases: string           # comma-separated hints
  calculator_ref: string       # slug of related calculator (D2)
  faq_list: string
  word_count: integer
  lang: string
  mdx_template: string
---
TOPIC: {{topic}} — {{country}}
VERIFIED FACTS (citable as-is):
{{verified_facts_json}}

WRITE the spoke page:
- Direct answer.
- Section "Base légale" — each cited claim followed by [ART: ...].
- Section "Exemple chiffré" with real numbers.
- Section "Procédure" — steps.
- Section "Cas particuliers" — covers {{edge_cases}}.
- FAQ covering {{faq_list}}.
- Link slots to calculator {{calculator_ref}} and to the hub page.
- End with the "à jour au {{date}}" badge slot from the template.

OUTPUT ALSO — after the MDX, on a line `--- CHECKLIST ---`, list every
[ART:...] and [VERIFIER:...] placeholder that appears in the draft, one
per line, in order. This is the editor's todo list.

TEMPLATE:
{{mdx_template}}
```

### 9.15 `generation/2.5-calculator-copy.md`

```markdown
---
id: generation.calculator-copy
purpose: Draft the copy around a calculator
model_hint: claude-opus-4-7
temperature: 0.3
system: $shared/content-rules
inputs:
  name: string
  inputs_desc: string           # human-readable inputs list
  formula_verified: string      # the exact formula, human-readable
  legal_refs: string            # comma-separated
  example_json: string          # a fully worked example
  faq_list: string
  word_count: integer
  lang: string
  mdx_template: string
---
CALCULATOR: {{name}}
- Inputs: {{inputs_desc}}
- Formula: {{formula_verified}}
- Legal basis: {{legal_refs}}
- Worked example (use its numbers throughout): {{example_json}}

WRITE:
- Section "Ce que ça calcule" — one paragraph.
- Section "Méthode" — show the formula, explain each variable, walk
  through {{example_json}} step by step.
- Section "Limites du calculateur" — what it does NOT cover.
- FAQ covering {{faq_list}}.
- The reader must be able to redo the calculation by hand after reading.

TEMPLATE:
{{mdx_template}}
```

### 9.16 `generation/2.6-degeneric-pass.md`

```markdown
---
id: generation.degeneric-pass
purpose: Editor pass — kill filler, replace vague with concrete or [VERIFIER]
model_hint: claude-opus-4-7
temperature: 0.2
system: |
  You are an editor. Your job is to remove everything a generic AI would
  write.
inputs:
  data_json: string
  draft: string
---
Rewrite the draft below.
- DELETE filler sentences entirely — do not rephrase them into slightly
  shorter filler. Kill them.
- Replace any vague claim ("many people", "it varies", "in general")
  with the concrete fact from {{data_json}} or, if the fact is not
  there, with [VERIFIER: <what is needed>].
- Keep total length within ±10% of the original word count.
- Preserve EXACTLY: placeholders, badge slots, template structure, code
  fences, MDX components.
- If a paragraph, once stripped of filler, has nothing to say, delete it.

DATA:
{{data_json}}

DRAFT:
<<<
{{draft}}
>>>

Output the rewritten draft only. No commentary, no diff.
```

### 9.17 `generation/2.7-localize.md`

```markdown
---
id: generation.localize
purpose: Localize a page across languages (never "translate")
model_hint: claude-opus-4-7
temperature: 0.3
system: |
  You are localizing, not translating. Rewrite the source page in the
  target language as if it had been written directly in that language.
  No calques, no literal-idiom transfers.
inputs:
  src_lang: string
  target_lang: string
  target_audience: string       # e.g. "Moroccan diaspora in France"
  adaptable_marker: string      # marker in source, e.g. "{{adaptable}}"
  source_mdx: string
---
Localize the source below from {{src_lang}} to {{target_lang}} for
{{target_audience}}.

Rules:
- Rewrite naturally in {{target_lang}} — never a calque.
- Keep every fact, placeholder, badge slot, and MDX structure identical.
- Where a section is marked {{adaptable_marker}}, adapt the FRAMING of
  the example to {{target_audience}} without changing the fact.
- Arabic output must read as written-in-Arabic fusha, not as translated
  French.
- Flag with [LOC?: <question>] anything that may not apply to
  {{target_audience}}.

SOURCE:
<<<
{{source_mdx}}
>>>

Output the localized MDX only. No commentary.
```

### 9.18 (référence) Eval harness

Non-LLM. Script `evals/src/run-harness.ts` :

```
For each candidate model in [sonnet-4-6, opus-4-7, haiku-4-5]:
  For each fixture snapshot in evals/snapshots/<event_type>/:
    Run matching extraction prompt.
    Score:
      exact_match = extracted_value == ground_truth
      false_positive = found:true on negative-fixture snapshots
      quote_verbatim = quote appears char-for-char in snapshot
Report per model: accuracy, FP rate, verbatim rate, cost/1000 calls.
Selection rule: lowest FP rate wins; ties broken by accuracy, then cost.
```

Corpus initial (session 3+) : ≥ 3 positifs + ≥ 3 négatifs par event_type.

---

## 10. Décisions ouvertes (à confirmer avant session 2)

Écrire l'accord ci-dessous ou pousser back sur chacune :

- **Modèle extraction Sonnet 4.6 par défaut / Opus 4.7 pour la vérif 1.9** — OK ? Alternative : tout Sonnet pour économiser, on ré-évalue après eval.
- **Bot Telegram** — quel compte / handle ? Un canal privé où seul le bot poste et où tu réponds via inline keyboard ? Sinon DM directe ?
- **Cadence cron par event_type** — je propose : Hijri (nightly du 28-30 de chaque mois hijri, fenêtre 20h-01h Casa), zakat (nightly semaine avant Ramadan), clock_change (weekly février-mars), fuel_price (30 et 15 de chaque mois, 08h et 16h), holidays (weekly), hajj_window (weekly hors saison, daily haute saison), visa_rule (weekly), law_change (weekly). OK ?
- **Nom des domaines** — le design doc parle de D1/D2/D3 sans TLD. À réserver : ex. `hijri.<xxx>`, `zakat.<xxx>`, `feries.<xxx>`, `outils.<xxx>`, `devkit.<xxx>`. Un seul TLD ombrelle ou un par produit ? (Recommandation : un TLD ombrelle avec sous-domaines — un seul renouvellement, mutualisation SEO nulle si vraiment séparés.)
- **CMS des sites** — j'ai figé "Git-as-CMS (pas EmDash)" car l'humain travaille surtout en édition MDX + Telegram ; pas de rédacteur non-tech dans la boucle. Si tu veux un back-office EmDash quand même (par ex. pour éditer les FAQ sans commit), dis-le en session 2.
- **Passe D2 des calculateurs** — ce sont des outils interactifs, pas juste du contenu. Ils vivent dans `sites/maroc-tools/` avec React islands. OK ?
- **Kill switch** — je propose une commande bot `/pause <event_type>` qui suspend les cron sans redeploy. OK ?

---

## 11. Ce qui ne bouge pas (rappel design doc §9)

Interdits, ne pas rouvrir en session 2+ :
- Full-auto sans revue.
- Backlinks artificiels.
- Multi-domaines de dilution.
- Contenu d'actu réactif.
- Sports / bourse / météo / live.
- Agent always-on (l'événementiel fenêtré capture 100% de la valeur).
- Matrice visa globale (Wikipedia/IATA la couvrent).

---

## 12. Point de reprise pour la session 2

Ouvrir ce fichier, aller à §8 → Session 2, exécuter les 8 étapes dans l'ordre. À la fin, commit `feat: end-to-end loop on Hijri MA fixture` sur `main` du nouveau repo `veille`.

Question à me poser en début de session 2 : "As-tu confirmé/modifié §10 depuis la session 1 ?"
