import { useCallback, useEffect, useMemo, useState } from 'react'
import { BrowserRouter, Navigate, NavLink, Outlet, Route, Routes } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AlertTriangle, Building2, Calculator as CalcIcon, ChevronLeft, ChevronRight, LayoutGrid, LoaderCircle, LogOut, ReceiptText, TrendingUp, Upload } from 'lucide-react'
import { AuthForm } from './features/auth/AuthForm'
import { AuthGuard } from './features/auth/AuthGuard'
import { VatCalculator } from './features/calculator/VatCalculator'
import { ExportPanel } from './features/exports/ExportPanel'
import { Overview } from './features/dashboard/Overview'
import { AccountingQualityPanel } from './features/dashboard/AccountingQualityPanel'
import { ProfilePanel } from './features/profile/ProfilePanel'
import { TransactionJournal } from './features/transactions/TransactionJournal'
import { useLedger, type Session } from './features/ledger/useLedger'
import { api, ApiError, errorMessage, setActiveCompany, setUnauthorizedHandler, type MeResponse, type Role } from './lib/api'
import { isDemoMode } from './lib/config'
import { ROLE_LABELS } from './lib/ledger'
import { formatCurrency } from './lib/vatCalculator'
import { calculateVatPeriod, centsToNumber, type VatAuditEntry } from './lib/vatAudit'
import { currentMonthValue, formatMonthLabel, shiftMonth } from './lib/transactionPeriod'

const queryClient = new QueryClient()

interface DashboardLayoutProps {
  session: Session
  companies: MeResponse['companies']
  onCompanyChange: (companyId: string) => void
  selectedMonth: string
  onSelectedMonthChange: (month: string) => void
  vatNet: number
  currency: string
  isLoading: boolean
  dataError: string
  onLogout: () => void
}

function DashboardLayout({
  session,
  companies,
  onCompanyChange,
  selectedMonth,
  onSelectedMonthChange,
  vatNet,
  currency,
  isLoading,
  dataError,
  onLogout,
}: DashboardLayoutProps) {
  const navItems = [
    { to: '/', label: 'Dashboard', icon: LayoutGrid },
    { to: '/calculator', label: 'Calculateur', icon: CalcIcon },
    { to: '/transactions', label: 'Transactions', icon: ReceiptText },
    { to: '/exports', label: 'Exports', icon: Upload },
    { to: '/profile', label: 'Profil', icon: Building2 },
  ]

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#111111]">
      <div className="mx-auto flex max-w-7xl flex-col gap-6 p-4 pb-24 md:p-6 lg:flex-row lg:pb-6">
        <aside className="panel hidden h-fit shrink-0 p-4 lg:sticky lg:top-6 lg:block lg:w-72">
          <div className="mb-6 flex items-center gap-3">
            <div className="rounded-xl bg-[#111111] p-2 text-sm font-semibold text-white">TVA</div>
            <div>
              <p className="text-[10px] uppercase tracking-[0.22em] text-[#5C5852]">Comptabilité</p>
              <h2 className="text-lg font-semibold">{session.companyName}</h2>
            </div>
          </div>

          {companies.length > 1 && (
            <label className="mb-4 block text-xs font-medium text-[#5C5852]">
              Société
              <select
                value={session.companyId}
                onChange={(event) => onCompanyChange(event.target.value)}
                className="mt-1 w-full rounded-lg border border-[#E5E0D8] bg-white px-2 py-2 text-sm text-[#111111]"
              >
                {companies.map((company) => (
                  <option key={company.id} value={company.id}>{company.legal_name}</option>
                ))}
              </select>
            </label>
          )}

          <nav className="space-y-2">
            {navItems.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                    isActive ? 'bg-[#111111] text-white' : 'text-[#5C5852] hover:bg-[#F3EFEA] hover:text-[#111111]'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                {label}
              </NavLink>
            ))}
          </nav>

          <div className="mt-8 rounded-xl border border-[#E5E0D8] bg-white p-3 text-xs text-[#5C5852]">
            <p className="truncate font-medium text-[#111111]" title={session.email}>{session.email}</p>
            <p className="mt-0.5">Rôle : {ROLE_LABELS[session.role] ?? session.role}</p>
          </div>

          <button type="button" className="btn-secondary mt-3 w-full" onClick={onLogout}>
            <LogOut className="h-4 w-4" />
            Déconnexion
          </button>
        </aside>

        <nav className="panel fixed inset-x-4 bottom-4 z-20 flex items-center justify-between gap-2 p-2 lg:hidden">
          {navItems.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                `flex flex-1 flex-col items-center gap-1 rounded-xl px-2 py-2 text-[10px] font-medium transition ${
                  isActive ? 'bg-[#111111] text-white' : 'text-[#5C5852]'
                }`
              }
            >
              <Icon className="h-4 w-4" />
              {label}
            </NavLink>
          ))}
        </nav>

        <main className="min-w-0 flex-1 space-y-6 pb-24 lg:pb-0">
          <header className="panel flex flex-col gap-4 p-4 md:flex-row md:items-center md:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Période de facturation</p>
              <div className="mt-1 flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Mois précédent"
                  onClick={() => onSelectedMonthChange(shiftMonth(selectedMonth, -1))}
                  className="rounded-lg border border-[#E5E0D8] bg-white p-2 text-[#111111] transition hover:border-[#111111]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <label className="relative">
                  <span className="sr-only">Choisir le mois</span>
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(event) => {
                      if (event.target.value) {
                        onSelectedMonthChange(event.target.value)
                      }
                    }}
                    className="rounded-lg border border-[#E5E0D8] bg-white px-3 py-2 text-sm font-semibold text-[#111111] outline-none focus:border-[#111111]"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Mois suivant"
                  onClick={() => onSelectedMonthChange(shiftMonth(selectedMonth, 1))}
                  className="rounded-lg border border-[#E5E0D8] bg-white p-2 text-[#111111] transition hover:border-[#111111]"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
                <h1 className="ml-1 hidden text-lg font-semibold tracking-tight sm:block">{formatMonthLabel(selectedMonth)}</h1>
              </div>
            </div>
            <div className="flex flex-col items-start gap-2 sm:items-end">
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={onLogout} className="btn-secondary py-2 text-xs lg:hidden" aria-label="Déconnexion">
                  <LogOut className="h-4 w-4" />
                </button>
                <NavLink to="/transactions" className="btn-secondary py-2 text-xs">
                  <ReceiptText className="h-4 w-4" />
                  Saisir
                </NavLink>
                <NavLink to="/quality" className="btn-secondary py-2 text-xs">
                  <AlertTriangle className="h-4 w-4" />
                  Contrôle qualité
                </NavLink>
              </div>
              <div className="flex items-center gap-2 rounded-full border border-[#E5E0D8] bg-white px-3 py-2 text-sm text-[#5C5852]">
                {isLoading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <TrendingUp className={`h-4 w-4 ${vatNet >= 0 ? 'text-[#B45309]' : 'text-[#15803D]'}`} />}
                <span>{vatNet >= 0 ? 'TVA à payer' : 'Crédit de TVA'} : <strong className="tabular-nums text-[#111111]">{formatCurrency(Math.abs(vatNet), currency)}</strong></span>
              </div>
              {dataError && <p role="alert" className="max-w-md text-xs text-[#B45309]">{dataError}</p>}
            </div>
          </header>

          {isDemoMode && (
            <aside role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
              Mode démo local — données fictives, changements en mémoire uniquement, aucun enregistrement comptable.
            </aside>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  )
}

const ACCOUNTING_ROLES: Role[] = ['preparer', 'validator', 'daf', 'auditor']

const DEMO_SESSION: Session = {
  userId: 'demo',
  email: 'demo@entreprise.local',
  companyId: 'demo',
  companyName: 'Société Demo',
  role: 'preparer',
  currency: 'MAD',
}

function sessionFromMe(me: MeResponse, preferredCompanyId?: string | null): { session: Session | null; problem: string | null } {
  const usable = me.companies.filter((company) => ACCOUNTING_ROLES.includes(company.role))
  const company = usable.find((candidate) => candidate.id === preferredCompanyId) ?? usable[0]
  if (!company) {
    return {
      session: null,
      problem: me.companies.length > 0
        ? 'Ce compte administrateur n’a pas d’accès comptable. Connectez-vous avec un compte de saisie, de validation, DAF ou d’audit.'
        : 'Ce compte n’est rattaché à aucune société active.',
    }
  }
  return {
    session: {
      userId: me.id,
      email: me.email,
      companyId: company.id,
      companyName: company.legal_name,
      role: company.role,
      currency: company.functional_currency,
    },
    problem: null,
  }
}

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [companies, setCompanies] = useState<MeResponse['companies']>([])
  const [authChecked, setAuthChecked] = useState(isDemoMode)
  const [selectedMonth, setSelectedMonth] = useState(currentMonthValue)
  const ledger = useLedger(session, selectedMonth)

  const clearSession = useCallback(() => {
    setActiveCompany(null)
    setSession(null)
    setCompanies([])
  }, [])

  const loadSession = useCallback(async (preferredCompanyId?: string | null): Promise<string | null> => {
    if (isDemoMode) {
      setSession(DEMO_SESSION)
      return null
    }
    try {
      const me = await api.me()
      const { session: next, problem } = sessionFromMe(me, preferredCompanyId)
      setActiveCompany(next?.companyId ?? null)
      setCompanies(me.companies.filter((company) => ACCOUNTING_ROLES.includes(company.role)))
      setSession(next)
      return problem
    } catch (caught) {
      clearSession()
      return caught instanceof ApiError && caught.status === 401 ? null : errorMessage(caught, 'Session indisponible.')
    }
  }, [clearSession])

  // Restaure une session existante (cookie httpOnly) au chargement de la page.
  useEffect(() => {
    if (isDemoMode) return
    setUnauthorizedHandler(clearSession)
    void loadSession().finally(() => setAuthChecked(true))
    return () => setUnauthorizedHandler(null)
  }, [clearSession, loadSession])

  const handleLogout = async () => {
    if (!isDemoMode) {
      try {
        await api.logout()
      } catch {
        // la session est de toute façon abandonnée côté navigateur
      }
    }
    clearSession()
  }

  const demoSummary = useMemo(() => {
    if (!isDemoMode) return null
    const entries: VatAuditEntry[] = ledger.transactions.map((transaction) => ({ ...transaction }))
    return calculateVatPeriod(entries, selectedMonth, ledger.vatRegime, 0)
  }, [ledger.transactions, ledger.vatRegime, selectedMonth])

  const vatNet = ledger.totals
    ? ledger.totals.payable - ledger.totals.closingCredit
    : demoSummary
      ? centsToNumber(demoSummary.payableCents - demoSummary.creditCarriedForwardCents)
      : 0

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] text-[#5C5852]">
        <LoaderCircle className="mr-2 h-5 w-5 animate-spin" /> Vérification de la session…
      </div>
    )
  }

  const isAuthenticated = session !== null
  const currency = session?.currency ?? 'MAD'

  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={isAuthenticated ? <Navigate to="/" replace /> : <AuthForm onLogin={() => loadSession()} />} />
          <Route
            element={
              <AuthGuard isAuthenticated={isAuthenticated}>
                {session && (
                  <DashboardLayout
                    session={session}
                    companies={companies}
                    onCompanyChange={(id) => void loadSession(id)}
                    selectedMonth={selectedMonth}
                    onSelectedMonthChange={setSelectedMonth}
                    vatNet={vatNet}
                    currency={currency}
                    isLoading={ledger.isLoading}
                    dataError={ledger.error}
                    onLogout={() => void handleLogout()}
                  />
                )}
              </AuthGuard>
            }
          >
            <Route
              index
              element={
                <Overview
                  transactions={ledger.transactions}
                  selectedMonth={selectedMonth}
                  vatRegime={ledger.vatRegime}
                  totals={ledger.totals}
                  totalsError={ledger.totalsError}
                  periodMissing={ledger.periodMissing}
                  currency={currency}
                  isLoading={ledger.isLoading}
                />
              }
            />
            <Route path="/quality" element={<AccountingQualityPanel transactions={ledger.transactions} selectedMonth={selectedMonth} isLoading={ledger.isLoading} />} />
            <Route path="/calculator" element={<VatCalculator currency={currency} />} />
            <Route
              path="/transactions"
              element={session && <TransactionJournal ledger={ledger} session={session} selectedMonth={selectedMonth} />}
            />
            <Route path="/exports" element={<ExportPanel transactions={ledger.transactions} selectedMonth={selectedMonth} currency={currency} />} />
            <Route
              path="/profile"
              element={
                session && (
                  <ProfilePanel
                    session={session}
                    company={ledger.company}
                    vatRegime={ledger.vatRegime}
                    onDemoVatRegimeChange={ledger.setDemoVatRegime}
                  />
                )
              }
            />
          </Route>
          <Route path="*" element={<Navigate to={isAuthenticated ? '/' : '/login'} replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  )
}

export default App
