import type { TransactionItem } from '../data/mockData'

export type VatRegime = 'encaissement' | 'debit'

export interface PeriodBounds {
  startDate: string
  endDate: string
}

export function currentMonthValue(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function getPeriodBounds(month: string): PeriodBounds {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
  if (!match) {
    throw new Error(`Période mensuelle invalide : ${month}`)
  }

  const year = Number(match[1])
  const monthIndex = Number(match[2]) - 1
  const nextMonth = new Date(year, monthIndex + 1, 1)

  return {
    startDate: `${month}-01`,
    endDate: `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, '0')}-01`,
  }
}

export function shiftMonth(month: string, offset: number): string {
  const { startDate } = getPeriodBounds(month)
  const [year, monthNumber] = startDate.split('-').map(Number)
  const shifted = new Date(year, monthNumber - 1 + offset, 1)
  return currentMonthValue(shifted)
}

export function formatMonthLabel(month: string): string {
  const { startDate } = getPeriodBounds(month)
  const [year, monthNumber] = startDate.split('-').map(Number)
  const label = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' })
    .format(new Date(year, monthNumber - 1, 1))
  return label.charAt(0).toLocaleUpperCase('fr-FR') + label.slice(1)
}

export function filterTransactionsByPeriod(
  transactions: TransactionItem[],
  month: string,
  vatRegime: VatRegime,
): TransactionItem[] {
  const { startDate, endDate } = getPeriodBounds(month)
  const dateField = vatRegime === 'encaissement' ? 'paymentDate' : 'transactionDate'

  return transactions.filter((transaction) => {
    const date = transaction[dateField] ?? (vatRegime === 'encaissement' ? transaction.transactionDate : undefined)
    return date !== undefined && date >= startDate && date < endDate
  })
}
