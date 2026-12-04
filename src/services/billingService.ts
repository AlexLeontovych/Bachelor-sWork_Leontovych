import { supabase } from '../lib/supabase'
import { createLogger } from '../lib/logger'

const logger = createLogger({ scope: 'billingService' })

export interface BillingPlan {
  code: string
  name: string
  workspaceType: string
  priceMinor: number
  currency: string
  periodDays: number
  includedCredits: number
  seatLimit: number | null
  brandLimit: number | null
}

export interface CreditPack {
  code: string
  name: string
  credits: number
  priceMinor: number
  currency: string
}

export interface LedgerEntry {
  id: number
  delta: number
  reason: string
  balanceAfter: number
  note: string | null
  createdAt: string
}

export interface PlanModel {
  id: string
  name: string
  tier: 'free' | 'paid'
  creditsPerRequest: number
  dailyRequestLimit: number | null
}

export interface BillingOverview {
  subscription: { planCode: string; status: string; periodStart: string; periodEnd: string } | null
  plans: BillingPlan[]
  creditPacks: CreditPack[]
  creditBalance: number
  ledger: LedgerEntry[]
  planModels: PlanModel[]
}

export type BillingPurpose = 'subscription' | 'credit_topup'

const BILLING_ERRORS: Record<string, string> = {
  unauthenticated: 'Sign in to pay for the workspace.',
  only_owner_can_pay: 'Only the workspace owner can pay for the plan and credits.',
  plan_not_found: 'This plan is no longer available.',
  credit_pack_not_found: 'This credit pack is no longer available.',
  plan_does_not_match_workspace_type: 'This plan is for another type of workspace.',
  test_payments_disabled: 'Test payments are switched off on the server.',
  payment_session_failed: 'The bank did not create the invoice. Try again in a minute.'
}

const toBillingMessage = (code: string | undefined, fallback: string) =>
  (code && Object.entries(BILLING_ERRORS).find(([key]) => code.includes(key))?.[1]) || fallback

/**
 * Тариф, залишок кредитів, останні операції та каталог планів для простору.
 *
 * @example
 * const overview = await getBillingOverview(workspaceId, 'team')
 */
export const getBillingOverview = async (workspaceId: string, workspaceType: string): Promise<BillingOverview> => {
  const [subscriptionResult, plansResult, packsResult, balanceResult, ledgerResult] = await Promise.all([
    supabase
      .from('subscriptions')
      .select('plan_code, status, period_start, period_end')
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('plans')
      .select('code, name, workspace_type, price_minor, currency, period_days, included_credits, seat_limit, brand_limit, sort_order')
      .eq('workspace_type', workspaceType)
      .order('sort_order'),
    supabase.from('credit_packs').select('code, name, credits, price_minor, currency, sort_order').order('sort_order'),
    supabase.from('credit_balances').select('balance').eq('workspace_id', workspaceId).maybeSingle(),
    supabase
      .from('credit_ledger')
      .select('id, delta, reason, balance_after, note, created_at')
      .eq('workspace_id', workspaceId)
      .order('id', { ascending: false })
      .limit(8)
  ])

  const failed = [subscriptionResult, plansResult, packsResult, balanceResult, ledgerResult].find((result) => result.error)
  if (failed?.error) {
    logger.error('Failed to load the billing overview.', failed.error)
    throw new Error('Unable to load the plan and credits.')
  }

  const subscription = subscriptionResult.data
  let planModels: PlanModel[] = []

  if (subscription) {
    const { data, error } = await supabase
      .from('plan_model_access')
      .select('daily_request_limit, model:ai_models!inner(id, name, modality, tier, credits_per_request, sort_order)')
      .eq('plan_code', subscription.plan_code)

    if (error) {
      logger.warn('Failed to load the plan models.', error)
    } else {
      planModels = (data ?? [])
        .map((row) => {
          const model = row.model as unknown as { id: string; name: string; modality: string; tier: 'free' | 'paid'; credits_per_request: number; sort_order: number }
          return { ...model, dailyRequestLimit: row.daily_request_limit as number | null }
        })
        // модель ембедингів — службова: нею індексуються документи бренду, вибрати її не можна
        .filter((model) => model.modality === 'text')
        .sort((a, b) => (a.tier === b.tier ? a.sort_order - b.sort_order : a.tier === 'free' ? -1 : 1))
        .map((model) => ({
          id: model.id,
          name: model.name,
          tier: model.tier,
          creditsPerRequest: model.credits_per_request,
          dailyRequestLimit: model.dailyRequestLimit
        }))
    }
  }

  return {
    subscription: subscription
      ? {
          planCode: subscription.plan_code,
          status: subscription.status,
          periodStart: subscription.period_start,
          periodEnd: subscription.period_end
        }
      : null,
    plans: (plansResult.data ?? []).map((plan) => ({
      code: plan.code,
      name: plan.name,
      workspaceType: plan.workspace_type,
      priceMinor: plan.price_minor,
      currency: plan.currency,
      periodDays: plan.period_days,
      includedCredits: plan.included_credits,
      seatLimit: plan.seat_limit,
      brandLimit: plan.brand_limit
    })),
    creditPacks: (packsResult.data ?? []).map((pack) => ({
      code: pack.code,
      name: pack.name,
      credits: pack.credits,
      priceMinor: pack.price_minor,
      currency: pack.currency
    })),
    creditBalance: balanceResult.data?.balance ?? 0,
    ledger: (ledgerResult.data ?? []).map((entry) => ({
      id: entry.id,
      delta: entry.delta,
      reason: entry.reason,
      balanceAfter: entry.balance_after,
      note: entry.note,
      createdAt: entry.created_at
    })),
    planModels
  }
}

/** Створює рахунок у банку і повертає адресу сторінки оплати. */
export const startBillingCheckout = async (input: {
  workspaceId: string
  purpose: BillingPurpose
  code: string
}): Promise<string> => {
  const { data, error } = await supabase.functions.invoke('create-billing-session', { body: input })

  if (error) {
    let code: string | undefined
    const context = (error as { context?: unknown }).context
    if (context instanceof Response) {
      code = (await context.clone().json().catch(() => null))?.error
    }
    logger.warn('Billing checkout was not started.', { code })
    throw new Error(toBillingMessage(code, 'Unable to start the payment. Try again.'))
  }

  if (typeof data?.checkoutUrl !== 'string') {
    throw new Error('The bank did not return a payment page.')
  }

  return data.checkoutUrl
}

/** Тестова оплата без грошей. Доступна лише в збірці для розробки і при увімкненому прапорці на сервері. */
export const createTestBillingPayment = async (input: {
  workspaceId: string
  purpose: BillingPurpose
  code: string
}): Promise<void> => {
  if (!import.meta.env.DEV) {
    throw new Error('Test payments are available only in development builds.')
  }

  const { error } = await supabase.rpc('create_test_billing_payment', {
    p_workspace_id: input.workspaceId,
    p_purpose: input.purpose,
    p_code: input.code
  })

  if (error) {
    logger.warn('Test billing payment failed.', error)
    throw new Error(toBillingMessage(error.message, 'The test payment failed.'))
  }
}
