import {
  DEFAULT_LANGUAGE,
  OBJECTIVE_GOALS,
  SEGMENT_LOCALES,
  describeAgeRange,
  describeObjective,
  describeSegmentProfile as describeProfile,
  languageForLocale
} from '../../../supabase/functions/_shared/ai/campaignPrompt'

// Опис сегмента й цілі для промптів спільний із шлюзом: суддя бачить сегмент так само, як генератор.
export { DEFAULT_LANGUAGE, SEGMENT_LOCALES, describeAgeRange, languageForLocale }

export type CampaignObjective = 'awareness' | 'traffic' | 'conversion' | 'retention'
export type CampaignStatus = 'draft' | 'active' | 'paused' | 'completed' | 'archived'
export type VariantStatus = 'draft' | 'review' | 'approved' | 'rejected' | 'archived'

export interface AudienceSegment {
  id: string
  name: string
  description: string | null
  ageMin: number | null
  ageMax: number | null
  locale: string | null
  interests: string[]
  painPoints: string | null
  preferredTone: string | null
}

export interface SegmentDraft {
  name: string
  description: string
  ageMin: string
  ageMax: string
  locale: string
  interests: string
  painPoints: string
  preferredTone: string
}

export interface Campaign {
  id: string
  workspaceId: string
  brandId: string | null
  name: string
  objective: CampaignObjective
  productName: string | null
  productDescription: string | null
  landingUrl: string | null
  status: CampaignStatus
  startsOn: string | null
  endsOn: string | null
}

export interface CreativeBrief {
  id: string
  title: string
  screenFormat: 'landscape' | 'portrait'
  keyMessage: string
  callToAction: string | null
  mandatoryElements: string | null
  restrictions: string | null
  variantsRequested: number
}

export interface CreativeVariant {
  id: string
  briefId: string | null
  segmentId: string | null
  projectId: string | null
  generationJobId: string | null
  label: string
  headline: string | null
  bodyText: string | null
  callToAction: string | null
  status: VariantStatus
  createdAt: string
}

const OBJECTIVE_ORDER: CampaignObjective[] = ['awareness', 'traffic', 'conversion', 'retention']

export const CAMPAIGN_OBJECTIVES: Array<{ value: CampaignObjective; label: string; goal: string }> = OBJECTIVE_ORDER.map((value) => ({
  value,
  label: OBJECTIVE_GOALS[value].label,
  goal: OBJECTIVE_GOALS[value].goal
}))

export const CAMPAIGN_STATUSES: Array<{ value: CampaignStatus; label: string }> = [
  { value: 'draft', label: 'Draft' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
  { value: 'archived', label: 'Archived' }
]

export const VARIANT_STATUS_LABELS: Record<VariantStatus, string> = {
  draft: 'Draft',
  review: 'In review',
  approved: 'Approved',
  rejected: 'Rejected',
  archived: 'Archived'
}

export const DEFAULT_TONE = 'Friendly'
const MAX_INTERESTS = 12
const MAX_INTEREST_LENGTH = 40

export const EMPTY_SEGMENT_DRAFT: SegmentDraft = {
  name: '',
  description: '',
  ageMin: '',
  ageMax: '',
  locale: '',
  interests: '',
  painPoints: '',
  preferredTone: ''
}

export const toSegmentDraft = (segment: AudienceSegment): SegmentDraft => ({
  name: segment.name,
  description: segment.description ?? '',
  ageMin: segment.ageMin === null ? '' : String(segment.ageMin),
  ageMax: segment.ageMax === null ? '' : String(segment.ageMax),
  locale: segment.locale ?? '',
  interests: segment.interests.join(', '),
  painPoints: segment.painPoints ?? '',
  preferredTone: segment.preferredTone ?? ''
})

/**
 * Розбирає інтереси, введені через кому: без порожніх, без повторів незалежно від регістру.
 *
 * @example
 * parseInterests('Coffee, study,  coffee') // ['Coffee', 'study']
 */
export const parseInterests = (text: string): string[] => {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of text.split(/[,;\n]/)) {
    const value = part.trim().slice(0, MAX_INTEREST_LENGTH)
    const key = value.toLowerCase()
    if (!value || seen.has(key)) continue
    seen.add(key)
    result.push(value)
    if (result.length === MAX_INTERESTS) break
  }
  return result
}

const parseAge = (value: string): number | null | 'invalid' => {
  const trimmed = value.trim()
  if (!trimmed) return null
  const age = Number(trimmed)
  return Number.isInteger(age) && age >= 13 && age <= 100 ? age : 'invalid'
}

/** Перевіряє чернетку сегмента. Повертає текст помилки або null, якщо все гаразд. */
export const validateSegmentDraft = (draft: SegmentDraft): string | null => {
  if (!draft.name.trim()) return 'Give the segment a name.'
  const ageMin = parseAge(draft.ageMin)
  const ageMax = parseAge(draft.ageMax)
  if (ageMin === 'invalid' || ageMax === 'invalid') return 'Age must be a whole number from 13 to 100.'
  if (ageMin !== null && ageMax !== null && ageMax < ageMin) return 'The upper age cannot be below the lower one.'
  return null
}

/** Значення чернетки у вигляді, який зберігає база. Викликати після validateSegmentDraft. */
export const segmentDraftToValues = (draft: SegmentDraft) => {
  const ageMin = parseAge(draft.ageMin)
  const ageMax = parseAge(draft.ageMax)
  return {
    name: draft.name.trim(),
    description: draft.description.trim() || null,
    ageMin: ageMin === 'invalid' ? null : ageMin,
    ageMax: ageMax === 'invalid' ? null : ageMax,
    locale: draft.locale || null,
    interests: parseInterests(draft.interests),
    painPoints: draft.painPoints.trim() || null,
    preferredTone: draft.preferredTone.trim() || null
  }
}

/** Короткий підпис сегмента для списків: вік, мова, перші інтереси. */
export const summarizeSegment = (segment: AudienceSegment): string => {
  const parts = [
    describeAgeRange(segment.ageMin, segment.ageMax),
    segment.locale ? languageForLocale(segment.locale) : null,
    segment.interests.slice(0, 3).join(', ') || null
  ].filter(Boolean)
  return parts.length > 0 ? parts.join(' · ') : 'No profile details yet'
}

/** Профіль сегмента текстом для промпту. Порожні поля пропускаються. */
export const describeSegmentProfile = (segment: AudienceSegment): string => describeProfile(segment)

const clip = (value: string, limit: number) => (value.length > limit ? value.slice(0, limit) : value)

/**
 * Змінні шаблону ad_copy_personalized для пари «кампанія + сегмент».
 * Шлюз вимагає всі змінні непорожніми, тому для незаповнених полів підставляється нейтральний текст.
 */
export const buildPersonalizationVariables = (input: {
  campaign: Pick<Campaign, 'name' | 'objective' | 'productName' | 'productDescription'>
  brief: Pick<CreativeBrief, 'keyMessage' | 'callToAction' | 'mandatoryElements' | 'restrictions' | 'variantsRequested'>
  segment: AudienceSegment
}): Record<string, string | number> => {
  const { campaign, brief, segment } = input

  return {
    product_name: clip(campaign.productName?.trim() || campaign.name.trim(), 200),
    product_description: clip(campaign.productDescription?.trim() || 'not specified', 1500),
    objective: describeObjective(campaign.objective),
    key_message: clip(brief.keyMessage.trim(), 2000),
    call_to_action: clip(brief.callToAction?.trim() || 'choose a fitting one', 200),
    mandatory_elements: clip(brief.mandatoryElements?.trim() || 'nothing specific', 1000),
    restrictions: clip(brief.restrictions?.trim() || 'none', 1000),
    segment_name: clip(segment.name.trim(), 120),
    segment_profile: clip(describeSegmentProfile(segment), 2500),
    tone: clip(segment.preferredTone?.trim() || DEFAULT_TONE, 200),
    language: languageForLocale(segment.locale),
    variants_count: Math.min(Math.max(brief.variantsRequested, 1), 10)
  }
}

/**
 * Назви для нових варіантів сегмента: «Students 1», «Students 2»…
 * Нумерація продовжується після вже наявних назв цього сегмента.
 */
export const nextVariantLabels = (segmentName: string, count: number, existingLabels: string[]): string[] => {
  const base = segmentName.trim().slice(0, 100) || 'Variant'
  const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`)
  const highest = existingLabels.reduce((max, label) => {
    const match = label.match(pattern)
    return match ? Math.max(max, Number(match[1])) : max
  }, 0)
  return Array.from({ length: Math.max(count, 0) }, (_, index) => `${base} ${highest + index + 1}`)
}

export interface SegmentVariants {
  segment: AudienceSegment
  variants: CreativeVariant[]
}

/**
 * Варіанти кампанії, розкладені за її сегментами в порядку сегментів.
 * Варіанти без сегмента або з сегментом, знятим із кампанії, повертаються окремо.
 */
export const groupVariantsBySegment = (
  segments: AudienceSegment[],
  variants: CreativeVariant[]
): { groups: SegmentVariants[]; unassigned: CreativeVariant[] } => {
  const bySegment = new Map<string, CreativeVariant[]>(segments.map((segment) => [segment.id, []]))
  const unassigned: CreativeVariant[] = []

  for (const variant of variants) {
    const bucket = variant.segmentId ? bySegment.get(variant.segmentId) : undefined
    if (bucket) bucket.push(variant)
    else unassigned.push(variant)
  }

  return { groups: segments.map((segment) => ({ segment, variants: bySegment.get(segment.id) ?? [] })), unassigned }
}

/** Скільки сегментів кампанії вже мають варіанти і скільки — затверджений варіант. */
export const summarizeCoverage = (segments: AudienceSegment[], variants: CreativeVariant[]) => {
  const { groups } = groupVariantsBySegment(segments, variants)
  return {
    segments: segments.length,
    withVariants: groups.filter((group) => group.variants.length > 0).length,
    withApproved: groups.filter((group) => group.variants.some((variant) => variant.status === 'approved')).length
  }
}

/** Проста анімація появи для трьох текстових шарів варіанта. */
export const buildVariantEntranceCode = (layers: Array<{ elementId?: string }>): string =>
  layers
    .filter((layer) => typeof layer.elementId === 'string' && layer.elementId.length > 0)
    .map((layer, index) => `.fromTo('#${layer.elementId}',{opacity:0,y:30},{opacity:1,y:0,duration:0.6}${index === 0 ? '' : ",'-=0.3'"})`)
    .join('\n')
    .concat('\n')
