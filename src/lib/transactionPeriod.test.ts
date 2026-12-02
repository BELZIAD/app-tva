import { describe, expect, it } from 'vitest'
import type { TransactionItem } from '../data/mockData'
import { filterTransactionsByPeriod, formatMonthLabel, getPeriodBounds, shiftMonth } from './transactionPeriod'

const transactions: TransactionItem[] = [
  {
    id: 'sale-november',
    type: 'collected',
    category: 'goods_services',
    transactionDate: '2026-10-28',
    paymentDate: '2026-11-02',
    thirdPartyName: 'Client',
    invoiceNumber: 'SALE-1',
    amountHt: 100,
    vatRate: 20,
    amountVat: 20,
    amountTtc: 120,
    status: 'paid',
  },
  {
    id: 'purchase-october',
    type: 'deductible',
    category: 'goods_services',
    transactionDate: '2026-10-31',
    paymentDate: '2026-11-01',
    thirdPartyName: 'Fournisseur',
    invoiceNumber: 'PUR-1',
    amountHt: 50,
    vatRate: 20,
    amountVat: 10,
    amountTtc: 60,
    status: 'validated',
  },
]

describe('transaction period filters', () => {
  it('uses the payment date for the cash accounting regime', () => {
    expect(filterTransactionsByPeriod(transactions, '2026-11', 'encaissement').map(({ id }) => id))
      .toEqual(['sale-november', 'purchase-october'])
  })

  it('uses the invoice date for the debit regime', () => {
    expect(filterTransactionsByPeriod(transactions, '2026-10', 'debit').map(({ id }) => id))
      .toEqual(['sale-november', 'purchase-october'])
  })

  it('returns an exclusive next-month boundary and supports navigation across years', () => {
    expect(getPeriodBounds('2026-12')).toEqual({
      startDate: '2026-12-01',
      endDate: '2027-01-01',
    })
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2027-01', -1)).toBe('2026-12')
    expect(formatMonthLabel('2026-11')).toBe('Novembre 2026')
  })
})
