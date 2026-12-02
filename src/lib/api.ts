import { API_BASE_URL } from './config'

/** Erreur renvoyée par l'API, avec le statut HTTP et le message `detail` du serveur. */
export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

let companyId: string | null = null
let onUnauthorized: (() => void) | null = null

/** Société active : envoyée dans l'en-tête X-Company-Id de chaque requête. */
export function setActiveCompany(id: string | null) {
  companyId = id
}

/** Appelé quand une session expire (401) pour renvoyer vers la connexion. */
export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorized = handler
}

function detailMessage(status: number, body: unknown): string {
  const detail = (body as { detail?: unknown } | null)?.detail
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail) && detail.length > 0) {
    // Erreurs de validation FastAPI : [{ loc, msg, ... }]
    const first = detail[0] as { loc?: unknown[]; msg?: string }
    const field = Array.isArray(first.loc) ? first.loc.filter((part) => part !== 'body').join('.') : ''
    return field ? `${field} : ${first.msg ?? 'valeur invalide'}` : first.msg ?? 'Requête invalide.'
  }
  if (status === 403) return 'Action non autorisée pour votre rôle.'
  if (status >= 500) return 'Le serveur est indisponible. Réessayez dans un instant.'
  return `Erreur ${status}.`
}

export async function apiRequest<T>(
  path: string,
  options: { method?: string; body?: unknown; skipAuthRedirect?: boolean } = {},
): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'
  if (companyId) headers['X-Company-Id'] = companyId

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: options.method ?? (options.body === undefined ? 'GET' : 'POST'),
      headers,
      credentials: 'same-origin',
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch {
    throw new ApiError(0, 'API injoignable. Vérifiez que les services Docker sont démarrés.')
  }

  if (response.status === 204) return undefined as T
  const text = await response.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = null
    }
  }
  if (!response.ok) {
    if (response.status === 401 && !options.skipAuthRedirect) onUnauthorized?.()
    throw new ApiError(response.status, detailMessage(response.status, body))
  }
  return body as T
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

// ---------- contrats de l'API (voir api/app/routes) ----------

export type Role = 'preparer' | 'validator' | 'daf' | 'auditor' | 'admin'
export type EntryKind = 'collected' | 'deductible' | 'reversal'
export type EntryStatus = 'draft' | 'submitted' | 'approved' | 'rejected'
export type ApiRegime = 'debit' | 'cash_basis'
/**
 * Montant NUMERIC sérialisé par FastAPI (nombre JSON, parfois chaîne). Toujours passer par
 * `toCents(String(montant))` avant d'additionner : jamais d'arithmétique flottante sur les montants.
 */
export type Money = number | string

export interface MeResponse {
  id: string
  email: string
  companies: { id: string; legal_name: string; functional_currency: string; role: Role }[]
}

export interface LoginResponse {
  expires_at: string
  password_reset_required: boolean
}

export interface CompanyProfile {
  id: string
  legal_name: string
  country_code: string
  tax_identifier: string | null
  functional_currency: string
  role: Role
  fiscal_profile: {
    vat_regime: ApiRegime | null
    filing_period: 'monthly' | 'quarterly' | null
    valid_from: string
    valid_until: string | null
    source_reference: string | null
  } | null
}

export interface Period {
  id: string
  period_start: string
  period_end: string
  status: 'open' | 'closed'
}

export interface ApiEntry {
  id: string
  period_id: string
  entry_kind: EntryKind
  category: string | null
  document_date: string
  invoice_number: string | null
  currency_code: string
  amount_ht: Money
  amount_vat: Money
  amount_ttc: Money
  status: EntryStatus
  decision_reason: string | null
  created_by: string
  submitted_by: string | null
  approved_by: string | null
  counterparty: string | null
  vat_rate: Money | null
  paid: Money
  last_payment_date: string | null
}

export interface NewEntry {
  period_id: string
  entry_kind: 'collected' | 'deductible'
  document_date: string
  invoice_number?: string
  counterparty_name?: string
  category?: string
  vat_rate: string
  amount_ht?: string
  amount_ttc?: string
}

export interface VatSummary {
  period_id: string
  regime: ApiRegime
  currency: string
  period_start: string
  period_end: string
  collected: Money
  deductible: Money
  opening_credit: Money
  payable: Money
  closing_credit: Money
  unsettled_entry_ids: string[]
  basis: string
}

export const api = {
  login: (email: string, password: string, totpCode?: string) =>
    apiRequest<LoginResponse>('/auth/login', {
      body: { email, password, totp_code: totpCode || null },
      skipAuthRedirect: true,
    }),
  logout: () => apiRequest<void>('/auth/logout', { method: 'POST', skipAuthRedirect: true }),
  me: () => apiRequest<MeResponse>('/auth/me', { skipAuthRedirect: true }),
  company: () => apiRequest<CompanyProfile>('/company'),
  periods: () => apiRequest<Period[]>('/periods'),
  createPeriod: (periodStart: string, periodEnd: string) =>
    apiRequest<Period>('/periods', { body: { period_start: periodStart, period_end: periodEnd } }),
  closePeriod: (periodId: string) => apiRequest<Period>(`/periods/${periodId}/close`, { method: 'POST' }),
  entries: (periodId: string) => apiRequest<ApiEntry[]>(`/entries?period_id=${encodeURIComponent(periodId)}&limit=500`),
  createEntry: (entry: NewEntry) =>
    apiRequest<{ id: string; amount_ht: Money; amount_vat: Money; amount_ttc: Money }>('/entries', { body: entry }),
  submitEntry: (id: string) => apiRequest<{ id: string; status: EntryStatus }>(`/entries/${id}/submit`, { method: 'POST' }),
  approveEntry: (id: string) => apiRequest<{ id: string; status: EntryStatus }>(`/entries/${id}/approve`, { method: 'POST' }),
  rejectEntry: (id: string, reason: string) =>
    apiRequest<{ id: string; status: EntryStatus }>(`/entries/${id}/reject`, { body: { reason } }),
  reopenEntry: (id: string) => apiRequest<{ id: string; status: EntryStatus }>(`/entries/${id}/reopen`, { method: 'POST' }),
  addPayment: (id: string, paymentDate: string, amount: string, reference?: string) =>
    apiRequest<{ id: string }>(`/entries/${id}/payments`, {
      body: { payment_date: paymentDate, amount, source_reference: reference || null },
    }),
  summary: (periodId: string) => apiRequest<VatSummary>(`/vat/summary?period_id=${encodeURIComponent(periodId)}`),
}
