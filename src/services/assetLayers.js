/**
 * Зображення шарів у Storage: чиста логіка без звернень до Supabase.
 *
 * Раніше зображення зберігалися в jsonb-полі projects.images як base64 (ще й
 * двічі — у полях url і base64). Тепер у базі шар містить лише assetPath —
 * шлях файлу в бакеті project-assets, а сам файл завантажується у Storage
 * один раз на простір (шлях будується з SHA-256 вмісту).
 *
 * Стан шару в редакторі:
 *   url        — blob:-посилання для показу на полотні (живе лише в сеансі);
 *   assetPath  — шлях у Storage, якщо файл уже завантажено;
 *   stockSource — звідки взято стокове фото (до першого збереження: далі це знає таблиця assets);
 *   base64     — тільки у проєктів старого формату, до першого збереження.
 *
 * Усі звернення назовні передаються як залежності, тому модуль тестується
 * без мережі (див. assetService.js, де підставляються реальні функції).
 */

export const ASSET_BUCKET = 'project-assets'

const EXTENSION_BY_MIME_TYPE = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg'
}

const COMMON_LAYER_FIELDS = [
  'id', 'name', 'type', 'zIndex', 'x', 'y', 'width', 'height',
  'elementId', 'className', 'trackingId', 'opacity', 'rotation'
]

const TEXT_LAYER_FIELDS = ['text', 'fontSize', 'fontFamily', 'color', 'fontWeight', 'textAlign']

export const isImageLayer = (layer) => Boolean(layer) && layer.type !== 'text'

const isLocalSource = (value) => (
  typeof value === 'string' && (value.startsWith('blob:') || value.startsWith('data:'))
)

/**
 * Шлях файлу в бакеті: <простір>/<sha256>.<розширення>.
 *
 * @example
 * buildAssetPath(workspaceId, sha256, 'image/png') // '<workspaceId>/<sha256>.png'
 */
export const buildAssetPath = (workspaceId, sha256, mimeType) => {
  const extension = EXTENSION_BY_MIME_TYPE[mimeType]

  if (!extension) {
    throw new Error(`Image type "${mimeType || 'unknown'}" is not supported. Use PNG, JPEG, WebP, GIF or SVG.`)
  }

  return `${workspaceId}/${sha256}.${extension}`
}

/**
 * Шар у тому вигляді, в якому він зберігається в базі: без url і base64.
 *
 * @example
 * const storedLayers = layers.map(toStoredLayer)
 */
export const toStoredLayer = (layer) => {
  const stored = {}

  COMMON_LAYER_FIELDS.forEach((field) => {
    stored[field] = layer[field]
  })
  stored.visible = layer.visible !== false
  stored.locked = Boolean(layer.locked)

  if (!isImageLayer(layer)) {
    TEXT_LAYER_FIELDS.forEach((field) => {
      stored[field] = layer[field]
    })
    return stored
  }

  stored.assetPath = layer.assetPath || null
  stored.size = layer.size ?? null
  return stored
}

/**
 * Створює сховище файлів шарів.
 *
 * @param {object} deps
 * @param {(source: string) => Promise<Blob>} deps.loadBlob читає blob:- або data:-посилання
 * @param {(blob: Blob) => Promise<string>} deps.hashBlob SHA-256 у шістнадцятковому вигляді
 * @param {(workspaceId: string, sha256: string) => Promise<{ storagePath: string } | null>} deps.findAsset
 * @param {(storagePath: string, blob: Blob) => Promise<void>} deps.uploadAsset
 * @param {(asset: object) => Promise<void>} deps.registerAsset
 * @param {(storagePath: string) => Promise<Blob>} deps.downloadAsset
 * @param {(blob: Blob) => string} deps.createObjectUrl
 */
export const createAssetStore = ({
  loadBlob,
  hashBlob,
  findAsset,
  uploadAsset,
  registerAsset,
  downloadAsset,
  createObjectUrl
}) => {
  // Шлях у Storage → blob:-посилання. Файл завантажується один раз за сеанс.
  const objectUrlByPath = new Map()
  const sessionObjectUrls = new Set()

  const remember = (assetPath, objectUrl) => {
    sessionObjectUrls.add(objectUrl)
    objectUrlByPath.set(assetPath, Promise.resolve(objectUrl))
  }

  const getAssetUrl = (assetPath) => {
    if (!objectUrlByPath.has(assetPath)) {
      const pending = downloadAsset(assetPath).then((blob) => {
        const objectUrl = createObjectUrl(blob)
        sessionObjectUrls.add(objectUrl)
        return objectUrl
      })

      // Невдале завантаження не кешується: наступна спроба повторить запит.
      pending.catch(() => objectUrlByPath.delete(assetPath))
      objectUrlByPath.set(assetPath, pending)
    }

    return objectUrlByPath.get(assetPath)
  }

  const persistSource = async (source, workspaceId, stockSource = null) => {
    const blob = await loadBlob(source)
    const sha256 = await hashBlob(blob)
    const existingAsset = await findAsset(workspaceId, sha256)
    const storagePath = existingAsset?.storagePath || buildAssetPath(workspaceId, sha256, blob.type)

    if (!existingAsset) {
      await uploadAsset(storagePath, blob)
      await registerAsset({
        workspaceId,
        storagePath,
        sha256,
        mimeType: blob.type,
        sizeBytes: blob.size,
        ...(stockSource ? { stockSource } : {})
      })
    }

    // Щойно завантажений файл уже є в памʼяті — качати його назад не потрібно.
    if (source.startsWith('blob:')) {
      remember(storagePath, source)
    }

    return { assetPath: storagePath, size: blob.size }
  }

  return {
    /**
     * Додає шарам url для показу: файли зі Storage завантажуються й кешуються.
     * Шар, файл якого не вдалося отримати, повертається з порожнім url.
     */
    hydrateLayers: (layers) => Promise.all(layers.map(async (layer) => {
      if (!isImageLayer(layer) || !layer.assetPath || isLocalSource(layer.url) || isLocalSource(layer.base64)) {
        return layer
      }

      try {
        return { ...layer, url: await getAssetUrl(layer.assetPath) }
      } catch {
        return { ...layer, url: '' }
      }
    })),

    /**
     * Готує шари до запису в базу: локальні зображення завантажуються у Storage,
     * у шарі лишається тільки assetPath. Помилка завантаження перериває збереження,
     * щоб у базу не потрапило посилання, яке діє лише в цьому сеансі.
     */
    persistLayers: async (layers, workspaceId) => {
      if (!workspaceId) {
        throw new Error('A workspace is required to save images.')
      }

      // Одне зображення на кількох шарах завантажується один раз.
      const pendingBySource = new Map()

      return Promise.all(layers.map(async (layer) => {
        if (!isImageLayer(layer) || layer.assetPath) {
          return toStoredLayer(layer)
        }

        const source = [layer.url, layer.base64].find(isLocalSource)

        if (!source) {
          return toStoredLayer(layer)
        }

        if (!pendingBySource.has(source)) {
          pendingBySource.set(source, persistSource(source, workspaceId, layer.stockSource || null))
        }

        const asset = await pendingBySource.get(source)
        return toStoredLayer({ ...layer, assetPath: asset.assetPath, size: asset.size })
      }))
    },

    /** Чи належить blob:-посилання кешу сеансу (таке посилання не можна відкликати разом із шаром). */
    ownsObjectUrl: (objectUrl) => sessionObjectUrls.has(objectUrl)
  }
}
