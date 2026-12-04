import CampaignsView from '../../components/campaigns/CampaignsView/CampaignsView'
import { transformProjectFromDB } from '../../services/projectService'

/** Екран кампаній: сегменти аудиторії, бриф і персоналізовані тексти. */
const CampaignsScreen = ({
  isGuest, navigateToView, activeWorkspace, loadProjects, handleEditProject,
  workspacePlanPurchaseModalElement, studioNoticeModalElement, qaFeedbackNotificationModalElement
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
          <div className="app-loading-eyebrow">Campaigns</div>
          <h1 className="app-loading-title">Loading the workspace</h1>
        </div>
      </div>
    )
  }
  return (
    <>
      <CampaignsView
        workspaceId={activeWorkspace.workspaceId}
        workspaceName={activeWorkspace.workspaceName}
        onBack={() => navigateToView('projects')}
        onOpenProject={async (projectRow) => {
          // список проєктів оновлюється, щоб новий креатив був у ньому після повернення з редактора
          await loadProjects(activeWorkspace.workspaceId)
          await handleEditProject(transformProjectFromDB(projectRow))
        }}
      />
      {workspacePlanPurchaseModalElement}
      {studioNoticeModalElement}
      {qaFeedbackNotificationModalElement}
    </>
  )
}

export default CampaignsScreen
