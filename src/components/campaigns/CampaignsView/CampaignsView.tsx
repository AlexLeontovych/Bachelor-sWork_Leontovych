import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Check, Copy, ExternalLink, Gauge, Megaphone, Pencil, Plus, Sparkles, Trash2, Users, X } from 'lucide-react'
import PageHeader from '../../shared/ui/PageHeader'
import { AiGenerationError, getWorkspaceTextModels, judgeVariant, type AiErrorCode } from '../../../services/aiService'
import { getBrand, listBrands, type BrandSummary } from '../../../services/brandService'
import { createProject } from '../../../services/projectService'
import { supabase } from '../../../lib/supabase'
import {
  createCampaign,
  deleteCampaign,
  deleteSegment,
  deleteVariant,
  generateSegmentVariants,
  getCampaign,
  listCampaigns,
  listSegments,
  saveBrief,
  saveCampaign,
  saveSegment,
  setCampaignSegment,
  updateVariant,
  type BriefInput,
  type CampaignDetails,
  type CampaignInput,
  type CampaignSummary
} from '../../../services/campaignService'
import {
  CAMPAIGN_OBJECTIVES,
  CAMPAIGN_STATUSES,
  EMPTY_SEGMENT_DRAFT,
  SEGMENT_LOCALES,
  VARIANT_STATUS_LABELS,
  buildVariantEntranceCode,
  groupVariantsBySegment,
  segmentDraftToValues,
  summarizeCoverage,
  summarizeSegment,
  toSegmentDraft,
  validateSegmentDraft,
  type AudienceSegment,
  type CreativeVariant,
  type SegmentDraft,
  type VariantStatus
} from '../../../features/campaigns/campaignModel'
import { buildVariantLayers } from '../../../features/aiCopy/variantLayers'
import { CRITERION_LABELS, describeScore } from '../../../features/experiments/experimentModel'
import ExperimentsPanel from '../ExperimentsPanel/ExperimentsPanel'
import './CampaignsView.css'

interface CampaignsViewProps {
  workspaceId: string
  workspaceName?: string
  onBack: () => void
  /** Відкриває документ редактора за рядком таблиці projects. */
  onOpenProject: (projectRow: Record<string, unknown>) => void | Promise<void>
}

type TextModel = Awaited<ReturnType<typeof getWorkspaceTextModels>>[number]
type Notice = { tone: 'ok' | 'error'; text: string }

/** Помилки, після яких немає сенсу пробувати наступний сегмент: вони стосуються простору, а не сегмента. */
const WORKSPACE_LEVEL_ERRORS: ReadonlySet<AiErrorCode> = new Set([
  'unauthenticated',
  'not_a_member',
  'subscription_inactive',
  'provider_not_configured',
  'daily_limit_reached',
  'insufficient_credits',
  'template_not_found'
])

const EMPTY_BRIEF: BriefInput = {
  title: '',
  screenFormat: 'landscape',
  keyMessage: '',
  callToAction: '',
  mandatoryElements: '',
  restrictions: '',
  variantsRequested: 3
}

const toCampaignDraft = (details: CampaignDetails): CampaignInput => ({
  name: details.campaign.name,
  objective: details.campaign.objective,
  status: details.campaign.status,
  brandId: details.campaign.brandId,
  productName: details.campaign.productName ?? '',
  productDescription: details.campaign.productDescription ?? '',
  landingUrl: details.campaign.landingUrl ?? '',
  startsOn: details.campaign.startsOn ?? '',
  endsOn: details.campaign.endsOn ?? ''
})

const toBriefDraft = (details: CampaignDetails): BriefInput =>
  details.brief
    ? {
        title: details.brief.title,
        screenFormat: details.brief.screenFormat,
        keyMessage: details.brief.keyMessage,
        callToAction: details.brief.callToAction ?? '',
        mandatoryElements: details.brief.mandatoryElements ?? '',
        restrictions: details.brief.restrictions ?? '',
        variantsRequested: details.brief.variantsRequested
      }
    : { ...EMPTY_BRIEF, title: `${details.campaign.name} banner` }

const describeModel = (model: TextModel) =>
  model.tier === 'paid'
    ? `${model.name} · ${model.creditsPerRequest} credits`
    : model.dailyRequestLimit === null
      ? `${model.name} · free`
      : `${model.name} · free, ${model.dailyRequestLimit} a day`

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

const CampaignsView = ({ workspaceId, workspaceName, onBack, onOpenProject }: CampaignsViewProps) => {
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([])
  const [segments, setSegments] = useState<AudienceSegment[]>([])
  const [brands, setBrands] = useState<BrandSummary[]>([])
  const [models, setModels] = useState<TextModel[]>([])
  const [modelId, setModelId] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [details, setDetails] = useState<CampaignDetails | null>(null)
  const [campaignDraft, setCampaignDraft] = useState<CampaignInput | null>(null)
  const [briefDraft, setBriefDraft] = useState<BriefInput>(EMPTY_BRIEF)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [newCampaignName, setNewCampaignName] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [segmentEditor, setSegmentEditor] = useState<{ id: string | null; draft: SegmentDraft } | null>(null)
  const [segmentError, setSegmentError] = useState('')
  const [generatingSegmentId, setGeneratingSegmentId] = useState<string | null>(null)
  const [generationErrors, setGenerationErrors] = useState<Record<string, string>>({})
  const [generationNote, setGenerationNote] = useState('')
  const [copiedVariantId, setCopiedVariantId] = useState<string | null>(null)
  const [judgingVariantId, setJudgingVariantId] = useState<string | null>(null)
  const [judgeErrors, setJudgeErrors] = useState<Record<string, string>>({})

  const loadWorkspaceData = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      const [loadedCampaigns, loadedSegments] = await Promise.all([listCampaigns(workspaceId), listSegments(workspaceId)])
      setCampaigns(loadedCampaigns)
      setSegments(loadedSegments)
      setSelectedId((current) => (current && loadedCampaigns.some((item) => item.id === current) ? current : loadedCampaigns[0]?.id ?? null))
    } catch (error) {
      setLoadError(errorText(error, 'Unable to load campaigns.'))
    } finally {
      setIsLoading(false)
    }
  }, [workspaceId])

  useEffect(() => {
    setSelectedId(null)
    void loadWorkspaceData()
    // Бренди та моделі лише доповнюють форму: без них кампанії працюють.
    listBrands(workspaceId).then(setBrands).catch(() => setBrands([]))
    getWorkspaceTextModels(workspaceId).then(setModels).catch(() => setModels([]))
  }, [workspaceId, loadWorkspaceData])

  const loadDetails = useCallback(async (campaignId: string, keepDrafts = false) => {
    try {
      const loaded = await getCampaign(campaignId)
      setDetails(loaded)
      if (!keepDrafts) {
        setCampaignDraft(toCampaignDraft(loaded))
        setBriefDraft(toBriefDraft(loaded))
      }
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error, 'Unable to load the campaign.') })
    }
  }, [])

  useEffect(() => {
    setNotice(null)
    setConfirmDelete(null)
    setGenerationErrors({})
    setJudgeErrors({})
    setGenerationNote('')
    if (!selectedId) {
      setDetails(null)
      setCampaignDraft(null)
      return
    }
    setDetails(null)
    void loadDetails(selectedId)
  }, [selectedId, loadDetails])

  const campaignSegments = useMemo(
    () => (details ? segments.filter((segment) => details.segmentIds.includes(segment.id)) : []),
    [details, segments]
  )
  const grouped = useMemo(() => groupVariantsBySegment(campaignSegments, details?.variants ?? []), [campaignSegments, details])
  const coverage = useMemo(() => summarizeCoverage(campaignSegments, details?.variants ?? []), [campaignSegments, details])

  const isCampaignDirty = Boolean(details && campaignDraft && JSON.stringify(toCampaignDraft(details)) !== JSON.stringify(campaignDraft))
  const isBriefDirty = Boolean(details && JSON.stringify(toBriefDraft(details)) !== JSON.stringify(briefDraft))
  const canGenerate = Boolean(details?.brief) && !isBriefDirty && !isCampaignDirty && generatingSegmentId === null

  const run = async (key: string, action: () => Promise<void>, fallback: string) => {
    if (busy) return
    setBusy(key)
    setNotice(null)
    try {
      await action()
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error, fallback) })
    } finally {
      setBusy(null)
    }
  }

  const handleCreateCampaign = (event: FormEvent) => {
    event.preventDefault()
    if (!newCampaignName.trim()) return
    void run('create-campaign', async () => {
      const campaignId = await createCampaign(workspaceId, newCampaignName)
      setNewCampaignName('')
      await loadWorkspaceData()
      setSelectedId(campaignId)
    }, 'Unable to create the campaign.')
  }

  const handleSaveCampaign = (event: FormEvent) => {
    event.preventDefault()
    if (!details || !campaignDraft) return
    void run('save-campaign', async () => {
      await saveCampaign(details.campaign.id, campaignDraft)
      await Promise.all([loadDetails(details.campaign.id, true), loadWorkspaceData()])
      setNotice({ tone: 'ok', text: 'Campaign saved.' })
    }, 'Unable to save the campaign.')
  }

  const handleDeleteCampaign = () => {
    if (!details) return
    if (confirmDelete !== 'campaign') {
      setConfirmDelete('campaign')
      return
    }
    setConfirmDelete(null)
    void run('delete-campaign', async () => {
      await deleteCampaign(details.campaign.id)
      setSelectedId(null)
      await loadWorkspaceData()
    }, 'Unable to delete the campaign.')
  }

  const handleSaveBrief = (event: FormEvent) => {
    event.preventDefault()
    if (!details) return
    void run('save-brief', async () => {
      await saveBrief(details.campaign.id, details.brief?.id ?? null, briefDraft)
      await loadDetails(details.campaign.id, true)
      setNotice({ tone: 'ok', text: 'Brief saved.' })
    }, 'Unable to save the brief.')
  }

  const handleToggleSegment = (segment: AudienceSegment) => {
    if (!details) return
    const isTargeted = details.segmentIds.includes(segment.id)
    void run(`segment:${segment.id}`, async () => {
      await setCampaignSegment(details.campaign, segment.id, !isTargeted)
      await loadDetails(details.campaign.id, true)
    }, 'Unable to update the campaign audience.')
  }

  const handleSaveSegment = (event: FormEvent) => {
    event.preventDefault()
    if (!segmentEditor) return
    const problem = validateSegmentDraft(segmentEditor.draft)
    if (problem) {
      setSegmentError(problem)
      return
    }
    setSegmentError('')
    void run('save-segment', async () => {
      try {
        await saveSegment(workspaceId, segmentDraftToValues(segmentEditor.draft), segmentEditor.id)
      } catch (error) {
        setSegmentError(errorText(error, 'Unable to save the segment.'))
        return
      }
      setSegmentEditor(null)
      setSegments(await listSegments(workspaceId))
    }, 'Unable to save the segment.')
  }

  const handleDeleteSegment = (segment: AudienceSegment) => {
    const key = `segment:${segment.id}`
    if (confirmDelete !== key) {
      setConfirmDelete(key)
      return
    }
    setConfirmDelete(null)
    void run(`delete-${key}`, async () => {
      await deleteSegment(segment.id)
      setSegments(await listSegments(workspaceId))
      if (details) await loadDetails(details.campaign.id, true)
    }, 'Unable to delete the segment.')
  }

  /** Генерує варіанти для сегмента. shouldContinue = false, якщо наступні сегменти пробувати немає сенсу. */
  const generateFor = async (segment: AudienceSegment, current: CampaignDetails): Promise<{ next: CampaignDetails; shouldContinue: boolean }> => {
    if (!current.brief) return { next: current, shouldContinue: false }
    setGeneratingSegmentId(segment.id)
    setGenerationErrors((errors) => {
      const { [segment.id]: _removed, ...rest } = errors
      return rest
    })
    try {
      const { variants, meta } = await generateSegmentVariants({
        campaign: current.campaign,
        brief: current.brief,
        segment,
        existingLabels: current.variants.map((variant) => variant.label),
        modelId: modelId || null
      })
      const next = { ...current, variants: [...current.variants, ...variants] }
      setDetails(next)
      setGenerationNote(
        meta.creditsCharged > 0
          ? `${meta.model.name} · ${meta.creditsCharged} credits charged, ${meta.creditBalance} left`
          : meta.remainingToday !== null
            ? `${meta.model.name} · ${meta.remainingToday} free requests left today`
            : meta.model.name
      )
      return { next, shouldContinue: true }
    } catch (error) {
      setGenerationErrors((errors) => ({ ...errors, [segment.id]: errorText(error, 'Generation failed. Try again.') }))
      const stopsEverything = error instanceof AiGenerationError && WORKSPACE_LEVEL_ERRORS.has(error.code)
      return { next: current, shouldContinue: !stopsEverything }
    }
  }

  const handleGenerate = async (segment: AudienceSegment) => {
    if (!details || !canGenerate) return
    await generateFor(segment, details)
    setGeneratingSegmentId(null)
  }

  const handleGenerateAll = async () => {
    if (!details || !canGenerate) return
    let current = details
    for (const segment of campaignSegments) {
      const result = await generateFor(segment, current)
      current = result.next
      if (!result.shouldContinue) break
    }
    setGeneratingSegmentId(null)
  }

  const handleVariantStatus = (variant: CreativeVariant, status: VariantStatus) => {
    if (!details) return
    void run(`variant:${variant.id}`, async () => {
      await updateVariant(variant.id, { status })
      setDetails({ ...details, variants: details.variants.map((item) => (item.id === variant.id ? { ...item, status } : item)) })
    }, 'Unable to update the variant.')
  }

  const handleDeleteVariant = (variant: CreativeVariant) => {
    if (!details) return
    const key = `variant:${variant.id}`
    if (confirmDelete !== key) {
      setConfirmDelete(key)
      return
    }
    setConfirmDelete(null)
    void run(`delete-${key}`, async () => {
      await deleteVariant(variant.id)
      setDetails({ ...details, variants: details.variants.filter((item) => item.id !== variant.id) })
    }, 'Unable to delete the variant.')
  }

  /** Просить модель-суддю оцінити варіант; оцінку зберігає шлюз. */
  const handleJudge = async (variant: CreativeVariant) => {
    if (!details || judgingVariantId) return
    setJudgingVariantId(variant.id)
    setJudgeErrors((errors) => {
      const { [variant.id]: _removed, ...rest } = errors
      return rest
    })
    try {
      const evaluation = await judgeVariant({ workspaceId, variantId: variant.id, modelId: modelId || null })
      setDetails((current) => (current ? { ...current, evaluations: { ...current.evaluations, [variant.id]: evaluation } } : current))
    } catch (error) {
      setJudgeErrors((errors) => ({ ...errors, [variant.id]: errorText(error, 'The evaluation failed. Try again.') }))
    } finally {
      setJudgingVariantId(null)
    }
  }

  const handleCopyVariant = async (variant: CreativeVariant) => {
    try {
      await navigator.clipboard.writeText([variant.headline, variant.bodyText, variant.callToAction].filter(Boolean).join('\n'))
      setCopiedVariantId(variant.id)
    } catch {
      setCopiedVariantId(null)
    }
  }

  const handleOpenCreative = (variant: CreativeVariant) => {
    if (!details) return
    void run(`open:${variant.id}`, async () => {
      if (variant.projectId) {
        const { data, error } = await supabase.from('projects').select('*').eq('id', variant.projectId).maybeSingle()
        if (error || !data) throw new Error('The creative of this variant could not be opened.')
        await onOpenProject(data)
        return
      }

      // Палітра та шрифти бренду кампанії потрапляють у шари нового креативу.
      const brand = details.campaign.brandId ? await getBrand(details.campaign.brandId).catch(() => null) : null
      const screenFormat = details.brief?.screenFormat ?? 'landscape'
      const layers = buildVariantLayers(
        { headline: variant.headline ?? '', body: variant.bodyText ?? '', cta: variant.callToAction ?? '' },
        { screenFormat, existingLayers: [], brand: brand ? { colors: brand.colors, fonts: brand.fonts } : null }
      )
      const projectRow = await createProject(
        {
          name: `${details.campaign.name} · ${variant.label}`.slice(0, 120),
          status: 'development',
          format: 'Banner',
          screenFormat,
          images: layers,
          code: buildVariantEntranceCode(layers),
          sceneBackground: brand?.colors.background ?? '#ffffff'
        },
        workspaceId
      )
      await updateVariant(variant.id, { projectId: projectRow.id })
      await onOpenProject(projectRow)
    }, 'Unable to create a creative from this variant.')
  }

  const updateCampaignDraft = <Key extends keyof CampaignInput>(key: Key, value: CampaignInput[Key]) => {
    setCampaignDraft((current) => (current ? { ...current, [key]: value } : current))
  }

  const updateBriefDraft = <Key extends keyof BriefInput>(key: Key, value: BriefInput[Key]) => {
    setBriefDraft((current) => ({ ...current, [key]: value }))
  }

  const updateSegmentDraft = (key: keyof SegmentDraft, value: string) => {
    setSegmentEditor((current) => (current ? { ...current, draft: { ...current.draft, [key]: value } } : current))
  }

  const generateHint = !details?.brief
    ? 'Save the brief to generate copy.'
    : isBriefDirty || isCampaignDirty
      ? 'Save your changes before generating.'
      : campaignSegments.length === 0
        ? 'Add at least one segment to the campaign.'
        : ''

  const renderEvaluation = (variant: CreativeVariant) => {
    const evaluation = details?.evaluations[variant.id]
    if (!evaluation) return null
    const verdict = describeScore(evaluation.averageScore)
    return (
      <details className={`campaigns-evaluation campaigns-evaluation--${verdict.tone}`}>
        <summary>
          <Gauge size={13} />
          <strong>{evaluation.averageScore.toFixed(1)} / 5</strong>
          <span>{verdict.label} · judge score</span>
        </summary>
        {evaluation.summary && <p>{evaluation.summary}</p>}
        <ul>
          {evaluation.scores.map((item) => (
            <li key={item.criterion}>
              <span>{CRITERION_LABELS[item.criterion] ?? item.criterion}</span>
              <strong>{item.score}</strong>
              {item.comment && <small>{item.comment}</small>}
            </li>
          ))}
        </ul>
      </details>
    )
  }

  const renderVariant = (variant: CreativeVariant) => (
    <li key={variant.id} className={`campaigns-variant campaigns-variant--${variant.status}`}>
      <div className="campaigns-variant-head">
        <span className="campaigns-variant-label">{variant.label}</span>
        <span className={`campaigns-status campaigns-status--${variant.status}`}>{VARIANT_STATUS_LABELS[variant.status]}</span>
      </div>
      <h4>{variant.headline}</h4>
      <p>{variant.bodyText}</p>
      {variant.callToAction && <span className="campaigns-variant-cta">{variant.callToAction}</span>}
      {renderEvaluation(variant)}
      {judgeErrors[variant.id] && <p className="campaigns-notice campaigns-notice--error" role="alert">{judgeErrors[variant.id]}</p>}

      <div className="campaigns-variant-actions">
        {variant.status !== 'approved' && (
          <button type="button" className="campaigns-chip-button is-positive" onClick={() => handleVariantStatus(variant, 'approved')} disabled={busy !== null}>
            <Check size={13} /> Approve
          </button>
        )}
        {variant.status !== 'rejected' && (
          <button type="button" className="campaigns-chip-button" onClick={() => handleVariantStatus(variant, 'rejected')} disabled={busy !== null}>
            <X size={13} /> Reject
          </button>
        )}
        {variant.status !== 'draft' && (
          <button type="button" className="campaigns-chip-button" onClick={() => handleVariantStatus(variant, 'draft')} disabled={busy !== null}>
            Back to draft
          </button>
        )}
        <button type="button" className="campaigns-chip-button" onClick={() => void handleJudge(variant)} disabled={judgingVariantId !== null}>
          <Gauge size={13} className={judgingVariantId === variant.id ? 'is-busy' : undefined} />
          {judgingVariantId === variant.id ? 'Evaluating…' : details?.evaluations[variant.id] ? 'Evaluate again' : 'Evaluate'}
        </button>
        <button type="button" className="campaigns-chip-button" onClick={() => void handleCopyVariant(variant)}>
          {copiedVariantId === variant.id ? <Check size={13} /> : <Copy size={13} />}
          {copiedVariantId === variant.id ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="campaigns-chip-button" onClick={() => handleOpenCreative(variant)} disabled={busy !== null}>
          <ExternalLink size={13} />
          {busy === `open:${variant.id}` ? 'Opening…' : variant.projectId ? 'Open creative' : 'Create creative'}
        </button>
        <button
          type="button"
          className={`campaigns-icon-button${confirmDelete === `variant:${variant.id}` ? ' is-confirming' : ''}`}
          onClick={() => handleDeleteVariant(variant)}
          onBlur={() => setConfirmDelete((current) => (current === `variant:${variant.id}` ? null : current))}
          aria-label={confirmDelete === `variant:${variant.id}` ? `Confirm deleting ${variant.label}` : `Delete ${variant.label}`}
        >
          <Trash2 size={14} />
          {confirmDelete === `variant:${variant.id}` && <span>Delete?</span>}
        </button>
      </div>
    </li>
  )

  return (
    <div className="campaigns-view">
      <PageHeader backLabel="Return to projects" onBack={onBack} onLogoClick={onBack} searchPlaceholder={null} />

      <div className="app-page campaigns-page">
        <div className="app-shell campaigns-shell">
          <header className="campaigns-hero">
            <div>
              <h1 className="campaigns-title">Campaigns</h1>
              <p className="campaigns-subtitle">
                One offer, several audiences. Describe the segments, write the brief once and get copy adapted to each segment
                {workspaceName ? ` in ${workspaceName}` : ''}.
              </p>
            </div>
          </header>

          {loadError && (
            <div className="glass-panel campaigns-panel">
              <p className="campaigns-notice campaigns-notice--error" role="alert">{loadError}</p>
              <button type="button" className="campaigns-secondary" onClick={() => void loadWorkspaceData()}>Try again</button>
            </div>
          )}

          {!loadError && (
            <div className="campaigns-layout">
              <aside className="campaigns-sidebar">
                <section className="glass-panel campaigns-panel" aria-busy={isLoading}>
                  <h2 className="campaigns-panel-title"><Megaphone size={15} /> Campaigns</h2>
                  {campaigns.length > 0 ? (
                    <ul className="campaigns-list">
                      {campaigns.map((campaign) => (
                        <li key={campaign.id}>
                          <button
                            type="button"
                            className={`campaigns-list-item${campaign.id === selectedId ? ' is-active' : ''}`}
                            aria-pressed={campaign.id === selectedId}
                            onClick={() => setSelectedId(campaign.id)}
                          >
                            <strong>{campaign.name}</strong>
                            <span>
                              {CAMPAIGN_OBJECTIVES.find((item) => item.value === campaign.objective)?.label} ·{' '}
                              {CAMPAIGN_STATUSES.find((item) => item.value === campaign.status)?.label}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !isLoading && <p className="campaigns-empty-line">No campaigns yet.</p>
                  )}
                  <form className="campaigns-inline-form" onSubmit={handleCreateCampaign}>
                    <input
                      type="text"
                      value={newCampaignName}
                      onChange={(event) => setNewCampaignName(event.target.value)}
                      placeholder="New campaign name"
                      maxLength={160}
                      aria-label="New campaign name"
                    />
                    <button type="submit" className="campaigns-secondary" disabled={!newCampaignName.trim() || busy !== null}>
                      <Plus size={14} /> Add
                    </button>
                  </form>
                </section>

                <section className="glass-panel campaigns-panel">
                  <h2 className="campaigns-panel-title"><Users size={15} /> Audience segments</h2>
                  <p className="campaigns-hint">Segments belong to the workspace and can be reused in any campaign.</p>
                  {segments.length > 0 ? (
                    <ul className="campaigns-segments">
                      {segments.map((segment) => (
                        <li key={segment.id} className="campaigns-segment">
                          <div className="campaigns-segment-copy">
                            <strong>{segment.name}</strong>
                            <span>{summarizeSegment(segment)}</span>
                          </div>
                          <button
                            type="button"
                            className="campaigns-icon-button"
                            onClick={() => {
                              setSegmentError('')
                              setSegmentEditor({ id: segment.id, draft: toSegmentDraft(segment) })
                            }}
                            aria-label={`Edit segment ${segment.name}`}
                          >
                            <Pencil size={14} />
                          </button>
                          <button
                            type="button"
                            className={`campaigns-icon-button${confirmDelete === `segment:${segment.id}` ? ' is-confirming' : ''}`}
                            onClick={() => handleDeleteSegment(segment)}
                            onBlur={() => setConfirmDelete((current) => (current === `segment:${segment.id}` ? null : current))}
                            aria-label={confirmDelete === `segment:${segment.id}` ? `Confirm deleting segment ${segment.name}` : `Delete segment ${segment.name}`}
                          >
                            <Trash2 size={14} />
                            {confirmDelete === `segment:${segment.id}` && <span>Delete?</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="campaigns-empty-line">No segments yet. Add the audiences you advertise to.</p>
                  )}

                  {segmentEditor ? (
                    <form className="campaigns-segment-form" onSubmit={handleSaveSegment}>
                      <label className="campaigns-field">
                        <span>Segment name</span>
                        <input type="text" value={segmentEditor.draft.name} onChange={(event) => updateSegmentDraft('name', event.target.value)} maxLength={120} placeholder="Students" autoFocus />
                      </label>
                      <label className="campaigns-field">
                        <span>Who they are</span>
                        <textarea value={segmentEditor.draft.description} onChange={(event) => updateSegmentDraft('description', event.target.value)} rows={2} maxLength={600} placeholder="Spend the whole day on campus" />
                      </label>
                      <div className="campaigns-row">
                        <label className="campaigns-field">
                          <span>Age from</span>
                          <input type="number" min={13} max={100} value={segmentEditor.draft.ageMin} onChange={(event) => updateSegmentDraft('ageMin', event.target.value)} />
                        </label>
                        <label className="campaigns-field">
                          <span>Age to</span>
                          <input type="number" min={13} max={100} value={segmentEditor.draft.ageMax} onChange={(event) => updateSegmentDraft('ageMax', event.target.value)} />
                        </label>
                        <label className="campaigns-field">
                          <span>Language</span>
                          <select value={segmentEditor.draft.locale} onChange={(event) => updateSegmentDraft('locale', event.target.value)}>
                            <option value="">Ukrainian (default)</option>
                            {SEGMENT_LOCALES.map((locale) => (
                              <option key={locale.code} value={locale.code}>{locale.language}</option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <label className="campaigns-field">
                        <span>Interests</span>
                        <input type="text" value={segmentEditor.draft.interests} onChange={(event) => updateSegmentDraft('interests', event.target.value)} maxLength={400} placeholder="study, coffee, cycling" />
                        <small>Separate with commas.</small>
                      </label>
                      <label className="campaigns-field">
                        <span>What bothers them</span>
                        <textarea value={segmentEditor.draft.painPoints} onChange={(event) => updateSegmentDraft('painPoints', event.target.value)} rows={2} maxLength={600} placeholder="Water gets warm by noon" />
                      </label>
                      <label className="campaigns-field">
                        <span>Tone for this segment</span>
                        <input type="text" value={segmentEditor.draft.preferredTone} onChange={(event) => updateSegmentDraft('preferredTone', event.target.value)} maxLength={120} placeholder="Playful, informal" />
                      </label>
                      {segmentError && <p className="campaigns-notice campaigns-notice--error" role="alert">{segmentError}</p>}
                      <div className="campaigns-actions">
                        <button type="submit" className="campaigns-primary" disabled={busy !== null}>
                          {busy === 'save-segment' ? 'Saving…' : segmentEditor.id ? 'Save segment' : 'Add segment'}
                        </button>
                        <button type="button" className="campaigns-secondary" onClick={() => setSegmentEditor(null)}>Cancel</button>
                      </div>
                    </form>
                  ) : (
                    <button
                      type="button"
                      className="campaigns-secondary"
                      onClick={() => {
                        setSegmentError('')
                        setSegmentEditor({ id: null, draft: EMPTY_SEGMENT_DRAFT })
                      }}
                    >
                      <Plus size={14} /> New segment
                    </button>
                  )}
                </section>
              </aside>

              <div className="campaigns-main">
                {notice && (
                  <p className={`campaigns-notice campaigns-notice--${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
                    {notice.text}
                  </p>
                )}

                {!selectedId && !isLoading && (
                  <div className="glass-panel campaigns-panel campaigns-empty">
                    <Megaphone size={22} />
                    <p>Create a campaign to write a brief and personalise the copy for each audience segment.</p>
                  </div>
                )}

                {selectedId && !details && <div className="glass-panel campaigns-panel campaigns-skeleton" aria-busy="true" />}

                {details && campaignDraft && (
                  <>
                    <form className="glass-panel campaigns-panel" onSubmit={handleSaveCampaign}>
                      <h2 className="campaigns-panel-title">Campaign</h2>
                      <div className="campaigns-grid">
                        <label className="campaigns-field campaigns-field--wide">
                          <span>Name</span>
                          <input type="text" value={campaignDraft.name} onChange={(event) => updateCampaignDraft('name', event.target.value)} maxLength={160} required />
                        </label>
                        <label className="campaigns-field">
                          <span>Objective</span>
                          <select value={campaignDraft.objective} onChange={(event) => updateCampaignDraft('objective', event.target.value as CampaignInput['objective'])}>
                            {CAMPAIGN_OBJECTIVES.map((objective) => (
                              <option key={objective.value} value={objective.value}>{objective.label}</option>
                            ))}
                          </select>
                        </label>
                        <label className="campaigns-field">
                          <span>Status</span>
                          <select value={campaignDraft.status} onChange={(event) => updateCampaignDraft('status', event.target.value as CampaignInput['status'])}>
                            {CAMPAIGN_STATUSES.map((status) => (
                              <option key={status.value} value={status.value}>{status.label}</option>
                            ))}
                          </select>
                        </label>
                        <label className="campaigns-field">
                          <span>Product</span>
                          <input type="text" value={campaignDraft.productName} onChange={(event) => updateCampaignDraft('productName', event.target.value)} maxLength={200} placeholder="AquaSteel bottle" />
                        </label>
                        <label className="campaigns-field">
                          <span>Brand</span>
                          <select value={campaignDraft.brandId ?? ''} onChange={(event) => updateCampaignDraft('brandId', event.target.value || null)}>
                            <option value="">No brand</option>
                            {brands.map((brand) => (
                              <option key={brand.id} value={brand.id}>{brand.name}</option>
                            ))}
                          </select>
                        </label>
                        <label className="campaigns-field campaigns-field--wide">
                          <span>What the product is</span>
                          <textarea value={campaignDraft.productDescription} onChange={(event) => updateCampaignDraft('productDescription', event.target.value)} rows={2} maxLength={1500} placeholder="A reusable steel bottle that keeps water cold for 24 hours" />
                        </label>
                        <label className="campaigns-field">
                          <span>Landing page</span>
                          <input type="url" value={campaignDraft.landingUrl} onChange={(event) => updateCampaignDraft('landingUrl', event.target.value)} maxLength={300} placeholder="https://example.com/sale" />
                        </label>
                        <div className="campaigns-row">
                          <label className="campaigns-field">
                            <span>Starts</span>
                            <input type="date" value={campaignDraft.startsOn} onChange={(event) => updateCampaignDraft('startsOn', event.target.value)} />
                          </label>
                          <label className="campaigns-field">
                            <span>Ends</span>
                            <input type="date" value={campaignDraft.endsOn} min={campaignDraft.startsOn || undefined} onChange={(event) => updateCampaignDraft('endsOn', event.target.value)} />
                          </label>
                        </div>
                      </div>
                      <div className="campaigns-actions">
                        <button type="submit" className="campaigns-primary" disabled={!isCampaignDirty || busy !== null || !campaignDraft.name.trim()}>
                          {busy === 'save-campaign' ? 'Saving…' : 'Save campaign'}
                        </button>
                        {isCampaignDirty && (
                          <button type="button" className="campaigns-secondary" onClick={() => setCampaignDraft(toCampaignDraft(details))}>Discard changes</button>
                        )}
                        <button
                          type="button"
                          className="campaigns-danger"
                          onClick={handleDeleteCampaign}
                          onBlur={() => setConfirmDelete((current) => (current === 'campaign' ? null : current))}
                        >
                          <Trash2 size={14} />
                          {confirmDelete === 'campaign' ? 'Click again to delete the campaign and its variants' : 'Delete campaign'}
                        </button>
                      </div>
                    </form>

                    <section className="glass-panel campaigns-panel">
                      <h2 className="campaigns-panel-title"><Users size={15} /> Audience of this campaign</h2>
                      {segments.length > 0 ? (
                        <div className="campaigns-audience">
                          {segments.map((segment) => {
                            const isTargeted = details.segmentIds.includes(segment.id)
                            return (
                              <button
                                key={segment.id}
                                type="button"
                                className={`campaigns-audience-chip${isTargeted ? ' is-active' : ''}`}
                                aria-pressed={isTargeted}
                                onClick={() => handleToggleSegment(segment)}
                                disabled={busy !== null}
                                title={summarizeSegment(segment)}
                              >
                                {isTargeted && <Check size={13} />}
                                {segment.name}
                              </button>
                            )
                          })}
                        </div>
                      ) : (
                        <p className="campaigns-empty-line">Add audience segments on the left, then pick the ones this campaign targets.</p>
                      )}
                    </section>

                    <form className="glass-panel campaigns-panel" onSubmit={handleSaveBrief}>
                      <h2 className="campaigns-panel-title">Brief</h2>
                      <p className="campaigns-hint">The brief is the same for every segment. Only the emphasis and the wording change.</p>
                      <div className="campaigns-grid">
                        <label className="campaigns-field">
                          <span>Title</span>
                          <input type="text" value={briefDraft.title} onChange={(event) => updateBriefDraft('title', event.target.value)} maxLength={160} required />
                        </label>
                        <div className="campaigns-row">
                          <label className="campaigns-field">
                            <span>Orientation</span>
                            <select value={briefDraft.screenFormat} onChange={(event) => updateBriefDraft('screenFormat', event.target.value as BriefInput['screenFormat'])}>
                              <option value="landscape">Landscape</option>
                              <option value="portrait">Portrait</option>
                            </select>
                          </label>
                          <label className="campaigns-field">
                            <span>Variants per segment</span>
                            <select value={briefDraft.variantsRequested} onChange={(event) => updateBriefDraft('variantsRequested', Number(event.target.value))}>
                              {[1, 2, 3, 4, 5].map((count) => (
                                <option key={count} value={count}>{count}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        <label className="campaigns-field campaigns-field--wide">
                          <span>Key message</span>
                          <textarea value={briefDraft.keyMessage} onChange={(event) => updateBriefDraft('keyMessage', event.target.value)} rows={2} maxLength={2000} placeholder="20% off until Sunday" required />
                          <small>Only facts stated here can appear in the copy: prices, dates and discounts are not invented.</small>
                        </label>
                        <label className="campaigns-field">
                          <span>Call to action</span>
                          <input type="text" value={briefDraft.callToAction} onChange={(event) => updateBriefDraft('callToAction', event.target.value)} maxLength={200} placeholder="Shop now" />
                        </label>
                        <label className="campaigns-field">
                          <span>Must be mentioned</span>
                          <input type="text" value={briefDraft.mandatoryElements} onChange={(event) => updateBriefDraft('mandatoryElements', event.target.value)} maxLength={1000} placeholder="Free delivery" />
                        </label>
                        <label className="campaigns-field campaigns-field--wide">
                          <span>Restrictions</span>
                          <input type="text" value={briefDraft.restrictions} onChange={(event) => updateBriefDraft('restrictions', event.target.value)} maxLength={1000} placeholder="No health claims, no comparison with other brands" />
                        </label>
                      </div>
                      <div className="campaigns-actions">
                        <button type="submit" className="campaigns-primary" disabled={!isBriefDirty || busy !== null || !briefDraft.title.trim() || !briefDraft.keyMessage.trim()}>
                          {busy === 'save-brief' ? 'Saving…' : details.brief ? 'Save brief' : 'Create brief'}
                        </button>
                        {isBriefDirty && details.brief && (
                          <button type="button" className="campaigns-secondary" onClick={() => setBriefDraft(toBriefDraft(details))}>Discard changes</button>
                        )}
                      </div>
                    </form>

                    <section className="glass-panel campaigns-panel">
                      <div className="campaigns-panel-head">
                        <div>
                          <h2 className="campaigns-panel-title"><Sparkles size={15} /> Personalised copy</h2>
                          <p className="campaigns-hint">
                            {coverage.segments === 0
                              ? 'No segments in this campaign yet.'
                              : `${coverage.withVariants} of ${coverage.segments} segments have copy · ${coverage.withApproved} with an approved variant`}
                          </p>
                        </div>
                        <div className="campaigns-generate-controls">
                          <select value={modelId} onChange={(event) => setModelId(event.target.value)} aria-label="Model">
                            <option value="">Automatic — free models first, then paid</option>
                            {models.map((model) => (
                              <option key={model.id} value={model.id}>{describeModel(model)}</option>
                            ))}
                          </select>
                          <button type="button" className="campaigns-primary" onClick={() => void handleGenerateAll()} disabled={!canGenerate || campaignSegments.length === 0}>
                            <Sparkles size={14} className={generatingSegmentId ? 'is-busy' : undefined} />
                            {generatingSegmentId ? 'Generating…' : 'Generate for all segments'}
                          </button>
                        </div>
                      </div>

                      {generateHint && <p className="campaigns-hint campaigns-hint--strong">{generateHint}</p>}
                      {generationNote && <p className="campaigns-hint">{generationNote}</p>}

                      {grouped.groups.map(({ segment, variants }) => (
                        <div key={segment.id} className="campaigns-segment-block" aria-busy={generatingSegmentId === segment.id}>
                          <div className="campaigns-segment-block-head">
                            <div className="campaigns-segment-copy">
                              <strong>{segment.name}</strong>
                              <span>{summarizeSegment(segment)}</span>
                            </div>
                            <button type="button" className="campaigns-secondary" onClick={() => void handleGenerate(segment)} disabled={!canGenerate}>
                              <Sparkles size={14} className={generatingSegmentId === segment.id ? 'is-busy' : undefined} />
                              {generatingSegmentId === segment.id ? 'Generating…' : variants.length > 0 ? 'Generate more' : 'Generate'}
                            </button>
                          </div>
                          {generationErrors[segment.id] && (
                            <p className="campaigns-notice campaigns-notice--error" role="alert">{generationErrors[segment.id]}</p>
                          )}
                          {generatingSegmentId === segment.id && (
                            <div className="campaigns-variant-skeletons" aria-hidden="true">
                              {Array.from({ length: details.brief?.variantsRequested ?? 3 }, (_, index) => (
                                <span key={index} style={{ animationDelay: `${index * 120}ms` }} />
                              ))}
                            </div>
                          )}
                          {variants.length > 0 ? (
                            <ul className="campaigns-variants">{variants.map(renderVariant)}</ul>
                          ) : (
                            generatingSegmentId !== segment.id && <p className="campaigns-empty-line">No copy for this segment yet.</p>
                          )}
                        </div>
                      ))}

                      {grouped.unassigned.length > 0 && (
                        <div className="campaigns-segment-block">
                          <div className="campaigns-segment-block-head">
                            <div className="campaigns-segment-copy">
                              <strong>Without a segment</strong>
                              <span>Variants whose segment was deleted or removed from the campaign</span>
                            </div>
                          </div>
                          <ul className="campaigns-variants">{grouped.unassigned.map(renderVariant)}</ul>
                        </div>
                      )}
                    </section>

                    <ExperimentsPanel campaignId={details.campaign.id} segments={campaignSegments} variants={details.variants} />
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default CampaignsView
