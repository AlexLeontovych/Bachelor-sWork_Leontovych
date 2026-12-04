// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { buildCreativeHtml, escapeHtml, type CreativeHtmlInput } from '../html'
import { parseImportedProjectHtml } from '../../../components/project/importProjectHtml'

const PIXEL = 'data:image/png;base64,iVBORw0KGgo='

const createInput = (overrides: Partial<CreativeHtmlInput> = {}): CreativeHtmlInput => ({
  name: 'Summer sale',
  width: 1024,
  height: 600,
  background: '#102030',
  borderStyle: 'none',
  borderColor: '#000000',
  cssCode: '',
  code: ".to('#title', { x: 100, duration: 1 })",
  layers: [
    { id: 'logo', elementId: 'logo', name: 'Logo', type: 'image', base64: PIXEL, x: 10, y: 20, zIndex: 0, width: 120, height: 60 },
    { id: 'title', elementId: 'title', name: 'Title', type: 'text', text: 'Hello', x: 30, y: 40, zIndex: 1, fontSize: 24 }
  ],
  ...overrides
})

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')

describe('escapeHtml', () => {
  it('escapes markup and both kinds of quotes', () => {
    expect(escapeHtml(`<b a="1" c='2'>&`)).toBe('&lt;b a=&quot;1&quot; c=&#39;2&#39;&gt;&amp;')
  })
})

describe('buildCreativeHtml', () => {
  it('renders one element per layer in zIndex order', () => {
    const document = parse(buildCreativeHtml(createInput({
      layers: [
        { id: 'top', type: 'text', text: 'top', zIndex: 1 },
        { id: 'bottom', type: 'text', text: 'bottom', zIndex: 0 }
      ]
    })))
    const elements = Array.from(document.querySelectorAll('#preview-canvas [data-image-index]'))

    expect(elements.map((element) => element.id)).toEqual(['bottom', 'top'])
    expect(elements.map((element) => element.getAttribute('data-image-index'))).toEqual(['0', '1'])
  })

  it('keeps layer text, names and ids as text instead of markup', () => {
    const payload = '"><script id="injected">window.pwned = true</script><img id="injected-img" src=x>'
    const document = parse(buildCreativeHtml(createInput({
      name: `</title>${payload}`,
      layers: [
        { id: payload, elementId: payload, name: payload, type: 'text', text: payload, zIndex: 0 },
        { id: 'image', name: payload, type: 'image', base64: PIXEL, zIndex: 1 }
      ]
    })))

    expect(document.getElementById('injected')).toBeNull()
    expect(document.getElementById('injected-img')).toBeNull()
    expect(document.querySelectorAll('#preview-canvas > *')).toHaveLength(2)
    expect(document.querySelector('.preview-text')?.textContent).toBe(payload)
    expect(document.title).toContain('injected')
  })

  it('does not let style values add extra declarations', () => {
    const document = parse(buildCreativeHtml(createInput({
      layers: [{ id: 'text', type: 'text', text: 'x', zIndex: 0, fontFamily: 'Arial; position: fixed', color: 'red} body{display:none' }]
    })))
    const element = document.querySelector('.preview-text') as HTMLElement

    expect(element.style.position).toBe('')
    expect(element.getAttribute('style')).not.toMatch(/[{}]/)
    expect(element.getAttribute('style')).toContain('font-family: Arial position: fixed;')
  })

  it('embeds animation code so that a closing script tag cannot end the script', () => {
    const code = ".to('#title', { x: 1 }) // </script><script id=\"from-code\">window.pwned = true</script>"
    const html = buildCreativeHtml(createInput({ code }))
    const document = parse(html)

    expect(document.getElementById('from-code')).toBeNull()
    expect(document.querySelectorAll('script')).toHaveLength(2)
    expect(parseImportedProjectHtml(html).code).toBe(code)
  })

  it('does not let project CSS close the style element', () => {
    const cssCode = '.preview-text{color:red}</style><script id="from-css">window.pwned = true</script>'
    const document = parse(buildCreativeHtml(createInput({ cssCode })))

    expect(document.getElementById('from-css')).toBeNull()
    expect(document.querySelectorAll('style')).toHaveLength(1)
  })

  it('starts the animation even when the creative has no images', () => {
    const html = buildCreativeHtml(createInput({
      layers: [{ id: 'title', type: 'text', text: 'Only text', zIndex: 0 }]
    }))

    expect(html).toContain('pendingImages.length === 0')
    expect(html).not.toContain('No images found')
  })

  it('never shows an alert to the viewer of the exported file', () => {
    expect(buildCreativeHtml(createInput())).not.toContain('alert(')
  })

  it('hides invisible layers but keeps them in the document', () => {
    const document = parse(buildCreativeHtml(createInput({
      layers: [
        { id: 'hidden', type: 'text', text: 'hidden', zIndex: 0, visible: false },
        { id: 'shown', type: 'text', text: 'shown', zIndex: 1 }
      ]
    })))

    expect((document.getElementById('hidden') as HTMLElement).style.display).toBe('none')
    expect((document.getElementById('shown') as HTMLElement).style.display).toBe('')
  })
})

describe('export → import round trip', () => {
  it('restores the scene settings', () => {
    const imported = parseImportedProjectHtml(buildCreativeHtml(createInput({
      width: 390,
      height: 884,
      background: '#abcdef',
      borderStyle: 'dashed',
      borderColor: '#ff0000'
    })))

    expect(imported.sceneBackground).toBe('#abcdef')
    expect(imported.sceneBorderStyle).toBe('dashed')
    expect(imported.sceneBorderColor).toBe('#ff0000')
    expect(imported.screenFormat).toBe('portrait')
  })

  it('restores dotted borders and the landscape format', () => {
    const imported = parseImportedProjectHtml(buildCreativeHtml(createInput({ borderStyle: 'dotted', borderColor: '#00ff00' })))

    expect(imported.sceneBorderStyle).toBe('dotted')
    expect(imported.screenFormat).toBe('landscape')
  })

  it('restores layers with names, text width and visibility', () => {
    const imported = parseImportedProjectHtml(buildCreativeHtml(createInput({
      layers: [
        { id: 'logo', elementId: 'logo', name: 'Brand logo', type: 'image', base64: PIXEL, x: 10, y: 20, zIndex: 0, width: 120, height: 60, opacity: 0.5, rotation: 15 },
        { id: 'title', elementId: 'title', name: 'Main title', type: 'text', text: 'Line 1\nLine <2>', x: 30, y: 40, zIndex: 1, width: 300, fontSize: 24, visible: false }
      ]
    })))
    const [logo, title] = imported.images

    expect(logo).toMatchObject({ elementId: 'logo', type: 'image', name: 'Brand logo', x: 10, y: 20, width: 120, height: 60, opacity: 0.5, rotation: 15, visible: true })
    expect(logo.base64).toBe(PIXEL)
    expect(title).toMatchObject({ elementId: 'title', type: 'text', name: 'Main title', text: 'Line 1\nLine <2>', x: 30, y: 40, width: 300, fontSize: 24, visible: false })
  })

  it('keeps project CSS identical after several export → import cycles', () => {
    const cssCode = '.preview-text { letter-spacing: 2px; }'
    let current = cssCode

    for (let cycle = 0; cycle < 3; cycle += 1) {
      current = parseImportedProjectHtml(buildCreativeHtml(createInput({ cssCode: current }))).cssCode
    }

    expect(current).toBe(cssCode)
  })

  it('imports empty project CSS as an empty string', () => {
    expect(parseImportedProjectHtml(buildCreativeHtml(createInput({ cssCode: '' }))).cssCode).toBe('')
  })

  it('does not import images that point to external addresses', () => {
    const imported = parseImportedProjectHtml(buildCreativeHtml(createInput({
      layers: [{ id: 'tracker', name: 'Tracker', type: 'image', url: 'https://example.com/pixel.png', zIndex: 0 }]
    })))

    expect(imported.images[0].url).toBe('')
    expect(imported.images[0].base64).toBeUndefined()
  })
})

describe('importing files produced by the previous exporter', () => {
  const legacyHtml = `<!DOCTYPE html><html><head><style>
    .preview-container { width: 1024px; height: 600px; background-color: #123456; border: 1px dashed #654321; }
    .preview-image { position: absolute; }
    .preview-text { position: absolute; }
    /* Custom CSS */
/* Custom CSS */
.preview-text { color: red; }
  </style></head><body><div class="preview-container" id="preview-canvas">
    <div id="t1" class="preview-text" data-image-index="0" style="z-index: 0; left: 5px; top: 6px;">Old</div>
  </div><script>const code = ".to('#t1',{x:1})";</script></body></html>`

  it('reads background-color, dashed border and strips accumulated CSS markers', () => {
    const imported = parseImportedProjectHtml(legacyHtml)

    expect(imported.sceneBackground).toBe('#123456')
    expect(imported.sceneBorderStyle).toBe('dashed')
    expect(imported.cssCode).toBe('.preview-text { color: red; }')
    expect(imported.code).toBe(".to('#t1',{x:1})")
    expect(imported.images[0]).toMatchObject({ elementId: 't1', text: 'Old', x: 5, y: 6, visible: true })
  })
})
