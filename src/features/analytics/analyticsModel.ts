import { simulateExperiment } from '../../../supabase/functions/_shared/bandit'

export interface GenerationDayRow {
  day: string
  modelId: string
  kind: string
  requests: number
  succeeded: number
  failed: number
  inputTokens: number
  outputTokens: number
  creditsCharged: number
  latencyMsTotal: number
  latencySamples: number
}

export interface CriterionRow {
  evaluatorType: string
  criterion: string
  scores: number
  scoreTotal: number
}

export interface ExperimentDayRow {
  day: string
  impressions: number
  clicks: number
  conversions: number
}

export interface DateRange {
  /** Перший і останній день періоду включно, у форматі РРРР-ММ-ДД (UTC). */
  from: string
  to: string
}

export const RANGE_PRESETS: Array<{ days: number; label: string }> = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' }
]

const DAY_MS = 86400000

const toDay = (date: Date) => date.toISOString().slice(0, 10)

/** Період із заданої кількості днів, що закінчується сьогодні (за UTC). */
export const rangeForLastDays = (days: number, now: Date = new Date()): DateRange => ({
  from: toDay(new Date(now.getTime() - (Math.max(days, 1) - 1) * DAY_MS)),
  to: toDay(now)
})

/** Усі дні періоду по порядку. */
export const listDays = (range: DateRange): string[] => {
  const days: string[] = []
  const end = Date.parse(`${range.to}T00:00:00Z`)
  for (let time = Date.parse(`${range.from}T00:00:00Z`); time <= end; time += DAY_MS) {
    days.push(toDay(new Date(time)))
  }
  return days
}

export interface GenerationSummary {
  requests: number
  succeeded: number
  failed: number
  /** Частка успішних серед завершених; null, якщо завершених не було. */
  successRate: number | null
  creditsCharged: number
  tokens: number
  /** Середній час відповіді успішних запитів у мілісекундах. */
  averageLatencyMs: number | null
}

export const summarizeGenerations = (rows: GenerationDayRow[]): GenerationSummary => {
  const total = rows.reduce(
    (sum, row) => ({
      requests: sum.requests + row.requests,
      succeeded: sum.succeeded + row.succeeded,
      failed: sum.failed + row.failed,
      creditsCharged: sum.creditsCharged + row.creditsCharged,
      tokens: sum.tokens + row.inputTokens + row.outputTokens,
      latencyMsTotal: sum.latencyMsTotal + row.latencyMsTotal,
      latencySamples: sum.latencySamples + row.latencySamples
    }),
    { requests: 0, succeeded: 0, failed: 0, creditsCharged: 0, tokens: 0, latencyMsTotal: 0, latencySamples: 0 }
  )
  const finished = total.succeeded + total.failed
  return {
    requests: total.requests,
    succeeded: total.succeeded,
    failed: total.failed,
    successRate: finished > 0 ? total.succeeded / finished : null,
    creditsCharged: total.creditsCharged,
    tokens: total.tokens,
    // зважене середнє: сума часу на кількість вимірів, а не середнє денних середніх
    averageLatencyMs: total.latencySamples > 0 ? Math.round(total.latencyMsTotal / total.latencySamples) : null
  }
}

export interface DailyRequests {
  day: string
  succeeded: number
  failed: number
}

/** Успішні й невдалі запити на кожен день періоду; дні без запитів дають нулі. */
export const requestsByDay = (rows: GenerationDayRow[], range: DateRange): DailyRequests[] => {
  const byDay = new Map<string, DailyRequests>(listDays(range).map((day) => [day, { day, succeeded: 0, failed: 0 }]))
  for (const row of rows) {
    const entry = byDay.get(row.day)
    if (!entry) continue
    entry.succeeded += row.succeeded
    entry.failed += row.failed
  }
  return [...byDay.values()]
}

export interface ModelUsage {
  modelId: string
  name: string
  requests: number
  succeeded: number
  failed: number
  creditsCharged: number
  averageLatencyMs: number | null
}

/** Використання за моделями, від найчастішої. */
export const usageByModel = (rows: GenerationDayRow[], modelNames: Record<string, string>): ModelUsage[] => {
  const byModel = new Map<string, GenerationDayRow[]>()
  for (const row of rows) {
    byModel.set(row.modelId, [...(byModel.get(row.modelId) ?? []), row])
  }
  return [...byModel.entries()]
    .map(([modelId, modelRows]) => {
      const summary = summarizeGenerations(modelRows)
      return {
        modelId,
        name: modelNames[modelId] ?? 'Removed model',
        requests: summary.requests,
        succeeded: summary.succeeded,
        failed: summary.failed,
        creditsCharged: summary.creditsCharged,
        averageLatencyMs: summary.averageLatencyMs
      }
    })
    .sort((a, b) => b.requests - a.requests || a.name.localeCompare(b.name))
}

export const CRITERIA_ORDER = ['relevance', 'brand_fit', 'clarity', 'cta_strength', 'originality', 'policy_safety']

export interface CriterionAverage {
  criterion: string
  /** Середній бал від 1 до 5; null, якщо оцінок за критерієм немає. */
  average: number | null
  scores: number
}

/** Середній бал судді за кожним критерієм у сталому порядку. */
export const averageByCriterion = (rows: CriterionRow[], evaluatorType = 'llm_judge'): CriterionAverage[] =>
  CRITERIA_ORDER.map((criterion) => {
    const matching = rows.filter((row) => row.criterion === criterion && row.evaluatorType === evaluatorType)
    const scores = matching.reduce((sum, row) => sum + row.scores, 0)
    const total = matching.reduce((sum, row) => sum + row.scoreTotal, 0)
    return { criterion, scores, average: scores > 0 ? Number((total / scores).toFixed(2)) : null }
  })

/** Загальний середній бал за всіма критеріями; null, якщо оцінок немає. */
export const overallAverage = (averages: CriterionAverage[]): number | null => {
  const scores = averages.reduce((sum, item) => sum + item.scores, 0)
  const total = averages.reduce((sum, item) => sum + (item.average ?? 0) * item.scores, 0)
  return scores > 0 ? Number((total / scores).toFixed(2)) : null
}

export interface DailyTraffic {
  day: string
  impressions: number
  clicks: number
  /** CTR дня у відсотках; null для днів без показів (на графіку — розрив, а не нуль). */
  ctr: number | null
}

/** Покази, кліки та CTR усіх експериментів на кожен день періоду. */
export const trafficByDay = (rows: ExperimentDayRow[], range: DateRange): DailyTraffic[] => {
  const byDay = new Map<string, DailyTraffic>(listDays(range).map((day) => [day, { day, impressions: 0, clicks: 0, ctr: null }]))
  for (const row of rows) {
    const entry = byDay.get(row.day)
    if (!entry) continue
    entry.impressions += row.impressions
    entry.clicks += row.clicks
  }
  for (const entry of byDay.values()) {
    entry.ctr = entry.impressions > 0 ? Number(((entry.clicks / entry.impressions) * 100).toFixed(2)) : null
  }
  return [...byDay.values()]
}

// ---------------------------------------------------------------------------
// Порівняння алгоритмів на змодельованому трафіку
// ---------------------------------------------------------------------------

export type Strategy = 'uniform' | 'epsilon_greedy' | 'ucb1' | 'thompson_sampling'

/** Порядок стратегій сталий: він визначає і колір кожної на графіку. */
export const STRATEGIES: Array<{ id: Strategy; label: string }> = [
  { id: 'uniform', label: 'Even split (A/B test)' },
  { id: 'epsilon_greedy', label: 'Epsilon-greedy' },
  { id: 'ucb1', label: 'UCB1' },
  { id: 'thompson_sampling', label: 'Thompson sampling' }
]

export interface StrategyResult {
  id: Strategy
  label: string
  /** Середній накопичений жаль у кожній точці графіка. */
  regret: number[]
  finalRegret: number
  /** Середня частка показів, що дісталася найкращому варіанту. */
  bestArmShare: number
  /** Середня кількість цільових дій за один прогін. */
  successes: number
}

export interface ComparisonResult {
  /** Кількість відвідувачів у кожній точці графіка. */
  visitors: number[]
  strategies: StrategyResult[]
  /** Скільки цільових дій дав би показ лише найкращого варіанта. */
  idealSuccesses: number
}

/**
 * Розбирає частки успіху, введені у відсотках через кому: «2, 3.5, 5» → [0.02, 0.035, 0.05].
 * Повертає null, якщо варіантів менше двох або значення поза межами 0–100.
 */
export const parseRates = (text: string): number[] | null => {
  const parts = text.split(/[,;\s]+/).filter(Boolean)
  const rates = parts.map((part) => Number(part.replace('%', '')) / 100)
  if (rates.length < 2 || rates.length > 8 || rates.some((rate) => !Number.isFinite(rate) || rate < 0 || rate > 1)) {
    return null
  }
  return rates
}

/**
 * Порівнює стратегії розподілу показів на однаковому змодельованому трафіку.
 * Кожна стратегія проганяється runs разів з різними зернами, результати усереднюються:
 * один прогін залежить від випадку, середнє показує типову поведінку.
 *
 * @example
 * compareStrategies({ rates: [0.02, 0.05], visitors: 5000, runs: 20 })
 */
export const compareStrategies = (input: {
  rates: number[]
  visitors: number
  runs: number
  epsilon?: number
  points?: number
}): ComparisonResult => {
  const points = input.points ?? 40
  const runs = Math.max(Math.floor(input.runs), 1)
  const visitors = Math.max(Math.floor(input.visitors), points)
  const trueRates = Object.fromEntries(input.rates.map((rate, index) => [`v${index + 1}`, rate]))
  const step = Math.max(Math.floor(visitors / points), 1)

  const strategies = STRATEGIES.map(({ id, label }) => {
    let regret: number[] = []
    let bestArmShare = 0
    let successes = 0
    for (let run = 1; run <= runs; run += 1) {
      const result = simulateExperiment({ algorithm: id, trueRates, rounds: visitors, epsilon: input.epsilon ?? 0.1, seed: run, points })
      regret = regret.length === 0 ? result.regret.map((value) => value / runs) : regret.map((value, index) => value + (result.regret[index] ?? 0) / runs)
      bestArmShare += result.bestArmShare / runs
      successes += result.totalSuccesses / runs
    }
    const rounded = regret.map((value) => Number(value.toFixed(2)))
    return {
      id,
      label,
      regret: rounded,
      finalRegret: rounded[rounded.length - 1] ?? 0,
      bestArmShare: Number(bestArmShare.toFixed(4)),
      successes: Number(successes.toFixed(1))
    }
  })

  const pointCount = strategies[0]?.regret.length ?? 0
  return {
    visitors: Array.from({ length: pointCount }, (_, index) => Math.min((index + 1) * step, visitors)),
    strategies,
    idealSuccesses: Number((Math.max(...input.rates) * visitors).toFixed(1))
  }
}

// ---------------------------------------------------------------------------
// Формати чисел
// ---------------------------------------------------------------------------

/** Ціле число з роздільниками, а від 10 000 — скорочено: 1,284 / 12.9K / 4.2M. */
export const formatCount = (value: number): string => {
  if (Math.abs(value) >= 1000000) return `${(value / 1000000).toFixed(1).replace(/\.0$/, '')}M`
  if (Math.abs(value) >= 10000) return `${(value / 1000).toFixed(1).replace(/\.0$/, '')}K`
  return Math.round(value).toLocaleString('en-US')
}

export const formatShare = (value: number | null, digits = 1): string => (value === null ? '—' : `${(value * 100).toFixed(digits)}%`)

export const formatLatency = (ms: number | null): string => {
  if (ms === null) return '—'
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`
}

/** Підпис дня на осі: «30 Nov». */
export const formatDayLabel = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
