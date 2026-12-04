import { describe, expect, it } from 'vitest'
import {
  averageByCriterion,
  compareStrategies,
  formatCount,
  formatDayLabel,
  formatLatency,
  formatShare,
  listDays,
  overallAverage,
  parseRates,
  rangeForLastDays,
  requestsByDay,
  summarizeGenerations,
  trafficByDay,
  usageByModel,
  type GenerationDayRow
} from '../analyticsModel'

const row = (patch: Partial<GenerationDayRow> = {}): GenerationDayRow => ({
  day: '2026-11-29',
  modelId: 'm1',
  kind: 'copy',
  requests: 10,
  succeeded: 8,
  failed: 2,
  inputTokens: 1000,
  outputTokens: 500,
  creditsCharged: 0,
  latencyMsTotal: 8000,
  latencySamples: 8,
  ...patch
})

describe('date ranges', () => {
  it('ends today and covers the asked number of days', () => {
    const now = new Date('2026-11-30T15:00:00Z')
    expect(rangeForLastDays(7, now)).toEqual({ from: '2026-11-24', to: '2026-11-30' })
    expect(rangeForLastDays(1, now)).toEqual({ from: '2026-11-30', to: '2026-11-30' })
    expect(listDays(rangeForLastDays(30, now))).toHaveLength(30)
  })

  it('lists days across a month border', () => {
    expect(listDays({ from: '2026-11-29', to: '2026-12-02' })).toEqual(['2026-11-29', '2026-11-30', '2026-12-01', '2026-12-02'])
    expect(listDays({ from: '2026-12-02', to: '2026-11-29' })).toEqual([])
  })
})

describe('AI usage', () => {
  it('summarizes requests and weights the latency by samples', () => {
    const summary = summarizeGenerations([
      row(),
      row({ day: '2026-11-30', requests: 2, succeeded: 2, failed: 0, latencyMsTotal: 20000, latencySamples: 2, creditsCharged: 20 })
    ])
    expect(summary).toMatchObject({ requests: 12, succeeded: 10, failed: 2, creditsCharged: 20, tokens: 3000 })
    expect(summary.successRate).toBeCloseTo(10 / 12)
    // (8000 + 20000) / 10, а не середнє з 1000 і 10000
    expect(summary.averageLatencyMs).toBe(2800)
  })

  it('has no rates without finished requests', () => {
    expect(summarizeGenerations([])).toMatchObject({ requests: 0, successRate: null, averageLatencyMs: null })
    expect(summarizeGenerations([row({ succeeded: 0, failed: 0, latencySamples: 0, latencyMsTotal: 0 })]).successRate).toBeNull()
  })

  it('fills days without requests with zeros and ignores rows outside the range', () => {
    const days = requestsByDay(
      [row(), row({ kind: 'critique', succeeded: 1, failed: 0 }), row({ day: '2026-10-01', succeeded: 99 })],
      { from: '2026-11-28', to: '2026-11-30' }
    )
    expect(days).toEqual([
      { day: '2026-11-28', succeeded: 0, failed: 0 },
      { day: '2026-11-29', succeeded: 9, failed: 2 },
      { day: '2026-11-30', succeeded: 0, failed: 0 }
    ])
  })

  it('ranks models by requests and names removed ones', () => {
    const usage = usageByModel([row(), row({ modelId: 'm2', requests: 30, succeeded: 30, failed: 0 }), row({ modelId: 'gone', requests: 1, succeeded: 1, failed: 0 })], {
      m1: 'Gemini Flash-Lite',
      m2: 'GPT-OSS 20B'
    })
    expect(usage.map((item) => [item.name, item.requests])).toEqual([['GPT-OSS 20B', 30], ['Gemini Flash-Lite', 10], ['Removed model', 1]])
    expect(usage[1].averageLatencyMs).toBe(1000)
  })
})

describe('judge scores', () => {
  const rows = [
    { evaluatorType: 'llm_judge', criterion: 'clarity', scores: 2, scoreTotal: 9 },
    { evaluatorType: 'llm_judge', criterion: 'clarity', scores: 1, scoreTotal: 3 },
    { evaluatorType: 'llm_judge', criterion: 'relevance', scores: 3, scoreTotal: 6 },
    { evaluatorType: 'human', criterion: 'clarity', scores: 5, scoreTotal: 5 }
  ]

  it('averages each criterion in a fixed order and keeps judges apart from people', () => {
    const averages = averageByCriterion(rows)
    expect(averages.map((item) => item.criterion)).toEqual(['relevance', 'brand_fit', 'clarity', 'cta_strength', 'originality', 'policy_safety'])
    expect(averages.find((item) => item.criterion === 'clarity')).toEqual({ criterion: 'clarity', scores: 3, average: 4 })
    expect(averages.find((item) => item.criterion === 'brand_fit')).toEqual({ criterion: 'brand_fit', scores: 0, average: null })
    expect(averageByCriterion(rows, 'human').find((item) => item.criterion === 'clarity')?.average).toBe(1)
  })

  it('weights the overall average by the number of scores', () => {
    expect(overallAverage(averageByCriterion(rows))).toBe(3)
    expect(overallAverage(averageByCriterion([]))).toBeNull()
  })
})

describe('experiment traffic', () => {
  it('sums experiments per day and leaves a gap where nothing was shown', () => {
    const traffic = trafficByDay(
      [
        { day: '2026-11-29', impressions: 150, clicks: 6, conversions: 1 },
        { day: '2026-11-29', impressions: 50, clicks: 4, conversions: 0 }
      ],
      { from: '2026-11-28', to: '2026-11-29' }
    )
    expect(traffic).toEqual([
      { day: '2026-11-28', impressions: 0, clicks: 0, ctr: null },
      { day: '2026-11-29', impressions: 200, clicks: 10, ctr: 5 }
    ])
  })
})

describe('parseRates', () => {
  it('reads percentages separated by commas or spaces', () => {
    expect(parseRates('2, 3.5, 5')).toEqual([0.02, 0.035, 0.05])
    expect(parseRates('2% 5%')).toEqual([0.02, 0.05])
  })

  it('rejects a single variant, too many variants and impossible values', () => {
    expect(parseRates('5')).toBeNull()
    expect(parseRates('1,2,3,4,5,6,7,8,9')).toBeNull()
    expect(parseRates('2, abc')).toBeNull()
    expect(parseRates('2, 140')).toBeNull()
    expect(parseRates('-1, 5')).toBeNull()
  })
})

describe('compareStrategies', () => {
  const result = compareStrategies({ rates: [0.02, 0.05, 0.03], visitors: 4000, runs: 6, points: 20 })

  it('returns one curve per strategy on a shared axis', () => {
    expect(result.strategies.map((strategy) => strategy.id)).toEqual(['uniform', 'epsilon_greedy', 'ucb1', 'thompson_sampling'])
    expect(result.visitors).toHaveLength(20)
    expect(result.visitors[result.visitors.length - 1]).toBe(4000)
    result.strategies.forEach((strategy) => {
      expect(strategy.regret).toHaveLength(20)
      expect(strategy.finalRegret).toBe(strategy.regret[19])
    })
    expect(result.idealSuccesses).toBe(200)
  })

  it('shows that bandits lose less than an even split', () => {
    const byId = Object.fromEntries(result.strategies.map((strategy) => [strategy.id, strategy]))
    // рівний поділ втрачає сталу частку на кожному відвідувачі: (0.05 − середнє) × 4000
    expect(byId.uniform.finalRegret).toBeGreaterThan(60)
    expect(byId.uniform.finalRegret).toBeLessThan(72)
    for (const id of ['epsilon_greedy', 'ucb1', 'thompson_sampling']) {
      expect(byId[id].finalRegret).toBeLessThan(byId.uniform.finalRegret)
      expect(byId[id].bestArmShare).toBeGreaterThan(byId.uniform.bestArmShare)
    }
  })

  it('is reproducible', () => {
    expect(compareStrategies({ rates: [0.02, 0.05, 0.03], visitors: 4000, runs: 6, points: 20 })).toEqual(result)
  })
})

describe('number formats', () => {
  it('formats counts, shares, latency and days', () => {
    expect(formatCount(1284)).toBe('1,284')
    expect(formatCount(12940)).toBe('12.9K')
    expect(formatCount(20000)).toBe('20K')
    expect(formatCount(4200000)).toBe('4.2M')
    expect(formatShare(0.8333)).toBe('83.3%')
    expect(formatShare(null)).toBe('—')
    expect(formatLatency(840)).toBe('840 ms')
    expect(formatLatency(2840)).toBe('2.8 s')
    expect(formatLatency(null)).toBe('—')
    expect(formatDayLabel('2026-11-30')).toBe('30 Nov')
  })
})
