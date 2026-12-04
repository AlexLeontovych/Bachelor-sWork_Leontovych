import { ROUTES } from './routes'

/** Запасний інтервал оновлення даних простору, якщо подія Realtime не дійшла. */
export const WORKSPACE_FALLBACK_REFRESH_MS = 60000

const EDITOR_PATH = /^\/projects\/([^/]+)\/editor\/?$/
const PREVIEW_PATH = /^\/projects\/([^/]+)\/preview\/?$/

/** Назва екрана застосунку для шляху маршрутизатора. */
export const getViewFromPath = (pathname) => {
  if (pathname === ROUTES.auth || pathname === ROUTES.root) {
    return 'login'
  }

  if (pathname === ROUTES.onboarding) {
    return 'onboarding'
  }

  if (pathname === ROUTES.cabinet) {
    return 'cabinet'
  }

  if (pathname === ROUTES.campaigns) {
    return 'campaigns'
  }

  if (pathname === ROUTES.analytics) {
    return 'analytics'
  }

  if (EDITOR_PATH.test(pathname)) {
    return 'editor'
  }

  if (PREVIEW_PATH.test(pathname)) {
    return 'preview'
  }

  if (pathname === ROUTES.projects || pathname.startsWith('/projects')) {
    return 'projects'
  }

  return 'login'
}

export const getEditorProjectIdFromPath = (pathname) => {
  const match = pathname.match(EDITOR_PATH)
  return match ? decodeURIComponent(match[1]) : null
}

export const getPreviewProjectIdFromPath = (pathname) => {
  const match = pathname.match(PREVIEW_PATH)
  return match ? decodeURIComponent(match[1]) : null
}

/** Чи треба залишити користувача на цьому маршруті після відновлення сесії. */
export const shouldPreserveAuthenticatedRoute = (pathname) => {
  const routeView = getViewFromPath(pathname)
  return ['projects', 'editor', 'preview', 'cabinet', 'campaigns', 'analytics', 'onboarding'].includes(routeView)
}
