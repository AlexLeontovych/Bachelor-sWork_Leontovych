import { useState } from 'react'
import { ArrowRight, Eye, EyeOff, Lock, Mail, User } from 'lucide-react'
import { signIn, signUp } from '../../../services/authService'
import Logo from '../../shared/ui/Logo'
import ThemeToggle from '../../shared/ui/ThemeToggle'
import './AuthForm.css'

const AuthForm = ({ onAuthSuccess, onGuestLogin }) => {
  const [isLogin, setIsLogin] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const handleModeChange = (nextIsLogin) => {
    setIsLogin(nextIsLogin)
    setError('')
    setMessage('')
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    const startTime = performance.now()
    const time = new Date().toLocaleTimeString('uk-UA', { hour12: false, fractionalSecondDigits: 3 })

    console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Початок`, {
      isLogin,
      email,
      hasPassword: !!password,
      hasFullName: !!fullName
    })

    setError('')
    setMessage('')
    setLoading(true)
    console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Стан оновлено`, { loading: true })

    try {
      if (isLogin) {
        console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Крок 1 - Виклик signIn`)
        const signInStartTime = performance.now()
        await signIn(email, password)
        const signInDuration = (performance.now() - signInStartTime).toFixed(2)
        console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Крок 1 успішний (${signInDuration}ms)`)

        console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Крок 2 - Виклик onAuthSuccess`)
        const onAuthSuccessStartTime = performance.now()
        await onAuthSuccess()
        const onAuthSuccessDuration = (performance.now() - onAuthSuccessStartTime).toFixed(2)
        console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Крок 2 завершено (${onAuthSuccessDuration}ms)`)

        setLoading(false)
        const totalDuration = (performance.now() - startTime).toFixed(2)
        console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Вхід завершено успішно (загалом ${totalDuration}ms)`, {
          signInDuration,
          onAuthSuccessDuration,
          totalDuration
        })
      } else {
        console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Крок 1 - Виклик signUp`)
        const signUpStartTime = performance.now()
        const registration = await signUp(email, password, fullName.trim() || null)
        const signUpDuration = (performance.now() - signUpStartTime).toFixed(2)
        console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Крок 1 успішний (${signUpDuration}ms)`)

        setPassword('')
        setMessage(
          registration?.requiresEmailConfirmation === false
            ? 'Account created. You can now sign in and activate a workspace.'
            : 'Confirmation email sent. Open the link from your inbox, then sign in to continue.'
        )
        setLoading(false)
        console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Стан оновлено`, { loading: false })

        setTimeout(() => {
          setIsLogin(true)
          setMessage(
            registration?.requiresEmailConfirmation === false
              ? 'You can now sign in with your new account.'
              : 'After confirming your email, sign in with your new account.'
          )
          console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Переключено на режим входу`)
        }, 1600)
      }
    } catch (err) {
      const totalDuration = (performance.now() - startTime).toFixed(2)
      console.error(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Помилка при вході/реєстрації (${totalDuration}ms)`, {
        message: err?.message,
        code: err?.code,
        stack: err?.stack
      })
      setError(err?.message || 'An error occurred')
      setLoading(false)
      console.log(`[${time}] [БД ДЕБАГ] AuthForm.handleSubmit: Помилка оброблена, стан оновлено`, {
        error: err?.message,
        loading: false
      })
    }
  }

  return (
    <div className="auth-container">
      <section className="auth-brand-panel">
        <Logo size="md" inverted />

        <svg
          className="auth-illustration"
          viewBox="0 0 440 300"
          role="img"
          aria-label="A banner being animated on a timeline"
        >
          <rect className="auth-il-frame" x="40" y="20" width="360" height="200" rx="10" />
          <rect className="auth-il-photo" x="232" y="48" width="140" height="144" rx="8" />
          <rect className="auth-il-head" x="68" y="72" width="132" height="18" rx="4" />
          <rect className="auth-il-sub" x="68" y="102" width="96" height="10" rx="4" />
          <rect className="auth-il-cta" x="68" y="140" width="88" height="32" rx="6" />
          <rect className="auth-il-track" x="40" y="244" width="360" height="6" rx="3" />
          <rect className="auth-il-track" x="40" y="260" width="360" height="6" rx="3" />
          <rect className="auth-il-track" x="40" y="276" width="360" height="6" rx="3" />
          <rect className="auth-il-bar" x="40" y="244" width="90" height="6" rx="3" />
          <rect className="auth-il-bar" x="108" y="260" width="122" height="6" rx="3" />
          <rect className="auth-il-bar" x="238" y="276" width="90" height="6" rx="3" />
          <g className="auth-il-playhead">
            <line x1="40" y1="236" x2="40" y2="290" />
            <circle cx="40" cy="236" r="4" />
          </g>
        </svg>

        <div className="auth-brand-content">
          <h2 className="auth-brand-title">Animated ad creatives, from first draft to production.</h2>
          <p className="auth-brand-copy">Layers, a visual timeline and a review workflow in one editor.</p>
        </div>
      </section>

      <section className="auth-stage-panel">
        <ThemeToggle className="auth-theme-toggle" />

        <main className="auth-panel-card">
          <div className="auth-panel-top">
            <h1 className="auth-title">{isLogin ? 'Sign in' : 'Create account'}</h1>
            <p className="auth-subtitle">
              {isLogin
                ? 'Use the account your team lead invited.'
                : 'One account works for a solo or a team workspace.'}
            </p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            {!isLogin && (
              <div className="auth-form-group">
                <label htmlFor="fullName" className="auth-label">
                  Full name
                </label>
                <div className="auth-input-shell">
                  <User className="auth-input-icon" size={16} />
                  <input
                    id="fullName"
                    type="text"
                    className="auth-input"
                    value={fullName}
                    onChange={(event) => setFullName(event.target.value)}
                    autoComplete="name"
                    disabled={loading}
                    required={!isLogin}
                  />
                </div>
              </div>
            )}

            <div className="auth-form-group">
              <label htmlFor="email" className="auth-label">
                Email
              </label>
              <div className="auth-input-shell">
                <Mail className="auth-input-icon" size={16} />
                <input
                  id="email"
                  type="email"
                  className="auth-input"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="name@company.com"
                  autoComplete="email"
                  required
                  disabled={loading}
                />
              </div>
            </div>

            <div className="auth-form-group">
              <label htmlFor="password" className="auth-label">
                Password
              </label>
              <div className="auth-input-shell auth-input-shell-password">
                <Lock className="auth-input-icon" size={16} />
                <input
                  id="password"
                  type={showPassword ? 'text' : 'password'}
                  className="auth-input"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete={isLogin ? 'current-password' : 'new-password'}
                  required
                  minLength={6}
                  disabled={loading}
                />
                <button
                  type="button"
                  className="auth-password-toggle"
                  onClick={() => setShowPassword((currentValue) => !currentValue)}
                  disabled={loading}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              {!isLogin && <span className="auth-hint">At least 6 characters.</span>}
            </div>

            {error && (
              <div className="auth-error" role="alert">
                {error}
              </div>
            )}
            {message && (
              <div className="auth-message" role="status">
                {message}
              </div>
            )}

            <button type="submit" className="auth-button" disabled={loading}>
              <span>{loading ? 'Please wait...' : isLogin ? 'Sign in' : 'Create account'}</span>
              {!loading && <ArrowRight size={16} />}
            </button>
          </form>

          <div className="auth-guest-divider">
            <span>or</span>
          </div>

          <div className="auth-guest-block">
            <button
              type="button"
              className="auth-guest-button"
              onClick={() => {
                if (onGuestLogin) {
                  onGuestLogin()
                }
              }}
              disabled={loading}
            >
              Continue as guest
            </button>
            <p className="auth-guest-note">Read-only access to published creatives.</p>
          </div>

          <p className="auth-switch">
            {isLogin ? 'No account yet?' : 'Already have an account?'}{' '}
            <button
              type="button"
              className="auth-switch-button"
              onClick={() => handleModeChange(!isLogin)}
              disabled={loading}
            >
              {isLogin ? 'Create one' : 'Sign in'}
            </button>
          </p>
        </main>

        <p className="auth-version">Version 0.3 beta</p>
      </section>
    </div>
  )
}

export default AuthForm
