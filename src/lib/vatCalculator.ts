import type { TransactionItem } from '../data/mockData'
import { DEFAULT_CURRENCY } from './config'
import { centsToNumber, toCents } from './vatAudit'

export function roundCurrency(value: number): number {
  return centsToNumber(toCents(String(value)))
}

export function calculateVatFromHt(amountHt: number, rate: number) {
  const safeRate = Number.isFinite(rate) ? rate : 0
  const safeAmount = Number.isFinite(amountHt) ? amountHt : 0
  const htCents = toCents(safeAmount.toFixed(2))
  const rateHundredths = toCents(safeRate.toFixed(2))
  const vatCents = (htCents * rateHundredths + 5000n) / 10000n
  const ttcCents = htCents + vatCents

  return {
    amountHt: centsToNumber(htCents),
    amountVat: centsToNumber(vatCents),
    amountTtc: centsToNumber(ttcCents),
  }
}

export function calculateVatFromTtc(amountTtc: number, rate: number) {
  const safeRate = Number.isFinite(rate) ? rate : 0
  const safeAmount = roundCurrency(Number.isFinite(amountTtc) ? amountTtc : 0)
  const ttcCents = toCents(safeAmount.toFixed(2))
  const rateHundredths = toCents(safeRate.toFixed(2))
  const factorHundredths = 10000n + rateHundredths
  const htCents = (ttcCents * 10000n + factorHundredths / 2n) / factorHundredths
  const vatCents = ttcCents - htCents

  return {
    amountHt: centsToNumber(htCents),
    amountVat: centsToNumber(vatCents),
    amountTtc: centsToNumber(ttcCents),
  }
}

export function formatCurrency(value: number, currency = DEFAULT_CURRENCY): string {
  return new Intl.NumberFormat('fr-MA', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}

export function summarizeTransactions(transactions: TransactionItem[]) {
  const collectedCents = transactions
    .filter((transaction) => transaction.type === 'collected')
    .reduce((total, transaction) => total + toCents(transaction.amountVat), 0n)

  const deductibleCents = transactions
    .filter((transaction) => transaction.type === 'deductible')
    .reduce((total, transaction) => total + toCents(transaction.amountVat), 0n)

  return {
    collected: centsToNumber(collectedCents),
    deductible: centsToNumber(deductibleCents),
    net: centsToNumber(collectedCents - deductibleCents),
  }
}
