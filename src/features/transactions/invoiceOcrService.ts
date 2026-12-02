import { calculateVatFromHt, roundCurrency } from '../../lib/vatCalculator'
import { VAT_RATES } from '../../lib/config'

export interface ExtractedInvoice {
  thirdPartyName: string
  invoiceNumber: string
  transactionDate: string
  amountHt: number
  vatRate: number
  amountVat: number
  amountTtc: number
  confidence: number
}

function stableHash(value: string): number {
  let hash = 0
  for (const character of value) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0
  }
  return hash
}

function supplierFromFilename(filename: string): string {
  const basename = filename.replace(/\.[^.]+$/, '')
  const supplier = basename
    .replace(/^(facture|invoice|scan)[-_ ]*/i, '')
    .replace(/(?:FAC|FACT|INV)[-_ ]*\d[\w-]*/i, '')
    .replace(/\b\d{4}[-_]\d{2}[-_]\d{2}\b/g, '')
    .replace(/[_-]+/g, ' ')
    .trim()

  return supplier || 'Fournisseur à confirmer'
}

export async function extractInvoiceData(file: File): Promise<ExtractedInvoice> {
  await new Promise((resolve) => setTimeout(resolve, 350))

  const hash = stableHash(file.name)
  const basename = file.name.replace(/\.[^.]+$/, '')
  const invoiceNumber = basename.match(/(?:FAC|FACT|INV)[-_ ]*\d[\w-]*/i)?.[0]
    ?? `OCR-${String(hash).slice(-6)}`
  const vatRate = VAT_RATES[hash % VAT_RATES.length]
  const amountHt = roundCurrency(150 + (hash % 80000) / 100)
  const amounts = calculateVatFromHt(amountHt, vatRate)
  const modifiedDate = new Date(file.lastModified)

  return {
    thirdPartyName: supplierFromFilename(file.name),
    invoiceNumber,
    transactionDate: Number.isNaN(modifiedDate.getTime())
      ? new Date().toISOString().slice(0, 10)
      : modifiedDate.toISOString().slice(0, 10),
    amountHt,
    vatRate,
    amountVat: amounts.amountVat,
    amountTtc: amounts.amountTtc,
    confidence: 0.72,
  }
}
