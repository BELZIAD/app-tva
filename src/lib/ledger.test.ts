import { describe, expect, it } from 'vitest'
import type { ApiEntry } from './api'
import { entryToTransaction, money, regimeFromApi } from './ledger'

const base: ApiEntry = {
  id: 'e1',
  period_id: 'p1',
  entry_kind: 'collected',
  category: 'goods_services',
  document_date: '2026-11-12',
  invoice_number: 'FAC-1',
  currency_code: 'MAD',
  amount_ht: 1000.0,
  amount_vat: 200.0,
  amount_ttc: 1200.0,
  status: 'approved',
  decision_reason: null,
  created_by: 'u1',
  submitted_by: 'u1',
  approved_by: 'u2',
  counterparty: 'Atlas Retail',
  vat_rate: 20.0,
  paid: 0,
  last_payment_date: null,
}

describe('API entry mapping', () => {
  it('converts API amounts (numbers or decimal strings) to cents-exact numbers', () => {
    expect(money('1234.565000')).toBe(1234.57)
    expect(money(0.1 + 0.2)).toBe(0.3)
    expect(money(null)).toBe(0)
  })

  it('maps workflow and settlement to display status', () => {
    expect(entryToTransaction(base).status).toBe('validated')
    expect(entryToTransaction({ ...base, paid: 600 }).status).toBe('validated')
    expect(entryToTransaction({ ...base, paid: '1200.000000', last_payment_date: '2026-11-20' })).toMatchObject({
      status: 'paid',
      paymentDate: '2026-11-20',
      paidTtc: 1200,
    })
    expect(entryToTransaction({ ...base, status: 'submitted' }).status).toBe('pending')
    expect(entryToTransaction({ ...base, status: 'rejected', decision_reason: 'Doublon' })).toMatchObject({
      status: 'draft',
      workflowStatus: 'rejected',
      decisionReason: 'Doublon',
    })
  })

  it('treats a fully refunded credit note as settled', () => {
    const credit = { ...base, amount_ht: -100, amount_vat: -20, amount_ttc: -120, paid: 120 }
    expect(entryToTransaction(credit).status).toBe('paid')
  })

  it('maps kinds, categories and regimes', () => {
    const supplier = entryToTransaction({ ...base, entry_kind: 'deductible', category: 'fixed_assets', counterparty: null })
    expect(supplier).toMatchObject({ type: 'deductible', category: 'fixed_assets', thirdPartyName: '', vatRate: 20 })
    expect(regimeFromApi('cash_basis')).toBe('encaissement')
    expect(regimeFromApi('debit')).toBe('debit')
    expect(regimeFromApi(null)).toBe('debit')
  })
})
