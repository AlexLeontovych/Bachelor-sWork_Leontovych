import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { FlaskConical, Pause, Play, Plus, RefreshCw, Square, Trash2, Trophy } from 'lucide-react'
import {
  createExperiment,
  deleteExperiment,
  listExperiments,
  sendTestVisitors,
  setArmActive,
  setExperimentStatus
} from '../../../services/experimentService'
import {
  ALGORITHMS,
  GOAL_METRICS,
  STATUS_LABELS,
  availableActions,
  formatPercent,
  summarizeExperiment,
  type BanditAlgorithm,
  type Experiment,
  type GoalMetric
} from '../../../features/experiments/experimentModel'
import type { AudienceSegment, CreativeVariant } from '../../../features/campaigns/campaignModel'
import './ExperimentsPanel.css'

interface ExperimentsPanelProps {
  campaignId: string
  /** Сегменти, на які націлена кампанія. */
  segments: AudienceSegment[]
  variants: CreativeVariant[]
}

interface ExperimentDraft {
  name: string
  segmentId: string
  algorithm: BanditAlgorithm
  goalMetric: GoalMetric
  epsilon: string
  variantIds: string[]
}

const USABLE_STATUSES = new Set(['draft', 'review', 'approved'])

const errorText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback)

const ExperimentsPanel = ({ campaignId, segments, variants }: ExperimentsPanelProps) => {
  const [experiments, setExperiments] = useState<Experiment[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [draft, setDraft] = useState<ExperimentDraft | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [testRates, setTestRates] = useState<Record<string, string>>({})
  const [testProgress, setTestProgress] = useState<{ experimentId: string; done: number; total: number } | null>(null)

  const load = useCallback(async () => {
    setIsLoading(true)
    try {
      setExperiments(await listExperiments(campaignId))
    } catch (error) {
      setNotice({ tone: 'error', text: errorText(error, 'Unable to load experiments.') })
    } finally {
      setIsLoading(false)
    }
  }, [campaignId])

  useEffect(() => {
    setDraft(null)
    setNotice(null)
    void load()
  }, [load])

  const usableVariants = useMemo(() => variants.filter((variant) => USABLE_STATUSES.has(variant.status)), [variants])

  /** Варіанти, які можна порівнювати в експерименті для вибраного сегмента. */
  const candidatesFor = useCallback(
    (segmentId: string) => usableVariants.filter((variant) => (segmentId ? variant.segmentId === segmentId : true)),
    [usableVariants]
  )

  const openDraft = () => {
    const segmentId = segments.find((segment) => candidatesFor(segment.id).length >= 2)?.id ?? ''
    const candidates = candidatesFor(segmentId)
    const approved = candidates.filter((variant) => variant.status === 'approved')
    setDraft({
      name: '',
      segmentId,
      algorithm: 'thompson_sampling',
      goalMetric: 'ctr',
      epsilon: '0.1',
      // якщо затверджених менше двох, порівнюємо всі придатні варіанти сегмента
      variantIds: (approved.length >= 2 ? approved : candidates).map((variant) => variant.id)
    })
  }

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

  const epsilonValue = draft ? Number(draft.epsilon) : NaN
  const isEpsilonValid = draft?.algorithm !== 'epsilon_greedy' || (epsilonValue > 0 && epsilonValue < 1)
  const canCreate = Boolean(draft && draft.name.trim() && draft.variantIds.length >= 2 && isEpsilonValid)

  const handleCreate = (event: FormEvent) => {
    event.preventDefault()
    if (!draft || !canCreate) return
    void run('create', async () => {
      await createExperiment({
        campaignId,
        segmentId: draft.segmentId || null,
        name: draft.name,
        algorithm: draft.algorithm,
        goalMetric: draft.goalMetric,
        epsilon: draft.algorithm === 'epsilon_greedy' ? epsilonValue : null,
        variantIds: draft.variantIds
      })
      setDraft(null)
      await load()
    }, 'Unable to create the experiment.')
  }

  const handleStatus = (experiment: Experiment, action: 'start' | 'pause' | 'resume' | 'complete') => {
    void run(`${action}:${experiment.id}`, async () => {
      if (action === 'complete') {
        const summary = summarizeExperiment(experiment)
        await setExperimentStatus(experiment, 'completed', summary.isConclusive ? summary.leader?.arm.id ?? null : null)
      } else {
        await setExperimentStatus(experiment, action === 'pause' ? 'paused' : 'running')
      }
      await load()
    }, 'Unable to change the experiment status.')
  }

  const handleDelete = (experiment: Experiment) => {
    if (confirmDelete !== experiment.id) {
      setConfirmDelete(experiment.id)
      return
    }
    setConfirmDelete(null)
    void run(`delete:${experiment.id}`, async () => {
      await deleteExperiment(experiment.id)
      await load()
    }, 'Unable to delete the experiment.')
  }

  const handleToggleArm = (experiment: Experiment, armId: string, isActive: boolean) => {
    void run(`arm:${armId}`, async () => {
      await setArmActive(armId, isActive)
      await load()
    }, 'Unable to update the variant in the experiment.')
  }

  const handleTestVisitors = (experiment: Experiment, visitors: number) => {
    void run(`test:${experiment.id}`, async () => {
      const clickRates = Object.fromEntries(
        experiment.arms.map((arm) => [arm.variantId, Math.min(Math.max(Number(testRates[arm.id] ?? '3') / 100, 0), 1)])
      )
      setTestProgress({ experimentId: experiment.id, done: 0, total: visitors })
      try {
        const result = await sendTestVisitors({
          experimentId: experiment.id,
          visitors,
          clickRates,
          onProgress: (done) => setTestProgress({ experimentId: experiment.id, done, total: visitors })
        })
        setNotice({ tone: 'ok', text: `Test visitors: ${result.served} views, ${result.clicks} clicks.` })
      } finally {
        setTestProgress(null)
        await load()
      }
    }, 'Test visitors were not sent.')
  }

  const updateDraft = <Key extends keyof ExperimentDraft>(key: Key, value: ExperimentDraft[Key]) => {
    setDraft((current) => (current ? { ...current, [key]: value } : current))
  }

  const draftCandidates = draft ? candidatesFor(draft.segmentId) : []

  return (
    <section className="glass-panel campaigns-panel experiments-panel" aria-busy={isLoading}>
      <div className="campaigns-panel-head">
        <div>
          <h2 className="campaigns-panel-title"><FlaskConical size={15} /> Experiments</h2>
          <p className="campaigns-hint">
            An experiment shows several variants to real visitors and gradually gives more views to the one that performs better.
          </p>
        </div>
        <div className="campaigns-generate-controls">
          <button type="button" className="campaigns-icon-button" onClick={() => void load()} aria-label="Refresh experiments" disabled={isLoading}>
            <RefreshCw size={15} className={isLoading ? 'is-spinning' : undefined} />
          </button>
          {!draft && (
            <button type="button" className="campaigns-secondary" onClick={openDraft} disabled={usableVariants.length < 2}>
              <Plus size={14} /> New experiment
            </button>
          )}
        </div>
      </div>

      {usableVariants.length < 2 && <p className="campaigns-hint campaigns-hint--strong">An experiment needs at least two variants that are not rejected.</p>}
      {notice && (
        <p className={`campaigns-notice campaigns-notice--${notice.tone}`} role={notice.tone === 'error' ? 'alert' : 'status'}>{notice.text}</p>
      )}

      {draft && (
        <form className="experiments-form" onSubmit={handleCreate}>
          <div className="campaigns-grid">
            <label className="campaigns-field">
              <span>Experiment name</span>
              <input type="text" value={draft.name} onChange={(event) => updateDraft('name', event.target.value)} maxLength={160} placeholder="Headline test for students" autoFocus />
            </label>
            <label className="campaigns-field">
              <span>Segment</span>
              <select
                value={draft.segmentId}
                onChange={(event) => {
                  const segmentId = event.target.value
                  setDraft((current) => (current ? { ...current, segmentId, variantIds: candidatesFor(segmentId).map((variant) => variant.id) } : current))
                }}
              >
                <option value="">All segments</option>
                {segments.map((segment) => (
                  <option key={segment.id} value={segment.id}>{segment.name}</option>
                ))}
              </select>
            </label>
            <label className="campaigns-field">
              <span>Algorithm</span>
              <select value={draft.algorithm} onChange={(event) => updateDraft('algorithm', event.target.value as BanditAlgorithm)}>
                {ALGORITHMS.map((algorithm) => (
                  <option key={algorithm.value} value={algorithm.value}>{algorithm.label}</option>
                ))}
              </select>
              <small>{ALGORITHMS.find((algorithm) => algorithm.value === draft.algorithm)?.hint}</small>
            </label>
            <div className="campaigns-row">
              <label className="campaigns-field">
                <span>Goal</span>
                <select value={draft.goalMetric} onChange={(event) => updateDraft('goalMetric', event.target.value as GoalMetric)}>
                  {GOAL_METRICS.map((metric) => (
                    <option key={metric.value} value={metric.value}>{metric.label}</option>
                  ))}
                </select>
              </label>
              {draft.algorithm === 'epsilon_greedy' && (
                <label className="campaigns-field">
                  <span>Epsilon</span>
                  <input type="number" min={0.01} max={0.99} step={0.01} value={draft.epsilon} onChange={(event) => updateDraft('epsilon', event.target.value)} aria-invalid={!isEpsilonValid} />
                  <small>Share of random views.</small>
                </label>
              )}
            </div>
          </div>

          <fieldset className="experiments-variants">
            <legend>Variants to compare</legend>
            {draftCandidates.length > 0 ? (
              draftCandidates.map((variant) => (
                <label key={variant.id} className="experiments-variant-option">
                  <input
                    type="checkbox"
                    checked={draft.variantIds.includes(variant.id)}
                    onChange={(event) =>
                      updateDraft('variantIds', event.target.checked ? [...draft.variantIds, variant.id] : draft.variantIds.filter((id) => id !== variant.id))
                    }
                  />
                  <span>
                    <strong>{variant.label}</strong>
                    {variant.headline ? ` — ${variant.headline}` : ''}
                  </span>
                </label>
              ))
            ) : (
              <p className="campaigns-empty-line">This segment has no variants to compare.</p>
            )}
          </fieldset>

          <div className="campaigns-actions">
            <button type="submit" className="campaigns-primary" disabled={!canCreate || busy !== null}>
              {busy === 'create' ? 'Creating…' : 'Create experiment'}
            </button>
            <button type="button" className="campaigns-secondary" onClick={() => setDraft(null)}>Cancel</button>
            {draft.variantIds.length < 2 && <span className="campaigns-hint campaigns-hint--strong">Pick at least two variants.</span>}
          </div>
        </form>
      )}

      {!isLoading && experiments.length === 0 && !draft && <p className="campaigns-empty-line">No experiments in this campaign yet.</p>}

      {experiments.map((experiment) => {
        const summary = summarizeExperiment(experiment)
        const activeArms = experiment.arms.filter((arm) => arm.isActive).length
        const actions = availableActions(experiment.status, activeArms)
        const goal = GOAL_METRICS.find((metric) => metric.value === experiment.goalMetric) ?? GOAL_METRICS[0]
        const winner = experiment.arms.find((arm) => arm.id === experiment.winnerArmId)
        const canEditArms = experiment.status !== 'completed'

        return (
          <article key={experiment.id} className="experiments-card">
            <header className="experiments-card-head">
              <div className="campaigns-segment-copy">
                <strong>{experiment.name}</strong>
                <span>
                  {ALGORITHMS.find((algorithm) => algorithm.value === experiment.algorithm)?.label}
                  {experiment.epsilon !== null ? ` (ε = ${experiment.epsilon})` : ''} · {goal.label} ·{' '}
                  {segments.find((segment) => segment.id === experiment.segmentId)?.name ?? 'All segments'}
                </span>
              </div>
              <span className={`experiments-status experiments-status--${experiment.status}`}>{STATUS_LABELS[experiment.status]}</span>
            </header>

            <p className={`experiments-verdict${summary.isConclusive ? ' is-conclusive' : ''}`}>
              {experiment.status === 'completed'
                ? winner
                  ? <><Trophy size={14} /> Winner: {winner.variantLabel}</>
                  : 'Completed without a clear winner.'
                : summary.verdict}
            </p>

            <div className="experiments-table" role="table" aria-label={`Variants of ${experiment.name}`}>
              <div className="experiments-row experiments-row--head" role="row">
                <span role="columnheader">Variant</span>
                <span role="columnheader">Views</span>
                <span role="columnheader">{goal.successLabel === 'clicks' ? 'Clicks' : 'Conversions'}</span>
                <span role="columnheader">Rate</span>
                <span role="columnheader">Chance to be the best</span>
                <span role="columnheader">In rotation</span>
              </div>
              {summary.arms.map(({ arm, successes, rate, winProbability }) => (
                <div key={arm.id} className={`experiments-row${arm.isActive ? '' : ' is-off'}`} role="row">
                  <span role="cell" className="experiments-arm-name">
                    <strong>{arm.variantLabel}</strong>
                    {arm.headline && <small>{arm.headline}</small>}
                  </span>
                  <span role="cell" className="experiments-number">{arm.impressions}</span>
                  <span role="cell" className="experiments-number">{successes}</span>
                  <span role="cell" className="experiments-number">{formatPercent(rate)}</span>
                  <span role="cell" className="experiments-probability">
                    <span className="experiments-bar" aria-hidden="true"><span style={{ width: `${Math.round(winProbability * 100)}%` }} /></span>
                    <span className="experiments-number">{arm.isActive ? formatPercent(winProbability, 0) : '—'}</span>
                  </span>
                  <span role="cell">
                    <input
                      type="checkbox"
                      checked={arm.isActive}
                      disabled={!canEditArms || busy !== null}
                      onChange={(event) => handleToggleArm(experiment, arm.id, event.target.checked)}
                      aria-label={`${arm.variantLabel} in rotation`}
                    />
                  </span>
                </div>
              ))}
            </div>

            <div className="campaigns-actions">
              {actions.includes('start') && (
                <button type="button" className="campaigns-primary" onClick={() => handleStatus(experiment, 'start')} disabled={busy !== null}>
                  <Play size={14} /> Start
                </button>
              )}
              {actions.includes('resume') && (
                <button type="button" className="campaigns-primary" onClick={() => handleStatus(experiment, 'resume')} disabled={busy !== null}>
                  <Play size={14} /> Resume
                </button>
              )}
              {actions.includes('pause') && (
                <button type="button" className="campaigns-secondary" onClick={() => handleStatus(experiment, 'pause')} disabled={busy !== null}>
                  <Pause size={14} /> Pause
                </button>
              )}
              {actions.includes('complete') && (
                <button type="button" className="campaigns-secondary" onClick={() => handleStatus(experiment, 'complete')} disabled={busy !== null}>
                  <Square size={13} /> Finish
                </button>
              )}
              {experiment.status === 'draft' && activeArms < 2 && <span className="campaigns-hint campaigns-hint--strong">Needs two variants in rotation to start.</span>}
              {actions.includes('delete') && (
                <button
                  type="button"
                  className="campaigns-danger"
                  onClick={() => handleDelete(experiment)}
                  onBlur={() => setConfirmDelete((current) => (current === experiment.id ? null : current))}
                >
                  <Trash2 size={14} />
                  {confirmDelete === experiment.id ? 'Click again to delete the experiment and its events' : 'Delete'}
                </button>
              )}
            </div>

            {experiment.status === 'running' && (
              <details className="experiments-connect">
                <summary>How to connect a banner</summary>
                <p>
                  The page that shows the banner sends a POST request to the <code>experiment-serve</code> function and gets the variant to show.
                  The visitor id is any string the page keeps for one visitor.
                </p>
                <pre>{`{ "action": "serve", "experimentId": "${experiment.id}", "sessionId": "<visitor id>" }\n{ "action": "event", "armId": "<armId from the answer>", "eventType": "click", "sessionId": "<visitor id>" }`}</pre>
              </details>
            )}

            {import.meta.env.DEV && experiment.status === 'running' && (
              <div className="experiments-test">
                <strong>Test visitors (development only)</strong>
                <p className="campaigns-hint">
                  Sends visitors through the real serving function. Each one clicks with the probability you set, so the counters above change as with real traffic.
                </p>
                <div className="experiments-test-rates">
                  {experiment.arms.filter((arm) => arm.isActive).map((arm) => (
                    <label key={arm.id} className="campaigns-field">
                      <span>{arm.variantLabel}, click rate %</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        value={testRates[arm.id] ?? '3'}
                        onChange={(event) => setTestRates((current) => ({ ...current, [arm.id]: event.target.value }))}
                      />
                    </label>
                  ))}
                </div>
                <div className="campaigns-actions">
                  {[50, 200].map((visitors) => (
                    <button key={visitors} type="button" className="campaigns-secondary" onClick={() => handleTestVisitors(experiment, visitors)} disabled={busy !== null}>
                      Send {visitors} visitors
                    </button>
                  ))}
                  {testProgress?.experimentId === experiment.id && (
                    <span className="campaigns-hint">{testProgress.done} of {testProgress.total} sent…</span>
                  )}
                </div>
              </div>
            )}
          </article>
        )
      })}
    </section>
  )
}

export default ExperimentsPanel
