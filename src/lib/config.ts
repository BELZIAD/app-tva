/**
 * Configuration du front.
 *
 * - Par défaut, l'application parle à l'API FastAPI servie sous `/api` (Nginx en Docker,
 *   proxy Vite en dehors) : authentification par cookie de session, données en PostgreSQL.
 * - `VITE_DEMO_MODE=true` lance une démonstration hors ligne : données fictives en mémoire,
 *   aucun appel réseau, rien n'est enregistré.
 */
export const isDemoMode = import.meta.env.VITE_DEMO_MODE === 'true'

export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '/api').replace(/\/$/, '')

/** Liste de travail des taux marocains — statut « à valider » (docs/HYPOTHESES_FISCALES.md). */
export const VAT_RATES = [20, 14, 10, 7, 0] as const

export const DEFAULT_VAT_RATE = 20

/** Devise de référence (MAD) tant que le profil société n'en indique pas une autre. */
export const DEFAULT_CURRENCY = 'MAD'
