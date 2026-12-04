import ProjectPreview from '../../components/preview/ProjectPreview'
import { DEFAULT_CODE } from '../../components/shared/utils/constants'
import { getPreviewProjectIdFromPath } from '../routePaths'

/** Екран перегляду креативу. */
const PreviewScreen = ({
  location, currentProject, images, code, cssCode, screenFormat, sceneBackground,
  sceneBorderStyle, sceneBorderColor, projects, navigateToView
}) => {
  const previewProjectId = getPreviewProjectIdFromPath(location.pathname)
  const previewSearchParams = new URLSearchParams(location.search)
  const previewFormat = previewSearchParams.get('format') === 'portrait' ? 'portrait' : 'landscape'
  const rawPreviewFrom = previewSearchParams.get('from')
  const previewFrom = ['cabinet', 'editor', 'projects'].includes(rawPreviewFrom) ? rawPreviewFrom : 'projects'
  const isCurrentProjectPreview = currentProject && (
    String(currentProject.id) === previewProjectId || previewFrom === 'editor'
  )
  const previewProject = isCurrentProjectPreview
    ? {
        ...currentProject,
        images,
        code,
        cssCode,
        screenFormat,
        sceneBackground,
        sceneBorderStyle,
        sceneBorderColor
      }
    : projects.find((project) => String(project.id) === previewProjectId)

  if (!previewProject) {
    return (
      <ProjectPreview
        projectName="Preview unavailable"
        images={[]}
        format={previewFormat}
        sourceFormat={previewFormat}
        onBack={() => navigateToView(previewFrom === 'cabinet' ? 'cabinet' : 'projects')}
      />
    )
  }

  return (
    <ProjectPreview
      projectName={previewProject.name}
      images={previewProject.images || []}
      code={previewProject.code || DEFAULT_CODE}
      cssCode={previewProject.cssCode || ''}
      format={previewFormat}
      sourceFormat={previewProject.screenFormat || previewProject.screen_format || 'landscape'}
      sceneBackground={previewProject.sceneBackground || '#ffffff'}
      sceneBorderStyle={previewProject.sceneBorderStyle || 'none'}
      sceneBorderColor={previewProject.sceneBorderColor || '#000000'}
      onBack={() => {
        if (previewFrom === 'cabinet') {
          navigateToView('cabinet')
          return
        }

        if (previewFrom === 'editor') {
          navigateToView('editor', { projectId: previewProject.id })
          return
        }

        navigateToView('projects')
      }}
    />
  )
}

export default PreviewScreen
