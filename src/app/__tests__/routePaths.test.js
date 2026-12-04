import { describe, expect, it } from 'vitest'
import {
  getEditorProjectIdFromPath,
  getPreviewProjectIdFromPath,
  getViewFromPath,
  shouldPreserveAuthenticatedRoute
} from '../routePaths'

describe('getViewFromPath', () => {
  it('maps the known routes to their screens', () => {
    expect(getViewFromPath('/')).toBe('login')
    expect(getViewFromPath('/auth')).toBe('login')
    expect(getViewFromPath('/onboarding')).toBe('onboarding')
    expect(getViewFromPath('/cabinet')).toBe('cabinet')
    expect(getViewFromPath('/campaigns')).toBe('campaigns')
    expect(getViewFromPath('/analytics')).toBe('analytics')
    expect(getViewFromPath('/projects')).toBe('projects')
    expect(getViewFromPath('/projects/abc/editor')).toBe('editor')
    expect(getViewFromPath('/projects/abc/editor/')).toBe('editor')
    expect(getViewFromPath('/projects/abc/preview')).toBe('preview')
  })

  it('treats other project paths as the project list', () => {
    expect(getViewFromPath('/projects/abc')).toBe('projects')
    expect(getViewFromPath('/projects/abc/editor/extra')).toBe('projects')
  })

  it('falls back to the login screen for unknown paths', () => {
    expect(getViewFromPath('/nowhere')).toBe('login')
  })
})

describe('project id from path', () => {
  it('reads and decodes the editor project id', () => {
    expect(getEditorProjectIdFromPath('/projects/77dbadd4/editor')).toBe('77dbadd4')
    expect(getEditorProjectIdFromPath('/projects/a%20b/editor/')).toBe('a b')
    expect(getEditorProjectIdFromPath('/projects/77dbadd4/preview')).toBeNull()
  })

  it('reads and decodes the preview project id', () => {
    expect(getPreviewProjectIdFromPath('/projects/77dbadd4/preview')).toBe('77dbadd4')
    expect(getPreviewProjectIdFromPath('/projects/77dbadd4/editor')).toBeNull()
    expect(getPreviewProjectIdFromPath('/projects')).toBeNull()
  })
})

describe('shouldPreserveAuthenticatedRoute', () => {
  it('keeps signed-in users on app routes', () => {
    expect(shouldPreserveAuthenticatedRoute('/projects')).toBe(true)
    expect(shouldPreserveAuthenticatedRoute('/projects/abc/editor')).toBe(true)
    expect(shouldPreserveAuthenticatedRoute('/cabinet')).toBe(true)
    expect(shouldPreserveAuthenticatedRoute('/onboarding')).toBe(true)
  })

  it('does not keep them on the sign-in routes', () => {
    expect(shouldPreserveAuthenticatedRoute('/')).toBe(false)
    expect(shouldPreserveAuthenticatedRoute('/auth')).toBe(false)
  })
})
