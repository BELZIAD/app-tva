import { useMemo, useState } from 'react'
import { AlertTriangle, Check, CircleHelp, ExternalLink, EyeOff, ShieldCheck } from 'lucide-react'
import { Link } from 'react-router-dom'
import { mockBankLines, type TransactionItem } from '../../data/mockData'
import { isDemoMode } from '../../lib/config'
import { detectAccountingAnomalies, type AccountingAlert, type BankAuditLine, type VatAuditEntry } from '../../lib/vatAudit'

type AlertStatus = 'open' | 'verified' | 'ignored'
type AlertFilter = 'all' | 'open' | 'verified' | 'ignored'

interface AccountingQualityPanelProps {
  transactions: TransactionItem[]
  selectedMonth: string
  isLoading?: boolean
}

function toAuditEntry(transaction: TransactionItem): VatAuditEntry {
  return {
    id: transaction.id,
    type: transaction.type,
    category: transaction.category,
    transactionDate: transaction.transactionDate,
    paymentDate: transaction.paymentDate,
    thirdPartyName: transaction.thirdPartyName,
    invoiceNumber: transaction.invoiceNumber,
    amountHt: transaction.amountHt,
    vatRate: transaction.vatRate,
    amountVat: transaction.amountVat,
    amountTtc: transaction.amountTtc,
    status: transaction.status,
  }
}

function toBankAuditLine(line: typeof mockBankLines[number]): BankAuditLine {
  return {
    id: line.id,
    transactionDate: line.transactionDate,
    description: line.description,
    thirdPartyName: line.thirdPartyName,
    amountDebit: '0.00',
    amountCredit: line.amountTtc.toFixed(2),
  }
}

export function AccountingQualityPanel({ transactions, selectedMonth, isLoading = false }: AccountingQualityPanelProps) {
  // Les relevés bancaires ne sont pas encore servis par l'API : seules les données de démo en contiennent.
  const bankLines = useMemo<BankAuditLine[]>(() => (isDemoMode ? mockBankLines.map(toBankAuditLine) : []), [])
  const [statuses, setStatuses] = useState<Record<string, AlertStatus>>({})
  const [filter, setFilter] = useState<AlertFilter>('all')
  const entries = useMemo(() => transactions.map(toAuditEntry), [transactions])
  const alerts = useMemo(
    () => detectAccountingAnomalies(entries, bankLines, selectedMonth),
    [bankLines, entries, selectedMonth],
  )
  const alertStatusKey = (alertId: string) => `${selectedMonth}:${alertId}`

  const visibleAlerts = alerts.filter((alert) => filter === 'all' || (statuses[alertStatusKey(alert.id)] ?? 'open') === filter)
  const openCount = alerts.filter((alert) => (statuses[alertStatusKey(alert.id)] ?? 'open') === 'open').length

  // Le suivi vérifié/ignoré reste local à la session tant que l'API n'expose pas les alertes.
  const updateStatus = (alert: AccountingAlert, status: Exclude<AlertStatus, 'open'>) => {
    setStatuses((current) => ({ ...current, [alertStatusKey(alert.id)]: status }))
  }

  return (
    <section className="panel p-5 md:p-6">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-[#111111] p-2 text-[#FAF8F5]"><ShieldCheck className="h-5 w-5" /></div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#5C5852]">Piste de contrôle</p>
            <h2 className="mt-1 text-xl font-semibold">Alertes & contrôle qualité comptable</h2>
            <p className="mt-1 text-sm text-[#5C5852]">{openCount} point(s) à traiter sur la période</p>
          </div>
        </div>
        <div role="tablist" aria-label="Filtrer les alertes" className="flex w-fit max-w-full overflow-x-auto rounded-lg border border-[#E5E0D8] bg-white p-1">
          {([
            ['all', 'Tout'], ['open', 'À traiter'], ['verified', 'Vérifiés'], ['ignored', 'Ignorés'],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={filter === value}
              onClick={() => setFilter(value)}
              className={`shrink-0 rounded-md px-3 py-1.5 text-xs font-medium ${filter === value ? 'bg-[#111111] text-white' : 'text-[#5C5852]'}`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-3" aria-label="Chargement du contrôle qualité">
          {[0, 1, 2].map((item) => <div key={item} className="h-16 animate-pulse rounded-lg bg-white" />)}
        </div>
      ) : visibleAlerts.length === 0 ? (
        <div className="flex items-center gap-3 rounded-lg border border-[#E5E0D8] bg-white p-5 text-sm text-[#5C5852]">
          <CircleHelp className="h-5 w-5 shrink-0" />
          {alerts.length === 0 ? 'Aucune anomalie détectée pour cette période.' : 'Aucune alerte dans ce filtre.'}
        </div>
      ) : (
        <ul className="divide-y divide-[#E5E0D8] rounded-lg border border-[#E5E0D8] bg-white">
          {visibleAlerts.map((alert) => {
            const status = statuses[alertStatusKey(alert.id)] ?? 'open'
            return (
              <li key={alert.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                  <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${alert.severity === 'error' ? 'text-[#B42318]' : 'text-[#A35B00]'}`} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#111111]">{alert.message}</p>
                    <p className="mt-1 text-xs text-[#5C5852]">
                      {alert.severity === 'error' ? 'À corriger' : 'À vérifier'}
                      {status !== 'open' ? ` · ${status === 'verified' ? 'Vérifié' : 'Ignoré'}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1 self-end sm:self-auto">
                  <Link to="/transactions" title="Ouvrir le journal" aria-label="Ouvrir le journal des transactions" className="rounded-md p-2 text-[#5C5852] hover:bg-[#F3EFEA] hover:text-[#111111]">
                    <ExternalLink className="h-4 w-4" />
                  </Link>
                  <button type="button" title="Marquer comme vérifié" aria-label="Marquer comme vérifié" disabled={status === 'verified'} onClick={() => updateStatus(alert, 'verified')} className="rounded-md p-2 text-[#5C5852] hover:bg-[#F3EFEA] hover:text-[#111111] disabled:opacity-40">
                    <Check className="h-4 w-4" />
                  </button>
                  <button type="button" title="Ignorer" aria-label="Ignorer cette alerte" disabled={status === 'ignored'} onClick={() => updateStatus(alert, 'ignored')} className="rounded-md p-2 text-[#5C5852] hover:bg-[#F3EFEA] hover:text-[#111111] disabled:opacity-40">
                    <EyeOff className="h-4 w-4" />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}