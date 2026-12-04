/**
 * Зображення шарів у Supabase Storage: реальні залежності для assetLayers.js.
 */
import { supabase } from '../lib/supabase'
import { ASSET_BUCKET, createAssetStore } from './assetLayers'

const UNIQUE_VIOLATION = '23505'

const hashBlob = async (blob) => {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
}

const loadBlob = async (source) => {
  const response = await fetch(source)
  return response.blob()
}

const findAsset = async (workspaceId, sha256) => {
  const { data, error } = await supabase
    .from('assets')
    .select('storage_path')
    .eq('workspace_id', workspaceId)
    .eq('sha256', sha256)
    .maybeSingle()

  if (error) {
    throw error
  }

  return data ? { storagePath: data.storage_path } : null
}

const isAlreadyExistsError = (error) => (
  String(error?.statusCode) === '409' || /already exists|duplicate/i.test(error?.message || '')
)

const uploadAsset = async (storagePath, blob) => {
  // Шлях містить хеш вмісту, тому файл ніколи не змінюється і може кешуватися рік.
  const { error } = await supabase.storage
    .from(ASSET_BUCKET)
    .upload(storagePath, blob, { contentType: blob.type, upsert: false, cacheControl: '31536000' })

  // «Вже існує» означає, що той самий файл завантажили раніше (або паралельно).
  if (error && !isAlreadyExistsError(error)) {
    throw new Error(`Unable to upload the image: ${error.message}`)
  }
}

const registerAsset = async ({ workspaceId, storagePath, sha256, mimeType, sizeBytes, stockSource = null }) => {
  const { error } = await supabase
    .from('assets')
    .insert({
      workspace_id: workspaceId,
      storage_path: storagePath,
      sha256,
      mime_type: mimeType,
      size_bytes: sizeBytes,
      // Для стокового фото зберігаємо автора і сторінку фото: за ними перевіряється ліцензія.
      ...(stockSource
        ? {
            origin: 'stock',
            source_provider: stockSource.provider,
            source_external_id: stockSource.externalId,
            source_author: stockSource.author || null,
            source_url: stockSource.pageUrl
          }
        : {})
    })

  if (error && error.code !== UNIQUE_VIOLATION) {
    throw error
  }
}

const downloadAsset = async (storagePath) => {
  const { data, error } = await supabase.storage.from(ASSET_BUCKET).download(storagePath)

  if (error || !data) {
    throw new Error(`Unable to load the image: ${error?.message || 'empty response'}`)
  }

  return data
}

const assetStore = createAssetStore({
  loadBlob,
  hashBlob,
  findAsset,
  uploadAsset,
  registerAsset,
  downloadAsset,
  createObjectUrl: (blob) => URL.createObjectURL(blob)
})

/**
 * Додає шарам посилання для показу, завантажуючи файли зі Storage.
 *
 * @example
 * const layers = await hydrateLayerAssets(project.images)
 */
export const hydrateLayerAssets = (layers) => assetStore.hydrateLayers(layers || [])

/**
 * Завантажує локальні зображення у Storage і повертає шари для запису в базу.
 *
 * @example
 * const storedLayers = await persistLayerAssets(images, workspaceId)
 */
export const persistLayerAssets = (layers, workspaceId) => assetStore.persistLayers(layers || [], workspaceId)

/**
 * Відкликає blob:-посилання шару, якщо воно не належить кешу файлів сеансу.
 * Закешоване посилання може використовуватися іншим шаром або іншим проєктом.
 *
 * @example
 * revokeLayerObjectUrl(removedLayer.url)
 */
export const revokeLayerObjectUrl = (objectUrl) => {
  if (typeof objectUrl === 'string' && objectUrl.startsWith('blob:') && !assetStore.ownsObjectUrl(objectUrl)) {
    URL.revokeObjectURL(objectUrl)
  }
}
