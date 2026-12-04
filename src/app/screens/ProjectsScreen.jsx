import ProjectModal from '../../components/project/ProjectModal/ProjectModal'
import ProjectsList from '../../components/project/ProjectsList/ProjectsList'

/** Екран списку проєктів із вікнами створення та імпорту. */
const ProjectsScreen = ({
  projects, editingProjectId, handleNewProject, handleEditProject, handleUpdateProject,
  setEditingProjectId, handleProjectPreview, handleProjectExport, handleProjectClone,
  handleProjectImport, handleProjectWorkflowAction, handleDeleteProject,
  handleOpenWorkspaceAccess, isGuest, handleOpenWorkspacePlanPurchase,
  canJoinTeamWorkspaceFromHeader, setIsWorkspaceJoinModalOpen, activeWorkspace,
  accessibleWorkspaces, workflowProfile, projectNotifications, unreadProjectNotificationCount,
  workspaceSyncState, handleProjectNotificationSelect, handleMarkAllProjectNotificationsRead,
  handleClearProjectNotifications, handleWorkspaceChange, handleReturnToLogin,
  setCabinetInitialTab, setCabinetInitialMember, navigateToView, showProjectModal, projectName,
  projectStatus, projectFormat, projectScreenFormat, projectDeveloperId, projectQaId,
  projectAssignableUsers, canAssignProjectMembers, setProjectName, setProjectStatus,
  setProjectFormat, setProjectScreenFormat, setProjectDeveloperId, setProjectQaId,
  handleCloseModal, handleCreateProject, setShowProjectModal, workspaceInviteModalElement,
  workspaceJoinModalElement, workspacePlanPurchaseModalElement,
  workspaceJoinRequestModalElement, studioNoticeModalElement, qaFeedbackNotificationModalElement
}) => {
  return (
    <>
      <ProjectsList
        projects={projects}
        editingProjectId={editingProjectId}
        onNewProject={handleNewProject}
        onEditProject={handleEditProject}
        onUpdateProject={handleUpdateProject}
        onSetEditingId={setEditingProjectId}
        onProjectPreview={(project, format) => handleProjectPreview(project, format, 'projects')}
        onProjectExport={handleProjectExport}
        onProjectClone={handleProjectClone}
        onProjectImport={handleProjectImport}
        onProjectWorkflowAction={handleProjectWorkflowAction}
        onDeleteProject={handleDeleteProject}
        onOpenWorkspaceAccess={handleOpenWorkspaceAccess}
        onCreateTeamWorkspace={!isGuest ? handleOpenWorkspacePlanPurchase : undefined}
        onOpenWorkspaceJoin={canJoinTeamWorkspaceFromHeader ? () => setIsWorkspaceJoinModalOpen(true) : undefined}
        activeWorkspace={activeWorkspace}
        accessibleWorkspaces={accessibleWorkspaces}
        workflowProfile={workflowProfile}
        notifications={projectNotifications}
        unreadNotificationCount={unreadProjectNotificationCount}
        workspaceSyncState={workspaceSyncState}
        onNotificationSelect={handleProjectNotificationSelect}
        onMarkAllNotificationsRead={handleMarkAllProjectNotificationsRead}
        onClearNotifications={handleClearProjectNotifications}
        onWorkspaceChange={handleWorkspaceChange}
        onSignOut={handleReturnToLogin}
        onOpenCampaigns={!isGuest ? () => navigateToView('campaigns') : undefined}
        onOpenAnalytics={!isGuest ? () => navigateToView('analytics') : undefined}
        onOpenCabinet={(tab = 'profile', options = {}) => {
          const allowedCabinetTabs = new Set(['profile', 'workspace', 'projects', 'member', 'users'])
          const nextCabinetTab = typeof tab === 'string' && allowedCabinetTabs.has(tab) ? tab : 'profile'
          const nextCabinetOptions = options && typeof options === 'object' ? options : {}

          setCabinetInitialTab(nextCabinetTab)
          setCabinetInitialMember(nextCabinetOptions.member || null)
          navigateToView('cabinet')
        }}
        isGuest={isGuest}
      />
      {showProjectModal && (
        <ProjectModal
          projectName={projectName}
          projectStatus={projectStatus}
          projectFormat={projectFormat}
          screenFormat={projectScreenFormat}
          developerId={projectDeveloperId}
          qaId={projectQaId}
          assignableUsers={projectAssignableUsers}
          canAssignProjectMembers={canAssignProjectMembers}
          onNameChange={setProjectName}
          onStatusChange={setProjectStatus}
          onFormatChange={setProjectFormat}
          onScreenFormatChange={setProjectScreenFormat}
          onDeveloperChange={setProjectDeveloperId}
          onQaChange={setProjectQaId}
          onClose={handleCloseModal}
          onSave={async () => {
            const created = await handleCreateProject(false)
            if (created) {
              setShowProjectModal(false)
            }
          }}
          onSaveAndOpen={async () => {
            const created = await handleCreateProject(true)
            if (created) {
              setShowProjectModal(false)
            }
          }}
        />
      )}
      {workspaceInviteModalElement}
      {workspaceJoinModalElement}
      {workspacePlanPurchaseModalElement}
      {workspaceJoinRequestModalElement}
      {studioNoticeModalElement}
      {qaFeedbackNotificationModalElement}
    </>
  )
}

export default ProjectsScreen
