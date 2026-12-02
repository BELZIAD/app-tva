# APP TVA — suivi et calcul de la TVA (Maroc)

Application de suivi de la TVA (Maroc, MAD) : saisie des factures clients/fournisseurs, circuit de
validation, règlements, périodes comptables et synthèse TVA calculée côté serveur.

- **Front** : React 19 + TypeScript + Vite. Il parle uniquement à l'API (`/api`) : plus aucune dépendance Supabase.
- **API** : FastAPI + PostgreSQL. Sessions par cookie `httpOnly`, TOTP obligatoire pour les rôles sensibles,
  sécurité au niveau des lignes (RLS) par société, séparation des tâches et piste d'audit dans la base.
- **Moteur TVA** : `api/app/services/vat.py`, en décimales exactes (jamais de flottants), régimes débit et encaissement.

## Démarrer (PowerShell, à la racine du dépôt)

```powershell
Copy-Item .env.example .env        # puis renseigner MFA_ENCRYPTION_KEY (voir le commentaire dans .env)
docker compose up --build -d       # COMPOSE_PROFILES=dev (dans .env) lance aussi frontend + proxy
docker compose --profile tools run --rm migrator                              # migrations (alembic upgrade head)
docker compose --profile tools run --rm migrator python -m scripts.seed_dev   # données de développement
```

Ouvrir <http://localhost:5173>. Avec GNU Make (WSL/Linux/macOS) : `make up`, `make migrate`, `make seed-dev`.

### Comptes de développement

`scripts.seed_dev` crée la société fictive **Société Démo SARL (DEV)**, un profil fiscal actif (débit, mensuel —
hypothèses *non validées*), les périodes mensuelles de l'année et quelques écritures. Tous les comptes ont le même
mot de passe : `DEV_SEED_PASSWORD` du `.env`, ou un mot de passe généré affiché une seule fois.

| Compte | Rôle | TOTP |
|---|---|---|
| `saisie@demo.local` | Saisie des pièces | non |
| `validation@demo.local` | Validateur | **oui** |
| `daf@demo.local` | DAF (périodes) | **oui** |
| `audit@demo.local` | Auditeur (lecture seule) | non |
| `admin@demo.local` | Administrateur technique (sans accès comptable) | **oui** |

Les secrets TOTP sont affichés une seule fois par le script : ajoutez-les dans une application d'authentification
(Google Authenticator, Aegis, 1Password…). Pour recommencer à zéro : `docker compose down -v`, puis les commandes ci-dessus.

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

### Mode démo hors ligne

Avec `VITE_DEMO_MODE=true` dans `.env`, le front n'appelle aucun serveur : données fictives de
`src/data/mockData.ts` en mémoire, connexion `demo@entreprise.local` / `demo-only`. Utile pour une présentation
sans Docker ni base.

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

## Commandes utiles

| Action | Commande |
|---|---|
| Logs | `docker compose logs -f --tail=200` (`make logs`) |
| Tests front (Vitest) | `docker compose run --build --rm --no-deps frontend npm test` (`make test`) |
| Tests API (moteur TVA) | `docker compose run --build --rm --no-deps api python -m unittest discover -s tests -v` (`make test-api`) |
| Shell PostgreSQL | `make db-shell` |

Hors Docker, `npm run dev` relaie `/api` vers `VITE_API_PROXY_TARGET` (par défaut `http://127.0.0.1:8000`).

Vérifications :

```powershell
curl.exe -i http://localhost:5173/api/health     # {"status":"ok","database":"ok"}
npm.cmd run lint
npm.cmd run build
npm.cmd run test
```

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

## Production

Pas encore prêt pour la production : les hypothèses fiscales (taux, régime, arrondis, échéances) restent
« à valider » avec l'expert-comptable ([docs/HYPOTHESES_FISCALES.md](docs/HYPOTHESES_FISCALES.md)), et TLS,
secrets d'exploitation, sauvegardes/restauration et supervision n'ont pas été éprouvés sur le serveur cible.
`scripts.seed_dev` refuse de tourner hors `APP_ENV=development` ; en production, créer la société et son premier
administrateur avec `scripts.bootstrap_company`. N'y chargez aucune donnée comptable réelle avant validation métier,
DSI et sécurité.
