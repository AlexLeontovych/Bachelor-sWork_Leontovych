import { useState, useEffect } from 'react'
import { DEFAULT_CODE, DEFAULT_PROJECT_STATUS } from '../../components/shared/utils/constants'
import {
  canChangeProjectStatus,
  canCreateProjects,
  canDeleteProject as canDeleteProjectByWorkflow,
  canManageProject,
  getProjectAccessMessage,
  getWorkflowTeamRole
} from '../../components/shared/utils/projectWorkflow'
import { createProject, deleteProject, updateProject, transformProjectFromDB } from '../../services/projectService'
import { persistLayerAssets, revokeLayerObjectUrl } from '../../services/assetService'
import { getCurrentWorkspaceProfile } from '../../services/workspaceService'

/** Завантаження списку проєктів і дії над проєктом: створення, клонування, імпорт, зміна полів, видалення. */
export const useProjectActions = ({
  user, isGuest, activeWorkspace, setProjects, setCurrentProject, images, setImages,
  resetTimeline, setCompiled, navigateToView, setCode, setCssCode, setSceneBackground,
  setSceneBorderStyle, setSceneBorderColor, setScreenFormat, setIsSaved, setStudioNoticeModal,
  restoreEditorProjectState, projects, currentProject, setSelectedImageId, setEditingTextId,
  setError
}) => {
  const [showProjectModal, setShowProjectModal] = useState(false)

  const [editingProjectId, setEditingProjectId] = useState(null)

  const [projectName, setProjectName] = useState('')

  const [projectStatus, setProjectStatus] = useState(DEFAULT_PROJECT_STATUS)

  const [projectFormat, setProjectFormat] = useState('')

  const [projectScreenFormat, setProjectScreenFormat] = useState('landscape')

  const [projectDeveloperId, setProjectDeveloperId] = useState('')

  const [projectQaId, setProjectQaId] = useState('')

  const [workflowProfile, setWorkflowProfile] = useState(null)

  useEffect(() => {
    let isMounted = true

    const loadWorkflowProfile = async () => {
      if (!user || isGuest || !activeWorkspace?.workspaceId) {
        setWorkflowProfile(null)
        return
      }

      try {
        const profile = await getCurrentWorkspaceProfile(activeWorkspace.workspaceId)

        if (!isMounted) {
          return
        }

        setWorkflowProfile(
          profile
            ? {
                ...profile,
                workspaceId: activeWorkspace.workspaceId
              }
            : {
                id: user.id,
                role: 'user',
                workspace_role: 'member',
                workspace_type: activeWorkspace.workspaceType,
                team_role: 'developer',
                email: user.email,
                workspaceId: activeWorkspace.workspaceId
              }
        )
      } catch (error) {
        console.error('Error loading workflow profile:', error)

        if (!isMounted) {
          return
        }

        setWorkflowProfile({
          id: user.id,
          role: 'user',
          workspace_role: 'member',
          workspace_type: activeWorkspace.workspaceType,
          team_role: 'developer',
          email: user.email,
          workspaceId: activeWorkspace.workspaceId
        })
      }
    }

    loadWorkflowProfile()

    return () => {
      isMounted = false
    }
  }, [user, isGuest, activeWorkspace?.workspaceId, activeWorkspace?.workspaceType])

  const getProfileForWorkflow = async () => {
    try {
      if (!user || !activeWorkspace?.workspaceId) {
        return null
      }

      if (workflowProfile?.id === user.id && workflowProfile?.workspaceId === activeWorkspace.workspaceId) {
        return workflowProfile
      }

      const profile = await getCurrentWorkspaceProfile(activeWorkspace.workspaceId)
      const resolvedProfile = profile || {
        id: user.id,
        role: 'user',
        workspace_role: 'member',
        workspace_type: activeWorkspace.workspaceType,
        team_role: 'developer',
        email: user.email,
        workspaceId: activeWorkspace.workspaceId
      }

      setWorkflowProfile({
        ...resolvedProfile,
        workspaceId: activeWorkspace.workspaceId
      })
      return resolvedProfile
    } catch (error) {
      console.error('Error loading workflow profile:', error)
      return user
        ? {
            id: user.id,
            role: 'user',
            workspace_role: 'member',
            workspace_type: activeWorkspace?.workspaceType,
            team_role: 'developer',
            email: user.email,
            workspaceId: activeWorkspace?.workspaceId || null
          }
        : null
    }
  }

  const ensureProjectManagementAccess = async (project, action = 'edit', nextStatus = null) => {
    try {
      if (!project) {
        alert('Project not found.')
        return false
      }

      const profile = await getProfileForWorkflow()
      if (!profile) {
        alert('Sign in to manage projects.')
        return false
      }

      if (action === 'delete') {
        if (!canDeleteProjectByWorkflow(project, profile)) {
          alert(getProjectAccessMessage(project, profile, 'delete'))
          return false
        }

        return true
      }

      if (action === 'status') {
        if (!canChangeProjectStatus(project, nextStatus, profile)) {
          alert(getProjectAccessMessage(project, profile, 'status'))
          return false
        }

        return true
      }

      if (!canManageProject(project, profile)) {
        alert(getProjectAccessMessage(project, profile, action))
        return false
      }

      return true
    } catch (error) {
      console.error('Error checking project permissions:', error)
      alert('Failed to verify project permissions. Please try again.')
      return false
    }
  }

  const syncProjectState = (nextProject) => {
    setProjects(prevProjects => {
      const hasProject = prevProjects.some(project => project.id === nextProject.id)

      if (!hasProject) {
        return [...prevProjects, nextProject]
      }

      return prevProjects.map(project => (project.id === nextProject.id ? nextProject : project))
    })

    setCurrentProject(prevProject => (
      prevProject?.id === nextProject.id ? nextProject : prevProject
    ))
  }

  const handleClearImages = () => {
    images.forEach(image => revokeLayerObjectUrl(image.url))
    setImages([])
    resetTimeline()
    setCompiled(false)
  }

  const handleCreateProject = async (openStudio = false) => {
    if (!projectName.trim() || !projectStatus || !projectFormat) {
      return false
    }
    
    if (isGuest) {
      alert('Гості не можуть створювати проєкти')
      return false
    }

    try {
      const profile = await getProfileForWorkflow()
      if (!canCreateProjects(profile)) {
        alert('Only team leads and developers can create projects.')
        return false
      }

      const isArchivedProject = false
      const resolvedProjectStatus = DEFAULT_PROJECT_STATUS

      const projectData = {
        name: projectName,
        status: resolvedProjectStatus,
        format: projectFormat,
        screenFormat: projectScreenFormat,
        images: [],
        code: DEFAULT_CODE,
        cssCode: '',
        sceneBackground: '#ffffff',
        sceneBorderStyle: 'none',
        sceneBorderColor: '#000000',
        developerId: projectDeveloperId || null,
        qaId: projectQaId || null,
        isArchived: isArchivedProject,
        archivedAt: isArchivedProject ? new Date().toISOString() : null,
        archivedBy: isArchivedProject ? user?.id || null : null
      }

      if (!activeWorkspace?.workspaceId) {
        throw new Error('Select a workspace before creating a project.')
      }

      const dbProject = await createProject(projectData, activeWorkspace.workspaceId)
      const newProject = transformProjectFromDB(dbProject)
      
      setProjects(prev => [...prev, newProject])
      setProjectName('')
      setProjectStatus(DEFAULT_PROJECT_STATUS)
      setProjectFormat('Banner')
      setProjectScreenFormat('landscape')
      setProjectDeveloperId('')
      setProjectQaId('')
      
      if (openStudio) {
        setCurrentProject(newProject)
        navigateToView('editor', { projectId: newProject.id })
        // Очищаємо дані при створенні нового проєкту
        setImages([])
        setCode(DEFAULT_CODE)
        setCssCode('')
        setSceneBackground('#ffffff')
        setSceneBorderStyle('none')
        setSceneBorderColor('#000000')
        setScreenFormat(projectScreenFormat) // Встановлюємо формат з проєкту
        setIsSaved(true) // Новий проєкт вважається збереженим (порожній проєкт)
      }
      
      return true
    } catch (error) {
      console.error('Error creating project:', error)
      alert('Failed to create project: ' + error.message)
      return false
    }
  }

  const handleProjectClone = async (sourceProject, cloneInput) => {
    try {
      if (isGuest) {
        alert('Guests cannot clone projects.')
        return
      }

      if (!activeWorkspace?.workspaceId) {
        throw new Error('Select a workspace before cloning a project.')
      }

      const profile = await getProfileForWorkflow()
      if (!canCreateProjects(profile)) {
        alert('Only team leads and developers can clone projects.')
        return
      }

      const clonedImages = JSON.parse(JSON.stringify(sourceProject.images || []))
      const clonedProjectData = {
        name: cloneInput.name,
        status: DEFAULT_PROJECT_STATUS,
        format: sourceProject.format || 'Banner',
        screenFormat: sourceProject.screenFormat || sourceProject.screen_format || 'landscape',
        images: clonedImages,
        code: sourceProject.code || DEFAULT_CODE,
        cssCode: sourceProject.cssCode || sourceProject.css_code || '',
        sceneBackground: sourceProject.sceneBackground || sourceProject.scene_background || '#ffffff',
        sceneBorderStyle: sourceProject.sceneBorderStyle || sourceProject.scene_border_style || 'none',
        sceneBorderColor: sourceProject.sceneBorderColor || sourceProject.scene_border_color || '#000000',
        developerId: cloneInput.developerId || null,
        qaId: cloneInput.qaId || null,
        qaHandoffNote: null,
        qaFeedbackNote: null,
        isArchived: false,
        archivedAt: null,
        archivedBy: null
      }

      const dbProject = await createProject(clonedProjectData, activeWorkspace.workspaceId)
      const clonedProject = transformProjectFromDB(dbProject)
      setProjects(prevProjects => [clonedProject, ...prevProjects])
      setStudioNoticeModal({
        title: 'Project cloned',
        message: `"${clonedProject.name}" was created as a full copy.`,
        tone: 'success'
      })
    } catch (error) {
      console.error('Project clone error:', error)
      setStudioNoticeModal({
        title: 'Clone failed',
        message: error instanceof Error ? error.message : 'Unable to clone this project.',
        tone: 'danger'
      })
    }
  }

  const handleProjectImport = async (importInput) => {
    try {
      if (isGuest) {
        throw new Error('Guests cannot import projects.')
      }

      if (!activeWorkspace?.workspaceId) {
        throw new Error('Select a workspace before importing a project.')
      }

      const profile = await getProfileForWorkflow()
      if (!canCreateProjects(profile)) {
        throw new Error('Only team leads and developers can import projects.')
      }

      const importedProjectData = {
        name: importInput.name,
        status: DEFAULT_PROJECT_STATUS,
        format: importInput.format || 'Banner',
        screenFormat: importInput.importedProject.screenFormat || 'landscape',
        // Зображення з імпортованого файлу одразу потрапляють у Storage
        images: await persistLayerAssets(importInput.importedProject.images || [], activeWorkspace.workspaceId),
        code: importInput.importedProject.code || DEFAULT_CODE,
        cssCode: importInput.importedProject.cssCode || '',
        sceneBackground: importInput.importedProject.sceneBackground || '#ffffff',
        sceneBorderStyle: importInput.importedProject.sceneBorderStyle || 'none',
        sceneBorderColor: importInput.importedProject.sceneBorderColor || '#000000',
        developerId: importInput.developerId || null,
        qaId: importInput.qaId || null,
        qaHandoffNote: null,
        qaFeedbackNote: null,
        isArchived: false,
        archivedAt: null,
        archivedBy: null
      }

      const dbProject = await createProject(importedProjectData, activeWorkspace.workspaceId)
      const importedProject = transformProjectFromDB(dbProject)

      setProjects(prevProjects => [importedProject, ...prevProjects])
      setStudioNoticeModal({
        title: 'Project imported',
        message: `"${importedProject.name}" was created from the uploaded HTML export.`,
        tone: 'success'
      })
    } catch (error) {
      console.error('Project import error:', error)
      setStudioNoticeModal({
        title: 'Import failed',
        message: error instanceof Error ? error.message : 'Unable to import this HTML file.',
        tone: 'danger'
      })
      throw error
    }
  }

  const handleEditProject = async (project) => {
    const hasProjectAccess = await ensureProjectManagementAccess(project, 'edit')
    if (!hasProjectAccess) {
      return
    }

    restoreEditorProjectState(project)
    navigateToView('editor', { projectId: project.id })
  }

  const handleUpdateProject = async (projectId, field, value) => {
    if (isGuest) {
      alert('Гості не можуть оновлювати проєкти')
      return
    }

    // Знаходимо проєкт для перевірки статусу
    const project = projects.find(p => p.id === projectId)
    const profile = await getProfileForWorkflow()

    if ((field === 'developerId' || field === 'qaId') && getWorkflowTeamRole(profile) !== 'lead') {
      alert('Only team leads can update project assignments.')
      return
    }
    
    if (field === 'status') {
      alert('Use the workflow buttons in the editor to change the project stage.')
      return
    }

    const hasProjectAccess = await ensureProjectManagementAccess(project, 'edit')
    if (!hasProjectAccess) {
      return
    }

    try {
      // Оновлюємо в БД
      const updates = { [field]: value }
      const dbProject = await updateProject(projectId, updates)
      const transformedProject = transformProjectFromDB(dbProject)
      
      setProjects(prev => prev.map(project => 
        project.id === projectId ? transformedProject : project
      ))
      if (currentProject && currentProject.id === projectId) {
        setCurrentProject(transformedProject)
      }
    } catch (error) {
      console.error('Error updating project:', error)
      alert('Failed to update project: ' + error.message)
    }
  }

  const handleDeleteProject = async (projectId) => {
    if (isGuest) {
      alert('Гості не можуть видаляти проєкти')
      return
    }

    // Знаходимо проєкт для перевірки його статусу
    const project = projects.find(p => p.id === projectId)
    if (!project) {
      alert('Проєкт не знайдено')
      return
    }

    const hasProjectAccess = await ensureProjectManagementAccess(project, 'delete')
    if (!hasProjectAccess) {
      return
    }

    if (!window.confirm('Ви впевнені, що хочете видалити цей проєкт?')) {
      return
    }

    try {
      // Видаляємо з БД
      await deleteProject(projectId)
      
      // Якщо видалюваний проєкт відкритий в редакторі, закриваємо редактор
      if (currentProject && currentProject.id === projectId) {
        navigateToView('projects')
        setCurrentProject(null)
        setImages([])
        setCode(DEFAULT_CODE)
        setCssCode('')
        setSceneBackground('#ffffff')
        setSceneBorderStyle('none')
        setSceneBorderColor('#000000')
        setScreenFormat('landscape')
        setSelectedImageId(null)
        setEditingTextId(null)
        resetTimeline()
        setCompiled(false)
        setError('')
      }
      
      // Видаляємо проєкт зі списку
      setProjects(prev => prev.filter(project => project.id !== projectId))
      
      // Якщо редагували цей проєкт, скидаємо editingProjectId
      if (editingProjectId === projectId) {
        setEditingProjectId(null)
      }
    } catch (error) {
      console.error('Error deleting project:', error)
      alert('Failed to delete project: ' + error.message)
    }
  }

  const handleNewProject = () => {
    setProjectName('')
    setProjectStatus(DEFAULT_PROJECT_STATUS)
    setProjectFormat('Banner')
    setProjectScreenFormat('landscape')
    setProjectDeveloperId('')
    setProjectQaId('')
    setShowProjectModal(true)
  }

  const handleCloseModal = () => {
    setShowProjectModal(false)
  }

  return {
    showProjectModal, setShowProjectModal, editingProjectId, setEditingProjectId, projectName,
    setProjectName, projectStatus, setProjectStatus, projectFormat, setProjectFormat,
    projectScreenFormat, setProjectScreenFormat, projectDeveloperId, setProjectDeveloperId,
    projectQaId, setProjectQaId, workflowProfile, getProfileForWorkflow,
    ensureProjectManagementAccess, syncProjectState, handleCreateProject, handleProjectClone,
    handleProjectImport, handleEditProject, handleUpdateProject, handleDeleteProject,
    handleNewProject, handleCloseModal
  }
}
