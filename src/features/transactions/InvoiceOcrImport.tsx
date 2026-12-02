import { useEffect, useRef, useState } from 'react'
import { AlertCircle, Check, FileImage, FileText, LoaderCircle, ScanLine, Upload, X } from 'lucide-react'
import { z } from 'zod'
import type { TransactionItem } from '../../data/mockData'
import { calculateVatFromHt, roundCurrency } from '../../lib/vatCalculator'
import { extractInvoiceData, type ExtractedInvoice } from './invoiceOcrService'
import { VAT_RATES } from '../../lib/config'

type DeductibleCategory = 'goods_services' | 'fixed_assets'

type InvoiceFields = Omit<ExtractedInvoice, 'confidence'> & {
  category: DeductibleCategory
}

interface InvoiceDocument {
  id: string
  file: File
  previewUrl: string
  status: 'processing' | 'review' | 'error' | 'validated'
  fields: InvoiceFields | null
  confidence: number | null
  error: string | null
}

interface InvoiceOcrImportProps {
  onCreateTransaction: (transaction: TransactionItem) => void
}

const invoiceSchema = z.object({
  thirdPartyName: z.string().trim().min(1, 'Le nom du fournisseur est obligatoire.'),
  invoiceNumber: z.string().trim().min(1, 'Le numéro de facture est obligatoire.'),
  transactionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'La date de facture est invalide.'),
  amountHt: z.number().finite().nonnegative('Le montant HT doit être positif ou nul.'),
  vatRate: z.number().finite().min(0).max(100, 'Le taux de TVA doit être compris entre 0 et 100 %.'),
  amountVat: z.number().finite().nonnegative('Le montant de TVA doit être positif ou nul.'),
  amountTtc: z.number().finite().positive('Le montant TTC doit être supérieur à zéro.'),
  category: z.enum(['goods_services', 'fixed_assets']),
}).refine(
  (values) => Math.abs(roundCurrency(values.amountHt + values.amountVat) - roundCurrency(values.amountTtc)) <= 0.01,
  { message: 'Le total TTC doit correspondre au montant HT augmenté de la TVA.' },
)

const maximumFileSize = 20 * 1024 * 1024

function isSupportedInvoice(file: File): boolean {
  const extension = file.name.split('.').pop()?.toLowerCase()
  const expectedType = extension === 'pdf'
    ? 'application/pdf'
    : extension === 'jpg' || extension === 'jpeg'
      ? 'image/jpeg'
      : extension === 'png'
        ? 'image/png'
        : null

  return expectedType !== null && (file.type === expectedType || file.type === '')
}

function makeDocumentId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `invoice-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

export function InvoiceOcrImport({ onCreateTransaction }: InvoiceOcrImportProps) {
  const [documents, setDocuments] = useState<InvoiceDocument[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const previewUrls = useRef<string[]>([])
  const selectedDocument = documents.find((document) => document.id === selectedId) ?? null

  useEffect(() => () => {
    previewUrls.current.forEach((previewUrl) => URL.revokeObjectURL(previewUrl))
  }, [])

  const addFiles = (fileList: FileList | File[]) => {
    const accepted: File[] = []
    const rejected: string[] = []

    for (const file of Array.from(fileList)) {
      if (!isSupportedInvoice(file)) {
        rejected.push(`${file.name} : format non pris en charge`)
      } else if (file.size > maximumFileSize) {
        rejected.push(`${file.name} : taille supérieure à 20 Mo`)
      } else {
        accepted.push(file)
      }
    }

    if (rejected.length > 0) {
      setError(rejected.join('. '))
    } else {
      setError('')
    }
    setNotice('')

    const queued = accepted.map((file): InvoiceDocument => {
      const previewUrl = URL.createObjectURL(file)
      previewUrls.current.push(previewUrl)
      return {
        id: makeDocumentId(),
        file,
        previewUrl,
        status: 'processing',
        fields: null,
        confidence: null,
        error: null,
      }
    })

    if (queued.length > 0) {
      setDocuments((current) => [...current, ...queued])
      setSelectedId((current) => current ?? queued[0].id)

      for (const document of queued) {
        void extractInvoiceData(document.file)
          .then((extracted) => {
            setDocuments((current) => current.map((item) => item.id === document.id
              ? {
                  ...item,
                  status: 'review',
                  confidence: extracted.confidence,
                  fields: { ...extracted, category: 'goods_services' },
                }
              : item))
          })
          .catch((caughtError: unknown) => {
            setDocuments((current) => current.map((item) => item.id === document.id
              ? {
                  ...item,
                  status: 'error',
                  error: caughtError instanceof Error ? caughtError.message : 'Échec de l’analyse OCR simulée.',
                }
              : item))
          })
      }
    }
  }

  const updateFields = <K extends keyof InvoiceFields>(key: K, value: InvoiceFields[K]) => {
    if (!selectedId) {
      return
    }

    setDocuments((current) => current.map((document) => {
      if (document.id !== selectedId || !document.fields) {
        return document
      }
      return { ...document, fields: { ...document.fields, [key]: value } }
    }))
    setError('')
    setNotice('')
  }

  const updateAmountsFromHt = (amountHt: number, vatRate: number) => {
    if (!selectedId) {
      return
    }

    const amounts = calculateVatFromHt(amountHt, vatRate)
    setDocuments((current) => current.map((document) =>
      document.id === selectedId && document.fields
        ? {
            ...document,
            fields: {
              ...document.fields,
              amountHt,
              amountVat: amounts.amountVat,
              amountTtc: amounts.amountTtc,
            },
          }
        : document,
    ))
    setError('')
    setNotice('')
  }

  const validateAndSave = async () => {
    if (!selectedDocument?.fields || selectedDocument.status !== 'review' || isSaving) {
      return
    }

    const validation = invoiceSchema.safeParse(selectedDocument.fields)
    if (!validation.success) {
      setError(validation.error.issues[0]?.message ?? 'Vérifiez les données de la facture.')
      return
    }

    setIsSaving(true)
    setError('')
    setNotice('')

    try {
      const transaction: TransactionItem = {
        id: makeDocumentId(),
        type: 'deductible',
        category: validation.data.category,
        transactionDate: validation.data.transactionDate,
        thirdPartyName: validation.data.thirdPartyName,
        invoiceNumber: validation.data.invoiceNumber,
        amountHt: validation.data.amountHt,
        vatRate: validation.data.vatRate,
        amountVat: validation.data.amountVat,
        amountTtc: validation.data.amountTtc,
        status: 'validated',
      }

      onCreateTransaction(transaction)
      setDocuments((current) => current.map((document) => document.id === selectedDocument.id
        ? { ...document, status: 'validated' }
        : document))
      setNotice(
        'Facture comptabilisée en mode démo. Le fichier reste uniquement dans cette session.',
      )
    } catch (caughtError) {
      setError(
        caughtError instanceof Error
          ? caughtError.message
          : 'Impossible de valider la facture fournisseur.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-5">
      <section className="panel p-5 md:p-6">
        <div className="mb-5 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Achats / TVA déductible</p>
            <h2 className="mt-1 text-2xl font-semibold">Import intelligent de factures</h2>
          </div>
          <span className="w-fit rounded-full border border-[#E5E0D8] bg-white px-3 py-1.5 text-xs font-medium text-[#5C5852]">
            {documents.filter((document) => document.status !== 'validated').length} à vérifier
          </span>
        </div>

        <div
          onDragOver={(event) => {
            event.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setIsDragging(false)
            addFiles(event.dataTransfer.files)
          }}
          className={`rounded-2xl border-2 border-dashed p-6 text-center transition md:p-8 ${isDragging ? 'border-[#111111] bg-white' : 'border-[#E5E0D8] bg-[#FAF8F5]'}`}
        >
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#111111] text-white">
            <Upload className="h-5 w-5" />
          </div>
          <p className="font-semibold text-[#111111]">Déposez plusieurs factures ici</p>
          <p className="mt-1 text-sm text-[#5C5852]">PDF, JPG ou PNG — 20 Mo maximum par fichier</p>
          <button type="button" className="btn-secondary mt-4" onClick={() => inputRef.current?.click()}>
            Choisir des fichiers
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            multiple
            className="sr-only"
            onChange={(event) => {
              if (event.target.files) {
                addFiles(event.target.files)
              }
              event.target.value = ''
            }}
          />
        </div>

        <p className="mt-3 rounded-xl border border-[#E5E0D8] bg-white p-3 text-xs text-[#5C5852]">
          Mode démo : le traitement OCR est simulé dans le navigateur. Les fichiers et écritures ne sont envoyés à aucun serveur.
        </p>

        {documents.length > 0 && (
          <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
            {documents.map((document, index) => (
              <button
                key={document.id}
                type="button"
                onClick={() => {
                  setSelectedId(document.id)
                  setError('')
                  setNotice('')
                }}
                className={`flex min-w-44 items-center gap-2 rounded-xl border px-3 py-2 text-left transition ${selectedId === document.id ? 'border-[#111111] bg-white' : 'border-[#E5E0D8] bg-[#F3EFEA]'}`}
              >
                {document.file.type === 'application/pdf' || document.file.name.toLowerCase().endsWith('.pdf')
                  ? <FileText className="h-4 w-4 shrink-0 text-[#5C5852]" />
                  : <FileImage className="h-4 w-4 shrink-0 text-[#5C5852]" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-[#111111]">{document.file.name}</span>
                  <span className="block text-[10px] text-[#5C5852]">
                    {document.status === 'processing' ? 'Analyse...' : document.status === 'validated' ? 'Comptabilisée' : document.status === 'error' ? 'Erreur OCR' : `Facture ${index + 1} · à vérifier`}
                  </span>
                </span>
                {document.status === 'processing' && <LoaderCircle className="h-3.5 w-3.5 animate-spin" />}
                {document.status === 'validated' && <Check className="h-3.5 w-3.5 text-[#15803D]" />}
              </button>
            ))}
          </div>
        )}
      </section>

      {selectedDocument && (
        <section className="grid items-start gap-5 xl:grid-cols-[1fr_1fr]">
          <div className="panel overflow-hidden p-4 md:p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Document source</p>
                <h3 className="mt-1 max-w-[48vw] truncate text-base font-semibold">{selectedDocument.file.name}</h3>
              </div>
              <span className="rounded-full bg-white px-2.5 py-1 text-xs text-[#5C5852]">
                {(selectedDocument.file.size / (1024 * 1024)).toFixed(2)} Mo
              </span>
            </div>
            <div className="flex min-h-[360px] items-center justify-center overflow-hidden rounded-xl border border-[#E5E0D8] bg-white md:min-h-[560px]">
              {selectedDocument.file.type === 'application/pdf' || selectedDocument.file.name.toLowerCase().endsWith('.pdf') ? (
                <iframe
                  title={`Aperçu de ${selectedDocument.file.name}`}
                  src={selectedDocument.previewUrl}
                  className="h-[560px] w-full"
                />
              ) : (
                <img
                  src={selectedDocument.previewUrl}
                  alt={`Aperçu de ${selectedDocument.file.name}`}
                  className="max-h-[560px] w-full object-contain"
                />
              )}
            </div>
          </div>

          <div className="panel p-4 md:p-5">
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Vérification OCR</p>
                <h3 className="mt-1 text-xl font-semibold">Données de la facture</h3>
              </div>
              {selectedDocument.confidence !== null && (
                <span className="shrink-0 rounded-full bg-[#B45309]/10 px-2.5 py-1 text-xs font-medium text-[#B45309]">
                  Simulation · {Math.round(selectedDocument.confidence * 100)} %
                </span>
              )}
            </div>

            {selectedDocument.status === 'processing' && (
              <div className="flex items-center gap-2 rounded-xl border border-[#E5E0D8] bg-white p-4 text-sm text-[#5C5852]">
                <LoaderCircle className="h-4 w-4 animate-spin" />
                Extraction des champs...
              </div>
            )}
            {selectedDocument.error && (
              <div role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-[#B45309]/30 bg-white p-3 text-sm text-[#B45309]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {selectedDocument.error}
              </div>
            )}
            {selectedDocument.status === 'review' && selectedDocument.fields && (
              <>
                <div className="mb-4 flex items-start gap-2 rounded-xl border border-[#E5E0D8] bg-white p-3 text-xs text-[#5C5852]">
                  <ScanLine className="mt-0.5 h-4 w-4 shrink-0" />
                  Extraction simulée : contrôlez les valeurs avec le document avant comptabilisation.
                </div>

                <div className="space-y-3">
                  <label className="block text-sm font-medium text-[#111111]">
                    Fournisseur
                    <input
                      value={selectedDocument.fields.thirdPartyName}
                      onChange={(event) => updateFields('thirdPartyName', event.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 outline-none focus:border-[#111111]"
                    />
                  </label>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-[#111111]">
                      N° facture
                      <input
                        value={selectedDocument.fields.invoiceNumber}
                        onChange={(event) => updateFields('invoiceNumber', event.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 outline-none focus:border-[#111111]"
                      />
                    </label>
                    <label className="block text-sm font-medium text-[#111111]">
                      Date de facture
                      <input
                        type="date"
                        value={selectedDocument.fields.transactionDate}
                        onChange={(event) => updateFields('transactionDate', event.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 outline-none focus:border-[#111111]"
                      />
                    </label>
                  </div>

                  <div className="rounded-xl border border-[#E5E0D8] bg-white p-3">
                    <p className="mb-3 text-xs font-semibold uppercase tracking-[0.16em] text-[#5C5852]">Catégorie de TVA déductible</p>
                    <div className="grid grid-cols-2 gap-2">
                      {([
                        ['goods_services', 'Biens et services'],
                        ['fixed_assets', 'Immobilisations'],
                      ] as const).map(([category, label]) => (
                        <button
                          key={category}
                          type="button"
                          aria-pressed={selectedDocument.fields?.category === category}
                          onClick={() => updateFields('category', category)}
                          className={`rounded-lg border px-3 py-2 text-xs font-medium transition ${selectedDocument.fields?.category === category ? 'border-[#111111] bg-[#111111] text-white' : 'border-[#E5E0D8] text-[#5C5852]'}`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm font-medium text-[#111111]">
                      Montant HT
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={selectedDocument.fields.amountHt}
                        onChange={(event) => updateAmountsFromHt(Number(event.target.value), selectedDocument.fields?.vatRate ?? 0)}
                        className="mt-1.5 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 text-right tabular-nums outline-none focus:border-[#111111]"
                      />
                    </label>
                    <label className="block text-sm font-medium text-[#111111]">
                      Taux de TVA
                      <select
                        value={selectedDocument.fields.vatRate}
                        onChange={(event) => {
                          const rate = Number(event.target.value)
                          updateAmountsFromHt(selectedDocument.fields?.amountHt ?? 0, rate)
                          updateFields('vatRate', rate)
                        }}
                        className="mt-1.5 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 text-right tabular-nums outline-none focus:border-[#111111]"
                      >
                        {VAT_RATES.map((rate) => (
                          <option key={rate} value={rate}>{rate}%</option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-sm font-medium text-[#111111]">
                      Montant TVA
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        value={selectedDocument.fields.amountVat}
                        onChange={(event) => updateFields('amountVat', Number(event.target.value))}
                        className="mt-1.5 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 text-right tabular-nums outline-none focus:border-[#111111]"
                      />
                    </label>
                    <label className="block text-sm font-medium text-[#111111]">
                      Montant TTC
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={selectedDocument.fields.amountTtc}
                        onChange={(event) => updateFields('amountTtc', Number(event.target.value))}
                        className="mt-1.5 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 text-right tabular-nums outline-none focus:border-[#111111]"
                      />
                    </label>
                  </div>
                </div>

                <button
                  type="button"
                  className="btn-primary mt-5 w-full"
                  onClick={() => void validateAndSave()}
                  disabled={isSaving}
                >
                  {isSaving ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                  {isSaving ? 'Enregistrement...' : 'Valider et comptabiliser'}
                </button>
              </>
            )}
            {selectedDocument.status === 'validated' && (
              <div role="status" className="flex items-center gap-2 rounded-xl border border-[#15803D]/20 bg-white p-4 text-sm text-[#15803D]">
                <Check className="h-4 w-4" />
                Facture validée et comptabilisée.
              </div>
            )}
          </div>
        </section>
      )}

      {(error || notice) && (
        <div
          role={error ? 'alert' : 'status'}
          className={`flex items-start gap-2 rounded-xl border p-3 text-sm ${error ? 'border-[#B45309]/30 bg-[#B45309]/5 text-[#B45309]' : 'border-[#15803D]/20 bg-[#15803D]/5 text-[#15803D]'}`}
        >
          {error ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> : <Check className="mt-0.5 h-4 w-4 shrink-0" />}
          {error || notice}
        </div>
      )}

      {selectedDocument?.status === 'validated' && (
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            setSelectedId(null)
            setNotice('')
          }}
        >
          <X className="h-4 w-4" />
          Terminer
        </button>
      )}
    </div>
  )
}
