import { useState, useRef, useEffect } from 'react'
import { getWorkspacePlan } from '../workspaceOnboarding/workspacePlans'
import { signOut } from '../../services/authService'
import {
  createWorkspaceCheckoutSession,
  createWorkspaceTestPaymentSession,
  getWorkspacePaymentStatus,
  joinWorkspaceWithCredentials
} from '../../services/workspaceService'
import {
  getStoredActiveWorkspaceId,
  isWorkspacePaymentConfirmationExpired,
  isWorkspacePaymentFailureStatus,
  resolveWorkspaceCheckoutAccess
} from '../workspaceOnboarding/workspaceAccess'
import { createPendingCheckoutAction, createPendingWorkspaceJoinAction } from '../workspaceOnboarding/pendingWorkspaceAction'

/** Активація робочого простору: оплата плану, приєднання за спільними даними, продовження дії після входу. */
export const useWorkspaceCheckout = ({
  setGuestCheckoutPlan, setGuestWorkspaceJoinRequest, savePendingWorkspaceAction,
  setWorkspacePaymentError, setIsFinalizingWorkspaceActivation, syncWorkspaceActivationSuccess,
  setPendingWorkspacePayment, syncPendingWorkspacePaymentStartedAt, navigateToView, location,
  user, isGuestRef, isSigningOutRef, setUser, syncGuestMode, resetWorkspaceState, setProjects,
  goBackFromOnboarding, syncPendingWorkspacePaymentOrderId, loadWorkspaceContext,
  readSavedPendingWorkspaceAction, clearSavedPendingWorkspaceAction, isGuest, loading,
  isResolvingWorkspaceContext, pendingWorkspacePaymentOrderIdRef,
  pendingWorkspacePaymentStartedAtRef
}) => {
  const isContinuingPendingWorkspaceActionRef = useRef(false)

  const [isWorkspacePlanPurchaseModalOpen, setIsWorkspacePlanPurchaseModalOpen] = useState(false)

  const [selectedWorkspacePlan, setSelectedWorkspacePlan] = useState('team')

  const [isStartingWorkspaceCheckout, setIsStartingWorkspaceCheckout] = useState(false)

  const [isStartingWorkspaceTestPayment, setIsStartingWorkspaceTestPayment] = useState(false)

  const [isRefreshingWorkspacePayment, setIsRefreshingWorkspacePayment] = useState(false)

  const [isReturningToLogin, setIsReturningToLogin] = useState(false)

  const openGuestCheckoutAuthModal = (planType) => {
    setSelectedWorkspacePlan(planType)
    setGuestCheckoutPlan(planType)
    setGuestWorkspaceJoinRequest(null)
    savePendingWorkspaceAction(createPendingCheckoutAction(planType))
    setWorkspacePaymentError('')
    setIsFinalizingWorkspaceActivation(false)
    syncWorkspaceActivationSuccess(false)
    setPendingWorkspacePayment(null)
    syncPendingWorkspacePaymentStartedAt(null)
    navigateToView('onboarding', { state: { from: location.pathname } })
  }

  const openGuestWorkspaceJoinAuthModal = ({ workspaceLogin, workspacePassword }) => {
    setGuestWorkspaceJoinRequest({ workspaceLogin, workspacePassword })
    setGuestCheckoutPlan(null)
    savePendingWorkspaceAction(createPendingWorkspaceJoinAction({ workspaceLogin, workspacePassword }))
    setWorkspacePaymentError('')
    setIsFinalizingWorkspaceActivation(false)
    syncWorkspaceActivationSuccess(false)
    navigateToView('onboarding', { state: { from: location.pathname } })
  }

  const handleReturnToLogin = async () => {
    try {
      setIsReturningToLogin(true)
      setWorkspacePaymentError('')

      if (user && !isGuestRef.current) {
        isSigningOutRef.current = true
        await signOut()
      }

      setUser(null)
      syncGuestMode(false)
      resetWorkspaceState()
      setProjects([])
      navigateToView('login', { replace: true })
    } catch (error) {
      isSigningOutRef.current = false
      console.error('Error signing out:', error)
      setWorkspacePaymentError(error?.message || 'Unable to sign out right now.')
    } finally {
      setIsReturningToLogin(false)
    }
  }

  const handleBackFromOnboarding = async () => {
    try {
      setIsReturningToLogin(true)
      goBackFromOnboarding()
    } catch (error) {
      console.error('Error going back from onboarding:', error)
      setWorkspacePaymentError(error?.message || 'Unable to go back right now.')
    } finally {
      setIsReturningToLogin(false)
    }
  }

  const handleStartWorkspaceCheckout = async (planType, options = {}) => {
    const authenticatedUser = options.authenticatedUser || user
    const checkoutAccess = resolveWorkspaceCheckoutAccess({
      isGuest: isGuestRef.current,
      hasUser: Boolean(authenticatedUser),
      planType
    })

    try {
      setSelectedWorkspacePlan(planType)
      setIsFinalizingWorkspaceActivation(false)

      if (checkoutAccess.requiresAuth) {
        openGuestCheckoutAuthModal(planType)
        return
      }

      setIsStartingWorkspaceCheckout(true)
      setGuestCheckoutPlan(null)
      setPendingWorkspacePayment(null)
      setWorkspacePaymentError('')
      const checkoutStartedAt = Date.now()
      const workspacePlan = getWorkspacePlan(planType)
      syncPendingWorkspacePaymentStartedAt(checkoutStartedAt)

      const session = await createWorkspaceCheckoutSession(planType)
      syncPendingWorkspacePaymentOrderId(session.orderId)
      setPendingWorkspacePayment({
        id: session.paymentId,
        orderId: session.orderId,
        workspaceId: null,
        planType,
        amountMinor: workspacePlan.amountMinor,
        currency: workspacePlan.currency,
        status: 'processing',
        paidAt: null,
        createdAt: new Date(checkoutStartedAt).toISOString(),
        checkoutUrl: session.checkoutUrl
      })
      window.location.href = session.checkoutUrl
    } catch (error) {
      console.error('Error starting workspace checkout:', error)
      syncPendingWorkspacePaymentStartedAt(null)
      setWorkspacePaymentError(error.message || 'Unable to start the payment session.')
    } finally {
      setIsStartingWorkspaceCheckout(false)
    }
  }

  const handleStartWorkspaceTestPayment = async (planType, options = {}) => {
    const authenticatedUser = options.authenticatedUser || user
    const checkoutAccess = resolveWorkspaceCheckoutAccess({
      isGuest: isGuestRef.current,
      hasUser: Boolean(authenticatedUser),
      planType
    })

    try {
      setSelectedWorkspacePlan(planType)
      setWorkspacePaymentError('')
      setIsFinalizingWorkspaceActivation(false)
      syncWorkspaceActivationSuccess(false)

      if (checkoutAccess.requiresAuth) {
        openGuestCheckoutAuthModal(planType)
        return
      }

      setIsStartingWorkspaceTestPayment(true)
      setPendingWorkspacePayment(null)
      syncPendingWorkspacePaymentOrderId(null)
      syncPendingWorkspacePaymentStartedAt(null)

      const testPayment = await createWorkspaceTestPaymentSession(planType)
      setIsWorkspacePlanPurchaseModalOpen(false)
      setWorkspacePaymentError('')
      await loadWorkspaceContext({
        preferredWorkspaceId: testPayment.workspaceId,
        showActivationSuccess: true
      })
      navigateToView('onboarding', { replace: true })
    } catch (error) {
      console.error('Error starting workspace test payment:', error)
      setWorkspacePaymentError(error?.message || 'Unable to activate the test payment.')
    } finally {
      setIsStartingWorkspaceTestPayment(false)
    }
  }

  const handleJoinWorkspace = async ({ workspaceLogin, workspacePassword }, options = {}) => {
    const authenticatedUser = options.authenticatedUser || user

    if (isGuestRef.current || !authenticatedUser) {
      openGuestWorkspaceJoinAuthModal({ workspaceLogin, workspacePassword })
      return { requiresAuthentication: true }
    }

    setWorkspacePaymentError('')
    setGuestWorkspaceJoinRequest(null)
    setIsFinalizingWorkspaceActivation(false)
    syncWorkspaceActivationSuccess(false)

    const joinedWorkspace = await joinWorkspaceWithCredentials({
      workspaceLogin,
      workspacePassword
    })

    if (joinedWorkspace.status === 'pending_approval') {
      setWorkspacePaymentError(`Your request to join ${joinedWorkspace.workspaceName} was sent to the team lead for review.`)
      return joinedWorkspace
    }

    await loadWorkspaceContext({
      preferredWorkspaceId: joinedWorkspace.workspaceId
    })

    return joinedWorkspace
  }

  const handleJoinWorkspaceFromHeader = async ({ workspaceLogin, workspacePassword }) => {
    try {
      const joinedWorkspace = await handleJoinWorkspace({ workspaceLogin, workspacePassword })
      navigateToView('projects')
      return joinedWorkspace
    } catch (error) {
      console.error('Error joining workspace from header:', error)
      throw error instanceof Error ? error : new Error('Unable to join this workspace.')
    }
  }

  const handleOpenWorkspacePlanPurchase = () => {
    try {
      setWorkspacePaymentError('')
      setIsWorkspacePlanPurchaseModalOpen(true)
    } catch (error) {
      console.error('Error opening workspace plan purchase modal:', error)
      setWorkspacePaymentError(error?.message || 'Unable to open workspace plans.')
    }
  }

  const handleWorkspacePlanPurchase = async (planType) => {
    try {
      await handleStartWorkspaceCheckout(planType)
    } catch (error) {
      console.error('Error starting workspace plan checkout:', error)
      setWorkspacePaymentError(error?.message || 'Unable to start the workspace checkout.')
    }
  }

  const continuePendingWorkspaceAction = async (authenticatedUser = user) => {
    if (!authenticatedUser || isGuestRef.current || isContinuingPendingWorkspaceActionRef.current) {
      return false
    }

    const pendingAction = readSavedPendingWorkspaceAction()

    if (!pendingAction) {
      return false
    }

    try {
      isContinuingPendingWorkspaceActionRef.current = true
      clearSavedPendingWorkspaceAction()

      if (pendingAction.type === 'checkout') {
        await handleStartWorkspaceCheckout(pendingAction.planType, { authenticatedUser })
        return true
      }

      if (pendingAction.type === 'workspaceJoin') {
        await handleJoinWorkspace(
          {
            workspaceLogin: pendingAction.workspaceLogin,
            workspacePassword: pendingAction.workspacePassword
          },
          { authenticatedUser }
        )
        return true
      }
    } catch (error) {
      console.error('Error continuing pending workspace action:', error)
      setWorkspacePaymentError(error?.message || 'Unable to continue the saved workspace action.')
    } finally {
      isContinuingPendingWorkspaceActionRef.current = false
    }

    return false
  }

  useEffect(() => {
    if (!user || isGuest || loading || isResolvingWorkspaceContext) {
      return
    }

    void continuePendingWorkspaceAction(user)
  }, [user, isGuest, loading, isResolvingWorkspaceContext])

  useEffect(() => {
    if (!user || isGuest) {
      return undefined
    }

    if (!pendingWorkspacePaymentOrderIdRef.current) {
      return undefined
    }

    let mounted = true

    const refreshPendingPayment = async () => {
      const pendingOrderId = pendingWorkspacePaymentOrderIdRef.current

      if (!pendingOrderId) {
        return
      }

      try {
        setIsRefreshingWorkspacePayment(true)
        const payment = await getWorkspacePaymentStatus(pendingOrderId)

        if (!mounted || pendingWorkspacePaymentOrderIdRef.current !== pendingOrderId) {
          return
        }

        if (!payment) {
          setPendingWorkspacePayment(null)
          setIsFinalizingWorkspaceActivation(false)
          navigateToView('onboarding', { replace: true })
          return
        }

        if (payment.status === 'paid') {
          setIsFinalizingWorkspaceActivation(true)
          syncWorkspaceActivationSuccess(true)
          setPendingWorkspacePayment(payment)
          setWorkspacePaymentError('')

          let activatedWorkspace = null

          try {
            activatedWorkspace = await loadWorkspaceContext({
              preferredWorkspaceId: payment.workspaceId || getStoredActiveWorkspaceId(),
              showActivationSuccess: true
            })
          } finally {
            if (mounted) {
              if (activatedWorkspace) {
                syncPendingWorkspacePaymentOrderId(null)
                syncPendingWorkspacePaymentStartedAt(null)
                setPendingWorkspacePayment(null)
                setIsFinalizingWorkspaceActivation(false)
              } else {
                setPendingWorkspacePayment(payment)
                navigateToView('onboarding', { replace: true })
              }
            }
          }
          return
        }

        if (isWorkspacePaymentFailureStatus(payment.status)) {
          syncPendingWorkspacePaymentOrderId(null)
          syncPendingWorkspacePaymentStartedAt(null)
          syncWorkspaceActivationSuccess(false)
          setPendingWorkspacePayment(payment)
          setIsFinalizingWorkspaceActivation(false)
          setWorkspacePaymentError(
            payment.status === 'cancelled'
              ? 'The payment was cancelled before confirmation. You can restart checkout whenever you are ready.'
              : 'The payment could not be completed. Please try again.'
          )
          navigateToView('onboarding', { replace: true })
          return
        }

        const paymentStartedAt = payment.createdAt ? new Date(payment.createdAt).getTime() : pendingWorkspacePaymentStartedAtRef.current

        if (
          isWorkspacePaymentConfirmationExpired({
            startedAt: paymentStartedAt,
            now: Date.now()
          })
        ) {
          syncPendingWorkspacePaymentOrderId(null)
          syncPendingWorkspacePaymentStartedAt(null)
          syncWorkspaceActivationSuccess(false)
          setPendingWorkspacePayment(payment)
          setIsFinalizingWorkspaceActivation(false)
          setWorkspacePaymentError('Payment was not confirmed within 3 minutes. Please start a new checkout.')
          navigateToView('onboarding', { replace: true })
          return
        }

        setIsFinalizingWorkspaceActivation(false)
        syncPendingWorkspacePaymentStartedAt(paymentStartedAt)
        setPendingWorkspacePayment(payment)
        setWorkspacePaymentError('')
        navigateToView('onboarding', { replace: true })
      } catch (error) {
        if (mounted) {
          console.error('Error refreshing workspace payment:', error)
          setWorkspacePaymentError(error.message || 'Unable to refresh the payment status.')
        }
      } finally {
        if (mounted) {
          setIsRefreshingWorkspacePayment(false)
        }
      }
    }

    refreshPendingPayment()
    const intervalId = setInterval(refreshPendingPayment, 5000)

    return () => {
      mounted = false
      clearInterval(intervalId)
    }
  }, [user, isGuest])

  return {
    isWorkspacePlanPurchaseModalOpen, setIsWorkspacePlanPurchaseModalOpen,
    selectedWorkspacePlan, setSelectedWorkspacePlan, isStartingWorkspaceCheckout,
    isStartingWorkspaceTestPayment, isRefreshingWorkspacePayment, isReturningToLogin,
    handleReturnToLogin, handleBackFromOnboarding, handleStartWorkspaceCheckout,
    handleStartWorkspaceTestPayment, handleJoinWorkspace, handleJoinWorkspaceFromHeader,
    handleOpenWorkspacePlanPurchase, handleWorkspacePlanPurchase, continuePendingWorkspaceAction
  }
}
