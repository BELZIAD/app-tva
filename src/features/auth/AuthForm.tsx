import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { KeyRound, LockKeyhole, Mail, ShieldCheck } from 'lucide-react'
import { api, ApiError, errorMessage } from '../../lib/api'
import { isDemoMode } from '../../lib/config'

interface AuthFormProps {
  /** Appelé après une connexion réussie ; renvoie une erreur lisible si la session est inutilisable. */
  onLogin: () => Promise<string | null>
}

const DEMO_EMAIL = 'demo@entreprise.local'
const DEMO_PASSWORD = 'demo-only'

export function AuthForm({ onLogin }: AuthFormProps) {
  const navigate = useNavigate()
  const [email, setEmail] = useState(isDemoMode ? DEMO_EMAIL : '')
  const [password, setPassword] = useState(isDemoMode ? DEMO_PASSWORD : '')
  const [totpCode, setTotpCode] = useState('')
  const [needsTotp, setNeedsTotp] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')

    if (isDemoMode) {
      if (email !== DEMO_EMAIL || password !== DEMO_PASSWORD) {
        setError('Utilisez les identifiants de démonstration indiqués dans le README.')
        return
      }
      await onLogin()
      navigate('/')
      return
    }

    setLoading(true)
    try {
      await api.login(email.trim(), password, needsTotp ? totpCode.trim() : undefined)
      const problem = await onLogin()
      if (problem) {
        setError(problem)
        return
      }
      navigate('/')
    } catch (caught) {
      if (caught instanceof ApiError && caught.status === 401 && caught.message === 'mfa_required') {
        setNeedsTotp(true)
        setError('')
      } else {
        setError(errorMessage(caught, 'Connexion impossible.'))
      }
    } finally {
      setLoading(false)
    }
  }

  const inputClass =
    'w-full rounded-xl border border-[#E5E0D8] bg-white py-2.5 pl-9 pr-3 text-sm outline-none transition focus:border-[#111111]'

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] px-4 py-10 text-[#111111]">
      <div className="panel w-full max-w-md p-8">
        <div className="mb-6 flex items-center gap-3">
          <div className="rounded-xl bg-[#111111] p-2 text-white">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#5C5852]">TVA</p>
            <h1 className="text-2xl font-bold">Connexion</h1>
          </div>
        </div>

        <form className="space-y-4" onSubmit={handleSubmit}>
          <label className="block text-sm font-medium text-[#111111]">
            Email pro
            <div className="relative mt-2">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C5852]" />
              <input
                type="email"
                autoComplete="username"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value)
                  setNeedsTotp(false)
                }}
                className={inputClass}
              />
            </div>
          </label>

          <label className="block text-sm font-medium text-[#111111]">
            Mot de passe
            <div className="relative mt-2">
              <LockKeyhole className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C5852]" />
              <input
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                className={inputClass}
              />
            </div>
          </label>

          {needsTotp && (
            <label className="block text-sm font-medium text-[#111111]">
              Code de l’application d’authentification
              <div className="relative mt-2">
                <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C5852]" />
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                  autoFocus
                  value={totpCode}
                  onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, ''))}
                  className={`${inputClass} tracking-[0.3em]`}
                />
              </div>
              <span className="mt-1 block text-xs font-normal text-[#5C5852]">Ce compte exige un code à 6 chiffres (TOTP).</span>
            </label>
          )}

          {isDemoMode ? (
            <div className="rounded-xl border border-[#E5E0D8] bg-[#FAF8F5] p-3 text-xs text-[#5C5852]">
              Démonstration locale uniquement : données fictives, sans serveur ni persistance.
            </div>
          ) : (
            <p className="text-xs text-[#5C5852]">Les comptes sont créés par l’administrateur de la société.</p>
          )}

          {error && <p role="alert" className="text-sm text-[#B45309]">{error}</p>}

          <button type="submit" className="btn-primary w-full" disabled={loading}>
            {loading ? 'Connexion…' : needsTotp ? 'Valider le code' : 'Se connecter'}
          </button>
        </form>
      </div>
    </div>
  )
}
