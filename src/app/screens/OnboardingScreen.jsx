import GuestCheckoutAuthModal from '../../components/auth/GuestCheckoutAuthModal/GuestCheckoutAuthModal'
import WorkspaceOnboardingView from '../../features/workspaceOnboarding/WorkspaceOnboardingView'

/** Екран активації робочого простору. */
const OnboardingScreen = ({
  showWorkspaceActivationSuccess, activeWorkspace, pendingWorkspacePayment,
  pendingWorkspacePaymentOrderIdRef, pendingWorkspacePaymentStartedAt,
  isResolvingWorkspaceContext, workspaceInvites, workspaceMembers, workspaceJoinCredentials,
  workspaceJoinSecret, selectedWorkspacePlan, isStartingWorkspaceCheckout,
  isStartingWorkspaceTestPayment, isRefreshingWorkspacePayment, isFinalizingWorkspaceActivation,
  isReturningToLogin, workspacePaymentError, setSelectedWorkspacePlan, handleJoinWorkspace,
  handleStartWorkspaceCheckout, handleStartWorkspaceTestPayment, handleBackFromOnboarding,
  handleOpenWorkspaceAccess, syncPendingWorkspacePaymentOrderId, setPendingWorkspacePayment,
  setWorkspacePaymentError, setIsFinalizingWorkspaceActivation, syncWorkspaceActivationSuccess,
  navigateToView, handleCreateWorkspaceInvite, handleRotateWorkspaceCredentials,
  handleRevokeWorkspaceInvite, guestCheckoutPlan, handleAuthSuccess,
  clearSavedPendingWorkspaceAction, setGuestCheckoutPlan, guestWorkspaceJoinRequest,
  setGuestWorkspaceJoinRequest, workspaceInviteModalElement, workspacePlanPurchaseModalElement,
  workspaceJoinRequestModalElement, studioNoticeModalElement, qaFeedbackNotificationModalElement
}) => {
  return (
    <>
      <WorkspaceOnboardingView
        activeWorkspace={showWorkspaceActivationSuccess ? activeWorkspace : null}
        pendingPayment={pendingWorkspacePayment}
        pendingOrderId={pendingWorkspacePayment?.orderId || pendingWorkspacePaymentOrderIdRef.current}
        pendingPaymentStartedAt={pendingWorkspacePayment?.createdAt ? new Date(pendingWorkspacePayment.createdAt).getTime() : pendingWorkspacePaymentStartedAt}
        isResolvingWorkspaceContext={isResolvingWorkspaceContext}
        invites={workspaceInvites}
        members={workspaceMembers}
        workspaceJoinCredentials={workspaceJoinCredentials}
        workspaceJoinSecret={workspaceJoinSecret}
        selectedPlanType={selectedWorkspacePlan}
        isStartingCheckout={isStartingWorkspaceCheckout}
        isStartingTestPayment={isStartingWorkspaceTestPayment}
        isRefreshingPayment={isRefreshingWorkspacePayment}
        isFinalizingActivation={isFinalizingWorkspaceActivation}
        isReturningToLogin={isReturningToLogin}
        paymentError={workspacePaymentError}
        onPlanChange={setSelectedWorkspacePlan}
        onJoinWorkspace={handleJoinWorkspace}
        onStartCheckout={handleStartWorkspaceCheckout}
        onStartTestPayment={handleStartWorkspaceTestPayment}
        onReturnToLogin={handleBackFromOnboarding}
        onOpenWorkspaceAccess={handleOpenWorkspaceAccess}
        onContinueToWorkspace={() => {
          syncPendingWorkspacePaymentOrderId(null)
          setPendingWorkspacePayment(null)
          setWorkspacePaymentError('')
          setIsFinalizingWorkspaceActivation(false)
          syncWorkspaceActivationSuccess(false)
          navigateToView('projects')
        }}
        onCreateInvite={handleCreateWorkspaceInvite}
        onRotateWorkspaceCredentials={handleRotateWorkspaceCredentials}
        onRevokeInvite={handleRevokeWorkspaceInvite}
      />

      {guestCheckoutPlan && (
        <GuestCheckoutAuthModal
          planType={guestCheckoutPlan}
          onAuthSuccess={handleAuthSuccess}
          onContinueToCheckout={async (planType, authenticatedUser) => {
            clearSavedPendingWorkspaceAction()
            setGuestCheckoutPlan(null)
            await handleStartWorkspaceCheckout(planType, { authenticatedUser })
          }}
          onCancel={(options) => {
            if (!options?.preservePendingAction) {
              clearSavedPendingWorkspaceAction()
            }
            setGuestCheckoutPlan(null)
          }}
        />
      )}

      {guestWorkspaceJoinRequest && (
        <GuestCheckoutAuthModal
          continuation="workspaceJoin"
          workspaceLogin={guestWorkspaceJoinRequest.workspaceLogin}
          onAuthSuccess={handleAuthSuccess}
          onContinueToWorkspaceJoin={async (authenticatedUser) => {
            const joinRequest = guestWorkspaceJoinRequest

            if (!joinRequest) {
              throw new Error('Workspace credentials were not found. Please enter them again.')
            }

            clearSavedPendingWorkspaceAction()
            await handleJoinWorkspace(joinRequest, { authenticatedUser })
            setGuestWorkspaceJoinRequest(null)
          }}
          onCancel={(options) => {
            if (!options?.preservePendingAction) {
              clearSavedPendingWorkspaceAction()
            }
            setGuestWorkspaceJoinRequest(null)
          }}
        />
      )}
      {workspaceInviteModalElement}
      {workspacePlanPurchaseModalElement}
      {workspaceJoinRequestModalElement}
      {studioNoticeModalElement}
      {qaFeedbackNotificationModalElement}
    </>
  )
}

export default OnboardingScreen
