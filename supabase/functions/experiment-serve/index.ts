// Показ варіантів креативу в експерименті.
//
// Дві дії:
//   serve — вибирає варіант для відвідувача алгоритмом експерименту і записує показ;
//   event — записує клік або конверсію відвідувача, якому цей варіант уже показали.
//
// Функція відкрита (її викликає сторінка з банером, а не користувач застосунку), тому:
// експеримент має бути запущений, відвідувач завжди отримує той самий варіант,
// а кожна подія приймається один раз на відвідувача й руку.
import { z } from 'npm:zod@4.3.6'
import { selectArm, type ArmStats, type BanditAlgorithm } from '../_shared/bandit.ts'
import { createLogger } from '../_shared/logger.ts'
import { handleOptionsRequest, jsonResponse } from '../_shared/responses.ts'
import { createAdminClient } from '../_shared/supabase.ts'

const logger = createLogger('experiment-serve')

const sessionId = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/)

const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('serve'), experimentId: z.string().uuid(), sessionId }),
  z.object({ action: z.literal('event'), armId: z.string().uuid(), eventType: z.enum(['click', 'conversion']), sessionId })
])

type AdminClient = ReturnType<typeof createAdminClient>

type ArmRow = {
  id: string
  impressions: number
  clicks: number
  conversions: number
  variant: { id: string; label: string; headline: string | null; body_text: string | null; call_to_action: string | null; project_id: string | null }
}

const toResponseArm = (arm: ArmRow, isNew: boolean) => ({
  armId: arm.id,
  isNewImpression: isNew,
  variant: {
    id: arm.variant.id,
    label: arm.variant.label,
    headline: arm.variant.headline,
    body: arm.variant.body_text,
    cta: arm.variant.call_to_action,
    projectId: arm.variant.project_id
  }
})

/** Записує подію. Повертає false, якщо така подія цього відвідувача вже є. */
const recordEvent = async (adminClient: AdminClient, armId: string, eventType: string, session: string): Promise<boolean> => {
  const { error } = await adminClient.rpc('record_creative_event', {
    p_arm_id: armId,
    p_event_type: eventType,
    p_session_id: session,
    p_metadata: { source: 'experiment-serve' }
  })
  if (!error) return true
  // унікальний індекс (arm_id, session_id, event_type): подію вже записано раніше
  if (error.code === '23505') return false
  throw error
}

const serve = async (adminClient: AdminClient, experimentId: string, session: string) => {
  const { data: experiment, error: experimentError } = await adminClient
    .from('experiments')
    .select('id, status, algorithm, goal_metric, epsilon')
    .eq('id', experimentId)
    .maybeSingle()
  if (experimentError) throw experimentError
  if (!experiment) return jsonResponse({ error: 'experiment_not_found' }, 404)
  if (experiment.status !== 'running') return jsonResponse({ error: 'experiment_not_running' }, 409)

  const { data: armRows, error: armsError } = await adminClient
    .from('experiment_arms')
    .select('id, impressions, clicks, conversions, variant:creative_variants!inner(id, label, headline, body_text, call_to_action, project_id)')
    .eq('experiment_id', experimentId)
    .eq('is_active', true)
  if (armsError) throw armsError

  const arms = (armRows ?? []) as unknown as ArmRow[]
  if (arms.length === 0) return jsonResponse({ error: 'experiment_not_running' }, 409)

  // Відвідувач, який уже бачив варіант, отримує його знову: інакше клік не можна було б приписати показу.
  const { data: seen, error: seenError } = await adminClient
    .from('creative_events')
    .select('arm_id')
    .in('arm_id', arms.map((arm) => arm.id))
    .eq('session_id', session)
    .eq('event_type', 'impression')
    .limit(1)
    .maybeSingle()
  if (seenError) throw seenError

  const seenArm = seen ? arms.find((arm) => arm.id === seen.arm_id) : undefined
  if (seenArm) {
    return jsonResponse(toResponseArm(seenArm, false))
  }

  const stats: ArmStats[] = arms.map((arm) => ({
    id: arm.id,
    trials: arm.impressions,
    successes: experiment.goal_metric === 'conversion_rate' ? arm.conversions : arm.clicks
  }))
  const chosenId = selectArm(experiment.algorithm as BanditAlgorithm, stats, {
    epsilon: experiment.epsilon === null ? null : Number(experiment.epsilon)
  })
  const chosen = arms.find((arm) => arm.id === chosenId)!

  const isNew = await recordEvent(adminClient, chosen.id, 'impression', session)
  return jsonResponse(toResponseArm(chosen, isNew))
}

const trackEvent = async (adminClient: AdminClient, armId: string, eventType: 'click' | 'conversion', session: string) => {
  // клік без показу цьому відвідувачу не приймаємо
  const { data: impression, error: impressionError } = await adminClient
    .from('creative_events')
    .select('id')
    .eq('arm_id', armId)
    .eq('session_id', session)
    .eq('event_type', 'impression')
    .limit(1)
    .maybeSingle()
  if (impressionError) throw impressionError
  if (!impression) return jsonResponse({ error: 'impression_not_found' }, 404)

  // повтор перевіряємо до запису: інакше лічильник кліків міг би тимчасово перевищити покази
  const { data: existing, error: existingError } = await adminClient
    .from('creative_events')
    .select('id')
    .eq('arm_id', armId)
    .eq('session_id', session)
    .eq('event_type', eventType)
    .limit(1)
    .maybeSingle()
  if (existingError) throw existingError
  if (existing) return jsonResponse({ recorded: false })

  try {
    return jsonResponse({ recorded: await recordEvent(adminClient, armId, eventType, session) })
  } catch (error) {
    // тригер подій відхиляє запис, коли експеримент зупинено або руку вимкнено
    if ((error as { code?: string }).code === 'P0001') {
      return jsonResponse({ error: 'experiment_not_running' }, 409)
    }
    throw error
  }
}

Deno.serve(async (request) => {
  const optionsResponse = handleOptionsRequest(request)
  if (optionsResponse) {
    return optionsResponse
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'invalid_request' }, 405)
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonResponse({ error: 'invalid_request' }, 400)
  }

  try {
    const adminClient = createAdminClient()
    return parsed.data.action === 'serve'
      ? await serve(adminClient, parsed.data.experimentId, parsed.data.sessionId)
      : await trackEvent(adminClient, parsed.data.armId, parsed.data.eventType, parsed.data.sessionId)
  } catch (error) {
    logger.error('Failed to handle the experiment request.', { action: parsed.data.action, error })
    return jsonResponse({ error: 'internal_error' }, 500)
  }
})
