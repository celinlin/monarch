# MONARCH — Architecture produit et technique

> Plateforme personnelle d'intelligence financière. Ce document décrit l'architecture,
> les modèles de données, les écrans, les parcours critiques et l'état d'avancement
> par phase. Il fait foi sur les choix techniques et leurs justifications.

## 1. Principes non négociables

| # | Principe | Mise en œuvre |
|---|---|---|
| 1 | Aucune donnée fabriquée | Les écrans vides affichent un état vide explicite. Les calculs dont une entrée manque renvoient `null` et indiquent la raison. |
| 2 | Pas de « live » abusif | Chaque cotation porte une `latency` (`delayed`, `reference_rate`…) et un `as_of`. L'interface écrit « différé », jamais « temps réel ». |
| 3 | Provenance conservée | Faits XBRL : concept, formulaire, accession, date de dépôt, URL. Valeurs calculées : formule + entrées (chacune avec sa propre provenance). Documents : page et passage. |
| 4 | Licences respectées | Registre des fournisseurs (`providers/registry.ts`) avec licence et latence. Seules les données SEC (domaine public) sont exportables. |
| 5 | Calculs déterministes | Le moteur de formules (`fundamentals/metrics.ts`) est testé. Le LLM n'effectue aucune arithmétique : il passe par l'outil `compute`. |
| 6 | L'IA ne fait pas autorité | Chaque bloc de réponse est typé (fait / calcul / hypothèse / interprétation / limites). Les nombres de la synthèse sont rapprochés des sources (`ai/verify.ts`). |
| 7 | Contenu des documents = donnée non fiable | Détection des passages en forme d'instructions (`documents/safety.ts`), balisage `<passage>` dans les prompts, aucun rendu HTML du texte brut. |

## 2. Vue d'ensemble

```
┌───────────────────────── Navigateur (React 19 / Next.js App Router) ─────────────────────────┐
│ Shell : navigation · palette ⌘K · assistant ⌘J · thème clair/sombre · barre mobile             │
│ Home · Markets · Companies (+Compare) · Documents (+Viewer, Compare) · Watchlist · Research    │
└───────────────▲──────────────────────────────────────────────────────────────────────────────┘
                │ Server Components (lecture directe) + Route Handlers /api/* (écriture, JSON)
┌───────────────┴──────────────────────── Serveur Node (Next.js) ──────────────────────────────┐
│ auth.ts        sessions scrypt + cookie httpOnly, isolation par user_id                        │
│ providers/     sec.ts · market.ts (Yahoo, FRED, BCE) · http.ts (retries, rythme) · registry    │
│ fundamentals/  concepts → normalize (périodes, révisions, Q4, TTM) → metrics (formules)        │
│ documents/     parse → analyze (type, période, unités, émetteur, chiffres, risques) → chunk    │
│                → store (SQLite + FTS5) → search (BM25, interface SearchBackend)                │
│ ai/            context (registre de sources) · assistant (composition + Claude) · verify       │
│ brief.ts · alerts.ts · jobs/runner.ts (planificateur Europe/Paris, journal des synchros)       │
└───────────────┬──────────────────────────────────────────────────────────────────────────────┘
                │ better-sqlite3 (WAL) · fichiers ./data/documents/<user>/<sha256>.<ext>
                ▼
      SQLite : faits, séries, documents, pages, passages, index FTS5, journal, alertes, runs
```

### Choix de stack et justification des écarts avec la stack de référence

| Domaine | Référence | Choix phase 1 | Justification / trajectoire |
|---|---|---|---|
| Frontend | Next.js, React, TS, Tailwind, shadcn/ui | Next.js 15, React 19, TS strict, Tailwind 4, composants maison accessibles, `cmdk`, Recharts, lucide | Système de design éditorial propre (tokens CSS clair/sombre). Pas de dépendance shadcn nécessaire à ce stade. |
| Base | PostgreSQL | SQLite (WAL) + FTS5 | Plateforme personnelle, sans exploitation à gérer. Recherche plein texte native et transactions ACID. Tout l'accès passe par `db.ts` ; le schéma est en SQL standard hors FTS5. Migration Postgres (+ `tsvector`/`pgvector`) prévue quand le multi-utilisateur ou la volumétrie l'exigeront. |
| Stockage objet | S3-like | Système de fichiers, nom = sha256 | Déduplication native. L'interface de stockage est isolée dans `documents/store.ts`. |
| Calculs | Python, Polars/DuckDB | Moteur TypeScript déterministe et testé | Un seul runtime en phase 1. Le Numbers Lab (phase 2) ajoutera un worker Python/DuckDB pour les gros volumes. |
| Recherche | Vectorielle si pertinent | BM25 (FTS5) + expansion bilingue FR↔EN du vocabulaire financier | Résultats exacts et explicables, citations à la page. L'interface `SearchBackend` permet de brancher des embeddings. |
| File de tâches | Workers asynchrones | Planificateur in-process + file `documents.status` (prise atomique) | Suffisant en mono-instance. Le modèle `sync_runs` reste compatible avec un worker séparé. |
| IA | RAG, outils, citations | Composition déterministe + Claude (Tool Runner : `compute`, `search_documents`) + sortie structurée Zod + vérification des nombres | Sans clé, le mode recherche est complet et signalé comme tel. |

## 3. Modèle de données (SQLite — `src/lib/server/schema.ts`)

| Table | Rôle | Clés de provenance |
|---|---|---|
| `users`, `sessions`, `settings` | Compte, sessions (id haché sha256), préférences | `last_seen_at` / `prev_seen_at` → « nouveau depuis la dernière visite » |
| `ticker_directory` | Annuaire SEC (ticker ↔ CIK, ~10 k émetteurs) | — |
| `companies` | Profil émetteur (SIC, clôture, taxonomie, devise de publication) | `facts_retrieved_at`, `filings_retrieved_at` |
| `facts` | Faits XBRL **bruts**, une ligne par valeur publiée | `concept`, `unit`, `period_start/end`, `form`, `accession`, `filed` |
| `filings` | Dépôts SEC (formulaire, items 8-K, URL du document principal) | `accession`, `url` |
| `market_quotes` | Dernière cotation par instrument + historique court | `provider`, `as_of`, `retrieved_at`, `latency`, `source_url` |
| `macro_series` / `macro_observations` | Séries FRED / BCE | `provider`, `source_url`, `date`, `retrieved_at`, `transform` |
| `watchlist_items`, `alert_rules`, `alert_events` | Suivi, critères, alertes idempotentes (`dedupe_key`) | `source_url` de l'alerte |
| `journal_entries` | Journal de recherche (thèse, pour, risques, questions, revue datée, statut confirmé/invalidé) | `attachments` JSON (réponse IA, comparaison…) |
| `documents` | Métadonnées, statut et étape de traitement, type, émetteur, période, unités, synthèse, chiffres, risques, avertissements, doublon, version précédente | `sha256`, `source_url`, `storage_path` |
| `document_pages` / `document_tables` | Texte et tableaux par page (ou feuille, ou diapositive) | `page`, `label` |
| `document_chunks` + `chunks_fts` | Passages (~900 caractères, chevauchement 150) indexés en BM25 | `page`, `char_start/end` |
| `sync_runs` | Journal de chaque synchronisation (statut, nombre d'éléments, erreurs fournisseurs) | — |
| `ai_answers` | Journalisation des réponses (question, périmètre, mode, réponse, vérification) | — |
| `briefs` | Briefings quotidiens générés | — |

**Les valeurs dérivées ne sont jamais stockées comme des faits.** Elles sont recalculées à partir des
faits bruts, ce qui rend chaque chiffre auditable et met à jour automatiquement les retraitements.

## 4. Intégrité des données (`fundamentals/normalize.ts`)

- **Périodes** : annuel = 340–390 jours, trimestre = 80–100 jours, cumul 9 mois = 260–285 jours.
  Les exercices décalés sont gérés via la date de clôture (`fiscal_year_end`), y compris les années de 52/53 semaines.
- **Concepts** : chaque métrique canonique a une liste de concepts US GAAP / IFRS par priorité.
  Le concept retenu est conservé pour chaque période. Les sommes de composants sont prévues (ex. CAPEX IFRS).
- **Révisions** : pour une même période, la valeur la plus récente est retenue. Si elle diffère de la valeur
  publiée à l'origine, le point est marqué `revision` (valeur, accession et date d'origine).
- **Devises** : seule la devise de publication est utilisée, sans conversion implicite. Les multiples de marché
  convertissent explicitement au taux de référence BCE (date et taux affichés).
- **Q4** dérivé = exercice − cumul 9 mois (ou − Q1−Q2−Q3), marqué `derived`.
  **TTM** = 4 trimestres contigus, marqué `calculated`.
- **Pertinence sectorielle** (SIC) : banques, assurances et foncières → ratios non pertinents barrés et expliqués,
  avec les alternatives indiquées.
- **Fraîcheur** : un multiple n'associe jamais le cours du jour à un fondamental de plus de 400 jours.
- **Valeurs manquantes** : `null` explicite (« — »), jamais d'interpolation sur les graphiques.

## 5. Écrans (phase 1)

| Écran | Contenu |
|---|---|
| **Home — Financial Brief** | Bandeau d'indices ; Daily Intelligence Brief en 7 questions, chaque élément sourcé et marqué « Nouveau » s'il date d'après la dernière visite ; taux, inflation et devises BCE ; matières premières et crypto ; watchlist ; documents récents. |
| **Markets** | Instrument sélectionné (1 mois → max) ; listes par classe d'actifs ; secteurs avec score σ ; séries macro avec historique ; état des sources ; calendrier et actualités signalés comme non connectés. |
| **Companies** | Recherche (annuaire SEC), sociétés suggérées, récentes. |
| **Fiche entreprise** | Vue d'ensemble (KPI cliquables, CA/FCF, marges, profil, import du rapport annuel) ; santé financière (compte de résultat, bilan, flux, rentabilité du capital ; annuel/trimestriel/TTM ; 3/5/10/20 ans ; ruptures ; export CSV/Excel) ; graphiques (multi-séries, petits multiples par unité, vue tableau) ; valorisation (multiples, formules, conversion de devise) ; publications (import en un clic) ; documents ; journal. |
| **Provenance** (panneau) | Concept, formulaire, accession, date, période, révision et lien EDGAR ; ou formule, hypothèses et entrées avec leur propre origine. |
| **Compare** | 2 à 15 sociétés ; indicateurs au choix ; dernier exercice, moyenne et TCAM ; limites de comparabilité ; graphiques ; enregistrement dans le journal. |
| **Documents** | Dépôt multi-fichiers ou par URL ; filtres ; recherche plein texte avec extraits ; sélection → interroger ou comparer ; statut d'analyse en direct. |
| **Lecteur de document** | Texte page par page avec surlignage ; tableaux ; synthèse extractive ; chiffres clés (page, incertitude) ; guidance ; risques par catégorie ; justification des détections ; passages suspects. |
| **Comparaison documentaire** | Chiffres modifiés ; nouveaux risques et risques disparus ; guidance ; formulations modifiées côte à côte, avec renvoi aux pages des deux documents. |
| **Watchlist** | Groupes par thèse ; métriques TTM ; dernière publication ; alertes sur critères ; fil d'alertes. |
| **Research** | Journal global, synthèse par société (hypothèses confirmées / invalidées), historique des analyses IA. |
| **Settings** | Registre des sources (licence, latence, statut) ; synchronisations (fréquence, dernier run, erreurs, lancement manuel) ; export RGPD ; suppression du compte. |
| **Assistant** (tiroir global, ⌘J) | Contexte de la page ; modes Explain / Compare / Investigate / Model / Challenge ; blocs typés ; tableaux et graphiques ; citations numérotées ; questions de suivi ; enregistrement dans le journal. |

Sur mobile : barre de 5 destinations, tiroir de navigation, tableaux à première colonne figée
avec défilement horizontal, KPI en grille 2 colonnes.

## 6. Parcours critiques (vérifiés de bout en bout)

- **A — Analyser une entreprise** : recherche « ASML » → fiche (SEC 20-F, US GAAP, EUR) → 5 ans → clic sur une valeur
  → provenance EDGAR → « Analyser » → réponse typée et sourcée → « Enregistrer dans le journal ».
  Les informations qualitatives viennent du 20-F importé en un clic (391 pages indexées).
- **B — Analyser N documents** : dépôt multiple → statut par étape (lecture → classification → extraction → indexation)
  → sélection → question → passages cités et chiffres extraits par période → ouverture du document à la bonne page,
  passage surligné.
- **C — Comparer** : `/companies/compare?t=MSFT,GOOGL,AMZN,ASML` → comparaison normalisée, limites signalées
  (clôtures, devises, référentiels), indicateurs modifiables, sauvegarde.
- **D — Routine quotidienne** : Home → briefing en 7 questions, nouveautés depuis la dernière visite, sources
  cliquables → « Pourquoi ce mouvement ? » ouvre l'assistant.

## 7. IA (`src/lib/server/ai`)

1. **Détection** : intention (explain / compare / investigate / model / challenge), sociétés (alias + annuaire),
   fenêtre temporelle (« entre 2020 et 2026 », « dix ans »), émetteurs hors SEC (signalés).
2. **Collecte déterministe** : séries normalisées, recherche BM25 avec expansion FR↔EN, chiffres extraits des documents.
   Chaque élément est enregistré dans un registre de sources numérotées.
3. **Mode recherche** (sans clé) : composition déterministe en blocs typés (faits, calculs, règles d'interprétation
   étiquetées, limites), tableaux et graphiques.
4. **Mode Claude** (`ANTHROPIC_API_KEY`) : Tool Runner avec les outils `compute` (arithmétique déterministe) et
   `search_documents`, puis réponse structurée (Zod). Les graphiques et tableaux déterministes restent attachés.
5. **Vérification** : tous les nombres de la synthèse sont rapprochés des sources et des calculs (tolérance d'arrondi,
   échelles). Les nombres non vérifiés sont listés en avertissement.
6. **Journalisation** de chaque réponse (`ai_answers`). Les évaluations systématiques sont prévues en phase 2
   (jeu de questions de référence).

## 8. Sécurité

- Sessions aléatoires de 256 bits, stockées hachées ; cookie httpOnly, SameSite=Lax, Secure en production ;
  limitation des tentatives de connexion.
- Isolation par `user_id` sur toutes les requêtes ; FTS filtré par utilisateur ; tests d'isolation.
- Fichiers importés : validation par octets magiques, 60 Mo maximum, stockage hors racine web, téléchargement forcé
  en pièce jointe avec `CSP: sandbox`. Import par URL limité au https, avec résolution DNS et refus des réseaux privés
  (protection SSRF).
- Clés API uniquement côté serveur ; les en-têtes de sécurité sont posés par le middleware.
- Injection de prompt : détection des passages en forme d'instructions, balisage des passages, consigne système,
  avertissement à l'utilisateur.
- RGPD : export JSON et suppression du compte en cascade (fichiers et index compris).

## 9. Phases

| Phase | Périmètre | État |
|---|---|---|
| **1 — Socle** | Auth, dashboard, recherche d'entreprises, SEC/FRED/BCE/cours, fiches, visualisation, watchlist, import PDF/Excel/…, recherche documentaire, assistant sourcé | **Livrée** |
| 1 (bonus livrés) | Comparaison multi-sociétés, comparaison documentaire, alertes (publications, FCF, critères), synchronisation planifiée, journal de recherche, export CSV/Excel | Livrés |
| **2 — Intelligence** | Screener (frames XBRL), Numbers Lab (worker Python/DuckDB), recherche sémantique, ESEF/filings.xbrl.org (émetteurs européens), actualités et calendrier sous licence, notifications e-mail/push, évaluations IA | À faire |
| **3 — Recherche avancée** | Valuation Studio (DCF, comparables, scénarios, sensibilité), Portfolio Analytics, OCR | À faire |
