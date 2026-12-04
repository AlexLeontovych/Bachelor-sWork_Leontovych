import { describe, expect, it } from 'vitest'
import { buildVariantLayers, estimateTextHeight } from '../variantLayers'

const variant = { headline: 'Cold water all day', body: 'Keeps drinks cold for 24 hours.', cta: 'Shop now' }

describe('estimateTextHeight', () => {
  it('grows with the number of wrapped lines', () => {
    const oneLine = estimateTextHeight('Short', 20, 400)
    const wrapped = estimateTextHeight('x'.repeat(120), 20, 400)
    expect(oneLine).toBe(24)
    expect(wrapped).toBeGreaterThan(oneLine * 3)
  })

  it('counts explicit line breaks', () => {
    expect(estimateTextHeight('a\nb\nc', 10, 500)).toBe(36)
  })
})

describe('estimateTextHeight for bold text', () => {
  it('reserves more room for bold text', () => {
    const text = 'x'.repeat(40)
    expect(estimateTextHeight(text, 40, 520, 'bold')).toBeGreaterThan(estimateTextHeight(text, 40, 520, 'normal'))
  })

  it('gives a Cyrillic headline that wraps two lines', () => {
    expect(estimateTextHeight('Холодна вода весь день', 40, 520, 'bold')).toBe(96)
  })
})

describe('buildVariantLayers', () => {
  it('creates headline, supporting line and call to action as text layers', () => {
    const layers = buildVariantLayers(variant)

    expect(layers.map((layer) => layer.name)).toEqual(['Headline', 'Supporting line', 'Call to action'])
    expect(layers.map((layer) => layer.text)).toEqual([variant.headline, variant.body, variant.cta])
    expect(layers.every((layer) => layer.type === 'text' && layer.url === null && layer.visible && !layer.locked)).toBe(true)
    expect(layers.map((layer) => layer.elementId)).toEqual(['headline', 'body', 'cta'])
  })

  it('stacks the layers top to bottom without overlap, inside the canvas', () => {
    const layers = buildVariantLayers(variant)

    for (let index = 1; index < layers.length; index += 1) {
      const previous = layers[index - 1]
      const previousBottom = previous.y + estimateTextHeight(previous.text, previous.fontSize, previous.width, previous.fontWeight)
      expect(layers[index].y).toBeGreaterThanOrEqual(previousBottom)
    }
    const last = layers[layers.length - 1]
    expect(layers[0].y).toBeGreaterThan(0)
    expect(last.y + estimateTextHeight(last.text, last.fontSize, last.width)).toBeLessThanOrEqual(600)
    expect(layers[0].x + layers[0].width).toBeLessThanOrEqual(1024)
  })

  it('fits the portrait canvas', () => {
    const layers = buildVariantLayers(variant, { screenFormat: 'portrait' })

    expect(layers.every((layer) => layer.x + layer.width <= 390)).toBe(true)
    const last = layers[layers.length - 1]
    expect(last.y + estimateTextHeight(last.text, last.fontSize, last.width)).toBeLessThanOrEqual(884)
  })

  it('continues the layer order and never reuses ids of existing layers', () => {
    const existing = [
      { id: 'text-headline', elementId: 'headline', zIndex: 0 },
      { id: 'img-1', elementId: 'cta', zIndex: 1 }
    ]
    const layers = buildVariantLayers(variant, { existingLayers: existing })

    expect(layers.map((layer) => layer.zIndex)).toEqual([2, 3, 4])
    expect(layers.map((layer) => layer.elementId)).toEqual(['headline-2', 'body', 'cta-2'])
    const ids = [...existing.map((layer) => layer.id), ...layers.map((layer) => layer.id)]
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('gives distinct ids when the same variant is added twice', () => {
    const first = buildVariantLayers(variant)
    const second = buildVariantLayers(variant, { existingLayers: first })

    const elementIds = [...first, ...second].map((layer) => layer.elementId)
    expect(new Set(elementIds).size).toBe(6)
  })

  it('skips empty texts and tolerates missing fields', () => {
    expect(buildVariantLayers({ headline: 'Only a headline', body: '  ', cta: '' }).map((layer) => layer.name)).toEqual(['Headline'])
    expect(buildVariantLayers({})).toEqual([])
    expect(buildVariantLayers(null)).toEqual([])
  })

  it('keeps a very long headline on the canvas', () => {
    const layers = buildVariantLayers({ headline: 'x'.repeat(400), body: 'y'.repeat(300), cta: 'Go' })
    expect(layers[0].y).toBeGreaterThan(0)
  })

  it('applies brand colours and fonts', () => {
    const brand = {
      colors: { text: '#101010', accent: '#ff5500', primary: '#0044cc' },
      fonts: { heading: { family: 'Georgia', weight: 700 }, body: { family: 'Verdana', weight: 400 } }
    }
    const [headline, body, cta] = buildVariantLayers(variant, { brand })

    expect(headline).toMatchObject({ color: '#101010', fontFamily: 'Georgia', fontWeight: 'bold' })
    expect(body).toMatchObject({ color: '#101010', fontFamily: 'Verdana', fontWeight: 'normal' })
    expect(cta).toMatchObject({ color: '#ff5500', fontFamily: 'Verdana', fontWeight: 'bold' })
  })

  it('falls back to defaults for brand roles that are not set', () => {
    const plain = buildVariantLayers(variant)
    const [headline, body, cta] = buildVariantLayers(variant, { brand: { colors: { primary: '#0044cc', text: 'red' }, fonts: {} } })

    expect(headline.color).toBe(plain[0].color)
    expect(headline.fontFamily).toBe('Arial')
    expect(body.fontWeight).toBe('normal')
    expect(cta.color).toBe('#0044cc')
  })
})
