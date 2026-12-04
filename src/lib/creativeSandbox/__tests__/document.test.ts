// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  buildSandboxDocument,
  serializeForInlineScript,
  toSandboxLayers,
  SANDBOX_CONTENT_SECURITY_POLICY,
  type SandboxConfig
} from '../document'

const sources = { gsapSource: 'window.gsap = {}', runtimeSource: 'window.runtimeLoaded = true' }

const createConfig = (overrides: Partial<SandboxConfig> = {}): SandboxConfig => ({
  token: 'test-token',
  mode: 'preview',
  width: 1024,
  height: 600,
  background: '#ffffff',
  borderStyle: 'none',
  borderColor: '#000000',
  code: ".to('#a', { x: 1 })",
  cssCode: '',
  layers: [],
  ...overrides
})

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')

describe('serializeForInlineScript', () => {
  it('escapes "<" so a closing script tag cannot appear in the output', () => {
    const serialized = serializeForInlineScript({ text: '</script><script>alert(1)</script>' })

    expect(serialized).not.toContain('<')
    expect(JSON.parse(serialized).text).toBe('</script><script>alert(1)</script>')
  })

  it('escapes line separators that would break an inline script', () => {
    const serialized = serializeForInlineScript({ text: 'a\u2028b\u2029c' })

    expect(serialized).not.toMatch(/[\u2028\u2029]/)
    expect(JSON.parse(serialized).text).toBe('a\u2028b\u2029c')
  })
})

describe('buildSandboxDocument', () => {
  it('declares a CSP that blocks network access and non-data images', () => {
    const document = parse(buildSandboxDocument(createConfig(), sources))
    const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute('content')

    expect(policy).toBe(SANDBOX_CONTENT_SECURITY_POLICY)
    expect(policy).toContain("default-src 'none'")
    expect(policy).toContain('img-src data:')
    expect(policy).not.toContain('connect-src')
    expect(policy).not.toContain('https:')
  })

  it('passes the config through JSON without losing data', () => {
    const config = createConfig({
      code: ".to('#logo', { x: 10 }) // </script>",
      layers: [{ elementId: 'logo', type: 'text', text: '<img src=x onerror=alert(1)>', x: 1, y: 2, zIndex: 0 }]
    })
    const document = parse(buildSandboxDocument(config, sources))
    const embedded = JSON.parse(document.getElementById('creative-config')?.textContent || '{}')

    expect(embedded).toEqual(config)
  })

  it('does not let project code, layer text or names create extra elements', () => {
    const payload = '</script><script id="injected">window.pwned = true</script><img id="injected-img">'
    const config = createConfig({
      code: payload,
      layers: [{ elementId: payload, type: 'text', name: payload, text: payload, x: 0, y: 0, zIndex: 0 }]
    })
    const document = parse(buildSandboxDocument(config, sources))

    expect(document.getElementById('injected')).toBeNull()
    expect(document.getElementById('injected-img')).toBeNull()
    expect(document.querySelectorAll('script')).toHaveLength(3)
  })

  it('does not let project CSS close the style element', () => {
    const cssCode = 'body{color:red}</style><script id="from-css">window.pwned = true</script>'
    const document = parse(buildSandboxDocument(createConfig({ cssCode }), sources))

    expect(document.getElementById('from-css')).toBeNull()
    expect(document.querySelectorAll('script')).toHaveLength(3)
    expect(document.getElementById('creative-css')?.textContent).toContain('body{color:red}')
  })

  it('keeps ordinary project CSS intact', () => {
    const cssCode = '.preview-text { letter-spacing: 2px; }'
    const document = parse(buildSandboxDocument(createConfig({ cssCode }), sources))

    expect(document.getElementById('creative-css')?.textContent).toBe(cssCode)
  })

  it('inlines the GSAP and runtime sources after the config', () => {
    const html = buildSandboxDocument(createConfig(), sources)

    expect(html.indexOf('creative-config')).toBeLessThan(html.indexOf(sources.gsapSource))
    expect(html.indexOf(sources.gsapSource)).toBeLessThan(html.indexOf(sources.runtimeSource))
  })

  it('escapes a closing script tag inside inlined library source', () => {
    const html = buildSandboxDocument(createConfig(), {
      gsapSource: 'var s = "</script>"',
      runtimeSource: 'window.runtimeLoaded = true'
    })

    expect(parse(html).querySelectorAll('script')).toHaveLength(3)
  })
})

describe('toSandboxLayers', () => {
  it('sorts layers by zIndex and keeps hidden layers', () => {
    const layers = toSandboxLayers([
      { id: 'top', type: 'text', zIndex: 2 },
      { id: 'hidden', type: 'text', zIndex: 0, visible: false },
      { id: 'middle', type: 'text', zIndex: 1 }
    ])

    expect(layers.map((layer) => layer.elementId)).toEqual(['hidden', 'middle', 'top'])
    expect(layers[0].visible).toBe(false)
  })

  it('prefers elementId, then id, then a generated id', () => {
    const layers = toSandboxLayers([
      { id: 1, elementId: 'custom', type: 'text', zIndex: 0 },
      { id: 2, type: 'text', zIndex: 1 },
      { type: 'text', zIndex: 2 }
    ])

    expect(layers.map((layer) => layer.elementId)).toEqual(['custom', '2', 'layer-2'])
  })

  it('keeps only data: URLs as image sources', () => {
    const layers = toSandboxLayers([
      { id: 'inline', base64: 'data:image/png;base64,AAAA', zIndex: 0 },
      { id: 'remote', url: 'https://example.com/tracker.png', zIndex: 1 },
      { id: 'blob', url: 'blob:http://localhost/123', zIndex: 2 }
    ])

    expect(layers.map((layer) => layer.src)).toEqual(['data:image/png;base64,AAAA', '', ''])
    expect(layers.every((layer) => layer.type === 'image')).toBe(true)
  })

  it('does not mutate the source array', () => {
    const source = [{ id: 'b', zIndex: 2 }, { id: 'a', zIndex: 1 }]

    toSandboxLayers(source)

    expect(source.map((layer) => layer.id)).toEqual(['b', 'a'])
  })
})
