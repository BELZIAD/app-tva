import { useMemo } from 'react'
import { Download, Printer } from 'lucide-react'
import type { TransactionItem } from '../../data/mockData'
import { isDemoMode } from '../../lib/config'
import { WORKFLOW_LABELS } from '../../lib/ledger'
import { formatCurrency, summarizeTransactions } from '../../lib/vatCalculator'

interface ExportPanelProps {
  transactions: TransactionItem[]
  selectedMonth: string
  currency: string
}

export function ExportPanel({ transactions, selectedMonth, currency }: ExportPanelProps) {
  const money = (value: number) => formatCurrency(value, currency)
  // Hors démo, la synthèse ne retient que les écritures approuvées (comme la déclaration).
  const retained = useMemo(
    () => (isDemoMode ? transactions : transactions.filter((transaction) => transaction.workflowStatus === 'approved')),
    [transactions],
  )
  const summary = useMemo(() => summarizeTransactions(retained), [retained])

  const csvContent = useMemo(() => {
    const rows = [
      ['Date', 'Type', 'Tiers', 'N° facture', 'Taux %', 'Montant HT', 'TVA', 'Montant TTC', 'Devise', 'Statut'],
      ...transactions.map((transaction) => [
        transaction.transactionDate,
        transaction.type === 'collected' ? 'TVA collectée' : 'TVA déductible',
        transaction.thirdPartyName,
        transaction.invoiceNumber,
        String(transaction.vatRate),
        transaction.amountHt.toFixed(2),
        transaction.amountVat.toFixed(2),
        transaction.amountTtc.toFixed(2),
        currency,
        transaction.workflowStatus ? WORKFLOW_LABELS[transaction.workflowStatus] : transaction.status,
      ]),
    ]

    return rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(';')).join('\n')
  }, [currency, transactions])

  const handleDownload = () => {
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `export-tva-${selectedMonth}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  const handlePrint = () => {
    window.print()
  }

  return (
    <div className="space-y-6">
      {!isDemoMode && (
        <p className="text-xs text-[#5C5852]">
          Totaux sur les écritures approuvées ({retained.length}/{transactions.length}). Le CSV contient toutes les écritures du mois avec leur statut.
        </p>
      )}
      <section className="grid gap-4 md:grid-cols-3">
        <article className="panel p-5">
          <p className="text-sm text-[#5C5852]">Collectée</p>
          <p className="mt-4 text-2xl font-semibold">{money(summary.collected)}</p>
        </article>
        <article className="panel p-5">
          <p className="text-sm text-[#5C5852]">Déductible</p>
          <p className="mt-4 text-2xl font-semibold">{money(summary.deductible)}</p>
        </article>
        <article className="panel p-5">
          <p className="text-sm text-[#5C5852]">Net</p>
          <p className="mt-4 text-2xl font-semibold">{money(summary.net)}</p>
        </article>
      </section>

      <section className="panel p-5 md:p-6 print-panel">
        <div className="mb-5 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Rapport</p>
            <h2 className="mt-1 text-2xl font-semibold">Export comptable</h2>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" className="btn-secondary" onClick={handlePrint}>
              <Printer className="h-4 w-4" />
              Imprimer
            </button>
            <button type="button" className="btn-primary" onClick={handleDownload}>
              <Download className="h-4 w-4" />
              Télécharger CSV
            </button>
          </div>
        </div>

        <div className="overflow-hidden rounded-2xl border border-[#E5E0D8] bg-white">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-[#FAF8F5] text-[#5C5852]">
              <tr>
                <th className="px-4 py-3 font-medium">Tiers</th>
                <th className="px-4 py-3 font-medium">Taux</th>
                <th className="px-4 py-3 font-medium">Montant TTC</th>
                {!isDemoMode && <th className="px-4 py-3 font-medium">Statut</th>}
              </tr>
            </thead>
            <tbody>
              {transactions.map((transaction) => (
                <tr key={transaction.id} className="border-t border-[#E5E0D8]">
                  <td className="px-4 py-3">{transaction.thirdPartyName}</td>
                  <td className="px-4 py-3">{transaction.vatRate}%</td>
                  <td className="px-4 py-3 font-medium">{money(transaction.amountTtc)}</td>
                  {!isDemoMode && (
                    <td className="px-4 py-3 text-[#5C5852]">{transaction.workflowStatus ? WORKFLOW_LABELS[transaction.workflowStatus] : ''}</td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-6 rounded-2xl border border-dashed border-[#E5E0D8] bg-[#FAF8F5] p-4 print:hidden">
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Synthèse</p>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <p className="text-xs text-[#5C5852]">Collectée</p>
              <p className="mt-1 text-lg font-semibold">{money(summary.collected)}</p>
            </div>
            <div>
              <p className="text-xs text-[#5C5852]">Déductible</p>
              <p className="mt-1 text-lg font-semibold">{money(summary.deductible)}</p>
            </div>
            <div>
              <p className="text-xs text-[#5C5852]">Net</p>
              <p className="mt-1 text-lg font-semibold">{money(summary.net)}</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
