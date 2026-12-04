// Сцена реклами за описом: перевірка плану, який повертає мовна модель, і збирання з нього
// шарів редактора та кроків анімації.
//
// Модель розставляє елементи за координатами, не бачачи результату, тому її план не можна
// застосовувати як є. normalizeScenePlan приймає довільний JSON і повертає сцену, в якій
// усе лежить у межах полотна, тексти не накладаються один на одного і читаються на своєму
// тлі. Кожне виправлення записується у fixes — користувач бачить, що саме змінено.
import { isTimelinePresetId } from '../../components/editors/TimelineEditor/timelinePresets'
import {
  generateTimelineCode,
  hasHandWrittenTimelineCode,
  parseTimelineStepsFromCode
} from '../../components/editors/TimelineEditor/timelineCodegen'
import type {
  TimelineAnimationStep,
  TimelineLayerOption,
  TimelinePresetId
} from '../../components/editors/TimelineEditor/timelineTypes'
import { DEFAULT_CODE } from '../../components/shared/utils/constants'
import { appendLayers, normalizeLayerOrder } from '../../components/shared/utils/layerOrder'
import { sanitizeStockQuery, type StockPhoto } from '../../../supabase/functions/_shared/stockPhotos'
import { estimateTextHeight } from '../aiCopy/variantLayers'
import { FONT_SUGGESTIONS, type BrandStyle } from '../brand/brandKit'

export type SceneFormat = 'landscape' | 'portrait'

/** Розміри полотна — ті самі, що в редакторі та експорті. */
export const SCENE_CANVAS: Record<SceneFormat, { width: number; height: number }> = {
  landscape: { width: 1024, height: 600 },
  portrait: { width: 390, height: 884 }
}

export const MAX_SCENE_ELEMENTS = 16
export const MAX_SCENE_IMAGES = 3
export const MAX_DESCRIPTION_LENGTH = 1500

const MIN_FONT_SIZE = 12
const MAX_FONT_SIZE: Record<SceneFormat, number> = { landscape: 96, portrait: 64 }
const TEXT_GAP = 8
/** Нижче цієї непрозорості фігура не закриває фото настільки, щоб текст на ній читався. */
const SOLID_OPACITY = 0.6
/** Найменший контраст тексту з тлом (WCAG, великий текст). */
const MIN_CONTRAST = 3
const PANEL_PADDING = 14
/** Висота рядка шрифту за замовчуванням: так текст малює і редактор, і експорт. */
const NATURAL_LINE_HEIGHT = 1.15

interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface SceneImage extends Box {
  id: string
  type: 'image'
  query: string
}

export interface SceneShape extends Box {
  id: string
  type: 'shape'
  color: string
  opacity: number
  radius: number
}

export interface SceneText extends Box {
  id: string
  type: 'text'
  text: string
  fontSize: number
  bold: boolean
  color: string
  align: 'left' | 'center' | 'right'
  font: string
}

export type SceneElement = SceneImage | SceneShape | SceneText

export interface SceneStep {
  element: string
  preset: TimelinePresetId
  start: 'after' | 'with'
  duration: number
  pause: number
}

export interface Scene {
  format: SceneFormat
  canvas: { width: number; height: number }
  background: string
  /** Від нижнього елемента до верхнього. */
  elements: SceneElement[]
  animation: SceneStep[]
  /** Що застосунок виправив у плані моделі. */
  fixes: string[]
}

export class ScenePlanError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ScenePlanError'
  }
}

// ---------------------------------------------------------------------------
// Кольори
// ---------------------------------------------------------------------------

/** Зводить колір до `#rrggbb`; null, якщо рядок не є кольором. */
export const normalizeHexColor = (value: unknown): string | null => {
  if (typeof value !== 'string') return null
  const hex = value.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex
  if (/^#[0-9a-f]{8}$/.test(hex)) return hex.slice(0, 7)
  if (/^#[0-9a-f]{3}$/.test(hex)) return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`
  return null
}

const relativeLuminance = (hex: string): number => {
  const channel = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

/** Контраст двох кольорів за WCAG: від 1 (однакові) до 21 (чорний на білому). */
export const contrastRatio = (first: string, second: string): number => {
  const a = relativeLuminance(first)
  const b = relativeLuminance(second)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const readableOn = (backdrop: string): string =>
  contrastRatio('#ffffff', backdrop) >= contrastRatio('#111111', backdrop) ? '#ffffff' : '#111111'

// ---------------------------------------------------------------------------
// Геометрія
// ---------------------------------------------------------------------------

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

const toNumber = (value: unknown): number | null => {
  const numeric = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(numeric) ? numeric : null
}

const intersects = (a: Box, b: Box): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

const overlapArea = (a: Box, b: Box): number => {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return width > 0 && height > 0 ? width * height : 0
}

const containsCenter = (outer: Box, inner: Box): boolean => {
  const cx = inner.x + inner.width / 2
  const cy = inner.y + inner.height / 2
  return cx >= outer.x && cx <= outer.x + outer.width && cy >= outer.y && cy <= outer.y + outer.height
}

const textHeight = (element: Pick<SceneText, 'text' | 'fontSize' | 'width' | 'bold'>): number =>
  estimateTextHeight(element.text, element.fontSize, element.width, element.bold ? 'bold' : 'normal')

const toSlug = (value: unknown, fallback: string): string => {
  const slug = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  if (!slug) return fallback
  return /^[a-z]/.test(slug) ? slug : `el-${slug}`
}

const uniqueName = (base: string, taken: Set<string>): string => {
  let candidate = base
  let index = 2
  while (taken.has(candidate)) {
    candidate = `${base}-${index}`
    index += 1
  }
  taken.add(candidate)
  return candidate
}

/** «cta-button» → «Cta button»: назва шару в списку шарів. */
export const humanizeId = (id: string): string => {
  const words = id.replace(/-/g, ' ').trim()
  return words ? words[0].toUpperCase() + words.slice(1) : 'Layer'
}

// ---------------------------------------------------------------------------
// Перевірка плану
// ---------------------------------------------------------------------------

interface NormalizeOptions {
  /** Шрифти бренду: дозволені на додачу до типових. */
  extraFonts?: string[]
}

const resolveFont = (value: unknown, allowed: string[]): string => {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : ''
  return allowed.find((font) => font.toLowerCase() === name) ?? 'Arial'
}

const MAX_BUTTON_WIDTH = 480

/** Фігура-кнопка під текстом: найближча знизу фігура, що охоплює центр тексту, невисока й неширока. */
const findButtonShape = (elements: SceneElement[], textIndex: number): SceneShape | null => {
  const text = elements[textIndex] as SceneText
  for (let index = textIndex - 1; index >= 0; index -= 1) {
    const candidate = elements[index]
    if (candidate.type !== 'shape' || !containsCenter(candidate, text)) continue
    return candidate.height <= Math.max(text.fontSize * 3.5, 44) && candidate.width <= MAX_BUTTON_WIDTH ? candidate : null
  }
  return null
}

/**
 * Перетворює відповідь моделі на сцену, яку можна показати й застосувати.
 * Кидає ScenePlanError, якщо в плані немає з чого зібрати рекламу.
 *
 * @example
 * const scene = normalizeScenePlan(response.output, 'landscape')
 */
export const normalizeScenePlan = (raw: unknown, format: SceneFormat, options: NormalizeOptions = {}): Scene => {
  const canvas = SCENE_CANVAS[format]
  const plan = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const fixes: string[] = []
  const note = (message: string) => {
    if (!fixes.includes(message)) fixes.push(message)
  }
  const allowedFonts = [
    ...FONT_SUGGESTIONS,
    ...(options.extraFonts ?? []).filter((font) => /^[A-Za-z0-9 -]{1,40}$/.test(font))
  ]

  const background = normalizeHexColor(plan.background) ?? '#ffffff'
  if (!normalizeHexColor(plan.background)) note('The background colour was not valid, so white is used.')

  const rawElements = Array.isArray(plan.elements) ? plan.elements.slice(0, MAX_SCENE_ELEMENTS) : []
  const takenIds = new Set<string>()
  /** Ідентифікатор із плану → ідентифікатор у сцені (перший елемент із таким іменем). */
  const idByRawId = new Map<string, string>()
  const elements: SceneElement[] = []
  let imageCount = 0

  rawElements.forEach((item, position) => {
    const source = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const type = source.type
    const x = toNumber(source.x)
    const y = toNumber(source.y)
    const width = toNumber(source.width)
    if ((type !== 'image' && type !== 'shape' && type !== 'text') || x === null || y === null || width === null || width <= 0) {
      return
    }

    const rawId = String(source.id ?? '')
    const register = (id: string) => {
      if (rawId && !idByRawId.has(rawId)) idByRawId.set(rawId, id)
    }
    const label = humanizeId(toSlug(source.id, `${type}-${position + 1}`))
    const place = (box: Box, minWidth: number, minHeight: number): Box => {
      const placedWidth = clamp(Math.round(box.width), minWidth, canvas.width)
      const placedHeight = clamp(Math.round(box.height), minHeight, canvas.height)
      const placed = {
        width: placedWidth,
        height: placedHeight,
        x: clamp(Math.round(box.x), 0, canvas.width - placedWidth),
        y: clamp(Math.round(box.y), 0, canvas.height - placedHeight)
      }
      if (
        Math.abs(placed.x - box.x) > 1 || Math.abs(placed.y - box.y) > 1 ||
        Math.abs(placed.width - box.width) > 1 || Math.abs(placed.height - box.height) > 1
      ) {
        note(`“${label}” did not fit the canvas and was moved inside it.`)
      }
      return placed
    }

    if (type === 'text') {
      const text = typeof source.text === 'string' ? source.text.trim().slice(0, 300) : ''
      if (!text) return
      const id = uniqueName(toSlug(source.id, `text-${position + 1}`), takenIds)
      register(id)
      const element: SceneText = {
        id,
        type: 'text',
        text,
        fontSize: clamp(Math.round(toNumber(source.font_size) ?? 20), MIN_FONT_SIZE, MAX_FONT_SIZE[format]),
        bold: source.bold === true || source.bold === 'true' || source.weight === 'bold',
        color: normalizeHexColor(source.color) ?? '#111111',
        align: source.align === 'center' || source.align === 'right' ? source.align : 'left',
        font: resolveFont(source.font, allowedFonts),
        width: clamp(Math.round(width), 60, canvas.width),
        height: 0,
        x: 0,
        y: Math.max(Math.round(y), 0)
      }
      element.x = clamp(Math.round(x), 0, canvas.width - element.width)
      element.height = textHeight(element)
      elements.push(element)
      return
    }

    const height = toNumber(source.height)
    if (height === null || height <= 0) return

    if (type === 'image') {
      const query = sanitizeStockQuery(source.query)
      if (!query) return
      if (imageCount >= MAX_SCENE_IMAGES) {
        note(`Only ${MAX_SCENE_IMAGES} photos are used in one scene; the rest were left out.`)
        return
      }
      imageCount += 1
      const id = uniqueName(toSlug(source.id, `photo-${position + 1}`), takenIds)
      register(id)
      elements.push({ id, type: 'image', query, ...place({ x, y, width, height }, 40, 40) })
      return
    }

    const color = normalizeHexColor(source.color)
    if (!color) return
    const id = uniqueName(toSlug(source.id, `shape-${position + 1}`), takenIds)
    register(id)
    const box = place({ x, y, width, height }, 4, 4)
    elements.push({
      id,
      type: 'shape',
      color,
      opacity: clamp(toNumber(source.opacity) ?? 1, 0.05, 1),
      radius: clamp(Math.round(toNumber(source.radius) ?? 0), 0, Math.floor(Math.min(box.width, box.height) / 2)),
      ...box
    })
  })

  const texts = () => elements.filter((element): element is SceneText => element.type === 'text')
  if (texts().length === 0 || elements.length < 2) {
    throw new ScenePlanError('The model returned a scene without usable elements.')
  }

  /** Зменшує шрифт, поки текст не вміститься між верхом блоку та низом полотна. */
  const fitTextVertically = (text: SceneText) => {
    if (text.y + text.height <= canvas.height) return
    const before = { y: text.y, fontSize: text.fontSize }
    text.y = Math.max(canvas.height - text.height, 0)
    while (text.y + text.height > canvas.height && text.fontSize > MIN_FONT_SIZE) {
      text.fontSize = Math.max(text.fontSize - 2, MIN_FONT_SIZE)
      text.height = textHeight(text)
      text.y = Math.max(Math.min(before.y, canvas.height - text.height), 0)
    }
    if (text.fontSize !== before.fontSize) {
      note(`“${humanizeId(text.id)}” was too tall for the canvas, so its font was reduced.`)
    } else if (text.y !== before.y) {
      note(`“${humanizeId(text.id)}” did not fit the canvas and was moved inside it.`)
    }
  }

  // 1. Текст кнопки стає рівно по центру своєї фігури: модель рахує висоту рядка приблизно.
  elements.forEach((element, index) => {
    if (element.type !== 'text') return
    const button = findButtonShape(elements, index)
    if (!button) return
    const lineBox = element.fontSize * NATURAL_LINE_HEIGHT
    const isSingleLine = element.height <= element.fontSize * 1.2 + 1
    if (isSingleLine && lineBox <= button.height) {
      element.x = button.x
      element.width = button.width
      element.align = 'center'
      element.height = textHeight(element)
      element.y = Math.round(button.y + (button.height - lineBox) / 2)
    }
  })

  // 2. Тексти не виходять за низ полотна і не накладаються один на одного.
  texts().forEach(fitTextVertically)

  const ordered = texts().sort((first, second) => first.y - second.y)
  for (let lower = 1; lower < ordered.length; lower += 1) {
    for (let upper = 0; upper < lower; upper += 1) {
      const text = ordered[lower]
      const above = ordered[upper]
      if (!intersects(text, above)) continue

      const button = findButtonShape(elements, elements.indexOf(text))
      const delta = above.y + above.height + TEXT_GAP - text.y
      text.y += delta
      if (button) button.y = clamp(button.y + delta, 0, canvas.height - button.height)
      note(`“${humanizeId(text.id)}” overlapped “${humanizeId(above.id)}” and was moved below it.`)
      fitTextVertically(text)
    }
  }

  // 3. Текст читається на своєму тлі.
  for (let index = 0; index < elements.length; index += 1) {
    const text = elements[index]
    if (text.type !== 'text') continue

    let backdrop: string | null = background
    for (let below = index - 1; below >= 0; below -= 1) {
      const candidate = elements[below]
      if (candidate.type === 'shape' && candidate.opacity >= SOLID_OPACITY && containsCenter(candidate, text)) {
        backdrop = candidate.color
        break
      }
      if (candidate.type === 'image' && overlapArea(candidate, text) >= text.width * text.height * 0.15) {
        backdrop = null
        break
      }
    }

    if (backdrop === null) {
      // Під текстом фото, якого модель не бачила: підкладаємо панель, щоб текст читався на будь-якому.
      const isLightText = relativeLuminance(text.color) > 0.5
      const x = clamp(text.x - PANEL_PADDING, 0, canvas.width)
      const y = clamp(text.y - PANEL_PADDING, 0, canvas.height)
      const panel: SceneShape = {
        id: uniqueName(`${text.id}-panel`, takenIds),
        type: 'shape',
        color: isLightText ? '#000000' : '#ffffff',
        opacity: isLightText ? 0.62 : 0.86,
        radius: 10,
        x,
        y,
        width: Math.min(text.x + text.width + PANEL_PADDING, canvas.width) - x,
        height: Math.min(text.y + text.height + PANEL_PADDING, canvas.height) - y
      }
      elements.splice(index, 0, panel)
      index += 1
      note(`A panel was added behind “${humanizeId(text.id)}” so that it stays readable over the photo.`)
      continue
    }

    if (contrastRatio(text.color, backdrop) < MIN_CONTRAST) {
      text.color = readableOn(backdrop)
      note(`The colour of “${humanizeId(text.id)}” was changed: it was hard to read on its background.`)
    }
  }

  // 4. Анімація: відомі елементи й пресети, один крок на елемент.
  const elementIds = new Set(elements.map((element) => element.id))
  const animated = new Set<string>()
  const animation: SceneStep[] = []
  const rawSteps = Array.isArray(plan.animation) ? plan.animation.slice(0, 24) : []

  rawSteps.forEach((item) => {
    const source = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    const element = idByRawId.get(String(source.element ?? ''))
    const preset = typeof source.preset === 'string' ? source.preset.trim().toLowerCase() : ''
    if (!element || !elementIds.has(element) || animated.has(element) || !isTimelinePresetId(preset)) return
    animated.add(element)
    animation.push({
      element,
      preset,
      start: source.start === 'with' && animation.length > 0 ? 'with' : 'after',
      duration: Number(clamp(toNumber(source.duration) ?? 0.8, 0.2, 3).toFixed(2)),
      pause: Number(clamp(toNumber(source.pause) ?? 0.2, 0, 2).toFixed(2))
    })
  })

  if (animation.length === 0) {
    elements.forEach((element) => {
      animation.push({ element: element.id, preset: element.type === 'text' ? 'float' : 'fade', start: 'after', duration: 0.6, pause: 0.1 })
    })
    note('The model returned no usable animation, so a simple entrance was added for every element.')
  }

  // Панель, яку додав застосунок, зʼявляється разом зі своїм текстом.
  elements.forEach((element) => {
    if (element.type !== 'shape' || !/-panel(-\d+)?$/.test(element.id) || animated.has(element.id)) return
    const textId = element.id.replace(/-panel(-\d+)?$/, '')
    const stepIndex = animation.findIndex((step) => step.element === textId)
    if (stepIndex === -1) return
    const textStep = animation[stepIndex]
    animation.splice(stepIndex, 0, { element: element.id, preset: 'fade', start: textStep.start, duration: textStep.duration, pause: 0 })
    textStep.start = 'with'
    animated.add(element.id)
  })

  return { format, canvas, background, elements, animation, fixes }
}

// ---------------------------------------------------------------------------
// Розклад анімації
// ---------------------------------------------------------------------------

export interface ScheduledStep {
  element: string
  preset: TimelinePresetId
  start: number
  duration: number
}

const round2 = (value: number) => Number(value.toFixed(2))

/**
 * Час початку кожного кроку. Правила ті самі, що в конструкторі анімації редактора:
 * «after» — коли завершилися всі попередні кроки разом із паузами, «with» — разом із попереднім.
 */
export const scheduleScene = (steps: SceneStep[]): { steps: ScheduledStep[]; total: number } => {
  let cursor = 0
  let previousStart = 0
  let total = 0

  const scheduled = steps.map((step, index) => {
    const start = step.start === 'with' && index > 0 ? previousStart : cursor
    const end = round2(start + step.duration + step.pause)
    previousStart = start
    cursor = Math.max(cursor, end)
    total = Math.max(total, end)
    return { element: step.element, preset: step.preset, start, duration: step.duration }
  })

  return { steps: scheduled, total: round2(total) }
}

// ---------------------------------------------------------------------------
// Шари редактора
// ---------------------------------------------------------------------------

/** Звідки взято стокове фото: зберігається разом із файлом у таблиці assets. */
export interface StockSource {
  provider: string
  externalId: string
  author: string
  pageUrl: string
}

export const toStockSource = (photo: StockPhoto): StockSource => ({
  provider: photo.provider,
  externalId: photo.externalId,
  author: photo.author,
  pageUrl: photo.pageUrl
})

/** Готовий файл для елемента сцени: фото зі стоку або намальована фігура. */
export interface SceneSource {
  url: string
  size: number
  stock?: StockSource
}

type EditorLayer = Record<string, unknown> & { id: string; name: string; elementId: string; zIndex: number; type?: string }

/**
 * Фігура як SVG-зображення. Редактор знає лише два види шарів — текст і зображення,
 * тому кольорові блоки, панелі й кнопки стають зображеннями: так вони працюють
 * в анімації, превʼю та експорті без змін у редакторі. Прозорість закладена в сам файл,
 * бо анімація появи доводить непрозорість шару до 1.
 */
export const buildShapeSvg = (shape: Pick<SceneShape, 'width' | 'height' | 'radius' | 'color' | 'opacity'>): string => {
  const color = normalizeHexColor(shape.color) ?? '#000000'
  const width = Math.max(Math.round(shape.width), 1)
  const height = Math.max(Math.round(shape.height), 1)
  const radius = clamp(Math.round(shape.radius), 0, Math.floor(Math.min(width, height) / 2))
  const opacity = Number(clamp(shape.opacity, 0, 1).toFixed(2))
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="${width}" height="${height}" rx="${radius}" fill="${color}" fill-opacity="${opacity}"/></svg>`
  )
}

const toLayerOption = (layer: EditorLayer): TimelineLayerOption => ({
  id: layer.id,
  elementId: layer.elementId || layer.id,
  name: layer.name,
  type: layer.type
})

/**
 * Збирає шари редактора й кроки анімації зі сцени.
 * Елемент без файла (фото не знайшлося) пропускається разом зі своїм кроком анімації.
 *
 * @param sources файли фото та фігур за ідентифікатором елемента сцени
 */
export const buildSceneLayers = (
  scene: Scene,
  sources: Record<string, SceneSource | undefined>,
  options: { existingLayers?: Array<{ id: string; elementId?: string }> } = {}
): { layers: EditorLayer[]; steps: TimelineAnimationStep[] } => {
  const existing = options.existingLayers ?? []
  const takenIds = new Set<string>()
  existing.forEach((layer) => {
    takenIds.add(layer.id)
    if (layer.elementId) takenIds.add(layer.elementId)
  })

  const layerByElement = new Map<string, EditorLayer>()
  const layers: EditorLayer[] = []

  scene.elements.forEach((element) => {
    const source = element.type === 'text' ? undefined : sources[element.id]
    if (element.type !== 'text' && !source) return

    const elementId = uniqueName(element.id, takenIds)
    const common = {
      id: elementId,
      zIndex: existing.length + layers.length,
      x: element.x,
      y: element.y,
      width: element.width,
      elementId,
      className: '',
      trackingId: elementId,
      opacity: 1,
      rotation: 0,
      visible: true,
      locked: false
    }

    const layer: EditorLayer = element.type === 'text'
      ? {
          ...common,
          name: humanizeId(element.id),
          type: 'text',
          text: element.text,
          url: null,
          height: null,
          size: 0,
          fontSize: element.fontSize,
          fontFamily: element.font,
          color: element.color,
          fontWeight: element.bold ? 'bold' : 'normal',
          textAlign: element.align
        }
      : {
          ...common,
          name: element.type === 'image' ? `Photo: ${element.query}`.slice(0, 48) : humanizeId(element.id),
          url: source!.url,
          height: element.height,
          size: source!.size,
          ...(source!.stock ? { stockSource: source!.stock } : {})
        }

    layerByElement.set(element.id, layer)
    layers.push(layer)
  })

  const steps: TimelineAnimationStep[] = []
  scene.animation.forEach((step) => {
    const layer = layerByElement.get(step.element)
    if (!layer) return
    steps.push({
      id: `scene-step-${layer.elementId}`,
      layerId: layer.id,
      elementId: layer.elementId,
      layerName: layer.name,
      presetId: step.preset,
      startMode: step.start === 'with' && steps.length > 0 ? 'withPrevious' : 'afterPrevious',
      startTime: 0,
      duration: step.duration,
      pauseAfter: step.pause
    })
  })

  return { layers, steps }
}

/** Чи є в проєкті код анімації, написаний вручну: застосування сцени його замінить. */
export const hasCustomAnimationCode = (code: string, layers: EditorLayer[]): boolean =>
  hasHandWrittenTimelineCode(code || '', layers.map(toLayerOption), [DEFAULT_CODE])

/**
 * Додає сцену до проєкту: повертає новий список шарів і новий код анімації.
 * У режимі заміни старі шари й анімація зникають; інакше сцена лягає поверх наявних шарів,
 * а її кроки анімації йдуть після кроків, зібраних у конструкторі.
 */
export const mergeSceneIntoProject = (input: {
  existingLayers: EditorLayer[]
  existingCode: string
  layers: EditorLayer[]
  steps: TimelineAnimationStep[]
  replace: boolean
}): { images: EditorLayer[]; code: string } => {
  const kept = input.replace ? [] : (normalizeLayerOrder(input.existingLayers) as EditorLayer[])
  const images = appendLayers(kept, input.layers) as EditorLayer[]
  const options = images.map(toLayerOption)

  let previousSteps: TimelineAnimationStep[] = []
  if (!input.replace) {
    try {
      previousSteps = parseTimelineStepsFromCode(input.existingCode || '', options)
    } catch {
      previousSteps = []
    }
  }

  const code = generateTimelineCode([...previousSteps, ...input.steps], options)
  return { images, code }
}

// ---------------------------------------------------------------------------
// Запит до моделі
// ---------------------------------------------------------------------------

/** Палітра та шрифти бренду одним рядком для промпту. */
export const describeBrandStyle = (brand: BrandStyle | null): string => {
  if (!brand) return 'none: choose a palette and fonts that suit the description'

  const colours = Object.entries(brand.colors ?? {})
    .map(([role, value]) => [role, normalizeHexColor(value)] as const)
    .filter(([, value]) => value !== null)
    .map(([role, value]) => `${role} ${value}`)
  const fonts = Object.entries(brand.fonts ?? {})
    .filter(([, font]) => font && typeof font.family === 'string' && font.family.trim())
    .map(([role, font]) => `${role === 'heading' ? 'headings' : 'body text'} ${font!.family.trim()}`)

  const parts = [
    colours.length > 0 ? `colours: ${colours.join(', ')}` : null,
    fonts.length > 0 ? `fonts: ${fonts.join(', ')}` : null
  ].filter(Boolean)

  return parts.length > 0 ? parts.join('; ') : 'none: choose a palette and fonts that suit the description'
}

export const brandFontFamilies = (brand: BrandStyle | null): string[] =>
  Object.values(brand?.fonts ?? {})
    .map((font) => (font && typeof font.family === 'string' ? font.family.trim() : ''))
    .filter(Boolean)

/** Змінні шаблону ad_scene. */
export const buildSceneVariables = (input: {
  description: string
  format: SceneFormat
  language: string
  brand: BrandStyle | null
}): Record<string, string | number> => {
  const canvas = SCENE_CANVAS[input.format]
  return {
    description: input.description.trim().slice(0, MAX_DESCRIPTION_LENGTH),
    canvas_width: canvas.width,
    canvas_height: canvas.height,
    orientation: input.format === 'portrait' ? 'tall, for phone screens' : 'wide',
    language: input.language,
    brand_style: describeBrandStyle(input.brand)
  }
}
