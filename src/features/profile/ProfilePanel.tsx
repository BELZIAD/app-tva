import { Building2, Info } from 'lucide-react'
import type { CompanyProfile } from '../../lib/api'
import { isDemoMode } from '../../lib/config'
import { ROLE_LABELS } from '../../lib/ledger'
import type { VatRegime } from '../../lib/transactionPeriod'
import type { Session } from '../ledger/useLedger'

interface ProfilePanelProps {
  session: Session
  company: CompanyProfile | null
  vatRegime: VatRegime
  onDemoVatRegimeChange: (regime: VatRegime) => void
}

const REGIME_LABELS: Record<string, string> = { debit: 'Débit', cash_basis: 'Encaissement' }
const FILING_LABELS: Record<string, string> = { monthly: 'Mensuelle', quarterly: 'Trimestrielle' }

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-[#E5E0D8] bg-white p-3">
      <p className="text-xs text-[#5C5852]">{label}</p>
      <p className="mt-1 font-medium text-[#111111]">{value}</p>
    </div>
  )
}

export function ProfilePanel({ session, company, vatRegime, onDemoVatRegimeChange }: ProfilePanelProps) {
  const profile = company?.fiscal_profile ?? null

  return (
    <section className="panel p-5 md:p-6">
      <div className="mb-5 flex items-center justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#5C5852]">Profil fiscal</p>
          <h2 className="mt-1 text-2xl font-semibold">Paramètres entreprise</h2>
        </div>
        <div className="rounded-full bg-[#111111] p-2 text-white">
          <Building2 className="h-4 w-4" />
        </div>
      </div>

      {isDemoMode ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Entreprise" value={session.companyName} />
          <Field label="Devise" value="Dirham marocain (MAD)" />
          <label className="block text-sm font-medium text-[#111111] md:col-span-2">
            Régime TVA (démo)
            <select
              value={vatRegime}
              onChange={(event) => onDemoVatRegimeChange(event.target.value === 'debit' ? 'debit' : 'encaissement')}
              className="mt-2 w-full rounded-xl border border-[#E5E0D8] bg-white px-3 py-2.5 outline-none transition focus:border-[#111111]"
            >
              <option value="encaissement">Encaissement</option>
              <option value="debit">Débit</option>
            </select>
          </label>
        </div>
      ) : !company ? (
        <p className="text-sm text-[#5C5852]">Chargement du profil…</p>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Raison sociale" value={company.legal_name} />
            <Field label="Identifiant fiscal (IF / ICE)" value={company.tax_identifier ?? 'Non renseigné'} />
            <Field label="Pays · devise fonctionnelle" value={`${company.country_code} · ${company.functional_currency}`} />
            <Field label="Votre rôle" value={`${ROLE_LABELS[company.role] ?? company.role} (${session.email})`} />
            <Field label="Régime de TVA" value={profile?.vat_regime ? REGIME_LABELS[profile.vat_regime] : 'Aucun profil actif'} />
            <Field label="Périodicité de déclaration" value={profile?.filing_period ? FILING_LABELS[profile.filing_period] : 'Non définie'} />
            {profile && (
              <Field
                label="Validité du profil"
                value={`Depuis le ${profile.valid_from}${profile.valid_until ? ` jusqu’au ${profile.valid_until}` : ''}`}
              />
            )}
            {profile?.source_reference && <Field label="Référence de validation" value={profile.source_reference} />}
          </div>
          <p className="mt-5 flex items-start gap-2 rounded-xl border border-[#E5E0D8] bg-[#FAF8F5] p-3 text-xs text-[#5C5852]">
            <Info className="mt-0.5 h-4 w-4 shrink-0" />
            Le profil fiscal est versionné côté serveur : une nouvelle version doit être créée puis publiée par un DAF autre
            que son auteur, avec une référence de validation. Il n’est pas modifiable depuis cet écran.
          </p>
        </>
      )}
    </section>
  )
}
