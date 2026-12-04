import { supabase } from '../lib/supabase'
import { createLogger } from '../lib/logger'
import type { CriterionRow, DateRange, ExperimentDayRow, GenerationDayRow } from '../features/analytics/analyticsModel'

const logger = createLogger({ scope: 'analyticsService' })

export interface ExperimentOverview {
  id: string
  name: string
  campaignName: string
  status: string
  algorithm: string
  goalMetric: string
  arms: number
  impressions: number
  clicks: number
  conversions: number
  winnerLabel: string | null
}

export interface WorkspaceAnalytics {
  generations: GenerationDayRow[]
  modelNames: Record<string, string>
  criteria: CriterionRow[]
  experiments: ExperimentOverview[]
  experimentDays: ExperimentDayRow[]
  credits: { granted: number; spent: number }
}

/**
 * Підсумки простору за період: запити до AI, оцінки судді, експерименти, кредити.
 * Усі цифри рахує база в аналітичних поданнях, клієнт отримує вже згруповані рядки.
 *
 * @example
 * const analytics = await getWorkspaceAnalytics(workspaceId, rangeForLastDays(30))
 */
export const getWorkspaceAnalytics = async (workspaceId: string, range: DateRange): Promise<WorkspaceAnalytics> => {
  const [generations, models, criteria, experiments, experimentDays, credits] = await Promise.all([
    supabase
      .from('generation_daily_stats')
      .select('day, model_id, kind, requests, succeeded, failed, input_tokens, output_tokens, credits_charged, latency_ms_total, latency_samples')
      .eq('workspace_id', workspaceId)
      .gte('day', range.from)
      .lte('day', range.to),
    supabase.from('ai_models').select('id, name'),
    supabase
      .from('evaluation_criterion_stats')
      .select('evaluator_type, criterion, scores, score_total')
      .eq('workspace_id', workspaceId)
      .gte('day', range.from)
      .lte('day', range.to),
    supabase
      .from('experiment_overview')
      .select('experiment_id, name, campaign_name, status, algorithm, goal_metric, arms, impressions, clicks, conversions, winner_label, started_at')
      .eq('workspace_id', workspaceId)
      .order('started_at', { ascending: false, nullsFirst: true }),
    supabase
      .from('experiment_daily_stats')
      .select('day, impressions, clicks, conversions')
      .eq('workspace_id', workspaceId)
      .gte('day', range.from)
      .lte('day', range.to),
    supabase.from('credit_daily_flow').select('granted, spent').eq('workspace_id', workspaceId).gte('day', range.from).lte('day', range.to)
  ])

  const failed = [generations, models, criteria, experiments, experimentDays, credits].find((result) => result.error)
  if (failed?.error) {
    logger.error('Failed to load workspace analytics.', failed.error)
    throw new Error('Unable to load analytics.')
  }

  return {
    generations: (generations.data ?? []).map((row) => ({
      day: row.day,
      modelId: row.model_id,
      kind: row.kind,
      requests: row.requests,
      succeeded: row.succeeded,
      failed: row.failed,
      inputTokens: Number(row.input_tokens),
      outputTokens: Number(row.output_tokens),
      creditsCharged: row.credits_charged,
      latencyMsTotal: Number(row.latency_ms_total),
      latencySamples: row.latency_samples
    })),
    modelNames: Object.fromEntries((models.data ?? []).map((model) => [model.id, model.name])),
    criteria: (criteria.data ?? []).map((row) => ({
      evaluatorType: row.evaluator_type,
      criterion: row.criterion,
      scores: row.scores,
      scoreTotal: row.score_total
    })),
    experiments: (experiments.data ?? []).map((row) => ({
      id: row.experiment_id,
      name: row.name,
      campaignName: row.campaign_name,
      status: row.status,
      algorithm: row.algorithm,
      goalMetric: row.goal_metric,
      arms: row.arms,
      impressions: row.impressions,
      clicks: row.clicks,
      conversions: row.conversions,
      winnerLabel: row.winner_label
    })),
    experimentDays: (experimentDays.data ?? []).map((row) => ({
      day: row.day,
      impressions: row.impressions,
      clicks: row.clicks,
      conversions: row.conversions
    })),
    credits: (credits.data ?? []).reduce(
      (sum, row) => ({ granted: sum.granted + row.granted, spent: sum.spent + row.spent }),
      { granted: 0, spent: 0 }
    )
  }
}
