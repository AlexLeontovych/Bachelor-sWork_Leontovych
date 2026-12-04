import { supabase } from '../lib/supabase'
import { createLogger } from '../lib/logger'
import {
  normalizeHex,
  type BrandColorRole,
  type BrandColors,
  type BrandFontRole,
  type BrandFonts
} from '../features/brand/brandKit'

const logger = createLogger({ scope: 'brandService' })

export interface BrandSummary {
  id: string
  name: string
  tagline: string | null
}

export interface BrandDocument {
  id: string
  title: string
  sourceType: 'text' | 'url' | 'file'
  status: 'pending' | 'indexed' | 'failed'
  errorMessage: string | null
  embeddingModel: string | null
  chunkCount: number
  createdAt: string
}

export interface BrandDetails extends BrandSummary {
  workspaceId: string
  description: string | null
  toneOfVoice: string | null
  websiteUrl: string | null
  colors: BrandColors
  fonts: BrandFonts
  documents: BrandDocument[]
}

export interface BrandProfileInput {
  name: string
  tagline: string
  description: string
  toneOfVoice: string
  websiteUrl: string
}

export interface IndexResult {
  chunks: number
  embedded: boolean
  embeddingIssue: 'not_configured' | 'failed' | null
}

export const MAX_DOCUMENT_CHARS = 200000

const BRAND_ERRORS: Record<string, string> = {
  brand_limit_reached: 'The workspace plan does not allow more brands. Switch to a higher plan to add one.',
  brands_workspace_name_key: 'A brand with this name already exists in the workspace.',
  brands_name_not_blank: 'Give the brand a name of up to 120 characters.',
  brand_documents_title_not_blank: 'Give the document a title of up to 200 characters.',
  brand_documents_content_size: 'The document must contain text and be shorter than 200 000 characters.'
}

const toBrandMessage = (error: { message?: string } | null, fallback: string) => {
  const message = error?.message ?? ''
  return Object.entries(BRAND_ERRORS).find(([key]) => message.includes(key))?.[1] ?? fallback
}

const emptyToNull = (value: string) => {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/** Бренди простору за алфавітом. */
export const listBrands = async (workspaceId: string): Promise<BrandSummary[]> => {
  const { data, error } = await supabase.from('brands').select('id, name, tagline').eq('workspace_id', workspaceId).order('name')

  if (error) {
    logger.error('Failed to load brands.', error)
    throw new Error('Unable to load brands.')
  }
  return (data ?? []).map((brand) => ({ id: brand.id, name: brand.name, tagline: brand.tagline }))
}

/** Скільки брендів дозволяє тариф простору. null — без обмеження. */
export const getBrandLimit = async (workspaceId: string): Promise<number | null> => {
  const { data, error } = await supabase
    .from('subscriptions')
    .select('period_end, plan:plans!inner(brand_limit)')
    .eq('workspace_id', workspaceId)
    .eq('status', 'active')
    .maybeSingle()

  if (error) {
    logger.warn('Failed to load the brand limit.', error)
    return 1
  }
  if (!data || new Date(data.period_end).getTime() <= Date.now()) {
    // без активної підписки простір зберігає один бренд — так само рахує база
    return 1
  }
  return (data.plan as unknown as { brand_limit: number | null }).brand_limit
}

/** Бренд разом із палітрою, шрифтами та документами бази знань. */
export const getBrand = async (brandId: string): Promise<BrandDetails> => {
  const [brandResult, colorsResult, fontsResult, documentsResult] = await Promise.all([
    supabase.from('brands').select('id, workspace_id, name, tagline, description, tone_of_voice, website_url').eq('id', brandId).single(),
    supabase.from('brand_colors').select('role, hex').eq('brand_id', brandId),
    supabase.from('brand_fonts').select('role, family, weight').eq('brand_id', brandId),
    supabase
      .from('brand_documents')
      .select('id, title, source_type, status, error_message, embedding_model, created_at, brand_chunks(count)')
      .eq('brand_id', brandId)
      .order('created_at', { ascending: false })
  ])

  const failed = [brandResult, colorsResult, fontsResult, documentsResult].find((result) => result.error)
  if (failed?.error || !brandResult.data) {
    logger.error('Failed to load the brand.', failed?.error)
    throw new Error('Unable to load the brand.')
  }

  const colors: BrandColors = {}
  for (const row of colorsResult.data ?? []) {
    colors[row.role as BrandColorRole] = row.hex
  }
  const fonts: BrandFonts = {}
  for (const row of fontsResult.data ?? []) {
    fonts[row.role as BrandFontRole] = { family: row.family, weight: row.weight }
  }

  const brand = brandResult.data
  return {
    id: brand.id,
    workspaceId: brand.workspace_id,
    name: brand.name,
    tagline: brand.tagline,
    description: brand.description,
    toneOfVoice: brand.tone_of_voice,
    websiteUrl: brand.website_url,
    colors,
    fonts,
    documents: (documentsResult.data ?? []).map((row) => {
      const document = row as unknown as {
        id: string
        title: string
        source_type: BrandDocument['sourceType']
        status: BrandDocument['status']
        error_message: string | null
        embedding_model: string | null
        created_at: string
        brand_chunks: Array<{ count: number }>
      }
      return {
        id: document.id,
        title: document.title,
        sourceType: document.source_type,
        status: document.status,
        errorMessage: document.error_message,
        embeddingModel: document.embedding_model,
        chunkCount: document.brand_chunks?.[0]?.count ?? 0,
        createdAt: document.created_at
      }
    })
  }
}

export const createBrand = async (workspaceId: string, name: string): Promise<string> => {
  const { data, error } = await supabase.from('brands').insert({ workspace_id: workspaceId, name: name.trim() }).select('id').single()

  if (error) {
    logger.warn('Brand was not created.', error)
    throw new Error(toBrandMessage(error, 'Unable to create the brand.'))
  }
  return data.id
}

/** Зберігає опис бренду, палітру та шрифти. Ролі без значення видаляються. */
export const saveBrand = async (
  brandId: string,
  input: { profile: BrandProfileInput; colors: BrandColors; fonts: BrandFonts }
): Promise<void> => {
  const { error: profileError } = await supabase
    .from('brands')
    .update({
      name: input.profile.name.trim(),
      tagline: emptyToNull(input.profile.tagline),
      description: emptyToNull(input.profile.description),
      tone_of_voice: emptyToNull(input.profile.toneOfVoice),
      website_url: emptyToNull(input.profile.websiteUrl)
    })
    .eq('id', brandId)

  if (profileError) {
    logger.warn('Brand profile was not saved.', profileError)
    throw new Error(toBrandMessage(profileError, 'Unable to save the brand.'))
  }

  const colorRows = Object.entries(input.colors)
    .map(([role, hex]) => ({ brand_id: brandId, role, hex: hex ? normalizeHex(hex) : null }))
    .filter((row): row is { brand_id: string; role: string; hex: string } => row.hex !== null)
  const fontRows = Object.entries(input.fonts)
    .filter(([, font]) => font && font.family.trim().length > 0)
    .map(([role, font]) => ({ brand_id: brandId, role, family: font!.family.trim(), weight: font!.weight }))

  const keptColorRoles = colorRows.map((row) => row.role)
  const keptFontRoles = fontRows.map((row) => row.role)

  const results = await Promise.all([
    colorRows.length > 0 ? supabase.from('brand_colors').upsert(colorRows, { onConflict: 'brand_id,role' }) : null,
    supabase.from('brand_colors').delete().eq('brand_id', brandId).not('role', 'in', `(${keptColorRoles.join(',') || 'none'})`),
    fontRows.length > 0 ? supabase.from('brand_fonts').upsert(fontRows, { onConflict: 'brand_id,role' }) : null,
    supabase.from('brand_fonts').delete().eq('brand_id', brandId).not('role', 'in', `(${keptFontRoles.join(',') || 'none'})`)
  ])

  const failed = results.find((result) => result?.error)
  if (failed?.error) {
    logger.warn('Brand palette or fonts were not saved.', failed.error)
    throw new Error('The brand was saved, but the colours or fonts were not. Try again.')
  }
}

export const deleteBrand = async (brandId: string): Promise<void> => {
  const { error } = await supabase.from('brands').delete().eq('id', brandId)
  if (error) {
    logger.warn('Brand was not deleted.', error)
    throw new Error('Unable to delete the brand.')
  }
}

/** Запускає індексацію документа: поділ на фрагменти та побудову векторів на сервері. */
export const indexBrandDocument = async (documentId: string): Promise<IndexResult> => {
  const { data, error } = await supabase.functions.invoke('brand-ingest', { body: { documentId } })

  if (error || typeof data?.chunks !== 'number') {
    logger.warn('Brand document was not indexed.', error)
    let code = ''
    const context = (error as { context?: unknown } | null)?.context
    if (context instanceof Response) {
      try {
        code = String((await context.clone().json())?.error ?? '')
      } catch {
        // тіло не JSON — нижче загальне повідомлення
      }
    }
    if (code === 'daily_limit_reached') {
      throw new Error('The document is saved, but the daily indexing limit of the plan is reached. Index it again tomorrow.')
    }
    if (code === 'subscription_inactive') {
      throw new Error('The document is saved, but indexing needs an active subscription.')
    }
    throw new Error('The document is saved, but it was not indexed. Try indexing it again.')
  }
  return { chunks: data.chunks, embedded: data.embedded === true, embeddingIssue: data.embeddingIssue ?? null }
}

/** Додає документ у базу знань бренду та індексує його. */
export const addBrandDocument = async (
  brandId: string,
  input: { title: string; content: string; sourceType?: 'text' | 'file' }
): Promise<IndexResult> => {
  const { data, error } = await supabase
    .from('brand_documents')
    .insert({ brand_id: brandId, title: input.title.trim(), content: input.content.trim(), source_type: input.sourceType ?? 'text' })
    .select('id')
    .single()

  if (error) {
    logger.warn('Brand document was not added.', error)
    throw new Error(toBrandMessage(error, 'Unable to add the document.'))
  }
  return indexBrandDocument(data.id)
}

export const deleteBrandDocument = async (documentId: string): Promise<void> => {
  const { error } = await supabase.from('brand_documents').delete().eq('id', documentId)
  if (error) {
    logger.warn('Brand document was not deleted.', error)
    throw new Error('Unable to delete the document.')
  }
}
