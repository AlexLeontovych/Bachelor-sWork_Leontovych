// Пошук стокових фото: чиста логіка без мережі для двох бібліотек — Pixabay і Pexels.
// Використовується і функцією stock-photos, і застосунком, тому тут немає нічого,
// що залежить від Deno чи браузера.

export type StockProviderCode = 'pixabay' | 'pexels'

interface StockProviderInfo {
  name: string
  url: string
  /** Вузли, з яких дозволено показувати й завантажувати файли фото. */
  imageHosts: string[]
  /** Вузли сторінок фото й авторів. */
  pageHosts: string[]
  /**
   * true — застосунок бере файл прямо з бібліотеки (вона дозволяє запити з інших сайтів і сама
   * обрізає фото); false — файл завантажує функція stock-photos, а обрізає застосунок.
   */
  directDownload: boolean
}

export const STOCK_PROVIDERS: Record<StockProviderCode, StockProviderInfo> = {
  pixabay: {
    name: 'Pixabay',
    url: 'https://pixabay.com',
    imageHosts: ['pixabay.com', 'cdn.pixabay.com'],
    pageHosts: ['pixabay.com'],
    directDownload: false
  },
  pexels: {
    name: 'Pexels',
    url: 'https://www.pexels.com',
    imageHosts: ['images.pexels.com'],
    pageHosts: ['www.pexels.com', 'pexels.com'],
    directDownload: true
  }
}

export const isStockProvider = (value: unknown): value is StockProviderCode =>
  typeof value === 'string' && Object.prototype.hasOwnProperty.call(STOCK_PROVIDERS, value)

export const MAX_STOCK_QUERIES = 3
export const MAX_PHOTOS_PER_QUERY = 8
export const MAX_QUERY_LENGTH = 80
export const MAX_SEARCH_PAGE = 5

export type StockOrientation = 'landscape' | 'portrait' | 'square'

export interface StockPhoto {
  provider: StockProviderCode
  /** Ідентифікатор фото в бібліотеці. */
  externalId: string
  width: number
  height: number
  alt: string
  author: string
  authorUrl: string | null
  /** Сторінка фото в бібліотеці: на неї веде підпис з автором. */
  pageUrl: string
  /** Мала копія для списку кандидатів. */
  thumbUrl: string
  /** Середня копія для попереднього перегляду сцени. */
  previewUrl: string
  /** Файл, з якого робиться шар: у Pexels — оригінал без параметрів, у Pixabay — копія до 1280 px. */
  fileUrl: string
  avgColor: string | null
}

/** Орієнтація фото, яка найменше втрачає при обрізанні до рамки заданих розмірів. */
export const orientationForBox = (width: number, height: number): StockOrientation => {
  const ratio = width / Math.max(height, 1)
  if (ratio > 1.2) return 'landscape'
  if (ratio < 0.83) return 'portrait'
  return 'square'
}

/** Запит до пошуку: один рядок, без керівних символів, обмеженої довжини. */
export const sanitizeStockQuery = (value: unknown): string =>
  String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_QUERY_LENGTH)
    .trim()

const clampInt = (value: number, min: number, max: number) => Math.min(Math.max(Math.round(value), min), max)

const isHttpsUrlOnHost = (value: unknown, hosts: string[]): value is string => {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && hosts.includes(url.hostname)
  } catch {
    return false
  }
}

/** Чи веде адреса на файл фото у вузлах бібліотеки: інші адреси застосунок і функція не відкривають. */
export const isStockFileUrl = (provider: StockProviderCode, value: unknown): value is string =>
  isHttpsUrlOnHost(value, STOCK_PROVIDERS[provider].imageHosts)

const positive = (value: unknown): number | null => {
  const numeric = Number(value)
  return Number.isFinite(numeric) && numeric > 0 ? Math.round(numeric) : null
}

const hasId = (value: unknown): value is string | number => typeof value === 'number' || (typeof value === 'string' && value.trim().length > 0)

// ---------------------------------------------------------------------------
// Pixabay
// ---------------------------------------------------------------------------

const PIXABAY_ORIENTATION: Record<StockOrientation, string> = { landscape: 'horizontal', portrait: 'vertical', square: 'all' }

/** Ключ Pixabay передається в адресі запиту, тому цю адресу не можна записувати в журнал. */
export const buildPixabaySearchUrl = (input: { apiKey: string; query: string; orientation: StockOrientation; perPage: number; page: number }): string => {
  const params = new URLSearchParams({
    key: input.apiKey,
    q: input.query.slice(0, 100),
    image_type: 'photo',
    orientation: PIXABAY_ORIENTATION[input.orientation],
    safesearch: 'true',
    // бібліотека не приймає менше трьох результатів на сторінку
    per_page: String(clampInt(input.perPage, 3, MAX_PHOTOS_PER_QUERY)),
    page: String(clampInt(input.page, 1, MAX_SEARCH_PAGE))
  })
  return `https://pixabay.com/api/?${params.toString()}`
}

/**
 * Фото з відповіді Pixabay. Повертає null, якщо запис неповний або посилається не на вузли
 * бібліотеки: відповідь зовнішнього сервісу не є довіреною, а адреси далі потрапляють у застосунок.
 */
export const mapPixabayPhoto = (raw: unknown): StockPhoto | null => {
  const hit = (raw ?? {}) as Record<string, unknown>
  const { imageHosts, pageHosts } = STOCK_PROVIDERS.pixabay
  const width = positive(hit.imageWidth)
  const height = positive(hit.imageHeight)

  if (
    !hasId(hit.id) || width === null || height === null ||
    !isHttpsUrlOnHost(hit.pageURL, pageHosts) ||
    !isHttpsUrlOnHost(hit.previewURL, imageHosts) ||
    !isHttpsUrlOnHost(hit.webformatURL, imageHosts) ||
    !isHttpsUrlOnHost(hit.largeImageURL, imageHosts)
  ) {
    return null
  }

  const user = typeof hit.user === 'string' ? hit.user.trim().slice(0, 200) : ''
  const userId = positive(hit.user_id)

  return {
    provider: 'pixabay',
    externalId: String(hit.id).slice(0, 64),
    width,
    height,
    alt: typeof hit.tags === 'string' ? hit.tags.trim().slice(0, 200) : '',
    author: user || 'Unknown author',
    authorUrl: user && userId !== null ? `https://pixabay.com/users/${encodeURIComponent(user)}-${userId}/` : null,
    pageUrl: hit.pageURL as string,
    thumbUrl: hit.previewURL as string,
    previewUrl: hit.webformatURL as string,
    fileUrl: hit.largeImageURL as string,
    avgColor: null
  }
}

// ---------------------------------------------------------------------------
// Pexels
// ---------------------------------------------------------------------------

export const buildPexelsSearchUrl = (input: { query: string; orientation: StockOrientation; perPage: number; page: number }): string => {
  const params = new URLSearchParams({
    query: input.query,
    orientation: input.orientation,
    per_page: String(clampInt(input.perPage, 1, MAX_PHOTOS_PER_QUERY)),
    page: String(clampInt(input.page, 1, MAX_SEARCH_PAGE))
  })
  return `https://api.pexels.com/v1/search?${params.toString()}`
}

const pexelsVariant = (baseUrl: string, params: Record<string, string>): string =>
  `${baseUrl}?${new URLSearchParams({ auto: 'compress', cs: 'tinysrgb', ...params }).toString()}`

/** Фото з відповіді Pexels; null, якщо запис неповний або посилається не на вузли бібліотеки. */
export const mapPexelsPhoto = (raw: unknown): StockPhoto | null => {
  const photo = (raw ?? {}) as Record<string, unknown>
  const src = (photo.src ?? {}) as Record<string, unknown>
  const { imageHosts, pageHosts } = STOCK_PROVIDERS.pexels
  const width = positive(photo.width)
  const height = positive(photo.height)

  if (
    !hasId(photo.id) || width === null || height === null ||
    !isHttpsUrlOnHost(src.original, imageHosts) ||
    !isHttpsUrlOnHost(photo.url, pageHosts)
  ) {
    return null
  }

  const original = new URL(src.original as string)
  const baseUrl = `${original.origin}${original.pathname}`

  return {
    provider: 'pexels',
    externalId: String(photo.id).slice(0, 64),
    width,
    height,
    alt: typeof photo.alt === 'string' ? photo.alt.trim().slice(0, 200) : '',
    author: typeof photo.photographer === 'string' && photo.photographer.trim() ? photo.photographer.trim().slice(0, 200) : 'Unknown author',
    authorUrl: isHttpsUrlOnHost(photo.photographer_url, pageHosts) ? (photo.photographer_url as string) : null,
    pageUrl: photo.url as string,
    thumbUrl: pexelsVariant(baseUrl, { h: '160' }),
    previewUrl: pexelsVariant(baseUrl, { h: '650', w: '940' }),
    fileUrl: baseUrl,
    avgColor: typeof photo.avg_color === 'string' && /^#[0-9a-f]{6}$/i.test(photo.avg_color) ? photo.avg_color.toLowerCase() : null
  }
}

// ---------------------------------------------------------------------------
// Файл для шару
// ---------------------------------------------------------------------------

/**
 * Адреса файла, з якого робиться шар заданих розмірів.
 * Pexels обрізає фото сам, тому в креатив одразу потрапляє файл потрібного розміру.
 * Pixabay віддає копію до 1280 px як є — її обрізає застосунок.
 *
 * @example
 * buildStockFileUrl(photo, 512, 600)
 */
export const buildStockFileUrl = (photo: Pick<StockPhoto, 'provider' | 'fileUrl'>, width: number, height: number): string => {
  if (!isStockProvider(photo.provider) || !isStockFileUrl(photo.provider, photo.fileUrl)) {
    throw new Error('The photo does not come from the stock library.')
  }
  if (photo.provider !== 'pexels') {
    return photo.fileUrl
  }
  const url = new URL(photo.fileUrl)
  return pexelsVariant(`${url.origin}${url.pathname}`, { fit: 'crop', w: String(clampInt(width, 1, 4000)), h: String(clampInt(height, 1, 4000)) })
}

/**
 * Яку частину зображення взяти, щоб воно заповнило рамку без спотворення (як object-fit: cover).
 *
 * @example
 * coverCrop(1280, 853, 512, 600) // { sx: 276, sy: 0, sw: 728, sh: 853 }
 */
export const coverCrop = (sourceWidth: number, sourceHeight: number, boxWidth: number, boxHeight: number) => {
  const boxRatio = boxWidth / Math.max(boxHeight, 1)
  const sourceRatio = sourceWidth / Math.max(sourceHeight, 1)

  if (sourceRatio > boxRatio) {
    const sw = Math.round(sourceHeight * boxRatio)
    return { sx: Math.round((sourceWidth - sw) / 2), sy: 0, sw, sh: sourceHeight }
  }
  const sh = Math.round(sourceWidth / boxRatio)
  return { sx: 0, sy: Math.round((sourceHeight - sh) / 2), sw: sourceWidth, sh }
}

/** Ключ кешу пошуку: однакові запити різним регістром і з різними пробілами — один рядок кешу. */
export const stockCacheKey = (query: string): string => sanitizeStockQuery(query).toLowerCase()

/** Скільки годин живе збережений результат пошуку. Pixabay вимагає кешувати запити на добу,
 *  а його адреси файлів діють 24 години — тому трохи менше доби. */
export const STOCK_CACHE_HOURS = 22
