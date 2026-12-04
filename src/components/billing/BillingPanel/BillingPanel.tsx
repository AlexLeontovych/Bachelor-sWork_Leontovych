import { useCallback, useEffect, useState } from 'react'
import { Check, Coins, CreditCard, RefreshCw } from 'lucide-react'
import {
  createTestBillingPayment,
  getBillingOverview,
  startBillingCheckout,
  type BillingOverview,
  type BillingPurpose
} from '../../../services/billingService'
import {
  describeLedgerReason,
  describePlanAction,
  formatCreditDelta,
  formatPrice,
  summarizeSubscription
} from '../../../features/billing/billingFormat'
import './BillingPanel.css'

interface BillingPanelProps {
  workspaceId: string
  workspaceType: string
  isOwner: boolean
}

const formatDate = (value: string) =>
  new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })

const describeModelAccess = (model: BillingOverview['planModels'][number]) => {
  if (model.tier === 'paid') {
    return `${model.creditsPerRequest} credits per request`
  }
  return model.dailyRequestLimit === null ? 'free' : `free, ${model.dailyRequestLimit} requests a day`
}

const BillingPanel = ({ workspaceId, workspaceType, isOwner }: BillingPanelProps) => {
  const [overview, setOverview] = useState<BillingOverview | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [pendingAction, setPendingAction] = useState<string | null>(null)

  const load = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      setOverview(await getBillingOverview(workspaceId, workspaceType))
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load the plan and credits.')
    } finally {
      setIsLoading(false)
    }
  }, [workspaceId, workspaceType])

  useEffect(() => {
    void load()
  }, [load])

  // Після повернення зі сторінки банку оновлюємо дані, щойно вкладка знову активна.
  useEffect(() => {
    const handleFocus = () => {
      if (document.visibilityState === 'visible') void load()
    }
    document.addEventListener('visibilitychange', handleFocus)
    return () => document.removeEventListener('visibilitychange', handleFocus)
  }, [load])

  const pay = async (purpose: BillingPurpose, code: string, isTest = false) => {
    const actionKey = `${isTest ? 'test:' : ''}${purpose}:${code}`
    setPendingAction(actionKey)
    setActionError('')
    try {
      if (isTest) {
        await createTestBillingPayment({ workspaceId, purpose, code })
        await load()
      } else {
        window.location.assign(await startBillingCheckout({ workspaceId, purpose, code }))
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'The payment was not started.')
    } finally {
      setPendingAction(null)
    }
  }

  if (isLoading && !overview) {
    return (
      <section className="glass-panel billing-panel" aria-busy="true">
        <div className="billing-skeleton" />
      </section>
    )
  }

  if (!overview) {
    return (
      <section className="glass-panel billing-panel">
        <p className="billing-error" role="alert">{loadError}</p>
        <button type="button" className="billing-secondary" onClick={() => void load()}>Try again</button>
      </section>
    )
  }

  const currentPlan = overview.plans.find((plan) => plan.code === overview.subscription?.planCode) ?? null
  const summary = summarizeSubscription(overview.subscription)
  const hasPaidModels = overview.planModels.some((model) => model.tier === 'paid')

  return (
    <section className="glass-panel billing-panel">
      <header className="billing-header">
        <div>
          <h2 className="billing-title">Plan and credits</h2>
          <p className="billing-subtitle">Each paid period lasts 30 days and does not renew automatically.</p>
        </div>
        <button type="button" className="billing-icon-button" onClick={() => void load()} aria-label="Refresh plan and credits" disabled={isLoading}>
          <RefreshCw size={16} className={isLoading ? 'is-spinning' : undefined} />
        </button>
      </header>

      <div className="billing-summary">
        <div className="billing-card">
          <span className="billing-card-label"><CreditCard size={14} /> Current plan</span>
          <strong className="billing-card-value">{currentPlan?.name ?? 'No plan'}</strong>
          {overview.subscription && summary.state !== 'ended' && (
            <span className={`billing-period billing-period--${summary.state}`}>
              Active until {formatDate(overview.subscription.periodEnd)} · {summary.daysLeft} {summary.daysLeft === 1 ? 'day' : 'days'} left
            </span>
          )}
          {overview.subscription && summary.state === 'ended' && (
            <span className="billing-period billing-period--ended">
              Ended on {formatDate(overview.subscription.periodEnd)}. AI generation is paused until the plan is renewed.
            </span>
          )}
          {overview.planModels.length > 0 && (
            <ul className="billing-models">
              {overview.planModels.map((model) => (
                <li key={model.id}>
                  <span>{model.name}</span>
                  <span className={`billing-model-access billing-model-access--${model.tier}`}>{describeModelAccess(model)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="billing-card">
          <span className="billing-card-label"><Coins size={14} /> Credits</span>
          <strong className="billing-card-value billing-card-value--number">{overview.creditBalance}</strong>
          <span className="billing-period">
            {hasPaidModels ? 'Spent on paid AI models. Unused credits stay on the balance.' : 'Credits pay for paid AI models, which are part of Pro plans.'}
          </span>
          {overview.ledger.length > 0 ? (
            <ul className="billing-ledger">
              {overview.ledger.map((entry) => (
                <li key={entry.id}>
                  <span className="billing-ledger-reason">{describeLedgerReason(entry.reason)}</span>
                  <span className="billing-ledger-date">{formatDate(entry.createdAt)}</span>
                  <span className={`billing-ledger-delta ${entry.delta > 0 ? 'is-positive' : 'is-negative'}`}>{formatCreditDelta(entry.delta)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <span className="billing-empty">No credit movements yet.</span>
          )}
        </div>
      </div>

      {actionError && <p className="billing-error" role="alert">{actionError}</p>}

      <h3 className="billing-section-title">Plans</h3>
      <div className="billing-plans">
        {overview.plans.map((plan) => {
          const isCurrent = plan.code === currentPlan?.code
          const actionKey = `subscription:${plan.code}`
          return (
            <article key={plan.code} className={`billing-plan${isCurrent ? ' is-current' : ''}`}>
              <div className="billing-plan-head">
                <strong>{plan.name}</strong>
                {isCurrent && <span className="billing-current-badge"><Check size={12} /> Current</span>}
              </div>
              <span className="billing-plan-price">{formatPrice(plan.priceMinor, plan.currency)} <small>/ {plan.periodDays} days</small></span>
              <ul className="billing-plan-features">
                <li>{plan.includedCredits > 0 ? `${plan.includedCredits} credits every period` : 'Free AI models only'}</li>
                <li>{plan.seatLimit === 1 ? '1 member' : `Up to ${plan.seatLimit ?? 'unlimited'} members`}</li>
                <li>{plan.brandLimit === null ? 'Unlimited brands' : plan.brandLimit === 1 ? '1 brand' : `Up to ${plan.brandLimit} brands`}</li>
              </ul>
              {isOwner && (
                <div className="billing-plan-actions">
                  <button type="button" className={isCurrent ? 'billing-secondary' : 'billing-primary'} disabled={pendingAction !== null} onClick={() => void pay('subscription', plan.code)}>
                    {pendingAction === actionKey ? 'Opening the bank page…' : describePlanAction(plan, currentPlan?.code ?? null, summary.state)}
                  </button>
                  {import.meta.env.DEV && (
                    <button type="button" className="billing-test" disabled={pendingAction !== null} onClick={() => void pay('subscription', plan.code, true)}>
                      Test payment
                    </button>
                  )}
                </div>
              )}
            </article>
          )
        })}
      </div>
      <p className="billing-note">
        Extending the current plan adds 30 days to the end of the paid period. Switching to another plan starts a new period right away, and the unused days of the current plan are not carried over.
      </p>

      <h3 className="billing-section-title">Credit packs</h3>
      <div className="billing-packs">
        {overview.creditPacks.map((pack) => (
          <article key={pack.code} className="billing-pack">
            <strong>{pack.credits} credits</strong>
            <span>{formatPrice(pack.priceMinor, pack.currency)}</span>
            {isOwner && (
              <div className="billing-plan-actions">
                <button type="button" className="billing-secondary" disabled={pendingAction !== null} onClick={() => void pay('credit_topup', pack.code)}>
                  {pendingAction === `credit_topup:${pack.code}` ? 'Opening the bank page…' : 'Buy'}
                </button>
                {import.meta.env.DEV && (
                  <button type="button" className="billing-test" disabled={pendingAction !== null} onClick={() => void pay('credit_topup', pack.code, true)}>
                    Test payment
                  </button>
                )}
              </div>
            )}
          </article>
        ))}
      </div>

      {!isOwner && <p className="billing-note">Only the workspace owner can pay for the plan and credits.</p>}
    </section>
  )
}

export default BillingPanel
