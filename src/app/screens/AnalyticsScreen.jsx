import AnalyticsView from '../../components/analytics/AnalyticsView/AnalyticsView'

/** Екран аналітики: використання AI, оцінки, експерименти та порівняння алгоритмів. */
const AnalyticsScreen = ({
  isGuest, navigateToView, activeWorkspace, workspacePlanPurchaseModalElement,
  studioNoticeModalElement, qaFeedbackNotificationModalElement
}) => {
  if (isGuest) {
    navigateToView('projects', { replace: true })
    return null
  }
  // Після перезавантаження сторінки простір визначається не одразу: чекаємо, а не йдемо зі сторінки.
  if (!activeWorkspace?.workspaceId) {
    return (
      <div className="app-loading-screen">
        <div className="app-loading-panel">
          <div className="app-loading-eyebrow">Analytics</div>
          <h1 className="app-loading-title">Loading the workspace</h1>
        </div>
      </div>
    )
  }
  return (
    <>
      <AnalyticsView
        workspaceId={activeWorkspace.workspaceId}
        workspaceName={activeWorkspace.workspaceName}
        onBack={() => navigateToView('projects')}
      />
      {workspacePlanPurchaseModalElement}
      {studioNoticeModalElement}
      {qaFeedbackNotificationModalElement}
    </>
  )
}

export default AnalyticsScreen
