import {
  estimateWinProbabilities,
  createSeededRandom,
  type ArmStats,
  type BanditAlgorithm
} from '../../../supabase/functions/_shared/bandit'

export { simulateExperiment, type BanditAlgorithm, type SimulationResult } from '../../../supabase/functions/_shared/bandit'

export type ExperimentStatus = 'draft' | 'running' | 'paused' | 'completed'
export type GoalMetric = 'ctr' | 'conversion_rate'

export interface ExperimentArm {
  id: string
  variantId: string
  variantLabel: string
  headline: string | null
  isActive: boolean
  impressions: number
  clicks: number
  conversions: number
}

export interface Experiment {
  id: string
  name: string
  segmentId: string | null
  algorithm: BanditAlgorithm
  goalMetric: GoalMetric
  epsilon: number | null
  status: ExperimentStatus
  startedAt: string | null
  endedAt: string | null
  winnerArmId: string | null
  arms: ExperimentArm[]
}

export const ALGORITHMS: Array<{ value: BanditAlgorithm; label: string; hint: string }> = [
  { value: 'thompson_sampling', label: 'Thompson sampling', hint: 'Shows each variant as often as it is likely to be the best one.' },
  { value: 'epsilon_greedy', label: 'Epsilon-greedy', hint: 'Shows the current leader, and a random variant in a fixed share of views.' },
  { value: 'ucb1', label: 'UCB1', hint: 'Shows the variant with the highest optimistic estimate, so rarely shown ones get a chance.' }
]

export const GOAL_METRICS: Array<{ value: GoalMetric; label: string; successLabel: string }> = [
  { value: 'ctr', label: 'Click-through rate', successLabel: 'clicks' },
  { value: 'conversion_rate', label: 'Conversion rate', successLabel: 'conversions' }
]

export const STATUS_LABELS: Record<ExperimentStatus, string> = {
  draft: 'Draft',
  running: 'Running',
  paused: 'Paused',
  completed: 'Completed'
}

/**
 * Скільки показів потрібно, щоб висновку про переможця можна було довіряти.
 * Бандит навмисно показує слабкі варіанти рідко, тому вимога однакова для всіх рук ніколи б не виконалась:
 * лідеру потрібно багато показів, решті — лише мінімум, після якого їхню слабкість уже видно.
 */
export const MIN_LEADER_IMPRESSIONS = 100
export const MIN_ARM_IMPRESSIONS = 10
/** Імовірність бути найкращою, з якої руку можна назвати переможцем. */
export const WIN_PROBABILITY_THRESHOLD = 0.95

const successesOf = (arm: ExperimentArm, goalMetric: GoalMetric) => (goalMetric === 'ctr' ? arm.clicks : arm.conversions)

export const toArmStats = (arms: ExperimentArm[], goalMetric: GoalMetric): ArmStats[] =>
  arms.map((arm) => ({ id: arm.id, trials: arm.impressions, successes: successesOf(arm, goalMetric) }))

export interface ArmSummary {
  arm: ExperimentArm
  successes: number
  /** Частка успіхів; null, поки показів не було. */
  rate: number | null
  /** Імовірність того, що ця рука найкраща серед активних. */
  winProbability: number
}

export interface ExperimentSummary {
  arms: ArmSummary[]
  totalImpressions: number
  leader: ArmSummary | null
  /** Чи достатньо даних і впевненості, щоб назвати лідера переможцем. */
  isConclusive: boolean
  verdict: string
}

/**
 * Підсумок експерименту: частки успіхів, імовірність перемоги кожної руки і висновок.
 * Імовірності рахуються методом Монте-Карло з фіксованим зерном, тому результат не «стрибає» між відображеннями.
 */
export const summarizeExperiment = (experiment: Pick<Experiment, 'arms' | 'goalMetric' | 'status' | 'winnerArmId'>): ExperimentSummary => {
  const active = experiment.arms.filter((arm) => arm.isActive)
  const probabilities = estimateWinProbabilities(toArmStats(active, experiment.goalMetric), { random: createSeededRandom(20261130) })

  const arms: ArmSummary[] = experiment.arms.map((arm) => {
    const successes = successesOf(arm, experiment.goalMetric)
    return {
      arm,
      successes,
      rate: arm.impressions > 0 ? successes / arm.impressions : null,
      winProbability: arm.isActive ? probabilities[arm.id] ?? 0 : 0
    }
  })

  const totalImpressions = experiment.arms.reduce((sum, arm) => sum + arm.impressions, 0)
  const ranked = arms.filter((item) => item.arm.isActive).sort((a, b) => b.winProbability - a.winProbability)
  const leader = totalImpressions > 0 ? ranked[0] ?? null : null
  const hasEnoughData =
    active.length >= 2 &&
    Boolean(leader && leader.arm.impressions >= MIN_LEADER_IMPRESSIONS) &&
    active.every((arm) => arm.impressions >= MIN_ARM_IMPRESSIONS)
  const isConclusive = Boolean(leader && hasEnoughData && leader.winProbability >= WIN_PROBABILITY_THRESHOLD)

  let verdict: string
  if (active.length < 2) {
    verdict = 'Add at least two active variants to compare them.'
  } else if (totalImpressions === 0) {
    verdict = 'No views yet.'
  } else if (!hasEnoughData) {
    verdict = `Too early to tell: the leader needs at least ${MIN_LEADER_IMPRESSIONS} views and every variant at least ${MIN_ARM_IMPRESSIONS}.`
  } else if (isConclusive && leader) {
    verdict = `${leader.arm.variantLabel} is the best with ${formatPercent(leader.winProbability, 0)} probability.`
  } else {
    verdict = `No clear winner yet: ${leader?.arm.variantLabel ?? 'the leader'} is ahead with ${formatPercent(leader?.winProbability ?? 0, 0)} probability.`
  }

  return { arms, totalImpressions, leader, isConclusive, verdict }
}

export const formatPercent = (value: number | null, digits = 1): string => (value === null ? '—' : `${(value * 100).toFixed(digits)}%`)

/** Дії над експериментом, доступні в його поточному статусі. */
export const availableActions = (status: ExperimentStatus, activeArms: number): Array<'start' | 'pause' | 'resume' | 'complete' | 'delete'> => {
  switch (status) {
    case 'draft':
      return activeArms >= 2 ? ['start', 'delete'] : ['delete']
    case 'running':
      return ['pause', 'complete']
    case 'paused':
      return activeArms >= 2 ? ['resume', 'complete'] : ['complete']
    default:
      return ['delete']
  }
}

/** Середній бал судді словами: для підпису на картці варіанта. */
export const describeScore = (averageScore: number): { tone: 'good' | 'fair' | 'poor'; label: string } => {
  if (averageScore >= 4) return { tone: 'good', label: 'Strong' }
  if (averageScore >= 3) return { tone: 'fair', label: 'Acceptable' }
  return { tone: 'poor', label: 'Weak' }
}

export const CRITERION_LABELS: Record<string, string> = {
  relevance: 'Relevance',
  brand_fit: 'Brand fit',
  clarity: 'Clarity',
  cta_strength: 'Call to action',
  originality: 'Originality',
  policy_safety: 'Policy safety'
}
