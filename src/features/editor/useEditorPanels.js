import { useState, useEffect } from 'react'

/** Які панелі, меню та вікна редактора зараз відкриті. */
export const useEditorPanels = () => {
  const [activeTab, setActiveTab] = useState('Document')

  const [showLayersModal, setShowLayersModal] = useState(false)

  const [showDocumentMenu, setShowDocumentMenu] = useState(false)

  const [showJSEditor, setShowJSEditor] = useState(false)

  const [jsEditorInitialTab, setJsEditorInitialTab] = useState('logic')

  const [showTimelineEditor, setShowTimelineEditor] = useState(false)

  const [showCSSEditor, setShowCSSEditor] = useState(false)

  const [showAddMenu, setShowAddMenu] = useState(false)

  const [showAiCopy, setShowAiCopy] = useState(false)

  const [showAiScene, setShowAiScene] = useState(false)

  const [expandedSections, setExpandedSections] = useState({
    scenes: true,
    sceneProperties: true,
    creativeSize: false
  })

  // Закриваємо меню при кліку поза ним
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (showDocumentMenu && !e.target.closest('.studio-menu-nav') && !e.target.closest('.studio-menu-dropdown')) {
        setShowDocumentMenu(false)
      }
    }
    document.addEventListener('click', handleClickOutside)
    return () => document.removeEventListener('click', handleClickOutside)
  }, [showDocumentMenu])

  return {
    activeTab, setActiveTab, showLayersModal, setShowLayersModal, showDocumentMenu,
    setShowDocumentMenu, showJSEditor, setShowJSEditor, jsEditorInitialTab,
    setJsEditorInitialTab, showTimelineEditor, setShowTimelineEditor, showCSSEditor,
    setShowCSSEditor, showAddMenu, setShowAddMenu, showAiCopy, setShowAiCopy, showAiScene, setShowAiScene,
    expandedSections, setExpandedSections
  }
}
