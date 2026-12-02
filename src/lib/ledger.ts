import type { TransactionItem } from '../data/mockData'
import type { ApiEntry, ApiRegime } from './api'
import { centsToNumber, toCents } from './vatAudit'
import type { VatRegime } from './transactionPeriod'

export const money = (value: number | string | null | undefined): number =>
  value === null || value === undefined ? 0 : centsToNumber(toCents(String(value)))

export function regimeFromApi(regime: ApiRegime | null | undefined): VatRegime {
  return regime === 'cash_basis' ? 'encaissement' : 'debit'
}

/** Statut d'affichage historique (journal, alertes) dérivé du circuit de validation. */
function displayStatus(entry: ApiEntry): TransactionItem['status'] {
  if (entry.status === 'approved') {
    const paid = toCents(String(entry.paid ?? 0))
    const due = toCents(String(entry.amount_ttc))
    return paid >= (due < 0n ? -due : due) && due !== 0n ? 'paid' : 'validated'
  }
  return entry.status === 'submitted' ? 'pending' : 'draft'
}

export function entryToTransaction(entry: ApiEntry): TransactionItem {
  return {
    id: entry.id,
    type: entry.entry_kind === 'collected' ? 'collected' : 'deductible',
    category: entry.category === 'fixed_assets' ? 'fixed_assets' : 'goods_services',
    transactionDate: entry.document_date,
    paymentDate: entry.last_payment_date ?? undefined,
    thirdPartyName: entry.counterparty ?? '',
    invoiceNumber: entry.invoice_number ?? '',
    amountHt: money(entry.amount_ht),
    vatRate: money(entry.vat_rate),
    amountVat: money(entry.amount_vat),
    amountTtc: money(entry.amount_ttc),
    status: displayStatus(entry),
    workflowStatus: entry.status,
    createdBy: entry.created_by,
    submittedBy: entry.submitted_by,
    decisionReason: entry.decision_reason,
    paidTtc: money(entry.paid),
  }
}

export const WORKFLOW_LABELS: Record<NonNullable<TransactionItem['workflowStatus']>, string> = {
  draft: 'Brouillon',
  submitted: 'Soumise',
  approved: 'Approuvée',
  rejected: 'Rejetée',
}

export const ROLE_LABELS: Record<string, string> = {
  preparer: 'Saisie',
  validator: 'Validateur',
  daf: 'DAF',
  auditor: 'Auditeur',
  admin: 'Administrateur',
}
