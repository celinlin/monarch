# MONARCH — Financial Intelligence Platform

Plateforme personnelle d'intelligence financière. Elle couvre le suivi des marchés, l'analyse approfondie des sociétés cotées (données SEC XBRL normalisées, provenance de chaque chiffre), l'analyse documentaire (rapports annuels, 10-K/20-F, présentations, Excel), et un assistant de recherche qui cite ses sources et vérifie ses chiffres.

> Outil d'aide à l'analyse. Ne constitue pas un conseil en investissement personnalisé.

## Lancer en un clic (GitHub Codespaces)

[![Ouvrir dans GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/celinlin/monarch?quickstart=1)

Installation et compilation automatiques (2–3 minutes la première fois), puis MONARCH s'ouvre dans le navigateur. Créez votre compte au premier accès.

## Démarrage en local

```bash
npm install
cp .env.example .env.local   # renseigner SEC_USER_AGENT avec votre contact
npm run dev                  # http://localhost:3000 → création du compte au premier accès
```

Production :

```bash
npm run build && npm start
```

Le planificateur intégré lance les synchronisations (cours, taux et devises, publications de la watchlist, briefing à 07:00 Europe/Paris) tant que le serveur tourne. L'état de chaque tâche, les erreurs et les limites des fournisseurs sont visibles dans **Réglages → Synchronisations**.

## Sources de données

| Source | Usage | Statut |
|---|---|---|
| SEC EDGAR (XBRL companyfacts, submissions) | États financiers, dépôts, import des rapports | Officielle, domaine public |
| FRED | Taux US, CPI, chômage | Officielle |
| BCE (ECB Data Portal) | Taux directeurs, courbe AAA, HICP, taux de change de référence | Officielle |
| Yahoo Finance (endpoint chart) | Cours différés : indices, matières premières, crypto, actions | Non officielle, usage personnel, désactivable |
| Claude (Anthropic) | Rédaction des synthèses | Optionnelle (`ANTHROPIC_API_KEY`) |

Ce qui n'est pas connecté est affiché comme tel, sans données de substitution : actualités, calendrier de résultats, estimations d'analystes, émetteurs européens hors SEC (ESEF).

## Tests

```bash
npm test             # formules financières, normalisation XBRL, pipeline documentaire, vérification IA
npm run test:live    # intégration réelle SEC EDGAR (MSFT, ASML, NVDA, JPM)
npm run typecheck
```

## Documentation

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) : architecture, modèle de données, intégrité des données, écrans, parcours, sécurité, phases.

## Raccourcis

`⌘K` / `Ctrl+K` ou `/` : recherche globale et commandes. `⌘J` : assistant de recherche.
