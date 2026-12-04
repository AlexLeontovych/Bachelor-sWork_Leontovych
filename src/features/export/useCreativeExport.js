import GIF from 'gif.js'
import gifWorkerUrl from 'gif.js/dist/gif.worker.js?url'
import { DEFAULT_CODE } from '../../components/shared/utils/constants'
import { createSandboxSession, inlineLayerImages, toSandboxLayers } from '../../lib/creativeSandbox'
import { buildCreativeHtml } from '../../lib/creativeExport/html'
import { hydrateLayerAssets } from '../../services/assetService'

/** Експорт креативу в HTML, MP4 і GIF та відкриття попереднього перегляду. */
export const useCreativeExport = ({
  images, screenFormat, code, cssCode, getExportCanvasDimensions, sceneBackground,
  sceneBorderStyle, sceneBorderColor, setStudioNoticeModal, setShowDocumentMenu, currentProject,
  resetTimeline, compileCode, navigateToView
}) => {
  // Функція для конвертації blob URL в base64
  const blobToBase64 = (blobUrlOrBlob) => {
    return new Promise((resolve, reject) => {
      if (typeof blobUrlOrBlob === 'string' && blobUrlOrBlob.startsWith('data:')) {
        resolve(blobUrlOrBlob)
        return
      }

      // Якщо це вже Blob об'єкт, використовуємо його напрямую
      if (blobUrlOrBlob instanceof Blob) {
        const reader = new FileReader()
        reader.onloadend = () => resolve(reader.result)
        reader.onerror = reject
        reader.readAsDataURL(blobUrlOrBlob)
      } else {
        // Якщо це URL рядок, завантажуємо через fetch
        fetch(blobUrlOrBlob)
          .then(res => res.blob())
          .then(blob => {
            const reader = new FileReader()
            reader.onloadend = () => resolve(reader.result)
            reader.onerror = reject
            reader.readAsDataURL(blob)
          })
          .catch(reject)
      }
    })
  }

  const downloadBlob = (blob, filename) => {
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  const getSupportedMp4RecorderOptions = () => {
    const supportedMimeType = [
      'video/mp4;codecs=avc1.42E01E',
      'video/mp4;codecs=h264',
      'video/mp4'
    ].find((candidateMimeType) => MediaRecorder.isTypeSupported(candidateMimeType))

    if (!supportedMimeType) {
      throw new Error('This browser cannot export MP4 video. Please use the latest Chrome or Microsoft Edge.')
    }

    return { mimeType: supportedMimeType }
  }

  // Кадр малює пісочниця: вона виставляє час анімації, рендерить сцену у свій
  // canvas і повертає знімок. Сигнатура лишилася попередньою, щоб не змінювати
  // чотири цикли експорту.
  const renderStageToCanvas = async (stage, canvas, dimensions, exportSettings = {}) => {
    await exportSettings.renderFrame(canvas)
  }

  // Код анімації та CSS проєкту недовірені (проєкт міг створити інший учасник),
  // тому сцена для експорту збирається в ізольованому iframe, а не в застосунку.
  const createExportScene = async (exportContext = {}) => {
    const exportImages = exportContext.images || images
    const exportScreenFormat = exportContext.screenFormat || screenFormat
    const exportCode = exportContext.code || code || DEFAULT_CODE
    const exportCssCode = 'cssCode' in exportContext ? (exportContext.cssCode || '') : cssCode
    const dimensions = getExportCanvasDimensions(exportScreenFormat)
    const layers = await inlineLayerImages(exportImages)
    const session = createSandboxSession({
      config: {
        mode: 'capture',
        width: dimensions.width,
        height: dimensions.height,
        background: exportContext.sceneBackground || sceneBackground,
        borderStyle: exportContext.sceneBorderStyle || sceneBorderStyle,
        borderColor: exportContext.sceneBorderColor || sceneBorderColor,
        code: exportCode,
        cssCode: exportCssCode,
        layers: toSandboxLayers(layers)
      }
    })
    let requestedTime = 0
    let duration = 0.1

    try {
      duration = Math.max(0.1, await session.ready)
    } catch (error) {
      session.dispose()
      throw error
    }

    return {
      ...exportContext,
      dimensions,
      duration,
      // Об'єкти нижче повторюють той мінімум інтерфейсу, яким користуються цикли експорту.
      stage: { remove: () => session.dispose() },
      timeline: {
        time: (nextTime) => {
          requestedTime = nextTime
        },
        kill: () => {}
      },
      renderFrame: async (canvas) => {
        const context = canvas.getContext('2d')

        if (!context) {
          throw new Error('Canvas rendering is not supported in this browser.')
        }

        const bitmap = await session.captureFrame(requestedTime)

        context.clearRect(0, 0, dimensions.width, dimensions.height)
        context.drawImage(bitmap, 0, 0, dimensions.width, dimensions.height)
        bitmap.close()
      }
    }
  }

  const handleExportMp4 = async () => {
    if (images.length === 0) {
      setStudioNoticeModal({
        title: 'Nothing to export yet',
        message: 'Add an image or text layer before exporting this creative.',
        tone: 'warning'
      })
      setShowDocumentMenu(false)
      return
    }

    if (typeof MediaRecorder === 'undefined') {
      setStudioNoticeModal({
        title: 'MP4 export unavailable',
        message: 'This browser does not support MediaRecorder video export.',
        tone: 'warning'
      })
      setShowDocumentMenu(false)
      return
    }

    let exportScene = null

    try {
      setShowDocumentMenu(false)
      exportScene = await createExportScene()
      const { dimensions, stage, timeline, duration } = exportScene
      const fps = 30
      const frameDelay = 1000 / fps
      const canvas = document.createElement('canvas')
      canvas.width = dimensions.width
      canvas.height = dimensions.height

      const stream = canvas.captureStream(fps)
      const recorderOptions = getSupportedMp4RecorderOptions()
      const recorder = new MediaRecorder(stream, recorderOptions)
      const chunks = []

      recorder.ondataavailable = (event) => {
        if (event.data?.size) {
          chunks.push(event.data)
        }
      }

      const recordingFinished = new Promise((resolve, reject) => {
        recorder.onstop = resolve
        recorder.onerror = () => reject(new Error('Video recorder failed while exporting.'))
      })

      timeline.time(0, false)
      await renderStageToCanvas(stage, canvas, dimensions, exportScene)
      stream.getVideoTracks()[0]?.requestFrame?.()
      recorder.start(100)

      for (let time = 0; time <= duration; time += 1 / fps) {
        timeline.time(Math.min(time, duration), false)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        await renderStageToCanvas(stage, canvas, dimensions, exportScene)
        stream.getVideoTracks()[0]?.requestFrame?.()
        await new Promise((resolve) => setTimeout(resolve, frameDelay))
      }

      recorder.requestData?.()
      recorder.stop()
      await recordingFinished
      stream.getTracks().forEach((track) => track.stop())
      timeline.kill()

      const mp4Blob = new Blob(chunks, { type: recorderOptions.mimeType })

      if (mp4Blob.size === 0) {
        throw new Error('MP4 export produced an empty video file.')
      }

      downloadBlob(mp4Blob, `${currentProject?.name || 'creative'}.mp4`)
    } catch (error) {
      console.error('MP4 export error:', error)
      setStudioNoticeModal({
        title: 'MP4 export failed',
        message: error instanceof Error ? error.message : 'Unable to export this creative as MP4.',
        tone: 'danger'
      })
    } finally {
      exportScene?.stage?.remove()
      exportScene?.timeline?.kill()
    }
  }

  const handleExportGif = async () => {
    if (images.length === 0) {
      setStudioNoticeModal({
        title: 'Nothing to export yet',
        message: 'Add an image or text layer before exporting this creative.',
        tone: 'warning'
      })
      setShowDocumentMenu(false)
      return
    }

    let exportScene = null

    try {
      setShowDocumentMenu(false)
      exportScene = await createExportScene()
      const { dimensions, stage, timeline, duration } = exportScene
      const fps = 12
      const canvas = document.createElement('canvas')
      canvas.width = dimensions.width
      canvas.height = dimensions.height
      const gif = new GIF({
        workers: 2,
        quality: 12,
        width: dimensions.width,
        height: dimensions.height,
        workerScript: gifWorkerUrl
      })

      for (let time = 0; time <= duration; time += 1 / fps) {
        timeline.time(Math.min(time, duration), false)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        await renderStageToCanvas(stage, canvas, dimensions, exportScene)
        gif.addFrame(canvas, { copy: true, delay: 1000 / fps })
      }

      const gifBlob = await new Promise((resolve, reject) => {
        gif.on('finished', resolve)
        gif.on('abort', () => reject(new Error('GIF export was cancelled.')))
        gif.render()
      })

      timeline.kill()
      downloadBlob(gifBlob, `${currentProject?.name || 'creative'}.gif`)
    } catch (error) {
      console.error('GIF export error:', error)
      setStudioNoticeModal({
        title: 'GIF export failed',
        message: error instanceof Error ? error.message : 'Unable to export this creative as GIF.',
        tone: 'danger'
      })
    } finally {
      exportScene?.stage?.remove()
      exportScene?.timeline?.kill()
    }
  }

  // Функция для генерации HTML контента
  const generateHTMLContent = (imagesWithBase64) => {
    const dimensions = getExportCanvasDimensions(screenFormat)

    return buildCreativeHtml({
      name: currentProject?.name || 'Creative',
      width: dimensions.width,
      height: dimensions.height,
      background: sceneBackground,
      borderStyle: sceneBorderStyle,
      borderColor: sceneBorderColor,
      cssCode,
      code: code || DEFAULT_CODE,
      layers: imagesWithBase64
    })
  }

  const handleExport = async () => {
    if (images.length === 0) {
      setStudioNoticeModal({
        title: 'Nothing to export yet',
        message: 'Add an image or text layer before exporting this creative.',
        tone: 'warning'
      })
      setShowDocumentMenu(false)
      return
    }

    try {
      // Конвертуємо зображення в base64 (текстові елементи пропускаємо)
      const imagesWithBase64 = await Promise.all(
        images.map(async (img) => {
          if (img.type === 'text') {
            return img // Текстові елементи не потребують конвертації
          }
          const base64 = await blobToBase64(img.url)
          return {
            ...img,
            base64: base64
          }
        })
      )

      // Експорт як HTML файл
      const htmlContent = generateHTMLContent(imagesWithBase64)
      
      // Створюємо blob і завантажуємо файл
      const blob = new Blob([htmlContent], { type: 'text/html' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${currentProject?.name || 'creative'}.html`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)

      setShowDocumentMenu(false)
    } catch (error) {
      console.error('Помилка експорту:', error)
      setStudioNoticeModal({
        title: 'Export failed',
        message: error instanceof Error ? error.message : 'Unable to export this creative. Please try again.',
        tone: 'danger'
      })
    }
  }

  const createPreview = (format) => {
    if (images.length === 0) {
      setStudioNoticeModal({
        title: 'Nothing to preview yet',
        message: 'Add an image or text layer before opening the preview.',
        tone: 'warning'
      })
      setShowDocumentMenu(false)
      return
    }

    setShowDocumentMenu(false)
    resetTimeline()
    compileCode(true)
  }

  const handleLandscapePreview = () => {
    createPreview('landscape')
  }

  const handlePortraitPreview = () => {
    createPreview('portrait')
  }

  const handleExternalPreview = () => {
    if (images.length === 0) {
      setStudioNoticeModal({
        title: 'Nothing to preview yet',
        message: 'Add an image or text layer before opening the preview.',
        tone: 'warning'
      })
      setShowDocumentMenu(false)
      return
    }

    if (!currentProject?.id) {
      setStudioNoticeModal({
        title: 'Preview unavailable',
        message: 'Save or open a project before launching the external preview.',
        tone: 'warning'
      })
      setShowDocumentMenu(false)
      return
    }

    setShowDocumentMenu(false)
    navigateToView('preview', { projectId: currentProject.id, format: screenFormat, from: 'editor' })
  }

  // Функція для превью проєкту зі списку
  const handleProjectPreview = (project, format, source = 'projects') => {
    if (!project.images || project.images.length === 0) {
      setStudioNoticeModal({
        title: 'Nothing to preview yet',
        message: 'This project does not have any layers to preview.',
        tone: 'warning'
      })
      return
    }

    navigateToView('preview', { projectId: project.id, format, from: source })
  }

  // Функція для експорту проєкту зі списку
  const handleProjectExport = async (project, exportFormat = 'html') => {
    if (!project.images || project.images.length === 0) {
      setStudioNoticeModal({
        title: 'Nothing to export yet',
        message: 'This project does not have any layers to export.',
        tone: 'warning'
      })
      return
    }

    try {
      const normalizedExportFormat = String(exportFormat || 'html').toLowerCase()
      const projectScreenFormat = project.screenFormat || project.screen_format || 'landscape'
      const projectExportContext = {
        images: project.images,
        code: project.code || DEFAULT_CODE,
        cssCode: project.cssCode || '',
        screenFormat: projectScreenFormat,
        sceneBackground: project.sceneBackground || '#ffffff',
        sceneBorderStyle: project.sceneBorderStyle || 'none',
        sceneBorderColor: project.sceneBorderColor || '#000000'
      }
      
      // У списку шари містять лише шлях у Storage — файли довантажуються перед експортом.
      const exportLayers = await hydrateLayerAssets(project.images)
      const imagesWithBase64 = await Promise.all(
        exportLayers.map(async (img) => {
          if (img.type === 'text') {
            return img
          }
          if (img.base64) {
            return { ...img, base64: img.base64 }
          }
          if (img.url) {
            try {
              const response = await fetch(img.url)
              const blob = await response.blob()
              const base64 = await blobToBase64(blob)
              return { ...img, base64 }
            } catch (err) {
              console.error('Error converting image:', err)
              return img
            }
          }
          return img
        })
      )

      if (normalizedExportFormat === 'gif') {
        let exportScene = null

        try {
          exportScene = await createExportScene({
            ...projectExportContext,
            images: imagesWithBase64
          })
          const { dimensions, stage, timeline, duration } = exportScene
          const fps = 12
          const canvas = document.createElement('canvas')
          canvas.width = dimensions.width
          canvas.height = dimensions.height
          const gif = new GIF({
            workers: 2,
            quality: 12,
            width: dimensions.width,
            height: dimensions.height,
            workerScript: gifWorkerUrl
          })

          for (let time = 0; time <= duration; time += 1 / fps) {
            timeline.time(Math.min(time, duration), false)
            await new Promise((resolve) => requestAnimationFrame(resolve))
            await renderStageToCanvas(stage, canvas, dimensions, exportScene)
            gif.addFrame(canvas, { copy: true, delay: 1000 / fps })
          }

          const gifBlob = await new Promise((resolve, reject) => {
            gif.on('finished', resolve)
            gif.on('abort', () => reject(new Error('GIF export was cancelled.')))
            gif.render()
          })

          timeline.kill()
          downloadBlob(gifBlob, `${project.name || 'creative'}.gif`)
          return
        } finally {
          exportScene?.stage?.remove()
          exportScene?.timeline?.kill()
        }
      }

      if (normalizedExportFormat === 'mp4') {
        if (typeof MediaRecorder === 'undefined') {
          setStudioNoticeModal({
            title: 'MP4 export unavailable',
            message: 'This browser does not support MediaRecorder video export.',
            tone: 'warning'
          })
          return
        }

        let exportScene = null

        try {
          exportScene = await createExportScene({
            ...projectExportContext,
            images: imagesWithBase64
          })
          const { dimensions, stage, timeline, duration } = exportScene
          const fps = 30
          const frameDelay = 1000 / fps
          const canvas = document.createElement('canvas')
          canvas.width = dimensions.width
          canvas.height = dimensions.height

          const stream = canvas.captureStream(fps)
          const recorderOptions = getSupportedMp4RecorderOptions()
          const recorder = new MediaRecorder(stream, recorderOptions)
          const chunks = []

          recorder.ondataavailable = (event) => {
            if (event.data?.size) {
              chunks.push(event.data)
            }
          }

          const recordingFinished = new Promise((resolve, reject) => {
            recorder.onstop = resolve
            recorder.onerror = () => reject(new Error('Video recorder failed while exporting.'))
          })

          timeline.time(0, false)
          await renderStageToCanvas(stage, canvas, dimensions, exportScene)
          stream.getVideoTracks()[0]?.requestFrame?.()
          recorder.start(100)

          for (let time = 0; time <= duration; time += 1 / fps) {
            timeline.time(Math.min(time, duration), false)
            await new Promise((resolve) => requestAnimationFrame(resolve))
            await renderStageToCanvas(stage, canvas, dimensions, exportScene)
            stream.getVideoTracks()[0]?.requestFrame?.()
            await new Promise((resolve) => setTimeout(resolve, frameDelay))
          }

          recorder.requestData?.()
          recorder.stop()
          await recordingFinished
          stream.getTracks().forEach((track) => track.stop())
          timeline.kill()

          const mp4Blob = new Blob(chunks, { type: recorderOptions.mimeType })

          if (mp4Blob.size === 0) {
            throw new Error('MP4 export produced an empty video file.')
          }

          downloadBlob(mp4Blob, `${project.name || 'creative'}.mp4`)
          return
        } finally {
          exportScene?.stage?.remove()
          exportScene?.timeline?.kill()
        }
      }

      const htmlContent = generateProjectHTMLContent(imagesWithBase64, project, projectScreenFormat)
      
      const blob = new Blob([htmlContent], { type: 'text/html' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${project.name || 'creative'}.html`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    } catch (error) {
      console.error('Помилка експорту:', error)
      setStudioNoticeModal({
        title: 'Export failed',
        message: error instanceof Error ? error.message : 'Unable to export this project. Please try again.',
        tone: 'danger'
      })
    }
  }

  // Функція для генерації HTML контенту проєкту
  const generateProjectHTMLContent = (imagesWithBase64, project, format) => {
    const dimensions = getExportCanvasDimensions(format)

    return buildCreativeHtml({
      name: project.name || 'Creative',
      width: dimensions.width,
      height: dimensions.height,
      background: project.sceneBackground || '#ffffff',
      borderStyle: project.sceneBorderStyle || 'none',
      borderColor: project.sceneBorderColor || '#000000',
      cssCode: project.cssCode || '',
      code: project.code || DEFAULT_CODE,
      layers: imagesWithBase64
    })
  }

  return {
    handleExportMp4, handleExportGif, handleExport, handleLandscapePreview,
    handlePortraitPreview, handleExternalPreview, handleProjectPreview, handleProjectExport
  }
}
