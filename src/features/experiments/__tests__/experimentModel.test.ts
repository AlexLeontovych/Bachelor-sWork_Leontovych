import { describe, expect, it } from 'vitest'
import {
  availableActions,
  describeScore,
  formatPercent,
  summarizeExperiment,
  toArmStats,
  type ExperimentArm
} from '../experimentModel'

const arm = (id: string, impressions: number, clicks: number, patch: Partial<ExperimentArm> = {}): ExperimentArm => ({
  id,
  variantId: `v-${id}`,
  variantLabel: `Variant ${id.toUpperCase()}`,
  headline: 'Headline',
  isActive: true,
  impressions,
  clicks,
  conversions: 0,
  ...patch
})

const experiment = (arms: ExperimentArm[], goalMetric: 'ctr' | 'conversion_rate' = 'ctr') => ({
  arms,
  goalMetric,
  status: 'running' as const,
  winnerArmId: null
})

describe('summarizeExperiment', () => {
  it('asks for a second variant', () => {
    expect(summarizeExperiment(experiment([arm('a', 0, 0)])).verdict).toMatch(/at least two active variants/)
  })

  it('reports that there are no views yet', () => {
    const summary = summarizeExperiment(experiment([arm('a', 0, 0), arm('b', 0, 0)]))
    expect(summary).toMatchObject({ totalImpressions: 0, leader: null, isConclusive: false, verdict: 'No views yet.' })
    expect(summary.arms.every((item) => item.rate === null)).toBe(true)
  })

  it('does not name a winner on little data even when one arm looks better', () => {
    const summary = summarizeExperiment(experiment([arm('a', 40, 1), arm('b', 40, 12)]))
    expect(summary.leader?.arm.id).toBe('b')
    expect(summary.isConclusive).toBe(false)
    expect(summary.verdict).toMatch(/Too early to tell/)
  })

  it('names the winner of a bandit that rarely showed the weak variants', () => {
    // так виглядає експеримент після Thompson sampling: слабкі руки майже не показувались
    const summary = summarizeExperiment(experiment([arm('a', 16, 1), arm('b', 168, 51), arm('c', 16, 1)]))
    expect(summary.leader?.arm.id).toBe('b')
    expect(summary.isConclusive).toBe(true)
  })

  it('waits until every variant was shown at least a few times', () => {
    const summary = summarizeExperiment(experiment([arm('a', 3, 0), arm('b', 400, 120)]))
    expect(summary.isConclusive).toBe(false)
    expect(summary.verdict).toMatch(/every variant at least 10/)
  })

  it('names the winner when the data is enough and the lead is clear', () => {
    const summary = summarizeExperiment(experiment([arm('a', 2000, 40), arm('b', 2000, 100)]))
    expect(summary.isConclusive).toBe(true)
    expect(summary.leader?.arm.id).toBe('b')
    expect(summary.verdict).toMatch(/^Variant B is the best with \d+% probability\.$/)
    expect(summary.arms.find((item) => item.arm.id === 'b')?.rate).toBeCloseTo(0.05)
  })

  it('stays undecided when the arms are close', () => {
    const summary = summarizeExperiment(experiment([arm('a', 1000, 50), arm('b', 1000, 53)]))
    expect(summary.isConclusive).toBe(false)
    expect(summary.verdict).toMatch(/No clear winner yet/)
    const total = summary.arms.reduce((sum, item) => sum + item.winProbability, 0)
    expect(total).toBeCloseTo(1)
  })

  it('ignores switched-off arms when comparing', () => {
    const summary = summarizeExperiment(experiment([arm('a', 2000, 40), arm('b', 2000, 100), arm('off', 2000, 900, { isActive: false })]))
    expect(summary.leader?.arm.id).toBe('b')
    expect(summary.arms.find((item) => item.arm.id === 'off')?.winProbability).toBe(0)
  })

  it('gives the same result every time', () => {
    const input = experiment([arm('a', 300, 12), arm('b', 300, 18)])
    expect(summarizeExperiment(input)).toEqual(summarizeExperiment(input))
  })

  it('counts conversions when that is the goal', () => {
    const arms = [arm('a', 500, 100, { conversions: 5 }), arm('b', 500, 10, { conversions: 40 })]
    expect(toArmStats(arms, 'conversion_rate')).toEqual([{ id: 'a', trials: 500, successes: 5 }, { id: 'b', trials: 500, successes: 40 }])
    expect(summarizeExperiment(experiment(arms, 'conversion_rate')).leader?.arm.id).toBe('b')
    expect(summarizeExperiment(experiment(arms, 'ctr')).leader?.arm.id).toBe('a')
  })
})

describe('helpers', () => {
  it('formats rates', () => {
    expect(formatPercent(0.0512)).toBe('5.1%')
    expect(formatPercent(0.987, 0)).toBe('99%')
    expect(formatPercent(null)).toBe('—')
  })

  it('offers the actions that fit the status', () => {
    expect(availableActions('draft', 1)).toEqual(['delete'])
    expect(availableActions('draft', 2)).toEqual(['start', 'delete'])
    expect(availableActions('running', 2)).toEqual(['pause', 'complete'])
    expect(availableActions('paused', 2)).toEqual(['resume', 'complete'])
    expect(availableActions('paused', 1)).toEqual(['complete'])
    expect(availableActions('completed', 2)).toEqual(['delete'])
  })

  it('describes judge scores', () => {
    expect(describeScore(4.5)).toEqual({ tone: 'good', label: 'Strong' })
    expect(describeScore(3)).toEqual({ tone: 'fair', label: 'Acceptable' })
    expect(describeScore(2.83)).toEqual({ tone: 'poor', label: 'Weak' })
  })
})
