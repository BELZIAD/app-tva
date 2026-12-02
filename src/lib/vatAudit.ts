import { VAT_RATES } from './config'

export type MoneyValue = number | string
export type VatEntryType = 'collected' | 'deductible'
export type VatCategory = 'goods_services' | 'fixed_assets'
export type VatRule = 'encaissement' | 'debit'

export interface VatSettlement {
  paymentDate: string
  amountTtc: MoneyValue
}

export interface VatAuditEntry {
  id: string
  type: VatEntryType
  category: VatCategory
  transactionDate: string
  paymentDate?: string
  thirdPartyName: string
  invoiceNumber: string
  amountHt: MoneyValue
  vatRate: MoneyValue
  amountVat: MoneyValue
  amountTtc: MoneyValue
  settledAmountTtc?: MoneyValue
  settlements?: VatSettlement[]
  status?: 'paid' | 'pending' | 'draft' | 'validated'
}

export interface BankAuditLine {
  id: string
  transactionDate: string
  description: string
  thirdPartyName: string
  reference?: string
  amountDebit: MoneyValue
  amountCredit: MoneyValue
  matchedEntryIds?: string[]
}

export interface VatPeriodSummary {
  collectedCents: bigint
  deductibleCents: bigint
  deductibleGoodsServicesCents: bigint
  deductibleFixedAssetsCents: bigint
  priorCreditCents: bigint
  creditUsedCents: bigint
  payableCents: bigint
  creditGeneratedCents: bigint
  creditCarriedForwardCents: bigint
}

export interface AccountingAlert {
  id: string
  code: 'missing_invoice' | 'sequence_gap' | 'duplicate' | 'near_duplicate' | 'amount_mismatch' | 'unusual_vat_rate' | 'outside_period' | 'unmatched_entry'
  severity: 'warning' | 'error'
  entityType: 'entry' | 'bank_line' | 'invoice_number'
  entityId: string
  message: string
}

export interface BankMatchSuggestion {
  bankLineId: string
  transactionId: string
  confidence: number
  reasons: string[]
}

const moneyPattern = /^(-?)(\d+)(?:\.(\d*))?$/

export function toCents(value: MoneyValue): bigint {
  const text = String(value).trim()
  const match = moneyPattern.exec(text)
  if (!match) {
    throw new Error(`Montant invalide: ${text}`)
  }

  const [, sign, whole, fraction = ''] = match
  const paddedFraction = `${fraction}00`
  let cents = BigInt(whole) * 100n + BigInt(paddedFraction.slice(0, 2))
  if (Number(paddedFraction[2] ?? '0') >= 5) {
    cents += 1n
  }
  return sign === '-' ? -cents : cents
}

export function centsToNumber(cents: bigint): number {
  return Number(cents) / 100
}

function percentageHundredths(value: MoneyValue): bigint {
  return toCents(value)
}

function roundedDivide(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) {
    return 0n
  }
  return (numerator + denominator / 2n) / denominator
}

function entryVatForPeriod(entry: VatAuditEntry, month: string, regime: VatRule): bigint {
  const eventDate = regime === 'debit'
    ? entry.transactionDate
    : entry.paymentDate ?? (entry.status === 'paid' ? entry.transactionDate : '')
  if (!eventDate.startsWith(`${month}-`)) {
    return 0n
  }

  if (regime === 'debit') {
    return toCents(entry.amountVat)
  }

  const invoiceTtc = toCents(entry.amountTtc)
  if (entry.settlements) {
    const periodSettlements = entry.settlements
      .filter((settlement) => settlement.paymentDate.startsWith(`${month}-`))
      .reduce((total, settlement) => total + toCents(settlement.amountTtc), 0n)
    if (invoiceTtc <= 0n || periodSettlements <= 0n) {
      return 0n
    }
    const appliedTtc = periodSettlements > invoiceTtc ? invoiceTtc : periodSettlements
    return roundedDivide(toCents(entry.amountVat) * appliedTtc, invoiceTtc)
  }

  const settledTtc = entry.settledAmountTtc !== undefined
    ? toCents(entry.settledAmountTtc)
    : entry.status === 'paid'
      ? invoiceTtc
      : 0n
  if (invoiceTtc <= 0n || settledTtc <= 0n) {
    return 0n
  }
  const appliedTtc = settledTtc > invoiceTtc ? invoiceTtc : settledTtc
  return roundedDivide(toCents(entry.amountVat) * appliedTtc, invoiceTtc)
}

export function calculateVatPeriod(
  entries: VatAuditEntry[],
  month: string,
  regime: VatRule,
  priorCredit: MoneyValue = 0,
): VatPeriodSummary {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error(`Période mensuelle invalide: ${month}`)
  }

  let collectedCents = 0n
  let deductibleGoodsServicesCents = 0n
  let deductibleFixedAssetsCents = 0n

  for (const entry of entries) {
    const vatCents = entryVatForPeriod(entry, month, regime)
    if (entry.type === 'collected') {
      collectedCents += vatCents
    } else if (entry.category === 'fixed_assets') {
      deductibleFixedAssetsCents += vatCents
    } else {
      deductibleGoodsServicesCents += vatCents
    }
  }

  const deductibleCents = deductibleGoodsServicesCents + deductibleFixedAssetsCents
  const priorCreditCents = toCents(priorCredit)
  const balanceBeforeCredit = collectedCents - deductibleCents
  const creditUsedCents = balanceBeforeCredit > 0n
    ? (priorCreditCents < balanceBeforeCredit ? priorCreditCents : balanceBeforeCredit)
    : 0n
  const payableCents = balanceBeforeCredit > priorCreditCents
    ? balanceBeforeCredit - priorCreditCents
    : 0n
  const creditGeneratedCents = deductibleCents > collectedCents
    ? deductibleCents - collectedCents
    : 0n
  const creditCarriedForwardCents = priorCreditCents + deductibleCents > collectedCents
    ? priorCreditCents + deductibleCents - collectedCents
    : 0n

  return {
    collectedCents,
    deductibleCents,
    deductibleGoodsServicesCents,
    deductibleFixedAssetsCents,
    priorCreditCents,
    creditUsedCents,
    payableCents,
    creditGeneratedCents,
    creditCarriedForwardCents,
  }
}

function normalized(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim().toLocaleLowerCase('fr-FR')
}

function monthOf(date: string): string {
  return date.slice(0, 7)
}

function entryAmountMatches(left: VatAuditEntry, right: VatAuditEntry, toleranceCents: bigint): boolean {
  const delta = toCents(left.amountTtc) - toCents(right.amountTtc)
  return (delta < 0n ? -delta : delta) <= toleranceCents
}

export function detectAccountingAnomalies(
  entries: VatAuditEntry[],
  bankLines: BankAuditLine[],
  month: string,
  allowedRates: MoneyValue[] = VAT_RATES.map(String),
): AccountingAlert[] {
  const alerts: AccountingAlert[] = []
  const periodEntries = entries.filter((entry) => monthOf(entry.transactionDate) === month)
  const allowedRateCents = new Set(allowedRates.map((rate) => toCents(rate).toString()))
  const endOfPeriod = Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1)
  const matchedEntryIds = new Set(bankLines.flatMap((line) => line.matchedEntryIds ?? []))

  for (const entry of entries) {
    const daysOutstanding = (endOfPeriod - Date.parse(`${entry.transactionDate}T00:00:00Z`)) / 86_400_000
    if ((entry.status === 'pending' || entry.status === 'draft') && daysOutstanding > 30 && !matchedEntryIds.has(entry.id)) {
      alerts.push({
        id: `unmatched:${entry.id}`,
        code: 'unmatched_entry',
        severity: 'warning',
        entityType: 'entry',
        entityId: entry.id,
        message: `Facture ${entry.invoiceNumber || entry.id} non rapprochée depuis plus de 30 jours.`,
      })
    }

    if (monthOf(entry.transactionDate) !== month) {
      const eventDate = entry.paymentDate
      if (eventDate && monthOf(eventDate) === month) {
        alerts.push({
          id: `outside-period:${entry.id}`,
          code: 'outside_period',
          severity: 'warning',
          entityType: 'entry',
          entityId: entry.id,
          message: `La facture ${entry.invoiceNumber || entry.id} est datée hors de la période sélectionnée.`,
        })
      }
    }

    if (monthOf(entry.transactionDate) !== month) {
      continue
    }

    if (toCents(entry.amountHt) + toCents(entry.amountVat) !== toCents(entry.amountTtc)) {
      alerts.push({
        id: `amount:${entry.id}`,
        code: 'amount_mismatch',
        severity: 'error',
        entityType: 'entry',
        entityId: entry.id,
        message: `HT + TVA ne correspond pas au TTC pour ${entry.invoiceNumber || entry.id}.`,
      })
    }

    if (!allowedRateCents.has(percentageHundredths(entry.vatRate).toString())) {
      alerts.push({
        id: `rate:${entry.id}`,
        code: 'unusual_vat_rate',
        severity: 'warning',
        entityType: 'entry',
        entityId: entry.id,
        message: `Le taux de TVA ${entry.vatRate}% n’appartient pas aux taux configurés.`,
      })
    }
  }

  for (let leftIndex = 0; leftIndex < periodEntries.length; leftIndex += 1) {
    const left = periodEntries[leftIndex]
    if (!left.invoiceNumber.trim()) {
      continue
    }

    for (let rightIndex = leftIndex + 1; rightIndex < periodEntries.length; rightIndex += 1) {
      const right = periodEntries[rightIndex]
      const sameNumber = normalized(left.invoiceNumber) === normalized(right.invoiceNumber)
      const sameParty = normalized(left.thirdPartyName) === normalized(right.thirdPartyName)
      const sameAmount = entryAmountMatches(left, right, 0n)
      const dateGap = Math.abs(Date.parse(left.transactionDate) - Date.parse(right.transactionDate)) / 86_400_000
      const closeAmount = entryAmountMatches(left, right, 100n)

      if (sameNumber && sameParty && sameAmount) {
        alerts.push({
          id: `duplicate:${left.id}:${right.id}`,
          code: 'duplicate',
          severity: 'error',
          entityType: 'entry',
          entityId: right.id,
          message: `Doublon probable: même numéro, tiers et montant que ${left.invoiceNumber}.`,
        })
      } else if (sameParty && closeAmount && dateGap <= 7) {
        alerts.push({
          id: `near-duplicate:${left.id}:${right.id}`,
          code: 'near_duplicate',
          severity: 'warning',
          entityType: 'entry',
          entityId: right.id,
          message: `Facture proche de ${left.invoiceNumber || left.id}: tiers, date et montant similaires.`,
        })
      }
    }
  }

  const invoiceNumbers = new Map<string, Set<number>>()
  const sequenceLabels = new Map<string, string>()
  for (const entry of periodEntries) {
    if (entry.type !== 'collected') {
      continue
    }
    const match = /^(.*?)(\d+)$/.exec(entry.invoiceNumber.trim())
    if (!match) {
      continue
    }
    const series = normalized(match[1])
    const sequence = Number(match[2])
    const numbers = invoiceNumbers.get(series) ?? new Set<number>()
    numbers.add(sequence)
    invoiceNumbers.set(series, numbers)
    sequenceLabels.set(series, match[1])
  }
  for (const [series, numbers] of invoiceNumbers) {
    const sorted = [...numbers].sort((left, right) => left - right)
    for (let index = 1; index < sorted.length; index += 1) {
      if (sorted[index] - sorted[index - 1] > 1) {
        alerts.push({
          id: `sequence:${series}:${sorted[index - 1]}:${sorted[index]}`,
          code: 'sequence_gap',
          severity: 'warning',
          entityType: 'invoice_number',
          entityId: sequenceLabels.get(series) ?? series,
          message: `Rupture de séquence entre ${sorted[index - 1]} et ${sorted[index]}.`,
        })
      }
    }
  }

  for (const line of bankLines.filter((item) => monthOf(item.transactionDate) === month)) {
    if (line.matchedEntryIds?.length) {
      continue
    }
    alerts.push({
      id: `missing-invoice:${line.id}`,
      code: 'missing_invoice',
      severity: 'warning',
      entityType: 'bank_line',
      entityId: line.id,
      message: `Mouvement bancaire sans facture associée: ${line.description || line.thirdPartyName}.`,
    })
  }

  return alerts
}

export function suggestBankMatches(
  bankLines: BankAuditLine[],
  entries: VatAuditEntry[],
  minimumConfidence = 0.3,
): BankMatchSuggestion[] {
  const suggestions: BankMatchSuggestion[] = []

  for (const bankLine of bankLines) {
    const bankAmount = toCents(bankLine.amountCredit) > 0n
      ? toCents(bankLine.amountCredit)
      : toCents(bankLine.amountDebit)
    const isCredit = toCents(bankLine.amountCredit) > 0n
    if (bankAmount <= 0n) continue

    for (const entry of entries) {
      if ((isCredit && entry.type !== 'collected') || (!isCredit && entry.type !== 'deductible')) {
        continue
      }

      const invoiceAmount = toCents(entry.amountTtc)
      const amountDifference = invoiceAmount > bankAmount ? invoiceAmount - bankAmount : bankAmount - invoiceAmount
      const reasons: string[] = []
      let confidence = 0

      if (amountDifference === 0n) {
        confidence += 0.55
        reasons.push('Montant exact')
      } else if (bankAmount < invoiceAmount && bankAmount * 100n >= invoiceAmount * 25n) {
        confidence += 0.3
        reasons.push('Règlement partiel possible')
      } else if (amountDifference * 100n <= invoiceAmount) {
        confidence += 0.2
        reasons.push('Montant proche')
      }

      const text = normalized(`${bankLine.description} ${bankLine.thirdPartyName} ${bankLine.reference ?? ''}`)
      const party = normalized(entry.thirdPartyName)
      const invoiceNumber = normalized(entry.invoiceNumber)
      if (party.length > 2 && text.includes(party)) {
        confidence += 0.2
        reasons.push('Tiers reconnu')
      }
      if (invoiceNumber.length > 2 && text.includes(invoiceNumber)) {
        confidence += 0.3
        reasons.push('Référence facture reconnue')
      }

      const eventDate = entry.paymentDate ?? entry.transactionDate
      const dayGap = Math.abs(Date.parse(bankLine.transactionDate) - Date.parse(eventDate)) / 86_400_000
      if (Number.isFinite(dayGap) && dayGap <= 3) {
        confidence += 0.15
        reasons.push('Date à moins de 3 jours')
      } else if (Number.isFinite(dayGap) && dayGap <= 14) {
        confidence += 0.08
        reasons.push('Date à moins de 14 jours')
      }

      confidence = Math.min(1, confidence)
      if (confidence >= minimumConfidence) {
        suggestions.push({
          bankLineId: bankLine.id,
          transactionId: entry.id,
          confidence,
          reasons,
        })
      }
    }
  }

  return suggestions.sort((left, right) =>
    left.bankLineId.localeCompare(right.bankLineId) || right.confidence - left.confidence,
  )
}