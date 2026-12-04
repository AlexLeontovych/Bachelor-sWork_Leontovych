// Вебхук Monobank для оплати тарифного плану та кредитів.
//
// Тілу запиту функція не довіряє: з нього береться лише номер рахунку, а статус і сума
// запитуються в банку напряму. Тому підроблений запит нічого не зарахує.
import { z } from 'npm:zod@4.3.6'
import { decideBillingCallback } from '../_shared/billingCallback.ts'
import { mapMonobankInvoiceStatus, requestMonobankInvoiceStatus } from '../_shared/monobank.ts'
import { createLogger } from '../_shared/logger.ts'
import { jsonResponse, handleOptionsRequest } from '../_shared/responses.ts'
import { createAdminClient } from '../_shared/supabase.ts'

const logger = createLogger('billing-callback')

const callbackSchema = z.object({ invoiceId: z.string().min(1).max(200) }).passthrough()

Deno.serve(async (request) => {
  const optionsResponse = handleOptionsRequest(request)
  if (optionsResponse) {
    return optionsResponse
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405)
  }

  const parsed = callbackSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonResponse({ error: 'Invalid callback body.' }, 400)
  }
  const invoiceId = parsed.data.invoiceId

  try {
    const adminClient = createAdminClient()
    const { data: payment, error: lookupError } = await adminClient
      .from('workspace_payments')
      .select('id, status, purpose, amount_minor')
      .eq('provider_order_id', invoiceId)
      .maybeSingle()

    if (lookupError) {
      throw lookupError
    }

    if (!payment) {
      // Невідомий рахунок: банк не питаємо, щоб сторонні запити не витрачали ліміт API.
      logger.warn('Callback for an unknown invoice.', { invoiceId })
      return jsonResponse({ response: 'accept' })
    }

    const monobankToken = Deno.env.get('MONOBANK_TOKEN')
    if (!monobankToken) {
      throw new Error('Missing required environment variable: MONOBANK_TOKEN.')
    }

    const invoice = await requestMonobankInvoiceStatus({
      token: monobankToken,
      invoiceId,
      baseUrl: Deno.env.get('MONOBANK_API_BASE_URL') || undefined
    })

    const decision = decideBillingCallback(
      { status: payment.status, purpose: payment.purpose, amountMinor: payment.amount_minor },
      { mappedStatus: mapMonobankInvoiceStatus(invoice.status), amountMinor: invoice.amountMinor }
    )

    if (decision.action === 'apply') {
      const { error: applyError } = await adminClient.rpc('apply_billing_payment', {
        p_payment_id: payment.id,
        p_provider_payment_id: invoice.transactionId,
        p_raw_response: invoice.rawResponse
      })
      if (applyError) {
        throw applyError
      }
    } else if (decision.action === 'update_status') {
      const { error: updateError } = await adminClient
        .from('workspace_payments')
        .update({ status: decision.status, raw_response: invoice.rawResponse })
        .eq('id', payment.id)
        .neq('status', 'paid')
      if (updateError) {
        throw updateError
      }
    } else if (decision.action === 'reject') {
      logger.error('Billing callback rejected.', { invoiceId, reason: decision.reason, bankAmount: invoice.amountMinor })
    }

    return jsonResponse({ response: 'accept' })
  } catch (error) {
    // Відповідь з помилкою змушує банк повторити вебхук пізніше.
    logger.error('Failed to handle the billing callback.', { invoiceId, error })
    return jsonResponse({ error: 'Unable to process the billing callback.' }, 500)
  }
})
