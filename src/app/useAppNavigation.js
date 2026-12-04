import { useState } from 'react'
import { ROUTES } from './routes'
import { getViewFromPath } from './routePaths'

/** Поточний екран застосунку та переходи між екранами через маршрутизатор. */
export const useAppNavigation = ({
  location, currentProject, screenFormat, navigate
}) => {
  const [view, setView] = useState(() => getViewFromPath(location.pathname))

  const navigateToView = (nextView, options = {}) => {
    const { replace = false, state, projectId = currentProject?.id, format = screenFormat, from = 'editor' } = options
    const nextPath = (() => {
      switch (nextView) {
        case 'login':
          return ROUTES.auth
        case 'onboarding':
          return ROUTES.onboarding
        case 'projects':
          return ROUTES.projects
        case 'cabinet':
          return ROUTES.cabinet
        case 'campaigns':
          return ROUTES.campaigns
        case 'analytics':
          return ROUTES.analytics
        case 'editor':
          return projectId ? ROUTES.editor(projectId) : ROUTES.projects
        case 'preview':
          return projectId ? ROUTES.preview(projectId, format, from) : ROUTES.projects
        default:
          return ROUTES.auth
      }
    })()

    setView(nextView)

    if (location.pathname !== nextPath) {
      navigate(nextPath, { replace, state })
    }
  }

  return {
    view, setView, navigateToView
  }
}
