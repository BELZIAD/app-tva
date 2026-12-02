import { describe, expect, it } from 'vitest'
import { calculateVatPeriod, detectAccountingAnomalies, suggestBankMatches, toCents } from './vatAudit'

const entry = (overrides: Partial<Parameters<typeof calculateVatPeriod>[0][number]> = {}) => ({
  id: 'invoice-1',
  type: 'collected' as const,
  category: 'goods_services' as const,
  transactionDate: '2026-03-05',
  paymentDate: '2026-03-20',
  thirdPartyName: 'Client A',
  invoiceNumber: 'FAC-001',
  amountHt: '100.00',
  vatRate: '20.00',
  amountVat: '20.00',
  amountTtc: '120.00',
  status: 'paid' as const,
  ...overrides,
})

describe('VAT audit engine', () => {
  it('parses and rounds decimal money to integer cents', () => {
    expect(toCents('19.995')).toBe(2000n)
    expect(toCents('-2.50')).toBe(-250n)
  })

  it('uses only settled, proportionate VAT under the cash regime', () => {
    const summary = calculateVatPeriod([
      entry({ settledAmountTtc: '60.00', status: 'pending' }),
      entry({ id: 'unpaid', transactionDate: '2026-03-08', paymentDate: undefined, status: 'pending' }),
    ], '2026-03', 'encaissement')

    expect(summary.collectedCents).toBe(1000n)
  })

  it('carries forward excess input VAT and applies prior credit first', () => {
    const purchase = entry({
      type: 'deductible',
      category: 'fixed_assets',
      amountVat: '50.00',
      amountTtc: '350.00',
      settledAmountTtc: '350.00',
    })
    const firstMonth = calculateVatPeriod([purchase], '2026-03', 'debit')
    const nextMonth = calculateVatPeriod([entry({ transactionDate: '2026-04-04', paymentDate: '2026-04-10' })], '2026-04', 'debit', '50.00')

    expect(firstMonth.creditGeneratedCents).toBe(5000n)
    expect(firstMonth.deductibleFixedAssetsCents).toBe(5000n)
    expect(nextMonth.creditUsedCents).toBe(2000n)
    expect(nextMonth.payableCents).toBe(0n)
    expect(nextMonth.creditCarriedForwardCents).toBe(3000n)
  })

  it('detects amount errors, duplicate invoices, sequence gaps and missing bank invoices', () => {
    const alerts = detectAccountingAnomalies([
      entry({ amountTtc: '121.00' }),
      entry({ id: 'invoice-2', invoiceNumber: 'FAC-003', amountTtc: '120.00' }),
      entry({ id: 'invoice-3', invoiceNumber: 'FAC-001', amountTtc: '121.00' }),
    ], [{
      id: 'bank-1',
      transactionDate: '2026-03-20',
      description: 'Virement entrant',
      thirdPartyName: 'Client A',
      amountDebit: '0.00',
      amountCredit: '120.00',
    }], '2026-03')

    expect(alerts.map((alert) => alert.code)).toEqual(expect.arrayContaining([
      'amount_mismatch',
      'duplicate',
      'sequence_gap',
      'missing_invoice',
    ]))
  })

  it('scores bank matches from direction, amount, reference, party and date', () => {
    const suggestions = suggestBankMatches([{
      id: 'bank-1',
      transactionDate: '2026-03-21',
      description: 'Virement facture FAC-001',
      thirdPartyName: 'Client A',
      reference: 'FAC-001',
      amountDebit: '0.00',
      amountCredit: '120.00',
    }], [entry()])

    expect(suggestions).toHaveLength(1)
    expect(suggestions[0]).toMatchObject({
      transactionId: 'invoice-1',
      confidence: 1,
      reasons: expect.arrayContaining(['Montant exact', 'Tiers reconnu', 'Référence facture reconnue']),
    })
  })

  it('flags an old pending invoice with no confirmed bank match', () => {
    const alerts = detectAccountingAnomalies([
      entry({ transactionDate: '2026-01-01', paymentDate: undefined, status: 'pending' }),
    ], [], '2026-03')

    expect(alerts).toContainEqual(expect.objectContaining({ code: 'unmatched_entry', entityId: 'invoice-1' }))
  })
})