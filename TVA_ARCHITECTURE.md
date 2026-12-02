# Conception initiale — application de gestion de la TVA

> **Statut :** proposition technique à valider. Le Maroc est le pays de travail, sous réserve de confirmation. Aucun taux, fait générateur, droit à déduction, échéance, durée de conservation ou format de déclaration n'est considéré comme une règle validée. Les exemples et données de démonstration du produit ne constituent pas une référence fiscale.

## Contexte observé et risques immédiats

- Le dépôt est une application React/TypeScript avec Supabase Auth, Postgres et Storage. Il n'y a pas de service métier serveur dédié visible dans le dépôt.
- Le calcul actuel reçoit des `number`, arrondit avec `toFixed`, et le formateur impose EUR. Les choix d'arrondi et de devise ne conviennent pas comme fondation comptable sans décision explicite.
- Des taux sont définis dans l'interface, les données de démonstration, le traitement OCR et le trigger SQL. Ils ne sont pas versionnés par date d'effet.
- Les tables et reçus sont isolés par `user_id`/UID. Cela ne modélise pas une entreprise avec plusieurs utilisateurs, des rôles distincts et la séparation saisie/validation.
- La configuration actuelle de Supabase persiste la session côté navigateur. Les données de régime sont aussi lues dans `localStorage`. Une décision d'architecture de session est nécessaire avant d'y placer des informations ou privilèges sensibles.
- Le statut et les opérations ne disposent pas encore d'un cycle de validation/clôture complet, d'une piste d'audit immuable ni d'un contrôle de période clôturée visibles dans le schéma.

## Architecture proposée

```mermaid
flowchart LR
  U[Comptables, responsables, auditeurs] --> WEB[React + TypeScript]
  WEB --> API[API métier versionnée /v1]
  API --> AUTH[OIDC / Supabase Auth]
  API --> DOMAIN[Services applicatifs]
  DOMAIN --> TAX[Module fiscal pur, versionné]
  DOMAIN --> DB[(PostgreSQL)]
  DOMAIN --> OBJ[Stockage privé des pièces]
  DOMAIN --> JOB[File de travaux asynchrones]
  DB --> AUDIT[Journal d'audit append-only]
  JOB --> DOMAIN
```

**Choix proposés.** Garder React/TypeScript et PostgreSQL/Supabase pour limiter la réécriture. Mettre les mutations comptables, l'autorisation RBAC et les transitions sensibles derrière une API serveur (ou fonctions serveur durcies) ; le client ne devient jamais l'autorité. Isoler les calculs et décisions fiscales dans un module pur, alimenté par une configuration fiscale approuvée et datée. Utiliser des transactions Postgres pour validations et déclarations, et une file de travaux pour imports/recalculs lourds. Générer un contrat OpenAPI et versionner l'API en `/v1`.

Les politiques RLS restent une seconde barrière d'isolation par entreprise. Chaque ressource est filtrée par `company_id`, et les opérations critiques revalident rôle, appartenance, état et version dans la même transaction. Ne jamais exposer une clé Supabase privilégiée au navigateur.

## Modèle de données proposé

Toutes les tables opérationnelles portent `company_id`; clés étrangères composites empêchent de relier des lignes de sociétés différentes. Montants en `NUMERIC` avec précision à fixer selon les devises validées. Les champs ci-dessous sont conceptuels, les contraintes fiscales restent à confirmer.

| Table | Rôle et contraintes principales |
|---|---|
| `companies` | Entité juridique, pays, devise fonctionnelle et paramètres de présentation. Pays/devise configurables et validés avant activation. |
| `company_memberships` | `company_id`, `user_id`, rôle, état, dates d'effet; `UNIQUE(company_id,user_id)`. Les rôles sont attribués côté serveur. |
| `fiscal_profiles` | Régime et période de déclaration avec dates d'effet et références de validation. Pas de valeurs par défaut fiscales silencieuses. |
| `vat_rate_versions` | Code, taux `NUMERIC`, traitement/type, `valid_from`, `valid_to`, source/référence et approbateur. Contraintes d'intervalle sans chevauchement par code/juridiction; lignes publiées immuables. |
| `counterparties` | Fournisseurs/clients et identifiants fiscaux avec visibilité minimisée. Index par société et identifiant normalisé selon politique approuvée. |
| `documents` | Métadonnées de pièce, chemin opaque privé, empreinte, type validé, taille, état d'analyse antivirus, auteur. Pas d'URL publique. |
| `vat_entries` | Écriture source, type collectée/déductible à confirmer, dates document/événement/paiement, tiers, devise et taux de change daté si nécessaire, HT/TVA/TTC, catégorie, état, version optimiste. Conserver le taux/version appliqué comme instantané. |
| `vat_entry_lines` | Détail ventilé par traitement/taux, montants en `NUMERIC`, références à la version fiscale et contrôles d'équilibre. Nécessaire si une facture combine plusieurs traitements. |
| `entry_reversals` | Contre-passation liée à l'écriture originale; pas de suppression physique d'une écriture validée. |
| `periods` | Périodes, statut, version et dates. Verrouillage transactionnel après clôture; réouverture par approbation distincte et événement audité. |
| `declarations` / `declaration_lines` | Instantané calculé, période, version de calcul, statut, approbateurs, empreinte/export et clé d'idempotence. Enregistrement reproductible des montants soumis. |
| `audit_events` | Journal append-only: acteur, société, action, objet, horodatage serveur, avant/après minimisés, raison, corrélation et IP selon politique de confidentialité. Aucun droit UPDATE/DELETE pour le rôle applicatif. |
| `idempotency_keys` / `jobs` | Clé unique par société/opération, empreinte de requête, état et résultat; suivi/reprise des imports et génération de déclaration. |

**Index à prévoir :** `(company_id, document_date)`, `(company_id, period_id, status)`, `(company_id, normalized_invoice_number, counterparty_id)` selon règle de doublons, index des relations et de `valid_from/valid_to`; index partiels sur jobs actifs et idempotence. Ajouter des `CHECK` sur montants/états et des clés étrangères. Les règles métier complexes ne sont pas remplacées par des contraintes front-end.

## Matrice de rôles initiale

Les permissions s'appliquent toujours à la société membre et à l'état de l'objet. Séparation des tâches : un auteur ne peut pas approuver sa propre écriture ni sa propre clôture/déclaration. Un administrateur technique n'acquiert pas automatiquement les droits comptables.

| Action | Saisie | Validateur / chef comptable | DAF | Auditeur | Admin technique |
|---|---:|---:|---:|---:|---:|
| Lire les écritures de la société | Oui | Oui | Oui | Oui, lecture seule | Non par défaut |
| Créer/modifier brouillon | Oui | Oui | Selon délégation | Non | Non |
| Soumettre à validation | Oui | Oui | Selon délégation | Non | Non |
| Valider une écriture d'autrui | Non | Oui | Selon délégation | Non | Non |
| Annuler / contre-passer | Demande | Oui, avec motif | Selon délégation | Non | Non |
| Préparer une déclaration | Non | Oui | Oui | Non | Non |
| Approuver / transmettre déclaration | Non | Selon délégation distincte | Oui | Non | Non |
| Clôturer / demander réouverture | Demande | Approbation | Approbation renforcée | Non | Non |
| Consulter audit et exports | Limité | Oui | Oui | Oui, sans modification | Accès technique journalisé si incident |
| Gérer membres/configuration | Non | Non | Approbation éventuelle | Non | Oui, sans accès implicite aux écritures |

À valider : si certaines fonctions peuvent être cumulées, règles de suppléance, MFA, accès d'urgence et visibilité des identifiants fiscaux.

## Checklist sécurité et mise en production

- [ ] SSO/OIDC disponible; MFA obligatoire pour approbateurs et administrateurs; politiques de session et révocation décidées.
- [ ] RBAC et séparation des tâches appliqués côté serveur; RLS Postgres par société; tests d'accès croisé et IDOR.
- [ ] Secrets hors du code; rôles DB minimaux; TLS, chiffrement des sauvegardes et stockage privé configurés.
- [ ] Audit append-only testable, horodaté côté serveur et expurgé de données personnelles non nécessaires.
- [ ] Pas de suppression des écritures validées; période verrouillée; réouverture autorisée et tracée.
- [ ] Validation de schémas côté serveur, requêtes paramétrées, CSRF/XSS/CSP/en-têtes, limitation de débit et erreurs génériques.
- [ ] Upload : liste de formats, taille maximale, nom opaque, stockage hors accès public, antivirus et politique de rétention.
- [ ] Montants décimaux, politique d'arrondi approuvée, devise et change daté, tests des cas limites et jeu de référence anonymisé.
- [ ] Imports/validations/déclarations idempotents; concurrence optimiste; transactions ACID; migrations versionnées et réversibles.
- [ ] CI : lint, types, tests, analyse des dépendances et SAST; environnements séparés et données de recette anonymisées.
- [ ] Journaux structurés avec corrélation; métriques, alertes et health checks; plan de sauvegarde/restauration testé.
- [ ] RPO/RTO, durée de conservation, responsable d'incident, procédure de restauration et revue d'accès documentés.
- [ ] Accessibilité, langues FR/AR/EN, formats de nombres/dates et masquage par rôle vérifiés avec utilisateurs.

## Décisions à obtenir avant le moteur fiscal

À confirmer avec vous et l'expert-comptable/conseiller fiscal :

1. Pays Maroc confirmé ? Quelle entité juridique, devise fonctionnelle et éventuelles activités/régimes distincts ?
2. Régime applicable et fait générateur pour achats/ventes; traitement des encaissements partiels, avances et paiements mixtes ?
3. Référentiel officiel des taux, catégories, exemptions et dates d'effet à charger; qui l'approuve et comment traiter une correction rétroactive ?
4. Règle d'arrondi : par ligne ou total, précision de calcul intermédiaire, mode d'arrondi et égalités HT/TVA/TTC attendues ?
5. TVA déductible : conditions, prorata, dépenses exclues/non récupérables, immobilisations, avoirs et autoliquidation ?
6. Devises : source et date du taux de change, devise d'enregistrement et méthode d'écart ?
7. Périodicité, échéances, schéma de déclaration, processus d'approbation et mode de transmission/export attendus ?
8. Conservation des factures/données, loi de protection applicable, localisation/hébergement, accès et masquage des identifiants fiscaux ?
9. Utilisateurs et volume réels, sociétés multiples, SSO disponible, administrateurs, délégations et processus de clôture ?

Jusqu'à réponse, les taux visibles dans les données de démonstration, valeurs par défaut de devise/régime, exemples d'échéances et calculs existants sont **non autoritatifs**. Le premier module de calcul doit accepter une configuration fiscale datée explicite, refuser les entrées invalides et ne publier aucun résultat comptable sans règle d'arrondi validée.

## Architecture fonctionnelle livrée

L’application existante reste organisée par fonctionnalités, avec des règles métier pures dans `src/lib`. Les nouveaux calculs ne dépendent ni de React ni de Supabase; les vues adaptent les écritures vers les contrats du moteur.

```text
src/
  app/                         # à extraire si le routage grossit
  features/
    auth/                      # session et garde de routes
    dashboard/                 # Overview, synthèse et AccountingQualityPanel
    transactions/              # journal, import OCR, rapprochement bancaire
      invoiceOcrService.ts     # adaptateur d’extraction démo ou fournisseur
    calculator/                # saisie et simulation TVA
    exports/                   # CSV UTF-8 BOM et impression
    profile/                   # régime, société et paramètres
  lib/
    vatAudit.ts                # centimes BigInt, calcul mensuel, anomalies, suggestions
    transactionPeriod.ts       # bornes et sélection de période
    api.ts                     # client HTTP de l'API FastAPI (cookie de session, X-Company-Id)
    ledger.ts                  # écritures API → modèle d'affichage
supabase/
  schema.sql                   # schéma de base
  migrations/                  # extensions transactionnelles et policies RLS
api/app/
  extraction.py                # point d’extension recommandé pour OCR réel
```

Les dossiers déjà présents sont conservés; `app/`, `features/documents/` et un service API dédié sont des extractions possibles quand le volume justifiera ces frontières, pas des copies à créer immédiatement.

## Schéma Supabase opérationnel

Le schéma complet s’obtient en appliquant `supabase/schema.sql`, puis les migrations dans l’ordre. La migration `supabase/migrations/20261119100000_vat_audit_workflow.sql` ajoute les structures ci-dessous. Toute donnée de montant est `NUMERIC(12,2)` en base; les documents restent dans des buckets privés.

| Table | Colonnes et invariants principaux |
|---|---|
| `profiles` | Identité propriétaire, société, devise et régime existants. `id` référence `auth.users`. |
| `vat_rates` | `user_id`, libellé, taux `NUMERIC(5,2)`, indicateur par défaut. Les taux effectifs doivent ensuite être versionnés par date et juridiction. |
| `transactions` | Factures client/fournisseur existantes, HT/TVA/TTC, taux, dates, catégorie et état; extension `document_type`, `extraction_status`, `settled_amount_ttc`; clé unique `(id,user_id)`. |
| `transaction_payments` | Règlements partiels par date, montant TTC et référence; FK composite `(transaction_id,user_id)` vers la facture. |
| `transaction_documents` | Chemin opaque unique, bucket, type MIME, taille, empreinte SHA-256, état/confiance/provider d’extraction, JSON extrait; FK propriétaire composite vers l’écriture si validée. |
| `bank_statements` | Document, période, compte, devise et état d’import. |
| `bank_statement_lines` | Date d’opération, date de valeur, libellé, référence, débit ou crédit (exactement un côté non nul), empreinte anti-import en double. |
| `reconciliation_matches` | Mouvement + facture, confiance `NUMERIC(5,4)`, motifs JSON, état suggéré/confirmé/rejeté; un seul rapprochement confirmé par mouvement. |
| `monthly_vat_credits` | Une ligne par propriétaire/mois: crédit d’ouverture, généré, imputé, clôture, TVA collectée/déductible, version du calcul et statut. |
| `accounting_alerts` | Alerte stable par propriétaire/clé, mois, type, sévérité, objet et état ouvert/vérifié/ignoré avec date de revue. |

Indexes principaux: factures par propriétaire/date; règlements par facture/date; relevés et mouvements par propriétaire/date; rapprochements par état/confiance; crédits et alertes par propriétaire/période. Les clés étrangères composites empêchent les relations entre propriétaires différents. Des `CHECK` bornent les montants, états, taux de confiance et côtés débit/crédit. Les index uniques protègent l’idempotence des imports et des rapprochements.

RLS est activée sur chaque table ajoutée. Les politiques `*_are_private` autorisent les opérations authentifiées uniquement si `auth.uid() = user_id`; les FK composites constituent une deuxième barrière contre les références croisées. Storage utilise les buckets privés `receipts` et `bank_statements`; les chemins commencent par `{auth.uid()}/`. Une clé `service_role` ne doit jamais être exposée au client.

## Moteur métier

`src/lib/vatAudit.ts` convertit les chaînes décimales en centimes `bigint` avant toute somme ou comparaison. Il n’utilise pas d’opération flottante pour la TVA. Les montants ne sont reconvertis en `number` qu’au rendu. Les taux en pourcentage restent des valeurs décimales et ne servent pas à additionner les montants.

Pour un régime de débits, la TVA de l’écriture est prise à la date de facture. Pour les encaissements, seules les écritures réglées sont retenues, avec ventilation proportionnelle pour un règlement partiel: `TVA imputée = arrondi(TVA facture × TTC réglé / TTC facture)`. Le contrat accepte plusieurs règlements datés. L’imputation du crédit antérieur est plafonnée au solde positif; le crédit de clôture est `max(crédit antérieur + TVA déductible − TVA collectée, 0)`, et le net à payer `max(TVA collectée − TVA déductible − crédit antérieur, 0)`.

Le moteur d’alertes contrôle l’équilibre HT+TVA/TTC, les taux présents dans la configuration, les dates, les doublons exacts/proches, les trous de séquence client et les mouvements sans facture liée. Le score de rapprochement est explicable: direction débit/crédit, exactitude/proximité du montant, tiers, référence et proximité de date. Une suggestion ne devient jamais un rapprochement confirmé sans action comptable.

Les fonctions ne constituent pas une validation du droit fiscal. Les taux autorisés, dates de fait générateur, arrondis légaux, récupérabilité, prorata, avoirs et règles de déclaration doivent provenir d’un paramétrage versionné approuvé pour le pays concerné. Les valeurs d’exemple du mode démo sont fictives.

## Composants React

- `App.tsx`: routes protégées, sélecteur mensuel, raccourcis d’import/contrôle, chargement des écritures et récupération du crédit du mois précédent.
- `Overview.tsx`: KPI de TVA collectée/déductible, ventilation biens-services/immobilisations, crédit ouvert, net dû/crédit reportable et suivi de période.
- `AccountingQualityPanel.tsx`: alertes calculées, filtres, skeleton, états vides, persistance vérifié/ignoré et lien vers le journal.
- `TransactionJournal.tsx`: navigation journal/client/fournisseur, rapprochement et import documentaire.
- `InvoiceOcrImport.tsx`: glisser-déposer PDF/JPG/PNG, extraction démo, révision des champs et stockage privé du reçu.
- `BankReconciliation.tsx`: lignes de relevé, calcul de suggestions de correspondance et confirmation manuelle.

Le projet utilise déjà Vite, TypeScript strict, Tailwind, React Query, Zod, Supabase et Lucide. Les composants shadcn/ui et React Hook Form ne sont pas encore installés/utilisés; les vues actuelles conservent leurs contrôles existants plutôt que d’introduire une deuxième bibliothèque de composants au milieu du chantier.

## Étape 2 — front branché sur l'API (20 novembre 2026)

Le front n'utilise plus Supabase. `src/lib/api.ts` appelle l'API sous `/api` avec le cookie de session `httpOnly`
(jamais de jeton dans `localStorage`) et l'en-tête `X-Company-Id` de la société active. `useLedger` charge le profil
société, les périodes, les écritures et la synthèse TVA du mois; toutes les mutations passent par l'API, qui reste
l'autorité (rôles, séparation des tâches, périodes closes, montants recalculés). La synthèse affichée est celle du
serveur (écritures approuvées). Routes ajoutées : `GET /company`, `POST /entries/{id}/reopen`; `GET /entries` renvoie
aussi taux, catégorie, auteur et dernier règlement; la date d'une pièce doit appartenir à sa période.
Le rapprochement bancaire et l'OCR restent en mode démo jusqu'à leur API. Les sections Supabase ci-dessus sont
historiques.
