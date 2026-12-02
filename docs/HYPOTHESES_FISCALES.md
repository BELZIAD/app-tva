# Hypothèses fiscales — APP TVA

**Statut général : toutes les hypothèses ci-dessous sont « à valider » par l’expert-comptable.** Aucune n’est une règle active de calcul, et aucune migration fiscale n’est appliquée dans le premier aperçu.

| Sujet | Hypothèse ou choix en attente | Statut |
|---|---|---|
| Juridiction | Maroc, déclarations relevant de la DGI; confirmer l’entité déclarante et les activités concernées. | À valider |
| Taux | La liste de travail fournie est 20 %, 14 %, 10 %, 7 % et exonéré. Les codes, opérations visées, dates d’effet et conditions d’exonération restent à confirmer à partir des références officielles. | À valider |
| Régime | Débit ou encaissement sera un paramètre de configuration versionné; confirmer le fait générateur par opération. | À valider |
| Périodicité | Mensuelle ou trimestrielle sera un paramètre; confirmer l’option applicable et les échéances. | À valider |
| Paiements | Avances, acomptes, encaissements partiels, paiements mixtes et paiements en plusieurs devises nécessitent des règles d’affectation datées. | À valider |
| Arrondis | Arrondi par ligne ou par total, mode d’arrondi, échelle interne et échelle de déclaration MAD non définis. | À valider |
| Avoirs et corrections | Convention de signe, lien avec la facture originale, période de déclaration et contre-passation à confirmer. | À valider |
| Déduction | Prérequis documentaires, prorata, TVA non récupérable, immobilisations et catégories exclues à confirmer. | À valider |
| Autoliquidation | Opérations concernées, présentation et déclaration à confirmer. | À valider |
| Devises | MAD est la devise de référence. Source du taux, date applicable, convention (MAD par unité étrangère), traitement des différences et paiements partiels restent à confirmer. | À valider |
| Déclaration | Rubriques, totaux de contrôle, format d’export et processus d’approbation à définir avec le conseiller fiscal. | À valider |
| Conservation | Durées de conservation des écritures et pièces, minimisation et masquage des données d’identification à confirmer avec l’expert et la DSI. | À valider |

État au 20 novembre 2026 : l’interface et l’API utilisent la liste de travail 20/14/10/7/0 %, la devise MAD et un arrondi au centime « demi vers le haut » par ligne (`api/app/services/vat.py`). Le jeu de développement (`scripts.seed_dev`) active un profil « débit, mensuel » marqué comme non validé. Ces choix restent des hypothèses de travail : aucun ne doit être utilisé pour une déclaration réelle avant validation par l’expert-comptable.
