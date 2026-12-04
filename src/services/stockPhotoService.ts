import { z } from 'zod'
import { supabase } from '../lib/supabase'
import { createLogger } from '../lib/logger'
import {
  STOCK_PROVIDERS,
  buildStockFileUrl,
  coverCrop,
  isStockFileUrl,
  isStockProvider,
  type StockOrientation,
  type StockPhoto
} from '../../supabase/functions/_shared/stockPhotos'
import type { SceneSource } from '../features/aiScene/sceneModel'

const logger = createLogger({ scope: 'stockPhotoService' })

export type StockErrorCode =
  | 'unauthenticated'
  | 'invalid_request'
  | 'not_a_member'
  | 'subscription_inactive'
  | 'stock_not_configured'
  | 'stock_rate_limited'
  | 'stock_unavailable'
  | 'download_failed'
  | 'internal_error'

const USER_MESSAGES: Record<StockErrorCode, string> = {
  unauthenticated: 'Sign in to search stock photos.',
  invalid_request: 'The photo search request was not valid. Generate the scene again.',
  not_a_member: 'You are not a member of this workspace.',
  subscription_inactive: 'The workspace subscription has ended. Renew the plan to search photos.',
  stock_not_configured: 'Stock photo search is not configured on the server yet.',
  stock_rate_limited: 'The stock photo library is busy right now. Try again in a few minutes.',
  stock_unavailable: 'The stock photo library is temporarily unavailable. Try again in a minute.',
  download_failed: 'A photo could not be downloaded. Pick another one or search again.',
  internal_error: 'Photo search failed. Try again.'
}

export class StockPhotoError extends Error {
  readonly code: StockErrorCode

  constructor(code: StockErrorCode) {
    super(USER_MESSAGES[code])
    this.name = 'StockPhotoError'
    this.code = code
  }
}

const photoSchema = z.object({
  provider: z.string(),
  externalId: z.string().min(1),
  width: z.number().positive(),
  height: z.number().positive(),
  alt: z.string(),
  author: z.string(),
  authorUrl: z.string().nullable(),
  pageUrl: z.string(),
  thumbUrl: z.string(),
  previewUrl: z.string(),
  fileUrl: z.string(),
  avgColor: z.string().nullable()
})

const responseSchema = z.object({
  provider: z.string(),
  results: z.array(z.object({ id: z.string(), query: z.string(), photos: z.array(photoSchema) }))
})

const readErrorCode = async (error: unknown): Promise<StockErrorCode> => {
  const context = (error as { context?: unknown } | null)?.context
  if (context instanceof Response) {
    try {
      const body = await context.clone().json()
      if (typeof body?.error === 'string' && body.error in USER_MESSAGES) {
        return body.error as StockErrorCode
      }
    } catch {
      // тіло не JSON — нижче повернемо загальний код
    }
  }
  return 'internal_error'
}

/**
 * Фото з відповіді сервера. Адреси приходять іззовні, тому в <img> і fetch потрапляють
 * лише ті, що ведуть на вузли самої бібліотеки; решта записів відкидається.
 */
const toPhoto = (photo: z.infer<typeof photoSchema>): StockPhoto | null => {
  if (!isStockProvider(photo.provider)) return null
  const provider = photo.provider
  if (![photo.thumbUrl, photo.previewUrl, photo.fileUrl].every((url) => isStockFileUrl(provider, url))) return null

  return {
    provider,
    externalId: photo.externalId,
    width: photo.width,
    height: photo.height,
    alt: photo.alt,
    author: photo.author,
    authorUrl: photo.authorUrl ?? null,
    pageUrl: photo.pageUrl,
    thumbUrl: photo.thumbUrl,
    previewUrl: photo.previewUrl,
    fileUrl: photo.fileUrl,
    avgColor: photo.avgColor ?? null
  }
}

export interface StockQuery {
  /** Ідентифікатор елемента сцени, для якого шукається фото. */
  id: string
  query: string
  orientation: StockOrientation
}

/**
 * Шукає стокові фото за запитами сцени. Один виклик — усі фото сцени.
 *
 * @example
 * const { photosById } = await searchStockPhotos({ workspaceId, queries })
 */
export const searchStockPhotos = async (input: {
  workspaceId: string
  queries: StockQuery[]
  page?: number
}): Promise<{ photosById: Record<string, StockPhoto[]> }> => {
  const { data, error } = await supabase.functions.invoke('stock-photos', {
    body: { action: 'search', workspaceId: input.workspaceId, queries: input.queries, page: input.page ?? 1 }
  })

  if (error) {
    const code = await readErrorCode(error)
    logger.warn('Stock photo search was rejected.', { code })
    throw new StockPhotoError(code)
  }

  const parsed = responseSchema.safeParse(data)
  if (!parsed.success) {
    logger.error('Stock photo search returned an unexpected response.', parsed.error)
    throw new StockPhotoError('internal_error')
  }

  return {
    photosById: Object.fromEntries(
      parsed.data.results.map(
        (result) => [result.id, result.photos.map(toPhoto).filter((photo): photo is StockPhoto => photo !== null)] as [string, StockPhoto[]]
      )
    )
  }
}

/** Файл фото з бібліотеки: напряму, якщо вона це дозволяє, інакше через функцію stock-photos. */
const fetchPhotoFile = async (workspaceId: string, photo: StockPhoto, width: number, height: number): Promise<Blob> => {
  const url = buildStockFileUrl(photo, width, height)

  if (STOCK_PROVIDERS[photo.provider].directDownload) {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`The library returned ${response.status}.`)
    return response.blob()
  }

  const { data, error } = await supabase.functions.invoke('stock-photos', {
    body: { action: 'download', workspaceId, provider: photo.provider, url }
  })
  if (error) throw error
  if (!(data instanceof Blob)) throw new Error('The server did not return a file.')
  return data
}

const JPEG_QUALITY = 0.86

/**
 * Обрізає зображення під рамку шару (як object-fit: cover) і зменшує до її розмірів.
 * Файл, що вже має потрібні розміри, повертається без перекодування.
 */
const cropToBox = async (file: Blob, width: number, height: number): Promise<Blob> => {
  const bitmap = await createImageBitmap(file)
  try {
    if (bitmap.width === width && bitmap.height === height && file.type.startsWith('image/')) {
      return file
    }

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Canvas is not available.')

    const { sx, sy, sw, sh } = coverCrop(bitmap.width, bitmap.height, width, height)
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height)

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The image could not be encoded.'))), 'image/jpeg', JPEG_QUALITY)
    })
  } finally {
    bitmap.close()
  }
}

/**
 * Готує фото для шару: завантажує файл, обрізає під рамку і повертає blob:-посилання для полотна.
 * У Storage файл потрапляє під час збереження проєкту — так само, як завантажені з диска.
 */
export const downloadStockPhoto = async (workspaceId: string, photo: StockPhoto, width: number, height: number): Promise<SceneSource> => {
  try {
    const file = await fetchPhotoFile(workspaceId, photo, width, height)
    const cropped = await cropToBox(file, Math.round(width), Math.round(height))
    return { url: URL.createObjectURL(cropped), size: cropped.size }
  } catch (error) {
    logger.warn('Stock photo download failed.', error)
    throw new StockPhotoError('download_failed')
  }
}

/** Фігура сцени як файл: SVG у blob:-посиланні. */
export const createShapeSource = (svg: string): SceneSource => {
  const blob = new Blob([svg], { type: 'image/svg+xml' })
  return { url: URL.createObjectURL(blob), size: blob.size }
}
