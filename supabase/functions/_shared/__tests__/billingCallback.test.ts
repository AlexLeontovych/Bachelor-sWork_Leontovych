import { describe, expect, it } from 'vitest'
import { decideBillingCallback } from '../billingCallback'

const payment = { status: 'processing', purpose: 'subscription', amountMinor: 59900 }

describe('decideBillingCallback', () => {
  it('ignores an invoice that has no payment record', () => {
    expect(decideBillingCallback(null, { mappedStatus: 'paid', amountMinor: 59900 })).toEqual({ action: 'ignore', reason: 'unknown_payment' })
  })

  it('leaves workspace activation payments to their own callback', () => {
    expect(decideBillingCallback({ ...payment, purpose: 'workspace_activation' }, { mappedStatus: 'paid', amountMinor: 59900 })).toEqual({
      action: 'ignore',
      reason: 'not_a_billing_payment'
    })
  })

  it('applies a payment the bank confirmed for the invoiced amount', () => {
    expect(decideBillingCallback(payment, { mappedStatus: 'paid', amountMinor: 59900 })).toEqual({ action: 'apply' })
    expect(decideBillingCallback({ ...payment, purpose: 'credit_topup', amountMinor: 9900 }, { mappedStatus: 'paid', amountMinor: 9900 })).toEqual({ action: 'apply' })
  })

  it('applies again when the bank repeats the confirmation', () => {
    expect(decideBillingCallback({ ...payment, status: 'paid' }, { mappedStatus: 'paid', amountMinor: 59900 })).toEqual({ action: 'apply' })
  })

  it('rejects a confirmation for another amount', () => {
    expect(decideBillingCallback(payment, { mappedStatus: 'paid', amountMinor: 100 })).toEqual({ action: 'reject', reason: 'amount_mismatch' })
    expect(decideBillingCallback(payment, { mappedStatus: 'paid', amountMinor: null })).toEqual({ action: 'reject', reason: 'amount_mismatch' })
  })

  it('records a failed or cancelled invoice', () => {
    expect(decideBillingCallback(payment, { mappedStatus: 'failed', amountMinor: 59900 })).toEqual({ action: 'update_status', status: 'failed' })
    expect(decideBillingCallback(payment, { mappedStatus: 'cancelled', amountMinor: 59900 })).toEqual({ action: 'update_status', status: 'cancelled' })
  })

  it('does nothing when the status did not change', () => {
    expect(decideBillingCallback(payment, { mappedStatus: 'processing', amountMinor: 59900 })).toEqual({ action: 'ignore', reason: 'status_unchanged' })
  })

  it('never downgrades a paid payment', () => {
    expect(decideBillingCallback({ ...payment, status: 'paid' }, { mappedStatus: 'cancelled', amountMinor: 59900 })).toEqual({
      action: 'ignore',
      reason: 'already_paid'
    })
  })
})
