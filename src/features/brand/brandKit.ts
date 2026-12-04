export type BrandColorRole = 'primary' | 'secondary' | 'accent' | 'background' | 'text'
export type BrandFontRole = 'heading' | 'body'

export interface BrandFont {
  family: string
  weight: number
}

export type BrandColors = Partial<Record<BrandColorRole, string>>
export type BrandFonts = Partial<Record<BrandFontRole, BrandFont>>

/** Стиль бренду, який редактор застосовує до згенерованих шарів. */
export interface BrandStyle {
  colors: BrandColors
  fonts: BrandFonts
}

export const BRAND_COLOR_ROLES: Array<{ role: BrandColorRole; label: string; hint: string }> = [
  { role: 'primary', label: 'Primary', hint: 'Main brand colour' },
  { role: 'secondary', label: 'Secondary', hint: 'Supports the primary colour' },
  { role: 'accent', label: 'Accent', hint: 'Calls to action' },
  { role: 'background', label: 'Background', hint: 'Banner background' },
  { role: 'text', label: 'Text', hint: 'Headlines and body text' }
]

export const BRAND_FONT_ROLES: Array<{ role: BrandFontRole; label: string }> = [
  { role: 'heading', label: 'Headings' },
  { role: 'body', label: 'Body text' }
]

/** Шрифти, які є на більшості пристроїв: банер не підвантажує файли шрифтів. */
export const FONT_SUGGESTIONS = ['Arial', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New']

export const FONT_WEIGHTS = [300, 400, 500, 600, 700, 800]

/**
 * Зводить колір до вигляду, який приймає база: `#rrggbb` малими літерами.
 * Повертає null, якщо рядок не є кольором.
 *
 * @example
 * normalizeHex('2F5') // '#22ff55'
 */
export const normalizeHex = (value: string): string | null => {
  const raw = value.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(raw)) {
    return `#${raw.split('').map((char) => char + char).join('')}`
  }
  return /^[0-9a-f]{6}$/.test(raw) ? `#${raw}` : null
}

const channelLuminance = (channel: number) => {
  const value = channel / 255
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

const relativeLuminance = (hex: string) => {
  const value = parseInt(hex.slice(1), 16)
  return 0.2126 * channelLuminance((value >> 16) & 255) + 0.7152 * channelLuminance((value >> 8) & 255) + 0.0722 * channelLuminance(value & 255)
}

/** Контраст двох кольорів за WCAG (від 1 до 21). null, якщо один із кольорів некоректний. */
export const contrastRatio = (first: string, second: string): number | null => {
  const a = normalizeHex(first)
  const b = normalizeHex(second)
  if (!a || !b) return null
  const [lighter, darker] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x)
  return (lighter + 0.05) / (darker + 0.05)
}

/** Чи читається текст на фоні бренду. AA для звичайного тексту — 4.5, для великого — 3. */
export const describeContrast = (colors: BrandColors): { ratio: number; level: 'good' | 'large-only' | 'poor' } | null => {
  if (!colors.text || !colors.background) return null
  const ratio = contrastRatio(colors.text, colors.background)
  if (ratio === null) return null
  return { ratio, level: ratio >= 4.5 ? 'good' : ratio >= 3 ? 'large-only' : 'poor' }
}

export interface BrandLimitState {
  used: number
  limit: number | null
  canCreate: boolean
  label: string
}

/** Скільки брендів створено і чи дозволяє тариф ще один. */
export const describeBrandLimit = (used: number, limit: number | null): BrandLimitState => {
  if (limit === null) {
    return { used, limit, canCreate: true, label: `${used} ${used === 1 ? 'brand' : 'brands'} · no limit on this plan` }
  }
  return { used, limit, canCreate: used < limit, label: `${used} of ${limit} ${limit === 1 ? 'brand' : 'brands'} on this plan` }
}

export interface DocumentIndexState {
  status: 'pending' | 'indexed' | 'failed'
  chunkCount: number
  embeddingModel: string | null
  errorMessage?: string | null
}

/** Короткий опис стану документа в базі знань. */
export const describeDocumentState = (document: DocumentIndexState): { tone: 'ok' | 'partial' | 'waiting' | 'error'; label: string } => {
  if (document.status === 'failed') {
    return { tone: 'error', label: document.errorMessage || 'Indexing failed' }
  }
  if (document.status === 'pending') {
    return { tone: 'waiting', label: 'Not indexed yet' }
  }
  const fragments = `${document.chunkCount} ${document.chunkCount === 1 ? 'fragment' : 'fragments'}`
  return document.embeddingModel
    ? { tone: 'ok', label: `${fragments} · search by meaning` }
    : { tone: 'partial', label: `${fragments} · keyword search only` }
}

/** Вага шрифту бренду у значенні, яке розуміє редактор шарів. */
export const toLayerFontWeight = (weight: number | undefined): 'normal' | 'bold' => (weight !== undefined && weight >= 600 ? 'bold' : 'normal')
