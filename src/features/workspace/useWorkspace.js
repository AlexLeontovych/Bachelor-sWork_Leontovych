import { useState, useRef, useEffect } from 'react'
import { getAccessibleProjects, transformProjectFromDB } from '../../services/projectService'
import {
  claimPendingWorkspaceInvites,
  createWorkspaceInvite,
  getWorkspaceJoinCredentialsSummary,
  getWorkspaceInvites,
  getWorkspaceMembers,
  listAccessibleWorkspaces,
  removeWorkspaceMember,
  rotateWorkspaceJoinCredentials,
  revokeWorkspaceInvite,
  updateWorkspaceMemberRole
} from '../../services/workspaceService'
import {
  getStoredPendingPaymentStartedAt,
  getStoredActiveWorkspaceId,
  getStoredPendingPaymentOrderId,
  resolvePostAuthDestination,
  storeActiveWorkspaceId,
  storePendingPaymentOrderId,
  storePendingPaymentStartedAt
} from '../workspaceOnboarding/workspaceAccess'
import {
  clearPendingWorkspaceAction,
  getStoredPendingWorkspaceAction,
  storePendingWorkspaceAction
} from '../workspaceOnboarding/pendingWorkspaceAction'
import { supabase } from '../../lib/supabase'
import { ROUTES } from '../../app/routes'
import { WORKSPACE_FALLBACK_REFRESH_MS, getViewFromPath, shouldPreserveAuthenticatedRoute } from '../../app/routePaths'

/** Робочі простори користувача: активний простір, учасники, запрошення, спільні облікові дані та оновлення через Realtime. */
export const useWorkspace = ({
  isGuestRef, setIsGuest, location, navigate, setView, activeWorkspace, navigateToView,
  setActiveWorkspace, setProjectNotifications, activeWorkspaceRef, user, isGuest, view,
  setProjects, setCurrentProject, projects
}) => {
  const pendingWorkspacePaymentOrderIdRef = useRef(getStoredPendingPaymentOrderId())

  const pendingWorkspacePaymentStartedAtRef = useRef(getStoredPendingPaymentStartedAt())

  const workspaceActivationSuccessRef = useRef(false)

  const workspaceContextLoadIdRef = useRef(0)

  const realtimeRefreshTimeoutRef = useRef(null)

  const accessibleWorkspacesRefreshTimeoutRef = useRef(null)

  const [accessibleWorkspaces, setAccessibleWorkspaces] = useState([])

  const [workspaceMembers, setWorkspaceMembers] = useState([])

  const [workspaceInvites, setWorkspaceInvites] = useState([])

  const [workspaceJoinCredentials, setWorkspaceJoinCredentials] = useState(null)

  const [workspaceJoinSecret, setWorkspaceJoinSecret] = useState(null)

  const [workspaceSyncState, setWorkspaceSyncState] = useState({
    status: typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'synced',
    lastSyncedAt: Date.now()
  })

  const [guestCheckoutPlan, setGuestCheckoutPlan] = useState(null)

  const [guestWorkspaceJoinRequest, setGuestWorkspaceJoinRequest] = useState(null)

  const [pendingWorkspacePayment, setPendingWorkspacePayment] = useState(null)

  const [pendingWorkspacePaymentStartedAt, setPendingWorkspacePaymentStartedAt] = useState(
    pendingWorkspacePaymentStartedAtRef.current
  )

  const [workspacePaymentError, setWorkspacePaymentError] = useState('')

  const [isFinalizingWorkspaceActivation, setIsFinalizingWorkspaceActivation] = useState(false)

  const [isResolvingWorkspaceContext, setIsResolvingWorkspaceContext] = useState(false)

  const [showWorkspaceActivationSuccess, setShowWorkspaceActivationSuccess] = useState(false)

  const [cabinetInitialTab, setCabinetInitialTab] = useState('profile')

  // Простір, для якого вже завантажено облікові дані приєднання
  const workspaceCredentialsLoadedForRef = useRef(null)

  const syncGuestMode = (nextIsGuest) => {
    isGuestRef.current = nextIsGuest
    setIsGuest(nextIsGuest)
  }

  const syncPendingWorkspacePaymentOrderId = (nextOrderId) => {
    pendingWorkspacePaymentOrderIdRef.current = nextOrderId
    storePendingPaymentOrderId(nextOrderId)
  }

  const syncPendingWorkspacePaymentStartedAt = (nextStartedAt) => {
    pendingWorkspacePaymentStartedAtRef.current = nextStartedAt
    setPendingWorkspacePaymentStartedAt(nextStartedAt)
    storePendingPaymentStartedAt(nextStartedAt)
  }

  const syncWorkspaceActivationSuccess = (nextValue) => {
    workspaceActivationSuccessRef.current = nextValue
    setShowWorkspaceActivationSuccess(nextValue)
  }

  const goBackFromOnboarding = () => {
    const fromPath = typeof location.state?.from === 'string' ? location.state.from : ''
    const safeFromPath = fromPath && fromPath !== ROUTES.onboarding ? fromPath : ''

    setWorkspacePaymentError('')

    if (safeFromPath) {
      navigate(safeFromPath, { replace: true })
      setView(getViewFromPath(safeFromPath))
      return
    }

    if (!isGuestRef.current && activeWorkspace?.workspaceId) {
      navigateToView('projects', { replace: true })
      return
    }

    navigateToView('login', { replace: true })
  }

  const savePendingWorkspaceAction = (action) => {
    if (typeof window === 'undefined') {
      return
    }

    storePendingWorkspaceAction(window.localStorage, action)
  }

  const clearSavedPendingWorkspaceAction = () => {
    if (typeof window === 'undefined') {
      return
    }

    clearPendingWorkspaceAction(window.localStorage)
  }

  const readSavedPendingWorkspaceAction = () => {
    if (typeof window === 'undefined') {
      return null
    }

    return getStoredPendingWorkspaceAction(window.localStorage)
  }

  const beginWorkspaceContextResolution = () => {
    const nextLoadId = workspaceContextLoadIdRef.current + 1
    workspaceContextLoadIdRef.current = nextLoadId
    setIsResolvingWorkspaceContext(true)
    return nextLoadId
  }

  const completeWorkspaceContextResolution = (loadId) => {
    if (workspaceContextLoadIdRef.current === loadId) {
      setIsResolvingWorkspaceContext(false)
    }
  }

  const resetWorkspaceState = () => {
    workspaceContextLoadIdRef.current += 1
    setIsResolvingWorkspaceContext(false)
    setAccessibleWorkspaces([])
    setActiveWorkspace(null)
    setWorkspaceMembers([])
    setWorkspaceInvites([])
    setWorkspaceJoinCredentials(null)
    workspaceCredentialsLoadedForRef.current = null
    setWorkspaceJoinSecret(null)
    setProjectNotifications([])
    setGuestCheckoutPlan(null)
    setGuestWorkspaceJoinRequest(null)
    setPendingWorkspacePayment(null)
    setWorkspacePaymentError('')
    setIsFinalizingWorkspaceActivation(false)
    syncWorkspaceActivationSuccess(false)
    storeActiveWorkspaceId(null)
    syncPendingWorkspacePaymentOrderId(null)
    syncPendingWorkspacePaymentStartedAt(null)
  }

  useEffect(() => {
    const handleOnline = () => {
      setWorkspaceSyncState({
        status: 'syncing',
        lastSyncedAt: Date.now()
      })

      const workspace = activeWorkspaceRef.current

      if (workspace?.workspaceId && !isGuestRef.current) {
        void loadProjects(workspace.workspaceId)
      }
    }

    const handleOffline = () => {
      setWorkspaceSyncState((previousState) => ({
        ...previousState,
        status: 'offline'
      }))
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }, [])

  useEffect(() => {
    if (!user || isGuest || !activeWorkspace?.workspaceId) {
      return undefined
    }

    const scheduleRealtimeRefresh = (options = {}) => {
      setWorkspaceSyncState((previousState) => ({
        ...previousState,
        status: navigator.onLine === false ? 'offline' : 'syncing'
      }))

      if (realtimeRefreshTimeoutRef.current) {
        window.clearTimeout(realtimeRefreshTimeoutRef.current)
      }

      realtimeRefreshTimeoutRef.current = window.setTimeout(() => {
        realtimeRefreshTimeoutRef.current = null
        const workspace = activeWorkspaceRef.current

        if (!workspace?.workspaceId || isGuestRef.current) {
          return
        }

        void loadProjects(workspace.workspaceId)

        if (options.refreshWorkspaceSupport) {
          void loadWorkspaceSupportData(workspace)
        }
      }, 250)
    }

    const workspaceRealtimeChannel = supabase
      .channel(`workspace-live-${activeWorkspace.workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'projects',
          filter: `workspace_id=eq.${activeWorkspace.workspaceId}`
        },
        () => {
          scheduleRealtimeRefresh()
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_members',
          filter: `workspace_id=eq.${activeWorkspace.workspaceId}`
        },
        () => {
          scheduleRealtimeRefresh({ refreshWorkspaceSupport: true })
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_invites',
          filter: `workspace_id=eq.${activeWorkspace.workspaceId}`
        },
        () => {
          scheduleRealtimeRefresh({ refreshWorkspaceSupport: true })
        }
      )
      .subscribe()

    return () => {
      if (realtimeRefreshTimeoutRef.current) {
        window.clearTimeout(realtimeRefreshTimeoutRef.current)
        realtimeRefreshTimeoutRef.current = null
      }

      void supabase.removeChannel(workspaceRealtimeChannel)
    }
  }, [user?.id, isGuest, activeWorkspace?.workspaceId])

  useEffect(() => {
    if (!user || isGuest) {
      return undefined
    }

    const refreshAccessibleWorkspaces = async () => {
      try {
        const workspaces = await listAccessibleWorkspaces()
        setAccessibleWorkspaces(workspaces)

        const currentWorkspace = activeWorkspaceRef.current
        const currentWorkspaceAccess = currentWorkspace?.workspaceId
          ? workspaces.find((workspace) => workspace.workspaceId === currentWorkspace.workspaceId)
          : null

        if (currentWorkspaceAccess) {
          setActiveWorkspace(currentWorkspaceAccess)
          storeActiveWorkspaceId(currentWorkspaceAccess.workspaceId)
          await loadWorkspaceSupportData(currentWorkspaceAccess)
          await loadProjects(currentWorkspaceAccess.workspaceId)
          return
        }

        if (workspaces.length > 0) {
          const nextWorkspace = resolvePostAuthDestination({
            workspaces,
            preferredWorkspaceId: getStoredActiveWorkspaceId()
          }).workspace || workspaces[0]

          setActiveWorkspace(nextWorkspace)
          storeActiveWorkspaceId(nextWorkspace.workspaceId)
          await loadWorkspaceSupportData(nextWorkspace)
          await loadProjects(nextWorkspace.workspaceId)

          if (view !== 'onboarding' && !shouldPreserveAuthenticatedRoute(location.pathname)) {
            navigateToView('projects', { replace: true })
          } else if (shouldPreserveAuthenticatedRoute(location.pathname)) {
            setView(getViewFromPath(location.pathname))
          }
          return
        }

        setActiveWorkspace(null)
        setWorkspaceMembers([])
        setWorkspaceInvites([])
        setWorkspaceJoinCredentials(null)
        workspaceCredentialsLoadedForRef.current = null
        setWorkspaceJoinSecret(null)
        setProjects([])
        setCurrentProject(null)
        storeActiveWorkspaceId(null)
        navigateToView('onboarding', { replace: true })
      } catch (error) {
        console.error('Error refreshing accessible workspaces from realtime:', error)
      }
    }

    const scheduleAccessibleWorkspacesRefresh = () => {
      if (accessibleWorkspacesRefreshTimeoutRef.current) {
        window.clearTimeout(accessibleWorkspacesRefreshTimeoutRef.current)
      }

      accessibleWorkspacesRefreshTimeoutRef.current = window.setTimeout(() => {
        accessibleWorkspacesRefreshTimeoutRef.current = null
        void refreshAccessibleWorkspaces()
      }, 250)
    }

    const userWorkspaceAccessChannel = supabase
      .channel(`user-workspace-access-${user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_members',
          filter: `user_id=eq.${user.id}`
        },
        () => {
          scheduleAccessibleWorkspacesRefresh()
        }
      )
      .subscribe()

    // Основне джерело змін — канали Realtime. Інтервал лишається запасним
    // варіантом на випадок обриву з'єднання і працює тільки у видимій вкладці.
    const accessRefreshInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        scheduleAccessibleWorkspacesRefresh()
      }
    }, WORKSPACE_FALLBACK_REFRESH_MS)

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        scheduleAccessibleWorkspacesRefresh()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      window.clearInterval(accessRefreshInterval)
      document.removeEventListener('visibilitychange', handleVisibilityChange)

      if (accessibleWorkspacesRefreshTimeoutRef.current) {
        window.clearTimeout(accessibleWorkspacesRefreshTimeoutRef.current)
        accessibleWorkspacesRefreshTimeoutRef.current = null
      }

      void supabase.removeChannel(userWorkspaceAccessChannel)
    }
  }, [user?.id, isGuest, view, location.pathname])

  const loadWorkspaceSupportData = async (workspace, { forceCredentials = false } = {}) => {
    if (!workspace?.workspaceId || isGuestRef.current) {
      setWorkspaceMembers([])
      setWorkspaceInvites([])
      setWorkspaceJoinCredentials(null)
      setWorkspaceJoinSecret(null)
      workspaceCredentialsLoadedForRef.current = null
      return
    }

    // Одноразовий пароль показується один раз, тому скидається лише при зміні
    // простору, а не при кожному фоновому оновленні.
    const isSameWorkspace = workspaceCredentialsLoadedForRef.current === workspace.workspaceId

    if (!isSameWorkspace) {
      setWorkspaceJoinSecret(null)
    }

    try {
      const members = await getWorkspaceMembers(workspace.workspaceId)
      setWorkspaceMembers(members)
    } catch (error) {
      console.error('Error loading workspace members:', error)
      setWorkspaceMembers([])
    }

    if (workspace.workspaceRole === 'owner' && workspace.workspaceType === 'team') {
      try {
        const invites = await getWorkspaceInvites(workspace.workspaceId)
        setWorkspaceInvites(invites)
      } catch (error) {
        console.error('Error loading workspace invites:', error)
        setWorkspaceInvites([])
      }

      // Зведення облікових даних — це виклик edge-функції. Воно змінюється лише
      // при ротації (яка сама оновлює стан), тому завантажується один раз на простір.
      if (!isSameWorkspace || forceCredentials) {
        try {
          const credentialsSummary = await getWorkspaceJoinCredentialsSummary(workspace.workspaceId)
          setWorkspaceJoinCredentials(credentialsSummary)
          workspaceCredentialsLoadedForRef.current = workspace.workspaceId
        } catch (error) {
          console.error('Error loading workspace credentials:', error)
          setWorkspaceJoinCredentials(null)
          workspaceCredentialsLoadedForRef.current = null
        }
      }
    } else {
      setWorkspaceInvites([])
      setWorkspaceJoinCredentials(null)
      workspaceCredentialsLoadedForRef.current = null
    }
  }

  const loadWorkspaceContext = async ({
    preferredWorkspaceId = getStoredActiveWorkspaceId(),
    showActivationSuccess = false,
    preserveCurrentRoute = false
  } = {}) => {
    if (isGuestRef.current) {
      return null
    }

    const loadId = beginWorkspaceContextResolution()

    try {
      await claimPendingWorkspaceInvites()
    } catch (error) {
      console.error('Error claiming pending invites:', error)
    }

    try {
      const workspaces = await listAccessibleWorkspaces()
      setAccessibleWorkspaces(workspaces)

      const destination = resolvePostAuthDestination({
        workspaces,
        preferredWorkspaceId
      })
      const shouldShowActivationSuccess = Boolean(showActivationSuccess || workspaceActivationSuccessRef.current)

      if (!destination.workspace) {
        setActiveWorkspace(null)
        setWorkspaceMembers([])
        setWorkspaceInvites([])
        setWorkspaceJoinCredentials(null)
        workspaceCredentialsLoadedForRef.current = null
        setWorkspaceJoinSecret(null)
        setProjects([])
        if (!shouldShowActivationSuccess) {
          syncWorkspaceActivationSuccess(false)
        }
        navigateToView('onboarding', { replace: true })
        storeActiveWorkspaceId(null)
        return null
      }

      setActiveWorkspace(destination.workspace)
      storeActiveWorkspaceId(destination.workspace.workspaceId)

      await loadProjects(destination.workspace.workspaceId)
      await loadWorkspaceSupportData(destination.workspace)

      if (shouldShowActivationSuccess) {
        syncWorkspaceActivationSuccess(true)
        navigateToView('onboarding', { replace: true })
      } else {
        syncWorkspaceActivationSuccess(false)
        const canStayOnCurrentRoute =
          preserveCurrentRoute &&
          shouldPreserveAuthenticatedRoute(location.pathname) &&
          getViewFromPath(location.pathname) !== 'login'

        if (canStayOnCurrentRoute) {
          setView(getViewFromPath(location.pathname))
        } else {
          navigateToView(destination.nextView, { replace: true })
        }
      }

      return destination.workspace
    } finally {
      completeWorkspaceContextResolution(loadId)
    }
  }

  const handleWorkspaceChange = async (workspaceId) => {
    const nextWorkspace = accessibleWorkspaces.find((workspace) => workspace.workspaceId === workspaceId)

    if (!nextWorkspace) {
      return
    }

    try {
      setActiveWorkspace(nextWorkspace)
      storeActiveWorkspaceId(nextWorkspace.workspaceId)
      await loadProjects(nextWorkspace.workspaceId)
      await loadWorkspaceSupportData(nextWorkspace)
      syncWorkspaceActivationSuccess(false)
      navigateToView('projects')
    } catch (error) {
      console.error('Error switching workspace:', error)
      alert('Failed to switch the workspace: ' + error.message)
    }
  }

  const handleOpenWorkspaceAccess = () => {
    setWorkspacePaymentError('')
    setIsFinalizingWorkspaceActivation(false)

    if (!isGuest && activeWorkspace?.workspaceId) {
      if (activeWorkspace.workspaceType === 'team' && activeWorkspace.workspaceRole === 'owner') {
        setCabinetInitialTab('workspace')
        navigateToView('cabinet', { state: { from: location.pathname } })
        return
      }

      syncWorkspaceActivationSuccess(true)
      navigateToView('onboarding', { state: { from: location.pathname } })
      return
    }

    syncWorkspaceActivationSuccess(false)
    setPendingWorkspacePayment(null)
    navigateToView('onboarding', { state: { from: location.pathname } })
  }

  const handleRotateWorkspaceCredentials = async () => {
    if (!activeWorkspace?.workspaceId) {
      throw new Error('Select an active workspace before rotating shared credentials.')
    }

    const rotatedCredentials = await rotateWorkspaceJoinCredentials(activeWorkspace.workspaceId)
    setWorkspaceJoinCredentials({
      workspaceId: rotatedCredentials.workspaceId,
      workspaceLogin: rotatedCredentials.workspaceLogin,
      hasCredentials: rotatedCredentials.hasCredentials,
      isEnabled: rotatedCredentials.isEnabled,
      createdAt: rotatedCredentials.createdAt,
      rotatedAt: rotatedCredentials.rotatedAt
    })
    setWorkspaceJoinSecret(rotatedCredentials)

    return rotatedCredentials
  }

  const handleCreateWorkspaceInvite = async (email, workflowRole) => {
    if (!activeWorkspace?.workspaceId) {
      throw new Error('Select an active corporate workspace before adding invites.')
    }

    await createWorkspaceInvite({
      workspaceId: activeWorkspace.workspaceId,
      email,
      workflowRole
    })

    const invites = await getWorkspaceInvites(activeWorkspace.workspaceId)
    setWorkspaceInvites(invites)
  }

  const handleRevokeWorkspaceInvite = async (inviteId) => {
    if (!activeWorkspace?.workspaceId) {
      throw new Error('Select an active corporate workspace before changing invites.')
    }

    await revokeWorkspaceInvite(inviteId)
    const invites = await getWorkspaceInvites(activeWorkspace.workspaceId)
    setWorkspaceInvites(invites)
  }

  const handleUpdateWorkspaceMemberRole = async (membershipId, workflowRole) => {
    if (!activeWorkspace?.workspaceId) {
      throw new Error('Select an active corporate workspace before changing member access.')
    }

    await updateWorkspaceMemberRole({ membershipId, workflowRole })
    const members = await getWorkspaceMembers(activeWorkspace.workspaceId)
    setWorkspaceMembers(members)
  }

  const handleRemoveWorkspaceMember = async (membershipId) => {
    if (!activeWorkspace?.workspaceId) {
      throw new Error('Select an active corporate workspace before removing members.')
    }

    await removeWorkspaceMember(membershipId)
    const members = await getWorkspaceMembers(activeWorkspace.workspaceId)
    setWorkspaceMembers(members)
  }

  // Завантаження проєктів з БД
  const loadProjects = async (workspaceIdOverride = activeWorkspace?.workspaceId || null) => {
    // handleGuestLogin викликає loadProjects одразу після syncGuestMode(true),
    // коли стан isGuest ще не оновився, тому значення береться з ref.
    const isGuest = isGuestRef.current
    const startTime = performance.now()
    const time = new Date().toLocaleTimeString('uk-UA', { hour12: false, fractionalSecondDigits: 3 })
    console.log(`[${time}] [БД ДЕБАГ] loadProjects: Початок завантаження проєктів з БД...`)
    console.log(`[${time}] [БД ДЕБАГ] loadProjects: Поточний стан:`, {
      currentProjectsCount: projects.length,
      hasUser: !!user,
      isGuest
    })
    
    try {
      if (!isGuest && workspaceIdOverride) {
        setWorkspaceSyncState((previousState) => ({
          ...previousState,
          status: navigator.onLine === false ? 'offline' : 'syncing'
        }))
      }

      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Крок 1 - Вибір джерела проєктів`)
      const importStartTime = performance.now()
      let projectsData = []

      if (isGuest) {
        const { getPublicProjects } = await import('../../services/projectService')
        projectsData = await getPublicProjects()
      } else if (!workspaceIdOverride) {
        projectsData = []
      } else {
        projectsData = await getAccessibleProjects(workspaceIdOverride)
      }

      const importDuration = (performance.now() - importStartTime).toFixed(2)
      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Крок 1 успішний (${importDuration}ms)`)
      
      // Крок 2: Отримання даних з БД
      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Крок 2 - Отримання списку проєктів`, {
        source: isGuest ? 'public-projects' : 'workflow-accessible-projects'
      })
      const getDataStartTime = performance.now()
      const getDataDuration = (performance.now() - getDataStartTime).toFixed(2)
      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Крок 2 успішний (${getDataDuration}ms)`, {
        rawDataCount: projectsData?.length || 0,
        hasData: !!projectsData,
        isArray: Array.isArray(projectsData)
      })
      
      // Крок 3: Перетворення даних
      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Крок 3 - Перетворення проєктів`)
      const transformStartTime = performance.now()
      const transformedProjects = projectsData.map(transformProjectFromDB)
      const transformDuration = (performance.now() - transformStartTime).toFixed(2)
      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Крок 3 успішний (${transformDuration}ms)`, {
        transformedCount: transformedProjects.length,
        sampleProject: transformedProjects[0] ? {
          id: transformedProjects[0].id,
          name: transformedProjects[0].name,
          imagesCount: transformedProjects[0].images?.length || 0
        } : null
      })
      
      // Крок 4: Встановлення стану
      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Крок 4 - Встановлення стану`)
      const setStateStartTime = performance.now()
      setProjects(transformedProjects)
      setCurrentProject((previousProject) => {
        if (!previousProject) {
          return previousProject
        }

        return transformedProjects.find((project) => project.id === previousProject.id) || previousProject
      })
      const setStateDuration = (performance.now() - setStateStartTime).toFixed(2)
      const totalDuration = (performance.now() - startTime).toFixed(2)
      
      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Успішно завершено (загалом ${totalDuration}ms)`, {
        projectsCount: transformedProjects.length,
        setStateDuration,
        breakdown: {
          import: importDuration,
          getData: getDataDuration,
          transform: transformDuration,
          setState: setStateDuration
        }
      })

      if (!isGuest && workspaceIdOverride) {
        setWorkspaceSyncState({
          status: navigator.onLine === false ? 'offline' : 'synced',
          lastSyncedAt: Date.now()
        })
      }
    } catch (error) {
      const totalDuration = (performance.now() - startTime).toFixed(2)
      console.error(`[${time}] [БД ДЕБАГ] loadProjects: Помилка завантаження проєктів (${totalDuration}ms)`, {
        message: error.message,
        code: error.code,
        details: error.details,
        hint: error.hint,
        stack: error.stack
      })
      // Якщо помилка, використовуємо порожній масив
      setProjects([])
      console.log(`[${time}] [БД ДЕБАГ] loadProjects: Встановлено порожній масив проєктів`)
      if (!isGuest && workspaceIdOverride) {
        setWorkspaceSyncState((previousState) => ({
          ...previousState,
          status: navigator.onLine === false ? 'offline' : 'error'
        }))
      }
    }
  }

  return {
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
  }
}
