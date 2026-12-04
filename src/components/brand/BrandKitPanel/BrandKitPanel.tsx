import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { BookOpen, FileUp, Palette, Plus, RefreshCw, Trash2, Type, X } from 'lucide-react'
import {
  MAX_DOCUMENT_CHARS,
  addBrandDocument,
  createBrand,
  deleteBrand,
  deleteBrandDocument,
  getBrand,
  getBrandLimit,
  indexBrandDocument,
  listBrands,
  saveBrand,
  type BrandDetails,
  type BrandProfileInput,
  type BrandSummary,
  type IndexResult
} from '../../../services/brandService'
import {
  BRAND_COLOR_ROLES,
  BRAND_FONT_ROLES,
  FONT_SUGGESTIONS,
  FONT_WEIGHTS,
  contrastRatio,
  describeBrandLimit,
  describeContrast,
  describeDocumentState,
  normalizeHex,
  type BrandColorRole,
  type BrandFontRole
} from '../../../features/brand/brandKit'
import './BrandKitPanel.css'

interface BrandKitPanelProps {
  workspaceId: string
}

interface BrandDraft {
  profile: BrandProfileInput
  colors: Record<BrandColorRole, string>
  fonts: Record<BrandFontRole, { family: string; weight: number }>
}

const PREVIEW_DEFAULTS: Record<BrandColorRole, string> = {
  primary: '#2f5bff',
  secondary: '#e8edff',
  accent: '#2f5bff',
  background: '#ffffff',
  text: '#171a1f'
}

const toDraft = (brand: BrandDetails): BrandDraft => ({
  profile: {
    name: brand.name,
    tagline: brand.tagline ?? '',
    description: brand.description ?? '',
    toneOfVoice: brand.toneOfVoice ?? '',
    websiteUrl: brand.websiteUrl ?? ''
  },
  colors: {
    primary: brand.colors.primary ?? '',
    secondary: brand.colors.secondary ?? '',
    accent: brand.colors.accent ?? '',
    background: brand.colors.background ?? '',
    text: brand.colors.text ?? ''
  },
  fonts: {
    heading: { family: brand.fonts.heading?.family ?? '', weight: brand.fonts.heading?.weight ?? 700 },
    body: { family: brand.fonts.body?.family ?? '', weight: brand.fonts.body?.weight ?? 400 }
  }
})

const describeIndexResult = (result: IndexResult) => {
  const fragments = `${result.chunks} ${result.chunks === 1 ? 'fragment' : 'fragments'}`
  if (result.embedded) {
    return `Indexed: ${fragments}. AI generation finds them by meaning.`
  }
  return result.embeddingIssue === 'not_configured'
    ? `Saved as ${fragments}. Search by meaning is not configured on the server yet, so generation finds them by keywords.`
    : `Saved as ${fragments}. Vectors were not built this time, so generation finds them by keywords. Index the document again later.`
}

const BrandKitPanel = ({ workspaceId }: BrandKitPanelProps) => {
  const [brands, setBrands] = useState<BrandSummary[]>([])
  const [limit, setLimit] = useState<number | null>(1)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [brand, setBrand] = useState<BrandDetails | null>(null)
  const [draft, setDraft] = useState<BrandDraft | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isBrandLoading, setIsBrandLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [newBrandName, setNewBrandName] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [documentTitle, setDocumentTitle] = useState('')
  const [documentContent, setDocumentContent] = useState('')
  const [documentSource, setDocumentSource] = useState<'text' | 'file'>('text')
  const [busyDocument, setBusyDocument] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const loadBrands = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      const [loadedBrands, loadedLimit] = await Promise.all([listBrands(workspaceId), getBrandLimit(workspaceId)])
      setBrands(loadedBrands)
      setLimit(loadedLimit)
      setSelectedId((current) => (current && loadedBrands.some((item) => item.id === current) ? current : loadedBrands[0]?.id ?? null))
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load brands.')
    } finally {
      setIsLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    setSelectedId(null)
    void loadBrands()
  }, [loadBrands])

  const loadBrand = useCallback(async (brandId: string, keepDraft = false) => {
    setIsBrandLoading(true)
    try {
      const loaded = await getBrand(brandId)
      setBrand(loaded)
      if (!keepDraft) setDraft(toDraft(loaded))
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to load the brand.' })
    } finally {
      setIsBrandLoading(false)
    }
  }, [])

  useEffect(() => {
    setConfirmDelete(null)
    setNotice(null)
    if (!selectedId) {
      setBrand(null)
      setDraft(null)
      return
    }
    void loadBrand(selectedId)
  }, [selectedId, loadBrand])

  const limitState = describeBrandLimit(brands.length, limit)
  const isDirty = useMemo(() => Boolean(brand && draft && JSON.stringify(toDraft(brand)) !== JSON.stringify(draft)), [brand, draft])

  const invalidColorRoles = draft
    ? BRAND_COLOR_ROLES.filter(({ role }) => draft.colors[role].trim() !== '' && !normalizeHex(draft.colors[role])).map(({ role }) => role)
    : []

  const previewColors = useMemo(() => {
    const result = { ...PREVIEW_DEFAULTS }
    if (draft) {
      for (const { role } of BRAND_COLOR_ROLES) {
        result[role] = normalizeHex(draft.colors[role]) ?? PREVIEW_DEFAULTS[role]
      }
      if (!normalizeHex(draft.colors.accent) && normalizeHex(draft.colors.primary)) {
        result.accent = result.primary
      }
    }
    return result
  }, [draft])

  const contrast = draft
    ? describeContrast({ text: normalizeHex(draft.colors.text) ?? undefined, background: normalizeHex(draft.colors.background) ?? undefined })
    : null

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault()
    if (!newBrandName.trim() || isCreating) return
    setIsCreating(true)
    setNotice(null)
    try {
      const brandId = await createBrand(workspaceId, newBrandName)
      setNewBrandName('')
      await loadBrands()
      setSelectedId(brandId)
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to create the brand.' })
    } finally {
      setIsCreating(false)
    }
  }

  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    if (!brand || !draft || isSaving || invalidColorRoles.length > 0) return
    setIsSaving(true)
    setNotice(null)
    try {
      await saveBrand(brand.id, {
        profile: draft.profile,
        colors: draft.colors,
        fonts: draft.fonts
      })
      await Promise.all([loadBrand(brand.id), loadBrands()])
      setNotice({ tone: 'ok', text: 'Brand saved.' })
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to save the brand.' })
    } finally {
      setIsSaving(false)
    }
  }

  const handleDeleteBrand = async () => {
    if (!brand) return
    if (confirmDelete !== 'brand') {
      setConfirmDelete('brand')
      return
    }
    setNotice(null)
    try {
      await deleteBrand(brand.id)
      setSelectedId(null)
      await loadBrands()
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to delete the brand.' })
    } finally {
      setConfirmDelete(null)
    }
  }

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      if (text.length > MAX_DOCUMENT_CHARS) {
        setNotice({ tone: 'error', text: 'The file is longer than 200 000 characters. Split it into several documents.' })
        return
      }
      setDocumentContent(text)
      setDocumentSource('file')
      if (!documentTitle.trim()) setDocumentTitle(file.name.replace(/\.[^.]+$/, ''))
    } catch {
      setNotice({ tone: 'error', text: 'The file could not be read as text.' })
    }
  }

  const handleAddDocument = async (event: FormEvent) => {
    event.preventDefault()
    if (!brand || !documentTitle.trim() || !documentContent.trim() || busyDocument) return
    setBusyDocument('new')
    setNotice(null)
    try {
      const result = await addBrandDocument(brand.id, { title: documentTitle, content: documentContent, sourceType: documentSource })
      setDocumentTitle('')
      setDocumentContent('')
      setDocumentSource('text')
      setNotice({ tone: 'ok', text: describeIndexResult(result) })
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to add the document.' })
    } finally {
      setBusyDocument(null)
      await loadBrand(brand.id, true)
    }
  }

  const handleReindex = async (documentId: string) => {
    if (!brand || busyDocument) return
    setBusyDocument(documentId)
    setNotice(null)
    try {
      setNotice({ tone: 'ok', text: describeIndexResult(await indexBrandDocument(documentId)) })
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to index the document.' })
    } finally {
      setBusyDocument(null)
      await loadBrand(brand.id, true)
    }
  }

  const handleDeleteDocument = async (documentId: string) => {
    if (!brand) return
    if (confirmDelete !== documentId) {
      setConfirmDelete(documentId)
      return
    }
    setNotice(null)
    try {
      await deleteBrandDocument(documentId)
    } catch (error) {
      setNotice({ tone: 'error', text: error instanceof Error ? error.message : 'Unable to delete the document.' })
    } finally {
      setConfirmDelete(null)
      await loadBrand(brand.id, true)
    }
  }

  const updateProfile = (key: keyof BrandProfileInput, value: string) => {
    setDraft((current) => (current ? { ...current, profile: { ...current.profile, [key]: value } } : current))
  }

  const updateColor = (role: BrandColorRole, value: string) => {
    setDraft((current) => (current ? { ...current, colors: { ...current.colors, [role]: value } } : current))
  }

  const updateFont = (role: BrandFontRole, patch: Partial<{ family: string; weight: number }>) => {
    setDraft((current) => (current ? { ...current, fonts: { ...current.fonts, [role]: { ...current.fonts[role], ...patch } } } : current))
  }

  if (isLoading && brands.length === 0) {
    return (
      <section className="glass-panel brand-kit" aria-busy="true">
        <div className="brand-kit-skeleton" />
      </section>
    )
  }

  if (loadError) {
    return (
      <section className="glass-panel brand-kit">
        <p className="brand-kit-notice brand-kit-notice--error" role="alert">{loadError}</p>
        <button type="button" className="brand-kit-secondary" onClick={() => void loadBrands()}>Try again</button>
      </section>
    )
  }

  // текст кнопки в попередньому перегляді лишається читабельним на будь-якому акцентному кольорі
  const ctaTextColor = (contrastRatio(previewColors.accent, '#ffffff') ?? 21) >= 3 ? '#ffffff' : '#171a1f'
  const headingFamily = draft?.fonts.heading.family.trim() || 'Arial'
  const bodyFamily = draft?.fonts.body.family.trim() || 'Arial'

  return (
    <section className="glass-panel brand-kit">
      <header className="brand-kit-header">
        <div>
          <h2 className="brand-kit-title">Brand kit</h2>
          <p className="brand-kit-subtitle">
            Colours, fonts, tone of voice and brand materials. AI generation follows them when you pick the brand in a brief.
          </p>
        </div>
        <span className="brand-kit-limit">{limitState.label}</span>
      </header>

      <div className="brand-kit-switcher">
        {brands.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`brand-kit-chip${item.id === selectedId ? ' is-active' : ''}`}
            aria-pressed={item.id === selectedId}
            onClick={() => setSelectedId(item.id)}
          >
            {item.name}
          </button>
        ))}

        {limitState.canCreate ? (
          <form className="brand-kit-create" onSubmit={handleCreate}>
            <input
              type="text"
              value={newBrandName}
              onChange={(event) => setNewBrandName(event.target.value)}
              placeholder={brands.length === 0 ? 'Name of your first brand' : 'New brand name'}
              maxLength={120}
              aria-label="New brand name"
            />
            <button type="submit" className="brand-kit-secondary" disabled={!newBrandName.trim() || isCreating}>
              <Plus size={14} />
              {isCreating ? 'Creating…' : 'Add brand'}
            </button>
          </form>
        ) : (
          <span className="brand-kit-limit-note">The plan limit is reached. A higher plan allows more brands.</span>
        )}
      </div>

      {notice && (
        <p className={`brand-kit-notice brand-kit-notice--${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
          {notice.text}
        </p>
      )}

      {brands.length === 0 && (
        <div className="brand-kit-empty">
          <Palette size={22} />
          <p>No brands yet. Add one to keep its colours, fonts and materials in one place.</p>
        </div>
      )}

      {selectedId && !draft && isBrandLoading && <div className="brand-kit-skeleton" aria-busy="true" />}

      {brand && draft && (
        <>
          <form className="brand-kit-editor" onSubmit={handleSave}>
            <div className="brand-kit-column">
              <h3 className="brand-kit-section-title">Identity</h3>

              <label className="brand-kit-field">
                <span>Name</span>
                <input type="text" value={draft.profile.name} onChange={(event) => updateProfile('name', event.target.value)} maxLength={120} required />
              </label>

              <label className="brand-kit-field">
                <span>Tagline</span>
                <input type="text" value={draft.profile.tagline} onChange={(event) => updateProfile('tagline', event.target.value)} maxLength={200} placeholder="Cold water all day" />
              </label>

              <label className="brand-kit-field">
                <span>About the brand</span>
                <textarea value={draft.profile.description} onChange={(event) => updateProfile('description', event.target.value)} rows={3} maxLength={1500} placeholder="What the brand makes and who it is for" />
              </label>

              <label className="brand-kit-field">
                <span>Tone of voice</span>
                <textarea
                  value={draft.profile.toneOfVoice}
                  onChange={(event) => updateProfile('toneOfVoice', event.target.value)}
                  rows={3}
                  maxLength={1500}
                  placeholder="Friendly and direct. Short sentences, no slang, no exclamation marks."
                />
                <small>Goes into every generation for this brand, so describe how the brand speaks and what it avoids.</small>
              </label>

              <label className="brand-kit-field">
                <span>Website</span>
                <input type="url" value={draft.profile.websiteUrl} onChange={(event) => updateProfile('websiteUrl', event.target.value)} maxLength={300} placeholder="https://example.com" />
              </label>
            </div>

            <div className="brand-kit-column">
              <h3 className="brand-kit-section-title"><Palette size={14} /> Colours</h3>

              <div
                className="brand-kit-preview"
                style={{ background: previewColors.background, color: previewColors.text, borderColor: previewColors.secondary }}
                aria-label="Brand preview"
              >
                <span className="brand-kit-preview-bar" style={{ background: previewColors.primary }} />
                <strong style={{ fontFamily: headingFamily, fontWeight: draft.fonts.heading.weight }}>
                  {draft.profile.tagline.trim() || draft.profile.name.trim() || 'Headline'}
                </strong>
                <span style={{ fontFamily: bodyFamily, fontWeight: draft.fonts.body.weight }}>Supporting line in the body font</span>
                <span className="brand-kit-preview-cta" style={{ background: previewColors.accent, color: ctaTextColor, fontFamily: bodyFamily }}>Call to action</span>
              </div>

              <ul className="brand-kit-colors">
                {BRAND_COLOR_ROLES.map(({ role, label, hint }) => {
                  const value = draft.colors[role]
                  const isInvalid = invalidColorRoles.includes(role)
                  return (
                    <li key={role} className="brand-kit-color">
                      <input
                        type="color"
                        className={normalizeHex(value) ? undefined : 'is-unset'}
                        value={normalizeHex(value) ?? PREVIEW_DEFAULTS[role]}
                        onChange={(event) => updateColor(role, event.target.value)}
                        aria-label={`${label} colour picker`}
                      />
                      <div className="brand-kit-color-copy">
                        <span>{label}</span>
                        <small>{hint}</small>
                      </div>
                      <input
                        type="text"
                        className={isInvalid ? 'is-invalid' : undefined}
                        value={value}
                        onChange={(event) => updateColor(role, event.target.value)}
                        placeholder="not set"
                        maxLength={7}
                        aria-label={`${label} colour hex`}
                        aria-invalid={isInvalid}
                      />
                      <button type="button" className="brand-kit-icon-button" onClick={() => updateColor(role, '')} disabled={!value} aria-label={`Clear ${label.toLowerCase()} colour`}>
                        <X size={14} />
                      </button>
                    </li>
                  )
                })}
              </ul>

              {invalidColorRoles.length > 0 && <p className="brand-kit-hint brand-kit-hint--error">Write colours as #rrggbb, for example #2f5bff.</p>}
              {contrast && (
                <p className={`brand-kit-hint brand-kit-hint--${contrast.level}`}>
                  Text on background: contrast {contrast.ratio.toFixed(1)}:1.{' '}
                  {contrast.level === 'good' ? 'Easy to read.' : contrast.level === 'large-only' ? 'Readable only in large headlines.' : 'Too low to read comfortably.'}
                </p>
              )}

              <h3 className="brand-kit-section-title"><Type size={14} /> Fonts</h3>
              <div className="brand-kit-fonts">
                {BRAND_FONT_ROLES.map(({ role, label }) => (
                  <div key={role} className="brand-kit-font">
                    <label className="brand-kit-field">
                      <span>{label}</span>
                      <input
                        type="text"
                        list="brand-kit-font-suggestions"
                        value={draft.fonts[role].family}
                        onChange={(event) => updateFont(role, { family: event.target.value })}
                        placeholder="Arial"
                        maxLength={80}
                      />
                    </label>
                    <label className="brand-kit-field brand-kit-field--narrow">
                      <span>Weight</span>
                      <select value={draft.fonts[role].weight} onChange={(event) => updateFont(role, { weight: Number(event.target.value) })}>
                        {FONT_WEIGHTS.map((weight) => (
                          <option key={weight} value={weight}>{weight}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                ))}
                <datalist id="brand-kit-font-suggestions">
                  {FONT_SUGGESTIONS.map((family) => (
                    <option key={family} value={family} />
                  ))}
                </datalist>
              </div>
              <p className="brand-kit-hint">Banners do not ship font files, so pick fonts that viewers already have on their devices.</p>
            </div>

            <div className="brand-kit-actions">
              <button type="submit" className="brand-kit-primary" disabled={!isDirty || isSaving || invalidColorRoles.length > 0 || !draft.profile.name.trim()}>
                {isSaving ? 'Saving…' : 'Save brand'}
              </button>
              {isDirty && !isSaving && (
                <button type="button" className="brand-kit-secondary" onClick={() => setDraft(toDraft(brand))}>Discard changes</button>
              )}
              <button type="button" className="brand-kit-danger" onClick={() => void handleDeleteBrand()} onBlur={() => setConfirmDelete((current) => (current === 'brand' ? null : current))}>
                <Trash2 size={14} />
                {confirmDelete === 'brand' ? 'Click again to delete the brand and its materials' : 'Delete brand'}
              </button>
            </div>
          </form>

          <div className="brand-kit-knowledge">
            <h3 className="brand-kit-section-title"><BookOpen size={14} /> Knowledge base</h3>
            <p className="brand-kit-hint">
              Guidelines, product descriptions, FAQ. Each document is split into fragments, and generation adds the fragments closest to the brief to the prompt.
            </p>

            {brand.documents.length > 0 ? (
              <ul className="brand-kit-documents">
                {brand.documents.map((document) => {
                  const state = describeDocumentState(document)
                  return (
                    <li key={document.id} className="brand-kit-document">
                      <div className="brand-kit-document-copy">
                        <strong>{document.title}</strong>
                        <span className={`brand-kit-document-state brand-kit-document-state--${state.tone}`}>{state.label}</span>
                      </div>
                      <button
                        type="button"
                        className="brand-kit-icon-button"
                        onClick={() => void handleReindex(document.id)}
                        disabled={busyDocument !== null}
                        aria-label={`Index “${document.title}” again`}
                        title="Index again"
                      >
                        <RefreshCw size={14} className={busyDocument === document.id ? 'is-spinning' : undefined} />
                      </button>
                      <button
                        type="button"
                        className={`brand-kit-icon-button${confirmDelete === document.id ? ' is-confirming' : ''}`}
                        onClick={() => void handleDeleteDocument(document.id)}
                        onBlur={() => setConfirmDelete((current) => (current === document.id ? null : current))}
                        aria-label={confirmDelete === document.id ? `Confirm deleting “${document.title}”` : `Delete “${document.title}”`}
                        title={confirmDelete === document.id ? 'Click again to delete' : 'Delete'}
                      >
                        <Trash2 size={14} />
                        {confirmDelete === document.id && <span>Delete?</span>}
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p className="brand-kit-empty-line">No documents yet. Without them generation relies only on the tone of voice and the brief.</p>
            )}

            <form className="brand-kit-document-form" onSubmit={handleAddDocument}>
              <label className="brand-kit-field">
                <span>Document title</span>
                <input type="text" value={documentTitle} onChange={(event) => setDocumentTitle(event.target.value)} maxLength={200} placeholder="Product line 2026" />
              </label>
              <label className="brand-kit-field">
                <span>Text</span>
                <textarea
                  value={documentContent}
                  onChange={(event) => {
                    setDocumentContent(event.target.value)
                    setDocumentSource('text')
                  }}
                  rows={5}
                  maxLength={MAX_DOCUMENT_CHARS}
                  placeholder="Paste the text here or load a .txt or .md file"
                />
                <small>{documentContent.length.toLocaleString('en-US')} / 200,000 characters</small>
              </label>
              <div className="brand-kit-actions">
                <button type="submit" className="brand-kit-primary" disabled={!documentTitle.trim() || !documentContent.trim() || busyDocument !== null}>
                  {busyDocument === 'new' ? 'Indexing…' : 'Add and index'}
                </button>
                <button type="button" className="brand-kit-secondary" onClick={() => fileInputRef.current?.click()} disabled={busyDocument !== null}>
                  <FileUp size={14} />
                  Load a text file
                </button>
                <input ref={fileInputRef} type="file" accept=".txt,.md,text/plain,text/markdown" hidden onChange={(event) => void handleFileChange(event)} />
              </div>
            </form>
          </div>
        </>
      )}
    </section>
  )
}

export default BrandKitPanel
