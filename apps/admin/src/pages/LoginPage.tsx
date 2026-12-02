import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import { AlertCircle, Eye, EyeOff, Lock, LogIn, Mail, ShieldCheck, UserRound } from 'lucide-react'
import { needsAccountChoice, useLoginMutation } from '@/features/auth/authApi'
import { homeFor, tokens } from '@/app/tokens'
import type { ApiError } from '@/app/api'
import { Spinner } from '@/components/ui'
import { BrandLogo } from '@/components/BrandLogo'

export const LoginPage = () => {
  const navigate = useNavigate()
  const [login, { isLoading }] = useLoginMutation()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [showPassword, setShowPassword] = useState(false)
  const [capsLock, setCapsLock] = useState(false)
  /**
   * Set when the email and password open both an admin and an employee
   * account. The form gives way to two buttons; the credentials stay in state
   * so the choice can be sent with them, and are never written anywhere.
   */
  const [choosing, setChoosing] = useState(false)
  const errorRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (error) errorRef.current?.focus()
  }, [error])

  if (tokens.access) return <Navigate to={homeFor(tokens.subject)} replace />

  const trackCapsLock = (event: KeyboardEvent<HTMLInputElement>) => {
    setCapsLock(event.getModifierState?.('CapsLock') ?? false)
  }

  const signIn = async (as?: 'ADMIN' | 'EMPLOYEE') => {
    setError(null)
    try {
      const result = await login({ email, password, ...(as ? { as } : {}) }).unwrap()
      if (needsAccountChoice(result)) {
        setChoosing(true)
        return
      }
      // The server says which account opened; the page never decides it.
      navigate(homeFor(result.subjectType), { replace: true })
    } catch (caught) {
      const apiError = (caught as { data?: ApiError }).data
      // Back to the form: a refusal here (a lock, say) is about the
      // credentials, and the chooser has nothing to say about it.
      setChoosing(false)
      setError(apiError?.message ?? 'Could not sign in. Please check your credentials.')
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void signIn()
  }

  return (
    <div className="flex h-screen w-full overflow-hidden bg-white font-sans">

      {/* ── Left Column ─────────────────────────────────────────── */}
      <div className="flex h-screen w-full flex-col overflow-y-auto lg:w-1/2 bg-white">
        {/*
          Single inner wrapper — max-w-md centred with consistent
          horizontal padding. Logo, heading, form and footer all share
          the same left edge so nothing looks mis-aligned.
        */}
        <div className="flex min-h-full flex-col w-full max-w-md mx-auto px-8 py-10 sm:px-10 sm:py-12">

          {/* Branding */}
          <div className="flex items-center gap-3">
            <BrandLogo className="h-10 w-10 shrink-0" alt="Dendo People" />
            <div className="flex flex-col leading-none">
              <span className="text-lg font-bold tracking-tight text-slate-900">
                DENDO HRMS
              </span>
              <span className="mt-0.5 text-xs font-medium text-slate-500">
                Human Resource Management System
              </span>
            </div>
          </div>

          {/* Form area — grows to fill remaining height and centres itself */}
          <div className="flex flex-1 flex-col justify-center">
            <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
              Welcome Back!
            </h1>
            <p className="mt-2 text-sm text-slate-500">
              Sign in to continue to your HRMS Portal
            </p>

            {choosing ? (
              <div className="mt-8 space-y-3" role="group" aria-labelledby="choose-account">
                <p id="choose-account" className="text-sm font-semibold text-slate-700">
                  You have two accounts. Which do you want to open?
                </p>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => void signIn('EMPLOYEE')}
                  className="flex h-14 w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 text-left text-sm font-semibold text-slate-900 transition-all hover:border-blue-600 hover:bg-blue-50/40 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  <UserRound className="h-5 w-5 shrink-0 text-blue-600" />
                  <span>
                    My employee account
                    <span className="block text-xs font-medium text-slate-500">
                      Attendance, leave, tasks and my profile
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => void signIn('ADMIN')}
                  className="flex h-14 w-full items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 text-left text-sm font-semibold text-slate-900 transition-all hover:border-blue-600 hover:bg-blue-50/40 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  <ShieldCheck className="h-5 w-5 shrink-0 text-blue-600" />
                  <span>
                    Admin panel
                    <span className="block text-xs font-medium text-slate-500">
                      Manage employees and HR operations
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => { setChoosing(false); setPassword('') }}
                  className="pt-1 text-xs font-semibold text-slate-500 hover:text-slate-700 hover:underline cursor-pointer"
                >
                  Sign in as someone else
                </button>
              </div>
            ) : (
            <form onSubmit={onSubmit} className="mt-8 space-y-5" noValidate>
              {/* Email */}
              <div>
                <label htmlFor="email" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Email Address
                </label>
                <div
                  className={`flex h-12 items-center gap-3 rounded-xl border bg-white px-4 transition-all focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-100 ${
                    error ? 'border-red-400 ring-2 ring-red-50' : 'border-slate-200'
                  }`}
                >
                  <Mail className="h-5 w-5 shrink-0 text-slate-400" />
                  <input
                    id="email"
                    type="email"
                    placeholder="Enter your email"
                    spellCheck={false}
                    autoComplete="username"
                    autoFocus
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="h-full w-full border-none bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0"
                  />
                </div>
              </div>

              {/* Password */}
              <div>
                <label htmlFor="password" className="mb-1.5 block text-sm font-semibold text-slate-700">
                  Password
                </label>
                <div
                  className={`flex h-12 items-center gap-3 rounded-xl border bg-white px-4 transition-all focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-100 ${
                    error ? 'border-red-400 ring-2 ring-red-50' : 'border-slate-200'
                  }`}
                >
                  <Lock className="h-5 w-5 shrink-0 text-slate-400" />
                  <input
                    id="password"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Enter your password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyUp={trackCapsLock}
                    onBlur={() => setCapsLock(false)}
                    className="h-full w-full border-none bg-transparent text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:outline-none focus:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0"
                  />
                  <button
                    type="button"
                    tabIndex={-1}
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="shrink-0 p-1 text-slate-400 hover:text-slate-600 transition-colors focus:outline-none"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>

                <div className="mt-2 flex items-center justify-between">
                  {capsLock ? (
                    <p className="flex items-center gap-1.5 text-xs text-amber-600 font-medium">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      Caps Lock is on
                    </p>
                  ) : <span />}
                  <a
                    href="#forgot-password"
                    onClick={(e) => {
                      e.preventDefault()
                      alert('Please contact your HR administrator to reset your password.')
                    }}
                    className="ml-auto text-xs font-semibold text-blue-600 hover:text-blue-700 hover:underline transition-colors"
                  >
                    Forgot Password?
                  </a>
                </div>
              </div>

              {/* Error */}
              {error && (
                <div
                  ref={errorRef}
                  tabIndex={-1}
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50/80 p-3 text-xs text-red-700 outline-none font-medium"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              {/* Login Button */}
              <button
                type="submit"
                disabled={isLoading}
                className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-600 text-sm font-semibold text-white shadow-md shadow-blue-600/25 transition-all hover:bg-blue-700 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
              >
                {isLoading ? (
                  <Spinner />
                ) : (
                  <>
                    <LogIn className="h-4 w-4 stroke-[2.2]" />
                    <span>Login</span>
                  </>
                )}
              </button>
            </form>
            )}

            {/* HR Contact */}
            <p className="mt-8 text-center text-sm text-slate-500">
              New here?{' '}
              <a
                href="mailto:hr@dendohrms.com"
                className="font-semibold text-blue-600 hover:text-blue-700 hover:underline"
              >
                Contact your HR Administrator
              </a>
            </p>
          </div>

          {/* Footer */}
          <footer className="pt-6 text-center text-xs text-slate-400">
            © 2025 DENDO HRMS. All rights reserved.
          </footer>

        </div>
      </div>

      {/* ── Right Column — full-height hero image ───────────────── */}
      <div className="relative hidden lg:flex lg:w-1/2 h-screen shrink-0 bg-slate-900 overflow-hidden">
        <img
          src="/login-hero.jpg"
          alt="DENDO HRMS - Empowering People, Building the Future"
          className="h-full w-full object-cover object-top select-none"
        />
        {/* dark-to-transparent gradient so top text stays readable */}
        <div className="absolute inset-0 bg-gradient-to-b from-slate-900/80 via-slate-900/30 to-transparent" />
        {/* Text overlay */}
        <div className="absolute top-0 left-0 right-0 px-10 pt-10 pb-8">
          <div className="flex items-start gap-3">
            <div className="mt-1 w-1 shrink-0 self-stretch rounded-full bg-blue-500" />
            <div>
              <h2 className="text-2xl font-bold leading-snug text-white drop-shadow-sm">
                Empowering People,<br />Building the Future
              </h2>
              <p className="mt-2 text-sm font-medium text-slate-300 drop-shadow-sm">
                Manage. Track. Grow. Together.
              </p>
            </div>
          </div>
        </div>
      </div>

    </div>
  )
}
