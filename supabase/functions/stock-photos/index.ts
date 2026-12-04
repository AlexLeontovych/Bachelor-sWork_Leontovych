// Стокові фото для сцени реклами.
//
// Дві дії:
//   search   — шукає фото за запитами, які склала мовна модель, і повертає кандидатів:
//              розміри, автора, сторінку фото й адреси файлів;
//   download — завантажує файл вибраного фото і віддає його застосунку. Потрібна для бібліотек,
//              які не дозволяють брати файли прямо з браузера; файл далі зберігається у сховищі
//              проєкту, бо постійно посилатися на адреси бібліотеки не можна.
//
// Бібліотека вибирається за тим, чий ключ є в секретах функції: Pexels або Pixabay.
// Ключ до клієнта не потрапляє. Результати пошуку зберігаються в таблиці stock_search_cache:
// цього вимагають умови Pixabay, і це заощаджує спільний для всього застосунку ліміт запитів.
// Функція доступна лише учасникам простору з чинною підпискою.
import { z } from 'npm:zod@4.3.6'
import { corsHeaders } from '../_shared/cors.ts'
import { createLogger } from '../_shared/logger.ts'
import { handleOptionsRequest, jsonResponse } from '../_shared/responses.ts'
import {
  MAX_PHOTOS_PER_QUERY,
  MAX_QUERY_LENGTH,
  MAX_SEARCH_PAGE,
  MAX_STOCK_QUERIES,
  STOCK_CACHE_HOURS,
  buildPexelsSearchUrl,
  buildPixabaySearchUrl,
  isStockFileUrl,
  mapPexelsPhoto,
  mapPixabayPhoto,
  sanitizeStockQuery,
  stockCacheKey,
  type StockOrientation,
  type StockPhoto,
  type StockProviderCode
} from '../_shared/stockPhotos.ts'
import { createAdminClient, getAuthenticatedUser } from '../_shared/supabase.ts'

const logger = createLogger('stock-photos')

const SEARCH_TIMEOUT_MS = 12000
const DOWNLOAD_TIMEOUT_MS = 20000
const MAX_FILE_BYTES = 8 * 1024 * 1024
const MAX_REDIRECTS = 3

const requestSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('search'),
    workspaceId: z.string().uuid(),
    queries: z
      .array(
        z.object({
          id: z.string().min(1).max(60),
          query: z.string().min(1).max(MAX_QUERY_LENGTH * 2),
          orientation: z.enum(['landscape', 'portrait', 'square']).default('landscape')
        })
      )
      .min(1)
      .max(MAX_STOCK_QUERIES),
    perQuery: z.number().int().min(3).max(MAX_PHOTOS_PER_QUERY).default(6),
    page: z.number().int().min(1).max(MAX_SEARCH_PAGE).default(1)
  }),
  z.object({
    action: z.literal('download'),
    workspaceId: z.string().uuid(),
    provider: z.enum(['pixabay', 'pexels']),
    url: z.string().min(1).max(600)
  })
])

type StockErrorCode = 'stock_not_configured' | 'stock_rate_limited' | 'stock_unavailable' | 'download_failed'

class StockError extends Error {
  constructor(readonly code: StockErrorCode, readonly status: number, message: string) {
    super(message)
  }
}

type AdminClient = ReturnType<typeof createAdminClient>

/** Бібліотека, ключ якої є в секретах функції. */
const resolveProvider = (): { code: StockProviderCode; apiKey: string } | null => {
  const pexels = Deno.env.get('PEXELS_API_KEY')
  if (pexels) return { code: 'pexels', apiKey: pexels }
  const pixabay = Deno.env.get('PIXABAY_API_KEY')
  if (pixabay) return { code: 'pixabay', apiKey: pixabay }
  return null
}

const fetchJson = async (name: string, url: string, headers: Record<string, string>): Promise<Record<string, unknown>> => {
  let response: Response
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) })
  } catch (error) {
    // адреса запиту в повідомлення не потрапляє: у Pixabay в ній лежить ключ
    throw new StockError('stock_unavailable', 502, `${name} request failed: ${error instanceof Error ? error.name : 'network error'}`)
  }

  if (response.status === 429) {
    throw new StockError('stock_rate_limited', 429, 'The stock photo library limit is reached. Try again later.')
  }
  if (!response.ok) {
    const detail = await response.text().catch(() => '')
    if (response.status === 401 || response.status === 403 || /api key/i.test(detail)) {
      throw new StockError('stock_not_configured', 503, 'The stock photo library rejected the API key.')
    }
    throw new StockError('stock_unavailable', 502, `${name} returned ${response.status}.`)
  }

  return ((await response.json().catch(() => null)) ?? {}) as Record<string, unknown>
}

const searchLibrary = async (
  provider: { code: StockProviderCode; apiKey: string },
  input: { query: string; orientation: StockOrientation; perPage: number; page: number }
): Promise<StockPhoto[]> => {
  if (provider.code === 'pexels') {
    const payload = await fetchJson('Pexels', buildPexelsSearchUrl(input), { Authorization: provider.apiKey })
    const photos = Array.isArray(payload.photos) ? payload.photos : []
    return photos.map(mapPexelsPhoto).filter((photo): photo is StockPhoto => photo !== null)
  }

  const payload = await fetchJson('Pixabay', buildPixabaySearchUrl({ ...input, apiKey: provider.apiKey }), {})
  const hits = Array.isArray(payload.hits) ? payload.hits : []
  return hits.map(mapPixabayPhoto).filter((photo): photo is StockPhoto => photo !== null)
}

/** Пошук із кешем: однаковий запит протягом доби не йде в бібліотеку вдруге. */
const searchWithCache = async (
  adminClient: AdminClient,
  provider: { code: StockProviderCode; apiKey: string },
  input: { query: string; orientation: StockOrientation; perPage: number; page: number }
): Promise<StockPhoto[]> => {
  const key = {
    provider: provider.code,
    query: stockCacheKey(input.query),
    orientation: input.orientation,
    page: input.page,
    per_page: input.perPage
  }
  const freshAfter = new Date(Date.now() - STOCK_CACHE_HOURS * 3600 * 1000).toISOString()

  try {
    const { data, error } = await adminClient
      .from('stock_search_cache')
      .select('photos')
      .match(key)
      .gt('fetched_at', freshAfter)
      .maybeSingle()
    if (error) throw error
    if (data && Array.isArray(data.photos)) {
      return (data.photos as StockPhoto[]).filter((photo) => isStockFileUrl(provider.code, photo?.fileUrl))
    }
  } catch (error) {
    logger.warn('Stock search cache could not be read.', error)
  }

  const photos = await searchLibrary(provider, input)

  try {
    const { error } = await adminClient
      .from('stock_search_cache')
      .upsert({ ...key, photos, fetched_at: new Date().toISOString() }, { onConflict: 'provider,query,orientation,page,per_page' })
    if (error) throw error
    // застарілі рядки прибираються принагідно: окремого планувальника для цього немає
    await adminClient.from('stock_search_cache').delete().lt('fetched_at', freshAfter)
  } catch (error) {
    logger.warn('Stock search cache could not be written.', error)
  }

  return photos
}

/** Завантажує файл фото. Перенаправлення дозволені лише в межах вузлів бібліотеки. */
const downloadFile = async (provider: StockProviderCode, startUrl: string): Promise<Uint8Array> => {
  let url = startUrl

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!isStockFileUrl(provider, url)) {
      throw new StockError('download_failed', 400, 'The address does not belong to the stock photo library.')
    }

    let response: Response
    try {
      response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
    } catch {
      throw new StockError('download_failed', 502, 'The photo could not be downloaded from the library.')
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (!location) break
      url = new URL(location, url).toString()
      continue
    }

    if (!response.ok) {
      throw new StockError('download_failed', 502, `The library returned ${response.status} for the photo.`)
    }
    if (!(response.headers.get('content-type') ?? '').startsWith('image/')) {
      throw new StockError('download_failed', 502, 'The library did not return an image.')
    }
    if (Number(response.headers.get('content-length') ?? 0) > MAX_FILE_BYTES) {
      throw new StockError('download_failed', 502, 'The photo is too large.')
    }

    const bytes = new Uint8Array(await response.arrayBuffer())
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_FILE_BYTES) {
      throw new StockError('download_failed', 502, 'The photo is empty or too large.')
    }
    return bytes
  }

  throw new StockError('download_failed', 502, 'The library redirected the photo too many times.')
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
    return jsonResponse({ error: 'unauthenticated', message: 'Sign in to search stock photos.' }, 401)
  }

  try {
    const parsed = requestSchema.safeParse(await request.json().catch(() => null))
    if (!parsed.success) {
      return jsonResponse({ error: 'invalid_request', message: 'The request body is not valid.' }, 400)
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
      return jsonResponse({ error: 'not_a_member', message: 'You are not a member of this workspace.' }, 403)
    }

    const { data: subscription, error: subscriptionError } = await adminClient
      .from('subscriptions')
      .select('status, period_end')
      .eq('workspace_id', input.workspaceId)
      .eq('status', 'active')
      .maybeSingle()
    if (subscriptionError) throw subscriptionError
    if (!subscription || new Date(subscription.period_end) <= new Date()) {
      return jsonResponse({ error: 'subscription_inactive', message: 'The workspace has no active subscription.' }, 402)
    }

    if (input.action === 'download') {
      const bytes = await downloadFile(input.provider, input.url)
      // Тип «довільні байти»: застосунок сам розкодовує зображення й обрізає його під рамку шару.
      return new Response(bytes, {
        headers: { ...corsHeaders, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' }
      })
    }

    const queries = input.queries.map((item) => ({ ...item, query: sanitizeStockQuery(item.query) }))
    if (queries.some((item) => item.query.length === 0)) {
      return jsonResponse({ error: 'invalid_request', message: 'A search query is empty.' }, 400)
    }

    const provider = resolveProvider()
    if (!provider) {
      throw new StockError('stock_not_configured', 503, 'Stock photo search is not configured on the server.')
    }

    const results = await Promise.all(
      queries.map(async (item) => ({
        id: item.id,
        query: item.query,
        photos: await searchWithCache(adminClient, provider, {
          query: item.query,
          orientation: item.orientation,
          perPage: input.perQuery,
          page: input.page
        })
      }))
    )

    return jsonResponse({ provider: provider.code, page: input.page, results })
  } catch (error) {
    if (error instanceof StockError) {
      logger.warn('Stock photo request failed.', { code: error.code, message: error.message })
      return jsonResponse({ error: error.code, message: error.message }, error.status)
    }
    logger.error('Stock photo request failed.', error)
    return jsonResponse({ error: 'internal_error', message: 'Stock photo request failed.' }, 500)
  }
})
