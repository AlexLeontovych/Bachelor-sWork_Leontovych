// Індексація документа бренду для бази знань.
//
// Текст документа ділиться на фрагменти, для кожного будується вектор (ембединг) і все
// записується в brand_chunks. Якщо модель ембедингів недоступна, фрагменти зберігаються
// без векторів: тоді шлюз шукає по них за словами, а вектори можна добудувати повторною індексацією.
//
// Індексація доступна простору з чинною підпискою і має добовий ліміт за планом (рядок моделі
// ембедингів у plan_model_access). Кожен запуск записується в generation_jobs із видом embedding:
// ключ моделі ембедингів спільний для всього застосунку, тому його витрату треба бачити й обмежувати.
import { z } from 'npm:zod@4.3.6'
import { chunkText, estimateTokenCount } from '../_shared/ai/chunking.ts'
import { EMBEDDING_MODEL, createGeminiEmbedder, toVectorLiteral } from '../_shared/ai/embeddings.ts'
import { createLogger } from '../_shared/logger.ts'
import { handleOptionsRequest, jsonResponse } from '../_shared/responses.ts'
import { createAdminClient, getAuthenticatedUser } from '../_shared/supabase.ts'

const logger = createLogger('brand-ingest')

const requestSchema = z.object({ documentId: z.string().uuid() })

const INSERT_BATCH_SIZE = 100

type AdminClient = ReturnType<typeof createAdminClient>

/** Закриває запис про запуск індексації. Збій запису не має зривати саму індексацію. */
const finishJob = async (adminClient: AdminClient, jobId: string | null, patch: Record<string, unknown>) => {
  if (!jobId) return
  const { error } = await adminClient
    .from('generation_jobs')
    .update({ ...patch, finished_at: new Date().toISOString() })
    .eq('id', jobId)
  if (error) {
    logger.warn('Failed to update the indexing job.', { jobId, error })
  }
}

Deno.serve(async (request) => {
  const optionsResponse = handleOptionsRequest(request)
  if (optionsResponse) {
    return optionsResponse
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'invalid_request' }, 405)
  }

  let user
  try {
    user = await getAuthenticatedUser(request)
  } catch {
    return jsonResponse({ error: 'unauthenticated' }, 401)
  }

  const parsed = requestSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return jsonResponse({ error: 'invalid_request' }, 400)
  }
  const documentId = parsed.data.documentId
  const adminClient = createAdminClient()
  let jobId: string | null = null
  const startedAt = Date.now()

  try {
    const { data: document, error: documentError } = await adminClient
      .from('brand_documents')
      .select('id, brand_id, title, content, brand:brands!inner(workspace_id)')
      .eq('id', documentId)
      .maybeSingle()
    if (documentError) throw documentError

    const workspaceId = (document?.brand as unknown as { workspace_id: string } | null)?.workspace_id
    if (!document || !workspaceId) {
      return jsonResponse({ error: 'document_not_found' }, 404)
    }

    const { data: membership, error: membershipError } = await adminClient
      .from('workspace_members')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('user_id', user.id)
      .maybeSingle()
    if (membershipError) throw membershipError
    if (!membership) {
      // чужий документ не відрізняємо від неіснуючого
      return jsonResponse({ error: 'document_not_found' }, 404)
    }

    const { data: subscription, error: subscriptionError } = await adminClient
      .from('subscriptions')
      .select('plan_code, period_end')
      .eq('workspace_id', workspaceId)
      .eq('status', 'active')
      .maybeSingle()
    if (subscriptionError) throw subscriptionError
    if (!subscription || new Date(subscription.period_end) <= new Date()) {
      return jsonResponse({ error: 'subscription_inactive' }, 402)
    }

    // Модель ембедингів у каталозі та її добовий ліміт для плану простору. Якщо рядка в каталозі
    // немає, індексація працює без ліміту й без запису в журнал.
    const { data: access, error: accessError } = await adminClient
      .from('plan_model_access')
      .select('daily_request_limit, model:ai_models!inner(id, code, modality, is_enabled)')
      .eq('plan_code', subscription.plan_code)
      .eq('model.code', EMBEDDING_MODEL)
      .eq('model.modality', 'embedding')
      .maybeSingle()
    if (accessError) throw accessError

    const embeddingModelRow = (access?.model as unknown as { id: string; is_enabled: boolean } | null) ?? null
    if (access && embeddingModelRow) {
      const { data: runsToday, error: usageError } = await adminClient.rpc('workspace_model_requests_today', {
        p_workspace_id: workspaceId,
        p_model_id: embeddingModelRow.id
      })
      if (usageError) throw usageError
      if (access.daily_request_limit !== null && (runsToday ?? 0) >= access.daily_request_limit) {
        return jsonResponse({ error: 'daily_limit_reached', limit: access.daily_request_limit }, 429)
      }

      const { data: job, error: jobError } = await adminClient
        .from('generation_jobs')
        .insert({
          workspace_id: workspaceId,
          requested_by: user.id,
          model_id: embeddingModelRow.id,
          brand_id: document.brand_id,
          kind: 'embedding',
          status: 'running',
          input: { documentId },
          started_at: new Date(startedAt).toISOString()
        })
        .select('id')
        .single()
      if (jobError) throw jobError
      jobId = job.id
    }

    const chunks = chunkText(document.content)
    if (chunks.length === 0) {
      await finishJob(adminClient, jobId, { status: 'failed', error_code: 'document_empty', error_message: 'The document has no text to index.' })
      await adminClient
        .from('brand_documents')
        .update({ status: 'failed', error_message: 'The document has no text to index.', embedding_model: null })
        .eq('id', documentId)
      return jsonResponse({ error: 'document_empty' }, 422)
    }

    let vectors: number[][] | null = null
    let embeddingModel: string | null = null
    let embeddingIssue: 'not_configured' | 'failed' | null = null

    const embeddingKey = embeddingModelRow && embeddingModelRow.is_enabled === false ? null : Deno.env.get('GEMINI_API_KEY')
    if (!embeddingKey) {
      embeddingIssue = 'not_configured'
    } else {
      try {
        const embedder = createGeminiEmbedder(embeddingKey)
        vectors = await embedder.embedDocuments(chunks.map((text) => ({ title: document.title, text })))
        embeddingModel = embedder.model
      } catch (error) {
        embeddingIssue = 'failed'
        logger.warn('Embedding failed, storing fragments without vectors.', { documentId, error })
      }
    }

    // Повторна індексація замінює фрагменти повністю.
    const { error: deleteError } = await adminClient.from('brand_chunks').delete().eq('document_id', documentId)
    if (deleteError) throw deleteError

    const rows = chunks.map((content, index) => ({
      document_id: documentId,
      brand_id: document.brand_id,
      chunk_index: index,
      content,
      token_count: estimateTokenCount(content),
      embedding: vectors ? toVectorLiteral(vectors[index]) : null
    }))

    for (let start = 0; start < rows.length; start += INSERT_BATCH_SIZE) {
      const { error: insertError } = await adminClient.from('brand_chunks').insert(rows.slice(start, start + INSERT_BATCH_SIZE))
      if (insertError) throw insertError
    }

    const { error: updateError } = await adminClient
      .from('brand_documents')
      .update({ status: 'indexed', error_message: null, embedding_model: embeddingModel })
      .eq('id', documentId)
    if (updateError) throw updateError

    await finishJob(adminClient, jobId, {
      status: 'succeeded',
      output: { chunks: rows.length, embedded: vectors !== null, embeddingIssue },
      input_tokens: rows.reduce((total, row) => total + row.token_count, 0),
      latency_ms: Date.now() - startedAt
    })

    return jsonResponse({ documentId, chunks: rows.length, embedded: vectors !== null, embeddingIssue })
  } catch (error) {
    logger.error('Failed to index the brand document.', { documentId, error })
    await finishJob(adminClient, jobId, {
      status: 'failed',
      error_code: 'indexing_failed',
      error_message: 'Indexing failed.',
      latency_ms: Date.now() - startedAt
    })
    const { error: markError } = await adminClient
      .from('brand_documents')
      .update({ status: 'failed', error_message: 'Indexing failed. Try again.' })
      .eq('id', documentId)
    if (markError) {
      logger.warn('Failed to mark the document as failed.', { documentId, markError })
    }
    return jsonResponse({ error: 'indexing_failed' }, 500)
  }
})
