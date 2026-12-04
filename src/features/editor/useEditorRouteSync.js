import { useEffect } from 'react'
import { getEditorProjectIdFromPath, getViewFromPath } from '../../app/routePaths'

/** Відновлює проєкт у редакторі або перегляді, коли адреса вказує на проєкт. */
export const useEditorRouteSync = ({
  location, currentProject, projects, restoreEditorProjectState, loading,
  isResolvingWorkspaceContext, view, setView, navigateToView
}) => {
  useEffect(() => {
    const nextView = getViewFromPath(location.pathname)

    if (nextView === 'editor' && !currentProject) {
      const routeProjectId = getEditorProjectIdFromPath(location.pathname)
      const routeProject = projects.find((project) => String(project.id) === routeProjectId)

      if (routeProject) {
        restoreEditorProjectState(routeProject)
      } else if (loading || isResolvingWorkspaceContext || projects.length === 0) {
        if (nextView !== view) {
          setView(nextView)
        }
        return
      } else {
        navigateToView('projects', { replace: true })
        return
      }
    }

    if (nextView !== view) {
      setView(nextView)
    }
  }, [currentProject, isResolvingWorkspaceContext, loading, location.pathname, projects, view])
}
