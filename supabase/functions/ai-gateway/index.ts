// AI-шлюз: єдина точка, через яку застосунок звертається до мовних моделей.
//
// Клієнт передає код шаблону промпту та змінні. Шлюз перевіряє членство у просторі,
// підписку, доступ плану до моделі, добовий ліміт і залишок кредитів, записує завдання
// в generation_jobs, викликає провайдера і списує кредити за платну модель.
// Якщо в запиті вказано бренд, перед промптом додається його контекст: тон комунікації
// та фрагменти бази знань, найближчі до брифу (пошук за змістом, запасний — за словами).
// Для шаблонів оцінки (purpose = critique) змінні збирає сам шлюз за ідентифікатором варіанта,
// а бали судді зберігає в creative_evaluations та evaluation_scores.
// Ключі провайдерів лежать у секретах функції і до клієнта не потрапляють.
import { z } from 'npm:zod@4.3.6'
import {
  BRAND_CONTEXT_SYSTEM_NOTE,
  MAX_CONTEXT_CHUNKS,
  MIN_VECTOR_SIMILARITY,
  buildBrandContext,
  buildRetrievalQuery,
  prependBrandContext,
  type RetrievalMode,
  type RetrievedChunk
} from '../_shared/ai/brandContext.ts'
import { buildCritiqueVariables, normalizeCritique, type Critique, type CritiqueContext } from '../_shared/ai/critique.ts'
import { createGeminiEmbedder, toVectorLiteral } from '../_shared/ai/embeddings.ts'
import { GatewayError } from '../_shared/ai/errors.ts'
import {
  checkModelAllowance,
  assertActiveSubscription,
  remainingRequestsToday,
  selectModelCandidates,
  type CatalogModel
} from '../_shared/ai/policy.ts'
import {
  assertMatchesSchema,
  extractJson,
  listTemplateVariables,
  renderTemplate,
  validateTemplateVariables
} from '../_shared/ai/prompt.ts'
import { createGoogleProvider } from '../_shared/ai/providers/google.ts'
import { createGroqProvider } from '../_shared/ai/providers/groq.ts'
import type { TextProvider } from '../_shared/ai/providers/types.ts'
import { createLogger } from '../_shared/logger.ts'
import { handleOptionsRequest, jsonResponse } from '../_shared/responses.ts'
import { createAdminClient, getAuthenticatedUser } from '../_shared/supabase.ts'

const logger = createLogger('ai-gateway')

/**
 * Скільки моделей шлюз справді викликає за один запит. Модель без ключа провайдера
 * або з вичерпаним лімітом спроби не займає: інакше черга з кількох недоступних
 * безкоштовних моделей не доходила б до платної, яка є в плані.
 */
const MAX_ATTEMPTS = 3
const MAX_OUTPUT_TOKENS = 2048

const requestSchema = z.object({
  workspaceId: z.string().uuid(),
  templateCode: z.string().regex(/^[a-z][a-z0-9_]{2,60}$/),
  variables: z.record(z.string(), z.union([z.string(), z.number()])).default({}),
  modelId: z.string().uuid().nullish(),
  projectId: z.string().uuid().nullish(),
  campaignId: z.string().uuid().nullish(),
  brandId: z.string().uuid().nullish(),
  variantId: z.string().uuid().nullish()
})

const PURPOSE_TO_KIND: Record<string, string> = {
  copy: 'copy',
  image_prompt: 'copy',
  layout: 'layout',
  variation: 'variation',
  personalization: 'personalization',
  critique: 'critique'
}

/** Провайдер за кодом із каталогу; null, якщо його ключ не заданий у секретах функції. */
const resolveProvider = async (providerCode: string): Promise<TextProvider | null> => {
  if (providerCode === 'google') {
    const key = Deno.env.get('GEMINI_API_KEY')
    return key ? createGoogleProvider(key) : null
  }
  if (providerCode === 'groq') {
    const key = Deno.env.get('GROQ_API_KEY')
    return key ? createGroqProvider(key) : null
  }
  if (providerCode === 'anthropic') {
    const key = Deno.env.get('ANTHROPIC_API_KEY')
    if (!key) return null
    // SDK завантажується лише тоді, коли справді потрібна платна модель.
    const { createAnthropicProvider } = await import('../_shared/ai/providers/anthropic.ts')
    return createAnthropicProvider(key)
  }
  return null
}

type AdminClient = ReturnType<typeof createAdminClient>

const loadPlanModels = async (adminClient: AdminClient, planCode: string): Promise<CatalogModel[]> => {
  const { data, error } = await adminClient
    .from('plan_model_access')
    .select(
      'daily_request_limit, model:ai_models!inner(id, provider_code, code, name, modality, tier, credits_per_request, sort_order, is_enabled)'
    )
    .eq('plan_code', planCode)

  if (error) throw error

  return (data ?? [])
    .map((row) => ({ limit: row.daily_request_limit as number | null, model: row.model as unknown as Record<string, unknown> }))
    .filter(({ model }) => model.is_enabled === true)
    .map(({ limit, model }) => ({
      id: String(model.id),
      providerCode: String(model.provider_code),
      code: String(model.code),
      name: String(model.name),
      modality: model.modality as CatalogModel['modality'],
      tier: model.tier as CatalogModel['tier'],
      creditsPerRequest: Number(model.credits_per_request),
      sortOrder: Number(model.sort_order),
      dailyRequestLimit: limit
    }))
}

type ChunkRow = { chunk_id: number; document_id: string; content: string; similarity?: number; rank?: number }

const toRetrievedChunks = (rows: ChunkRow[] | null): RetrievedChunk[] =>
  (rows ?? []).map((row) => ({
    chunkId: Number(row.chunk_id),
    documentId: String(row.document_id),
    content: String(row.content),
    score: Number(row.similarity ?? row.rank ?? 0)
  }))

/**
 * Фрагменти бази знань бренду для запиту. Спершу пошук за змістом (вектори),
 * а якщо ембединги недоступні або нічого схожого немає — пошук за словами.
 * Помилка пошуку не зупиняє генерацію: текст просто пишеться без фрагментів.
 */
const retrieveBrandChunks = async (
  adminClient: AdminClient,
  brandId: string,
  query: string
): Promise<{ mode: RetrievalMode; chunks: RetrievedChunk[] }> => {
  if (!query) return { mode: 'none', chunks: [] }

  const embeddingKey = Deno.env.get('GEMINI_API_KEY')
  if (embeddingKey) {
    try {
      const vector = await createGeminiEmbedder(embeddingKey).embedQuery(query)
      const { data, error } = await adminClient.rpc('match_brand_chunks', {
        p_brand_id: brandId,
        p_query_embedding: toVectorLiteral(vector),
        p_match_count: MAX_CONTEXT_CHUNKS,
        p_min_similarity: MIN_VECTOR_SIMILARITY
      })
      if (error) throw error
      const chunks = toRetrievedChunks(data as ChunkRow[] | null)
      if (chunks.length > 0) return { mode: 'vector', chunks }
    } catch (error) {
      logger.warn('Vector search failed, falling back to text search.', { brandId, error })
    }
  }

  const { data, error } = await adminClient.rpc('search_brand_chunks_text', {
    p_brand_id: brandId,
    p_query: query,
    p_match_count: MAX_CONTEXT_CHUNKS
  })
  if (error) {
    logger.warn('Text search over the brand knowledge base failed.', { brandId, error })
    return { mode: 'none', chunks: [] }
  }
  const chunks = toRetrievedChunks(data as ChunkRow[] | null)
  return chunks.length > 0 ? { mode: 'text', chunks } : { mode: 'none', chunks: [] }
}

/** Варіант креативу з кампанією, брифом і сегментом — усе, що потрібно судді. */
const loadCritiqueContext = async (
  adminClient: AdminClient,
  variantId: string,
  workspaceId: string
): Promise<{ context: CritiqueContext; campaignId: string; brandId: string | null }> => {
  const { data, error } = await adminClient
    .from('creative_variants')
    .select(
      'id, headline, body_text, call_to_action, ' +
        'campaign:campaigns!inner(id, workspace_id, brand_id, name, objective, product_name, product_description), ' +
        'brief:creative_briefs(key_message, call_to_action, mandatory_elements, restrictions), ' +
        'segment:audience_segments(name, description, age_min, age_max, locale, interests, pain_points)'
    )
    .eq('id', variantId)
    .maybeSingle()
  if (error) throw error

  const row = data as unknown as
    | (CritiqueContext['variant'] & {
        campaign: CritiqueContext['campaign'] & { id: string; workspace_id: string; brand_id: string | null }
        brief: CritiqueContext['brief']
        segment: CritiqueContext['segment']
      })
    | null

  // варіант іншого простору не відрізняємо від неіснуючого
  if (!row || row.campaign.workspace_id !== workspaceId) {
    throw new GatewayError('variant_not_found', 'The variant does not exist in this workspace.')
  }

  return {
    context: {
      variant: { headline: row.headline, body_text: row.body_text, call_to_action: row.call_to_action },
      campaign: row.campaign,
      brief: row.brief ?? null,
      segment: row.segment ?? null
    },
    campaignId: row.campaign.id,
    brandId: row.campaign.brand_id
  }
}

/** Зберігає оцінку судді: один рядок оцінки і по рядку на критерій. */
const storeCritique = async (adminClient: AdminClient, variantId: string, jobId: string, critique: Critique): Promise<string> => {
  const { data: evaluation, error: evaluationError } = await adminClient
    .from('creative_evaluations')
    .insert({ variant_id: variantId, evaluator_type: 'llm_judge', generation_job_id: jobId, summary: critique.summary })
    .select('id')
    .single()
  if (evaluationError) throw evaluationError

  const { error: scoresError } = await adminClient.from('evaluation_scores').insert(
    critique.scores.map((item) => ({
      evaluation_id: evaluation.id,
      criterion: item.criterion,
      score: item.score,
      comment: item.comment
    }))
  )
  if (scoresError) {
    // оцінка без балів нічого не означає — прибираємо її
    await adminClient.from('creative_evaluations').delete().eq('id', evaluation.id)
    throw scoresError
  }

  return evaluation.id
}

const finishJob = async (adminClient: AdminClient, jobId: string, patch: Record<string, unknown>) => {
  const { error } = await adminClient
    .from('generation_jobs')
    .update({ ...patch, finished_at: new Date().toISOString() })
    .eq('id', jobId)

  if (error) {
    logger.error('Failed to update the generation job.', { jobId, error })
  }
}

Deno.serve(async (request) => {
  const optionsResponse = handleOptionsRequest(request)
  if (optionsResponse) {
    return optionsResponse
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'invalid_request', message: 'Method not allowed.' }, 405)
  }

  let user
  try {
    user = await getAuthenticatedUser(request)
  } catch {
    return jsonResponse({ error: 'unauthenticated', message: 'Sign in to use AI generation.' }, 401)
  }

  try {
    const parsed = requestSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      throw new GatewayError('invalid_request', 'The request body is not valid.')
    }
    const input = parsed.data
    const adminClient = createAdminClient()

    const { data: membership, error: membershipError } = await adminClient
      .from('workspace_members')
      .select('id')
      .eq('workspace_id', input.workspaceId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (membershipError) throw membershipError
    if (!membership) {
      throw new GatewayError('not_a_member', 'You are not a member of this workspace.')
    }

    // Ідентифікатори проєкту й кампанії приходять від клієнта і записуються в завдання.
    // Без перевірки завдання могло б посилатися на рядок чужого простору.
    const [projectCheck, campaignCheck] = await Promise.all([
      input.projectId
        ? adminClient.from('projects').select('id').eq('id', input.projectId).eq('workspace_id', input.workspaceId).maybeSingle()
        : null,
      input.campaignId
        ? adminClient.from('campaigns').select('id').eq('id', input.campaignId).eq('workspace_id', input.workspaceId).maybeSingle()
        : null
    ])
    if (projectCheck?.error) throw projectCheck.error
    if (campaignCheck?.error) throw campaignCheck.error
    if ((projectCheck && !projectCheck.data) || (campaignCheck && !campaignCheck.data)) {
      throw new GatewayError('invalid_request', 'The project or campaign does not belong to this workspace.')
    }

    const { data: subscription, error: subscriptionError } = await adminClient
      .from('subscriptions')
      .select('plan_code, status, period_end')
      .eq('workspace_id', input.workspaceId)
      .eq('status', 'active')
      .maybeSingle()
    if (subscriptionError) throw subscriptionError
    assertActiveSubscription(subscription ? { status: subscription.status, periodEnd: subscription.period_end } : null)

    const { data: template, error: templateError } = await adminClient
      .from('prompt_templates')
      .select('id, code, version, purpose, system_prompt, user_prompt, output_schema')
      .eq('code', input.templateCode)
      .eq('is_active', true)
      .maybeSingle()
    if (templateError) throw templateError
    if (!template) {
      throw new GatewayError('template_not_found', `Prompt template "${input.templateCode}" does not exist.`)
    }

    let critiqueSource: Awaited<ReturnType<typeof loadCritiqueContext>> | null = null
    if (template.purpose === 'critique') {
      if (!input.variantId) {
        throw new GatewayError('invalid_request', 'An evaluation needs the variant to evaluate.')
      }
      critiqueSource = await loadCritiqueContext(adminClient, input.variantId, input.workspaceId)
    }

    const variables = validateTemplateVariables(
      listTemplateVariables(template.user_prompt),
      critiqueSource ? buildCritiqueVariables(critiqueSource.context) : input.variables
    )
    const basePrompt = renderTemplate(template.user_prompt, variables)

    let brand: { id: string; name: string; tagline: string | null; description: string | null; tone_of_voice: string | null } | null = null
    // суддя оцінює відповідність бренду кампанії, а не тому, який назвав клієнт
    const brandId = critiqueSource ? critiqueSource.brandId : input.brandId
    if (brandId) {
      const { data: brandRow, error: brandError } = await adminClient
        .from('brands')
        .select('id, name, tagline, description, tone_of_voice')
        .eq('id', brandId)
        .eq('workspace_id', input.workspaceId)
        .maybeSingle()
      if (brandError) throw brandError
      if (!brandRow) {
        throw new GatewayError('brand_not_found', 'The brand does not exist in this workspace.')
      }
      brand = brandRow
    }

    // Пошук по базі знань запускається один раз і лише тоді, коли є модель, готова відповісти.
    let brandPrompt: { prompt: string; system: string | null; mode: RetrievalMode; chunks: RetrievedChunk[] } | null = null
    const resolvePrompt = async () => {
      if (!brand) {
        return { prompt: basePrompt, system: template.system_prompt as string | null, mode: 'none' as RetrievalMode, chunks: [] }
      }
      if (!brandPrompt) {
        const retrieval = await retrieveBrandChunks(adminClient, brand.id, buildRetrievalQuery(variables))
        const context = buildBrandContext(
          { name: brand.name, tagline: brand.tagline, description: brand.description, toneOfVoice: brand.tone_of_voice },
          retrieval.chunks
        )
        brandPrompt = {
          prompt: prependBrandContext(basePrompt, context),
          system: [template.system_prompt, BRAND_CONTEXT_SYSTEM_NOTE].filter(Boolean).join('\n\n'),
          mode: retrieval.mode,
          chunks: retrieval.chunks
        }
      }
      return brandPrompt
    }

    const outputSchema = (template.output_schema ?? null) as Record<string, unknown> | null

    const planModels = await loadPlanModels(adminClient, subscription!.plan_code)
    const candidates = selectModelCandidates(planModels, 'text', input.modelId)

    const { data: balanceRow, error: balanceError } = await adminClient
      .from('credit_balances')
      .select('balance')
      .eq('workspace_id', input.workspaceId)
      .maybeSingle()
    if (balanceError) throw balanceError
    const creditBalance = balanceRow?.balance ?? 0

    let lastError: GatewayError | null = null
    let attempts = 0

    for (const model of candidates) {
      if (attempts >= MAX_ATTEMPTS) break

      const { data: requestsToday, error: usageError } = await adminClient.rpc('workspace_model_requests_today', {
        p_workspace_id: input.workspaceId,
        p_model_id: model.id
      })
      if (usageError) throw usageError

      const denied = checkModelAllowance(model, { requestsToday: requestsToday ?? 0, creditBalance })
      if (denied) {
        lastError = denied
        continue
      }

      const provider = await resolveProvider(model.providerCode)
      if (!provider) {
        lastError = new GatewayError('provider_not_configured', `${model.name} is not configured on the server.`)
        continue
      }

      attempts += 1
      const { prompt, system, mode: retrievalMode, chunks: contextChunks } = await resolvePrompt()

      const startedAt = Date.now()
      const { data: job, error: jobError } = await adminClient
        .from('generation_jobs')
        .insert({
          workspace_id: input.workspaceId,
          requested_by: user.id,
          model_id: model.id,
          prompt_template_id: template.id,
          project_id: input.projectId ?? null,
          campaign_id: critiqueSource?.campaignId ?? input.campaignId ?? null,
          variant_id: critiqueSource ? input.variantId : null,
          brand_id: brand?.id ?? null,
          kind: PURPOSE_TO_KIND[template.purpose] ?? 'copy',
          status: 'running',
          input: {
            templateCode: template.code,
            templateVersion: template.version,
            variables,
            // які фрагменти бази знань потрапили в промпт — щоб результат можна було пояснити
            ...(brand
              ? {
                  brand: {
                    id: brand.id,
                    retrieval: retrievalMode,
                    chunks: contextChunks.map((chunk) => ({ id: chunk.chunkId, documentId: chunk.documentId, score: chunk.score }))
                  }
                }
              : {})
          },
          started_at: new Date(startedAt).toISOString()
        })
        .select('id')
        .single()
      if (jobError) throw jobError

      try {
        const result = await provider.generateText({
          model: model.code,
          system,
          prompt,
          jsonSchema: outputSchema,
          maxOutputTokens: MAX_OUTPUT_TOKENS
        })

        let output: unknown = { text: result.text }
        if (outputSchema) {
          output = extractJson(result.text)
          assertMatchesSchema(output, outputSchema)
        }

        let evaluation: (Critique & { id: string }) | null = null
        if (critiqueSource) {
          const critique = normalizeCritique(output)
          evaluation = { ...critique, id: await storeCritique(adminClient, input.variantId!, job.id, critique) }
        }

        await finishJob(adminClient, job.id, {
          status: 'succeeded',
          output: { result: output, servedByModel: result.servedByModel },
          input_tokens: result.inputTokens,
          output_tokens: result.outputTokens,
          latency_ms: Date.now() - startedAt
        })

        const { data: balanceAfter, error: chargeError } = await adminClient.rpc('charge_generation_job', {
          p_job_id: job.id
        })
        if (chargeError) {
          // Кредити могли витратити паралельним запитом: результат не віддаємо безкоштовно.
          if (evaluation) {
            await adminClient.from('creative_evaluations').delete().eq('id', evaluation.id)
          }
          await finishJob(adminClient, job.id, {
            status: 'failed',
            output: null,
            error_code: 'insufficient_credits',
            error_message: chargeError.message
          })
          throw new GatewayError('insufficient_credits', 'The workspace ran out of credits during generation.')
        }

        return jsonResponse({
          jobId: job.id,
          model: { id: model.id, provider: model.providerCode, code: model.code, name: model.name, tier: model.tier },
          output,
          brand: brand ? { id: brand.id, name: brand.name, retrieval: retrievalMode, chunksUsed: contextChunks.length } : null,
          evaluation,
          creditsCharged: model.creditsPerRequest,
          creditBalance: balanceAfter ?? creditBalance,
          remainingToday: remainingRequestsToday(model, (requestsToday ?? 0) + 1)
        })
      } catch (error) {
        const gatewayError =
          error instanceof GatewayError
            ? error
            : new GatewayError('provider_error', error instanceof Error ? error.message : 'Unknown provider error.')

        if (gatewayError.code !== 'insufficient_credits') {
          await finishJob(adminClient, job.id, {
            status: 'failed',
            error_code: gatewayError.code,
            error_message: gatewayError.message.slice(0, 500),
            latency_ms: Date.now() - startedAt
          })
        }

        if (!gatewayError.retryableWithAnotherModel) {
          throw gatewayError
        }
        logger.warn('Model failed, trying the next one.', { model: model.code, code: gatewayError.code })
        lastError = gatewayError
      }
    }

    throw lastError ?? new GatewayError('provider_unavailable', 'No model is available right now.')
  } catch (error) {
    if (error instanceof GatewayError) {
      return jsonResponse({ error: error.code, message: error.message }, error.status)
    }
    logger.error('AI gateway request failed.', error)
    return jsonResponse({ error: 'internal_error', message: 'The AI gateway failed to process the request.' }, 500)
  }
})
