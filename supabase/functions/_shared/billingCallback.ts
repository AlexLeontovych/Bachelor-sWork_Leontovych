export type BillingCallbackDecision =
  | { action: 'ignore'; reason: string }
  | { action: 'reject'; reason: string }
  | { action: 'update_status'; status: 'pending' | 'processing' | 'failed' | 'cancelled' }
  | { action: 'apply' }

export interface BillingPaymentRecord {
  status: string
  purpose: string
  amountMinor: number
}

/**
 * Що робити з платежем за план чи кредити після того, як банк повідомив про зміну рахунку.
 * Статус і сума беруться з відповіді банку на запит статусу, а не з тіла вебхука.
 */
export const decideBillingCallback = (
  payment: BillingPaymentRecord | null,
  invoice: { mappedStatus: 'pending' | 'processing' | 'paid' | 'failed' | 'cancelled'; amountMinor: number | null }
): BillingCallbackDecision => {
  if (!payment) {
    return { action: 'ignore', reason: 'unknown_payment' }
  }

  if (payment.purpose !== 'subscription' && payment.purpose !== 'credit_topup') {
    return { action: 'ignore', reason: 'not_a_billing_payment' }
  }

  if (invoice.mappedStatus === 'paid') {
    // Банк має підтвердити саме ту суму, яку ми виставили.
    if (invoice.amountMinor !== payment.amountMinor) {
      return { action: 'reject', reason: 'amount_mismatch' }
    }
    // Повторне підтвердження безпечне: база зараховує платіж лише один раз.
    return { action: 'apply' }
  }

  // Оплачений платіж назад не відкочуємо: повернення коштів обробляється окремо.
  if (payment.status === 'paid') {
    return { action: 'ignore', reason: 'already_paid' }
  }

  if (payment.status === invoice.mappedStatus) {
    return { action: 'ignore', reason: 'status_unchanged' }
  }

  return { action: 'update_status', status: invoice.mappedStatus }
}
