import { describe, expect, it } from 'vitest'
import {
  ScenePlanError,
  buildSceneLayers,
  buildSceneVariables,
  buildShapeSvg,
  contrastRatio,
  describeBrandStyle,
  hasCustomAnimationCode,
  mergeSceneIntoProject,
  normalizeHexColor,
  normalizeScenePlan,
  scheduleScene,
  type SceneShape,
  type SceneText
} from '../sceneModel'
import { DEFAULT_CODE } from '../../../components/shared/utils/constants'

const plan = (overrides: Record<string, unknown> = {}) => ({
  background: '#101820',
  elements: [
    { id: 'photo', type: 'image', query: 'steel water bottle desk', x: 512, y: 0, width: 512, height: 600 },
    { id: 'headline', type: 'text', text: 'Cold water all day', font_size: 44, bold: true, color: '#ffffff', align: 'left', font: 'Georgia', x: 64, y: 180, width: 400 },
    { id: 'cta-button', type: 'shape', color: '#f2aa4c', opacity: 1, radius: 24, x: 64, y: 400, width: 200, height: 52 },
    { id: 'cta-text', type: 'text', text: 'Shop now', font_size: 18, bold: true, color: '#101820', align: 'center', x: 64, y: 415, width: 200 }
  ],
  animation: [
    { element: 'photo', preset: 'fade', start: 'after', duration: 0.8, pause: 0.2 },
    { element: 'headline', preset: 'float', start: 'after', duration: 0.6, pause: 0.2 },
    { element: 'cta-button', preset: 'pop', start: 'after', duration: 0.5, pause: 0 },
    { element: 'cta-text', preset: 'pop', start: 'with', duration: 0.5, pause: 0.3 }
  ],
  ...overrides
})

const byId = <T,>(scene: { elements: Array<{ id: string }> }, id: string) => scene.elements.find((element) => element.id === id) as T

describe('normalizeHexColor and contrastRatio', () => {
  it('accepts the usual spellings of a colour', () => {
    expect(normalizeHexColor('#FFAA00')).toBe('#ffaa00')
    expect(normalizeHexColor('#fa0')).toBe('#ffaa00')
    expect(normalizeHexColor('#ffaa00cc')).toBe('#ffaa00')
    expect(normalizeHexColor('red')).toBeNull()
    expect(normalizeHexColor(null)).toBeNull()
  })

  it('measures contrast the way WCAG does', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0)
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5)
  })
})

describe('normalizeScenePlan', () => {
  it('keeps a correct plan as it is', () => {
    const scene = normalizeScenePlan(plan(), 'landscape')
    expect(scene.elements.map((element) => element.id)).toEqual(['photo', 'headline', 'cta-button', 'cta-text'])
    expect(scene.background).toBe('#101820')
    expect(scene.animation).toHaveLength(4)
    expect(scene.animation[3].start).toBe('with')
    expect(byId<SceneText>(scene, 'headline').font).toBe('Georgia')
    expect(scene.fixes).toEqual([])
  })

  it('centres the button text on its shape', () => {
    const scene = normalizeScenePlan(plan(), 'landscape')
    const button = byId<SceneShape>(scene, 'cta-button')
    const text = byId<SceneText>(scene, 'cta-text')
    expect(text.x).toBe(button.x)
    expect(text.width).toBe(button.width)
    expect(text.align).toBe('center')
    // рядок заввишки 18 × 1.15 стоїть по центру кнопки заввишки 52
    expect(text.y).toBe(Math.round(400 + (52 - 18 * 1.15) / 2))
  })

  it('moves elements that stick out of the canvas back inside', () => {
    const scene = normalizeScenePlan(
      plan({
        elements: [
          { id: 'photo', type: 'image', query: 'city street', x: 700, y: -40, width: 600, height: 900 },
          { id: 'headline', type: 'text', text: 'Hello', font_size: 40, color: '#ffffff', x: 2000, y: 100, width: 300 }
        ]
      }),
      'landscape'
    )
    const photo = byId<{ x: number; y: number; width: number; height: number }>(scene, 'photo')
    expect(photo.x + photo.width).toBeLessThanOrEqual(1024)
    expect(photo.y).toBe(0)
    expect(photo.height).toBe(600)
    const headline = byId<SceneText>(scene, 'headline')
    expect(headline.x + headline.width).toBeLessThanOrEqual(1024)
    expect(scene.fixes.some((fix) => fix.includes('Photo'))).toBe(true)
  })

  it('moves a text below the one it overlaps and takes its button along', () => {
    const scene = normalizeScenePlan(
      plan({
        elements: [
          { id: 'headline', type: 'text', text: 'A long headline that takes three lines here', font_size: 44, bold: true, color: '#ffffff', x: 64, y: 100, width: 300 },
          { id: 'cta-button', type: 'shape', color: '#f2aa4c', x: 64, y: 150, width: 200, height: 52 },
          { id: 'cta-text', type: 'text', text: 'Shop now', font_size: 18, color: '#101820', x: 64, y: 165, width: 200 }
        ]
      }),
      'landscape'
    )
    const headline = byId<SceneText>(scene, 'headline')
    const text = byId<SceneText>(scene, 'cta-text')
    const button = byId<SceneShape>(scene, 'cta-button')
    expect(text.y).toBeGreaterThanOrEqual(headline.y + headline.height)
    // кнопка поїхала разом із текстом: текст досі в її межах
    expect(text.y).toBeGreaterThanOrEqual(button.y)
    expect(text.y + text.height).toBeLessThanOrEqual(button.y + button.height + 1)
    expect(scene.fixes.some((fix) => fix.includes('overlapped'))).toBe(true)
  })

  it('reduces the font of a text that is taller than the canvas', () => {
    const scene = normalizeScenePlan(
      plan({
        elements: [
          { id: 'backdrop', type: 'shape', color: '#101820', x: 0, y: 0, width: 390, height: 884 },
          { id: 'headline', type: 'text', text: 'word '.repeat(60).trim(), font_size: 64, bold: true, color: '#ffffff', x: 24, y: 700, width: 200 }
        ]
      }),
      'portrait'
    )
    const headline = byId<SceneText>(scene, 'headline')
    expect(headline.fontSize).toBeLessThan(64)
    expect(headline.y + headline.height).toBeLessThanOrEqual(884)
    expect(scene.fixes.some((fix) => fix.includes('font was reduced'))).toBe(true)
  })

  it('puts a panel behind a text that lies on a photo and animates it with the text', () => {
    const scene = normalizeScenePlan(
      plan({
        elements: [
          { id: 'photo', type: 'image', query: 'mountain lake', x: 0, y: 0, width: 1024, height: 600 },
          { id: 'headline', type: 'text', text: 'Breathe out', font_size: 48, bold: true, color: '#ffffff', x: 64, y: 240, width: 500 }
        ],
        animation: [
          { element: 'photo', preset: 'fade', duration: 1 },
          { element: 'headline', preset: 'float', duration: 0.6 }
        ]
      }),
      'landscape'
    )
    expect(scene.elements.map((element) => element.id)).toEqual(['photo', 'headline-panel', 'headline'])
    const panel = byId<SceneShape>(scene, 'headline-panel')
    const headline = byId<SceneText>(scene, 'headline')
    // світлий текст отримує темну панель
    expect(panel.color).toBe('#000000')
    expect(panel.x).toBeLessThan(headline.x)
    expect(panel.y + panel.height).toBeGreaterThan(headline.y + headline.height)
    expect(scene.animation.map((step) => [step.element, step.start])).toEqual([
      ['photo', 'after'],
      ['headline-panel', 'after'],
      ['headline', 'with']
    ])
  })

  it('does not add a panel when the model already put a solid shape over the photo', () => {
    const scene = normalizeScenePlan(
      plan({
        elements: [
          { id: 'photo', type: 'image', query: 'mountain lake', x: 0, y: 0, width: 1024, height: 600 },
          { id: 'card', type: 'shape', color: '#ffffff', opacity: 0.9, x: 40, y: 200, width: 560, height: 200 },
          { id: 'headline', type: 'text', text: 'Breathe out', font_size: 48, color: '#111111', x: 64, y: 240, width: 500 }
        ]
      }),
      'landscape'
    )
    expect(scene.elements.map((element) => element.id)).toEqual(['photo', 'card', 'headline'])
  })

  it('recolours a text that cannot be read on its background', () => {
    const scene = normalizeScenePlan(
      plan({
        background: '#ffffff',
        elements: [
          { id: 'stripe', type: 'shape', color: '#f2aa4c', x: 0, y: 0, width: 1024, height: 20 },
          { id: 'headline', type: 'text', text: 'Almost invisible', font_size: 40, color: '#f4f4f4', x: 64, y: 200, width: 500 }
        ]
      }),
      'landscape'
    )
    expect(byId<SceneText>(scene, 'headline').color).toBe('#111111')
    expect(scene.fixes.some((fix) => fix.includes('hard to read'))).toBe(true)
  })

  it('drops what it cannot use and keeps at most three photos', () => {
    const scene = normalizeScenePlan(
      plan({
        elements: [
          { id: 'a', type: 'image', query: 'one', x: 0, y: 0, width: 200, height: 200 },
          { id: 'b', type: 'image', query: 'two', x: 200, y: 0, width: 200, height: 200 },
          { id: 'c', type: 'image', query: 'three', x: 400, y: 0, width: 200, height: 200 },
          { id: 'd', type: 'image', query: 'four', x: 600, y: 0, width: 200, height: 200 },
          { id: 'no-query', type: 'image', query: '  ', x: 0, y: 0, width: 100, height: 100 },
          { id: 'video', type: 'video', x: 0, y: 0, width: 100, height: 100 },
          { id: 'bad-colour', type: 'shape', color: 'blue', x: 0, y: 0, width: 100, height: 100 },
          { id: 'no-size', type: 'shape', color: '#000000', x: 0, y: 0, width: 100 },
          { id: 'headline', type: 'text', text: 'Hello', font_size: 30, color: '#ffffff', font: 'Comic Sans', x: 64, y: 400, width: 300 },
          'not an object'
        ]
      }),
      'landscape'
    )
    expect(scene.elements.map((element) => element.id)).toEqual(['a', 'b', 'c', 'headline'])
    expect(byId<SceneText>(scene, 'headline').font).toBe('Arial')
    expect(scene.fixes.some((fix) => fix.includes('3 photos'))).toBe(true)
  })

  it('allows brand fonts on top of the default list', () => {
    const scene = normalizeScenePlan(
      plan({ elements: [{ id: 'bg', type: 'shape', color: '#000000', x: 0, y: 0, width: 10, height: 10 }, { id: 'h', type: 'text', text: 'Hi', color: '#ffffff', font: 'inter', x: 64, y: 100, width: 200 }] }),
      'landscape',
      { extraFonts: ['Inter', 'bad;font'] }
    )
    expect(byId<SceneText>(scene, 'h').font).toBe('Inter')
  })

  it('makes element ids unique and safe for selectors', () => {
    const scene = normalizeScenePlan(
      plan({
        elements: [
          { id: 'Hero Photo!', type: 'image', query: 'one', x: 0, y: 0, width: 200, height: 200 },
          { id: 'title', type: 'text', text: 'First', color: '#ffffff', x: 300, y: 50, width: 200 },
          { id: 'title', type: 'text', text: 'Second', color: '#ffffff', x: 300, y: 300, width: 200 },
          { id: '9lives', type: 'text', text: 'Third', color: '#ffffff', x: 300, y: 450, width: 200 }
        ],
        animation: [{ element: 'title', preset: 'fade' }, { element: 'Hero Photo!', preset: 'zoom' }]
      }),
      'landscape'
    )
    expect(scene.elements.map((element) => element.id)).toEqual(['hero-photo', 'title', 'title-2', 'el-9lives'])
    // крок посилається на перший елемент із таким іменем
    expect(scene.animation.map((step) => step.element)).toEqual(['title', 'hero-photo'])
  })

  it('keeps one known step per element and clamps the timing', () => {
    const scene = normalizeScenePlan(
      plan({
        animation: [
          { element: 'headline', preset: 'float', start: 'with', duration: 99, pause: -1 },
          { element: 'headline', preset: 'heartbeat' },
          { element: 'photo', preset: 'explode' },
          { element: 'ghost', preset: 'fade' },
          { element: 'cta-text', preset: 'POP', start: 'with' }
        ]
      }),
      'landscape'
    )
    expect(scene.animation).toEqual([
      // перший крок не може стартувати «разом із попереднім»
      { element: 'headline', preset: 'float', start: 'after', duration: 3, pause: 0 },
      { element: 'cta-text', preset: 'pop', start: 'with', duration: 0.8, pause: 0.2 }
    ])
  })

  it('adds a simple entrance when the model returned no usable animation', () => {
    const scene = normalizeScenePlan(plan({ animation: 'none' }), 'landscape')
    expect(scene.animation.map((step) => step.preset)).toEqual(['fade', 'float', 'fade', 'float'])
    expect(scene.fixes.some((fix) => fix.includes('no usable animation'))).toBe(true)
  })

  it('rejects a plan with nothing to build from', () => {
    expect(() => normalizeScenePlan(null, 'landscape')).toThrow(ScenePlanError)
    expect(() => normalizeScenePlan({ elements: [{ id: 'p', type: 'image', query: 'x', x: 0, y: 0, width: 10, height: 10 }] }, 'landscape')).toThrow(ScenePlanError)
    expect(() => normalizeScenePlan({ elements: [{ id: 't', type: 'text', text: 'Only text', x: 0, y: 0, width: 100 }] }, 'landscape')).toThrow(ScenePlanError)
  })
})

describe('scheduleScene', () => {
  it('starts "after" steps when everything before has finished and "with" steps together with the previous one', () => {
    const { steps, total } = scheduleScene([
      { element: 'a', preset: 'fade', start: 'after', duration: 0.8, pause: 0.2 },
      { element: 'b', preset: 'float', start: 'after', duration: 0.6, pause: 0 },
      { element: 'c', preset: 'pop', start: 'with', duration: 1, pause: 0.5 },
      { element: 'd', preset: 'fade', start: 'after', duration: 0.4, pause: 0 }
    ])
    expect(steps.map((step) => step.start)).toEqual([0, 1, 1, 2.5])
    expect(total).toBe(2.9)
  })

  it('gives the same start times as the timeline code generator of the editor', () => {
    const scene = normalizeScenePlan(plan(), 'landscape')
    const { layers, steps } = buildSceneLayers(scene, {
      photo: { url: 'blob:photo', size: 1000 },
      'cta-button': { url: 'blob:button', size: 200 }
    })
    const { code } = mergeSceneIntoProject({ existingLayers: [], existingCode: '', layers, steps, replace: true })
    const positions = [...code.matchAll(/\.fromTo\('#([^']+)'.*, ([\d.]+)\)$/gm)].map((match) => [match[1], Number(match[2])])
    expect(positions).toEqual(scheduleScene(scene.animation).steps.map((step) => [step.element, step.start]))
  })
})

describe('buildSceneLayers', () => {
  const sources = {
    photo: { url: 'blob:photo', size: 48000, stock: { provider: 'pexels', externalId: '42', author: 'Ann Lee', pageUrl: 'https://www.pexels.com/photo/42/' } },
    'cta-button': { url: 'blob:button', size: 180 }
  }

  it('turns the scene into editor layers in drawing order', () => {
    const scene = normalizeScenePlan(plan(), 'landscape')
    const { layers, steps } = buildSceneLayers(scene, sources)

    expect(layers.map((layer) => [layer.id, layer.type ?? 'image', layer.zIndex])).toEqual([
      ['photo', 'image', 0],
      ['headline', 'text', 1],
      ['cta-button', 'image', 2],
      ['cta-text', 'text', 3]
    ])
    expect(layers[0]).toMatchObject({ name: 'Photo: steel water bottle desk', url: 'blob:photo', width: 512, height: 600, size: 48000, stockSource: sources.photo.stock })
    expect(layers[1]).toMatchObject({ text: 'Cold water all day', fontSize: 44, fontWeight: 'bold', fontFamily: 'Georgia', height: null })
    expect(layers[2]).not.toHaveProperty('stockSource')
    expect(steps.map((step) => [step.elementId, step.presetId, step.startMode])).toEqual([
      ['photo', 'fade', 'afterPrevious'],
      ['headline', 'float', 'afterPrevious'],
      ['cta-button', 'pop', 'afterPrevious'],
      ['cta-text', 'pop', 'withPrevious']
    ])
  })

  it('skips an element whose file is missing together with its animation step', () => {
    const scene = normalizeScenePlan(plan(), 'landscape')
    const { layers, steps } = buildSceneLayers(scene, { 'cta-button': sources['cta-button'] })
    expect(layers.map((layer) => layer.id)).toEqual(['headline', 'cta-button', 'cta-text'])
    expect(steps.map((step) => step.elementId)).toEqual(['headline', 'cta-button', 'cta-text'])
    // перший крок, що лишився, не може стартувати «разом із попереднім»
    expect(steps[0].startMode).toBe('afterPrevious')
  })

  it('does not reuse ids of layers that are already on the canvas', () => {
    const scene = normalizeScenePlan(plan(), 'landscape')
    const existing = [{ id: 'text-headline', elementId: 'headline' }, { id: 'photo', elementId: 'photo' }]
    const { layers, steps } = buildSceneLayers(scene, sources, { existingLayers: existing })
    expect(layers.map((layer) => layer.elementId)).toEqual(['photo-2', 'headline-2', 'cta-button', 'cta-text'])
    expect(layers[0].zIndex).toBe(2)
    expect(steps[0].layerId).toBe('photo-2')
  })
})

describe('mergeSceneIntoProject', () => {
  const scene = normalizeScenePlan(plan(), 'landscape')
  const built = buildSceneLayers(scene, { photo: { url: 'blob:photo', size: 1 }, 'cta-button': { url: 'blob:button', size: 1 } })

  it('replaces layers and animation', () => {
    const existing = [{ id: 'old', name: 'Old', elementId: 'old', zIndex: 0 }]
    const result = mergeSceneIntoProject({ existingLayers: existing, existingCode: DEFAULT_CODE, ...built, replace: true })
    expect(result.images.map((layer) => layer.id)).toEqual(['photo', 'headline', 'cta-button', 'cta-text'])
    expect(result.code).toContain("#photo'")
    expect(result.code).not.toContain('element-id-1')
  })

  it('adds the scene on top and continues the animation built in the visual timeline', () => {
    const existing = [{ id: 'old', name: 'Old', elementId: 'old', zIndex: 0 }]
    const first = mergeSceneIntoProject({
      existingLayers: [],
      existingCode: '',
      layers: existing,
      steps: [{ id: 's', layerId: 'old', elementId: 'old', layerName: 'Old', presetId: 'fade', startMode: 'afterPrevious', startTime: 0, duration: 1, pauseAfter: 0 }],
      replace: true
    })
    const onTop = buildSceneLayers(scene, { photo: { url: 'blob:photo', size: 1 }, 'cta-button': { url: 'blob:button', size: 1 } }, { existingLayers: existing })
    const result = mergeSceneIntoProject({ existingLayers: first.images, existingCode: first.code, ...onTop, replace: false })

    expect(result.images.map((layer) => [layer.id, layer.zIndex])).toEqual([['old', 0], ['photo', 1], ['headline', 2], ['cta-button', 3], ['cta-text', 4]])
    const selectors = [...result.code.matchAll(/\.fromTo\('#([^']+)'/g)].map((match) => match[1])
    expect(selectors).toEqual(['old', 'photo', 'headline', 'cta-button', 'cta-text'])
    // сцена починається після кроку, який уже був у проєкті
    expect(result.code).toMatch(/\.fromTo\('#photo'.*, 1\)$/m)
  })

  it('tells when the project has hand-written animation code', () => {
    const layers = [{ id: 'old', name: 'Old', elementId: 'old', zIndex: 0 }]
    expect(hasCustomAnimationCode(DEFAULT_CODE, layers)).toBe(false)
    expect(hasCustomAnimationCode('', layers)).toBe(false)
    expect(hasCustomAnimationCode(".to('#old', { x: 100 })", layers)).toBe(true)
  })
})

describe('buildShapeSvg', () => {
  it('draws a rounded rectangle with the transparency inside the file', () => {
    const svg = buildShapeSvg({ width: 200, height: 52, radius: 24, color: '#F2AA4C', opacity: 0.8 })
    expect(svg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="52" viewBox="0 0 200 52"><rect width="200" height="52" rx="24" fill="#f2aa4c" fill-opacity="0.8"/></svg>'
    )
  })

  it('never lets values from the model into the markup unchecked', () => {
    const svg = buildShapeSvg({ width: 10, height: 10, radius: 999, color: '"/><script>', opacity: 7 })
    expect(svg).toContain('rx="5"')
    expect(svg).toContain('fill="#000000"')
    expect(svg).toContain('fill-opacity="1"')
    expect(svg).not.toContain('script')
  })
})

describe('prompt variables', () => {
  it('describes the brand style in one line', () => {
    expect(describeBrandStyle(null)).toMatch(/^none/)
    expect(describeBrandStyle({ colors: {}, fonts: {} })).toMatch(/^none/)
    expect(
      describeBrandStyle({ colors: { primary: '#0044CC', accent: 'not a colour' }, fonts: { heading: { family: 'Georgia', weight: 700 } } })
    ).toBe('colours: primary #0044cc; fonts: headings Georgia')
  })

  it('builds the variables of the ad_scene template', () => {
    expect(buildSceneVariables({ description: '  A bottle on a desk  ', format: 'portrait', language: 'English', brand: null })).toEqual({
      description: 'A bottle on a desk',
      canvas_width: 390,
      canvas_height: 884,
      orientation: 'tall, for phone screens',
      language: 'English',
      brand_style: 'none: choose a palette and fonts that suit the description'
    })
  })
})
