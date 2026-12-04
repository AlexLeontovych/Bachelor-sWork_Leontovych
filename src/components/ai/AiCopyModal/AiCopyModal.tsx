import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Check, Copy, Plus, Sparkles, X } from 'lucide-react'
import {
  AiGenerationError,
  generateAdCopy,
  getWorkspaceTextModels,
  type AdCopyBrief,
  type AdCopyVariant,
  type GenerationMeta
} from '../../../services/aiService'
import { getBrand, listBrands, type BrandSummary } from '../../../services/brandService'
import type { BrandStyle } from '../../../features/brand/brandKit'
import './AiCopyModal.css'

type TextModel = Awaited<ReturnType<typeof getWorkspaceTextModels>>[number]

interface AiCopyModalProps {
  workspaceId: string | null
  projectId?: string | null
  projectName?: string
  /** brand — стиль вибраного бренду для шарів; null, якщо бренд не вибрано. */
  onAddVariant: (variant: AdCopyVariant, brand: BrandStyle | null) => void
  onClose: () => void
}

const LANGUAGES = ['Ukrainian', 'English', 'Polish', 'German', 'Spanish']
const TONES = ['Friendly', 'Confident', 'Playful', 'Calm', 'Urgent', 'Premium']
const LIMITS = { headline: 40, body: 90, cta: 20 }
const BRIEF_STORAGE_PREFIX = 'cws-ai-brief:'
const BRAND_STORAGE_PREFIX = 'cws-ai-brand:'

const EMPTY_BRIEF: AdCopyBrief = {
  productName: '',
  productDescription: '',
  audience: '',
  keyMessage: '',
  tone: TONES[0],
  language: LANGUAGES[0],
  variantsCount: 3
}

const readStoredBrief = (projectId?: string | null): AdCopyBrief => {
  if (!projectId) return EMPTY_BRIEF
  try {
    const stored = window.localStorage.getItem(BRIEF_STORAGE_PREFIX + projectId)
    return stored ? { ...EMPTY_BRIEF, ...JSON.parse(stored) } : EMPTY_BRIEF
  } catch {
    return EMPTY_BRIEF
  }
}

const storeBrief = (projectId: string | null | undefined, brief: AdCopyBrief) => {
  if (!projectId) return
  try {
    window.localStorage.setItem(BRIEF_STORAGE_PREFIX + projectId, JSON.stringify(brief))
  } catch {
    // сховище недоступне — бриф просто не збережеться між відкриттями
  }
}

const readStoredBrandId = (projectId?: string | null): string => {
  if (!projectId) return ''
  try {
    return window.localStorage.getItem(BRAND_STORAGE_PREFIX + projectId) ?? ''
  } catch {
    return ''
  }
}

const storeBrandId = (projectId: string | null | undefined, brandId: string) => {
  if (!projectId) return
  try {
    if (brandId) window.localStorage.setItem(BRAND_STORAGE_PREFIX + projectId, brandId)
    else window.localStorage.removeItem(BRAND_STORAGE_PREFIX + projectId)
  } catch {
    // сховище недоступне — вибір бренду не збережеться між відкриттями
  }
}

const describeBrandUse = (brand: NonNullable<GenerationMeta['brand']>) => {
  if (brand.chunksUsed === 0) {
    return `${brand.name}: tone of voice applied, no matching materials found`
  }
  const fragments = `${brand.chunksUsed} ${brand.chunksUsed === 1 ? 'fragment' : 'fragments'}`
  return `${brand.name}: ${fragments} of brand materials used (${brand.retrieval === 'vector' ? 'found by meaning' : 'found by keywords'})`
}

const describeModel = (model: TextModel) => {
  if (model.tier === 'paid') {
    return `${model.name} · ${model.creditsPerRequest} credits`
  }
  return model.dailyRequestLimit === null ? `${model.name} · free` : `${model.name} · free, ${model.dailyRequestLimit} a day`
}

const describeMeta = (meta: GenerationMeta) => {
  if (meta.creditsCharged > 0) {
    return `${meta.model.name} · ${meta.creditsCharged} credits charged, ${meta.creditBalance} left`
  }
  if (meta.remainingToday !== null) {
    return `${meta.model.name} · ${meta.remainingToday} free requests left today`
  }
  return meta.model.name
}

const AiCopyModal = ({ workspaceId, projectId, projectName, onAddVariant, onClose }: AiCopyModalProps) => {
  const [brief, setBrief] = useState<AdCopyBrief>(() => readStoredBrief(projectId))
  const [models, setModels] = useState<TextModel[]>([])
  const [modelId, setModelId] = useState('')
  const [brands, setBrands] = useState<BrandSummary[]>([])
  const [brandId, setBrandId] = useState(() => readStoredBrandId(projectId))
  const [brandStyle, setBrandStyle] = useState<BrandStyle | null>(null)
  const [isGenerating, setIsGenerating] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [variants, setVariants] = useState<AdCopyVariant[]>([])
  const [meta, setMeta] = useState<GenerationMeta | null>(null)
  const [addedIndexes, setAddedIndexes] = useState<number[]>([])
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null)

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
    return () => {
      isCurrent = false
    }
  }, [workspaceId])

  useEffect(() => {
    if (!workspaceId) return
    let isCurrent = true
    listBrands(workspaceId)
      .then((loaded) => {
        if (!isCurrent) return
        setBrands(loaded)
        // бренд могли видалити після того, як його вибрали для цього проєкту
        setBrandId((current) => (loaded.some((brand) => brand.id === current) ? current : ''))
      })
      .catch(() => {
        // Без списку брендів генерація працює як раніше, без контексту бренду.
      })
    return () => {
      isCurrent = false
    }
  }, [workspaceId])

  // Палітра та шрифти вибраного бренду потрібні, щоб оформити шари на полотні.
  useEffect(() => {
    setBrandStyle(null)
    if (!brandId) return
    let isCurrent = true
    getBrand(brandId)
      .then((brand) => {
        if (isCurrent) setBrandStyle({ colors: brand.colors, fonts: brand.fonts })
      })
      .catch(() => {
        // Без стилю бренду шари додаються в типовому оформленні.
      })
    return () => {
      isCurrent = false
    }
  }, [brandId])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isGenerating) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isGenerating, onClose])

  const isBriefComplete = useMemo(
    () => [brief.productName, brief.productDescription, brief.audience, brief.keyMessage].every((value) => value.trim().length > 0),
    [brief]
  )

  const updateBrief = <Key extends keyof AdCopyBrief>(key: Key, value: AdCopyBrief[Key]) => {
    setBrief((current) => ({ ...current, [key]: value }))
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!workspaceId || !isBriefComplete || isGenerating) return

    setIsGenerating(true)
    setErrorMessage('')
    setAddedIndexes([])
    setCopiedIndex(null)
    storeBrief(projectId, brief)
    storeBrandId(projectId, brandId)

    try {
      const result = await generateAdCopy({ workspaceId, brief, modelId: modelId || null, projectId: projectId ?? null, brandId: brandId || null })
      setVariants(result.variants)
      setMeta(result.meta)
    } catch (error) {
      setErrorMessage(error instanceof AiGenerationError ? error.message : 'Generation failed. Try again.')
    } finally {
      setIsGenerating(false)
    }
  }

  const handleAdd = (variant: AdCopyVariant, index: number) => {
    onAddVariant(variant, brandId ? brandStyle : null)
    setAddedIndexes((current) => (current.includes(index) ? current : [...current, index]))
  }

  const handleCopy = async (variant: AdCopyVariant, index: number) => {
    try {
      await navigator.clipboard.writeText([variant.headline, variant.body, variant.cta].join('\n'))
      setCopiedIndex(index)
    } catch {
      setCopiedIndex(null)
    }
  }

  return (
    <div className="editor-modal-overlay" onClick={() => !isGenerating && onClose()}>
      <div
        className="editor-modal ai-copy-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ai-copy-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="editor-modal-header">
          <div className="editor-modal-header-copy">
            <span className="editor-modal-eyebrow">
              <Sparkles size={14} />
              AI copy
            </span>
            <h2 className="editor-modal-title" id="ai-copy-title">Banner copy from a brief</h2>
            <p className="editor-modal-description">
              Describe the product and the audience. You get a headline, a supporting line and a call to action
              {projectName ? ` for “${projectName}”.` : '.'}
            </p>
          </div>
          <button type="button" className="editor-modal-close" onClick={onClose} aria-label="Close AI copy" disabled={isGenerating}>
            <X size={18} />
          </button>
        </div>

        <div className="editor-modal-content ai-copy-content">
          <form className="ai-copy-form" onSubmit={handleSubmit}>
            <label className="ai-copy-field">
              <span>Product</span>
              <input
                type="text"
                value={brief.productName}
                onChange={(event) => updateBrief('productName', event.target.value)}
                placeholder="AquaSteel bottle"
                maxLength={120}
                required
              />
            </label>

            <label className="ai-copy-field">
              <span>What it is</span>
              <textarea
                value={brief.productDescription}
                onChange={(event) => updateBrief('productDescription', event.target.value)}
                placeholder="A reusable steel bottle that keeps water cold for 24 hours"
                rows={2}
                maxLength={600}
                required
              />
            </label>

            <label className="ai-copy-field">
              <span>Audience</span>
              <input
                type="text"
                value={brief.audience}
                onChange={(event) => updateBrief('audience', event.target.value)}
                placeholder="Students who spend the whole day on campus"
                maxLength={300}
                required
              />
            </label>

            <label className="ai-copy-field">
              <span>Key message</span>
              <textarea
                value={brief.keyMessage}
                onChange={(event) => updateBrief('keyMessage', event.target.value)}
                placeholder="20% off until Sunday"
                rows={2}
                maxLength={600}
                required
              />
              <small>Only facts stated here can appear in the copy: prices, dates and discounts are not invented.</small>
            </label>

            <div className="ai-copy-row">
              <label className="ai-copy-field">
                <span>Tone</span>
                <select value={brief.tone} onChange={(event) => updateBrief('tone', event.target.value)}>
                  {TONES.map((tone) => (
                    <option key={tone} value={tone}>{tone}</option>
                  ))}
                </select>
              </label>

              <label className="ai-copy-field">
                <span>Language</span>
                <select value={brief.language} onChange={(event) => updateBrief('language', event.target.value)}>
                  {LANGUAGES.map((language) => (
                    <option key={language} value={language}>{language}</option>
                  ))}
                </select>
              </label>

              <label className="ai-copy-field ai-copy-field--narrow">
                <span>Variants</span>
                <select
                  value={brief.variantsCount}
                  onChange={(event) => updateBrief('variantsCount', Number(event.target.value))}
                >
                  {[1, 2, 3, 4, 5].map((count) => (
                    <option key={count} value={count}>{count}</option>
                  ))}
                </select>
              </label>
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
                    ? 'The copy follows the tone of voice and materials of the brand. Layers get its colours and fonts.'
                    : 'Pick a brand from the brand kit to write in its voice.'}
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

            <button type="submit" className="ai-copy-generate" disabled={!workspaceId || !isBriefComplete || isGenerating}>
              <Sparkles size={16} className={isGenerating ? 'ai-copy-spark is-busy' : 'ai-copy-spark'} />
              {isGenerating ? 'Generating…' : variants.length > 0 ? 'Generate again' : 'Generate'}
            </button>
          </form>

          <section className="ai-copy-results" aria-live="polite" aria-busy={isGenerating}>
            {errorMessage && (
              <div className="ai-copy-error" role="alert">{errorMessage}</div>
            )}

            {isGenerating && (
              <div className="ai-copy-skeletons" aria-hidden="true">
                {Array.from({ length: brief.variantsCount }, (_, index) => (
                  <div key={index} className="ai-copy-skeleton" style={{ animationDelay: `${index * 120}ms` }}>
                    <span />
                    <span />
                    <span />
                  </div>
                ))}
              </div>
            )}

            {!isGenerating && variants.length === 0 && !errorMessage && (
              <div className="ai-copy-empty">
                <Sparkles size={20} />
                <p>Variants appear here. Add the one you like to the canvas as three text layers.</p>
              </div>
            )}

            {!isGenerating && variants.length > 0 && (
              <>
                <ul className="ai-copy-variants">
                  {variants.map((variant, index) => {
                    const isAdded = addedIndexes.includes(index)
                    return (
                      <li key={`${variant.headline}-${index}`} className="ai-copy-variant" style={{ animationDelay: `${index * 70}ms` }}>
                        {variant.angle && <span className="ai-copy-angle">{variant.angle}</span>}
                        <h3 className={variant.headline.length > LIMITS.headline ? 'is-long' : undefined}>{variant.headline}</h3>
                        <p className={variant.body.length > LIMITS.body ? 'is-long' : undefined}>{variant.body}</p>
                        <span className={`ai-copy-cta${variant.cta.length > LIMITS.cta ? ' is-long' : ''}`}>{variant.cta}</span>

                        <div className="ai-copy-variant-footer">
                          <span className="ai-copy-counts">
                            {variant.headline.length}/{LIMITS.headline} · {variant.body.length}/{LIMITS.body} · {variant.cta.length}/{LIMITS.cta}
                          </span>
                          <button type="button" className="ai-copy-ghost" onClick={() => handleCopy(variant, index)}>
                            {copiedIndex === index ? <Check size={14} /> : <Copy size={14} />}
                            {copiedIndex === index ? 'Copied' : 'Copy'}
                          </button>
                          <button type="button" className="ai-copy-add" onClick={() => handleAdd(variant, index)}>
                            {isAdded ? <Check size={14} /> : <Plus size={14} />}
                            {isAdded ? 'Added — add again' : 'Add to canvas'}
                          </button>
                        </div>
                      </li>
                    )
                  })}
                </ul>
                {meta && <p className="ai-copy-meta">{describeMeta(meta)}</p>}
                {meta?.brand && <p className="ai-copy-meta">{describeBrandUse(meta.brand)}</p>}
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

export default AiCopyModal
