import { z } from 'zod'
import { supabase } from '../lib/supabase'
import { createLogger } from '../lib/logger'

const logger = createLogger({ scope: 'aiService' })

/** Коди помилок AI-шлюзу, які клієнт уміє пояснити користувачу. */
export type AiErrorCode =
  | 'unauthenticated'
  | 'invalid_request'
  | 'not_a_member'
  | 'subscription_inactive'
  | 'template_not_found'
  | 'brand_not_found'
  | 'variant_not_found'
  | 'model_not_found'
  | 'model_not_in_plan'
  | 'daily_limit_reached'
  | 'insufficient_credits'
  | 'provider_not_configured'
  | 'provider_rate_limited'
  | 'provider_unavailable'
  | 'provider_refused'
  | 'provider_error'
  | 'invalid_output'
  | 'internal_error'

const USER_MESSAGES: Record<AiErrorCode, string> = {
  unauthenticated: 'Sign in to use AI generation.',
  invalid_request: 'Fill in every field of the brief and try again.',
  not_a_member: 'You are not a member of this workspace.',
  subscription_inactive: 'The workspace subscription has ended. Renew the plan to generate.',
  template_not_found: 'This kind of generation is not available yet.',
  brand_not_found: 'The selected brand no longer exists. Choose another one.',
  variant_not_found: 'This variant no longer exists. Reload the campaign.',
  model_not_found: 'The selected model is no longer available. Choose another one.',
  model_not_in_plan: 'The selected model is not included in the workspace plan.',
  daily_limit_reached: 'The daily limit for free generations is reached. Try again tomorrow or use a paid model.',
  insufficient_credits: 'Not enough credits for this model. Top up credits or choose a free model.',
  provider_not_configured: 'AI generation is not configured on the server yet.',
  provider_rate_limited: 'The AI service is busy right now. Try again in a minute.',
  provider_unavailable: 'The AI service is temporarily unavailable. Try again in a minute.',
  provider_refused: 'The model declined this request. Rephrase the brief and try again.',
  provider_error: 'The AI service returned an error. Try again.',
  invalid_output: 'The model returned an unusable answer. Try again.',
  internal_error: 'Generation failed. Try again.'
}

export class AiGenerationError extends Error {
  readonly code: AiErrorCode

  constructor(code: AiErrorCode) {
    super(USER_MESSAGES[code])
    this.name = 'AiGenerationError'
    this.code = code
  }
}

const isAiErrorCode = (value: unknown): value is AiErrorCode =>
  typeof value === 'string' && value in USER_MESSAGES

const adCopyVariantSchema = z.object({
  headline: z.string(),
  body: z.string(),
  cta: z.string(),
  angle: z.string().optional()
})

const gatewayResponseSchema = z.object({
  jobId: z.string().uuid(),
  model: z.object({
    id: z.string().uuid(),
    provider: z.string(),
    code: z.string(),
    name: z.string(),
    tier: z.enum(['free', 'paid'])
  }),
  output: z.unknown(),
  brand: z
    .object({
      id: z.string().uuid(),
      name: z.string(),
      retrieval: z.enum(['vector', 'text', 'none']),
      chunksUsed: z.number().int().nonnegative()
    })
    .nullish(),
  evaluation: z
    .object({
      id: z.string().uuid(),
      summary: z.string().nullable(),
      averageScore: z.number(),
      scores: z.array(z.object({ criterion: z.string(), score: z.number().int(), comment: z.string().nullable() }))
    })
    .nullish(),
  creditsCharged: z.number().int().nonnegative(),
  creditBalance: z.number().int().nonnegative(),
  remainingToday: z.number().int().nonnegative().nullable()
})

export type AdCopyVariant = z.infer<typeof adCopyVariantSchema>

export interface AdCopyBrief {
  productName: string
  productDescription: string
  audience: string
  keyMessage: string
  tone: string
  language: string
  variantsCount: number
}

export interface GenerationMeta {
  jobId: string
  model: z.infer<typeof gatewayResponseSchema>['model']
  creditsCharged: number
  creditBalance: number
  /** Скільки безкоштовних запитів до цієї моделі залишилося сьогодні; null — без ліміту. */
  remainingToday: number | null
  /** Бренд, контекст якого додано в промпт, і скільки фрагментів бази знань знайдено. */
  brand: { id: string; name: string; retrieval: 'vector' | 'text' | 'none'; chunksUsed: number } | null
}

/** Дістає код помилки з відповіді edge-функції (тіло лежить у `error.context`). */
const readGatewayErrorCode = async (error: unknown): Promise<AiErrorCode> => {
  const context = (error as { context?: unknown } | null)?.context
  if (context instanceof Response) {
    try {
      const body = await context.clone().json()
      if (isAiErrorCode(body?.error)) {
        return body.error
      }
    } catch {
      // тіло не JSON — нижче повернемо загальний код
    }
  }
  return 'internal_error'
}

interface GatewayRequest {
  workspaceId: string
  templateCode: string
  variables: Record<string, string | number>
  modelId?: string | null
  projectId?: string | null
  campaignId?: string | null
  brandId?: string | null
  variantId?: string | null
}

const callGateway = async (request: GatewayRequest) => {
  const { data, error } = await supabase.functions.invoke('ai-gateway', { body: request })

  if (error) {
    const code = await readGatewayErrorCode(error)
    logger.warn('AI gateway rejected the request.', { code, templateCode: request.templateCode })
    throw new AiGenerationError(code)
  }

  const parsed = gatewayResponseSchema.safeParse(data)
  if (!parsed.success) {
    logger.error('AI gateway returned an unexpected response.', parsed.error)
    throw new AiGenerationError('invalid_output')
  }

  return parsed.data
}

/**
 * Генерує варіанти рекламного тексту для банера за брифом.
 *
 * @example
 * const { variants, meta } = await generateAdCopy({ workspaceId, brief })
 */
export const generateAdCopy = async (input: {
  workspaceId: string
  brief: AdCopyBrief
  modelId?: string | null
  projectId?: string | null
  campaignId?: string | null
  brandId?: string | null
}): Promise<{ variants: AdCopyVariant[]; meta: GenerationMeta }> => {
  const response = await callGateway({
    workspaceId: input.workspaceId,
    templateCode: 'ad_copy',
    variables: {
      product_name: input.brief.productName,
      product_description: input.brief.productDescription,
      audience: input.brief.audience,
      key_message: input.brief.keyMessage,
      tone: input.brief.tone,
      language: input.brief.language,
      variants_count: input.brief.variantsCount
    },
    modelId: input.modelId,
    projectId: input.projectId,
    campaignId: input.campaignId,
    brandId: input.brandId
  })

  const output = z.object({ variants: z.array(adCopyVariantSchema).min(1) }).safeParse(response.output)
  if (!output.success) {
    throw new AiGenerationError('invalid_output')
  }

  return {
    variants: output.data.variants,
    meta: {
      jobId: response.jobId,
      model: response.model,
      creditsCharged: response.creditsCharged,
      creditBalance: response.creditBalance,
      remainingToday: response.remainingToday,
      brand: response.brand ?? null
    }
  }
}

/**
 * Генерує варіанти тексту, персоналізовані під сегмент аудиторії.
 * Змінні готує buildPersonalizationVariables з кампанії, брифу та сегмента.
 *
 * @example
 * const { variants } = await generatePersonalizedCopy({ workspaceId, variables, campaignId, brandId })
 */
export const generatePersonalizedCopy = async (input: {
  workspaceId: string
  variables: Record<string, string | number>
  modelId?: string | null
  campaignId?: string | null
  brandId?: string | null
}): Promise<{ variants: AdCopyVariant[]; meta: GenerationMeta }> => {
  const response = await callGateway({
    workspaceId: input.workspaceId,
    templateCode: 'ad_copy_personalized',
    variables: input.variables,
    modelId: input.modelId,
    campaignId: input.campaignId,
    brandId: input.brandId
  })

  const output = z.object({ variants: z.array(adCopyVariantSchema).min(1) }).safeParse(response.output)
  if (!output.success) {
    throw new AiGenerationError('invalid_output')
  }

  return {
    variants: output.data.variants,
    meta: {
      jobId: response.jobId,
      model: response.model,
      creditsCharged: response.creditsCharged,
      creditBalance: response.creditBalance,
      remainingToday: response.remainingToday,
      brand: response.brand ?? null
    }
  }
}

/**
 * Просить модель скласти сцену реклами за описом: композицію, тексти, запити для пошуку фото
 * й анімацію. Повертає план як є — перевіряє і виправляє його normalizeScenePlan.
 *
 * @example
 * const { plan, meta } = await generateScene({ workspaceId, variables: buildSceneVariables(input) })
 */
export const generateScene = async (input: {
  workspaceId: string
  variables: Record<string, string | number>
  modelId?: string | null
  projectId?: string | null
  brandId?: string | null
}): Promise<{ plan: unknown; meta: GenerationMeta }> => {
  const response = await callGateway({
    workspaceId: input.workspaceId,
    templateCode: 'ad_scene',
    variables: input.variables,
    modelId: input.modelId,
    projectId: input.projectId,
    brandId: input.brandId
  })

  return {
    plan: response.output,
    meta: {
      jobId: response.jobId,
      model: response.model,
      creditsCharged: response.creditsCharged,
      creditBalance: response.creditBalance,
      remainingToday: response.remainingToday,
      brand: response.brand ?? null
    }
  }
}

export interface VariantEvaluation {
  id: string
  summary: string | null
  averageScore: number
  scores: Array<{ criterion: string; score: number; comment: string | null }>
}

/**
 * Просить модель-суддю оцінити збережений варіант креативу.
 * Текст варіанта, бриф і сегмент шлюз бере з бази сам, тому передається лише ідентифікатор.
 *
 * @example
 * const evaluation = await judgeVariant({ workspaceId, variantId })
 */
export const judgeVariant = async (input: {
  workspaceId: string
  variantId: string
  modelId?: string | null
}): Promise<VariantEvaluation> => {
  const response = await callGateway({
    workspaceId: input.workspaceId,
    templateCode: 'ad_copy_critique',
    variables: {},
    modelId: input.modelId,
    variantId: input.variantId
  })

  const evaluation = response.evaluation
  if (!evaluation) {
    throw new AiGenerationError('invalid_output')
  }
  return {
    id: evaluation.id,
    summary: evaluation.summary ?? null,
    averageScore: evaluation.averageScore,
    scores: evaluation.scores.map((item) => ({ criterion: item.criterion, score: item.score, comment: item.comment ?? null }))
  }
}

/** Текстові моделі, доступні простору на його плані, з добовими лімітами. */
export const getWorkspaceTextModels = async (workspaceId: string) => {
  const { data: subscription, error: subscriptionError } = await supabase
    .from('subscriptions')
    .select('plan_code, period_end')
    .eq('workspace_id', workspaceId)
    .eq('status', 'active')
    .maybeSingle()

  if (subscriptionError) {
    logger.error('Failed to load the workspace subscription.', subscriptionError)
    throw new Error('Unable to load the workspace plan.')
  }
  if (!subscription) {
    return []
  }

  const { data, error } = await supabase
    .from('plan_model_access')
    .select('daily_request_limit, model:ai_models!inner(id, provider_code, code, name, modality, tier, credits_per_request, sort_order)')
    .eq('plan_code', subscription.plan_code)

  if (error) {
    logger.error('Failed to load the plan models.', error)
    throw new Error('Unable to load the AI models.')
  }

  return (data ?? [])
    .map((row) => {
      const model = row.model as unknown as {
        id: string
        provider_code: string
        code: string
        name: string
        modality: string
        tier: 'free' | 'paid'
        credits_per_request: number
        sort_order: number
      }
      return {
        id: model.id,
        provider: model.provider_code,
        code: model.code,
        name: model.name,
        modality: model.modality,
        tier: model.tier,
        creditsPerRequest: model.credits_per_request,
        sortOrder: model.sort_order,
        dailyRequestLimit: row.daily_request_limit as number | null
      }
    })
    .filter((model) => model.modality === 'text')
    .sort((a, b) => (a.tier === b.tier ? a.sortOrder - b.sortOrder : a.tier === 'free' ? -1 : 1))
}
