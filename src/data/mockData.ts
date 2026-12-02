export type TransactionType = 'collected' | 'deductible'

export interface TransactionItem {
  id: string
  type: TransactionType
  category: 'goods_services' | 'fixed_assets'
  transactionDate: string
  paymentDate?: string
  thirdPartyName: string
  invoiceNumber: string
  amountHt: number
  vatRate: number
  amountVat: number
  amountTtc: number
  status: 'paid' | 'pending' | 'draft' | 'validated'
  receiptUrl?: string
  /** Champs présents uniquement pour les écritures venant de l'API. */
  workflowStatus?: 'draft' | 'submitted' | 'approved' | 'rejected'
  createdBy?: string
  submittedBy?: string | null
  decisionReason?: string | null
  paidTtc?: number
}

export interface BankStatementLine {
  id: string
  transactionDate: string
  description: string
  thirdPartyName: string
  amountTtc: number
  status: 'pending' | 'reconciled'
  reference?: string
  amountDebit?: number
  amountCredit?: number
}

export const monthlyTrend = [32, 45, 58, 49, 67, 72]

export const mockBankLines: BankStatementLine[] = [
  {
    id: 'bank-2026-001',
    transactionDate: '2026-03-16',
    description: 'Virement client facture FAC-2026-109',
    thirdPartyName: 'Mélodie Atelier',
    amountTtc: 4080,
    status: 'pending',
  },
  {
    id: 'bank-2026-002',
    transactionDate: '2026-03-14',
    description: 'Règlement facture FAC-2026-114',
    thirdPartyName: 'Atelier Nord',
    amountTtc: 1740,
    status: 'pending',
  },
  {
    id: 'bank-2026-003',
    transactionDate: '2026-03-12',
    description: 'Virement reçu - facture FAC-2026-118',
    thirdPartyName: 'Studio Rivage',
    amountTtc: 1100,
    status: 'pending',
  },
  {
    id: 'bank-2026-004',
    transactionDate: '2026-03-10',
    description: 'Encaissement facture FAC-2026-121',
    thirdPartyName: 'Maison Céleste',
    amountTtc: 960,
    status: 'pending',
  },
]

export const mockTransactions: TransactionItem[] = [
  {
    id: 'txn-001',
    type: 'collected',
    category: 'goods_services',
    transactionDate: '2026-01-12',
    thirdPartyName: 'Apex Studio',
    invoiceNumber: 'FAC-2026-001',
    amountHt: 2400,
    vatRate: 20,
    amountVat: 480,
    amountTtc: 2880,
    status: 'paid',
  },
  {
    id: 'txn-002',
    type: 'deductible',
    category: 'fixed_assets',
    transactionDate: '2026-01-18',
    thirdPartyName: 'Office Pro',
    invoiceNumber: 'BL-2026-084',
    amountHt: 1800,
    vatRate: 20,
    amountVat: 360,
    amountTtc: 2160,
    status: 'paid',
  },
  {
    id: 'txn-003',
    type: 'collected',
    category: 'goods_services',
    transactionDate: '2026-02-02',
    thirdPartyName: 'Lumière & Co',
    invoiceNumber: 'FAC-2026-013',
    amountHt: 1250,
    vatRate: 10,
    amountVat: 125,
    amountTtc: 1375,
    status: 'pending',
  },
  {
    id: 'txn-004',
    type: 'deductible',
    category: 'goods_services',
    transactionDate: '2026-02-11',
    thirdPartyName: 'Net Hosting',
    invoiceNumber: 'FAC-2026-045',
    amountHt: 900,
    vatRate: 20,
    amountVat: 180,
    amountTtc: 1080,
    status: 'paid',
  },
  {
    id: 'txn-005',
    type: 'collected',
    category: 'goods_services',
    transactionDate: '2026-03-04',
    thirdPartyName: 'Mélodie Atelier',
    invoiceNumber: 'FAC-2026-109',
    amountHt: 3400,
    vatRate: 20,
    amountVat: 680,
    amountTtc: 4080,
    status: 'draft',
  },
]
