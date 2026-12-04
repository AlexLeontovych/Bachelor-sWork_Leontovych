import { useState, useEffect } from 'react'
import { revokeLayerObjectUrl } from '../../services/assetService'

/** Зміна окремого шару на полотні: властивості, перейменування, видалення, перетягування і зміна розміру. */
export const useLayerTransform = ({
  images, createUniqueElementId, setImages, previewRef, setIsSaved, selectedImageId,
  setSelectedImageId, editingTextId, setEditingTextId, setStudioNoticeModal, setDraggingImageId,
  pushImagesUndoSnapshot, canvasZoom, draggingImageId, screenFormat, skipNextHistoryEntryRef,
  setResizingImageId, setResizeHandle, resizingImageId, resizeHandle
}) => {
  const [editingLayerId, setEditingLayerId] = useState(null)

  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 })

  const [resizeStart, setResizeStart] = useState({ x: 0, y: 0, width: 0, height: 0 })

  const [layersWindowPosition, setLayersWindowPosition] = useState({ x: 50, y: 100 })

  const [draggingLayersWindow, setDraggingLayersWindow] = useState(false)

  const [layersWindowDragOffset, setLayersWindowDragOffset] = useState({ x: 0, y: 0 })

  // Обробники для переміщення вікна шарів
  useEffect(() => {
    if (draggingLayersWindow) {
      const handleMouseMove = (e) => {
        if (!draggingLayersWindow) return
        e.preventDefault()
        
        const newX = e.clientX - layersWindowDragOffset.x
        const newY = e.clientY - layersWindowDragOffset.y
        
        // Обмежуємо позицію межами вікна
        const maxX = window.innerWidth - 350
        const maxY = window.innerHeight - 100
        
        setLayersWindowPosition({
          x: Math.max(0, Math.min(maxX, newX)),
          y: Math.max(0, Math.min(maxY, newY))
        })
      }
      const handleMouseUp = () => {
        setDraggingLayersWindow(false)
        setLayersWindowDragOffset({ x: 0, y: 0 })
      }
      
      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
      
      return () => {
        document.removeEventListener('mousemove', handleMouseMove)
        document.removeEventListener('mouseup', handleMouseUp)
      }
    }
  }, [draggingLayersWindow, layersWindowDragOffset])

  const handleRenameLayer = (layerId, newName) => {
    if (!newName.trim()) return
    const layer = images.find(img => img.id === layerId)
    if (layer?.locked) return

    const trimmedName = newName.trim()
    const uniqueId = createUniqueElementId(trimmedName, new Set(), layerId)
    
    setImages(prev => prev.map(img => {
      if (img.id === layerId) {
        const updated = { ...img, name: trimmedName, id: uniqueId, elementId: uniqueId, trackingId: uniqueId }
        // Оновлюємо ID елемента в DOM
        setTimeout(() => {
          if (previewRef.current) {
            const element = previewRef.current.querySelector(`[data-image-index="${prev.indexOf(img)}"]`)
            if (element) {
              element.id = uniqueId
            }
          }
        }, 0)
        setIsSaved(false) // Позначаємо проєкт як незбережений при перейменуванні шару
        return updated
      }
      return img
    }))
    setEditingLayerId(null)
    
    // Оновлюємо selectedImageId якщо перейменували вибраний елемент
    if (selectedImageId === layerId) {
      setSelectedImageId(uniqueId)
    }
  }

  const handleUpdateImageProperty = (imageId, property, value) => {
    setImages(prev => prev.map(img => {
      if (img.id === imageId) {
        if (img.locked) {
          return img
        }

        const nextValue = property === 'elementId'
          ? createUniqueElementId(value, new Set(), imageId)
          : value
        const updated = { ...img, [property]: nextValue }
        // Якщо оновлюється elementId, оновлюємо також trackingId і ID в DOM
        if (property === 'elementId') {
          updated.trackingId = nextValue
          // Оновлюємо ID елемента в DOM (для зображень і тексту)
          setTimeout(() => {
            if (previewRef.current) {
              const element = previewRef.current.querySelector(`[id="${img.elementId || img.id}"]`)
              if (element) {
                element.id = nextValue
              }
            }
          }, 0)
        }
        // Якщо оновлюємо текст, знімаємо режим редагування
        if (property === 'text' && editingTextId === imageId) {
          setEditingTextId(null)
        }
        setIsSaved(false) // Позначаємо проєкт як незбережений при зміні властивостей
        return updated
      }
      return img
    }))
  }

  const deleteLayerById = (layerId) => {
    const image = images.find(img => img.id === layerId)
    const isSharedBlobUrl = image?.url?.startsWith('blob:') && images.some(img => img.id !== layerId && img.url === image.url)
    if (image?.url?.startsWith('blob:') && !isSharedBlobUrl) {
      revokeLayerObjectUrl(image.url)
    }
    setImages(prev => prev.filter(img => img.id !== layerId))
    if (selectedImageId === layerId) {
      setSelectedImageId(null)
    }
    setIsSaved(false)
  }

  const handleDeleteLayer = (layerId) => {
    const layer = images.find(img => img.id === layerId)

    setStudioNoticeModal({
      title: 'Delete layer?',
      message: `This will remove "${layer?.name || 'this layer'}" from the current scene.`,
      tone: 'danger',
      confirmLabel: 'Delete layer',
      cancelLabel: 'Cancel',
      onConfirm: () => deleteLayerById(layerId)
    })
  }

  const handleLayersWindowDragStart = (e) => {
    if (e.target.closest('.layers-window-close') || e.target.closest('.layers-window-filter') || e.target.closest('.layers-window-item')) {
      return
    }
    setDraggingLayersWindow(true)
    const rect = e.currentTarget.closest('.layers-window').getBoundingClientRect()
    setLayersWindowDragOffset({
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    })
    e.preventDefault()
  }

  const handleImageDragStart = (e, imageId) => {
    e.preventDefault()
    e.stopPropagation()
    const image = images.find(img => img.id === imageId)
    if (!image || image.locked || image.visible === false) {
      return
    }

    setSelectedImageId(imageId)
    setDraggingImageId(imageId)
    pushImagesUndoSnapshot()
    if (image && previewRef.current) {
      const canvasRect = previewRef.current.getBoundingClientRect()
      const layerRect = e.currentTarget.getBoundingClientRect()
      setDragOffset({
        x: (e.clientX - canvasRect.left) / canvasZoom - (image.x || 0),
        y: (e.clientY - canvasRect.top) / canvasZoom - (image.y || 0),
        width: layerRect.width / canvasZoom,
        height: layerRect.height / canvasZoom
      })
    }
  }

  const handleImageDrag = (e) => {
    if (!draggingImageId || !previewRef.current) return
    
    e.preventDefault()
    e.stopPropagation()
    const canvasRect = previewRef.current.getBoundingClientRect()
    const canvasDimensions = screenFormat === 'portrait' 
      ? { width: 390, height: 884 }
      : { width: 1024, height: 600 }
    const maxX = Math.max(0, canvasDimensions.width - (dragOffset.width || 0))
    const maxY = Math.max(0, canvasDimensions.height - (dragOffset.height || 0))
    const newX = Math.max(0, Math.min(maxX, (e.clientX - canvasRect.left) / canvasZoom - dragOffset.x))
    const newY = Math.max(0, Math.min(maxY, (e.clientY - canvasRect.top) / canvasZoom - dragOffset.y))
    
    skipNextHistoryEntryRef.current = true
    setImages(prev => prev.map(img => 
      img.id === draggingImageId ? { ...img, x: newX, y: newY } : img
    ))
    setIsSaved(false) // Позначаємо проєкт як незбережений при переміщенні елементів
  }

  const handleImageDragEnd = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setDraggingImageId(null)
    setDragOffset({ x: 0, y: 0 })
  }

  const handleScaleImage = (scale) => {
    if (!selectedImageId) return
    
    const image = images.find(img => img.id === selectedImageId)
    if (!image || image.locked || image.visible === false) return
    
    const img = new Image()
    img.src = image.url
    img.onload = () => {
      const naturalWidth = img.naturalWidth
      const naturalHeight = img.naturalHeight
      
      // Якщо розміри не задані, використовуємо природні розміри
      const currentWidth = image.width || naturalWidth
      const currentHeight = image.height || naturalHeight
      
      const newWidth = Math.max(10, Math.round(currentWidth * scale))
      const newHeight = Math.max(10, Math.round(currentHeight * scale))
      
      setImages(prev => prev.map(img => 
        img.id === selectedImageId ? { 
          ...img, 
          width: newWidth, 
          height: newHeight 
        } : img
      ))
      setIsSaved(false)
    }
    img.onerror = () => {
      // Якщо зображення не завантажилось, використовуємо поточні розміри
      const currentWidth = image.width || 100
      const currentHeight = image.height || 100
      
      const newWidth = Math.max(10, Math.round(currentWidth * scale))
      const newHeight = Math.max(10, Math.round(currentHeight * scale))
      
      setImages(prev => prev.map(img => 
        img.id === selectedImageId ? { 
          ...img, 
          width: newWidth, 
          height: newHeight 
        } : img
      ))
      setIsSaved(false)
    }
  }

  const handleResizeStart = (e, imageId, handle) => {
    e.preventDefault()
    e.stopPropagation()
    
    const image = images.find(img => img.id === imageId)
    if (!image || image.locked || image.visible === false) {
      return
    }

    setResizingImageId(imageId)
    setResizeHandle(handle)
    pushImagesUndoSnapshot()
    if (image) {
      const rect = e.currentTarget.getBoundingClientRect()
      const canvasRect = previewRef.current?.getBoundingClientRect()
      if (canvasRect) {
        setResizeStart({
          x: e.clientX,
          y: e.clientY,
          width: image.width || rect.width / canvasZoom,
          height: image.height || rect.height / canvasZoom,
          startX: image.x || 0,
          startY: image.y || 0
        })
      }
    }
  }

  const handleResize = (e) => {
    if (!resizingImageId || !resizeHandle || !previewRef.current) return
    
    e.preventDefault()
    e.stopPropagation()
    
    const deltaX = (e.clientX - resizeStart.x) / canvasZoom
    const deltaY = (e.clientY - resizeStart.y) / canvasZoom
    
    const image = images.find(img => img.id === resizingImageId)
    if (!image || image.locked || image.visible === false) return
    
    let newWidth = resizeStart.width
    let newHeight = resizeStart.height
    let newX = resizeStart.startX
    let newY = resizeStart.startY
    
    // Обробка зміни розміру по горизонталі
    if (resizeHandle.includes('e')) {
      newWidth = Math.max(10, resizeStart.width + deltaX)
    }
    if (resizeHandle.includes('w')) {
      const oldWidth = resizeStart.width
      newWidth = Math.max(10, resizeStart.width - deltaX)
      newX = resizeStart.startX + (oldWidth - newWidth)
    }
    
    // Обробка зміни розміру по вертикалі
    if (resizeHandle.includes('s')) {
      newHeight = Math.max(10, resizeStart.height + deltaY)
    }
    if (resizeHandle.includes('n')) {
      const oldHeight = resizeStart.height
      newHeight = Math.max(10, resizeStart.height - deltaY)
      newY = resizeStart.startY + (oldHeight - newHeight)
    }
    
    // Обмежуємо позицію межами канваса
    const canvasDimensions = screenFormat === 'portrait' 
      ? { width: 390, height: 884 }
      : { width: 1024, height: 600 }
    newX = Math.max(0, Math.min(canvasDimensions.width - newWidth, newX))
    newY = Math.max(0, Math.min(canvasDimensions.height - newHeight, newY))
    
    skipNextHistoryEntryRef.current = true
    setImages(prev => prev.map(img => 
      img.id === resizingImageId ? { 
        ...img, 
        width: Math.round(newWidth), 
        height: Math.round(newHeight),
        x: Math.round(newX),
        y: Math.round(newY)
      } : img
    ))
    setIsSaved(false) // Позначаємо проєкт як незбережений при зміні розміру елементів
  }

  const handleResizeEnd = (e) => {
    e.preventDefault()
    e.stopPropagation()
    setResizingImageId(null)
    setResizeHandle(null)
  }

  return {
    editingLayerId, setEditingLayerId, layersWindowPosition, draggingLayersWindow,
    handleRenameLayer, handleUpdateImageProperty, deleteLayerById, handleDeleteLayer,
    handleLayersWindowDragStart, handleImageDragStart, handleImageDrag, handleImageDragEnd,
    handleScaleImage, handleResizeStart, handleResize, handleResizeEnd
  }
}
