import UserCabinet from '../../components/user/UserCabinet/UserCabinet'

/** Екран кабінету користувача. */
const CabinetScreen = ({
  isGuest, navigateToView, projects, activeWorkspace, accessibleWorkspaces, workspaceMembers,
  workspaceInvites, workspaceJoinCredentials, workspaceJoinSecret, cabinetInitialTab,
  cabinetInitialMember, projectNotifications, unreadProjectNotificationCount,
  handleProjectNotificationSelect, handleMarkAllProjectNotificationsRead,
  handleClearProjectNotifications, handleWorkspaceChange, canJoinTeamWorkspaceFromHeader,
  setIsWorkspaceJoinModalOpen, handleOpenWorkspacePlanPurchase, handleCreateWorkspaceInvite,
  handleRevokeWorkspaceInvite, handleUpdateWorkspaceMemberRole, handleRemoveWorkspaceMember,
  handleRotateWorkspaceCredentials, loadWorkspaceSupportData, setCabinetInitialTab,
  setCabinetInitialMember, handleReturnToLogin, handleEditProject, handleProjectPreview,
  handleProjectExport, handleDeleteProject, workspaceInviteModalElement,
  workspaceJoinModalElement, workspacePlanPurchaseModalElement,
  workspaceJoinRequestModalElement, studioNoticeModalElement, qaFeedbackNotificationModalElement
}) => {
  if (isGuest) {
    navigateToView('projects', { replace: true })
    return null
  }
  return (
    <>
      <UserCabinet
        projects={projects}
        activeWorkspace={activeWorkspace}
        accessibleWorkspaces={accessibleWorkspaces}
        workspaceMembers={workspaceMembers}
        workspaceInvites={workspaceInvites}
        workspaceJoinCredentials={workspaceJoinCredentials}
        workspaceJoinSecret={workspaceJoinSecret}
        initialActiveTab={cabinetInitialTab}
        initialSelectedMember={cabinetInitialMember}
        notifications={projectNotifications}
        unreadNotificationCount={unreadProjectNotificationCount}
        onNotificationSelect={handleProjectNotificationSelect}
        onMarkAllNotificationsRead={handleMarkAllProjectNotificationsRead}
        onClearNotifications={handleClearProjectNotifications}
        onWorkspaceChange={handleWorkspaceChange}
        onOpenWorkspaceJoin={canJoinTeamWorkspaceFromHeader ? () => setIsWorkspaceJoinModalOpen(true) : undefined}
        onCreateTeamWorkspace={handleOpenWorkspacePlanPurchase}
        onCreateWorkspaceInvite={handleCreateWorkspaceInvite}
        onRevokeWorkspaceInvite={handleRevokeWorkspaceInvite}
        onUpdateWorkspaceMemberRole={handleUpdateWorkspaceMemberRole}
        onRemoveWorkspaceMember={handleRemoveWorkspaceMember}
        onRotateWorkspaceCredentials={handleRotateWorkspaceCredentials}
        onRefreshWorkspaceData={async () => {
          if (activeWorkspace?.workspaceId) {
            await loadWorkspaceSupportData(activeWorkspace, { forceCredentials: true })
          }
        }}
        onBack={() => {
          setCabinetInitialTab('profile')
          setCabinetInitialMember(null)
          navigateToView('projects')
        }}
        onSignOut={handleReturnToLogin}
        onEditProject={handleEditProject}
        onProjectPreview={(project, format) => handleProjectPreview(project, format, 'cabinet')}
        onProjectExport={handleProjectExport}
        onDeleteProject={handleDeleteProject}
      />
      {workspaceInviteModalElement}
      {workspaceJoinModalElement}
      {workspacePlanPurchaseModalElement}
      {workspaceJoinRequestModalElement}
      {studioNoticeModalElement}
      {qaFeedbackNotificationModalElement}
    </>
  )
}

export default CabinetScreen
