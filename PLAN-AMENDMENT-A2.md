# PLAN.md — Amendement A2 : LLM routing FULL-FREE avec dégradation gracieuse
_Acté le 2026-07-12. Remplace §2 (tableau des modèles) et §9 (frontmatter des prompts) du PLAN.md, en compatibilité stricte avec A1._

_Ordre de lecture : PLAN.md → PLAN-AMENDMENT-A1.md → ce fichier. Les décisions ci-dessous priment quand elles se chevauchent._

---

## A2.0 Principe remplaçant

Anthropic n'est plus dans le chemin de production. Le stack passe à **quatre verrous machine + trois familles de modèles**, dont **deux totalement gratuites** couvrant 100 % du volume attendu :

- **Google** (Gemini 2.5 Flash & Pro, free tier AI Studio) → extraction + génération.
- **Meta** (Llama 3.3 70B, Workers AI free tier) → vérification adversariale.
- **Anthropic** (Haiku 4.5 / Sonnet 4.6) → conservée en référence eval + escalade payante d'urgence.

Le verrou 3 A1 (décorrélation des familles) est **renforcé** : il n'est plus une bonne pratique, il est un invariant du routeur — impossible à ignorer par un call site.

---

## A2.1 §2 — Décisions techniques (lignes remplacées)

| Sujet | Ancien choix (A0) | Nouveau choix (A2) |
|---|---|---|
| Modèle extraction | Claude Sonnet 4.6 | **Gemini 2.5 Flash** (free tier) — fallback Llama 3.3 |
| Modèle vérification | Claude Opus 4.7 | **Workers AI Llama 3.3 70B** (free tier) — fallback Gemini Flash |
| Modèle génération | Claude Opus 4.7 | **Gemini 2.5 Pro** (free tier) — fallback Gemini Flash |
| Prompt caching | activé sur `common-rules` | supprimé (les providers gratuits n'ont pas d'équivalent) — l'économie n'est plus le sujet |
| Emergency payant | non prévu | **`LLM_EMERGENCY_PAID=true` + `GEMINI_PAID_API_KEY`** → même endpoint, même code, clé billing |
| Décorrélation A1 verrou 3 | rappel prompt | invariant router : `callJson` refuse les combinaisons qui violent la disjonction de familles |

Nouvelles décisions verrouillées :

| Sujet | Choix | Raison |
|---|---|---|
| Retry policy | 3 tentatives par provider (0s, 1s, 4s) sur 429/5xx/timeout(20s)/JSON invalide | invalid_json = 1 re-demande gratuite avant fallback |
| Fallback strategy | listes ordonnées par tâche, filtrées par `forbiddenFamily` avant tout appel | pas de "on essaie voir" — plan-time enforcement |
| Provider outage | `commit_status='provider_outage'` + alarme, jamais de silence | aucun contenu = A1 invariant |
| Rate limit tracking | KV compteur par (provider, jour UTC), alarme à 80 % du quota | Session 6 wire ; interface stubbée maintenant |

---

## A2.2 Table de routing

```ts
// packages/agent/src/llm.ts
const ROUTING: Record<LlmTask, Provider[]> = {
  extract:  [geminiFlash,         workersAiLlama],       // google, meta
  verify:   [workersAiLlama,      geminiFlash],          // meta,   google
  generate: [geminiPro,           geminiFlash],          // google, google
};

const EMERGENCY_PROVIDERS = [anthropicHaiku, anthropicSonnet];
```

`selectChain(task, forbiddenFamily?)` retourne la liste `ROUTING[task]` filtrée pour retirer les providers de la famille interdite. Si la liste est vide → `ProviderOutageError` + alarme `correlation_violation`, **sans aucun appel LLM**.

### Familles

| ProviderId | Family |
|---|---|
| `gemini-2.5-flash` | google |
| `gemini-2.5-pro` | google |
| `workers-ai-llama-3.3-70b` | meta |
| `anthropic-haiku-4-5` | anthropic |
| `anthropic-sonnet-4-6` | anthropic |

### Chaîne de résilience

```
call primary
├── success → return { provider, model, latencyMs, fallbackUsed:false, ...tokens }
└── failure (retryable: 429/5xx/timeout/invalid_json)
    ├── retry ×2 avec backoff 1s puis 4s
    └── échec persistant → call fallback (même filtrage par famille)
        ├── success → return { fallbackUsed:true, ... }
        └── failure persistante → ProviderOutageError
            └── pipeline: commit_status='provider_outage', alarme provider_outage
```

`isRetryable` : 429, 5xx, timeout, invalid_json → oui. 4xx non-429, config error → non.

---

## A2.3 §4 — Architecture (étapes 4-7 remplacées)

Aucune modification structurelle du pipeline. Deux changements concrets :

1. Le call site `extract` de `pipeline.ts` appelle `callJson("extract", ...)` — le retour porte `provider`, `family`, `model`, `latencyMs`, `fallbackUsed`.
2. Le call site `verify` reçoit `extract_family` en paramètre. La contrainte est passée à `callJson("verify", ..., { forbiddenFamily: extract_family })` qui la respecte à plan-time.

---

## A2.4 §6 — Schéma DB (deltas — migration 0003)

```sql
ALTER TABLE snapshots ADD COLUMN extract_provider TEXT;
ALTER TABLE snapshots ADD COLUMN extract_model    TEXT;
ALTER TABLE snapshots ADD COLUMN verify_provider  TEXT;
ALTER TABLE snapshots ADD COLUMN verify_model     TEXT;
ALTER TABLE snapshots ADD COLUMN fallback_used    INTEGER;
-- Additional value for commit_status : 'provider_outage'.
```

Chaque row snapshot enregistre quels providers ont réellement fait quels appels — matière première pour l'eval et le post-mortem.

---

## A2.5 §9 — Prompt frontmatter (delta)

`model_hint: claude-sonnet-4-6` → `task: extract`. `model_hint: claude-opus-4-7` → `task: verify` (ou `generate`).

Le loader :
- accepte `task ∈ {extract, verify, generate}` sur tous les prompts sauf les blocs `kind: system-block` (partagés).
- rejette un rendu de bloc partagé comme prompt complet.
- interpole `{{vars}}` en mode strict (throw sur variable manquante).
- ne connaît plus aucun ID de modèle — la couche `llm.ts` fait le mapping.

Les 3 fichiers prompt existants ont été migrés :
- `extraction/1.1-hijri-month.md` → `task: extract`
- `verification/1.9-adversarial-verify.md` → `task: verify`
- `shared/common-rules.md` → `kind: system-block` (inchangé)

Les 14 prompts restants (à créer sessions 4+) devront suivre la même règle.

---

## A2.6 Emergency payant

Deux points d'entrée dans `packages/agent/src/providers/gemini.ts` :

1. **`LLM_EMERGENCY_PAID=true` + `GEMINI_PAID_API_KEY`** : Gemini bascule sur la clé payante. Zéro autre changement. C'est le "un flag = restauré" de `infra/cloudflare-setup.md`.
2. **Panne Workers AI Llama** avec Gemini free encore up : verify ne peut plus décorréler côté free tier. Fallback documenté : promouvoir `anthropicHaiku` dans `ROUTING.verify` derrière `LLM_EMERGENCY_PAID`. Session 3 câble cette promotion.

---

## A2.7 §8 — Séquence (deltas)

- **Session 2** (déjà livrée) : agent + fixture Hijri MA — l'offline mode a validé la chaîne.
- **Session 3 (celle-ci)** : refactor LLM router + providers + résilience + eval harness + fixtures piégées. Aucun changement à la topologie Cloudflare (reste session suivante).
- **Session 4** : Cloudflare wiring réel — D1, R2, KV pour QUOTA, Worker cron. Live call end-to-end avec les clés Gemini + Cloudflare AI Token dans les secrets. Premier test réel (fuel_price 1er août) = critère de sortie.

---

## A2.8 §11 — Liste gelée (ligne amendée)

- ~~« Modèles Anthropic partout »~~ → **« Free-tier routing pour l'extraction + vérification + génération. Anthropic autorisé UNIQUEMENT en (a) référence eval, (b) escalade sous `LLM_EMERGENCY_PAID`. Introduire un appel Anthropic dans le chemin nominal = rouvrir la décision. »**
- Le verrou 3 A1 reste un invariant du router — n'importe quel refactor qui contourne `selectChain()` doit être rejeté en revue de code.

---

## A2.9 Risque résiduel accepté

- **Free tier ToS** : Google peut entraîner sur nos inputs. Snapshots = communiqués officiels publics, contexte de génération = données également publiques. Aucune donnée sensible dans le pipeline. Acceptable.
- **Rate limit variable** : Google peut ajuster le quota sans préavis. La télémétrie KV + alarme 80 % nous donne 20 % de marge pour basculer sur le paid Gemini via `LLM_EMERGENCY_PAID`. Latence de bascule : ~30s (secret update + retry).
- **Qualité Llama 3.3 en verify AR** : verrou 3 est un contrat FORMEL (citation verbatim = check déterministe), pas un jugement sémantique. Un Llama 3.3 correctement guidé refuse la citation altérée d'un caractère — c'est ce que la trap fixture `altered-quote` vérifie dans l'eval harness. Si l'eval montre un correct_rejection_rate < 100 % en Session 4 réelle, promotion d'Anthropic Haiku dans `ROUTING.verify` (coût annuel ~$2). Ne pas auto-appliquer — décision opérateur.

Décision opérateur du 2026-07-12.
