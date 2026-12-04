// Створює рахунок Monobank на оплату тарифного плану або пакета кредитів.
// Суму визначає база (prepare_billing_payment) за каталогом, клієнт передає лише код плану чи пакета.
import { z } from 'npm:zod@4.3.6'
import { createMonobankInvoiceRequest, requestMonobankInvoice } from '../_shared/monobank.ts'
import { createLogger } from '../_shared/logger.ts'
import { jsonResponse, handleOptionsRequest } from '../_shared/responses.ts'
import { createAdminClient, getAuthenticatedUser } from '../_shared/supabase.ts'

const logger = createLogger('create-billing-session')

const requestSchema = z.object({
  workspaceId: z.string().uuid(),
  purpose: z.enum(['subscription', 'credit_topup']),
  code: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/)
})

/** Помилки бази, які можна показати користувачу як є. */
const KNOWN_ERRORS = new Set([
  'workspace_not_found',
  'only_owner_can_pay',
  'plan_not_found',
  'plan_does_not_match_workspace_type',
  'credit_pack_not_found'
])

const trimTrailingSlash = (value: string) => value.replace(/\/+$/, '')

const getRequiredEnv = (name: string) => {
  const value = Deno.env.get(name)
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}.`)
  }
  return value
}

const resolveAppBaseUrl = (request: Request) => {
  const configuredBaseUrl = Deno.env.get('APP_BASE_URL')
  if (configuredBaseUrl) {
    return trimTrailingSlash(configuredBaseUrl)
  }
  const requestOrigin = request.headers.get('origin') || request.headers.get('referer')
  if (!requestOrigin) {
    throw new Error('Missing required environment variable: APP_BASE_URL.')
  }
  return trimTrailingSlash(new URL(requestOrigin).origin)
}

Deno.serve(async (request) => {
  const optionsResponse = handleOptionsRequest(request)
  if (optionsResponse) {
    return optionsResponse
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'invalid_request' }, 405)
  }

  let user
  try {
    user = await getAuthenticatedUser(request)
  } catch {
    return jsonResponse({ error: 'unauthenticated' }, 401)
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonResponse({ error: 'invalid_request' }, 400)
  }

  const adminClient = createAdminClient()
  let paymentId: string | null = null

  try {
    const reference = `billing-${parsed.data.purpose}-${Date.now()}-${crypto.randomUUID()}`
    const { data: payment, error: prepareError } = await adminClient
      .rpc('prepare_billing_payment', {
        p_user_id: user.id,
        p_workspace_id: parsed.data.workspaceId,
        p_purpose: parsed.data.purpose,
        p_code: parsed.data.code,
        p_provider_order_id: reference
      })
      .single()

    if (prepareError) {
      const code = KNOWN_ERRORS.has(prepareError.message) ? prepareError.message : 'payment_not_prepared'
      logger.warn('Billing payment was not prepared.', { code, detail: prepareError.message })
      return jsonResponse({ error: code }, code === 'only_owner_can_pay' ? 403 : 400)
    }

    const preparedPayment = payment as { id: string; amount_minor: number; currency: string; workspace_name: string | null }
    paymentId = preparedPayment.id

    const destination = parsed.data.purpose === 'subscription' ? 'Workspace plan' : 'AI credits'
    const monobankRequest = createMonobankInvoiceRequest({
      amountMinor: preparedPayment.amount_minor,
      currency: preparedPayment.currency,
      redirectUrl: `${resolveAppBaseUrl(request)}?billingCheckout=return`,
      webhookUrl: `${trimTrailingSlash(getRequiredEnv('SUPABASE_URL'))}/functions/v1/billing-callback`,
      reference,
      destination,
      comment: `${destination}: ${parsed.data.code}`,
      customerEmail: user.email ?? null
    })

    const { invoiceId, checkoutUrl, rawResponse } = await requestMonobankInvoice({
      token: getRequiredEnv('MONOBANK_TOKEN'),
      payload: monobankRequest,
      baseUrl: Deno.env.get('MONOBANK_API_BASE_URL') || undefined
    })

    const { error: updateError } = await adminClient
      .from('workspace_payments')
      .update({
        provider_order_id: invoiceId,
        status: 'processing',
        checkout_url: checkoutUrl,
        raw_request: monobankRequest,
        raw_response: rawResponse
      })
      .eq('id', paymentId)

    if (updateError) {
      throw updateError
    }

    return jsonResponse({ checkoutUrl, paymentId })
  } catch (error) {
    if (paymentId) {
      const { error: rollbackError } = await adminClient
        .from('workspace_payments')
        .update({
          status: 'failed',
          raw_response: { error: error instanceof Error ? error.message : 'Unknown error', failedAt: new Date().toISOString() }
        })
        .eq('id', paymentId)
        .neq('status', 'paid')

      if (rollbackError) {
        logger.warn('Failed to mark the billing payment as failed.', { paymentId, rollbackError })
      }
    }

    logger.error('Failed to create a billing payment session.', { error, paymentId })
    return jsonResponse({ error: 'payment_session_failed' }, 502)
  }
})
