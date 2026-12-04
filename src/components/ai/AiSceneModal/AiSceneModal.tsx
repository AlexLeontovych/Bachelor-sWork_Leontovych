import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Check, ImageOff, Play, RefreshCw, Search, Sparkles, Square, Wand2, X } from 'lucide-react'
import { AiGenerationError, generateScene, getWorkspaceTextModels, type GenerationMeta } from '../../../services/aiService'
import { getBrand, listBrands, type BrandSummary } from '../../../services/brandService'
import {
  StockPhotoError,
  createShapeSource,
  downloadStockPhoto,
  searchStockPhotos
} from '../../../services/stockPhotoService'
import type { BrandStyle } from '../../../features/brand/brandKit'
import { toWebAnimation } from '../../../features/aiScene/presetKeyframes'
import {
  MAX_DESCRIPTION_LENGTH,
  SCENE_CANVAS,
  ScenePlanError,
  brandFontFamilies,
  buildSceneVariables,
  buildShapeSvg,
  humanizeId,
  normalizeScenePlan,
  scheduleScene,
  toStockSource,
  type Scene,
  type SceneFormat,
  type SceneImage,
  type SceneSource
} from '../../../features/aiScene/sceneModel'
import {
  MAX_SEARCH_PAGE,
  STOCK_PROVIDERS,
  orientationForBox,
  sanitizeStockQuery,
  type StockPhoto
} from '../../../../supabase/functions/_shared/stockPhotos'
import '../AiCopyModal/AiCopyModal.css'
import './AiSceneModal.css'

type TextModel = Awaited<ReturnType<typeof getWorkspaceTextModels>>[number]

export interface SceneApplication {
  scene: Scene
  /** Файли фото та фігур за ідентифікатором елемента сцени. */
  sources: Record<string, SceneSource>
  /** true — сцена замінює шари й анімацію проєкту, false — лягає поверх. */
  replace: boolean
}

interface AiSceneModalProps {
  workspaceId: string | null
  projectId?: string | null
  projectName?: string
  screenFormat: SceneFormat
  existingLayerCount: number
  /** У проєкті є код анімації, написаний вручну: застосування сцени його замінить. */
  hasCustomCode: boolean
  onApply: (application: SceneApplication) => void
  onClose: () => void
}

const LANGUAGES = ['Ukrainian', 'English', 'Polish', 'German', 'Spanish']
const DRAFT_STORAGE_PREFIX = 'cws-ai-scene:'

type Phase = 'idle' | 'designing' | 'searching' | 'ready'

const readDraft = (projectId?: string | null): { description: string; language: string } => {
  const empty = { description: '', language: LANGUAGES[0] }
  if (!projectId) return empty
  try {
    const stored = window.localStorage.getItem(DRAFT_STORAGE_PREFIX + projectId)
    return stored ? { ...empty, ...JSON.parse(stored) } : empty
  } catch {
    return empty
  }
}

const storeDraft = (projectId: string | null | undefined, draft: { description: string; language: string }) => {
  if (!projectId) return
  try {
    window.localStorage.setItem(DRAFT_STORAGE_PREFIX + projectId, JSON.stringify(draft))
  } catch {
    // сховище недоступне — опис просто не збережеться між відкриттями
  }
}

const describeModel = (model: TextModel) => {
  if (model.tier === 'paid') return `${model.name} · ${model.creditsPerRequest} credits`
  return model.dailyRequestLimit === null ? `${model.name} · free` : `${model.name} · free, ${model.dailyRequestLimit} a day`
}

const describeMeta = (meta: GenerationMeta) => {
  if (meta.creditsCharged > 0) return `${meta.model.name} · ${meta.creditsCharged} credits charged, ${meta.creditBalance} left`
  if (meta.remainingToday !== null) return `${meta.model.name} · ${meta.remainingToday} free requests left today`
  return meta.model.name
}

const AiSceneModal = ({
  workspaceId,
  projectId,
  projectName,
  screenFormat,
  existingLayerCount,
  hasCustomCode,
  onApply,
  onClose
}: AiSceneModalProps) => {
  const format: SceneFormat = screenFormat === 'portrait' ? 'portrait' : 'landscape'
  const canvas = SCENE_CANVAS[format]

  const [draft, setDraft] = useState(() => readDraft(projectId))
  const [models, setModels] = useState<TextModel[]>([])
  const [modelId, setModelId] = useState('')
  const [brands, setBrands] = useState<BrandSummary[]>([])
  const [brandId, setBrandId] = useState('')
  const [brandStyle, setBrandStyle] = useState<BrandStyle | null>(null)

  const [phase, setPhase] = useState<Phase>('idle')
  const [errorMessage, setErrorMessage] = useState('')
  const [photoMessage, setPhotoMessage] = useState('')
  const [scene, setScene] = useState<Scene | null>(null)
  const [meta, setMeta] = useState<GenerationMeta | null>(null)
  const [photos, setPhotos] = useState<Record<string, StockPhoto[]>>({})
  const [selected, setSelected] = useState<Record<string, number>>({})
  const [queries, setQueries] = useState<Record<string, string>>({})
  const [pages, setPages] = useState<Record<string, number>>({})
  const [searchingSlot, setSearchingSlot] = useState<string | null>(null)
  const [replace, setReplace] = useState(false)
  const [isApplying, setIsApplying] = useState(false)
  const [isPlaying, setIsPlaying] = useState(false)
  const [scale, setScale] = useState(0.5)

  const frameRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const animationsRef = useRef<Animation[]>([])
  const playTimerRef = useRef<number | null>(null)

  const isBusy = phase === 'designing' || phase === 'searching' || isApplying

  useEffect(() => {
    if (!workspaceId) return
    let isCurrent = true
    getWorkspaceTextModels(workspaceId)
      .then((loaded) => {
        if (isCurrent) setModels(loaded)
      })
      .catch(() => {
        // Без списку моделей генерація все одно працює: шлюз сам вибере доступну.
      })
    listBrands(workspaceId)
      .then((loaded) => {
        if (isCurrent) setBrands(loaded)
      })
      .catch(() => {
        // Без списку брендів сцена складається без стилю бренду.
      })
    return () => {
      isCurrent = false
    }
  }, [workspaceId])

  useEffect(() => {
    setBrandStyle(null)
    if (!brandId) return
    let isCurrent = true
    getBrand(brandId)
      .then((brand) => {
        if (isCurrent) setBrandStyle({ colors: brand.colors, fonts: brand.fonts })
      })
      .catch(() => {
        // Без стилю бренду модель сама підбирає палітру.
      })
    return () => {
      isCurrent = false
    }
  }, [brandId])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isBusy) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isBusy, onClose])

  // Сцена малюється в справжніх розмірах полотна і зменшується до ширини рамки.
  useEffect(() => {
    const frame = frameRef.current
    if (!frame || !scene) return
    const update = () => setScale(frame.clientWidth / canvas.width)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [scene, canvas.width])

  const stopPlayback = useCallback(() => {
    animationsRef.current.forEach((animation) => animation.cancel())
    animationsRef.current = []
    if (playTimerRef.current !== null) {
      window.clearTimeout(playTimerRef.current)
      playTimerRef.current = null
    }
    setIsPlaying(false)
  }, [])

  useEffect(() => stopPlayback, [stopPlayback])

  const schedule = useMemo(() => (scene ? scheduleScene(scene.animation) : { steps: [], total: 0 }), [scene])
  const imageElements = useMemo(
    () => (scene ? scene.elements.filter((element): element is SceneImage => element.type === 'image') : []),
    [scene]
  )

  const handlePlay = () => {
    const stage = stageRef.current
    if (!stage) return
    stopPlayback()

    animationsRef.current = schedule.steps.flatMap((step) => {
      const node = stage.querySelector<HTMLElement>(`[data-scene-id="${step.element}"]`)
      if (!node) return []
      const preset = toWebAnimation(step.preset)
      const timing = {
        duration: step.duration * 1000,
        delay: step.start * 1000,
        fill: 'both' as const,
        iterations: preset.iterations,
        direction: preset.direction
      }
      try {
        return [node.animate(preset.keyframes, { ...timing, easing: preset.easing })]
      } catch {
        return [node.animate(preset.keyframes, { ...timing, easing: preset.fallbackEasing })]
      }
    })

    setIsPlaying(true)
    playTimerRef.current = window.setTimeout(stopPlayback, schedule.total * 1000 + 600)
  }

  const applySearchResult = (result: { photosById: Record<string, StockPhoto[]> }, page: number) => {
    setPhotos((current) => ({ ...current, ...result.photosById }))
    setSelected((current) => ({ ...current, ...Object.fromEntries(Object.keys(result.photosById).map((id) => [id, 0])) }))
    setPages((current) => ({ ...current, ...Object.fromEntries(Object.keys(result.photosById).map((id) => [id, page])) }))
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    const description = draft.description.trim()
    if (!workspaceId || !description || isBusy) return

    stopPlayback()
    setPhase('designing')
    setErrorMessage('')
    setPhotoMessage('')
    storeDraft(projectId, draft)

    let nextScene: Scene
    try {
      const result = await generateScene({
        workspaceId,
        variables: buildSceneVariables({ description, format, language: draft.language, brand: brandId ? brandStyle : null }),
        modelId: modelId || null,
        projectId: projectId ?? null,
        brandId: brandId || null
      })
      nextScene = normalizeScenePlan(result.plan, format, { extraFonts: brandFontFamilies(brandId ? brandStyle : null) })
      setMeta(result.meta)
    } catch (error) {
      setErrorMessage(
        error instanceof AiGenerationError
          ? error.message
          : error instanceof ScenePlanError
            ? 'The model returned a scene that cannot be built. Try again or rephrase the description.'
            : 'Generation failed. Try again.'
      )
      setPhase(scene ? 'ready' : 'idle')
      return
    }

    const slots = nextScene.elements.filter((element): element is SceneImage => element.type === 'image')
    setScene(nextScene)
    setPhotos({})
    setSelected({})
    setPages({})
    setQueries(Object.fromEntries(slots.map((slot) => [slot.id, slot.query])))

    if (slots.length > 0) {
      setPhase('searching')
      try {
        const result = await searchStockPhotos({
          workspaceId,
          queries: slots.map((slot) => ({ id: slot.id, query: slot.query, orientation: orientationForBox(slot.width, slot.height) }))
        })
        applySearchResult(result, 1)
      } catch (error) {
        setPhotoMessage(error instanceof StockPhotoError ? error.message : 'Photo search failed. Try again.')
      }
    }
    setPhase('ready')
  }

  const handleSlotSearch = async (slot: SceneImage, page: number) => {
    const query = sanitizeStockQuery(queries[slot.id] ?? slot.query)
    if (!workspaceId || !query || searchingSlot) return

    setSearchingSlot(slot.id)
    setPhotoMessage('')
    try {
      const result = await searchStockPhotos({
        workspaceId,
        queries: [{ id: slot.id, query, orientation: orientationForBox(slot.width, slot.height) }],
        page
      })
      applySearchResult(result, page)
    } catch (error) {
      setPhotoMessage(error instanceof StockPhotoError ? error.message : 'Photo search failed. Try again.')
    } finally {
      setSearchingSlot(null)
    }
  }

  const chosenPhoto = (slotId: string): StockPhoto | null => photos[slotId]?.[selected[slotId] ?? 0] ?? null

  /** Фото, файл якого не відкрився, прибирається з кандидатів: застосувати його не вдалося б. */
  const dropBrokenPhoto = (slotId: string, externalId: string) => {
    setPhotos((current) => ({ ...current, [slotId]: (current[slotId] ?? []).filter((photo) => photo.externalId !== externalId) }))
    setSelected((current) => ({ ...current, [slotId]: 0 }))
  }

  const handleApply = async () => {
    if (!scene || !workspaceId || isBusy) return
    stopPlayback()
    setIsApplying(true)
    setErrorMessage('')

    const created: string[] = []
    try {
      const sources: Record<string, SceneSource> = {}
      await Promise.all(
        scene.elements.map(async (element) => {
          if (element.type === 'shape') {
            sources[element.id] = createShapeSource(buildShapeSvg(element))
            created.push(sources[element.id].url)
          } else if (element.type === 'image') {
            const photo = chosenPhoto(element.id)
            if (!photo) return
            const source = await downloadStockPhoto(workspaceId, photo, element.width, element.height)
            created.push(source.url)
            sources[element.id] = { ...source, stock: toStockSource(photo) }
          }
        })
      )
      onApply({ scene, sources, replace })
      onClose()
    } catch (error) {
      created.forEach((url) => URL.revokeObjectURL(url))
      setErrorMessage(error instanceof StockPhotoError ? error.message : 'The scene could not be applied. Try again.')
      setIsApplying(false)
    }
  }

  const missingPhotos = imageElements.filter((slot) => !chosenPhoto(slot.id)).length
  /** Бібліотеки, фото яких показано у вікні: їх треба назвати поруч із результатами пошуку. */
  const libraries = [...new Set(Object.values(photos).flat().map((photo) => photo.provider))].map((code) => STOCK_PROVIDERS[code])

  return (
    <div className="editor-modal-overlay" onClick={() => !isBusy && onClose()}>
      <div
        className="editor-modal ai-copy-modal ai-scene-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-scene-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="editor-modal-header">
          <div className="editor-modal-header-copy">
            <span className="editor-modal-eyebrow">
              <Wand2 size={14} />
              AI scene
            </span>
            <h2 className="editor-modal-title" id="ai-scene-title">Ad from a description</h2>
            <p className="editor-modal-description">
              Describe what the ad should show. You get the layout, the copy, stock photos and the animation as ordinary layers
              {projectName ? ` of “${projectName}”` : ''} that you can edit afterwards.
            </p>
          </div>
          <button type="button" className="editor-modal-close" onClick={onClose} aria-label="Close AI scene" disabled={isBusy}>
            <X size={18} />
          </button>
        </div>

        <div className="editor-modal-content ai-copy-content">
          <form className="ai-copy-form" onSubmit={handleSubmit}>
            <label className="ai-copy-field">
              <span>What should the ad show?</span>
              <textarea
                value={draft.description}
                onChange={(event) => setDraft((current) => ({ ...current, description: event.target.value }))}
                placeholder="A steel water bottle on an office desk. The headline says it keeps water cold all day, the button says “Shop now”. Calm, fresh colours."
                rows={7}
                maxLength={MAX_DESCRIPTION_LENGTH}
                required
              />
              <small>
                Name the product, the picture and what the text should say. Prices, dates and discounts are taken only from here.
              </small>
            </label>

            <div className="ai-scene-row">
              <label className="ai-copy-field">
                <span>Language</span>
                <select value={draft.language} onChange={(event) => setDraft((current) => ({ ...current, language: event.target.value }))}>
                  {LANGUAGES.map((language) => (
                    <option key={language} value={language}>{language}</option>
                  ))}
                </select>
              </label>

              <div className="ai-copy-field">
                <span>Canvas</span>
                <output className="ai-scene-canvas-size">{canvas.width} × {canvas.height}</output>
              </div>
            </div>

            {brands.length > 0 && (
              <label className="ai-copy-field">
                <span>Brand</span>
                <select value={brandId} onChange={(event) => setBrandId(event.target.value)}>
                  <option value="">No brand</option>
                  {brands.map((brand) => (
                    <option key={brand.id} value={brand.id}>{brand.name}</option>
                  ))}
                </select>
                <small>
                  {brandId
                    ? 'The scene uses the colours, fonts and tone of voice of the brand.'
                    : 'Pick a brand from the brand kit to design in its style.'}
                </small>
              </label>
            )}

            <label className="ai-copy-field">
              <span>Model</span>
              <select value={modelId} onChange={(event) => setModelId(event.target.value)}>
                <option value="">Automatic — free models first, then paid</option>
                {models.map((model) => (
                  <option key={model.id} value={model.id}>{describeModel(model)}</option>
                ))}
              </select>
            </label>

            <button type="submit" className="ai-copy-generate" disabled={!workspaceId || !draft.description.trim() || isBusy}>
              <Sparkles size={16} className={phase === 'designing' || phase === 'searching' ? 'ai-copy-spark is-busy' : 'ai-copy-spark'} />
              {phase === 'designing' ? 'Designing the scene…' : phase === 'searching' ? 'Looking for photos…' : scene ? 'Design again' : 'Design the ad'}
            </button>
          </form>

          <section className="ai-copy-results ai-scene-results" aria-live="polite" aria-busy={phase === 'designing' || phase === 'searching'}>
            {errorMessage && <div className="ai-copy-error" role="alert">{errorMessage}</div>}

            {phase === 'designing' && (
              <div
                className={`ai-scene-frame ai-scene-frame--${format} ai-scene-skeleton`}
                style={{ aspectRatio: `${canvas.width} / ${canvas.height}` }}
                aria-hidden="true"
              />
            )}

            {phase === 'idle' && !scene && !errorMessage && (
              <div className="ai-copy-empty">
                <Wand2 size={20} />
                <p>The scene appears here. Check it, swap the photos you do not like and apply it to the canvas.</p>
              </div>
            )}

            {scene && phase !== 'designing' && (
              <>
                <div
                  className={`ai-scene-frame ai-scene-frame--${format}`}
                  ref={frameRef}
                  style={{ aspectRatio: `${canvas.width} / ${canvas.height}` }}
                >
                  <div
                    className="ai-scene-stage"
                    ref={stageRef}
                    style={{ width: canvas.width, height: canvas.height, background: scene.background, transform: `scale(${scale})` }}
                  >
                    {scene.elements.map((element) => {
                      const box = { left: element.x, top: element.y, width: element.width }

                      if (element.type === 'text') {
                        return (
                          <div
                            key={element.id}
                            data-scene-id={element.id}
                            className="ai-scene-text"
                            style={{
                              ...box,
                              fontSize: element.fontSize,
                              fontFamily: element.font,
                              fontWeight: element.bold ? 'bold' : 'normal',
                              color: element.color,
                              textAlign: element.align
                            }}
                          >
                            {element.text}
                          </div>
                        )
                      }

                      if (element.type === 'shape') {
                        return (
                          <div key={element.id} data-scene-id={element.id} className="ai-scene-element" style={{ ...box, height: element.height }}>
                            <div
                              className="ai-scene-shape"
                              style={{ background: element.color, opacity: element.opacity, borderRadius: element.radius }}
                            />
                          </div>
                        )
                      }

                      const photo = chosenPhoto(element.id)
                      return (
                        <div
                          key={element.id}
                          data-scene-id={element.id}
                          className={`ai-scene-element${photo ? '' : ' ai-scene-photo-missing'}`}
                          style={{ ...box, height: element.height, background: photo?.avgColor ?? undefined }}
                        >
                          {photo ? (
                            <img src={photo.previewUrl} alt={photo.alt || element.query} draggable={false} />
                          ) : (
                            <span>
                              <ImageOff size={28} />
                              {phase === 'searching' ? 'Looking for a photo…' : 'No photo'}
                            </span>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="ai-scene-toolbar">
                  <button type="button" className="ai-copy-ghost" onClick={isPlaying ? stopPlayback : handlePlay} disabled={schedule.steps.length === 0}>
                    {isPlaying ? <Square size={14} /> : <Play size={14} />}
                    {isPlaying ? 'Stop' : 'Play animation'}
                  </button>
                  <span className="ai-copy-meta">
                    {schedule.steps.length} {schedule.steps.length === 1 ? 'step' : 'steps'} · {schedule.total.toFixed(1)} s
                  </span>
                </div>

                {photoMessage && <div className="ai-copy-error" role="alert">{photoMessage}</div>}

                {imageElements.length > 0 && (
                  <ul className="ai-scene-slots">
                    {imageElements.map((slot) => {
                      const candidates = photos[slot.id] ?? []
                      const photo = chosenPhoto(slot.id)
                      const page = pages[slot.id] ?? 1
                      const isSearching = searchingSlot === slot.id
                      const thumbHeight = 64
                      const thumbWidth = Math.round(Math.min(Math.max((thumbHeight * slot.width) / slot.height, 44), 128))

                      return (
                        <li key={slot.id} className="ai-scene-slot">
                          <form
                            className="ai-scene-slot-search"
                            onSubmit={(event) => {
                              event.preventDefault()
                              handleSlotSearch(slot, 1)
                            }}
                          >
                            <label htmlFor={`ai-scene-query-${slot.id}`}>{humanizeId(slot.id)}</label>
                            <input
                              id={`ai-scene-query-${slot.id}`}
                              type="text"
                              value={queries[slot.id] ?? ''}
                              onChange={(event) => setQueries((current) => ({ ...current, [slot.id]: event.target.value }))}
                              maxLength={80}
                              placeholder="Search words in English"
                            />
                            <button type="submit" className="ai-copy-ghost" disabled={isSearching || phase === 'searching' || !(queries[slot.id] ?? '').trim()}>
                              <Search size={14} />
                              Search
                            </button>
                          </form>

                          {candidates.length > 0 ? (
                            <>
                              <div className="ai-scene-thumbs" role="radiogroup" aria-label={`Photo for ${humanizeId(slot.id)}`}>
                                {candidates.map((candidate, index) => {
                                  const isChosen = (selected[slot.id] ?? 0) === index
                                  return (
                                    <button
                                      key={candidate.externalId}
                                      type="button"
                                      role="radio"
                                      aria-checked={isChosen}
                                      className={`ai-scene-thumb${isChosen ? ' is-chosen' : ''}`}
                                      style={{ width: thumbWidth, height: thumbHeight, background: candidate.avgColor ?? undefined }}
                                      onClick={() => setSelected((current) => ({ ...current, [slot.id]: index }))}
                                      title={candidate.alt || `Photo by ${candidate.author}`}
                                    >
                                      <img src={candidate.thumbUrl} alt={candidate.alt || `Photo by ${candidate.author}`}
                                        loading="lazy"
                                        onError={() => dropBrokenPhoto(slot.id, candidate.externalId)}
                                      />
                                      {isChosen && <Check size={14} />}
                                    </button>
                                  )
                                })}
                              </div>
                              <p className="ai-scene-credit">
                                {photo && (
                                  <>
                                    Photo by{' '}
                                    <a href={photo.authorUrl ?? photo.pageUrl} target="_blank" rel="noopener noreferrer">{photo.author}</a>
                                    {' '}on{' '}
                                    <a href={photo.pageUrl} target="_blank" rel="noopener noreferrer">{STOCK_PROVIDERS[photo.provider].name}</a>
                                  </>
                                )}
                                <button
                                  type="button"
                                  className="ai-scene-more"
                                  onClick={() => handleSlotSearch(slot, page >= MAX_SEARCH_PAGE ? 1 : page + 1)}
                                  disabled={isSearching}
                                >
                                  <RefreshCw size={12} className={isSearching ? 'is-spinning' : undefined} />
                                  Other photos
                                </button>
                              </p>
                            </>
                          ) : (
                            <p className="ai-scene-credit">
                              {isSearching || phase === 'searching'
                                ? 'Looking for photos…'
                                : 'No photos found. Change the search words, or apply the scene without this photo.'}
                            </p>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}

                {scene.fixes.length > 0 && (
                  <details className="ai-scene-fixes">
                    <summary>Adjusted automatically ({scene.fixes.length})</summary>
                    <ul>
                      {scene.fixes.map((fix) => (
                        <li key={fix}>{fix}</li>
                      ))}
                    </ul>
                  </details>
                )}

                <div className="ai-scene-apply">
                  {existingLayerCount > 0 && (
                    <label className="ai-scene-check">
                      <input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} />
                      <span>Replace the {existingLayerCount} {existingLayerCount === 1 ? 'layer' : 'layers'} and the animation that are on the canvas now</span>
                    </label>
                  )}
                  {(hasCustomCode || (existingLayerCount > 0 && !replace)) && (
                    <p className="ai-copy-meta">
                      {hasCustomCode
                        ? 'This project has hand-written animation code. Applying the scene replaces it.'
                        : 'The scene goes on top of the current layers and plays after their animation. The background colour changes.'}
                    </p>
                  )}
                  <button type="button" className="ai-copy-generate" onClick={handleApply} disabled={isBusy}>
                    <Check size={16} />
                    {isApplying
                      ? 'Applying…'
                      : missingPhotos > 0
                        ? `Apply without ${missingPhotos === 1 ? 'the missing photo' : `${missingPhotos} photos`}`
                        : 'Apply to canvas'}
                  </button>
                </div>

                {meta && <p className="ai-copy-meta">{describeMeta(meta)}</p>}
                {libraries.map((library) => (
                  <p className="ai-copy-meta" key={library.name}>
                    Photos provided by{' '}
                    <a href={library.url} target="_blank" rel="noopener noreferrer">{library.name}</a>.
                    Free to use under the {library.name} licence; the author is saved with the file.
                  </p>
                ))}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

export default AiSceneModal
