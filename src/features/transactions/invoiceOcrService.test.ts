import { describe, expect, it } from 'vitest'
import { extractInvoiceData } from './invoiceOcrService'

describe('mock invoice OCR service', () => {
  it('returns reviewable invoice data with internally consistent totals', async () => {
    const file = new File(['invoice'], 'Facture-ACME-FAC-2026-123.pdf', {
      type: 'application/pdf',
      lastModified: Date.UTC(2026, 2, 15),
    })

    const result = await extractInvoiceData(file)

    expect(result.thirdPartyName).toContain('ACME')
    expect(result.invoiceNumber).toBe('FAC-2026-123')
    expect(result.transactionDate).toBe('2026-03-15')
    expect(result.amountHt + result.amountVat).toBe(result.amountTtc)
    expect(result.confidence).toBeGreaterThan(0)
    expect(result.confidence).toBeLessThan(1)
  })
})
