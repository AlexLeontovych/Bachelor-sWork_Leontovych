import { supabase } from '../lib/supabase'
import { createLogger } from '../lib/logger'
import type { BanditAlgorithm, Experiment, ExperimentArm, ExperimentStatus, GoalMetric } from '../features/experiments/experimentModel'

const logger = createLogger({ scope: 'experimentService' })

export interface ExperimentInput {
  campaignId: string
  segmentId: string | null
  name: string
  algorithm: BanditAlgorithm
  goalMetric: GoalMetric
  epsilon: number | null
  variantIds: string[]
}

const EXPERIMENT_ERRORS: Record<string, string> = {
  experiment_needs_two_arms: 'An experiment needs at least two active variants to start.',
  experiments_name_not_blank: 'Give the experiment a name of up to 160 characters.',
  experiments_epsilon_check: 'Epsilon must be between 0 and 1, and is used only by epsilon-greedy.',
  experiment_segment_outside_workspace: 'The segment does not belong to this workspace.',
  experiment_arms_experiment_variant_key: 'This variant is already in the experiment.'
}

const toMessage = (error: { message?: string } | null, fallback: string) => {
  const message = error?.message ?? ''
  return Object.entries(EXPERIMENT_ERRORS).find(([key]) => message.includes(key))?.[1] ?? fallback
}

type ArmRow = {
  id: string
  variant_id: string
  is_active: boolean
  impressions: number
  clicks: number
  conversions: number
  created_at: string
  variant: { label: string; headline: string | null } | null
}

type ExperimentRow = {
  id: string
  name: string
  segment_id: string | null
  algorithm: BanditAlgorithm
  goal_metric: GoalMetric
  epsilon: number | string | null
  status: ExperimentStatus
  started_at: string | null
  ended_at: string | null
  winner_arm_id: string | null
  // рука посилається на експеримент двічі (experiment_id і winner_arm_id), тому зв'язок названо явно
  arms: ArmRow[]
}

const toArm = (row: ArmRow): ExperimentArm => ({
  id: row.id,
  variantId: row.variant_id,
  variantLabel: row.variant?.label ?? 'Deleted variant',
  headline: row.variant?.headline ?? null,
  isActive: row.is_active,
  impressions: row.impressions,
  clicks: row.clicks,
  conversions: row.conversions
})

const toExperiment = (row: ExperimentRow): Experiment => ({
  id: row.id,
  name: row.name,
  segmentId: row.segment_id,
  algorithm: row.algorithm,
  goalMetric: row.goal_metric,
  epsilon: row.epsilon === null ? null : Number(row.epsilon),
  status: row.status,
  startedAt: row.started_at,
  endedAt: row.ended_at,
  winnerArmId: row.winner_arm_id,
  // руки, створені одним запитом, мають однаковий час — тоді порядок задає назва варіанта
  arms: [...(row.arms ?? [])]
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || (a.variant?.label ?? '').localeCompare(b.variant?.label ?? ''))
    .map(toArm)
})

/** Експерименти кампанії разом із руками та їхніми лічильниками. */
export const listExperiments = async (campaignId: string): Promise<Experiment[]> => {
  const { data, error } = await supabase
    .from('experiments')
    .select(
      'id, name, segment_id, algorithm, goal_metric, epsilon, status, started_at, ended_at, winner_arm_id, ' +
        'arms:experiment_arms!experiment_arms_experiment_id_fkey(id, variant_id, is_active, impressions, clicks, conversions, created_at, variant:creative_variants(label, headline))'
    )
    .eq('campaign_id', campaignId)
    .order('created_at', { ascending: false })

  if (error) {
    logger.error('Failed to load experiments.', error)
    throw new Error('Unable to load experiments.')
  }
  return ((data ?? []) as unknown as ExperimentRow[]).map(toExperiment)
}

/** Створює експеримент-чернетку з руками для вибраних варіантів. */
export const createExperiment = async (input: ExperimentInput): Promise<string> => {
  const { data, error } = await supabase
    .from('experiments')
    .insert({
      campaign_id: input.campaignId,
      segment_id: input.segmentId,
      name: input.name.trim(),
      algorithm: input.algorithm,
      goal_metric: input.goalMetric,
      epsilon: input.algorithm === 'epsilon_greedy' ? input.epsilon : null
    })
    .select('id')
    .single()

  if (error) {
    logger.warn('Experiment was not created.', error)
    throw new Error(toMessage(error, 'Unable to create the experiment.'))
  }

  const { error: armsError } = await supabase
    .from('experiment_arms')
    .insert(input.variantIds.map((variantId) => ({ experiment_id: data.id, variant_id: variantId })))

  if (armsError) {
    logger.warn('Experiment arms were not created.', armsError)
    // експеримент без рук марний — прибираємо його, щоб не лишати напівстворений
    await supabase.from('experiments').delete().eq('id', data.id)
    throw new Error(toMessage(armsError, 'Unable to add the variants to the experiment.'))
  }
  return data.id
}

/**
 * Змінює статус експерименту. Запуск ставить час початку, завершення — час кінця
 * і, якщо передано, руку-переможця.
 */
export const setExperimentStatus = async (
  experiment: Pick<Experiment, 'id' | 'startedAt'>,
  status: ExperimentStatus,
  winnerArmId: string | null = null
): Promise<void> => {
  const patch: Record<string, unknown> = { status }
  if (status === 'running' && !experiment.startedAt) patch.started_at = new Date().toISOString()
  if (status === 'completed') {
    patch.ended_at = new Date().toISOString()
    patch.winner_arm_id = winnerArmId
  }

  const { error } = await supabase.from('experiments').update(patch).eq('id', experiment.id)
  if (error) {
    logger.warn('Experiment status was not changed.', error)
    throw new Error(toMessage(error, 'Unable to change the experiment status.'))
  }
}

export const setArmActive = async (armId: string, isActive: boolean): Promise<void> => {
  const { error } = await supabase.from('experiment_arms').update({ is_active: isActive }).eq('id', armId)
  if (error) {
    logger.warn('Experiment arm was not updated.', error)
    throw new Error('Unable to update the variant in the experiment.')
  }
}

export const deleteExperiment = async (experimentId: string): Promise<void> => {
  const { error } = await supabase.from('experiments').delete().eq('id', experimentId)
  if (error) {
    logger.warn('Experiment was not deleted.', error)
    throw new Error('Unable to delete the experiment.')
  }
}

const randomSessionId = () => `test-${crypto.randomUUID()}`

/**
 * Надсилає тестових відвідувачів через справжню функцію показу: кожен отримує варіант,
 * вибраний алгоритмом, і клікає з імовірністю, заданою для цього варіанта.
 * Лише для збірки розробки — щоб побачити роботу експерименту без реального трафіку.
 */
export const sendTestVisitors = async (input: {
  experimentId: string
  visitors: number
  /** Імовірність кліку за ідентифікатором варіанта. */
  clickRates: Record<string, number>
  onProgress?: (done: number) => void
}): Promise<{ served: number; clicks: number }> => {
  if (!import.meta.env.DEV) {
    throw new Error('Test visitors are available only in development builds.')
  }

  let served = 0
  let clicks = 0
  let done = 0
  const queue = Array.from({ length: Math.max(Math.floor(input.visitors), 0) }, randomSessionId)

  const worker = async () => {
    for (let sessionId = queue.pop(); sessionId; sessionId = queue.pop()) {
      const { data, error } = await supabase.functions.invoke('experiment-serve', {
        body: { action: 'serve', experimentId: input.experimentId, sessionId }
      })
      if (error || typeof data?.armId !== 'string') {
        throw new Error('The experiment did not return a variant. Check that it is running.')
      }
      served += 1

      if (Math.random() < (input.clickRates[data.variant?.id] ?? 0)) {
        const { data: eventData } = await supabase.functions.invoke('experiment-serve', {
          body: { action: 'event', armId: data.armId, eventType: 'click', sessionId }
        })
        if (eventData?.recorded) clicks += 1
      }
      done += 1
      input.onProgress?.(done)
    }
  }

  // кілька відвідувачів одночасно: швидше, і ближче до справжнього трафіку
  await Promise.all(Array.from({ length: 4 }, worker))
  return { served, clicks }
}
