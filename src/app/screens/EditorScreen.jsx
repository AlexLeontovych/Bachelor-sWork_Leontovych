import { Image as ImageIcon, Type, X } from 'lucide-react'
import MenuBar from '../../components/studio/MenuBar/MenuBar'
import InspectorPanel from '../../components/studio/InspectorPanel/InspectorPanel'
import Canvas from '../../components/studio/Canvas/Canvas'
import DocumentPanel from '../../components/studio/DocumentPanel/DocumentPanel'
import UnsavedChangesModal from '../../components/studio/UnsavedChangesModal/UnsavedChangesModal'
import JSEditor from '../../components/editors/JSEditor/JSEditor'
import TimelineEditor from '../../components/editors/TimelineEditor/TimelineEditor'
import CSSEditor from '../../components/editors/CSSEditor/CSSEditor'
import LayersWindow from '../../components/layers/LayersWindow/LayersWindow'
import AiCopyModal from '../../components/ai/AiCopyModal/AiCopyModal'
import AiSceneModal from '../../components/ai/AiSceneModal/AiSceneModal'
import { buildVariantLayers } from '../../features/aiCopy/variantLayers'
import { buildSceneLayers, hasCustomAnimationCode, mergeSceneIntoProject } from '../../features/aiScene/sceneModel'

/** Екран редактора: меню, шари, полотно, властивості та вікна редагування коду. */
const EditorScreen = ({
  showAiCopy, setShowAiCopy, showAiScene, setShowAiScene, handleAddTextLayers, activeWorkspace,
  showDocumentMenu, setShowDocumentMenu, handleLandscapePreview, handlePortraitPreview,
  handleExternalPreview, screenFormat, handleExport, handleExportMp4, handleExportGif,
  handleSave, handleSaveAndQuit, setJsEditorInitialTab, setShowJSEditor, setShowCSSEditor,
  setShowTimelineEditor, workflowProfile, isWorkflowActionLoading, handleProjectWorkflowAction,
  handleEditorBack, isSaved, currentProject, selectedImageId, handleUpdateImageProperty,
  handleScaleImage, previewRef, images, draggingImageId, handleDrop, handleImageDrag,
  handleDragOver, resizingImageId, handleResize, handleResizeEnd, handleImageDragEnd,
  setSelectedImageId, handleImageDragStart, handleResizeStart, canvasZoom, handleZoomIn,
  handleZoomOut, handleZoomReset, sceneBackground, sceneBorderStyle, sceneBorderColor,
  editingTextId, setEditingTextId, setImages, setIsSaved, activeTab, setActiveTab,
  expandedSections, totalCreativeSize, setShowLayersModal, handleDeleteLayer,
  handleToggleLayerVisibility, handleToggleLayerLock, handleLayerDragStart, handleLayerDragOver,
  handleLayerDragEnd, draggedLayerIndex, setSceneBackground, setSceneBorderStyle,
  setSceneBorderColor, handleFileInputChange, setShowAddMenu, showAddMenu, handleAddText,
  showJSEditor, code, jsEditorInitialTab, setCode, compileCode, showTimelineEditor,
  handleTimelinePreview, handleTimelineApply, showCSSEditor, cssCode, setCssCode,
  showLayersModal, editingLayerId, layersWindowPosition, draggingLayersWindow,
  handleRenameLayer, handleLayersWindowDragStart, setEditingLayerId, showUnsavedChangesModal,
  isLeavingEditor, handleCloseUnsavedChangesModal, handleDiscardAndLeaveEditor,
  handleSaveAndLeaveFromModal, workspacePlanPurchaseModalElement, studioNoticeModalElement,
  qaFeedbackNotificationModalElement, handlePreview, error, setExpandedSections
}) => {
  const toggleSection = (section) => {
    setExpandedSections(prev => ({ ...prev, [section]: !prev[section] }))
  }

  const selectedImage = images.find(img => img.id === selectedImageId)

  // Сцена з вікна «реклама за описом» стає звичайними шарами, тлом і кодом анімації проєкту.
  const handleApplyScene = ({ scene, sources, replace }) => {
    const { layers, steps } = buildSceneLayers(scene, sources, { existingLayers: replace ? [] : images })
    const merged = mergeSceneIntoProject({ existingLayers: images, existingCode: code, layers, steps, replace })

    setImages(merged.images)
    setCode(merged.code)
    setSceneBackground(scene.background)
    setSelectedImageId(null)
    setEditingTextId(null)
    setIsSaved(false)
  }

  return (
  <div className="studio-root">
    <div className="studio-shell-top">
      <MenuBar
        showDocumentMenu={showDocumentMenu}
        onToggleDocumentMenu={(menuId) => {
          if (!menuId) {
            setShowDocumentMenu(false)
            return
          }

          setShowDocumentMenu(prevMenu => (prevMenu === menuId ? false : menuId))
        }}
        onLandscapePreview={handleLandscapePreview}
        onPortraitPreview={handlePortraitPreview}
        onExternalPreview={handleExternalPreview}
        screenFormat={screenFormat}
        onExport={handleExport}
        onExportMp4={handleExportMp4}
        onExportGif={handleExportGif}
        onSave={handleSave}
        onSaveAndQuit={handleSaveAndQuit}
        onShowJSEditor={() => {
          setJsEditorInitialTab('logic')
          setShowJSEditor(true)
        }}
        onShowCSSEditor={() => setShowCSSEditor(true)}
        onShowTimelineEditor={() => {
          setShowTimelineEditor(true)
        }}
        profile={workflowProfile}
        isWorkflowBusy={isWorkflowActionLoading}
        onWorkflowAction={handleProjectWorkflowAction}
        onLogoClick={handleEditorBack}
        isSaved={isSaved}
        project={currentProject}
      />

    </div>

    <div className="studio-content">
      <InspectorPanel
        selectedImage={selectedImage}
        selectedImageId={selectedImageId}
        onUpdateProperty={handleUpdateImageProperty}
        onScaleImage={handleScaleImage}
      />

      <Canvas
        previewRef={previewRef}
        images={images}
        selectedImageId={selectedImageId}
        draggingImageId={draggingImageId}
        onDrop={(e) => {
          e.preventDefault()
          handleDrop(e)
        }}
        onDragOver={(e) => {
          e.preventDefault()
          if (draggingImageId) {
            handleImageDrag(e)
          } else {
            handleDragOver(e)
          }
        }}
        onMouseMove={(e) => {
          if (resizingImageId) {
            handleResize(e)
          } else if (draggingImageId) {
            handleImageDrag(e)
          }
        }}
        onMouseUp={(e) => {
          if (resizingImageId) {
            handleResizeEnd(e)
          } else if (draggingImageId) {
            handleImageDragEnd(e)
          }
        }}
        onMouseLeave={(e) => {
          if (resizingImageId) {
            handleResizeEnd(e)
          } else if (draggingImageId) {
            handleImageDragEnd(e)
          }
        }}
        onClick={(e) => {
          if (e.target === e.currentTarget || e.target.classList.contains('canvas-grid')) {
            setSelectedImageId(null)
          }
        }}
        onImageClick={setSelectedImageId}
        onImageDragStart={handleImageDragStart}
        onResizeStart={handleResizeStart}
        zoom={canvasZoom}
        onZoomIn={handleZoomIn}
        onZoomOut={handleZoomOut}
        onZoomReset={handleZoomReset}
        sceneBackground={sceneBackground}
        sceneBorderStyle={sceneBorderStyle}
        sceneBorderColor={sceneBorderColor}
        editingTextId={editingTextId}
        onTextEdit={setEditingTextId}
        onTextChange={(id, text) => {
          // Оновлюємо текст в реальному часі при редагуванні
          setImages(prev => prev.map(img => 
            img.id === id ? { ...img, text: text } : img
          ))
          setIsSaved(false) // Позначаємо проєкт як незбережений при зміні тексту
        }}
        onTextBlur={(id, text) => {
          // При втраті фокуса зберігаємо текст і виходимо з режиму редагування
          setImages(prev => prev.map(img => 
            img.id === id ? { ...img, text: text || 'Новый текст' } : img
          ))
          setEditingTextId(null)
        }}
        screenFormat={screenFormat}
      />

      <DocumentPanel
        activeTab={activeTab}
        onTabChange={setActiveTab}
        expandedSections={expandedSections}
        onToggleSection={toggleSection}
        totalCreativeSize={totalCreativeSize}
        onShowLayers={() => setShowLayersModal(true)}
        onShowJSEditor={() => {
          setJsEditorInitialTab('logic')
          setShowJSEditor(true)
        }}
        onShowTimelineEditor={() => setShowTimelineEditor(true)}
        onShowCSSEditor={() => setShowCSSEditor(true)}
        onShowAiCopy={() => setShowAiCopy(true)}
        onShowAiScene={() => setShowAiScene(true)}
        onDeleteLayer={handleDeleteLayer}
        onSelectLayer={setSelectedImageId}
        onToggleLayerVisibility={handleToggleLayerVisibility}
        onToggleLayerLock={handleToggleLayerLock}
        onLayerDragStart={handleLayerDragStart}
        onLayerDragOver={handleLayerDragOver}
        onLayerDragEnd={handleLayerDragEnd}
        draggedLayerIndex={draggedLayerIndex}
        selectedImageId={selectedImageId}
        images={images}
        sceneBackground={sceneBackground}
        sceneBorderStyle={sceneBorderStyle}
        sceneBorderColor={sceneBorderColor}
        onSceneBackgroundChange={(value) => {
          setSceneBackground(value)
          setIsSaved(false) // Позначаємо проєкт як незбережений при зміні властивостей сцены
        }}
        onSceneBorderStyleChange={(value) => {
          setSceneBorderStyle(value)
          setIsSaved(false)
        }}
        onSceneBorderColorChange={(value) => {
          setSceneBorderColor(value)
          setIsSaved(false)
        }}
        screenFormat={screenFormat}
      />
        </div>

    <div className="studio-hidden-upload">
      <input
        type="file"
        multiple
        accept="image/*"
        onChange={handleFileInputChange}
        id="studio-file-input"
      />
        </div>

    <button
      className="studio-add-button"
      onClick={() => setShowAddMenu(true)}
      title="Add layer"
      aria-label="Add new layer"
    >
      <span className="studio-add-button__icon">+</span>
      <span>Add layer</span>
    </button>

    {/* Модальное окно выбора типа контента */}
    {showAddMenu && (
      <div className="modal-overlay" onClick={() => setShowAddMenu(false)}>
        <div className="modal-dialog add-content-modal" onClick={(e) => e.stopPropagation()}>
          <div className="modal-header add-content-header">
            <div>
              <span className="editor-modal-eyebrow">Add layer</span>
              <h2 className="modal-title">What would you like to add?</h2>
            </div>
            <button className="modal-close add-content-close" onClick={() => setShowAddMenu(false)} aria-label="Close add layer modal">
              <X size={16} />
            </button>
          </div>
          <div className="modal-body">
            <div className="add-content-options">
              <button
                className="add-content-option add-content-option-image"
                onClick={() => {
                  setShowAddMenu(false)
                  document.getElementById('studio-file-input').click()
                }}
              >
                <div className="add-content-icon">
                  <ImageIcon size={22} />
                </div>
                <div className="add-content-label">Image layer</div>
                <div className="add-content-description">
                  Upload or link an asset. Supports PNG, JPG, SVG, and WebP up to 20 MB.
                </div>
              </button>
              <button
                className="add-content-option add-content-option-text"
                onClick={() => {
                  setShowAddMenu(false)
                  handleAddText()
                }}
              >
                <div className="add-content-icon">
                  <Type size={22} />
                </div>
                <div className="add-content-label">Text layer</div>
                <div className="add-content-description">
                  Create a typographic layer with positioning, tracking, and motion support.
                </div>
              </button>
              </div>
          </div>
        </div>
      </div>
    )}

    {showJSEditor && (
      <JSEditor
        code={code}
        images={images}
        initialWorkspaceTab={jsEditorInitialTab}
        onCodeChange={(newCode) => {
          setCode(newCode)
          setIsSaved(false) // Помечаем проект как несохраненный при изменении кода
        }}
        onApply={() => {
          compileCode(false)
          setShowJSEditor(false)
        }}
        onClose={() => setShowJSEditor(false)}
      />
    )}

    {showTimelineEditor && (
      <TimelineEditor
        code={code}
        images={images}
        onPreviewCode={handleTimelinePreview}
        onApplyCode={handleTimelineApply}
        onClose={() => setShowTimelineEditor(false)}
      />
    )}

    {showAiCopy && (
      <AiCopyModal
        workspaceId={currentProject.workspaceId || currentProject.workspace_id || activeWorkspace?.workspaceId || null}
        projectId={currentProject.id}
        projectName={currentProject.name}
        onAddVariant={(variant, brand) => handleAddTextLayers(buildVariantLayers(variant, { screenFormat, existingLayers: images, brand }))}
        onClose={() => setShowAiCopy(false)}
      />
    )}

    {showAiScene && (
      <AiSceneModal
        workspaceId={currentProject.workspaceId || currentProject.workspace_id || activeWorkspace?.workspaceId || null}
        projectId={currentProject.id}
        projectName={currentProject.name}
        screenFormat={screenFormat}
        existingLayerCount={images.length}
        hasCustomCode={hasCustomAnimationCode(code, images)}
        onApply={handleApplyScene}
        onClose={() => setShowAiScene(false)}
      />
    )}

    {showCSSEditor && (
      <CSSEditor
        cssCode={cssCode}
        images={images}
        sceneBackground={sceneBackground}
        onCssChange={(newCss) => {
          setCssCode(newCss)
          setIsSaved(false) // Помечаем проект как несохраненный при изменении CSS
        }}
        onApply={() => setShowCSSEditor(false)}
        onClose={() => setShowCSSEditor(false)}
      />
    )}

    {showLayersModal && (
      <LayersWindow
        images={images}
        projectName={currentProject?.name}
        selectedImageId={selectedImageId}
        editingLayerId={editingLayerId}
        draggedLayerIndex={draggedLayerIndex}
        layersWindowPosition={layersWindowPosition}
        draggingLayersWindow={draggingLayersWindow}
        onClose={() => setShowLayersModal(false)}
        onSelectImage={setSelectedImageId}
        onRenameLayer={handleRenameLayer}
        onDeleteLayer={handleDeleteLayer}
        onLayerDragStart={handleLayerDragStart}
        onLayerDragOver={handleLayerDragOver}
        onLayerDragEnd={handleLayerDragEnd}
        onWindowDragStart={handleLayersWindowDragStart}
        onSetEditingId={setEditingLayerId}
        onToggleLayerVisibility={handleToggleLayerVisibility}
        onToggleLayerLock={handleToggleLayerLock}
        onUpdateImageName={(imageId, newName) => {
          setImages(prev => prev.map(img => (
            img.id === imageId && !img.locked ? { ...img, name: newName } : img
          )))
          setIsSaved(false)
        }}
      />
    )}

    {showUnsavedChangesModal && (
      <UnsavedChangesModal
        projectName={currentProject?.name}
        isSaving={isLeavingEditor}
        onCancel={handleCloseUnsavedChangesModal}
        onDiscard={handleDiscardAndLeaveEditor}
        onSaveAndLeave={handleSaveAndLeaveFromModal}
      />
    )}

    {workspacePlanPurchaseModalElement}
    {studioNoticeModalElement}
    {qaFeedbackNotificationModalElement}

    <div className="studio-code-panel-hidden">
        <textarea
        className="code-editor-hidden"
          value={code}
          onChange={event => setCode(event.target.value)}
          spellCheck="false"
        />
      <div className="studio-controls-hidden">
        <button onClick={() => compileCode(false)}>Compile</button>
        <button onClick={handlePreview}>Preview</button>
        </div>
        {error && (
          <div className="error-box">
            <strong>Error:</strong> {error}
          </div>
        )}
        </div>

  </div>
)
}

export default EditorScreen
