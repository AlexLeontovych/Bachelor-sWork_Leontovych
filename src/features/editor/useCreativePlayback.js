import { useState, useRef } from 'react'
import { DEFAULT_CODE } from '../../components/shared/utils/constants'
import { createSandboxSession, inlineLayerImages, toSandboxLayers } from '../../lib/creativeSandbox'

/** Компіляція коду анімації та програвання креативу в ізольованому iframe поверх полотна. */
export const useCreativePlayback = ({
  previewRef, screenFormat, images, sceneBackground, sceneBorderColor, cssCode, code, setCode,
  setIsSaved, setShowTimelineEditor
}) => {
  const [error, setError] = useState('')

  const [compiled, setCompiled] = useState(false)

  const timelineRef = useRef(null)

  const resetTimeline = () => {
    if (timelineRef.current && timelineRef.current.kill) {
      timelineRef.current.kill()
      timelineRef.current = null
    }
  }

  // Відтворення анімації «на сцені». Код і CSS проєкту недовірені (проєкт міг створити
  // інший учасник), тому вони виконуються не над елементами редактора, а в ізольованому
  // iframe, накладеному поверх полотна. Накладка зникає при першій дії користувача.
  const playCreativeOverCanvas = (codeToPlay) => {
    const canvasElement = previewRef.current

    if (!canvasElement) {
      return null
    }

    const dimensions = getExportCanvasDimensions(screenFormat)
    const frame = document.createElement('iframe')
    let session = null
    let isClosed = false

    const close = () => {
      if (isClosed) {
        return
      }

      isClosed = true
      document.removeEventListener('pointerdown', close, true)
      session?.dispose()
      frame.remove()
    }

    const fail = (message) => {
      setError(message)
      setCompiled(false)
      close()
    }

    frame.title = 'Animation preview'
    frame.setAttribute('aria-hidden', 'true')
    Object.assign(frame.style, {
      position: 'absolute',
      left: '0',
      top: '0',
      width: `${dimensions.width}px`,
      height: `${dimensions.height}px`,
      border: '0',
      zIndex: '10000',
      pointerEvents: 'none'
    })
    canvasElement.appendChild(frame)

    // Слухач додається після поточної події, інакше накладку закрив би той самий клік,
    // яким запущено відтворення.
    window.setTimeout(() => {
      if (!isClosed) {
        document.addEventListener('pointerdown', close, true)
      }
    }, 0)

    inlineLayerImages(images)
      .then((layers) => {
        if (isClosed) {
          return
        }

        session = createSandboxSession({
          iframe: frame,
          config: {
            mode: 'preview',
            width: dimensions.width,
            height: dimensions.height,
            background: sceneBackground,
            borderStyle: 'none',
            borderColor: sceneBorderColor,
            code: codeToPlay || DEFAULT_CODE,
            cssCode,
            layers: toSandboxLayers(layers)
          },
          onError: fail
        })
        session.ready.catch((error) => {
          if (!isClosed) {
            fail(error.message)
          }
        })
      })
      .catch((error) => fail(error.message))

    // resetTimeline() викликає kill() — цього достатньо, щоб прибрати накладку.
    return { kill: close }
  }

  const compileCode = (playOnScene = false, codeOverride = null) => {
    setError('')
    const codeToCompile = codeOverride ?? code

    // Якщо не потрібно програвати на сцені, просто валідуємо синтаксис без створення timeline
    if (!playOnScene) {
      try {
        // Перевіряємо тільки синтаксис коду, не створюючи timeline
        // Це запобігає застосуванню GSAP анімації до елементів на сцені
        const wrapperBody = `
          const timeline = gsap.timeline({ paused: true })
          timeline${codeToCompile}
          return timeline
        `
        
        // Просто перевіряємо, що функція може бути створена (синтаксис правильний)
        // Але НЕ викликаємо її, щоб не застосовувати анімацію до елементів
        new Function('gsap', 'images', 'container', wrapperBody)
        
        // Перевіряємо наявність елементів на сцені (тільки для інформації)
        if (previewRef.current) {
          const elements = previewRef.current.querySelectorAll('[data-image-index]')
          if (elements.length === 0 && images.length > 0) {
            setError('Images are not yet loaded in DOM. Try again after loading.')
            setCompiled(false)
            return
          }
        }
        
        setCompiled(true)
      } catch (err) {
        console.error(err)
        setError(err.message)
        setCompiled(false)
      }
      return
    }
    
    // Якщо потрібно програвати на сцені, створюємо і застосовуємо timeline
    resetTimeline()

    try {
      const wrapperBody = `
        const timeline = gsap.timeline()
        timeline${codeToCompile}
        return timeline
      `
      
      // Функція лише створюється — це перевірка синтаксису. Сам код тут не викликається:
      // він виконується в ізольованому iframe (див. playCreativeOverCanvas).
      new Function('gsap', 'images', 'container', wrapperBody)
      
      // Перевіряємо наявність елементів перед застосуванням анімації
      if (previewRef.current) {
        const elements = previewRef.current.querySelectorAll('[data-image-index]')
        if (elements.length === 0 && images.length > 0) {
          setError('Зображення ще не завантажені в DOM. Спробуйте знову після завантаження.')
          setCompiled(false)
          return
        }
      }
      
      timelineRef.current = playCreativeOverCanvas(codeToCompile)
      setCompiled(true)
    } catch (err) {
      console.error(err)
      setError(err.message)
      setCompiled(false)
    }
  }

  const handlePreview = () => {
    resetTimeline()
    compileCode(true)
  }

  // Попередній перегляд із конструктора лише програє згенерований код.
  // Код проєкту змінюється тільки після «Apply» (знахідка аудиту M-17).
  const handleTimelinePreview = (nextCode) => {
    resetTimeline()
    compileCode(true, nextCode)
  }

  const handleTimelineApply = (nextCode) => {
    setCode(nextCode)
    setIsSaved(false)
    compileCode(false, nextCode)
    setShowTimelineEditor(false)
  }

  const getExportCanvasDimensions = (exportScreenFormat = screenFormat) => ({
    width: exportScreenFormat === 'portrait' ? 390 : 1024,
    height: exportScreenFormat === 'portrait' ? 884 : 600
  })

  return {
    error, setError, setCompiled, resetTimeline, compileCode, handlePreview,
    handleTimelinePreview, handleTimelineApply, getExportCanvasDimensions
  }
}
