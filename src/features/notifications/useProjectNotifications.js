import { useState, useEffect } from 'react'
import { getProjectQaFeedbackNote } from '../../components/shared/utils/projectWorkflow'
import {
  getWorkspaceInviteDetails,
  getWorkspaceJoinRequestDetails,
  respondToWorkspaceJoinRequest,
  respondToWorkspaceInvite
} from '../../services/workspaceService'
import {
  clearProjectNotifications,
  listProjectNotifications,
  markAllProjectNotificationsRead,
  markProjectNotificationRead
} from '../../services/notificationService'
import { supabase } from '../../lib/supabase'
import { WORKSPACE_FALLBACK_REFRESH_MS } from '../../app/routePaths'

/** Сповіщення користувача: завантаження, відкриття пов'язаного проєкту, відповіді на запрошення і запити на приєднання. */
export const useProjectNotifications = ({
  userRef, isGuestRef, setProjectNotifications, user, isGuest, activeWorkspace,
  activeWorkspaceRef, loadWorkspaceContext, navigateToView, projects, handleEditProject,
  loadWorkspaceSupportData
}) => {
  const [workspaceInviteModal, setWorkspaceInviteModal] = useState(null)

  const [isWorkspaceInviteModalSubmitting, setIsWorkspaceInviteModalSubmitting] = useState(false)

  const [workspaceJoinRequestModal, setWorkspaceJoinRequestModal] = useState(null)

  const [qaFeedbackNotificationModal, setQaFeedbackNotificationModal] = useState(null)

  const [isWorkspaceJoinRequestSubmitting, setIsWorkspaceJoinRequestSubmitting] = useState(false)

  const loadProjectNotifications = async () => {
    try {
      if (!userRef.current || isGuestRef.current) {
        setProjectNotifications([])
        return []
      }

      const notifications = await listProjectNotifications(20)
      setProjectNotifications(notifications)
      return notifications
    } catch (error) {
      console.error('Error loading project notifications:', error)
      setProjectNotifications([])
      return []
    }
  }

  useEffect(() => {
    if (!user || isGuest || !activeWorkspace?.workspaceId) {
      setProjectNotifications([])
      return undefined
    }

    void loadProjectNotifications()

    const notificationsRefreshInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void loadProjectNotifications()
      }
    }, WORKSPACE_FALLBACK_REFRESH_MS)

    const notificationsChannel = supabase
      .channel(`project-notifications-${activeWorkspace.workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'project_notifications'
        },
        () => {
          void loadProjectNotifications()
        }
      )
      .subscribe()

    return () => {
      window.clearInterval(notificationsRefreshInterval)
      void supabase.removeChannel(notificationsChannel)
    }
  }, [user?.id, isGuest, activeWorkspace?.workspaceId])

  const createWorkspaceInviteModalFallback = (notification) => {
    const notificationText = `${notification?.body || ''} ${notification?.title || ''}`.trim()
    const inviteMatch = notificationText.match(/invited to join\s+(.+?)\s+as\s+(.+?)\./i)
    const rawRoleLabel = inviteMatch?.[2]?.trim() || 'Workspace member'
    const normalizedRoleLabel = rawRoleLabel.toLowerCase()
    const workspaceId = notification.workspaceId || activeWorkspace?.workspaceId || null

    return {
      workspaceId,
      workspaceName: inviteMatch?.[1]?.trim() || activeWorkspace?.workspaceName || 'workspace',
      workflowRole: normalizedRoleLabel.includes('lead')
        ? 'lead'
        : normalizedRoleLabel.includes('qa')
          ? 'qa'
          : normalizedRoleLabel.includes('developer')
            ? 'developer'
            : 'member',
      workflowRoleLabel: rawRoleLabel,
      invitedByName: null,
      invitedByEmail: null,
      isLoadingDetails: true,
      detailsError: null,
      notificationId: notification.id
    }
  }

  const createWorkspaceJoinRequestModalFallback = (notification) => {
    const notificationText = `${notification?.body || ''} ${notification?.title || ''}`.trim()
    const requestMatch = notificationText.match(/^(.+?)\s+requested access to\s+(.+?)\./i)

    return {
      requestId: notification.id,
      workspaceId: notification.workspaceId || activeWorkspace?.workspaceId || null,
      workspaceName: requestMatch?.[2]?.trim() || activeWorkspace?.workspaceName || 'workspace',
      requesterUserId: notification.actorUserId || '',
      requesterName: requestMatch?.[1]?.trim() || null,
      requesterEmail: null,
      status: 'pending',
      requestedAt: notification.createdAt || new Date().toISOString(),
      workflowRole: null,
      isLoadingDetails: true,
      detailsError: null,
      notificationId: notification.id
    }
  }

  const handleProjectNotificationSelect = async (notification) => {
    try {
      if (!notification?.id) {
        return
      }

      const isWorkspaceJoinRequestNotification = notification.type === 'workspace_join_requested'
      const isWorkspaceInviteNotification = notification.type === 'workspace_invite_received'
      const inviteWorkspaceId = notification.workspaceId || activeWorkspace?.workspaceId || null

      if (isWorkspaceJoinRequestNotification) {
        setWorkspaceJoinRequestModal(createWorkspaceJoinRequestModalFallback(notification))
        setProjectNotifications((previousNotifications) =>
          previousNotifications.map((item) =>
            item.id === notification.id ? { ...item, isRead: true } : item
          )
        )

        window.setTimeout(() => {
          void (async () => {
            try {
              await markProjectNotificationRead(notification.id)
            } catch (readError) {
              console.error('Error marking workspace join request notification as read:', readError)
            }

            const requestWorkspaceId = notification.workspaceId || activeWorkspaceRef.current?.workspaceId || null
            const requesterUserId = notification.actorUserId || null

            if (!requestWorkspaceId || !requesterUserId) {
              setWorkspaceJoinRequestModal((currentRequest) => {
                if (!currentRequest || currentRequest.notificationId !== notification.id) {
                  return currentRequest
                }

                return {
                  ...currentRequest,
                  isLoadingDetails: false,
                  detailsError: 'Unable to resolve the join request details for this notification.'
                }
              })
              return
            }

            try {
              const requestDetails = await getWorkspaceJoinRequestDetails({
                workspaceId: requestWorkspaceId,
                requesterUserId
              })
              setWorkspaceJoinRequestModal((currentRequest) => {
                if (!currentRequest || currentRequest.notificationId !== notification.id) {
                  return currentRequest
                }

                return {
                  ...requestDetails,
                  notificationId: notification.id,
                  isLoadingDetails: false,
                  detailsError: null
                }
              })
            } catch (detailsError) {
              console.error('Error loading workspace join request details:', detailsError)
              setWorkspaceJoinRequestModal((currentRequest) => {
                if (!currentRequest || currentRequest.notificationId !== notification.id) {
                  return currentRequest
                }

                return {
                  ...currentRequest,
                  isLoadingDetails: false,
                  detailsError: detailsError instanceof Error
                    ? detailsError.message
                    : 'Unable to load the workspace join request details.'
                }
              })
            }
          })()
        }, 0)

        return
      }

      if (isWorkspaceInviteNotification) {
        setWorkspaceInviteModal(createWorkspaceInviteModalFallback(notification))
        setProjectNotifications((previousNotifications) =>
          previousNotifications.map((item) =>
            item.id === notification.id ? { ...item, isRead: true } : item
          )
        )

        window.setTimeout(() => {
          void (async () => {
            try {
              await markProjectNotificationRead(notification.id)
            } catch (readError) {
              console.error('Error marking workspace invite notification as read:', readError)
            }

            if (!inviteWorkspaceId) {
              setWorkspaceInviteModal((currentInvite) => {
                if (!currentInvite || currentInvite.notificationId !== notification.id) {
                  return currentInvite
                }

                return {
                  ...currentInvite,
                  isLoadingDetails: false,
                  detailsError: 'Unable to resolve the workspace for this invitation.'
                }
              })
              return
            }

            try {
              const inviteDetails = await getWorkspaceInviteDetails(inviteWorkspaceId)
              setWorkspaceInviteModal((currentInvite) => {
                if (!currentInvite || currentInvite.notificationId !== notification.id) {
                  return currentInvite
                }

                return {
                  ...inviteDetails,
                  notificationId: notification.id,
                  isLoadingDetails: false,
                  detailsError: null
                }
              })
            } catch (detailsError) {
              console.error('Error loading workspace invite details:', detailsError)
              setWorkspaceInviteModal((currentInvite) => {
                if (!currentInvite || currentInvite.notificationId !== notification.id) {
                  return currentInvite
                }

                return {
                  ...currentInvite,
                  isLoadingDetails: false,
                  detailsError: detailsError instanceof Error
                    ? detailsError.message
                    : 'Unable to load the full invitation details.'
                }
              })
            }
          })()
        }, 0)

        return
      }

      await markProjectNotificationRead(notification.id)
      setProjectNotifications((previousNotifications) =>
        previousNotifications.map((item) =>
          item.id === notification.id ? { ...item, isRead: true } : item
        )
      )

      if (notification.type === 'workspace_join_accepted' && notification.workspaceId) {
        await loadWorkspaceContext({
          preferredWorkspaceId: notification.workspaceId
        })
        navigateToView('projects')
        return
      }

      if (notification.type === 'workspace_join_declined') {
        navigateToView('projects')
        return
      }

      if (notification.projectId) {
        const notificationProject = projects.find((project) => project.id === notification.projectId)

        if (notificationProject) {
          const qaFeedbackNote = getProjectQaFeedbackNote(notificationProject).trim()
          const isReturnedToDevelopmentNotification =
            notification.type === 'project_status_changed' &&
            /moved to development/i.test(notification.body || '')

          if (isReturnedToDevelopmentNotification && qaFeedbackNote) {
            setQaFeedbackNotificationModal({
              notificationId: notification.id,
              project: notificationProject,
              feedback: qaFeedbackNote,
              title: notification.title,
              body: notification.body
            })
            return
          }

          await handleEditProject(notificationProject)
          return
        }
      }

      navigateToView('projects')
    } catch (error) {
      console.error('Error opening project notification:', error)
      alert('Unable to open this notification. Please try again.')
    }
  }

  const handleMarkAllProjectNotificationsRead = async () => {
    try {
      await markAllProjectNotificationsRead()
      setProjectNotifications((previousNotifications) =>
        previousNotifications.map((notification) => ({ ...notification, isRead: true }))
      )
    } catch (error) {
      console.error('Error marking project notifications as read:', error)
      alert('Unable to mark notifications as read. Please try again.')
    }
  }

  const handleCloseWorkspaceInviteModal = () => {
    if (isWorkspaceInviteModalSubmitting) {
      return
    }

    setWorkspaceInviteModal(null)
  }

  const handleOpenQaFeedbackNotificationProject = async () => {
    try {
      if (!qaFeedbackNotificationModal?.project) {
        return
      }

      const targetProject = qaFeedbackNotificationModal.project
      setQaFeedbackNotificationModal(null)
      await handleEditProject(targetProject)
    } catch (error) {
      console.error('Error opening QA feedback notification project:', error)
      alert('Unable to open this project. Please try again.')
    }
  }

  const handleWorkspaceInviteModalResponse = async (action) => {
    if (!workspaceInviteModal?.workspaceId || isWorkspaceInviteModalSubmitting) {
      return
    }

    try {
      setIsWorkspaceInviteModalSubmitting(true)
      const inviteResponse = await respondToWorkspaceInvite({
        workspaceId: workspaceInviteModal.workspaceId,
        action
      })

      setWorkspaceInviteModal(null)

      if (action === 'accept') {
        await loadWorkspaceContext({
          preferredWorkspaceId: inviteResponse.workspaceId
        })
      }

      await loadProjectNotifications()
    } catch (error) {
      console.error('Error responding to workspace invitation:', error)
      alert(error instanceof Error ? error.message : 'Unable to respond to the workspace invitation. Please try again.')
    } finally {
      setIsWorkspaceInviteModalSubmitting(false)
    }
  }

  const handleCloseWorkspaceJoinRequestModal = () => {
    if (isWorkspaceJoinRequestSubmitting) {
      return
    }

    setWorkspaceJoinRequestModal(null)
  }

  const handleWorkspaceJoinRequestModalResponse = async (action, workflowRole = 'developer') => {
    if (!workspaceJoinRequestModal?.requestId || isWorkspaceJoinRequestSubmitting) {
      return
    }

    try {
      setIsWorkspaceJoinRequestSubmitting(true)
      await respondToWorkspaceJoinRequest({
        requestId: workspaceJoinRequestModal.requestId,
        action,
        workflowRole: action === 'accept' ? workflowRole : undefined
      })

      setWorkspaceJoinRequestModal(null)

      if (activeWorkspace?.workspaceId) {
        await loadWorkspaceSupportData(activeWorkspace)
      }

      await loadProjectNotifications()
    } catch (error) {
      console.error('Error responding to workspace join request:', error)
      alert(error instanceof Error ? error.message : 'Unable to respond to the workspace join request. Please try again.')
    } finally {
      setIsWorkspaceJoinRequestSubmitting(false)
    }
  }

  const handleClearProjectNotifications = async () => {
    try {
      await clearProjectNotifications()
      setProjectNotifications([])
    } catch (error) {
      console.error('Error clearing project notifications:', error)
      alert('Unable to clear notifications. Please try again.')
    }
  }

  return {
    workspaceInviteModal, isWorkspaceInviteModalSubmitting, workspaceJoinRequestModal,
    qaFeedbackNotificationModal, setQaFeedbackNotificationModal,
    isWorkspaceJoinRequestSubmitting, handleProjectNotificationSelect,
    handleMarkAllProjectNotificationsRead, handleCloseWorkspaceInviteModal,
    handleOpenQaFeedbackNotificationProject, handleWorkspaceInviteModalResponse,
    handleCloseWorkspaceJoinRequestModal, handleWorkspaceJoinRequestModalResponse,
    handleClearProjectNotifications
  }
}
