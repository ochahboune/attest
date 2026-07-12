# PLAN.md — Amendement A1 : pipeline événements FULL-AUTO
_Acté le 2026-07-12. Remplace les sections concernées du PLAN.md. Décision opérateur : suppression de l'approbation humaine sur le pipeline événements uniquement. L'usine de contenu (§7.3, édition des drafts MDX, YMYL légal) conserve son gate humain intégral._

_Ordre de lecture : PLAN.md d'abord, puis ce fichier — les décisions ci-dessous priment quand elles se chevauchent._

---

## A1.0 Principe remplaçant

L'humain sort de la boucle de décision événements. La confiance repose désormais sur **quatre verrous machine** :

1. Extraction stricte (Sonnet 4.6, temp 0, citation verbatim obligatoire).
2. Sanity check code (bornes astronomiques / plausibilité).
3. Vérification adversariale (Opus 4.7, modèle décorrélé).
4. **Corroboration multi-sources** (nouveau — remplace le jugement humain).

Telegram est conservé mais rétrogradé : **notification + télécommande** (`/pause`, `/correct`, `/status`), jamais bloquant.

---

## A1.1 §2 — Décisions techniques (lignes remplacées)

| Sujet | Ancien choix | Nouveau choix |
|---|---|---|
| Gate humain | Bot Telegram bloquant (✅/❌) | **Commit automatique** ; Telegram notification-only |
| Rôle du Worker gate | applique l'approbation humaine | **Commit Worker** : applique la *politique de commit* (A1.2) |
| Timeout 6-12h | attente humaine | supprimé — commit à la validation des verrous |

Nouvelles décisions verrouillées :

| Sujet | Choix | Raison |
|---|---|---|
| Politique de commit | par event_type (A1.2) | risque non uniforme ; la politique encode la prudence humaine |
| Re-check post-publication | T+1h et T+12h | détecter retraits/corrections de la source |
| Étiquetage badge | « Confirmé — communiqué officiel (vérification automatique) » + citation + lien toujours affichés | l'étiquette reste vraie : la preuve est la citation sourcée |

---

## A1.2 Politique de commit par event_type

```yaml
# packages/gate/src/policy.ts (représentation)
policies:
  hijri_month_start:
    ramadan_shawwal_dhulhijja: { commit: dual_source, min_confidence: high }
    autres_mois:               { commit: single_source, min_confidence: high }
  zakat_fitr_amount:  { commit: dual_source,  min_confidence: high }
  clock_change:
    saisonnier:        { commit: single_source, min_confidence: high }
    permanent_change:  { commit: dual_source,  min_confidence: high }
  fuel_price:          { commit: single_source, min_confidence: high }
  holiday:             { commit: single_source, min_confidence: high }
  hajj_window:         { commit: dual_source,  min_confidence: high }
  visa_rule:           { commit: dual_source,  min_confidence: high }
  law_change:          { commit: dual_source,  min_confidence: high }
# medium confidence, quel que soit le type → PAS de commit → notification
# "extraction en attente de corroboration" + re-crawl programmé +2h
```

**dual_source** : deux extractions indépendantes concordantes (même `payload_hash` canonique) issues de **deux `source_id` distincts** dans une fenêtre de 24h. La 1ère extraction validée est stockée en `pending_corroboration` ; le cron re-crawle les sources sœurs toutes les 2h jusqu'à concordance ou expiration (24h → alarme).

**single_source** : commit dès verrous 1-3 passés.

**Conflit** (deux sources, verrous passés des deux côtés, valeurs différentes) → **aucun commit**, alarme `CONFLICT`, événement affiché côté site en état `◐ Prévu` inchangé.

---

## A1.3 §4 — Architecture (étapes 9-12 remplacent 9-10)

```
│    9. policy check (Commit Worker)                            │
│       - single_source satisfied → INSERT events (auto)        │
│       - dual_source: 1st pass → pending_corroboration         │
│                      2nd concordant → INSERT events (auto)    │
│   10. INSERT → trigger Pages deploy hook                      │
│   11. Telegram notification non bloquante (citation, source,  │
│       politique appliquée, /correct en un tap)                │
│   12. re-check T+1h, T+12h : re-fetch source ; si l'annonce   │
│       a disparu/changé → alarme + auto-supersede proposé      │
└───────────────────────────────────────────────────────────────┘
```

Invariant conservé : l'agent n'écrit jamais en base. Seul le Commit Worker écrit, sur politique satisfaite. Append-only + `supersedes` conservé — c'est le mécanisme qui rend les erreurs auto-commit réparables.

---

## A1.4 §6 — Schéma DB (deltas)

```sql
-- events : provenance du commit
ALTER TABLE events ADD COLUMN commit_mode TEXT NOT NULL DEFAULT 'auto_single';
  -- 'auto_single' | 'auto_dual' | 'human'
-- confirmed_by : 'auto' | username (si /correct)

-- nouvelle table : corroborations en attente
CREATE TABLE pending_corroboration (
  id             TEXT PRIMARY KEY,          -- ULID
  event_type     TEXT NOT NULL,
  country_code   TEXT NOT NULL,
  authority_id   TEXT NOT NULL,
  payload_hash   TEXT NOT NULL,             -- hash canonique de la valeur
  snapshot_id    TEXT NOT NULL,
  expires_at     TEXT NOT NULL,             -- +24h
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_pending
  ON pending_corroboration (event_type, country_code, authority_id, payload_hash);

-- snapshots.telegram_status → renommer commit_status :
--   'committed_single' | 'committed_dual' | 'pending' | 'conflict'
--   | 'rejected_sanity' | 'rejected_verify' | 'expired'
```

---

## A1.5 §7.1-7.2 — Pipeline (étapes remplacées)

- Ancien 9 (Telegram bloquant) → **supprimé**.
- Nouveau 9 : Commit Worker applique `policy.ts` (A1.2). Concordance dual_source = égalité de `payload_hash` canonique (dates ISO, montants numériques, autorités par id).
- Nouveau 10 : notification Telegram non bloquante, format :

```
{{emoji}} {{event_type}} — {{country}}  [AUTO-COMMIT {{single|dual}}]
« {{quote}} »
→ {{value_summary}} ({{confidence}}, vérif : confirm, sanity : pass)
Source : {{source_url}} ({{captured_at}})
Corr.  : {{2nd_source_url|"n/a"}}
[/correct {{event_id}}]  [/pause {{event_type}}]
```

- Nouveau 11 — **re-check post-publication** : job à T+1h et T+12h re-fetch la source ; si la citation n'apparaît plus ou si une valeur différente est extraite avec verrous passés → alarme `RETRACTION`, et si la nouvelle extraction satisfait la politique → INSERT `supersedes` automatique + rebuild.
- `/correct <event_id> <valeur>` : seule intervention humaine restante ; INSERT `supersedes` avec `commit_mode='human'`.
- `/pause <event_type>` : kill switch, à tester en session 3 avant toute mise en production.

---

## A1.6 §8 — Séquence (deltas)

- Session 2, étape 4 : la sortie console remplace déjà Telegram — inchangé.
- Session 3 : « gate Telegram » devient « Commit Worker + bot notification/télécommande ». Ajouter : test du `/pause`, test d'un conflit simulé (deux fixtures discordantes), test d'une rétractation simulée.
- Session 3, critère de sortie ajouté : **un auto-commit dual_source réel observé de bout en bout** (carburant du 1er août = premier candidat).
- Session 4+ : chaque autorité à politique dual_source doit être onboardée avec ≥ 2 source_id distincts. Une autorité sans 2e source reste en `pending` permanent → trouver la source sœur fait partie de l'onboarding.

---

## A1.7 §9 — Prompts (delta unique)

Aucun prompt d'extraction ne change. Ajouter un prompt de **canonicalisation de concordance** uniquement si le hash strict s'avère trop fragile en session 3 (variantes d'écriture d'un même montant) — sinon rester en code pur.

---

## A1.8 §11 — Liste gelée (ligne amendée)

- ~~« Full-auto sans revue »~~ → **« Full-auto sans verrous : interdit. Autorisé uniquement sous les 4 verrous A1.0 + politique A1.2 + re-check A1.5 + kill switch. Affaiblir un verrou = rouvrir la décision. »**
- Le gate humain de l'usine de contenu (drafts MDX, `[ART]`/`[VERIFIER]`) **n'est pas couvert par cet amendement et reste obligatoire**.

---

## A1.9 Risque résiduel accepté

Ce design ramène le risque d'auto-publication erronée à : deux sources officielles indépendantes publiant la même erreur, OU une extraction identiquement fausse sur deux textes différents passant deux modèles décorrélés. Probabilité faible, non nulle. En contrepartie : latence zéro, zéro dépendance à ta disponibilité la nuit de l'observation. La réparation (supersedes auto + `/correct`) est la stratégie assumée à la place de la prévention humaine. Décision opérateur du 2026-07-12.
