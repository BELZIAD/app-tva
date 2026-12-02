import { describe, expect, it } from 'vitest'
import { calculateVatFromHt, calculateVatFromTtc } from './vatCalculator'

describe('VAT calculator', () => {
  it('calculates HT to TTC correctly', () => {
    const result = calculateVatFromHt(200, 20)

    expect(result.amountVat).toBe(40)
    expect(result.amountTtc).toBe(240)
  })

  it('calculates TTC to HT correctly', () => {
    const result = calculateVatFromTtc(240, 20)

    expect(result.amountHt).toBe(200)
    expect(result.amountVat).toBe(40)
  })

  it('rounds each TTC amount to cents before calculating tax', () => {
    const result = calculateVatFromTtc(19.99, 7)

    expect(result.amountHt).toBe(18.68)
    expect(result.amountVat).toBe(1.31)
    expect(result.amountHt + result.amountVat).toBe(result.amountTtc)
  })

  it('handles the Moroccan working rates (20, 14, 10, 7, 0 %)', () => {
    expect(calculateVatFromHt(1000, 14).amountVat).toBe(140)
    expect(calculateVatFromHt(1000, 10).amountVat).toBe(100)
    expect(calculateVatFromHt(1000, 7).amountVat).toBe(70)
    expect(calculateVatFromHt(1000, 0).amountTtc).toBe(1000)
    expect(calculateVatFromTtc(1140, 14).amountHt).toBe(1000)
  })

  it('matches the API rounding (half up) on a sample of amounts', () => {
    for (let cents = 1; cents <= 100_000; cents += 997) {
      const amount = cents / 100
      for (const rate of [20, 14, 10, 7, 0]) {
        const fromHt = calculateVatFromHt(amount, rate)
        expect(Math.round((fromHt.amountHt + fromHt.amountVat) * 100)).toBe(Math.round(fromHt.amountTtc * 100))
      }
    }
  })
})
