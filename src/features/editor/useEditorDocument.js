import { useState, useRef, useEffect } from 'react'
import { DEFAULT_CODE } from '../../components/shared/utils/constants'
import { hydrateLayerAssets } from '../../services/assetService'
import { appendLayers, moveLayerToZIndex, normalizeLayerOrder } from '../../components/shared/utils/layerOrder'

/** Стан документа редактора: шари, код, сцена, виділення, масштаб, історія змін і буфер обміну. */
export const useEditorDocument = ({
  setCurrentProject
}) => {
  const [code, setCode] = useState(DEFAULT_CODE)

  const [images, setImages] = useState([])

  const [draggedLayerIndex, setDraggedLayerIndex] = useState(null)

  const [selectedImageId, setSelectedImageId] = useState(null)

  const [copiedLayer, setCopiedLayer] = useState(null)

  const [canvasZoom, setCanvasZoom] = useState(1)

  const [draggingImageId, setDraggingImageId] = useState(null)

  const [editingTextId, setEditingTextId] = useState(null)

  const [resizingImageId, setResizingImageId] = useState(null)

  const [resizeHandle, setResizeHandle] = useState(null)

  const [cssCode, setCssCode] = useState('')

  const [sceneBackground, setSceneBackground] = useState('#ffffff')

  const [sceneBorderStyle, setSceneBorderStyle] = useState('none')

  const [sceneBorderColor, setSceneBorderColor] = useState('#000000')

  const [isSaved, setIsSaved] = useState(true)

  const [screenFormat, setScreenFormat] = useState('landscape') // 'landscape' або 'portrait'

  // Функція для форматування розміру
  const formatFileSize = (bytes) => {
    if (bytes === 0) return '0 B'
    const k = 1024
    const sizes = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(k))
    return (bytes / Math.pow(k, i)).toFixed(1) + ' ' + sizes[i]
  }

  // Обчислюємо загальний розмір всіх зображень
  const totalCreativeSize = images.reduce((total, img) => total + (img.size || 0), 0)

  const previewRef = useRef(null)

  const copiedLayerRef = useRef(null)

  const previousImagesRef = useRef(images)

  const undoStackRef = useRef([])

  const isApplyingUndoRef = useRef(false)

  const skipNextHistoryEntryRef = useRef(false)

  // Проєкт, відкритий у редакторі: за ним відкидаються запізнілі відповіді довантаження файлів
  const editorProjectIdRef = useRef(null)

  const restoreEditorProjectState = (project) => {
    if (!project) {
      return
    }

    setCurrentProject(project)
    editorProjectIdRef.current = project.id

    if (project.images) {
      const restoredImages = project.images.map(img => {
        if (img.type === 'text') {
          return img
        }

        if (img.base64) {
          try {
            const byteCharacters = atob(img.base64.split(',')[1] || img.base64)
            const byteNumbers = new Array(byteCharacters.length)
            for (let i = 0; i < byteCharacters.length; i++) {
              byteNumbers[i] = byteCharacters.charCodeAt(i)
            }
            const byteArray = new Uint8Array(byteNumbers)
            const mimeType = img.base64.match(/^data:([^;,]+)[;,]/)?.[1] || 'image/png'
            const blob = new Blob([byteArray], { type: mimeType })
            const blobUrl = URL.createObjectURL(blob)
            return {
              ...img,
              url: blobUrl,
              base64: img.base64
            }
          } catch (err) {
            console.error('Error creating blob URL from base64:', err)
            return img
          }
        }

        if (img.url && img.url.startsWith('data:')) {
          return {
            ...img,
            base64: img.url
          }
        }

        return img
      })
      // Проєкти, збережені старими версіями, могли мати шари у зворотному порядку.
      setImages(normalizeLayerOrder(restoredImages))

      // Файли зі Storage довантажуються асинхронно: шар отримує url, щойно файл готовий.
      if (restoredImages.some((layer) => layer.type !== 'text' && layer.assetPath)) {
        const projectId = project.id

        hydrateLayerAssets(restoredImages).then((hydratedLayers) => {
          if (editorProjectIdRef.current !== projectId) {
            return
          }

          const urlById = new Map(hydratedLayers.map((layer) => [layer.id, layer.url]))

          skipNextHistoryEntryRef.current = true
          setImages((currentLayers) => currentLayers.map((layer) => (
            layer.assetPath && !layer.url && urlById.get(layer.id)
              ? { ...layer, url: urlById.get(layer.id) }
              : layer
          )))
        })
      }
    } else {
      setImages([])
    }

    setCode(project.code || DEFAULT_CODE)
    setCssCode(project.cssCode || '')
    setSceneBackground(project.sceneBackground || '#ffffff')
    setSceneBorderStyle(project.sceneBorderStyle || 'none')
    setSceneBorderColor(project.sceneBorderColor || '#000000')
    setScreenFormat(project.screenFormat || 'landscape')
    setIsSaved(true)
  }

  useEffect(() => {
    if (isApplyingUndoRef.current) {
      isApplyingUndoRef.current = false
      previousImagesRef.current = images
      return
    }

    if (skipNextHistoryEntryRef.current) {
      skipNextHistoryEntryRef.current = false
      previousImagesRef.current = images
      return
    }

    if (previousImagesRef.current !== images) {
      undoStackRef.current = [...undoStackRef.current.slice(-49), previousImagesRef.current]
      previousImagesRef.current = images
    }
  }, [images])

  // Оновлюємо ID елементів в DOM при зміні elementId
  useEffect(() => {
    if (previewRef.current) {
      images.forEach(image => {
        const imgElement = previewRef.current.querySelector(`img[data-image-index="${images.indexOf(image)}"]`)
        if (imgElement && image.elementId) {
          imgElement.id = image.elementId
        }
      })
    }
  }, [images])

  const normalizeLayerElementId = (value, fallback = 'layer') => {
    const normalizedValue = String(value || fallback)
      .replace(/\.[^/.]+$/, '')
      .replace(/[^a-zA-Z0-9-_]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase()

    const safeValue = normalizedValue || fallback
    return /^\d/.test(safeValue) ? `layer-${safeValue}` : safeValue
  }

  const createUniqueElementId = (baseName = 'layer', reservedIds = new Set(), ignoredLayerId = null) => {
    const cleanId = normalizeLayerElementId(baseName)
    const currentImages = images.filter(img => img.id !== ignoredLayerId)
    let uniqueId = cleanId
    let counter = 1

    while (
      reservedIds.has(uniqueId) ||
      currentImages.some(img => img.id === uniqueId || img.elementId === uniqueId)
    ) {
      uniqueId = `${cleanId}-${counter}`
      counter++
    }

    reservedIds.add(uniqueId)
    return uniqueId
  }

  const handleFiles = files => {
    const fileArray = Array.from(files || []).filter(file => file.type.startsWith('image/'))
    if (!fileArray.length) return

    const reservedIds = new Set()
    const mapped = fileArray.map((file, index) => {
      // Використовуємо ім'я файлу як ім'я шару
      const fileName = file.name.replace(/\.[^/.]+$/, '') // Прибираємо розширення
      const originalName = fileName || `image-${Date.now()}-${index}`
      const uniqueId = createUniqueElementId(originalName, reservedIds)
      
      return {
        id: uniqueId,
        name: originalName, // Ім'я = оригінальне ім'я файлу
        url: URL.createObjectURL(file),
        zIndex: images.length + index,
        x: 0,
        y: 0,
        width: null,
        height: null,
        elementId: uniqueId, // ID для GSAP = очищене ім'я
        className: '',
        trackingId: uniqueId,
        size: file.size, // Розмір файлу в байтах
        opacity: 1, // Прозорість від 0 до 1
              rotation: 0, // Поворот у градусах від 0 до 360
              visible: true,
              locked: false
      }
    })

    setImages(prev => appendLayers(prev, mapped))
    setIsSaved(false) // Позначаємо проєкт як незбережений при додаванні зображень
  }

  const handleAddText = () => {
    const textId = `text-${Date.now()}`
    const newText = {
      id: textId,
      name: 'Text',
      type: 'text',
      text: 'New text',
      url: null, // Для тексту URL не потрібен
      zIndex: images.length,
      x: 100,
      y: 100,
      width: 200,
      height: null,
      elementId: textId,
      className: '',
      trackingId: textId,
      size: 0,
      opacity: 1,
      rotation: 0,
      fontSize: 16,
      fontFamily: 'Arial',
      color: '#000000',
      fontWeight: 'normal',
      textAlign: 'left',
      visible: true,
      locked: false
    }
    setImages(prev => appendLayers(prev, [newText]))
    setSelectedImageId(textId)
    setIsSaved(false) // Позначаємо проєкт як незбережений при додаванні тексту
  }

  /** Додає готові текстові шари (наприклад, варіант AI-тексту) і виділяє перший із них. */
  const handleAddTextLayers = (layers) => {
    if (!Array.isArray(layers) || layers.length === 0) {
      return
    }
    setImages(prev => appendLayers(prev, layers))
    setSelectedImageId(layers[0].id)
    setIsSaved(false)
  }

  const createUniqueLayerId = (baseName = 'layer') => {
    const normalizedBaseName = normalizeLayerElementId(baseName)
    let uniqueId = `${normalizedBaseName}-copy`
    let counter = 1

    while (images.some(img => img.id === uniqueId || img.elementId === uniqueId)) {
      counter += 1
      uniqueId = `${normalizedBaseName}-copy-${counter}`
    }

    return uniqueId
  }

  const pushImagesUndoSnapshot = () => {
    undoStackRef.current = [...undoStackRef.current.slice(-49), images]
    previousImagesRef.current = images
  }

  const handleCopySelectedLayer = () => {
    const selectedLayer = images.find(img => img.id === selectedImageId)

    if (!selectedLayer) {
      return
    }

    const nextCopiedLayer = { ...selectedLayer }
    copiedLayerRef.current = nextCopiedLayer
    setCopiedLayer(nextCopiedLayer)
  }

  const handlePasteCopiedLayer = () => {
    const layerToPaste = copiedLayerRef.current || copiedLayer

    if (!layerToPaste) {
      return
    }

    const canvasDimensions = screenFormat === 'portrait'
      ? { width: 390, height: 884 }
      : { width: 1024, height: 600 }
    const pastedLayerId = createUniqueLayerId(layerToPaste.name || layerToPaste.id)
    const layerWidth = layerToPaste.width || 120
    const layerHeight = layerToPaste.height || 120
    const pastedLayer = {
      ...layerToPaste,
      id: pastedLayerId,
      name: `${layerToPaste.name || 'Layer'} copy`,
      elementId: pastedLayerId,
      trackingId: pastedLayerId,
      x: Math.max(0, Math.min(canvasDimensions.width - layerWidth, (layerToPaste.x || 0) + 24)),
      y: Math.max(0, Math.min(canvasDimensions.height - layerHeight, (layerToPaste.y || 0) + 24)),
      zIndex: images.length,
      visible: true,
      locked: false
    }

    setImages(prev => appendLayers(prev, [pastedLayer]))
    setSelectedImageId(pastedLayerId)
    setIsSaved(false)
  }

  const handleUndoImagesChange = () => {
    const previousImages = undoStackRef.current.pop()

    if (!previousImages) {
      return
    }

    isApplyingUndoRef.current = true
    setImages(previousImages)
    previousImagesRef.current = previousImages
    setSelectedImageId(null)
    setEditingTextId(null)
    setDraggingImageId(null)
    setResizingImageId(null)
    setResizeHandle(null)
    setIsSaved(false)
  }

  const moveLayer = (fromZIndex, toZIndex) => {
    if (fromZIndex === toZIndex) return

    // Масив шарів завжди лишається відсортованим знизу вгору (див. utils/layerOrder).
    const updatedImages = moveLayerToZIndex(images, fromZIndex, toZIndex)

    if (updatedImages === images) return

    skipNextHistoryEntryRef.current = true
    setImages(updatedImages)
    setIsSaved(false)
  }

  const handleLayerDragStart = (e, zIndex) => {
    pushImagesUndoSnapshot()
    setDraggedLayerIndex(zIndex)
    e.dataTransfer.effectAllowed = 'move'
  }

  const handleLayerDragOver = (e, zIndex) => {
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    if (draggedLayerIndex === null || draggedLayerIndex === zIndex) return
    
    moveLayer(draggedLayerIndex, zIndex)
    setDraggedLayerIndex(zIndex)
  }

  const handleLayerDragEnd = () => {
    setDraggedLayerIndex(null)
  }

  const handleZoomOut = () => {
    setCanvasZoom(prevZoom => Math.max(0.25, Number((prevZoom - 0.1).toFixed(2))))
  }

  const handleZoomIn = () => {
    setCanvasZoom(prevZoom => Math.min(2, Number((prevZoom + 0.1).toFixed(2))))
  }

  const handleZoomReset = () => {
    setCanvasZoom(1)
  }

  const handleToggleLayerVisibility = (layerId) => {
    const layer = images.find(img => img.id === layerId)
    const nextVisible = layer?.visible === false

    setImages(prev => prev.map(img => {
      if (img.id !== layerId) {
        return img
      }

      return {
        ...img,
        visible: nextVisible
      }
    }))

    if (!nextVisible && selectedImageId === layerId) {
      setSelectedImageId(null)
      setEditingTextId(null)
    }

    setIsSaved(false)
  }

  const handleToggleLayerLock = (layerId) => {
    setImages(prev => prev.map(img => (
      img.id === layerId
        ? { ...img, locked: !img.locked }
        : img
    )))

    if (selectedImageId === layerId) {
      setEditingTextId(null)
      setDraggingImageId(null)
      setResizingImageId(null)
    }

    setIsSaved(false)
  }

  const handleDrop = event => {
    event.preventDefault()
    handleFiles(event.dataTransfer.files)
  }

  const handleDragOver = event => {
    event.preventDefault()
  }

  const handleFileInputChange = event => {
    handleFiles(event.target.files)
  }

  return {
    code, setCode, images, setImages, draggedLayerIndex, setDraggedLayerIndex, selectedImageId,
    setSelectedImageId, copiedLayer, canvasZoom, draggingImageId, setDraggingImageId,
    editingTextId, setEditingTextId, resizingImageId, setResizingImageId, resizeHandle,
    setResizeHandle, cssCode, setCssCode, sceneBackground, setSceneBackground, sceneBorderStyle,
    setSceneBorderStyle, sceneBorderColor, setSceneBorderColor, isSaved, setIsSaved,
    screenFormat, setScreenFormat, totalCreativeSize, previewRef, skipNextHistoryEntryRef,
    restoreEditorProjectState, createUniqueElementId, handleAddText, handleAddTextLayers, pushImagesUndoSnapshot,
    handleCopySelectedLayer, handlePasteCopiedLayer, handleUndoImagesChange,
    handleLayerDragStart, handleLayerDragOver, handleLayerDragEnd, handleZoomOut, handleZoomIn,
    handleZoomReset, handleToggleLayerVisibility, handleToggleLayerLock, handleDrop,
    handleDragOver, handleFileInputChange
  }
}
