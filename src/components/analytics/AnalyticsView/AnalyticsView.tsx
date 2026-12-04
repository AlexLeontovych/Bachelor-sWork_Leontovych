import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { Activity, Download, FlaskConical, Gauge, Play, Sparkles } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, Rectangle, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import PageHeader from '../../shared/ui/PageHeader'
import { getWorkspaceAnalytics, type WorkspaceAnalytics } from '../../../services/analyticsService'
import {
  RANGE_PRESETS,
  averageByCriterion,
  compareStrategies,
  formatCount,
  formatDayLabel,
  formatLatency,
  formatShare,
  overallAverage,
  parseRates,
  rangeForLastDays,
  requestsByDay,
  summarizeGenerations,
  trafficByDay,
  usageByModel,
  type ComparisonResult
} from '../../../features/analytics/analyticsModel'
import { ALGORITHMS, CRITERION_LABELS, STATUS_LABELS, type ExperimentStatus } from '../../../features/experiments/experimentModel'
import './AnalyticsView.css'

interface AnalyticsViewProps {
  workspaceId: string
  workspaceName?: string
  onBack: () => void
}

/** Колір стратегії закріплений за нею, а не за місцем у списку. */
const STRATEGY_COLORS: Record<string, string> = {
  uniform: 'var(--series-1)',
  epsilon_greedy: 'var(--series-2)',
  ucb1: 'var(--series-3)',
  thompson_sampling: 'var(--series-4)'
}

const AXIS_TICK = { fill: 'var(--text-muted)', fontSize: 12 }
const VISITOR_OPTIONS = [2000, 5000, 20000]
const RUN_OPTIONS = [10, 30, 100]

interface TooltipRow {
  key: string
  label: string
  value: string
  color?: string
}

/** Підказка графіка: значення виділене, назва ряду — другорядна, ключ — коротка лінія кольору ряду. */
const ChartTooltip = ({ title, rows }: { title: string; rows: TooltipRow[] }) => (
  <div className="analytics-tooltip">
    <span className="analytics-tooltip-title">{title}</span>
    {rows.map((row) => (
      <span key={row.key} className="analytics-tooltip-row">
        {row.color && <i style={{ background: row.color }} />}
        <strong>{row.value}</strong>
        <span>{row.label}</span>
      </span>
    ))}
  </div>
)

const describeAlgorithm = (code: string) => ALGORITHMS.find((item) => item.value === code)?.label ?? code

const AnalyticsView = ({ workspaceId, workspaceName, onBack }: AnalyticsViewProps) => {
  const [days, setDays] = useState(30)
  const [analytics, setAnalytics] = useState<WorkspaceAnalytics | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [ratesText, setRatesText] = useState('2, 3, 5')
  const [visitors, setVisitors] = useState(5000)
  const [runs, setRuns] = useState(30)
  const [epsilonText, setEpsilonText] = useState('0.1')
  const [comparison, setComparison] = useState<ComparisonResult | null>(null)
  const [comparisonNote, setComparisonNote] = useState('')
  const [isComparing, setIsComparing] = useState(false)

  const range = useMemo(() => rangeForLastDays(days), [days])

  const load = useCallback(async () => {
    setIsLoading(true)
    setLoadError('')
    try {
      setAnalytics(await getWorkspaceAnalytics(workspaceId, range))
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load analytics.')
    } finally {
      setIsLoading(false)
    }
  }, [workspaceId, range])

  useEffect(() => {
    void load()
  }, [load])

  const generationSummary = useMemo(() => summarizeGenerations(analytics?.generations ?? []), [analytics])
  const dailyRequests = useMemo(() => requestsByDay(analytics?.generations ?? [], range), [analytics, range])
  const modelUsage = useMemo(() => usageByModel(analytics?.generations ?? [], analytics?.modelNames ?? {}), [analytics])
  const criteria = useMemo(() => averageByCriterion(analytics?.criteria ?? []), [analytics])
  const judgeAverage = useMemo(() => overallAverage(criteria), [criteria])
  const traffic = useMemo(() => trafficByDay(analytics?.experimentDays ?? [], range), [analytics, range])

  const trafficTotals = useMemo(
    () => traffic.reduce((sum, day) => ({ impressions: sum.impressions + day.impressions, clicks: sum.clicks + day.clicks }), { impressions: 0, clicks: 0 }),
    [traffic]
  )
  const maxModelRequests = Math.max(...modelUsage.map((item) => item.requests), 1)
  const hasRequests = generationSummary.requests > 0
  const hasTraffic = trafficTotals.impressions > 0
  const hasScores = criteria.some((item) => item.scores > 0)

  const rates = parseRates(ratesText)
  const epsilon = Number(epsilonText)
  const isEpsilonValid = epsilon > 0 && epsilon < 1

  const runComparison = useCallback(
    (nextRates: number[], nextVisitors: number, nextRuns: number, nextEpsilon: number) => {
      setIsComparing(true)
      // моделювання займає помітний час: спершу даємо інтерфейсу показати, що воно почалося
      window.setTimeout(() => {
        setComparison(compareStrategies({ rates: nextRates, visitors: nextVisitors, runs: nextRuns, epsilon: nextEpsilon }))
        setComparisonNote(
          `${nextRates.length} variants with click rates ${nextRates.map((rate) => `${Number((rate * 100).toFixed(2))}%`).join(', ')} · ${formatCount(nextVisitors)} visitors · average of ${nextRuns} runs`
        )
        setIsComparing(false)
      }, 30)
    },
    []
  )

  useEffect(() => {
    runComparison([0.02, 0.03, 0.05], 5000, 30, 0.1)
  }, [runComparison])

  const handleCompare = (event: FormEvent) => {
    event.preventDefault()
    if (!rates || !isEpsilonValid || isComparing) return
    runComparison(rates, visitors, runs, epsilon)
  }

  const comparisonData = useMemo(
    () =>
      comparison
        ? [
            // до першого відвідувача жодна стратегія нічого не втратила
            { visitors: 0, ...Object.fromEntries(comparison.strategies.map((strategy) => [strategy.id, 0])) },
            ...comparison.visitors.map((count, index) => ({
              visitors: count,
              ...Object.fromEntries(comparison.strategies.map((strategy) => [strategy.id, strategy.regret[index]]))
            }))
          ]
        : [],
    [comparison]
  )

  /** П'ять рівновіддалених позначок осі відвідувачів: від нуля до останнього. */
  const visitorTicks = useMemo(() => {
    const last = comparison?.visitors[comparison.visitors.length - 1] ?? 0
    return [0, 0.25, 0.5, 0.75, 1].map((share) => Math.round(last * share))
  }, [comparison])

  const handleDownload = () => {
    if (!comparison) return
    const header = ['visitors', ...comparison.strategies.map((strategy) => strategy.id)].join(',')
    const lines = comparison.visitors.map((count, index) => [count, ...comparison.strategies.map((strategy) => strategy.regret[index])].join(','))
    const url = URL.createObjectURL(new Blob([[header, ...lines].join('\n')], { type: 'text/csv' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'strategy-regret.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  const tiles = [
    { label: 'AI requests', value: formatCount(generationSummary.requests), note: hasRequests ? `${formatCount(generationSummary.failed)} failed` : 'No requests in this period' },
    { label: 'Success rate', value: formatShare(generationSummary.successRate), note: 'Of finished requests' },
    { label: 'Average response time', value: formatLatency(generationSummary.averageLatencyMs), note: 'Successful requests' },
    { label: 'Credits spent', value: formatCount(analytics?.credits.spent ?? 0), note: `${formatCount(analytics?.credits.granted ?? 0)} added` },
    { label: 'Experiment views', value: formatCount(trafficTotals.impressions), note: `${formatCount(trafficTotals.clicks)} clicks` },
    {
      label: 'Click-through rate',
      value: formatShare(hasTraffic ? trafficTotals.clicks / trafficTotals.impressions : null, 2),
      note: 'All experiments'
    },
    { label: 'Judge score', value: judgeAverage === null ? '—' : `${judgeAverage.toFixed(1)} / 5`, note: 'Average of six criteria' }
  ]

  return (
    <div className="analytics-view">
      <PageHeader backLabel="Return to projects" onBack={onBack} onLogoClick={onBack} searchPlaceholder={null} />

      <div className="app-page analytics-page">
        <div className="app-shell analytics-shell">
          <header>
            <h1 className="analytics-title">Analytics</h1>
            <p className="analytics-subtitle">
              AI usage, copy quality and experiment results{workspaceName ? ` of ${workspaceName}` : ''}. Days are counted in UTC.
            </p>
          </header>

          <div className="analytics-filters" role="group" aria-label="Period">
            {RANGE_PRESETS.map((preset) => (
              <button
                key={preset.days}
                type="button"
                className={`analytics-filter${preset.days === days ? ' is-active' : ''}`}
                aria-pressed={preset.days === days}
                onClick={() => setDays(preset.days)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {loadError && (
            <div className="glass-panel analytics-card">
              <p className="analytics-error" role="alert">{loadError}</p>
              <button type="button" className="analytics-secondary" onClick={() => void load()}>Try again</button>
            </div>
          )}

          {/* Під час оновлення попередні цифри лишаються на місці приглушеними: без стрибків верстки */}
          {!analytics && isLoading && <div className="glass-panel analytics-card analytics-placeholder" aria-busy="true" />}

          {analytics && (
          <div className={`analytics-data${isLoading ? ' is-refreshing' : ''}`} aria-busy={isLoading}>
            <section className="analytics-tiles" aria-label="Summary">
              {tiles.map((tile) => (
                <div key={tile.label} className="glass-panel analytics-tile">
                  <span className="analytics-tile-label">{tile.label}</span>
                  <strong className="analytics-tile-value">{tile.value}</strong>
                  <span className="analytics-tile-note">{tile.note}</span>
                </div>
              ))}
            </section>

            <div className="analytics-grid">
              <section className="glass-panel analytics-card analytics-card--wide">
                <h2 className="analytics-card-title"><Sparkles size={15} /> AI requests per day</h2>
                {hasRequests ? (
                  <>
                    <ul className="analytics-legend">
                      <li><i className="is-box" style={{ background: 'var(--series-1)' }} /> Successful</li>
                      <li><i className="is-box" style={{ background: 'var(--status-critical)' }} /> Failed</li>
                    </ul>
                    <div className="analytics-chart">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={dailyRequests} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
                          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                          <XAxis dataKey="day" tickFormatter={formatDayLabel} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: 'var(--chart-axis)' }} minTickGap={24} />
                          <YAxis allowDecimals={false} tick={AXIS_TICK} tickLine={false} axisLine={false} width={36} tickFormatter={formatCount} />
                          <Tooltip
                            cursor={{ fill: 'var(--fill-2)' }}
                            content={({ active, payload, label }) =>
                              active && payload?.length ? (
                                <ChartTooltip
                                  title={formatDayLabel(String(label))}
                                  rows={[
                                    { key: 'ok', label: 'successful', value: formatCount(Number(payload[0].payload.succeeded)), color: 'var(--series-1)' },
                                    { key: 'failed', label: 'failed', value: formatCount(Number(payload[0].payload.failed)), color: 'var(--status-critical)' }
                                  ]}
                                />
                              ) : null
                            }
                          />
                          <Bar
                            dataKey="succeeded"
                            stackId="requests"
                            fill="var(--series-1)"
                            stroke="var(--surface)"
                            strokeWidth={2}
                            maxBarSize={24}
                            isAnimationActive={false}
                            // заокруглений лише вільний кінець стовпця: успішні — тільки коли над ними немає невдалих
                            shape={(props: any) => <Rectangle {...props} radius={props.payload.failed > 0 ? 0 : [4, 4, 0, 0]} />}
                          />
                          <Bar dataKey="failed" stackId="requests" fill="var(--status-critical)" stroke="var(--surface)" strokeWidth={2} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <details className="analytics-table-toggle">
                      <summary>Show as table</summary>
                      <table className="analytics-table">
                        <thead><tr><th>Day</th><th>Successful</th><th>Failed</th></tr></thead>
                        <tbody>
                          {dailyRequests.filter((day) => day.succeeded + day.failed > 0).map((day) => (
                            <tr key={day.day}><td>{formatDayLabel(day.day)}</td><td>{day.succeeded}</td><td>{day.failed}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </details>
                  </>
                ) : (
                  <p className="analytics-empty">No AI requests in this period. They appear here after the first generation or evaluation.</p>
                )}
              </section>

              <section className="glass-panel analytics-card">
                <h2 className="analytics-card-title"><Activity size={15} /> Requests by model</h2>
                {modelUsage.length > 0 ? (
                  <ul className="analytics-bars">
                    {modelUsage.map((model) => (
                      <li key={model.modelId} title={`${model.name}: ${model.requests} requests, ${model.failed} failed, ${formatLatency(model.averageLatencyMs)} on average`}>
                        <span className="analytics-bar-name">{model.name}</span>
                        <span className="analytics-bar-track"><span style={{ width: `${(model.requests / maxModelRequests) * 100}%` }} /></span>
                        <span className="analytics-bar-value">{formatCount(model.requests)}</span>
                        <span className="analytics-bar-note">{formatLatency(model.averageLatencyMs)} · {model.failed} failed</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="analytics-empty">No requests in this period.</p>
                )}
              </section>

              <section className="glass-panel analytics-card">
                <h2 className="analytics-card-title"><Gauge size={15} /> Judge scores by criterion</h2>
                {hasScores ? (
                  <ul className="analytics-bars">
                    {criteria.map((item) => (
                      <li key={item.criterion} title={`${CRITERION_LABELS[item.criterion]}: ${item.average ?? '—'} of 5 from ${item.scores} evaluations`}>
                        <span className="analytics-bar-name">{CRITERION_LABELS[item.criterion]}</span>
                        <span className="analytics-bar-track"><span style={{ width: `${((item.average ?? 0) / 5) * 100}%` }} /></span>
                        <span className="analytics-bar-value">{item.average === null ? '—' : item.average.toFixed(1)}</span>
                        <span className="analytics-bar-note">{item.scores} {item.scores === 1 ? 'evaluation' : 'evaluations'} · scale 1–5</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="analytics-empty">No variants were evaluated in this period.</p>
                )}
              </section>

              <section className="glass-panel analytics-card analytics-card--wide">
                <h2 className="analytics-card-title"><FlaskConical size={15} /> Click-through rate of experiments per day</h2>
                {hasTraffic ? (
                  <>
                    <div className="analytics-chart">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={traffic} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                          <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                          <XAxis dataKey="day" tickFormatter={formatDayLabel} tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: 'var(--chart-axis)' }} minTickGap={24} />
                          <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={44} tickFormatter={(value) => `${value}%`} />
                          <Tooltip
                            cursor={{ stroke: 'var(--chart-axis)', strokeWidth: 1 }}
                            content={({ active, payload, label }) =>
                              active && payload?.length ? (
                                <ChartTooltip
                                  title={formatDayLabel(String(label))}
                                  rows={[
                                    { key: 'ctr', label: 'click-through rate', value: `${payload[0].payload.ctr}%`, color: 'var(--series-1)' },
                                    { key: 'views', label: 'views', value: formatCount(Number(payload[0].payload.impressions)) },
                                    { key: 'clicks', label: 'clicks', value: formatCount(Number(payload[0].payload.clicks)) }
                                  ]}
                                />
                              ) : null
                            }
                          />
                          <Line
                            dataKey="ctr"
                            type="linear"
                            stroke="var(--series-1)"
                            strokeWidth={2}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            // день без показів — розрив лінії, а не нуль; точки видно завжди, бо одиночний день лінії не утворює
                            connectNulls={false}
                            dot={{ r: 4, fill: 'var(--series-1)', stroke: 'var(--surface)', strokeWidth: 2 }}
                            activeDot={{ r: 5, fill: 'var(--series-1)', stroke: 'var(--surface)', strokeWidth: 2 }}
                            isAnimationActive={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                    <details className="analytics-table-toggle">
                      <summary>Show as table</summary>
                      <table className="analytics-table">
                        <thead><tr><th>Day</th><th>Views</th><th>Clicks</th><th>CTR</th></tr></thead>
                        <tbody>
                          {traffic.filter((day) => day.impressions > 0).map((day) => (
                            <tr key={day.day}><td>{formatDayLabel(day.day)}</td><td>{day.impressions}</td><td>{day.clicks}</td><td>{day.ctr}%</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </details>
                  </>
                ) : (
                  <p className="analytics-empty">No experiment views in this period.</p>
                )}
              </section>

              <section className="glass-panel analytics-card analytics-card--wide">
                <h2 className="analytics-card-title"><FlaskConical size={15} /> Experiments</h2>
                {analytics && analytics.experiments.length > 0 ? (
                  <div className="analytics-table-scroll">
                    <table className="analytics-table">
                      <thead>
                        <tr><th>Experiment</th><th>Campaign</th><th>Status</th><th>Algorithm</th><th>Variants</th><th>Views</th><th>Clicks</th><th>CTR</th><th>Winner</th></tr>
                      </thead>
                      <tbody>
                        {analytics.experiments.map((experiment) => (
                          <tr key={experiment.id}>
                            <td>{experiment.name}</td>
                            <td>{experiment.campaignName}</td>
                            <td>{STATUS_LABELS[experiment.status as ExperimentStatus] ?? experiment.status}</td>
                            <td>{describeAlgorithm(experiment.algorithm)}</td>
                            <td>{experiment.arms}</td>
                            <td>{formatCount(experiment.impressions)}</td>
                            <td>{formatCount(experiment.clicks)}</td>
                            <td>{formatShare(experiment.impressions > 0 ? experiment.clicks / experiment.impressions : null, 2)}</td>
                            <td>{experiment.winnerLabel ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="analytics-empty">No experiments in this workspace yet. Create one on the campaign page.</p>
                )}
              </section>
            </div>
          </div>
          )}

          <section className="glass-panel analytics-card">
            <h2 className="analytics-card-title"><FlaskConical size={15} /> Compare allocation strategies</h2>
            <p className="analytics-hint">
              A simulation on made-up visitors, not on your data. Each strategy decides which variant every visitor sees. Regret is the number of clicks
              lost compared with showing only the best variant: the lower the line, the less traffic the strategy wasted on weak variants.
            </p>

            <form className="analytics-lab-form" onSubmit={handleCompare}>
              <label className="analytics-field">
                <span>Click rates of the variants, %</span>
                <input type="text" value={ratesText} onChange={(event) => setRatesText(event.target.value)} aria-invalid={!rates} placeholder="2, 3, 5" />
                <small>{rates ? `${rates.length} variants` : 'Two to eight numbers from 0 to 100, separated by commas.'}</small>
              </label>
              <label className="analytics-field">
                <span>Visitors</span>
                <select value={visitors} onChange={(event) => setVisitors(Number(event.target.value))}>
                  {VISITOR_OPTIONS.map((count) => (
                    <option key={count} value={count}>{formatCount(count)}</option>
                  ))}
                </select>
              </label>
              <label className="analytics-field">
                <span>Runs to average</span>
                <select value={runs} onChange={(event) => setRuns(Number(event.target.value))}>
                  {RUN_OPTIONS.map((count) => (
                    <option key={count} value={count}>{count}</option>
                  ))}
                </select>
              </label>
              <label className="analytics-field">
                <span>Epsilon</span>
                <input type="number" min={0.01} max={0.99} step={0.01} value={epsilonText} onChange={(event) => setEpsilonText(event.target.value)} aria-invalid={!isEpsilonValid} />
                <small>Random share for epsilon-greedy.</small>
              </label>
              <button type="submit" className="analytics-primary" disabled={!rates || !isEpsilonValid || isComparing}>
                <Play size={14} />
                {isComparing ? 'Simulating…' : 'Run simulation'}
              </button>
            </form>

            {comparison && (
              <div className={`analytics-lab-result${isComparing ? ' is-refreshing' : ''}`}>
                <p className="analytics-hint">{comparisonNote}</p>
                <ul className="analytics-legend">
                  {comparison.strategies.map((strategy) => (
                    <li key={strategy.id}><i className="is-line" style={{ background: STRATEGY_COLORS[strategy.id] }} /> {strategy.label}</li>
                  ))}
                </ul>
                <div className="analytics-chart analytics-chart--tall">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={comparisonData} margin={{ top: 8, right: 16, bottom: 18, left: 8 }}>
                      <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
                      <XAxis
                        dataKey="visitors"
                        type="number"
                        domain={[0, 'dataMax']}
                        ticks={visitorTicks}
                        tick={AXIS_TICK}
                        tickLine={false}
                        axisLine={{ stroke: 'var(--chart-axis)' }}
                        tickFormatter={formatCount}
                        label={{ value: 'Visitors', position: 'insideBottom', offset: -10, fill: 'var(--text-muted)', fontSize: 12 }}
                      />
                      <YAxis
                        tick={AXIS_TICK}
                        tickLine={false}
                        axisLine={false}
                        width={52}
                        tickFormatter={formatCount}
                        label={{ value: 'Clicks lost', angle: -90, position: 'insideLeft', offset: 4, fill: 'var(--text-muted)', fontSize: 12 }}
                      />
                      <Tooltip
                        cursor={{ stroke: 'var(--chart-axis)', strokeWidth: 1 }}
                        content={({ active, payload, label }) =>
                          active && payload?.length ? (
                            <ChartTooltip
                              title={`After ${formatCount(Number(label))} visitors`}
                              rows={comparison.strategies.map((strategy) => ({
                                key: strategy.id,
                                label: strategy.label,
                                value: `${Number(payload[0].payload[strategy.id]).toFixed(1)} lost`,
                                color: STRATEGY_COLORS[strategy.id]
                              }))}
                            />
                          ) : null
                        }
                      />
                      {comparison.strategies.map((strategy) => (
                        <Line
                          key={strategy.id}
                          dataKey={strategy.id}
                          type="linear"
                          stroke={STRATEGY_COLORS[strategy.id]}
                          strokeWidth={2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          dot={false}
                          activeDot={{ r: 4, fill: STRATEGY_COLORS[strategy.id], stroke: 'var(--surface)', strokeWidth: 2 }}
                          isAnimationActive={false}
                        />
                      ))}
                    </LineChart>
                  </ResponsiveContainer>
                </div>

                <div className="analytics-table-scroll">
                  <table className="analytics-table">
                    <thead>
                      <tr><th>Strategy</th><th>Clicks lost</th><th>Clicks received</th><th>Views given to the best variant</th></tr>
                    </thead>
                    <tbody>
                      {comparison.strategies.map((strategy) => (
                        <tr key={strategy.id}>
                          <td><i className="analytics-swatch" style={{ background: STRATEGY_COLORS[strategy.id] }} /> {strategy.label}</td>
                          <td>{strategy.finalRegret.toFixed(1)}</td>
                          <td>{strategy.successes.toFixed(1)} of {comparison.idealSuccesses.toFixed(0)} possible</td>
                          <td>{formatShare(strategy.bestArmShare)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button type="button" className="analytics-secondary" onClick={handleDownload}>
                  <Download size={14} /> Download the curves as CSV
                </button>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

export default AnalyticsView
