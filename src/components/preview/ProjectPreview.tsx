import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, AlertTriangle, Pause, Play, Repeat2 } from 'lucide-react'
import { CANVAS_DIMENSIONS, DEFAULT_CODE } from '../shared/utils/constants'
import {
  createSandboxSession,
  inlineLayerImages,
  toSandboxLayers,
  type SandboxSession
} from '../../lib/creativeSandbox'
import { hydrateLayerAssets } from '../../services/assetService'
import desktopMonitorUrl from '../../assets/preview/desktop-monitor.png'
import phonePortraitUrl from '../../assets/preview/phone-portrait.png'
import './ProjectPreview.css'

type PreviewFormat = 'landscape' | 'portrait'

interface PreviewLayer {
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
  textAlign?: CanvasTextAlign
}

interface ProjectPreviewProps {
  projectName?: string
  images?: PreviewLayer[]
  code?: string
  cssCode?: string
  format?: PreviewFormat
  sourceFormat?: PreviewFormat
  sceneBackground?: string
  sceneBorderStyle?: string
  sceneBorderColor?: string
  onBack: () => void
}

const getCanvasDimensions = (format: PreviewFormat) => (
  CANVAS_DIMENSIONS[format] || CANVAS_DIMENSIONS.landscape
)

const PLAYBACK_RATES = [0.5, 1, 1.5, 2]

const formatTimelineTime = (seconds: number) => {
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? seconds : 0
  const minutes = Math.floor(safeSeconds / 60)
  const remainingSeconds = safeSeconds - minutes * 60

  return `${String(minutes).padStart(2, '0')}:${remainingSeconds.toFixed(1).padStart(4, '0')}`
}

/**
 * Renders a routed project preview inside the matching device mockup.
 *
 * Код анімації та CSS проєкту виконуються не тут, а в ізольованому iframe
 * (див. lib/creativeSandbox): компонент лише надсилає команди керування і
 * відображає стан, який повертає пісочниця.
 */
const ProjectPreview = ({
  projectName = 'Creative',
  images = [],
  code = DEFAULT_CODE,
  cssCode = '',
  format = 'landscape',
  sourceFormat = 'landscape',
  sceneBackground = '#ffffff',
  sceneBorderStyle = 'none',
  sceneBorderColor = '#000000',
  onBack
}: ProjectPreviewProps) => {
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const sessionRef = useRef<SandboxSession | null>(null)
  const playbackRateRef = useRef(1)
  const isLoopingRef = useRef(false)
  const [isReady, setIsReady] = useState(false)
  const [stageScale, setStageScale] = useState(1)
  const [animationError, setAnimationError] = useState('')
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isLooping, setIsLooping] = useState(false)

  const canvasDimensions = getCanvasDimensions(format)
  const sourceDimensions = getCanvasDimensions(sourceFormat)
  const isPortraitPreview = format === 'portrait'
  const deviceMockupUrl = isPortraitPreview ? phonePortraitUrl : desktopMonitorUrl
  const deviceMockupLabel = isPortraitPreview ? 'phone' : 'desktop monitor'

  const preparedLayers = useMemo(() => {
    const scaleX = canvasDimensions.width / sourceDimensions.width
    const scaleY = canvasDimensions.height / sourceDimensions.height
    const fontScale = Math.min(scaleX, scaleY)

    return [...images]
      .sort((leftLayer, rightLayer) => (leftLayer.zIndex || 0) - (rightLayer.zIndex || 0))
      .map((layer, index) => ({
        ...layer,
        elementId: layer.elementId || String(layer.id || `preview-layer-${index}`),
        zIndex: layer.zIndex ?? index,
        x: (layer.x || 0) * scaleX,
        y: (layer.y || 0) * scaleY,
        width: layer.width ? layer.width * scaleX : undefined,
        height: layer.height ? layer.height * scaleY : undefined,
        fontSize: layer.fontSize ? layer.fontSize * fontScale : 16
      }))
  }, [canvasDimensions.height, canvasDimensions.width, images, sourceDimensions.height, sourceDimensions.width])

  useEffect(() => {
    const updateScale = () => {
      try {
        const viewport = viewportRef.current

        if (!viewport) {
          return
        }

        const viewportRect = viewport.getBoundingClientRect()
        const nextScale = Math.max(
          viewportRect.width / canvasDimensions.width,
          viewportRect.height / canvasDimensions.height
        ) * 1.01

        setStageScale(Number.isFinite(nextScale) && nextScale > 0 ? nextScale : 1)
      } catch {
        setStageScale(1)
      }
    }

    updateScale()

    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(updateScale)
      : null

    if (resizeObserver && viewportRef.current) {
      resizeObserver.observe(viewportRef.current)
    }

    window.addEventListener('resize', updateScale)

    return () => {
      resizeObserver?.disconnect()
      window.removeEventListener('resize', updateScale)
    }
  }, [canvasDimensions.height, canvasDimensions.width])

  useEffect(() => {
    let isCancelled = false
    let session: SandboxSession | null = null

    setAnimationError('')
    setCurrentTime(0)
    setDuration(0)
    setIsPlaying(false)
    setIsReady(false)

    const startSandbox = async () => {
      try {
        const frame = frameRef.current

        if (!frame) {
          return
        }

        // Файли зі Storage довантажуються (з кешу сеансу), після чого зображення
        // перетворюються на data:-URL: ні Storage, ні blob:-посилання застосунку
        // всередині iframe недоступні.
        const layersWithImages = await inlineLayerImages(await hydrateLayerAssets(preparedLayers))

        if (isCancelled) {
          return
        }

        session = createSandboxSession({
          iframe: frame,
          config: {
            mode: 'preview',
            width: canvasDimensions.width,
            height: canvasDimensions.height,
            background: sceneBackground,
            borderStyle: sceneBorderStyle,
            borderColor: sceneBorderColor,
            code: code || DEFAULT_CODE,
            cssCode,
            layers: toSandboxLayers(layersWithImages)
          },
          onState: (state) => {
            if (isCancelled) {
              return
            }

            setCurrentTime(state.time)
            setDuration(state.duration)
            setIsPlaying(state.playing)
          },
          onError: (message) => {
            if (!isCancelled) {
              setAnimationError(message)
            }
          }
        })
        sessionRef.current = session

        const nextDuration = await session.ready

        if (isCancelled) {
          return
        }

        const hasTimeline = preparedLayers.length > 0

        setDuration(nextDuration)
        setIsReady(hasTimeline)
        setIsPlaying(hasTimeline && nextDuration > 0)
        session.send('rate', playbackRateRef.current)

        if (isLoopingRef.current) {
          session.send('loop', true)
        }
      } catch (error) {
        if (!isCancelled) {
          setAnimationError(error instanceof Error ? error.message : 'Unable to run the preview animation.')
        }
      }
    }

    void startSandbox()

    return () => {
      isCancelled = true
      sessionRef.current = null
      session?.dispose()
    }
  }, [
    code,
    cssCode,
    preparedLayers,
    canvasDimensions.width,
    canvasDimensions.height,
    sceneBackground,
    sceneBorderStyle,
    sceneBorderColor
  ])

  const handleTogglePlayback = () => {
    sessionRef.current?.send('toggle')
  }

  const handlePlaybackRateChange = (nextRate: number) => {
    playbackRateRef.current = nextRate
    setPlaybackRate(nextRate)
    sessionRef.current?.send('rate', nextRate)
  }

  const handleToggleLoop = () => {
    const nextLooping = !isLoopingRef.current

    isLoopingRef.current = nextLooping
    setIsLooping(nextLooping)
    sessionRef.current?.send('loop', nextLooping)
  }

  const handleTimelineSeek = (value: string) => {
    const nextTime = Number(value)

    if (!sessionRef.current || Number.isNaN(nextTime)) {
      return
    }

    setCurrentTime(nextTime)
    sessionRef.current.send('seek', nextTime)
  }

  return (
    <main className="project-preview-page theme-dark">
      <header className="project-preview-header">
        <button type="button" className="project-preview-back" onClick={onBack}>
          <ArrowLeft size={16} />
          Back to studio
        </button>

        <div className="project-preview-title">
          <span>Routed preview</span>
          <strong>{projectName}</strong>
        </div>
      </header>

      <section
        className={`project-preview-monitor-shell ${
          isPortraitPreview ? 'project-preview-monitor-shell--portrait' : 'project-preview-monitor-shell--landscape'
        }`}
        aria-label={`${projectName} preview`}
      >
        <img
          className="project-preview-monitor-image"
          src={deviceMockupUrl}
          alt=""
          aria-label={`${deviceMockupLabel} mockup`}
          aria-hidden="true"
        />

        <div className="project-preview-screen" ref={viewportRef}>
          <iframe
            ref={frameRef}
            className="project-preview-stage"
            title={`${projectName} preview`}
            sandbox="allow-scripts"
            style={{
              width: `${canvasDimensions.width}px`,
              height: `${canvasDimensions.height}px`,
              transform: `translate(-50%, -50%) scale(${stageScale})`
            }}
          />
        </div>
      </section>

      <section className="project-preview-controls" aria-label="Preview timeline controls">
        <button
          type="button"
          className="project-preview-control-button"
          onClick={handleTogglePlayback}
          disabled={!isReady || Boolean(animationError)}
          aria-label={isPlaying ? 'Pause preview timeline' : 'Play preview timeline'}
        >
          {isPlaying ? <Pause size={16} /> : <Play size={16} />}
        </button>

        <button
          type="button"
          className={`project-preview-control-button project-preview-loop-button ${isLooping ? 'active' : ''}`}
          onClick={handleToggleLoop}
          disabled={!isReady || Boolean(animationError)}
          aria-label={isLooping ? 'Disable preview autoplay repeat' : 'Enable preview autoplay repeat'}
          aria-pressed={isLooping}
        >
          <Repeat2 size={16} />
        </button>

        <div className="project-preview-timeline-control">
          <div className="project-preview-time-row">
            <span>{formatTimelineTime(currentTime)}</span>
            <span>{formatTimelineTime(duration)}</span>
          </div>
          <input
            type="range"
            min="0"
            max={Math.max(duration, 0.01)}
            step="0.01"
            value={Math.min(currentTime, Math.max(duration, 0.01))}
            onChange={(event) => handleTimelineSeek(event.target.value)}
            disabled={!isReady || Boolean(animationError)}
            aria-label="Seek preview timeline"
          />
        </div>

        <div className="project-preview-speed-control" aria-label="Playback speed">
          {PLAYBACK_RATES.map((rate) => (
            <button
              key={rate}
              type="button"
              className={`project-preview-speed-button ${playbackRate === rate ? 'active' : ''}`}
              onClick={() => handlePlaybackRateChange(rate)}
              disabled={!isReady || Boolean(animationError)}
            >
              {rate}x
            </button>
          ))}
        </div>
      </section>

      {animationError && (
        <div className="project-preview-error" role="alert">
          <AlertTriangle size={16} />
          <span>{animationError}</span>
        </div>
      )}
    </main>
  )
}

export default ProjectPreview
