import { useState, useRef, useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, MessageSquareText, X } from 'lucide-react'
import AuthForm from './components/auth/AuthForm/AuthForm'
import WorkspaceInviteModal from './components/workspace/WorkspaceInviteModal/WorkspaceInviteModal'
import WorkspaceJoinModal from './components/workspace/WorkspaceJoinModal/WorkspaceJoinModal'
import WorkspaceJoinRequestModal from './components/workspace/WorkspaceJoinRequestModal/WorkspaceJoinRequestModal'
import WorkspacePlanPurchaseModal from './components/workspace/WorkspacePlanPurchaseModal/WorkspacePlanPurchaseModal'
import { getWorkflowTeamRole } from './components/shared/utils/projectWorkflow'
import { useEditorPanels } from './features/editor/useEditorPanels'
import { useEditorDocument } from './features/editor/useEditorDocument'
import { useAppNavigation } from './app/useAppNavigation'
import { useLayerTransform } from './features/editor/useLayerTransform'
import { useCreativePlayback } from './features/editor/useCreativePlayback'
import { useCreativeExport } from './features/export/useCreativeExport'
import { useProjectActions } from './features/projects/useProjectActions'
import { useEditorSession } from './features/editor/useEditorSession'
import { useWorkspace } from './features/workspace/useWorkspace'
import { useEditorRouteSync } from './features/editor/useEditorRouteSync'
import { useWorkspaceCheckout } from './features/workspace/useWorkspaceCheckout'
import { useProjectNotifications } from './features/notifications/useProjectNotifications'
import { useAuthSession } from './features/auth/useAuthSession'
import OnboardingScreen from './app/screens/OnboardingScreen'
import ProjectsScreen from './app/screens/ProjectsScreen'
import CabinetScreen from './app/screens/CabinetScreen'
import CampaignsScreen from './app/screens/CampaignsScreen'
import AnalyticsScreen from './app/screens/AnalyticsScreen'
import PreviewScreen from './app/screens/PreviewScreen'
import EditorScreen from './app/screens/EditorScreen'

function App() {
  const navigate = useNavigate()
  const location = useLocation()
  const [user, setUser] = useState(null)
  const [isGuest, setIsGuest] = useState(false)
  const [loading, setLoading] = useState(true)
  const isSigningOutRef = useRef(false) // Прапорець для запобігання циклів при виході
  const isGuestRef = useRef(false)
  const userRef = useRef(null)
  const activeWorkspaceRef = useRef(null)
  const [projects, setProjects] = useState([])
  const [currentProject, setCurrentProject] = useState(null)
  const [studioNoticeModal, setStudioNoticeModal] = useState(null)
  const [activeWorkspace, setActiveWorkspace] = useState(null)
  const [projectNotifications, setProjectNotifications] = useState([])
  const [isWorkspaceJoinModalOpen, setIsWorkspaceJoinModalOpen] = useState(false)
  const [cabinetInitialMember, setCabinetInitialMember] = useState(null)

  useEffect(() => {
    isGuestRef.current = isGuest
  }, [isGuest])

  useEffect(() => {
    userRef.current = user
  }, [user])

  useEffect(() => {
    activeWorkspaceRef.current = activeWorkspace
  }, [activeWorkspace])

  const {
    activeTab, setActiveTab, showLayersModal, setShowLayersModal, showDocumentMenu,
    setShowDocumentMenu, showJSEditor, setShowJSEditor, jsEditorInitialTab,
    setJsEditorInitialTab, showTimelineEditor, setShowTimelineEditor, showCSSEditor,
    setShowCSSEditor, showAddMenu, setShowAddMenu, showAiCopy, setShowAiCopy, showAiScene, setShowAiScene,
    expandedSections, setExpandedSections
  } = useEditorPanels()

  const {
    code, setCode, images, setImages, draggedLayerIndex, setDraggedLayerIndex, selectedImageId,
    setSelectedImageId, copiedLayer, canvasZoom, draggingImageId, setDraggingImageId,
    editingTextId, setEditingTextId, resizingImageId, setResizingImageId, resizeHandle,
    setResizeHandle, cssCode, setCssCode, sceneBackground, setSceneBackground, sceneBorderStyle,
    setSceneBorderStyle, sceneBorderColor, setSceneBorderColor, isSaved, setIsSaved,
    screenFormat, setScreenFormat, totalCreativeSize, previewRef, skipNextHistoryEntryRef,
    restoreEditorProjectState, createUniqueElementId, handleAddText, handleAddTextLayers,
    pushImagesUndoSnapshot,
    handleCopySelectedLayer, handlePasteCopiedLayer, handleUndoImagesChange,
    handleLayerDragStart, handleLayerDragOver, handleLayerDragEnd, handleZoomOut, handleZoomIn,
    handleZoomReset, handleToggleLayerVisibility, handleToggleLayerLock, handleDrop,
    handleDragOver, handleFileInputChange
  } = useEditorDocument({
    setCurrentProject
  })

  const {
    view, setView, navigateToView
  } = useAppNavigation({
    location, currentProject, screenFormat, navigate
  })

  const {
    editingLayerId, setEditingLayerId, layersWindowPosition, draggingLayersWindow,
    handleRenameLayer, handleUpdateImageProperty, deleteLayerById, handleDeleteLayer,
    handleLayersWindowDragStart, handleImageDragStart, handleImageDrag, handleImageDragEnd,
    handleScaleImage, handleResizeStart, handleResize, handleResizeEnd
  } = useLayerTransform({
    images, createUniqueElementId, setImages, previewRef, setIsSaved, selectedImageId,
    setSelectedImageId, editingTextId, setEditingTextId, setStudioNoticeModal,
    setDraggingImageId, pushImagesUndoSnapshot, canvasZoom, draggingImageId, screenFormat,
    skipNextHistoryEntryRef, setResizingImageId, setResizeHandle, resizingImageId, resizeHandle
  })

  const {
    error, setError, setCompiled, resetTimeline, compileCode, handlePreview,
    handleTimelinePreview, handleTimelineApply, getExportCanvasDimensions
  } = useCreativePlayback({
    previewRef, screenFormat, images, sceneBackground, sceneBorderColor, cssCode, code, setCode,
    setIsSaved, setShowTimelineEditor
  })

  const {
    handleExportMp4, handleExportGif, handleExport, handleLandscapePreview,
    handlePortraitPreview, handleExternalPreview, handleProjectPreview, handleProjectExport
  } = useCreativeExport({
    images, screenFormat, code, cssCode, getExportCanvasDimensions, sceneBackground,
    sceneBorderStyle, sceneBorderColor, setStudioNoticeModal, setShowDocumentMenu,
    currentProject, resetTimeline, compileCode, navigateToView
  })

  const {
    showProjectModal, setShowProjectModal, editingProjectId, setEditingProjectId, projectName,
    setProjectName, projectStatus, setProjectStatus, projectFormat, setProjectFormat,
    projectScreenFormat, setProjectScreenFormat, projectDeveloperId, setProjectDeveloperId,
    projectQaId, setProjectQaId, workflowProfile, getProfileForWorkflow,
    ensureProjectManagementAccess, syncProjectState, handleCreateProject, handleProjectClone,
    handleProjectImport, handleEditProject, handleUpdateProject, handleDeleteProject,
    handleNewProject, handleCloseModal
  } = useProjectActions({
    user, isGuest, activeWorkspace, setProjects, setCurrentProject, images, setImages,
    resetTimeline, setCompiled, navigateToView, setCode, setCssCode, setSceneBackground,
    setSceneBorderStyle, setSceneBorderColor, setScreenFormat, setIsSaved, setStudioNoticeModal,
    restoreEditorProjectState, projects, currentProject, setSelectedImageId, setEditingTextId,
    setError
  })

  const {
    showUnsavedChangesModal, isLeavingEditor, isWorkflowActionLoading, handleSave,
    handleSaveAndQuit, handleProjectWorkflowAction, handleEditorBack,
    handleCloseUnsavedChangesModal, handleDiscardAndLeaveEditor, handleSaveAndLeaveFromModal
  } = useEditorSession({
    currentProject, isGuest, ensureProjectManagementAccess, images, code, cssCode,
    sceneBackground, sceneBorderStyle, sceneBorderColor, screenFormat, skipNextHistoryEntryRef,
    setImages, syncProjectState, setIsSaved, setShowDocumentMenu, navigateToView, projects,
    getProfileForWorkflow, isSaved, setCode, setCssCode, setSceneBackground,
    setSceneBorderStyle, setSceneBorderColor, setScreenFormat, setSelectedImageId,
    setEditingTextId, setEditingLayerId, setDraggingImageId, setDraggedLayerIndex,
    setResizingImageId, setResizeHandle, setShowJSEditor, setShowTimelineEditor,
    setShowCSSEditor, setShowAddMenu, setShowLayersModal, resetTimeline, setCompiled, setError,
    setCurrentProject, view, handleUndoImagesChange, handleCopySelectedLayer,
    handlePasteCopiedLayer, handleLandscapePreview, handlePortraitPreview, handleExport,
    deleteLayerById, selectedImageId, copiedLayer
  })

  const {
    pendingWorkspacePaymentOrderIdRef, pendingWorkspacePaymentStartedAtRef,
    accessibleWorkspaces, workspaceMembers, workspaceInvites, workspaceJoinCredentials,
    workspaceJoinSecret, workspaceSyncState, guestCheckoutPlan, setGuestCheckoutPlan,
    guestWorkspaceJoinRequest, setGuestWorkspaceJoinRequest, pendingWorkspacePayment,
    setPendingWorkspacePayment, pendingWorkspacePaymentStartedAt, workspacePaymentError,
    setWorkspacePaymentError, isFinalizingWorkspaceActivation,
    setIsFinalizingWorkspaceActivation, isResolvingWorkspaceContext,
    setIsResolvingWorkspaceContext, showWorkspaceActivationSuccess, cabinetInitialTab,
    setCabinetInitialTab, syncGuestMode, syncPendingWorkspacePaymentOrderId,
    syncPendingWorkspacePaymentStartedAt, syncWorkspaceActivationSuccess, goBackFromOnboarding,
    savePendingWorkspaceAction, clearSavedPendingWorkspaceAction,
    readSavedPendingWorkspaceAction, resetWorkspaceState, loadWorkspaceSupportData,
    loadWorkspaceContext, handleWorkspaceChange, handleOpenWorkspaceAccess,
    handleRotateWorkspaceCredentials, handleCreateWorkspaceInvite, handleRevokeWorkspaceInvite,
    handleUpdateWorkspaceMemberRole, handleRemoveWorkspaceMember, loadProjects
  } = useWorkspace({
    isGuestRef, setIsGuest, location, navigate, setView, activeWorkspace, navigateToView,
    setActiveWorkspace, setProjectNotifications, activeWorkspaceRef, user, isGuest, view,
    setProjects, setCurrentProject, projects
  })

  useEditorRouteSync({
    location, currentProject, projects, restoreEditorProjectState, loading,
    isResolvingWorkspaceContext, view, setView, navigateToView
  })

  const {
    isWorkspacePlanPurchaseModalOpen, setIsWorkspacePlanPurchaseModalOpen,
    selectedWorkspacePlan, setSelectedWorkspacePlan, isStartingWorkspaceCheckout,
    isStartingWorkspaceTestPayment, isRefreshingWorkspacePayment, isReturningToLogin,
    handleReturnToLogin, handleBackFromOnboarding, handleStartWorkspaceCheckout,
    handleStartWorkspaceTestPayment, handleJoinWorkspace, handleJoinWorkspaceFromHeader,
    handleOpenWorkspacePlanPurchase, handleWorkspacePlanPurchase, continuePendingWorkspaceAction
  } = useWorkspaceCheckout({
    setGuestCheckoutPlan, setGuestWorkspaceJoinRequest, savePendingWorkspaceAction,
    setWorkspacePaymentError, setIsFinalizingWorkspaceActivation,
    syncWorkspaceActivationSuccess, setPendingWorkspacePayment,
    syncPendingWorkspacePaymentStartedAt, navigateToView, location, user, isGuestRef,
    isSigningOutRef, setUser, syncGuestMode, resetWorkspaceState, setProjects,
    goBackFromOnboarding, syncPendingWorkspacePaymentOrderId, loadWorkspaceContext,
    readSavedPendingWorkspaceAction, clearSavedPendingWorkspaceAction, isGuest, loading,
    isResolvingWorkspaceContext, pendingWorkspacePaymentOrderIdRef,
    pendingWorkspacePaymentStartedAtRef
  })

  const {
    workspaceInviteModal, isWorkspaceInviteModalSubmitting, workspaceJoinRequestModal,
    qaFeedbackNotificationModal, setQaFeedbackNotificationModal,
    isWorkspaceJoinRequestSubmitting, handleProjectNotificationSelect,
    handleMarkAllProjectNotificationsRead, handleCloseWorkspaceInviteModal,
    handleOpenQaFeedbackNotificationProject, handleWorkspaceInviteModalResponse,
    handleCloseWorkspaceJoinRequestModal, handleWorkspaceJoinRequestModalResponse,
    handleClearProjectNotifications
  } = useProjectNotifications({
    userRef, isGuestRef, setProjectNotifications, user, isGuest, activeWorkspace,
    activeWorkspaceRef, loadWorkspaceContext, navigateToView, projects, handleEditProject,
    loadWorkspaceSupportData
  })

  const {
    handleAuthSuccess, handleGuestLogin
  } = useAuthSession({
    setLoading, setUser, syncGuestMode, loadWorkspaceContext, resetWorkspaceState,
    navigateToView, isGuestRef, isSigningOutRef, setProjects, userRef, activeWorkspaceRef,
    location, setIsResolvingWorkspaceContext, user, isGuest, loading, view, projects,
    continuePendingWorkspaceAction, loadProjects
  })

  const unreadProjectNotificationCount = projectNotifications.filter((notification) => !notification.isRead).length

  const canJoinTeamWorkspaceFromHeader = Boolean(
    user &&
    !isGuest
  )

  const ownedWorkspacePlanTypes = Array.from(
    new Set(
      accessibleWorkspaces
        .filter((workspace) => workspace.workspaceRole === 'owner' && workspace.workspaceStatus !== 'archived')
        .map((workspace) => workspace.workspaceType)
        .filter((workspaceType) => workspaceType === 'personal' || workspaceType === 'team')
    )
  )

  const workspaceInviteModalElement = workspaceInviteModal ? (
    <WorkspaceInviteModal
      invite={workspaceInviteModal}
      isSubmitting={isWorkspaceInviteModalSubmitting}
      onAccept={() => handleWorkspaceInviteModalResponse('accept')}
      onDecline={() => handleWorkspaceInviteModalResponse('decline')}
      onClose={handleCloseWorkspaceInviteModal}
    />
  ) : null

  const workspaceJoinModalElement = isWorkspaceJoinModalOpen ? (
    <WorkspaceJoinModal
      onClose={() => setIsWorkspaceJoinModalOpen(false)}
      onJoin={handleJoinWorkspaceFromHeader}
    />
  ) : null

  const workspacePlanPurchaseModalElement = isWorkspacePlanPurchaseModalOpen ? (
    <WorkspacePlanPurchaseModal
      ownedPlanTypes={ownedWorkspacePlanTypes}
      isStartingCheckout={isStartingWorkspaceCheckout}
      isStartingTestPayment={isStartingWorkspaceTestPayment}
      paymentError={workspacePaymentError}
      onClose={() => setIsWorkspacePlanPurchaseModalOpen(false)}
      onStartCheckout={handleWorkspacePlanPurchase}
      onStartTestPayment={handleStartWorkspaceTestPayment}
    />
  ) : null

  const workspaceJoinRequestModalElement = workspaceJoinRequestModal ? (
    <WorkspaceJoinRequestModal
      request={workspaceJoinRequestModal}
      isSubmitting={isWorkspaceJoinRequestSubmitting}
      onAccept={(workflowRole) => handleWorkspaceJoinRequestModalResponse('accept', workflowRole)}
      onDecline={() => handleWorkspaceJoinRequestModalResponse('decline')}
      onClose={handleCloseWorkspaceJoinRequestModal}
    />
  ) : null

  const NoticeIcon = studioNoticeModal?.tone === 'success' ? CheckCircle2 : AlertTriangle

  const noticeEyebrow = studioNoticeModal?.tone === 'success' ? 'Completed' : 'Studio notice'

  const studioNoticeModalElement = studioNoticeModal ? (
    <div className="studio-notice-modal-overlay" onClick={() => setStudioNoticeModal(null)}>
      <div
        className={`studio-notice-modal studio-notice-modal--${studioNoticeModal.tone || 'info'}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="studio-notice-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="studio-notice-modal__close"
          onClick={() => setStudioNoticeModal(null)}
          aria-label="Close notice"
        >
          <X size={16} />
        </button>

        <div className="studio-notice-modal__icon">
          <NoticeIcon size={20} />
        </div>

        <div className="studio-notice-modal__content">
          <span className="studio-notice-modal__eyebrow">{noticeEyebrow}</span>
          <h2 id="studio-notice-modal-title">{studioNoticeModal.title}</h2>
          <p>{studioNoticeModal.message}</p>
        </div>

        <div className="studio-notice-modal__actions">
          {studioNoticeModal.onConfirm && (
            <button
              type="button"
              className="studio-notice-modal__action studio-notice-modal__action--secondary"
              onClick={() => setStudioNoticeModal(null)}
            >
              {studioNoticeModal.cancelLabel || 'Cancel'}
            </button>
          )}
          <button
            type="button"
            className="studio-notice-modal__action studio-notice-modal__action--primary"
            onClick={() => {
              const confirmAction = studioNoticeModal.onConfirm
              setStudioNoticeModal(null)
              confirmAction?.()
            }}
          >
            {studioNoticeModal.confirmLabel || 'Got it'}
          </button>
        </div>
      </div>
    </div>
  ) : null

  const qaFeedbackNotificationModalElement = qaFeedbackNotificationModal ? (
    <div className="qa-feedback-notification-modal-overlay" onClick={() => setQaFeedbackNotificationModal(null)}>
      <div
        className="qa-feedback-notification-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="qa-feedback-notification-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          className="qa-feedback-notification-modal__close"
          onClick={() => setQaFeedbackNotificationModal(null)}
          aria-label="Close QA feedback"
        >
          <X size={16} />
        </button>

        <div className="qa-feedback-notification-modal__hero">
          <div className="qa-feedback-notification-modal__icon">
            <MessageSquareText size={22} />
          </div>
          <div>
            <span className="qa-feedback-notification-modal__eyebrow">QA feedback</span>
            <h2 id="qa-feedback-notification-modal-title">
              {qaFeedbackNotificationModal.project?.name || 'Project returned to Development'}
            </h2>
            <span className="qa-feedback-notification-modal__status">Returned to Development</span>
            <p>{qaFeedbackNotificationModal.body || 'QA returned this project to Development.'}</p>
          </div>
        </div>

        <div className="qa-feedback-notification-modal__feedback">
          <div className="qa-feedback-notification-modal__feedback-label">
            <span>What QA found</span>
            <span className="qa-feedback-notification-modal__feedback-mark">Review note</span>
          </div>
          <p>{qaFeedbackNotificationModal.feedback}</p>
        </div>

        <div className="qa-feedback-notification-modal__actions">
          <button
            type="button"
            className="qa-feedback-notification-modal__action qa-feedback-notification-modal__action--secondary"
            onClick={() => setQaFeedbackNotificationModal(null)}
          >
            Later
          </button>
          <button
            type="button"
            className="qa-feedback-notification-modal__action qa-feedback-notification-modal__action--primary"
            onClick={handleOpenQaFeedbackNotificationProject}
          >
            Enter project
          </button>
        </div>
      </div>
    </div>
  ) : null

  const projectAssignableUsers = (workspaceMembers || [])
    .filter((workspaceMember) => !workspaceMember.banned)
    .map((workspaceMember) => ({
      id: workspaceMember.userId,
      email: workspaceMember.email,
      fullName: workspaceMember.fullName,
      profileRole: workspaceMember.profileRole,
      workflowRole: workspaceMember.workflowRole || 'developer',
      membershipRole: workspaceMember.membershipRole
    }))

  const canAssignProjectMembers =
    !isGuest &&
    activeWorkspace?.workspaceType === 'team' &&
    (
      activeWorkspace?.workspaceRole === 'owner' ||
      workflowProfile?.role === 'admin' ||
      workflowProfile?.workspace_role === 'owner' ||
      workflowProfile?.workspaceRole === 'owner' ||
      getWorkflowTeamRole(workflowProfile) === 'lead'
    )

  // Показуємо завантаження тільки якщо ще перевіряємо автентифікацію
  if (loading) {
    return (
      <div className="app-loading-screen">
        <div className="app-loading-panel">
          <div className="app-loading-eyebrow">Creative operations</div>
          <h1 className="app-loading-title">Preparing your workspace</h1>
          <p className="app-loading-copy">
            We are syncing your session, workflow permissions, and project data.
          </p>
        </div>
      </div>
    )
  }

  // Сторінка входу
  if (view === 'login') {
    return (
      <AuthForm 
        onAuthSuccess={handleAuthSuccess} 
        onGuestLogin={handleGuestLogin} 
      />
    )
  }

  if (view === 'onboarding') {
    return (
      <OnboardingScreen
        {...{
          showWorkspaceActivationSuccess, activeWorkspace, pendingWorkspacePayment,
          pendingWorkspacePaymentOrderIdRef, pendingWorkspacePaymentStartedAt,
          isResolvingWorkspaceContext, workspaceInvites, workspaceMembers,
          workspaceJoinCredentials, workspaceJoinSecret, selectedWorkspacePlan,
          isStartingWorkspaceCheckout, isStartingWorkspaceTestPayment,
          isRefreshingWorkspacePayment, isFinalizingWorkspaceActivation, isReturningToLogin,
          workspacePaymentError, setSelectedWorkspacePlan, handleJoinWorkspace,
          handleStartWorkspaceCheckout, handleStartWorkspaceTestPayment,
          handleBackFromOnboarding, handleOpenWorkspaceAccess,
          syncPendingWorkspacePaymentOrderId, setPendingWorkspacePayment,
          setWorkspacePaymentError, setIsFinalizingWorkspaceActivation,
          syncWorkspaceActivationSuccess, navigateToView, handleCreateWorkspaceInvite,
          handleRotateWorkspaceCredentials, handleRevokeWorkspaceInvite, guestCheckoutPlan,
          handleAuthSuccess, clearSavedPendingWorkspaceAction, setGuestCheckoutPlan,
          guestWorkspaceJoinRequest, setGuestWorkspaceJoinRequest, workspaceInviteModalElement,
          workspacePlanPurchaseModalElement, workspaceJoinRequestModalElement,
          studioNoticeModalElement, qaFeedbackNotificationModalElement
        }}
      />
    )
  }

  if (view === 'projects') {
    return (
      <ProjectsScreen
        {...{
          projects, editingProjectId, handleNewProject, handleEditProject, handleUpdateProject,
          setEditingProjectId, handleProjectPreview, handleProjectExport, handleProjectClone,
          handleProjectImport, handleProjectWorkflowAction, handleDeleteProject,
          handleOpenWorkspaceAccess, isGuest, handleOpenWorkspacePlanPurchase,
          canJoinTeamWorkspaceFromHeader, setIsWorkspaceJoinModalOpen, activeWorkspace,
          accessibleWorkspaces, workflowProfile, projectNotifications,
          unreadProjectNotificationCount, workspaceSyncState, handleProjectNotificationSelect,
          handleMarkAllProjectNotificationsRead, handleClearProjectNotifications,
          handleWorkspaceChange, handleReturnToLogin, setCabinetInitialTab,
          setCabinetInitialMember, navigateToView, showProjectModal, projectName, projectStatus,
          projectFormat, projectScreenFormat, projectDeveloperId, projectQaId,
          projectAssignableUsers, canAssignProjectMembers, setProjectName, setProjectStatus,
          setProjectFormat, setProjectScreenFormat, setProjectDeveloperId, setProjectQaId,
          handleCloseModal, handleCreateProject, setShowProjectModal,
          workspaceInviteModalElement, workspaceJoinModalElement,
          workspacePlanPurchaseModalElement, workspaceJoinRequestModalElement,
          studioNoticeModalElement, qaFeedbackNotificationModalElement
        }}
      />
    )
  }

  if (view === 'cabinet') {
    return (
      <CabinetScreen
        {...{
          isGuest, navigateToView, projects, activeWorkspace, accessibleWorkspaces,
          workspaceMembers, workspaceInvites, workspaceJoinCredentials, workspaceJoinSecret,
          cabinetInitialTab, cabinetInitialMember, projectNotifications,
          unreadProjectNotificationCount, handleProjectNotificationSelect,
          handleMarkAllProjectNotificationsRead, handleClearProjectNotifications,
          handleWorkspaceChange, canJoinTeamWorkspaceFromHeader, setIsWorkspaceJoinModalOpen,
          handleOpenWorkspacePlanPurchase, handleCreateWorkspaceInvite,
          handleRevokeWorkspaceInvite, handleUpdateWorkspaceMemberRole,
          handleRemoveWorkspaceMember, handleRotateWorkspaceCredentials,
          loadWorkspaceSupportData, setCabinetInitialTab, setCabinetInitialMember,
          handleReturnToLogin, handleEditProject, handleProjectPreview, handleProjectExport,
          handleDeleteProject, workspaceInviteModalElement, workspaceJoinModalElement,
          workspacePlanPurchaseModalElement, workspaceJoinRequestModalElement,
          studioNoticeModalElement, qaFeedbackNotificationModalElement
        }}
      />
    )
  }

  if (view === 'campaigns') {
    return (
      <CampaignsScreen
        {...{
          isGuest, navigateToView, activeWorkspace, loadProjects, handleEditProject,
          workspacePlanPurchaseModalElement, studioNoticeModalElement,
          qaFeedbackNotificationModalElement
        }}
      />
    )
  }

  if (view === 'analytics') {
    return (
      <AnalyticsScreen
        {...{
          isGuest, navigateToView, activeWorkspace, workspacePlanPurchaseModalElement,
          studioNoticeModalElement, qaFeedbackNotificationModalElement
        }}
      />
    )
  }

  if (view === 'preview') {
    return (
      <PreviewScreen
        {...{
          location, currentProject, images, code, cssCode, screenFormat, sceneBackground,
          sceneBorderStyle, sceneBorderColor, projects, navigateToView
        }}
      />
    )
  }

  if (view === 'editor' && currentProject) {
    return (
      <EditorScreen
        {...{
          showAiCopy, setShowAiCopy, showAiScene, setShowAiScene, handleAddTextLayers, activeWorkspace,
          showDocumentMenu, setShowDocumentMenu, handleLandscapePreview, handlePortraitPreview,
          handleExternalPreview, screenFormat, handleExport, handleExportMp4, handleExportGif,
          handleSave, handleSaveAndQuit, setJsEditorInitialTab, setShowJSEditor,
          setShowCSSEditor, setShowTimelineEditor, workflowProfile, isWorkflowActionLoading,
          handleProjectWorkflowAction, handleEditorBack, isSaved, currentProject,
          selectedImageId, handleUpdateImageProperty, handleScaleImage, previewRef, images,
          draggingImageId, handleDrop, handleImageDrag, handleDragOver, resizingImageId,
          handleResize, handleResizeEnd, handleImageDragEnd, setSelectedImageId,
          handleImageDragStart, handleResizeStart, canvasZoom, handleZoomIn, handleZoomOut,
          handleZoomReset, sceneBackground, sceneBorderStyle, sceneBorderColor, editingTextId,
          setEditingTextId, setImages, setIsSaved, activeTab, setActiveTab, expandedSections,
          totalCreativeSize, setShowLayersModal, handleDeleteLayer, handleToggleLayerVisibility,
          handleToggleLayerLock, handleLayerDragStart, handleLayerDragOver, handleLayerDragEnd,
          draggedLayerIndex, setSceneBackground, setSceneBorderStyle, setSceneBorderColor,
          handleFileInputChange, setShowAddMenu, showAddMenu, handleAddText, showJSEditor, code,
          jsEditorInitialTab, setCode, compileCode, showTimelineEditor, handleTimelinePreview,
          handleTimelineApply, showCSSEditor, cssCode, setCssCode, showLayersModal,
          editingLayerId, layersWindowPosition, draggingLayersWindow, handleRenameLayer,
          handleLayersWindowDragStart, setEditingLayerId, showUnsavedChangesModal,
          isLeavingEditor, handleCloseUnsavedChangesModal, handleDiscardAndLeaveEditor,
          handleSaveAndLeaveFromModal, workspacePlanPurchaseModalElement,
          studioNoticeModalElement, qaFeedbackNotificationModalElement, handlePreview, error,
          setExpandedSections
        }}
      />
    )
  }

  return null
}

export default App
