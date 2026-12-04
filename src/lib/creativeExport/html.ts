/**
 * Збирає автономний HTML-файл креативу для експорту.
 *
 * Раніше в застосунку було два майже однакових шаблони (експорт із редактора
 * та зі списку проєктів), які розходилися в деталях і підставляли назви, тексти
 * й код без екранування. Тепер шаблон один, а всі користувацькі значення
 * екрануються відповідно до місця вставки.
 *
 * Формат файлу розуміє імпорт (components/project/importProjectHtml.ts):
 *  - шари лежать у #preview-canvas і мають атрибут data-image-index;
 *  - код анімації записаний як `const code = "...";`;
 *  - CSS проєкту обмежений маркерами CREATIVE_CSS_START / CREATIVE_CSS_END.
 */

export const CREATIVE_CSS_START = '/* creative-css:start */'
export const CREATIVE_CSS_END = '/* creative-css:end */'

const GSAP_CDN_URL = 'https://cdnjs.cloudflare.com/ajax/libs/gsap/3.12.2/gsap.min.js'

export interface CreativeHtmlLayer {
  id?: string | number
  elementId?: string
  name?: string
  type?: string
  base64?: string
  url?: string
  text?: string
  x?: number
  y?: number
  zIndex?: number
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

export interface CreativeHtmlInput {
  name: string
  width: number
  height: number
  background: string
  borderStyle: string
  borderColor: string
  /** Користувацький CSS проєкту. */
  cssCode: string
  /** Користувацький код анімації: ланцюжок викликів після `timeline`. */
  code: string
  layers: CreativeHtmlLayer[]
}

/** Екранує текст для вставки в HTML-розмітку та значення атрибутів. */
export const escapeHtml = (value: unknown): string => (
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
)

/** Значення CSS-властивості: без символів, якими можна дописати інші оголошення чи правила. */
const cssValue = (value: unknown, fallback: string): string => {
  const cleaned = String(value ?? '').replace(/[;{}<>]/g, '').replace(/\s+/g, ' ').trim()
  return cleaned || fallback
}

const cssNumber = (value: unknown, fallback: number): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** JSON-рядок для вставки в <script>: «<» екранується, щоб «</script>» у коді не закрив тег. */
const toScriptString = (value: string): string => JSON.stringify(value).replace(/</g, '\\u003c')

const toStyleAttribute = (declarations: Array<[string, string | number | null]>): string => (
  declarations
    .filter(([, value]) => value !== null && value !== '')
    .map(([property, value]) => `${property}: ${value};`)
    .join(' ')
)

const renderLayer = (layer: CreativeHtmlLayer, index: number, width: number, height: number): string => {
  const elementId = String(layer.elementId || layer.id || `layer-${index}`)
  const isText = layer.type === 'text'
  const rotation = cssNumber(layer.rotation, 0)
  const shared: Array<[string, string | number | null]> = [
    ['display', layer.visible === false ? 'none' : null],
    ['z-index', cssNumber(layer.zIndex, index)],
    ['left', `${cssNumber(layer.x, 0)}px`],
    ['top', `${cssNumber(layer.y, 0)}px`],
    ['opacity', cssNumber(layer.opacity, 1)],
    ['transform', rotation ? `rotate(${rotation}deg)` : 'none'],
    ['transform-origin', 'center center']
  ]
  const attributes = [
    `id="${escapeHtml(elementId)}"`,
    `data-image-index="${index}"`,
    `data-layer-name="${escapeHtml(layer.name || '')}"`
  ]

  if (isText) {
    const style = toStyleAttribute([
      ...shared,
      ['width', layer.width ? `${cssNumber(layer.width, 0)}px` : 'auto'],
      ['font-size', `${cssNumber(layer.fontSize, 16)}px`],
      ['font-family', cssValue(layer.fontFamily, 'Arial')],
      ['color', cssValue(layer.color, '#000000')],
      ['font-weight', cssValue(layer.fontWeight, 'normal')],
      ['text-align', cssValue(layer.textAlign, 'left')]
    ])

    return `      <div ${attributes.join(' ')} class="preview-text" style="${escapeHtml(style)}">${escapeHtml(layer.text || '')}</div>`
  }

  const style = toStyleAttribute([
    ...shared,
    ['width', layer.width ? `${cssNumber(layer.width, 0)}px` : null],
    ['max-width', layer.width ? null : `${width}px`],
    ['height', layer.height ? `${cssNumber(layer.height, 0)}px` : null],
    ['max-height', layer.height ? null : `${height}px`],
    ['object-fit', 'contain']
  ])
  const source = layer.base64 || layer.url || ''

  return `      <img ${attributes.join(' ')} class="preview-image" src="${escapeHtml(source)}" alt="${escapeHtml(layer.name || '')}" style="${escapeHtml(style)}" />`
}

/**
 * Будує HTML-документ експортованого креативу.
 *
 * @example
 * const html = buildCreativeHtml({ name, width: 1024, height: 600, background, borderStyle, borderColor, cssCode, code, layers })
 */
export const buildCreativeHtml = (input: CreativeHtmlInput): string => {
  const width = cssNumber(input.width, 1024)
  const height = cssNumber(input.height, 600)
  const borderStyle = cssValue(input.borderStyle, 'none')
  const border = borderStyle !== 'none' ? `1px ${borderStyle} ${cssValue(input.borderColor, '#000000')}` : 'none'
  const projectCss = String(input.cssCode || '').replace(/<\/(style)/gi, '<\\/$1')
  const layers = [...input.layers].sort((left, right) => (left.zIndex || 0) - (right.zIndex || 0))

  return `<!DOCTYPE html>
<html>
<head>
  <title>${escapeHtml(input.name || 'Creative')}</title>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <script src="${GSAP_CDN_URL}"></script>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
    }
    body {
      background: #1a1a1a;
      font-family: system-ui, sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .preview-wrapper {
      width: 100vw;
      height: 100vh;
      position: relative;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .preview-container {
      width: ${width}px;
      height: ${height}px;
      background-color: ${cssValue(input.background, '#ffffff')};
      border: ${border};
      position: relative;
      overflow: hidden;
      transform-origin: center center;
    }
    .preview-image {
      position: absolute;
      object-fit: contain;
      display: block;
    }
    .preview-text {
      position: absolute;
      display: block;
      white-space: pre-wrap;
      word-wrap: break-word;
    }
    ${CREATIVE_CSS_START}
${projectCss}
    ${CREATIVE_CSS_END}
  </style>
</head>
<body>
  <div class="preview-wrapper">
    <div class="preview-container" id="preview-canvas">
${layers.map((layer, index) => renderLayer(layer, index, width, height)).join('\n')}
    </div>
  </div>
  <script>
    const code = ${toScriptString(input.code || '')};
    const container = document.getElementById('preview-canvas');

    function updateScale() {
      const scale = Math.min(window.innerWidth / ${width}, window.innerHeight / ${height});
      container.style.transform = 'scale(' + scale + ')';
    }

    function runAnimation() {
      try {
        const factory = new Function('gsap', 'images', 'container', 'const timeline = gsap.timeline()\\ntimeline' + code + '\\nreturn timeline');
        const timeline = factory(gsap, [], container);

        if (timeline && typeof timeline.play === 'function') {
          timeline.play();
        }
      } catch (error) {
        console.error('Animation error:', error);
      }
    }

    window.addEventListener('resize', updateScale);
    updateScale();

    // Анімація стартує після завантаження зображень; якщо їх немає — одразу.
    const pendingImages = Array.from(container.querySelectorAll('img')).filter(function (image) {
      return !image.complete;
    });

    if (pendingImages.length === 0) {
      runAnimation();
    } else {
      let remaining = pendingImages.length;
      const handleSettled = function () {
        remaining -= 1;

        if (remaining === 0) {
          runAnimation();
        }
      };

      pendingImages.forEach(function (image) {
        image.addEventListener('load', handleSettled, { once: true });
        image.addEventListener('error', handleSettled, { once: true });
      });
    }
  </script>
</body>
</html>
`
}
