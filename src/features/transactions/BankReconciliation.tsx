import { useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, Landmark, LoaderCircle, LockKeyhole, Upload } from 'lucide-react'
import { VAT_RATES } from '../../lib/config'
import { mockBankLines, type BankStatementLine, type TransactionItem } from '../../data/mockData'
import { formatCurrency, calculateVatFromTtc } from '../../lib/vatCalculator'
import { centsToNumber, suggestBankMatches, toCents, type VatAuditEntry } from '../../lib/vatAudit'

interface BankReconciliationProps {
  transactions: TransactionItem[]
  onCreateTransactions: (transactions: TransactionItem[]) => void
}

const availableRates = VAT_RATES

interface ParsedBankLine {
  transactionDate: string
  description: string
  reference: string
  amountDebit: number
  amountCredit: number
}

function parseMoney(value: string): number {
  const normalized = value.trim().replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, '')
  const parsed = Number(normalized)
  return Number.isFinite(parsed) ? Math.abs(parsed) : 0
}

function parseDate(value: string): string | null {
  const trimmed = value.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  const match = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(trimmed)
  if (!match) return null
  return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`
}

function splitCsvRow(row: string, separator: string): string[] {
  const values: string[] = []
  let current = ''
  let quoted = false
  for (let index = 0; index < row.length; index += 1) {
    const character = row[index]
    if (character === '"') {
      quoted = !quoted
    } else if (character === separator && !quoted) {
      values.push(current.trim())
      current = ''
    } else {
      current += character
    }
  }
  values.push(current.trim())
  return values
}

function parseBankCsv(content: string): ParsedBankLine[] {
  const text = content.replace(/^\uFEFF/, '')
  const rows = text.split(/\r?\n/).filter((row) => row.trim())
  if (rows.length < 2) return []
  const separator = rows[0].includes(';') ? ';' : ','
  const headers = splitCsvRow(rows[0], separator).map((header) =>
    header.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase(),
  )
  const findHeader = (names: string[]) => headers.findIndex((header) => names.some((name) => header.includes(name)))

  const dateIndex = findHeader(['date operation', 'date', 'transaction date'])
  const descriptionIndex = findHeader(['libelle', 'libellé', 'description', 'label'])
  const referenceIndex = findHeader(['reference', 'référence', 'ref'])
  const debitIndex = findHeader(['debit', 'débit'])
  const creditIndex = findHeader(['credit', 'crédit'])
  if (dateIndex < 0 || descriptionIndex < 0) return []

  return rows.slice(1).map((row) => splitCsvRow(row, separator)).flatMap((values) => {
    const transactionDate = parseDate(values[dateIndex] ?? '')
    if (!transactionDate) return []
    const amountDebit = debitIndex >= 0 ? parseMoney(values[debitIndex] ?? '') : 0
    const amountCredit = creditIndex >= 0 ? parseMoney(values[creditIndex] ?? '') : 0
    if (amountDebit === 0 && amountCredit === 0) return []
    return [{
      transactionDate,
      description: values[descriptionIndex] ?? '',
      reference: referenceIndex >= 0 ? (values[referenceIndex] ?? '') : '',
      amountDebit,
      amountCredit,
    }]
  })
}

export function BankReconciliation({ transactions, onCreateTransactions }: BankReconciliationProps) {
  const [lines, setLines] = useState<BankStatementLine[]>(mockBankLines)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [rates, setRates] = useState<Record<string, number>>(
    Object.fromEntries(mockBankLines.map((line) => [line.id, 20])),
  )
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [isImporting, setIsImporting] = useState(false)
  const fileInputRef = useRef<HTMLInputElement>(null)


  const pendingLines = lines.filter((line) => line.status === 'pending')
  const auditEntries: VatAuditEntry[] = transactions.map((transaction) => ({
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
  }))
  const bestMatches = useMemo(() => {
    const suggestions = suggestBankMatches(lines.map((line) => ({
      id: line.id,
      transactionDate: line.transactionDate,
      description: line.description,
      thirdPartyName: line.thirdPartyName,
      reference: line.reference,
      amountDebit: (line.amountDebit ?? 0).toFixed(2),
      amountCredit: (line.amountCredit ?? line.amountTtc).toFixed(2),
    })), auditEntries)
    return new Map(suggestions.filter((suggestion) => !suggestions.some((other) =>
      other.bankLineId === suggestion.bankLineId && other.confidence > suggestion.confidence,
    )).map((suggestion) => [suggestion.bankLineId, suggestion]))
  }, [auditEntries, lines])
  const transactionsById = new Map(transactions.map((transaction) => [transaction.id, transaction]))
  const selectedLines = useMemo(
    () => pendingLines.filter((line) => selectedIds.has(line.id)),
    [pendingLines, selectedIds],
  )
  const selectedSummary = useMemo(
    () =>
      selectedLines.reduce(
        (summary, line) => {
          const calculation = calculateVatFromTtc(line.amountTtc, rates[line.id] ?? 20)
          return {
            totalTtcCents: summary.totalTtcCents + toCents(calculation.amountTtc),
            totalVatCents: summary.totalVatCents + toCents(calculation.amountVat),
          }
        },
        { totalTtcCents: 0n, totalVatCents: 0n },
      ),
    [rates, selectedLines],
  )

  const toggleLine = (id: string) => {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
    setError('')
    setSuccess('')
  }

  const toggleAll = () => {
    setSelectedIds((current) =>
      current.size === pendingLines.length
        ? new Set()
        : new Set(pendingLines.map((line) => line.id)),
    )
    setError('')
    setSuccess('')
  }

  const importCsv = async (file: File) => {
    if (isImporting) return
    setIsImporting(true)
    setError('')
    setSuccess('')

    try {
      const content = await file.text()
      const parsedLines = parseBankCsv(content)
      if (parsedLines.length === 0) {
        throw new Error('Aucune opération exploitable trouvée. Vérifiez les colonnes date, libellé, débit et crédit.')
      }

      const importedLines: BankStatementLine[] = parsedLines.map((line, index) => ({
        id: `bank-import-${Date.now()}-${index}`,
        transactionDate: line.transactionDate,
        description: line.description,
        thirdPartyName: line.description,
        reference: line.reference,
        amountTtc: line.amountCredit > 0 ? line.amountCredit : line.amountDebit,
        amountDebit: line.amountDebit,
        amountCredit: line.amountCredit,
        status: 'pending',
      }))
      setLines((current) => [...importedLines, ...current.filter((line) => line.id.startsWith('bank-'))])
      setSuccess(`${parsedLines.length} opération(s) importée(s) (traitement local).`)
    } catch (caughtError) {
      setError(caughtError instanceof Error ? caughtError.message : 'Impossible d’importer le relevé bancaire.')
    } finally {
      setIsImporting(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const validateSelected = async () => {
    if (selectedLines.length === 0 || isSaving) {
      return
    }

    setIsSaving(true)
    setError('')
    setSuccess('')

    try {
      const transactions = selectedLines.map((line): TransactionItem => {
        const rate = rates[line.id] ?? 20
        const amounts = calculateVatFromTtc(line.amountTtc, rate)
        return {
          id: line.id,
          type: 'collected',
          category: 'goods_services',
          transactionDate: line.transactionDate,
          paymentDate: line.transactionDate,
          thirdPartyName: line.thirdPartyName,
          invoiceNumber: `BANK-${line.id}`,
          amountHt: amounts.amountHt,
          vatRate: rate,
          amountVat: amounts.amountVat,
          amountTtc: amounts.amountTtc,
          status: 'paid',
        }
      })

      onCreateTransactions(transactions)
      setLines((current) =>
        current.map((line) =>
          selectedIds.has(line.id) ? { ...line, status: 'reconciled' } : line,
        ),
      )
      setSelectedIds(new Set())
      setSuccess(
        `${transactions.length} écriture(s) générée(s) en mode démo.`,
      )
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : 'Impossible d’enregistrer les écritures bancaires.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <section className="panel p-5 md:p-6">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <div className="rounded-xl bg-[#111111] p-2 text-white">
              <Landmark className="h-5 w-5" />
            </div>
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Trésorerie</p>
              <h2 className="mt-1 text-2xl font-semibold">Lignes bancaires / Encaissements</h2>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="w-fit rounded-full border border-[#E5E0D8] bg-white px-3 py-1.5 text-xs font-medium text-[#5C5852]">
              {pendingLines.length} ligne(s) à rapprocher
            </span>
            <button
              type="button"
              className="btn-secondary"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
            >
              {isImporting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
              Importer CSV
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void importCsv(file)
              }}
            />
          </div>
        </div>

        <div className="mb-4 flex items-start gap-2 rounded-xl border border-[#E5E0D8] bg-white p-3 text-xs text-[#5C5852]">
          <LockKeyhole className="mt-0.5 h-4 w-4 shrink-0" />
          Mode démo : le relevé est lu dans le navigateur et les écritures restent locales. Aucune donnée n’est envoyée au serveur.
        </div>

        {error && (
          <div role="alert" className="mb-4 flex items-start gap-2 rounded-xl border border-[#B45309]/30 bg-[#B45309]/5 p-3 text-sm text-[#B45309]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            {error}
          </div>
        )}
        {success && (
          <div role="status" className="mb-4 flex items-start gap-2 rounded-xl border border-[#15803D]/20 bg-[#15803D]/5 p-3 text-sm text-[#15803D]">
            <Check className="mt-0.5 h-4 w-4 shrink-0" />
            {success}
          </div>
        )}

        <div className="overflow-hidden rounded-2xl border border-[#E5E0D8] bg-white">
          <div className="hidden overflow-x-auto md:block">
            <table className="min-w-full text-left text-sm">
              <thead className="bg-[#FAF8F5] text-[#5C5852]">
                <tr>
                  <th className="w-12 px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label="Sélectionner toutes les lignes en attente"
                      checked={pendingLines.length > 0 && selectedIds.size === pendingLines.length}
                      onChange={toggleAll}
                      className="h-4 w-4 accent-[#111111]"
                    />
                  </th>
                  <th className="px-4 py-3 font-medium">Date d’encaissement</th>
                  <th className="px-4 py-3 font-medium">Libellé / Tiers</th>
                  <th className="px-4 py-3 font-medium">Montant TTC</th>
                  <th className="px-4 py-3 font-medium">Taux TVA</th>
                  <th className="px-4 py-3 font-medium">État</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => (
                  <tr key={line.id} className="border-t border-[#E5E0D8]">
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={`Sélectionner l’encaissement de ${line.thirdPartyName}`}
                        checked={selectedIds.has(line.id)}
                        disabled={line.status === 'reconciled'}
                        onChange={() => toggleLine(line.id)}
                        className="h-4 w-4 accent-[#111111] disabled:opacity-40"
                      />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 tabular-nums text-[#5C5852]">
                      {new Intl.DateTimeFormat('fr-FR').format(new Date(`${line.transactionDate}T00:00:00`))}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-[#111111]">{line.thirdPartyName}</p>
                      <p className="text-xs text-[#5C5852]">{line.description}</p>
                      {bestMatches.has(line.id) && (
                        <p className="mt-1 text-xs text-[#5C5852]">
                          Suggestion : {transactionsById.get(bestMatches.get(line.id)!.transactionId)?.invoiceNumber}
                          {' · '}{Math.round(bestMatches.get(line.id)!.confidence * 100)}% · à confirmer
                        </p>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 font-semibold tabular-nums text-[#111111]">
                      {formatCurrency(line.amountTtc)}
                    </td>
                    <td className="px-4 py-3">
                      <select
                        aria-label={`Taux TVA pour ${line.thirdPartyName}`}
                        value={rates[line.id] ?? 20}
                        disabled={line.status === 'reconciled'}
                        onChange={(event) => {
                          setRates((current) => ({ ...current, [line.id]: Number(event.target.value) }))
                          setSuccess('')
                        }}
                        className="rounded-lg border border-[#E5E0D8] bg-[#FAF8F5] px-2 py-1.5 text-sm tabular-nums outline-none focus:border-[#111111]"
                      >
                        {availableRates.map((rate) => (
                          <option key={rate} value={rate}>{rate}%</option>
                        ))}
                      </select>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${line.status === 'reconciled' ? 'bg-[#15803D]/10 text-[#15803D]' : 'bg-[#F3EFEA] text-[#5C5852]'}`}>
                        {line.status === 'reconciled' ? 'Rapprochée' : 'À rapprocher'}
                      </span>
                    </td>
                  </tr>
                ))}
                {lines.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-sm text-[#5C5852]">Aucune ligne bancaire à afficher.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="space-y-3 p-3 md:hidden">
            <label className="flex items-center gap-2 rounded-xl bg-[#FAF8F5] px-3 py-2 text-sm text-[#5C5852]">
              <input
                type="checkbox"
                aria-label="Sélectionner toutes les lignes en attente"
                checked={pendingLines.length > 0 && selectedIds.size === pendingLines.length}
                onChange={toggleAll}
                className="h-4 w-4 accent-[#111111]"
              />
              Sélectionner toutes les lignes en attente
            </label>
            {lines.map((line) => (
              <article key={line.id} className="rounded-2xl border border-[#E5E0D8] bg-[#FAF8F5] p-4">
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    aria-label={`Sélectionner l’encaissement de ${line.thirdPartyName}`}
                    checked={selectedIds.has(line.id)}
                    disabled={line.status === 'reconciled'}
                    onChange={() => toggleLine(line.id)}
                    className="mt-1 h-4 w-4 accent-[#111111]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-[#111111]">{line.thirdPartyName}</p>
                        <p className="mt-0.5 text-xs text-[#5C5852]">{line.description}</p>
                        {bestMatches.has(line.id) && (
                          <p className="mt-1 text-xs text-[#5C5852]">
                            Facture suggérée : {transactionsById.get(bestMatches.get(line.id)!.transactionId)?.invoiceNumber}
                            {' · '}{Math.round(bestMatches.get(line.id)!.confidence * 100)}% · à confirmer
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 rounded-full bg-white px-2 py-1 text-[10px] text-[#5C5852]">
                        {line.status === 'reconciled' ? 'Rapprochée' : 'En attente'}
                      </span>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-sm">
                      <span className="text-[#5C5852]">
                        {new Intl.DateTimeFormat('fr-FR').format(new Date(`${line.transactionDate}T00:00:00`))}
                      </span>
                      <strong className="tabular-nums text-[#111111]">{formatCurrency(line.amountTtc)}</strong>
                    </div>
                    <label className="mt-3 flex items-center justify-between gap-3 text-xs text-[#5C5852]">
                      Taux TVA
                      <select
                        aria-label={`Taux TVA pour ${line.thirdPartyName}`}
                        value={rates[line.id] ?? 20}
                        disabled={line.status === 'reconciled'}
                        onChange={(event) => setRates((current) => ({ ...current, [line.id]: Number(event.target.value) }))}
                        className="rounded-lg border border-[#E5E0D8] bg-white px-2 py-1.5 text-sm tabular-nums text-[#111111]"
                      >
                        {availableRates.map((rate) => <option key={rate} value={rate}>{rate}%</option>)}
                      </select>
                    </label>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      {selectedLines.length > 0 && (
        <section className="panel sticky bottom-24 z-10 flex flex-col gap-4 border-[#111111]/10 bg-[#F3EFEA]/95 p-4 shadow-xl backdrop-blur md:flex-row md:items-center md:justify-between md:p-5 lg:bottom-4 lg:p-5">
          <div className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3">
            <div>
              <p className="text-xs text-[#5C5852]">Lignes sélectionnées</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">{selectedLines.length}</p>
            </div>
            <div>
              <p className="text-xs text-[#5C5852]">Total TTC</p>
              <p className="mt-1 text-lg font-semibold tabular-nums">
                {formatCurrency(centsToNumber(selectedSummary.totalTtcCents))}
              </p>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <p className="text-xs text-[#5C5852]">TVA collectée calculée</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-[#15803D]">
                {formatCurrency(centsToNumber(selectedSummary.totalVatCents))}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn-primary w-full md:w-auto"
            onClick={() => void validateSelected()}
            disabled={isSaving}
          >
            {isSaving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {isSaving ? 'Enregistrement...' : 'Valider et générer les écritures de TVA'}
          </button>
        </section>
      )}
    </div>
  )
}
