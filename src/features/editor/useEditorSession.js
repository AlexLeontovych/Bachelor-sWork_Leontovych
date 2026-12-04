import { useState, useRef, useEffect } from 'react'
import { DEFAULT_CODE } from '../../components/shared/utils/constants'
import {
  canApproveProjectToProduction,
  canReturnProjectToDevelopment,
  canReopenProjectFromProduction,
  canSendProjectToQa,
  canUnarchiveProject,
  canArchiveProject,
  getProjectQaId
} from '../../components/shared/utils/projectWorkflow'
import { updateProject, transformProjectFromDB } from '../../services/projectService'
import { persistLayerAssets } from '../../services/assetService'

/** Сеанс роботи в редакторі: збереження, перехід між етапами workflow, вихід із незбереженими змінами, гарячі клавіші. */
export const useEditorSession = ({
  currentProject, isGuest, ensureProjectManagementAccess, images, code, cssCode,
  sceneBackground, sceneBorderStyle, sceneBorderColor, screenFormat, skipNextHistoryEntryRef,
  setImages, syncProjectState, setIsSaved, setShowDocumentMenu, navigateToView, projects,
  getProfileForWorkflow, isSaved, setCode, setCssCode, setSceneBackground, setSceneBorderStyle,
  setSceneBorderColor, setScreenFormat, setSelectedImageId, setEditingTextId, setEditingLayerId,
  setDraggingImageId, setDraggedLayerIndex, setResizingImageId, setResizeHandle,
  setShowJSEditor, setShowTimelineEditor, setShowCSSEditor, setShowAddMenu, setShowLayersModal,
  resetTimeline, setCompiled, setError, setCurrentProject, view, handleUndoImagesChange,
  handleCopySelectedLayer, handlePasteCopiedLayer, handleLandscapePreview,
  handlePortraitPreview, handleExport, deleteLayerById, selectedImageId, copiedLayer
}) => {
  const [showUnsavedChangesModal, setShowUnsavedChangesModal] = useState(false)

  const [isLeavingEditor, setIsLeavingEditor] = useState(false)

  const [isWorkflowActionLoading, setIsWorkflowActionLoading] = useState(false)

  // Останні версії обробників редактора для гарячих клавіш (див. ефект з keydown)
  const editorShortcutHandlersRef = useRef({})

  const handleSave = async () => {
    if (!currentProject) return false
    
    if (isGuest) {
      alert('Гості не можуть зберігати проєкти')
      return false
    }

    const hasProjectAccess = await ensureProjectManagementAccess(currentProject, 'edit')
    if (!hasProjectAccess) {
      return false
    }

    try {
      // Локальні зображення завантажуються у Storage; у базі шар зберігає лише assetPath.
      // Якщо файл завантажити не вдалося, збереження переривається з помилкою.
      const storedLayers = await persistLayerAssets(
        images,
        currentProject.workspaceId || currentProject.workspace_id
      )

      // Зберігаємо дані проєкту
      const updatedProject = {
        ...currentProject,
        images: storedLayers,
        code: code,
        cssCode: cssCode,
        sceneBackground: sceneBackground,
        sceneBorderStyle: sceneBorderStyle,
        sceneBorderColor: sceneBorderColor,
        screenFormat: screenFormat,
        updatedAt: new Date().toISOString()
      }

      // Зберігаємо в БД
      const dbProject = await updateProject(currentProject.id, updatedProject)
      const transformedProject = transformProjectFromDB(dbProject)
      
      // Шари редактора запамʼятовують шлях у Storage, щоб наступне збереження
      // не завантажувало ті самі файли знову; base64 старого формату звільняється.
      const storedLayerById = new Map(storedLayers.map((layer) => [layer.id, layer]))

      skipNextHistoryEntryRef.current = true
      setImages((currentLayers) => currentLayers.map((layer) => {
        const storedLayer = storedLayerById.get(layer.id)

        return storedLayer?.assetPath && storedLayer.assetPath !== layer.assetPath
          ? { ...layer, assetPath: storedLayer.assetPath, size: storedLayer.size, base64: undefined }
          : layer
      }))

      syncProjectState(transformedProject)
      setIsSaved(true) // Позначаємо проєкт як збережений
      setShowDocumentMenu(false)
      return true
    } catch (error) {
      console.error('Error saving project:', error)
      alert('Failed to save project: ' + error.message)
      return false
    }
  }

  const handleSaveAndQuit = async () => {
    const saveSucceeded = await handleSave()
    if (saveSucceeded) {
      navigateToView('projects')
      return true
    }
    return false
  }

  const handleProjectWorkflowAction = async (projectId, action, payload = {}) => {
    try {
      if (!projectId) {
        alert('Project not found.')
        return false
      }

      if (isGuest) {
        alert('Sign in to manage project workflow.')
        return false
      }

      const project = currentProject?.id === projectId
        ? currentProject
        : projects.find(item => item.id === projectId)

      if (!project) {
        alert('Project not found.')
        return false
      }

      const profile = await getProfileForWorkflow()
      if (!profile) {
        alert('Sign in to manage project workflow.')
        return false
      }

      const isCurrentProject = currentProject?.id === projectId
      if (isCurrentProject && !isSaved) {
        alert('Save the project before changing the workflow stage.')
        return false
      }

      let updates = null
      const trimmedNote = typeof payload.note === 'string' ? payload.note.trim() : ''
      const nextTargetStatus = payload.targetStatus

      switch (action) {
        case 'send_to_qa': {
          if (!canSendProjectToQa(project, profile, { isSaved: !isCurrentProject || isSaved })) {
            alert('Only the assigned developer or team lead can send this project to QA after a QA has been assigned.')
            return false
          }

          updates = {
            status: 'qa',
            qaHandoffNote: trimmedNote || null,
            qaFeedbackNote: null,
            isArchived: false,
            archivedAt: null,
            archivedBy: null
          }
          break
        }

        case 'return_to_development': {
          if (!canReturnProjectToDevelopment(project, profile)) {
            alert('Only the assigned QA or team lead can return this project to Development.')
            return false
          }

          if (!trimmedNote) {
            alert('Feedback is required before returning the project to Development.')
            return false
          }

          updates = {
            status: 'development',
            qaFeedbackNote: trimmedNote,
            isArchived: false,
            archivedAt: null,
            archivedBy: null
          }
          break
        }

        case 'approve_to_production': {
          if (!canApproveProjectToProduction(project, profile)) {
            alert('Only the assigned QA or team lead can approve this project for Production.')
            return false
          }

          updates = {
            status: 'production',
            isArchived: false,
            archivedAt: null,
            archivedBy: null
          }
          break
        }

        case 'reopen_from_production': {
          if (!canReopenProjectFromProduction(project, profile)) {
            alert('Only the team lead can reopen a production project.')
            return false
          }

          if (!['development', 'qa'].includes(nextTargetStatus)) {
            alert('Choose whether to reopen the project in Development or QA.')
            return false
          }

          if (nextTargetStatus === 'qa' && !getProjectQaId(project)) {
            alert('Assign a QA before reopening the project directly to QA.')
            return false
          }

          updates = {
            status: nextTargetStatus,
            isArchived: false,
            archivedAt: null,
            archivedBy: null
          }
          break
        }

        case 'archive_project': {
          if (!canArchiveProject(project, profile)) {
            alert('Only the team lead can archive a project from Production.')
            return false
          }

          updates = {
            isArchived: true,
            archivedAt: new Date().toISOString(),
            archivedBy: profile.id
          }
          break
        }

        case 'unarchive_project': {
          if (!canUnarchiveProject(project, profile)) {
            alert('Only the team lead can restore an archived project.')
            return false
          }

          updates = {
            isArchived: false,
            archivedAt: null,
            archivedBy: null
          }
          break
        }

        default:
          alert('Unknown workflow action.')
          return false
      }

      setIsWorkflowActionLoading(true)
      const dbProject = await updateProject(projectId, updates)
      const transformedProject = transformProjectFromDB(dbProject)
      syncProjectState(transformedProject)
      return true
    } catch (error) {
      console.error('Error applying project workflow action:', error)
      alert(`Failed to update the project workflow: ${error.message}`)
      return false
    } finally {
      setIsWorkflowActionLoading(false)
    }
  }

  const resetUnsavedEditorState = () => {
    setImages([])
    setCode(DEFAULT_CODE)
    setCssCode('')
    setSceneBackground('#ffffff')
    setSceneBorderStyle('none')
    setSceneBorderColor('#000000')
    setScreenFormat('landscape')
    setSelectedImageId(null)
    setEditingTextId(null)
    setEditingLayerId(null)
    setDraggingImageId(null)
    setDraggedLayerIndex(null)
    setResizingImageId(null)
    setResizeHandle(null)
    setShowDocumentMenu(false)
    setShowJSEditor(false)
    setShowTimelineEditor(false)
    setShowCSSEditor(false)
    setShowAddMenu(false)
    setShowLayersModal(false)
    resetTimeline()
    setCompiled(false)
    setError('')
    setIsSaved(true)
  }

  const handleEditorBack = () => {
    try {
      if (!isSaved) {
        setShowUnsavedChangesModal(true)
        return
      }

      navigateToView('projects')
    } catch (error) {
      console.error('Error opening unsaved changes modal:', error)
      alert('Failed to open the exit confirmation dialog. Please try again.')
    }
  }

  const handleCloseUnsavedChangesModal = () => {
    try {
      if (isLeavingEditor) {
        return
      }

      setShowUnsavedChangesModal(false)
    } catch (error) {
      console.error('Error closing unsaved changes modal:', error)
      alert('Failed to close the exit confirmation dialog. Please try again.')
    }
  }

  const handleDiscardAndLeaveEditor = () => {
    try {
      if (isLeavingEditor) {
        return
      }

      resetUnsavedEditorState()
      // Без цього повернення кнопкою «Назад» відкривало спустошений редактор
      // із позначкою «Saved»: стан відновлюється з проєкту лише коли currentProject порожній.
      setCurrentProject(null)
      setShowUnsavedChangesModal(false)
      navigateToView('projects')
    } catch (error) {
      console.error('Error discarding unsaved changes:', error)
      alert('Failed to discard unsaved changes. Please try again.')
    }
  }

  const handleSaveAndLeaveFromModal = async () => {
    if (isLeavingEditor) {
      return
    }

    try {
      setIsLeavingEditor(true)
      const didLeave = await handleSaveAndQuit()
      if (didLeave) {
        setShowUnsavedChangesModal(false)
      }
    } catch (error) {
      console.error('Error saving changes before leaving editor:', error)
      alert('Failed to save your changes before leaving the editor.')
    } finally {
      setIsLeavingEditor(false)
    }
  }

  // Браузер попереджає про закриття вкладки, поки в редакторі є незбережені зміни.
  useEffect(() => {
    if (view !== 'editor' || isSaved) {
      return undefined
    }

    const handleBeforeUnload = (event) => {
      event.preventDefault()
      event.returnValue = ''
    }

    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [view, isSaved])

  // Обробник keydown реєструється рідко, а код, CSS і налаштування сцени
  // змінюються постійно. Щоб Ctrl+S не зберігав застарілі дані із замикання,
  // після кожного рендеру сюди кладуться найсвіжіші версії обробників.
  useEffect(() => {
    editorShortcutHandlersRef.current = {
      handleSave,
      handleSaveAndQuit,
      handleUndoImagesChange,
      handleCopySelectedLayer,
      handlePasteCopiedLayer,
      handleLandscapePreview,
      handlePortraitPreview,
      handleExport,
      deleteLayerById
    }
  })

  // Обробка гарячих клавіш
  useEffect(() => {
    // Працюємо тільки в редакторі
    if (view !== 'editor' || !currentProject) return

    const isTextEditingTarget = (eventTarget) => {
      const target = eventTarget instanceof Element ? eventTarget : null
      const activeElement = document.activeElement instanceof Element ? document.activeElement : null
      const candidates = [target, activeElement].filter(Boolean)

      return candidates.some((candidate) => {
        const tagName = candidate.tagName

        return tagName === 'INPUT' ||
          tagName === 'TEXTAREA' ||
          candidate.isContentEditable ||
          Boolean(candidate.closest(
            '[contenteditable="true"], .monaco-editor, .inputarea, .editor-modal, .code-editor-hidden, .css-editor, .js-editor'
          ))
      })
    }

    const hasSelectedText = () => {
      const selection = window.getSelection?.()
      return Boolean(selection && selection.toString().trim())
    }

    const handleKeyDown = (e) => {
      // Перевіряємо модифікатори (⌘ на Mac = metaKey, Ctrl на Windows/Linux = ctrlKey)
      const isModifierPressed = e.metaKey || e.ctrlKey
      const isShiftPressed = e.shiftKey

      const key = e.key.toLowerCase()
      const code = e.code
      const isTextContext = isTextEditingTarget(e.target) || hasSelectedText()
      const shortcutHandlers = editorShortcutHandlersRef.current

      if (isModifierPressed && !isShiftPressed && (code === 'KeyS' || key === 's' || key === 'ы')) {
        e.preventDefault()
        e.stopPropagation()
        shortcutHandlers.handleSave()
        return
      }

      if (isTextContext) return

      if ((key === 'delete' || key === 'backspace') && selectedImageId) {
        e.preventDefault()

        // Заблокований шар клавішею не видаляється — тільки кнопкою з підтвердженням.
        if (images.find((image) => image.id === selectedImageId)?.locked) {
          return
        }

        shortcutHandlers.deleteLayerById(selectedImageId)
        return
      }

      if (!isModifierPressed) return

      if (!isShiftPressed && (code === 'KeyZ' || key === 'z' || key === 'я')) {
        e.preventDefault()
        shortcutHandlers.handleUndoImagesChange()
        return
      }

      if (!isShiftPressed && selectedImageId && (code === 'KeyC' || key === 'c' || key === 'с')) {
        e.preventDefault()
        shortcutHandlers.handleCopySelectedLayer()
        return
      }

      if (!isShiftPressed && (code === 'KeyV' || key === 'v' || key === 'м')) {
        e.preventDefault()
        shortcutHandlers.handlePasteCopiedLayer()
        return
      }

      // ⌘P или Ctrl+P - Landscape Preview
      if (key === 'p' && !isShiftPressed && screenFormat === 'landscape') {
        e.preventDefault()
        shortcutHandlers.handleLandscapePreview()
        return
      }

      // ⌘⇧P или Ctrl+Shift+P - Portrait Preview
      if (key === 'p' && isShiftPressed && screenFormat === 'portrait') {
        e.preventDefault()
        shortcutHandlers.handlePortraitPreview()
        return
      }

      // ⌘E или Ctrl+E - Export
      if (key === 'e' && !isShiftPressed) {
        e.preventDefault()
        shortcutHandlers.handleExport()
        return
      }

      // ⌘⇧Enter или Ctrl+Shift+Enter - Save and Quit
      if (e.key === 'Enter' && isShiftPressed && isModifierPressed) {
        e.preventDefault()
        shortcutHandlers.handleSaveAndQuit()
        return
      }
    }

    document.addEventListener('keydown', handleKeyDown, true)
    return () => document.removeEventListener('keydown', handleKeyDown, true)
  }, [view, currentProject, screenFormat, selectedImageId, copiedLayer, images])

  return {
    showUnsavedChangesModal, isLeavingEditor, isWorkflowActionLoading, handleSave,
    handleSaveAndQuit, handleProjectWorkflowAction, handleEditorBack,
    handleCloseUnsavedChangesModal, handleDiscardAndLeaveEditor, handleSaveAndLeaveFromModal
  }
}
