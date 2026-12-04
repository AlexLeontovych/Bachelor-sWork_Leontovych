/**
 * Збирає HTML-документ для ізольованого iframe, у якому виконується
 * анімація креативу. Функції тут чисті — без DOM і мережі.
 */

export type SandboxMode = 'preview' | 'capture'

export interface SandboxLayer {
  elementId: string
  type: 'text' | 'image'
  name?: string
  /** Тільки data:-URL. Інші джерела CSP документа не завантажить. */
  src?: string
  text?: string
  x: number
  y: number
  zIndex: number
  width?: number
  height?: number
  opacity?: number
  rotation?: number
  visible?: boolean
  fontSize?: number
  fontFamily?: string
  color?: string
  fontWeight?: string
  textAlign?: string
}

export interface SandboxConfig {
  /** Випадковий ідентифікатор сеансу: за ним батьківське вікно відрізняє свої повідомлення. */
  token: string
  mode: SandboxMode
  width: number
  height: number
  background: string
  borderStyle: string
  borderColor: string
  /** Користувацький код анімації: ланцюжок викликів після `timeline`. Недовірений. */
  code: string
  /** Користувацький CSS проєкту. Недовірений. */
  cssCode: string
  layers: SandboxLayer[]
}

export interface SandboxSources {
  /** Мініфікований GSAP, вбудовується в документ, бо мережа в iframe заборонена. */
  gsapSource: string
  /** Вміст runtime.js. */
  runtimeSource: string
}

/**
 * CSP документа всередині iframe:
 *  - default-src 'none' забороняє fetch/XHR/WebSocket, фрейми, шрифти й медіа;
 *  - зображення дозволені лише з data:-URL;
 *  - unsafe-eval потрібен, бо код анімації виконується через new Function.
 */
export const SANDBOX_CONTENT_SECURITY_POLICY = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data:',
  "form-action 'none'",
  "base-uri 'none'"
].join('; ')

/**
 * JSON для вставки всередину <script type="application/json">.
 * Символ «<» екранується, щоб рядок «</script>» у даних не закрив тег.
 */
export const serializeForInlineScript = (value: unknown): string => (
  JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
)

/** Екранує закривальні теги всередині вбудованого JS- або CSS-тексту. */
const escapeClosingTag = (source: string, tagName: 'script' | 'style'): string => (
  source.replace(new RegExp(`</(${tagName})`, 'gi'), '<\\/$1')
)

/**
 * Будує повний HTML-документ для атрибута srcdoc.
 *
 * @example
 * const html = buildSandboxDocument(config, { gsapSource, runtimeSource })
 * iframe.srcdoc = html
 */
export const buildSandboxDocument = (config: SandboxConfig, sources: SandboxSources): string => {
  const baseStyles = `
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: transparent; }
  `

  return [
    '<!DOCTYPE html>',
    '<html>',
    '<head>',
    '<meta charset="UTF-8">',
    `<meta http-equiv="Content-Security-Policy" content="${SANDBOX_CONTENT_SECURITY_POLICY}">`,
    `<style>${baseStyles}</style>`,
    `<style id="creative-css">${escapeClosingTag(config.cssCode || '', 'style')}</style>`,
    '</head>',
    '<body>',
    `<script type="application/json" id="creative-config">${serializeForInlineScript(config)}</script>`,
    `<script>${escapeClosingTag(sources.gsapSource, 'script')}</script>`,
    `<script>${escapeClosingTag(sources.runtimeSource, 'script')}</script>`,
    '</body>',
    '</html>'
  ].join('\n')
}

interface LayerInput {
  id?: string | number
  elementId?: string
  name?: string
  type?: string
  base64?: string
  url?: string
  zIndex?: number
  x?: number
  y?: number
  width?: number
  height?: number
  opacity?: number
  visible?: boolean
  rotation?: number
  text?: string
  fontSize?: number
  fontFamily?: string
  color?: string
  fontWeight?: string
  textAlign?: string
}

/**
 * Перетворює шари застосунку на шари пісочниці: сортує за zIndex, гарантує
 * elementId і лишає зображенням тільки data:-URL.
 *
 * @example
 * const layers = toSandboxLayers(project.images)
 */
export const toSandboxLayers = (layers: LayerInput[]): SandboxLayer[] => (
  [...layers]
    .sort((left, right) => (left.zIndex || 0) - (right.zIndex || 0))
    .map((layer, index) => {
      const source = layer.base64 || layer.url || ''

      return {
        elementId: String(layer.elementId || layer.id || `layer-${index}`),
        type: layer.type === 'text' ? 'text' : 'image',
        name: layer.name,
        src: source.startsWith('data:') ? source : '',
        text: layer.text,
        x: layer.x || 0,
        y: layer.y || 0,
        zIndex: layer.zIndex ?? index,
        width: layer.width,
        height: layer.height,
        opacity: layer.opacity,
        rotation: layer.rotation,
        visible: layer.visible,
        fontSize: layer.fontSize,
        fontFamily: layer.fontFamily,
        color: layer.color,
        fontWeight: layer.fontWeight,
        textAlign: layer.textAlign
      }
    })
)
