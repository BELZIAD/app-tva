import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRightLeft, Plus } from 'lucide-react'
import { DEFAULT_VAT_RATE, VAT_RATES } from '../../lib/config'
import { calculateVatFromHt, calculateVatFromTtc, formatCurrency } from '../../lib/vatCalculator'
import type { JournalPrefill } from '../transactions/TransactionJournal'

interface VatCalculatorProps {
  currency: string
}

export function VatCalculator({ currency }: VatCalculatorProps) {
  const navigate = useNavigate()
  const [direction, setDirection] = useState<'ht' | 'ttc'>('ht')
  const [amount, setAmount] = useState('1500')
  const [rate, setRate] = useState<number>(DEFAULT_VAT_RATE)

  const result = useMemo(() => {
    const numericAmount = Number(amount) || 0

    if (direction === 'ht') {
      return calculateVatFromHt(numericAmount, rate)
    }

    return calculateVatFromTtc(numericAmount, rate)
  }, [amount, direction, rate])

  // Ouvre le formulaire du journal pré-rempli : l'écriture est complétée (tiers, n°, date) puis validée là-bas.
  const handleAddToLedger = () => {
    const prefill: JournalPrefill = { amountHt: result.amountHt, vatRate: rate }
    navigate('/transactions', { state: { prefill } })
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
      <section className="panel p-5 md:p-6">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Calculateur</p>
            <h2 className="mt-1 text-2xl font-semibold">HT ↔ TTC</h2>
          </div>
          <div className="rounded-full bg-[#111111] p-2 text-white">
            <ArrowRightLeft className="h-4 w-4" />
          </div>
        </div>

        <div className="mb-5 inline-flex rounded-xl border border-[#E5E0D8] bg-white p-1">
          {(['ht', 'ttc'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setDirection(mode)}
              className={`rounded-lg px-3 py-2 text-sm font-medium transition ${
                direction === mode ? 'bg-[#111111] text-white' : 'text-[#5C5852]'
              }`}
            >
              {mode === 'ht' ? 'Montant HT' : 'Montant TTC'}
            </button>
          ))}
        </div>

        <div className="space-y-4">
          <label className="block text-sm font-medium text-[#111111]">
            {direction === 'ht' ? 'Montant HT' : 'Montant TTC'}
            <input
              type="number"
              step="0.01"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              className="mt-2 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 text-base outline-none transition focus:border-[#111111]"
            />
          </label>

          <label className="block text-sm font-medium text-[#111111]">
            Taux de TVA
            <select
              value={rate}
              onChange={(event) => setRate(Number(event.target.value))}
              className="mt-2 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 text-base outline-none transition focus:border-[#111111]"
            >
              {VAT_RATES.map((option) => (
                <option key={option} value={option}>
                  {option === 0 ? '0 % (exonéré)' : `${option} %`}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="panel p-5 md:p-6">
        <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Résultat</p>
        <div className="mt-4 space-y-3 rounded-2xl border border-[#E5E0D8] bg-white p-4">
          <div className="flex items-center justify-between text-sm text-[#5C5852]">
            <span>Montant HT</span>
            <strong className="font-semibold text-[#111111]">{formatCurrency(result.amountHt, currency)}</strong>
          </div>
          <div className="flex items-center justify-between text-sm text-[#5C5852]">
            <span>TVA</span>
            <strong className="font-semibold text-[#B45309]">{formatCurrency(result.amountVat, currency)}</strong>
          </div>
          <div className="flex items-center justify-between text-sm text-[#5C5852]">
            <span>Montant TTC</span>
            <strong className="font-semibold text-[#111111]">{formatCurrency(result.amountTtc, currency)}</strong>
          </div>
        </div>

        <button type="button" className="btn-primary mt-5 w-full" onClick={handleAddToLedger}>
          <Plus className="h-4 w-4" />
          Saisir comme facture
        </button>
      </section>
    </div>
  )
}
