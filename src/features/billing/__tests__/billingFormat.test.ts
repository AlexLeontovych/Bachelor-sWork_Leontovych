import { describe, expect, it } from 'vitest'
import {
  describeLedgerReason,
  describePlanAction,
  formatCreditDelta,
  formatPrice,
  summarizeSubscription
} from '../billingFormat'

const now = new Date('2026-12-01T12:00:00Z')

describe('summarizeSubscription', () => {
  it('reports no subscription', () => {
    expect(summarizeSubscription(null, now)).toEqual({ state: 'none', daysLeft: 0 })
  })

  it('counts started days until the end of the period', () => {
    expect(summarizeSubscription({ status: 'active', periodEnd: '2026-12-29T12:00:00Z' }, now)).toEqual({ state: 'active', daysLeft: 28 })
    expect(summarizeSubscription({ status: 'active', periodEnd: '2026-12-02T11:00:00Z' }, now)).toEqual({ state: 'ending', daysLeft: 1 })
  })

  it('warns when five days or fewer are left', () => {
    expect(summarizeSubscription({ status: 'active', periodEnd: '2026-12-06T12:00:00Z' }, now).state).toBe('ending')
    expect(summarizeSubscription({ status: 'active', periodEnd: '2026-12-07T12:00:00Z' }, now).state).toBe('active')
  })

  it('treats a passed period or a closed status as ended', () => {
    expect(summarizeSubscription({ status: 'active', periodEnd: '2026-12-01T11:59:59Z' }, now)).toEqual({ state: 'ended', daysLeft: 0 })
    expect(summarizeSubscription({ status: 'expired', periodEnd: '2027-01-01T00:00:00Z' }, now).state).toBe('ended')
    expect(summarizeSubscription({ status: 'active', periodEnd: 'not a date' }, now).state).toBe('ended')
  })
})

describe('formatPrice', () => {
  it('formats whole amounts and groups thousands', () => {
    expect(formatPrice(14900)).toBe('149 UAH')
    expect(formatPrice(149900)).toBe('1 499 UAH')
    expect(formatPrice(0)).toBe('0 UAH')
  })

  it('keeps the fractional part when there is one', () => {
    expect(formatPrice(14950)).toBe('149.50 UAH')
    expect(formatPrice(105, 'USD')).toBe('1.05 USD')
  })
})

describe('ledger labels', () => {
  it('names known reasons and falls back for unknown ones', () => {
    expect(describeLedgerReason('topup')).toBe('Top-up')
    expect(describeLedgerReason('generation_charge')).toBe('AI generation')
    expect(describeLedgerReason('something_new')).toBe('Other')
  })

  it('shows the sign of a credit movement', () => {
    expect(formatCreditDelta(200)).toBe('+200')
    expect(formatCreditDelta(-10)).toBe('-10')
  })
})

describe('describePlanAction', () => {
  const pro = { code: 'team_pro', name: 'Team Pro', priceMinor: 149900, currency: 'UAH' }

  it('offers to extend the current plan while it is active', () => {
    expect(describePlanAction(pro, 'team_pro', 'active')).toBe('Extend 30 days — 1 499 UAH')
    expect(describePlanAction(pro, 'team_pro', 'ending')).toBe('Extend 30 days — 1 499 UAH')
  })

  it('offers to renew the current plan after it ended', () => {
    expect(describePlanAction(pro, 'team_pro', 'ended')).toBe('Renew — 1 499 UAH')
  })

  it('offers to switch to another plan', () => {
    expect(describePlanAction(pro, 'team_basic', 'active')).toBe('Switch to Team Pro — 1 499 UAH')
    expect(describePlanAction(pro, null, 'none')).toBe('Switch to Team Pro — 1 499 UAH')
  })
})
