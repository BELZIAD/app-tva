# APP TVA — suivi et calcul de la TVA pour les PME marocaines

![React](https://img.shields.io/badge/React-19-61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6)
![FastAPI](https://img.shields.io/badge/FastAPI-Python-009688)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17%20%2B%20RLS-336791)
![Docker](https://img.shields.io/badge/Docker-Compose-2496ED)

Application web de **gestion de la TVA** pour les entreprises marocaines (montants en MAD).

Dans une PME, la TVA est souvent suivie dans des tableurs : les factures sont saisies par une personne, vérifiées
(ou pas) par une autre, et le montant à déclarer est recalculé à la main chaque mois. Les erreurs coûtent cher et
personne ne sait qui a modifié quoi.

**APP TVA** remplace ce tableur par un circuit contrôlé :

- les factures clients et fournisseurs sont **saisies**, puis **validées par une autre personne** ;
- les montants HT / TVA / TTC sont **recalculés par le serveur**, en décimales exactes ;
- la **synthèse TVA du mois** (collectée, déductible, crédit reporté, net à payer) est calculée automatiquement ;
- chaque action est **tracée**, et les règles de contrôle sont appliquées **par la base de données elle-même**.

<!--
## Aperçu
Ajoute tes captures dans docs/ puis décommente :
![Tableau de bord TVA](docs/dashboard.png)
![Journal des écritures](docs/journal.png)
-->

---

## Sommaire

- [Essayer en 1 minute (mode démo)](#essayer-en-1-minute-mode-démo)
- [Fonctionnalités](#fonctionnalités)
- [Lexique](#lexique)
- [Stack technique](#stack-technique)
- [Architecture](#architecture)
- [Installation complète](#installation-complète)
- [Parcours fonctionnel](#parcours-fonctionnel)
- [Sécurité](#sécurité)
- [Tests](#tests)
- [Dépannage](#dépannage)
- [Limites et mise en production](#limites-et-mise-en-production)

---

## Essayer en 1 minute (mode démo)

Le mode démo fonctionne **sans Docker, sans base de données et sans serveur** : l'interface utilise des données
fictives en mémoire (`src/data/mockData.ts`).

```powershell
npm install
$env:VITE_DEMO_MODE="true"; npm run dev
```

Ouvrir l'adresse affichée par Vite, puis se connecter avec `demo@entreprise.local` / `demo-only`.

---

## Fonctionnalités

| Module | Ce qu'il permet |
|---|---|
| **Écritures** | Saisie des factures clients et fournisseurs, taux 20 / 14 / 10 / 7 / 0 %, avoirs (montant négatif) |
| **Circuit de validation** | Brouillon → soumis → approuvé ou rejeté (motif obligatoire) → correction |
| **Règlements** | Paiements partiels ou totaux, plafonnés au montant TTC |
| **Périodes comptables** | Ouverture et clôture mensuelles ; une période close ne peut plus être modifiée |
| **Tableau de bord** | Synthèse TVA calculée sur les seules écritures approuvées, brouillons en attente signalés à part |
| **Contrôle qualité** | Détection des anomalies dans les écritures |
| **Exports** | CSV (UTF-8, séparateur `;`) des écritures du mois, impression |
| **Multi-sociétés** | Un utilisateur peut appartenir à plusieurs sociétés, avec un rôle différent dans chacune |
| *En préparation* | Rapprochement bancaire et import de factures par OCR (déjà disponibles en mode démo) |

### Rôles

| Rôle | Droits |
|---|---|
| **Saisie** | Crée, modifie et soumet les écritures |
| **Validateur** | Approuve ou rejette les écritures des autres |
| **DAF** | Valide, ouvre et clôture les périodes comptables |
| **Auditeur** | Lecture seule |
| **Administrateur** | Administration technique, **sans accès** aux données comptables |

---

## Lexique

| Terme | Signification |
|---|---|
| **TVA collectée** | TVA facturée aux clients, à reverser à l'État |
| **TVA déductible** | TVA payée aux fournisseurs, que l'entreprise peut récupérer |
| **Crédit de TVA reporté** | Quand la TVA déductible dépasse la TVA collectée, l'excédent est reporté sur le mois suivant |
| **Régime du débit** | La TVA est due dès la facturation |
| **Régime de l'encaissement** | La TVA est due seulement quand le client paie (d'où le suivi des règlements) |
| **DAF** | Directeur administratif et financier |
| **Avoir** | Facture négative qui annule tout ou partie d'une facture |

---

## Stack technique

| Couche | Technologies |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS, React Router, TanStack Query, React Hook Form + Zod |
| API | Python, **FastAPI**, Pydantic, psycopg 3 |
| Base de données | **PostgreSQL 17** : Row Level Security, triggers de contrôle, migrations Alembic |
| Sécurité | Argon2, TOTP (pyotp), chiffrement Fernet, cookies `httpOnly` |
| Calcul fiscal | `api/app/services/vat.py`, en **décimales exactes** (jamais de nombres à virgule flottante) |
| Infrastructure | Docker Compose, Nginx (reverse proxy, HTTPS en production) |
| Qualité | Vitest, unittest, oxlint |

---

## Architecture

```
 Navigateur
     │  HTTPS (production) · cookie de session httpOnly
     ▼
┌─────────────────┐        ┌──────────────────────────┐        ┌───────────────────────────────────┐
│ Nginx           │ /api → │ API FastAPI              │ ─────► │ PostgreSQL 17                     │
│ reverse proxy   │        │ • sessions, TOTP         │  rôle  │ • Row Level Security par société  │
│ • en-têtes      │        │ • contrôle des rôles     │  limité│ • triggers : séparation des tâches│
│   de sécurité   │        │ • moteur TVA (Decimal)   │        │   périodes closes, immutabilité   │
│ • limite login  │        └──────────────────────────┘        │ • piste d'audit                   │
│ • front React   │                                            └───────────────────────────────────┘
└─────────────────┘         réseau Docker interne : la base n'est jamais exposée
```

Principe clé : les règles importantes (qui peut valider, quelles données on peut voir, ce qui ne peut plus être
modifié) sont appliquées **dans PostgreSQL**. Même une erreur dans l'API ne permettrait pas de les contourner.

---

## Installation complète

Prérequis : **Docker Desktop**.

```powershell
Copy-Item .env.example .env        # puis renseigner MFA_ENCRYPTION_KEY (commande dans .env.example)
docker compose up --build -d       # COMPOSE_PROFILES=dev (dans .env) lance aussi le frontend et le proxy
docker compose --profile tools run --rm migrator                              # migrations
docker compose --profile tools run --rm migrator python -m scripts.seed_dev   # données de développement
```

Ouvrir **http://localhost:5173**.

Sous Windows, `demarrer.bat` démarre l'application et `reinitialiser-dev.bat` repart d'une base vide avec les données
de démonstration. Avec GNU Make (WSL, Linux, macOS) : `make up`, `make migrate`, `make seed-dev`.

### Comptes de développement

`scripts.seed_dev` crée la société fictive **Société Démo SARL (DEV)**, un profil fiscal (débit, mensuel, hypothèses
*non validées*), les périodes mensuelles de l'année et quelques écritures. Tous les comptes ont le même mot de passe :
`DEV_SEED_PASSWORD` du `.env`, ou un mot de passe généré et affiché une seule fois.

| Compte | Rôle | TOTP |
|---|---|---|
| `saisie@demo.local` | Saisie des pièces | non |
| `validation@demo.local` | Validateur | **oui** |
| `daf@demo.local` | DAF (périodes) | **oui** |
| `audit@demo.local` | Auditeur (lecture seule) | non |
| `admin@demo.local` | Administrateur technique (sans accès comptable) | **oui** |

Les secrets TOTP sont affichés une seule fois par le script : il faut les ajouter dans une application
d'authentification (Google Authenticator, Aegis, 1Password…).

---

## Parcours fonctionnel

1. **Saisie** : *Transactions → Ajouter une facture* (client ou fournisseur, taux 20/14/10/7/0 %). L'écriture est
   créée en **brouillon** ; les montants HT/TVA/TTC sont recalculés par le serveur. La date doit tomber dans la
   période du mois affiché. Un montant négatif saisit un avoir.
2. **Soumettre** l'écriture. Elle est alors verrouillée.
3. **Validateur ou DAF** : *Approuver* ou *Rejeter* (motif obligatoire). L'auteur ne peut jamais valider sa propre
   écriture (règle appliquée par PostgreSQL). Une écriture rejetée peut être *corrigée* (retour en brouillon).
4. **Règlements** : partiels ou totaux, plafonnés au TTC. Ils alimentent le régime d'encaissement.
5. **Dashboard** : la synthèse (collectée, déductible, crédit reporté, net à payer) est calculée par l'API sur les
   seules écritures **approuvées** ; les brouillons en attente sont signalés à part.
6. **DAF** : ouvre une période manquante et clôture une période (créée par un autre utilisateur). Une période close
   est en lecture seule.
7. **Exports** : CSV (UTF-8, `;`) de toutes les écritures du mois avec leur statut ; impression.

Le rapprochement bancaire et l'import OCR de factures ne sont pas encore servis par l'API : ils restent utilisables
en mode démo et seront branchés dans une prochaine étape.

---

## Sécurité

L'application manipule des données comptables : la sécurité est traitée à chaque couche.

| Couche | Mesures |
|---|---|
| Authentification | Mots de passe hachés avec **Argon2** (12 caractères minimum), temps de réponse identique que le compte existe ou non, verrouillage après 5 échecs, **TOTP obligatoire** pour les rôles sensibles (validateur, DAF, admin), secrets TOTP chiffrés (Fernet) |
| Sessions | Jeton aléatoire stocké **haché** en base, cookie `httpOnly` + `SameSite=Strict` (protection CSRF) + `Secure` en production, révocation à la déconnexion |
| Autorisations | Rôles par société, **Row Level Security PostgreSQL** (cloisonnement des sociétés appliqué par la base elle-même), contrôle d'appartenance à chaque requête |
| Règles métier | **Séparation des tâches** appliquée par des triggers PostgreSQL : l'auteur ne valide jamais sa propre écriture, le créateur d'une période ne la clôture pas, écritures approuvées et périodes closes immuables, piste d'audit en base |
| Base de données | Comptes PostgreSQL distincts (application, migrations, audit, sauvegarde) avec le minimum de droits, requêtes paramétrées uniquement |
| Infrastructure | Conteneurs en lecture seule, sans privilèges (`cap_drop: ALL`, `no-new-privileges`), base sur un réseau Docker interne, port exposé seulement sur `127.0.0.1` en développement |
| Web (production) | HTTPS obligatoire avec HSTS, CSP stricte, `X-Frame-Options`, limitation des tentatives de connexion par adresse IP (Nginx), documentation de l'API désactivée hors développement |
| Secrets | Fichier `.env` jamais versionné ; en production, aucun mot de passe par défaut n'est accepté |

---

## Tests

| Partie | Ce qui est testé | Commande |
|---|---|---|
| Frontend (Vitest) | Calcul de TVA, journal, périodes, contrôle qualité, import OCR | `npm test` ou `make test` |
| API (unittest) | Moteur TVA : calcul HT ↔ TTC, arrondis, avoirs, paiements partiels (encaissement), crédit reporté | `make test-api` |
| Lint | Qualité du code TypeScript | `npm run lint` |

Avec Docker :

```powershell
docker compose run --build --rm --no-deps frontend npm test
docker compose run --build --rm --no-deps api python -m unittest discover -s tests -v
```

Vérification que l'API et la base répondent :

```powershell
curl.exe -i http://localhost:5173/api/health     # {"status":"ok","database":"ok"}
```

### Commandes utiles

| Action | Commande |
|---|---|
| Logs | `docker compose logs -f --tail=200` (`make logs`) |
| Shell PostgreSQL | `make db-shell` |
| API hors Docker | `npm run dev` relaie `/api` vers `VITE_API_PROXY_TARGET` (par défaut `http://127.0.0.1:8000`) |

---

## Dépannage

- **`MFA_ENCRYPTION_KEY requis`** : générer une clé (commande dans `.env.example`) et la placer dans `.env`.
  Ne changez plus cette clé une fois des comptes créés : les secrets TOTP chiffrés deviendraient illisibles.
- **Écran « API injoignable »** : `docker compose ps` doit montrer `api` et `db` en bonne santé ; voir `docker compose logs api`.
- **« Aucun profil fiscal actif »** sur le dashboard : la base n'a pas été initialisée avec `scripts.seed_dev`
  (ou un profil validé n'a pas été publié pour la période).
- **Docker Engine inaccessible** : démarrer Docker Desktop (moteur WSL2), vérifier `docker info`.
- **Port 5173 utilisé** : changer `FRONTEND_PORT` dans `.env` (toujours lié à `127.0.0.1`).
- **HMR ne détecte pas les changements** : vérifier `CHOKIDAR_USEPOLLING=true`, puis `docker compose restart frontend`.
- **Variables modifiées** : `docker compose up --build -d --force-recreate`.
- **Réinitialiser la base** : `docker compose --profile dev --profile tools down -v --remove-orphans` détruit le volume `postgres_data` (toutes les données).
- **`localhost:5173` refuse la connexion** : le frontend et le proxy font partie du profil `dev`; vérifier `COMPOSE_PROFILES=dev` dans `.env` (ou ajouter `--profile dev`).
- **« relation "companies" does not exist »** : les migrations n'ont pas été appliquées; lancer `docker compose --profile tools run --build --rm migrator`.

---

## Limites et mise en production

Pas encore prêt pour la production : les hypothèses fiscales (taux, régime, arrondis, échéances) restent
« à valider » avec l'expert-comptable ([docs/HYPOTHESES_FISCALES.md](docs/HYPOTHESES_FISCALES.md)), et TLS,
secrets d'exploitation, sauvegardes/restauration et supervision n'ont pas été éprouvés sur le serveur cible.
`scripts.seed_dev` refuse de tourner hors `APP_ENV=development` ; en production, créer la société et son premier
administrateur avec `scripts.bootstrap_company`. N'y chargez aucune donnée comptable réelle avant validation métier,
DSI et sécurité.

---

## Auteur

Projet réalisé par **BELZIAD**.
