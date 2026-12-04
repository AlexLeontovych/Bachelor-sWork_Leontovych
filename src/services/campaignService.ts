import { supabase } from '../lib/supabase'
import { createLogger } from '../lib/logger'
import { generatePersonalizedCopy, type GenerationMeta, type VariantEvaluation } from './aiService'
import {
  buildPersonalizationVariables,
  nextVariantLabels,
  type AudienceSegment,
  type Campaign,
  type CampaignObjective,
  type CampaignStatus,
  type CreativeBrief,
  type CreativeVariant,
  type VariantStatus
} from '../features/campaigns/campaignModel'

const logger = createLogger({ scope: 'campaignService' })

export interface CampaignSummary {
  id: string
  name: string
  objective: CampaignObjective
  status: CampaignStatus
}

export interface CampaignDetails {
  campaign: Campaign
  segmentIds: string[]
  brief: CreativeBrief | null
  variants: CreativeVariant[]
  /** Остання оцінка судді для кожного варіанта, за ідентифікатором варіанта. */
  evaluations: Record<string, VariantEvaluation>
}

export interface CampaignInput {
  name: string
  objective: CampaignObjective
  status: CampaignStatus
  brandId: string | null
  productName: string
  productDescription: string
  landingUrl: string
  startsOn: string
  endsOn: string
}

export interface BriefInput {
  title: string
  screenFormat: 'landscape' | 'portrait'
  keyMessage: string
  callToAction: string
  mandatoryElements: string
  restrictions: string
  variantsRequested: number
}

type SegmentValues = Omit<AudienceSegment, 'id'>

const CAMPAIGN_ERRORS: Record<string, string> = {
  campaigns_name_not_blank: 'Give the campaign a name of up to 160 characters.',
  campaigns_dates_check: 'The campaign cannot end before it starts.',
  audience_segments_workspace_name_key: 'A segment with this name already exists in the workspace.',
  audience_segments_name_not_blank: 'Give the segment a name of up to 120 characters.',
  audience_segments_age_check: 'Age must be from 13 to 100, and the upper age cannot be below the lower one.',
  creative_briefs_title_not_blank: 'Give the brief a title of up to 160 characters.',
  creative_briefs_key_message_not_blank: 'Write the key message of the brief (up to 2 000 characters).',
  creative_briefs_variants_check: 'Ask for 1 to 10 variants.'
}

const toMessage = (error: { message?: string } | null, fallback: string) => {
  const message = error?.message ?? ''
  return Object.entries(CAMPAIGN_ERRORS).find(([key]) => message.includes(key))?.[1] ?? fallback
}

const emptyToNull = (value: string) => {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

const SEGMENT_COLUMNS = 'id, name, description, age_min, age_max, locale, interests, pain_points, preferred_tone'
const VARIANT_COLUMNS = 'id, brief_id, segment_id, project_id, generation_job_id, label, headline, body_text, call_to_action, status, created_at'

type SegmentRow = {
  id: string
  name: string
  description: string | null
  age_min: number | null
  age_max: number | null
  locale: string | null
  interests: string[] | null
  pain_points: string | null
  preferred_tone: string | null
}

type VariantRow = {
  id: string
  brief_id: string | null
  segment_id: string | null
  project_id: string | null
  generation_job_id: string | null
  label: string
  headline: string | null
  body_text: string | null
  call_to_action: string | null
  status: VariantStatus
  created_at: string
}

const toSegment = (row: SegmentRow): AudienceSegment => ({
  id: row.id,
  name: row.name,
  description: row.description,
  ageMin: row.age_min,
  ageMax: row.age_max,
  locale: row.locale,
  interests: row.interests ?? [],
  painPoints: row.pain_points,
  preferredTone: row.preferred_tone
})

const toVariant = (row: VariantRow): CreativeVariant => ({
  id: row.id,
  briefId: row.brief_id,
  segmentId: row.segment_id,
  projectId: row.project_id,
  generationJobId: row.generation_job_id,
  label: row.label,
  headline: row.headline,
  bodyText: row.body_text,
  callToAction: row.call_to_action,
  status: row.status,
  createdAt: row.created_at
})

// ---------------------------------------------------------------------------
// Сегменти аудиторії
// ---------------------------------------------------------------------------

export const listSegments = async (workspaceId: string): Promise<AudienceSegment[]> => {
  const { data, error } = await supabase.from('audience_segments').select(SEGMENT_COLUMNS).eq('workspace_id', workspaceId).order('name')

  if (error) {
    logger.error('Failed to load audience segments.', error)
    throw new Error('Unable to load audience segments.')
  }
  return ((data ?? []) as SegmentRow[]).map(toSegment)
}

/** Створює сегмент або оновлює наявний, якщо передано його ідентифікатор. */
export const saveSegment = async (workspaceId: string, values: SegmentValues, segmentId?: string | null): Promise<AudienceSegment> => {
  const row = {
    name: values.name,
    description: values.description,
    age_min: values.ageMin,
    age_max: values.ageMax,
    locale: values.locale,
    interests: values.interests,
    pain_points: values.painPoints,
    preferred_tone: values.preferredTone
  }

  const query = segmentId
    ? supabase.from('audience_segments').update(row).eq('id', segmentId)
    : supabase.from('audience_segments').insert({ ...row, workspace_id: workspaceId })
  const { data, error } = await query.select(SEGMENT_COLUMNS).single()

  if (error) {
    logger.warn('Audience segment was not saved.', error)
    throw new Error(toMessage(error, 'Unable to save the segment.'))
  }
  return toSegment(data as SegmentRow)
}

export const deleteSegment = async (segmentId: string): Promise<void> => {
  const { error } = await supabase.from('audience_segments').delete().eq('id', segmentId)
  if (error) {
    logger.warn('Audience segment was not deleted.', error)
    throw new Error('Unable to delete the segment.')
  }
}

// ---------------------------------------------------------------------------
// Кампанії
// ---------------------------------------------------------------------------

export const listCampaigns = async (workspaceId: string): Promise<CampaignSummary[]> => {
  const { data, error } = await supabase
    .from('campaigns')
    .select('id, name, objective, status')
    .eq('workspace_id', workspaceId)
    .order('created_at', { ascending: false })

  if (error) {
    logger.error('Failed to load campaigns.', error)
    throw new Error('Unable to load campaigns.')
  }
  return (data ?? []) as CampaignSummary[]
}

export const createCampaign = async (workspaceId: string, name: string): Promise<string> => {
  const { data, error } = await supabase.from('campaigns').insert({ workspace_id: workspaceId, name: name.trim() }).select('id').single()

  if (error) {
    logger.warn('Campaign was not created.', error)
    throw new Error(toMessage(error, 'Unable to create the campaign.'))
  }
  return data.id
}

/** Кампанія з її сегментами, останнім брифом і варіантами. */
export const getCampaign = async (campaignId: string): Promise<CampaignDetails> => {
  const [campaignResult, segmentsResult, briefResult, variantsResult] = await Promise.all([
    supabase
      .from('campaigns')
      .select('id, workspace_id, brand_id, name, objective, product_name, product_description, landing_url, status, starts_on, ends_on')
      .eq('id', campaignId)
      .single(),
    supabase.from('campaign_segments').select('segment_id').eq('campaign_id', campaignId),
    supabase
      .from('creative_briefs')
      .select('id, title, screen_format, key_message, call_to_action, mandatory_elements, restrictions, variants_requested')
      .eq('campaign_id', campaignId)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from('creative_variants').select(VARIANT_COLUMNS).eq('campaign_id', campaignId).order('created_at').order('label')
  ])

  const failed = [campaignResult, segmentsResult, briefResult, variantsResult].find((result) => result.error)
  if (failed?.error || !campaignResult.data) {
    logger.error('Failed to load the campaign.', failed?.error)
    throw new Error('Unable to load the campaign.')
  }

  const variantIds = ((variantsResult.data ?? []) as VariantRow[]).map((variant) => variant.id)
  const evaluations: Record<string, VariantEvaluation> = {}
  if (variantIds.length > 0) {
    const { data: evaluationRows, error: evaluationError } = await supabase
      .from('creative_evaluations')
      .select('id, variant_id, summary, created_at, evaluation_scores(criterion, score, comment)')
      .in('variant_id', variantIds)
      .eq('evaluator_type', 'llm_judge')
      .order('created_at', { ascending: false })

    if (evaluationError) {
      // без оцінок кампанія лишається робочою
      logger.warn('Failed to load variant evaluations.', evaluationError)
    }
    for (const row of evaluationRows ?? []) {
      const scores = (row.evaluation_scores ?? []) as Array<{ criterion: string; score: number; comment: string | null }>
      // рядки впорядковані від найновішої, тому перша оцінка варіанта — актуальна
      if (evaluations[row.variant_id] || scores.length === 0) continue
      evaluations[row.variant_id] = {
        id: row.id,
        summary: row.summary,
        averageScore: Number((scores.reduce((sum, item) => sum + item.score, 0) / scores.length).toFixed(2)),
        scores
      }
    }
  }

  const row = campaignResult.data
  const brief = briefResult.data
  return {
    evaluations,
    campaign: {
      id: row.id,
      workspaceId: row.workspace_id,
      brandId: row.brand_id,
      name: row.name,
      objective: row.objective,
      productName: row.product_name,
      productDescription: row.product_description,
      landingUrl: row.landing_url,
      status: row.status,
      startsOn: row.starts_on,
      endsOn: row.ends_on
    },
    segmentIds: (segmentsResult.data ?? []).map((item) => item.segment_id as string),
    brief: brief
      ? {
          id: brief.id,
          title: brief.title,
          screenFormat: brief.screen_format,
          keyMessage: brief.key_message,
          callToAction: brief.call_to_action,
          mandatoryElements: brief.mandatory_elements,
          restrictions: brief.restrictions,
          variantsRequested: brief.variants_requested
        }
      : null,
    variants: ((variantsResult.data ?? []) as VariantRow[]).map(toVariant)
  }
}

export const saveCampaign = async (campaignId: string, input: CampaignInput): Promise<void> => {
  const { error } = await supabase
    .from('campaigns')
    .update({
      name: input.name.trim(),
      objective: input.objective,
      status: input.status,
      brand_id: input.brandId,
      product_name: emptyToNull(input.productName),
      product_description: emptyToNull(input.productDescription),
      landing_url: emptyToNull(input.landingUrl),
      starts_on: input.startsOn || null,
      ends_on: input.endsOn || null
    })
    .eq('id', campaignId)

  if (error) {
    logger.warn('Campaign was not saved.', error)
    throw new Error(toMessage(error, 'Unable to save the campaign.'))
  }
}

export const deleteCampaign = async (campaignId: string): Promise<void> => {
  const { error } = await supabase.from('campaigns').delete().eq('id', campaignId)
  if (error) {
    logger.warn('Campaign was not deleted.', error)
    throw new Error('Unable to delete the campaign.')
  }
}

/** Додає сегмент до кампанії або знімає його. */
export const setCampaignSegment = async (campaign: Pick<Campaign, 'id' | 'workspaceId'>, segmentId: string, isTargeted: boolean): Promise<void> => {
  const { error } = isTargeted
    ? await supabase
        .from('campaign_segments')
        .upsert({ campaign_id: campaign.id, segment_id: segmentId, workspace_id: campaign.workspaceId }, { onConflict: 'campaign_id,segment_id', ignoreDuplicates: true })
    : await supabase.from('campaign_segments').delete().eq('campaign_id', campaign.id).eq('segment_id', segmentId)

  if (error) {
    logger.warn('Campaign audience was not updated.', error)
    throw new Error('Unable to update the campaign audience.')
  }
}

/** Зберігає бриф кампанії: оновлює наявний або створює перший. Повертає ідентифікатор брифу. */
export const saveBrief = async (campaignId: string, briefId: string | null, input: BriefInput): Promise<string> => {
  const row = {
    title: input.title.trim(),
    screen_format: input.screenFormat,
    key_message: input.keyMessage.trim(),
    call_to_action: emptyToNull(input.callToAction),
    mandatory_elements: emptyToNull(input.mandatoryElements),
    restrictions: emptyToNull(input.restrictions),
    variants_requested: input.variantsRequested
  }

  const query = briefId
    ? supabase.from('creative_briefs').update(row).eq('id', briefId)
    : supabase.from('creative_briefs').insert({ ...row, campaign_id: campaignId })
  const { data, error } = await query.select('id').single()

  if (error) {
    logger.warn('Brief was not saved.', error)
    throw new Error(toMessage(error, 'Unable to save the brief.'))
  }
  return data.id
}

// ---------------------------------------------------------------------------
// Варіанти креативів
// ---------------------------------------------------------------------------

/**
 * Генерує тексти для одного сегмента кампанії та зберігає їх як варіанти-чернетки.
 * Помилки шлюзу (AiGenerationError) передаються далі без змін: у них уже є текст для користувача.
 */
export const generateSegmentVariants = async (input: {
  campaign: Campaign
  brief: CreativeBrief
  segment: AudienceSegment
  existingLabels: string[]
  modelId?: string | null
}): Promise<{ variants: CreativeVariant[]; meta: GenerationMeta }> => {
  const { campaign, brief, segment } = input

  const { variants: generated, meta } = await generatePersonalizedCopy({
    workspaceId: campaign.workspaceId,
    variables: buildPersonalizationVariables({ campaign, brief, segment }),
    modelId: input.modelId,
    campaignId: campaign.id,
    brandId: campaign.brandId
  })

  const labels = nextVariantLabels(segment.name, generated.length, input.existingLabels)
  const { data, error } = await supabase
    .from('creative_variants')
    .insert(
      generated.map((variant, index) => ({
        campaign_id: campaign.id,
        brief_id: brief.id,
        segment_id: segment.id,
        generation_job_id: meta.jobId,
        label: labels[index],
        headline: variant.headline,
        body_text: variant.body,
        call_to_action: variant.cta
      }))
    )
    .select(VARIANT_COLUMNS)

  if (error) {
    logger.error('Generated variants were not saved.', error)
    throw new Error('The copy was generated, but saving the variants failed. Generate again.')
  }
  return { variants: ((data ?? []) as VariantRow[]).map(toVariant), meta }
}

export const updateVariant = async (
  variantId: string,
  patch: Partial<{ status: VariantStatus; headline: string; bodyText: string; callToAction: string; projectId: string | null }>
): Promise<void> => {
  const row: Record<string, unknown> = {}
  if (patch.status !== undefined) row.status = patch.status
  if (patch.headline !== undefined) row.headline = patch.headline
  if (patch.bodyText !== undefined) row.body_text = patch.bodyText
  if (patch.callToAction !== undefined) row.call_to_action = patch.callToAction
  if (patch.projectId !== undefined) row.project_id = patch.projectId

  const { error } = await supabase.from('creative_variants').update(row).eq('id', variantId)
  if (error) {
    logger.warn('Variant was not updated.', error)
    throw new Error('Unable to update the variant.')
  }
}

export const deleteVariant = async (variantId: string): Promise<void> => {
  const { error } = await supabase.from('creative_variants').delete().eq('id', variantId)
  if (error) {
    logger.warn('Variant was not deleted.', error)
    throw new Error('Unable to delete the variant.')
  }
}
