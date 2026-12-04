export type SubscriptionState = 'none' | 'active' | 'ending' | 'ended'

export interface SubscriptionSummary {
  state: SubscriptionState
  /** Повних і неповних діб до кінця періоду; 0, якщо період завершився. */
  daysLeft: number
}

const DAY_MS = 24 * 60 * 60 * 1000
/** За скільки днів до кінця періоду показуємо нагадування про продовження. */
export const ENDING_SOON_DAYS = 5

/** Стан підписки для інтерфейсу: чинна, скоро завершиться чи вже завершилась. */
export const summarizeSubscription = (
  subscription: { status: string; periodEnd: string } | null | undefined,
  now: Date = new Date()
): SubscriptionSummary => {
  if (!subscription) {
    return { state: 'none', daysLeft: 0 }
  }

  const msLeft = new Date(subscription.periodEnd).getTime() - now.getTime()
  if (subscription.status !== 'active' || Number.isNaN(msLeft) || msLeft <= 0) {
    return { state: 'ended', daysLeft: 0 }
  }

  const daysLeft = Math.ceil(msLeft / DAY_MS)
  return { state: daysLeft <= ENDING_SOON_DAYS ? 'ending' : 'active', daysLeft }
}

/** Ціна з мінімальних одиниць валюти: 14900 → "149 UAH", 14950 → "149.50 UAH". */
export const formatPrice = (amountMinor: number, currency = 'UAH'): string => {
  const whole = Math.trunc(amountMinor / 100)
  const cents = Math.abs(amountMinor % 100)
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  return `${grouped}${cents ? `.${String(cents).padStart(2, '0')}` : ''} ${currency}`
}

const REASON_LABELS: Record<string, string> = {
  subscription_grant: 'Plan credits',
  topup: 'Top-up',
  generation_charge: 'AI generation',
  refund: 'Refund',
  expiry: 'Expired credits',
  adjustment: 'Adjustment'
}

export const describeLedgerReason = (reason: string): string => REASON_LABELS[reason] ?? 'Other'

export const formatCreditDelta = (delta: number): string => (delta > 0 ? `+${delta}` : String(delta))

/** Текст кнопки оплати плану: продовження чинного або перехід на інший. */
export const describePlanAction = (
  plan: { code: string; name: string; priceMinor: number; currency: string },
  currentPlanCode: string | null,
  subscriptionState: SubscriptionState
): string => {
  const price = formatPrice(plan.priceMinor, plan.currency)
  if (plan.code === currentPlanCode) {
    return subscriptionState === 'ended' ? `Renew — ${price}` : `Extend 30 days — ${price}`
  }
  return `Switch to ${plan.name} — ${price}`
}
