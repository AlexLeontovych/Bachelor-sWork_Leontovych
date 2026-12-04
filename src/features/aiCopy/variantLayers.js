/** Розміри полотна за орієнтацією — ті самі, що в редакторі та експорті. */
const CANVAS = {
  landscape: { width: 1024, height: 600 },
  portrait: { width: 390, height: 884 }
}

const LINE_HEIGHT = 1.2
/**
 * Середня ширина символу Arial відносно розміру шрифту — для оцінки кількості рядків.
 * Значення взяті із запасом: кирилиця ширша за латиницю, а перенесення йде цілими словами.
 */
const AVERAGE_CHAR_WIDTH = { normal: 0.6, bold: 0.68 }

const TEXT_STYLES = {
  landscape: {
    x: 64,
    width: 520,
    gap: 18,
    headline: { fontSize: 40, fontWeight: 'bold', color: '#171a1f' },
    body: { fontSize: 20, fontWeight: 'normal', color: '#3a4150' },
    cta: { fontSize: 18, fontWeight: 'bold', color: '#2f5bff' }
  },
  portrait: {
    x: 32,
    width: 326,
    gap: 16,
    headline: { fontSize: 34, fontWeight: 'bold', color: '#171a1f' },
    body: { fontSize: 17, fontWeight: 'normal', color: '#3a4150' },
    cta: { fontSize: 17, fontWeight: 'bold', color: '#2f5bff' }
  }
}

const ROLES = [
  { key: 'headline', field: 'headline', name: 'Headline' },
  { key: 'body', field: 'body', name: 'Supporting line' },
  { key: 'cta', field: 'cta', name: 'Call to action' }
]

/** Орієнтовна висота текстового блоку заданої ширини. */
export const estimateTextHeight = (text, fontSize, width, fontWeight = 'normal') => {
  const charWidth = AVERAGE_CHAR_WIDTH[fontWeight === 'bold' ? 'bold' : 'normal']
  const charsPerLine = Math.max(Math.floor(width / (fontSize * charWidth)), 1)
  const lines = String(text)
    .split('\n')
    .reduce((total, line) => total + Math.max(Math.ceil(line.length / charsPerLine), 1), 0)
  return Math.ceil(lines * fontSize * LINE_HEIGHT)
}

const uniqueId = (base, taken) => {
  if (!taken.has(base)) {
    taken.add(base)
    return base
  }
  let index = 2
  while (taken.has(`${base}-${index}`)) {
    index += 1
  }
  taken.add(`${base}-${index}`)
  return `${base}-${index}`
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i

/**
 * Накладає стиль бренду на типовий стиль шарів: колір тексту, акцентний колір заклику, шрифти.
 * Ролі, яких у бренді немає, лишаються типовими.
 */
const applyBrandStyle = (style, brand) => {
  if (!brand) return style

  const color = (value, fallback) => (typeof value === 'string' && HEX_COLOR.test(value) ? value : fallback)
  const font = (role, fallback) => {
    const family = brand.fonts?.[role]?.family
    const weight = brand.fonts?.[role]?.weight
    return {
      fontFamily: typeof family === 'string' && family.trim() ? family.trim() : 'Arial',
      fontWeight: typeof weight === 'number' ? (weight >= 600 ? 'bold' : 'normal') : fallback
    }
  }

  const textColor = color(brand.colors?.text, null)
  const ctaColor = color(brand.colors?.accent, color(brand.colors?.primary, style.cta.color))

  return {
    ...style,
    headline: { ...style.headline, color: textColor ?? style.headline.color, ...font('heading', style.headline.fontWeight) },
    body: { ...style.body, color: textColor ?? style.body.color, ...font('body', style.body.fontWeight) },
    // заклик лишається жирним за будь-якого шрифту: він має виділятися
    cta: { ...style.cta, color: ctaColor, fontFamily: font('body', 'bold').fontFamily }
  }
}

/**
 * Перетворює варіант рекламного тексту на текстові шари редактора:
 * заголовок, допоміжний рядок і заклик до дії, складені стовпчиком по центру висоти полотна.
 *
 * @param {{ headline: string, body: string, cta: string }} variant
 * @param {{ screenFormat?: 'landscape' | 'portrait', existingLayers?: Array<object>, brand?: { colors?: object, fonts?: object } | null }} [options]
 * @returns {Array<object>} шари в порядку зверху вниз; порожні тексти пропускаються
 */
export const buildVariantLayers = (variant, { screenFormat = 'landscape', existingLayers = [], brand = null } = {}) => {
  const format = screenFormat === 'portrait' ? 'portrait' : 'landscape'
  const style = applyBrandStyle(TEXT_STYLES[format], brand)
  const canvas = CANVAS[format]

  const takenIds = new Set(existingLayers.map((layer) => layer.id))
  const takenElementIds = new Set(existingLayers.map((layer) => layer.elementId).filter(Boolean))

  const blocks = ROLES
    .map((role) => ({ ...role, text: String(variant?.[role.field] ?? '').trim() }))
    .filter((block) => block.text.length > 0)
    .map((block) => ({
      ...block,
      height: estimateTextHeight(block.text, style[block.key].fontSize, style.width, style[block.key].fontWeight)
    }))

  const totalHeight = blocks.reduce((sum, block) => sum + block.height, 0) + style.gap * Math.max(blocks.length - 1, 0)
  let y = Math.max(Math.round((canvas.height - totalHeight) / 2), style.gap)

  return blocks.map((block, index) => {
    const elementId = uniqueId(block.key, takenElementIds)
    const id = uniqueId(`text-${elementId}`, takenIds)
    const layer = {
      id,
      name: block.name,
      type: 'text',
      text: block.text,
      url: null,
      zIndex: existingLayers.length + index,
      x: style.x,
      y,
      width: style.width,
      height: null,
      elementId,
      className: '',
      trackingId: elementId,
      size: 0,
      opacity: 1,
      rotation: 0,
      fontSize: style[block.key].fontSize,
      fontFamily: style[block.key].fontFamily ?? 'Arial',
      color: style[block.key].color,
      fontWeight: style[block.key].fontWeight,
      textAlign: 'left',
      visible: true,
      locked: false
    }
    y += block.height + style.gap
    return layer
  })
}
