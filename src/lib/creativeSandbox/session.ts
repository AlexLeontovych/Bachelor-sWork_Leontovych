/**
 * Сеанс ізольованого виконання креативу.
 *
 * Код анімації та CSS проєкту пише користувач, і проєкт може відкрити інший
 * учасник простору. Раніше цей код виконувався через new Function прямо в
 * застосунку й мав доступ до токена входу в localStorage (знахідка аудиту C-6).
 * Тепер він виконується в iframe з sandbox="allow-scripts": без allow-same-origin
 * документ отримує непрозоре походження і не бачить сховище та DOM застосунку.
 *
 * Обмін із iframe йде лише через postMessage:
 *   iframe → застосунок: ready { duration } | state { time, duration, playing }
 *                         | error { message } | frame { requestId, bitmap | error }
 *   застосунок → iframe: command { name: toggle | rate | loop | seek | capture, value, requestId }
 *
 * Усе, що надходить з iframe, вважається недовіреним: числа приводяться до
 * скінченних значень, текст помилки показується як звичайний текст.
 */
import gsapSource from 'gsap/dist/gsap.min.js?raw'
import runtimeSource from './runtime.js?raw'
import { buildSandboxDocument, type SandboxConfig } from './document'

const CHANNEL = 'creative-sandbox'
const READY_TIMEOUT_MS = 15000
const FRAME_TIMEOUT_MS = 10000

export interface SandboxState {
  time: number
  duration: number
  playing: boolean
}

export type SandboxCommand = 'toggle' | 'rate' | 'loop' | 'seek'

export interface SandboxSessionOptions {
  config: Omit<SandboxConfig, 'token'>
  /** Видимий iframe для превʼю. Якщо не передано, створюється прихований (експорт кадрів). */
  iframe?: HTMLIFrameElement
  onState?: (state: SandboxState) => void
  onError?: (message: string) => void
}

export interface SandboxSession {
  /** Тривалість анімації в секундах; відхиляється, якщо креатив не запустився. */
  ready: Promise<number>
  send: (name: SandboxCommand, value?: number | boolean) => void
  /** Знімок кадру в заданий момент часу. Працює лише в режимі capture. */
  captureFrame: (time: number) => Promise<ImageBitmap>
  dispose: () => void
}

const toFiniteNumber = (value: unknown): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const toMessageText = (value: unknown, fallback: string): string => (
  typeof value === 'string' && value.trim() ? value.slice(0, 500) : fallback
)

const createToken = (): string => (
  typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`
)

const createHiddenIframe = (width: number, height: number): HTMLIFrameElement => {
  const iframe = document.createElement('iframe')

  iframe.setAttribute('aria-hidden', 'true')
  iframe.tabIndex = -1
  Object.assign(iframe.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: `${width}px`,
    height: `${height}px`,
    border: '0'
  })

  return iframe
}

/**
 * Запускає креатив у пісочниці.
 *
 * @example
 * const session = createSandboxSession({ config, iframe, onState: setPlaybackState })
 * await session.ready
 * session.send('seek', 1.5)
 * session.dispose()
 */
export const createSandboxSession = ({ config, iframe, onState, onError }: SandboxSessionOptions): SandboxSession => {
  const token = createToken()
  const ownsIframe = !iframe
  const frame = iframe ?? createHiddenIframe(config.width, config.height)
  const pendingFrames = new Map<number, { resolve: (bitmap: ImageBitmap) => void; reject: (error: Error) => void; timer: number }>()
  let nextRequestId = 1
  let isDisposed = false
  let isReady = false
  let resolveReady: (duration: number) => void = () => {}
  let rejectReady: (error: Error) => void = () => {}

  const ready = new Promise<number>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })

  // Якщо результат готовності ніхто не чекає (превʼю), помилка все одно дійде через onError.
  ready.catch(() => {})

  const readyTimer = window.setTimeout(() => {
    rejectReady(new Error('The creative did not start in time.'))
  }, READY_TIMEOUT_MS)

  const handleMessage = (event: MessageEvent) => {
    const data = event.data

    if (event.source !== frame.contentWindow || !data || data.channel !== CHANNEL || data.token !== token) {
      return
    }

    if (data.type === 'ready') {
      isReady = true
      window.clearTimeout(readyTimer)
      resolveReady(toFiniteNumber(data.duration))
      return
    }

    if (data.type === 'state') {
      onState?.({
        time: toFiniteNumber(data.time),
        duration: toFiniteNumber(data.duration),
        playing: data.playing === true
      })
      return
    }

    if (data.type === 'error') {
      const message = toMessageText(data.message, 'Unable to run the creative.')

      if (!isReady) {
        window.clearTimeout(readyTimer)
        rejectReady(new Error(message))
      }

      onError?.(message)
      return
    }

    if (data.type === 'frame') {
      const pending = pendingFrames.get(Number(data.requestId))

      if (!pending) {
        return
      }

      pendingFrames.delete(Number(data.requestId))
      window.clearTimeout(pending.timer)

      if (typeof ImageBitmap !== 'undefined' && data.bitmap instanceof ImageBitmap) {
        pending.resolve(data.bitmap)
      } else {
        pending.reject(new Error(toMessageText(data.error, 'Frame capture failed.')))
      }
    }
  }

  const post = (name: string, value?: number | boolean, requestId?: number) => {
    if (isDisposed) {
      return
    }

    // Походження iframe непрозоре ("null"), тому адресат задається як '*'.
    // У повідомленні немає нічого, крім команди керування анімацією.
    frame.contentWindow?.postMessage({ channel: CHANNEL, token, type: 'command', name, value, requestId }, '*')
  }

  window.addEventListener('message', handleMessage)

  // sandbox виставляється до srcdoc: інакше документ встиг би завантажитися без обмежень.
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.srcdoc = buildSandboxDocument({ ...config, token }, { gsapSource, runtimeSource })

  if (ownsIframe) {
    document.body.appendChild(frame)
  }

  return {
    ready,

    send: (name, value) => post(name, value),

    captureFrame: (time) => new Promise<ImageBitmap>((resolve, reject) => {
      if (isDisposed) {
        reject(new Error('The export session is closed.'))
        return
      }

      const requestId = nextRequestId++
      const timer = window.setTimeout(() => {
        pendingFrames.delete(requestId)
        reject(new Error('Frame capture timed out.'))
      }, FRAME_TIMEOUT_MS)

      pendingFrames.set(requestId, { resolve, reject, timer })
      post('capture', time, requestId)
    }),

    dispose: () => {
      if (isDisposed) {
        return
      }

      isDisposed = true
      window.clearTimeout(readyTimer)
      window.removeEventListener('message', handleMessage)
      pendingFrames.forEach((pending) => {
        window.clearTimeout(pending.timer)
        pending.reject(new Error('The export session is closed.'))
      })
      pendingFrames.clear()

      if (ownsIframe) {
        frame.remove()
      } else {
        frame.removeAttribute('srcdoc')
      }
    }
  }
}

interface ImageLayerSource {
  type?: string
  base64?: string
  url?: string
}

const blobToDataUrl = (blob: Blob): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader()
  reader.onload = () => resolve(String(reader.result || ''))
  reader.onerror = () => reject(reader.error || new Error('Unable to read the image.'))
  reader.readAsDataURL(blob)
})

/**
 * Готує зображення шарів до передачі в пісочницю: усе, що не є data:-URL
 * (зокрема blob:-посилання редактора), завантажується тут і перетворюється
 * на data:-URL. У самому iframe мережа й blob:-посилання застосунку недоступні.
 *
 * @example
 * const layers = await inlineLayerImages(project.images)
 */
export const inlineLayerImages = async <T extends ImageLayerSource>(layers: T[]): Promise<T[]> => Promise.all(
  layers.map(async (layer) => {
    if (layer.type === 'text') {
      return layer
    }

    const source = layer.base64 || layer.url || ''

    if (!source || source.startsWith('data:')) {
      return { ...layer, base64: source }
    }

    try {
      const response = await fetch(source)
      return { ...layer, base64: await blobToDataUrl(await response.blob()) }
    } catch {
      // Зображення, яке не вдалося завантажити, показується порожнім, а не ламає превʼю.
      return { ...layer, base64: '' }
    }
  })
)
