import { describeObjective, describeSegmentProfile, languageForLocale } from './campaignPrompt.ts'
import { GatewayError } from './errors.ts'
import { stripBlockTags } from './prompt.ts'

/** Критерії оцінки — ті самі, що дозволяє таблиця evaluation_scores. */
export const CRITIQUE_CRITERIA = ['relevance', 'brand_fit', 'clarity', 'cta_strength', 'originality', 'policy_safety'] as const

export type CritiqueCriterion = (typeof CRITIQUE_CRITERIA)[number]

export interface CritiqueScore {
  criterion: CritiqueCriterion
  score: number
  comment: string | null
}

export interface Critique {
  scores: CritiqueScore[]
  summary: string | null
  averageScore: number
}

export interface CritiqueContext {
  variant: { headline: string | null; body_text: string | null; call_to_action: string | null }
  campaign: { name: string; objective: string; product_name: string | null; product_description: string | null }
  brief: { key_message: string; call_to_action: string | null; mandatory_elements: string | null; restrictions: string | null } | null
  segment: {
    name: string
    description: string | null
    age_min: number | null
    age_max: number | null
    locale: string | null
    interests: string[] | null
    pain_points: string | null
  } | null
}

const clip = (value: string, limit: number) => (value.length > limit ? value.slice(0, limit) : value)
const orDefault = (value: string | null | undefined, fallback: string) => (value?.trim() ? value.trim() : fallback)

// Текст варіанта стоїть у промпті між <copy> і </copy>. Автор варіанта не повинен мати змоги
// закрити цей блок і дописати судді власні вказівки.
const copyText = (value: string | null | undefined) => orDefault(stripBlockTags(value ?? '', ['copy']), '(empty)')

/**
 * Змінні шаблону оцінки. Їх збирає шлюз із бази за ідентифікатором варіанта,
 * тому клієнт не може підсунути судді інший текст, ніж збережений.
 */
export const buildCritiqueVariables = (context: CritiqueContext): Record<string, string> => {
  const { variant, campaign, brief, segment } = context

  if (!variant.headline?.trim() && !variant.body_text?.trim()) {
    throw new GatewayError('invalid_request', 'The variant has no copy to evaluate.')
  }

  return {
    product_name: clip(orDefault(campaign.product_name, campaign.name), 200),
    product_description: clip(orDefault(campaign.product_description, 'not specified'), 1500),
    objective: describeObjective(campaign.objective),
    key_message: clip(orDefault(brief?.key_message, 'not specified'), 2000),
    call_to_action: clip(orDefault(brief?.call_to_action, 'not specified'), 200),
    mandatory_elements: clip(orDefault(brief?.mandatory_elements, 'nothing specific'), 1000),
    restrictions: clip(orDefault(brief?.restrictions, 'none'), 1000),
    segment_name: clip(orDefault(segment?.name, 'general audience'), 120),
    segment_profile: clip(
      segment
        ? describeSegmentProfile({
            description: segment.description,
            ageMin: segment.age_min,
            ageMax: segment.age_max,
            interests: segment.interests ?? [],
            painPoints: segment.pain_points
          })
        : 'No segment: judge the copy for a general audience.',
      2500
    ),
    language: languageForLocale(segment?.locale),
    headline: clip(copyText(variant.headline), 300),
    body: clip(copyText(variant.body_text), 600),
    cta: clip(copyText(variant.call_to_action), 200)
  }
}

/**
 * Перевіряє відповідь судді: кожен критерій рівно один раз, бал — ціле від 1 до 5.
 * Неповну або суперечливу оцінку не зберігаємо зовсім.
 */
export const normalizeCritique = (output: unknown): Critique => {
  const record = (output ?? {}) as { scores?: unknown; summary?: unknown }
  if (!Array.isArray(record.scores)) {
    throw new GatewayError('invalid_output', 'The judge did not return scores.')
  }

  const byCriterion = new Map<CritiqueCriterion, CritiqueScore>()
  for (const item of record.scores as Array<Record<string, unknown>>) {
    const criterion = String(item?.criterion ?? '').trim().toLowerCase() as CritiqueCriterion
    if (!CRITIQUE_CRITERIA.includes(criterion)) {
      throw new GatewayError('invalid_output', `The judge used an unknown criterion "${String(item?.criterion).slice(0, 40)}".`)
    }
    if (byCriterion.has(criterion)) {
      throw new GatewayError('invalid_output', `The judge scored "${criterion}" twice.`)
    }
    const score = item?.score
    if (typeof score !== 'number' || !Number.isInteger(score) || score < 1 || score > 5) {
      throw new GatewayError('invalid_output', `The score for "${criterion}" must be a whole number from 1 to 5.`)
    }
    const comment = typeof item?.comment === 'string' && item.comment.trim() ? clip(item.comment.trim(), 400) : null
    byCriterion.set(criterion, { criterion, score, comment })
  }

  const missing = CRITIQUE_CRITERIA.filter((criterion) => !byCriterion.has(criterion))
  if (missing.length > 0) {
    throw new GatewayError('invalid_output', `The judge did not score: ${missing.join(', ')}.`)
  }

  const scores = CRITIQUE_CRITERIA.map((criterion) => byCriterion.get(criterion)!)
  const averageScore = Number((scores.reduce((sum, item) => sum + item.score, 0) / scores.length).toFixed(2))
  const summary = typeof record.summary === 'string' && record.summary.trim() ? clip(record.summary.trim(), 800) : null

  return { scores, summary, averageScore }
}
