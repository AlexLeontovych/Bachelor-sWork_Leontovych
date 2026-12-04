// Алгоритми «багаторукого бандита» для вибору варіанта креативу.
//
// Файл не має залежностей і використовується двічі: edge-функція показу вибирає ним варіант
// для відвідувача, а застосунок моделює ним перебіг експерименту. Тож модель і бойовий вибір
// не можуть розійтися.

export type BanditAlgorithm = 'thompson_sampling' | 'epsilon_greedy' | 'ucb1'

export interface ArmStats {
  id: string
  /** Скільки разів варіант показали. */
  trials: number
  /** Скільки показів закінчилися цільовою дією (клік або конверсія). */
  successes: number
}

/** Джерело випадкових чисел у [0, 1). Підміняється в тестах і моделюванні. */
export type Random = () => number

export const DEFAULT_EPSILON = 0.1

/** Відтворюваний генератор (mulberry32): однакове зерно дає однакову послідовність. */
export const createSeededRandom = (seed: number): Random => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

const sampleNormal = (random: Random): number => {
  // перетворення Бокса — Мюллера; 1 - random() не дає нуля під логарифмом
  const u = 1 - random()
  const v = random()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

/** Вибірка з гамма-розподілу з параметром форми shape ≥ 1 (метод Марсальї — Цанга). */
const sampleGamma = (shape: number, random: Random): number => {
  const d = shape - 1 / 3
  const c = 1 / Math.sqrt(9 * d)
  for (;;) {
    let x = sampleNormal(random)
    let v = 1 + c * x
    while (v <= 0) {
      x = sampleNormal(random)
      v = 1 + c * x
    }
    v = v * v * v
    const u = 1 - random()
    if (Math.log(u) < 0.5 * x * x + d - d * v + d * Math.log(v)) {
      return d * v
    }
  }
}

/** Вибірка з бета-розподілу Beta(alpha, beta), alpha і beta ≥ 1. */
export const sampleBeta = (alpha: number, beta: number, random: Random = Math.random): number => {
  const x = sampleGamma(alpha, random)
  const y = sampleGamma(beta, random)
  return x / (x + y)
}

const successRate = (arm: ArmStats): number => (arm.trials > 0 ? arm.successes / arm.trials : 0)

const pickRandom = <T>(items: T[], random: Random): T => items[Math.min(Math.floor(random() * items.length), items.length - 1)]

/** Найкращі за оцінкою елементи; серед рівних вибір випадковий, щоб порядок рук не давав переваги. */
const argmax = (arms: ArmStats[], score: (arm: ArmStats) => number, random: Random): ArmStats => {
  let best: ArmStats[] = []
  let bestScore = -Infinity
  for (const arm of arms) {
    const value = score(arm)
    if (value > bestScore) {
      best = [arm]
      bestScore = value
    } else if (value === bestScore) {
      best.push(arm)
    }
  }
  return pickRandom(best, random)
}

/**
 * Вибирає варіант для наступного показу.
 *
 * - thompson_sampling: для кожної руки береться випадкове значення з її апостеріорного
 *   розподілу Beta(1 + успіхи, 1 + невдачі); показується рука з найбільшим значенням.
 * - epsilon_greedy: з імовірністю epsilon — випадкова рука, інакше — з найкращою часткою успіхів.
 * - ucb1: рука з найбільшою верхньою межею довірчого інтервалу; жодного разу не показані йдуть першими.
 *
 * @example
 * selectArm('thompson_sampling', [{ id: 'a', trials: 120, successes: 9 }, { id: 'b', trials: 80, successes: 11 }])
 */
export const selectArm = (
  algorithm: BanditAlgorithm,
  arms: ArmStats[],
  options: { epsilon?: number | null; random?: Random } = {}
): string => {
  if (arms.length === 0) {
    throw new Error('An experiment needs at least one active arm.')
  }
  const random = options.random ?? Math.random

  if (algorithm === 'epsilon_greedy') {
    const epsilon = options.epsilon ?? DEFAULT_EPSILON
    const untried = arms.filter((arm) => arm.trials === 0)
    if (untried.length > 0) return pickRandom(untried, random).id
    if (random() < epsilon) return pickRandom(arms, random).id
    return argmax(arms, successRate, random).id
  }

  if (algorithm === 'ucb1') {
    const untried = arms.filter((arm) => arm.trials === 0)
    if (untried.length > 0) return pickRandom(untried, random).id
    const total = arms.reduce((sum, arm) => sum + arm.trials, 0)
    return argmax(arms, (arm) => successRate(arm) + Math.sqrt((2 * Math.log(total)) / arm.trials), random).id
  }

  return argmax(arms, (arm) => sampleBeta(1 + arm.successes, 1 + Math.max(arm.trials - arm.successes, 0), random), random).id
}

/**
 * Імовірність того, що рука найкраща, за апостеріорними бета-розподілами (метод Монте-Карло).
 * Сума ймовірностей дорівнює 1.
 */
export const estimateWinProbabilities = (
  arms: ArmStats[],
  options: { samples?: number; random?: Random } = {}
): Record<string, number> => {
  const samples = options.samples ?? 4000
  const random = options.random ?? Math.random
  const wins: Record<string, number> = Object.fromEntries(arms.map((arm) => [arm.id, 0]))
  if (arms.length === 0) return wins

  for (let index = 0; index < samples; index += 1) {
    let bestId = arms[0].id
    let bestValue = -Infinity
    for (const arm of arms) {
      const value = sampleBeta(1 + arm.successes, 1 + Math.max(arm.trials - arm.successes, 0), random)
      if (value > bestValue) {
        bestValue = value
        bestId = arm.id
      }
    }
    wins[bestId] += 1
  }

  return Object.fromEntries(arms.map((arm) => [arm.id, wins[arm.id] / samples]))
}

export interface SimulationResult {
  arms: ArmStats[]
  /** Накопичений жаль після кожного з points рівновіддалених кроків: скільки успіхів недоотримано проти найкращої руки. */
  regret: number[]
  /** Частка показів, які дісталися найкращій руці. */
  bestArmShare: number
  totalSuccesses: number
}

/**
 * Моделює експеримент: відвідувачі приходять по одному, алгоритм вибирає руку,
 * успіх розігрується за справжньою часткою успіхів цієї руки.
 *
 * @example
 * simulateExperiment({ algorithm: 'ucb1', trueRates: { a: 0.02, b: 0.035 }, rounds: 5000, seed: 7 })
 */
export const simulateExperiment = (input: {
  algorithm: BanditAlgorithm | 'uniform'
  trueRates: Record<string, number>
  rounds: number
  epsilon?: number | null
  seed?: number
  points?: number
}): SimulationResult => {
  const random = createSeededRandom(input.seed ?? 1)
  const ids = Object.keys(input.trueRates)
  const arms: ArmStats[] = ids.map((id) => ({ id, trials: 0, successes: 0 }))
  const byId = new Map(arms.map((arm) => [arm.id, arm]))
  const bestRate = Math.max(...ids.map((id) => input.trueRates[id]), 0)
  const bestId = ids.find((id) => input.trueRates[id] === bestRate) ?? ids[0]
  const rounds = Math.max(Math.floor(input.rounds), 0)
  const step = Math.max(Math.floor(rounds / Math.max(input.points ?? 50, 1)), 1)

  const regret: number[] = []
  let cumulativeRegret = 0
  let totalSuccesses = 0

  for (let round = 1; round <= rounds; round += 1) {
    const chosenId =
      input.algorithm === 'uniform' ? pickRandom(ids, random) : selectArm(input.algorithm, arms, { epsilon: input.epsilon, random })
    const arm = byId.get(chosenId)!
    arm.trials += 1
    if (random() < input.trueRates[chosenId]) {
      arm.successes += 1
      totalSuccesses += 1
    }
    // жаль рахується за очікуванням, а не за розіграним результатом: так крива не шумить
    cumulativeRegret += bestRate - input.trueRates[chosenId]
    if (round % step === 0 || round === rounds) {
      regret.push(Number(cumulativeRegret.toFixed(4)))
    }
  }

  return {
    arms,
    regret,
    bestArmShare: rounds > 0 && bestId ? (byId.get(bestId)?.trials ?? 0) / rounds : 0,
    totalSuccesses
  }
}
