/*
 * Код, що виконується ВСЕРЕДИНІ ізольованого iframe (sandbox="allow-scripts").
 *
 * Файл підключається як текст (?raw) і вбудовується в srcdoc, тому він не
 * проходить через збирач: тут лише звичайний JavaScript без import/export.
 *
 * Сюди передається користувацький код анімації та CSS проєкту. Вони можуть
 * належати іншому учаснику простору, тому вважаються недовіреними: iframe має
 * непрозоре походження і не бачить ані localStorage застосунку, ані його DOM,
 * а CSP документа забороняє будь-які мережеві запити.
 *
 * Протокол обміну з батьківським вікном описано в session.ts.
 */
(function () {
  'use strict'

  var CHANNEL = 'creative-sandbox'
  var config = JSON.parse(document.getElementById('creative-config').textContent)
  var gsap = window.gsap
  var stage = null
  var timeline = null
  var looping = false
  var completed = false
  var lastSentTime = -1
  var captureCanvas = null

  function send(type, payload, transfer) {
    var message = { channel: CHANNEL, token: config.token, type: type }
    var key

    for (key in payload || {}) {
      message[key] = payload[key]
    }

    window.parent.postMessage(message, '*', transfer || [])
  }

  function reportError(error) {
    send('error', { message: error && error.message ? String(error.message) : 'Unable to run the creative.' })
  }

  function px(value) {
    return value + 'px'
  }

  function assign(style, values) {
    var key

    for (key in values) {
      style[key] = values[key]
    }
  }

  // Шари будуються через DOM API (textContent, style), а не через HTML-рядок,
  // тому назви й тексти шарів не можуть «вирватися» в розмітку.
  function buildStage() {
    stage = document.createElement('div')
    stage.id = 'preview-canvas'
    stage.className = 'preview-container'
    assign(stage.style, {
      position: 'relative',
      width: px(config.width),
      height: px(config.height),
      overflow: 'hidden',
      backgroundColor: config.background,
      border: config.borderStyle !== 'none' ? '1px ' + config.borderStyle + ' ' + config.borderColor : 'none',
      boxSizing: 'border-box'
    })

    config.layers.forEach(function (layer, index) {
      var isText = layer.type === 'text'
      var element = document.createElement(isText ? 'div' : 'img')

      element.id = layer.elementId
      element.className = isText ? 'preview-text' : 'preview-image'
      element.dataset.imageIndex = String(index)

      assign(element.style, {
        position: 'absolute',
        display: 'block',
        zIndex: String(layer.zIndex),
        left: px(layer.x || 0),
        top: px(layer.y || 0),
        opacity: String(layer.opacity === undefined || layer.opacity === null ? 1 : layer.opacity),
        transform: layer.rotation ? 'rotate(' + layer.rotation + 'deg)' : 'none',
        transformOrigin: 'center center'
      })

      if (isText) {
        element.textContent = layer.text || 'New text'
        assign(element.style, {
          width: layer.width ? px(layer.width) : 'auto',
          whiteSpace: 'pre-wrap',
          wordWrap: 'break-word',
          fontSize: px(layer.fontSize || 16),
          fontFamily: layer.fontFamily || 'Arial',
          color: layer.color || '#000000',
          fontWeight: layer.fontWeight || 'normal',
          textAlign: layer.textAlign || 'left'
        })
      } else {
        element.alt = layer.name || 'Layer'
        element.src = layer.src || ''
        assign(element.style, {
          objectFit: 'contain',
          userSelect: 'none',
          width: layer.width ? px(layer.width) : 'auto',
          height: layer.height ? px(layer.height) : 'auto',
          maxWidth: px(config.width),
          maxHeight: px(config.height)
        })
      }

      // Прихований шар лишається в DOM, щоб індекси та селектори анімації не зсувалися.
      if (layer.visible === false) {
        element.style.display = 'none'
      }

      stage.appendChild(element)
    })

    document.body.appendChild(stage)
  }

  function waitForImages() {
    var images = Array.prototype.slice.call(stage.querySelectorAll('img'))

    return Promise.all(images.map(function (image) {
      return new Promise(function (resolve) {
        if (image.complete) {
          resolve()
          return
        }

        image.addEventListener('load', resolve, { once: true })
        image.addEventListener('error', resolve, { once: true })
      })
    }))
  }

  function applyLoopMode(isLooping) {
    timeline.repeat(isLooping ? -1 : 0)

    if (isLooping) {
      return
    }

    timeline.getChildren(true, true, true).forEach(function (animation) {
      animation.repeat(0)
    })
  }

  function createTimeline(paused) {
    var body = 'const timeline = gsap.timeline(' + (paused ? '{ paused: true }' : '') + ')\n' +
      'timeline' + config.code + '\n' +
      'return timeline'
    var factory = new Function('gsap', 'images', 'container', body)
    var created = factory(gsap, [], stage)

    if (!created || typeof created.play !== 'function') {
      throw new Error('Animation timeline was not created.')
    }

    return created
  }

  function sendState(force) {
    if (!timeline) {
      return
    }

    var duration = timeline.duration()
    var time = Math.min(timeline.time(), duration)
    var reachedEnd = duration > 0 && time >= duration - 0.03

    if (!looping && (completed || reachedEnd)) {
      if (!completed || force) {
        completed = true
        timeline.pause(duration, false)
        send('state', { time: duration, duration: duration, playing: false })
      }

      return
    }

    if (force || Math.abs(time - lastSentTime) >= 0.04 || time === 0 || time === duration) {
      lastSentTime = time
      send('state', { time: time, duration: duration, playing: !timeline.paused() && time < duration })
    }
  }

  function startPreview() {
    timeline = createTimeline(false)
    applyLoopMode(looping)
    timeline.eventCallback('onComplete', function () {
      if (looping) {
        return
      }

      completed = true
      applyLoopMode(false)
      timeline.pause(timeline.duration(), false)
      send('state', { time: timeline.duration(), duration: timeline.duration(), playing: false })
    })
    timeline.play(0)
    send('ready', { duration: timeline.duration() })
    gsap.ticker.add(function () {
      sendState(false)
    })
  }

  function startCapture() {
    timeline = createTimeline(true)
    timeline.pause(0)
    applyLoopMode(false)
    captureCanvas = document.createElement('canvas')
    captureCanvas.width = config.width
    captureCanvas.height = config.height
    send('ready', { duration: timeline.duration() })
  }

  function parseTransformOrigin(transformOrigin, width, height) {
    var parts = transformOrigin.split(' ')
    var resolve = function (value, size) {
      if (!value) {
        return size / 2
      }

      if (value.slice(-1) === '%') {
        return (parseFloat(value) / 100) * size
      }

      return isFinite(parseFloat(value)) ? parseFloat(value) : size / 2
    }

    return { x: resolve(parts[0], width), y: resolve(parts[1], height) }
  }

  function drawText(context, element, computedStyle, width) {
    var fontSize = parseFloat(computedStyle.fontSize) || 16
    var lineHeight = parseFloat(computedStyle.lineHeight) || fontSize * 1.2
    var textAlign = computedStyle.textAlign || 'left'
    var textX = textAlign === 'center' ? width / 2 : textAlign === 'right' ? width : 0

    context.fillStyle = computedStyle.color || '#000000'
    context.font = (computedStyle.fontWeight || '400') + ' ' + fontSize + 'px ' + (computedStyle.fontFamily || 'Arial')
    context.textAlign = textAlign
    context.textBaseline = 'top'

    ;(element.textContent || '').split('\n').forEach(function (line, index) {
      context.fillText(line, textX, index * lineHeight)
    })
  }

  // Кадр малюється вручну за обчисленими стилями елементів: так само, як це
  // робив експорт до винесення в пісочницю.
  function drawFrame() {
    var context = captureCanvas.getContext('2d')

    context.clearRect(0, 0, config.width, config.height)
    context.fillStyle = config.background
    context.fillRect(0, 0, config.width, config.height)

    Array.prototype.slice.call(stage.children)
      .sort(function (left, right) {
        return (parseInt(getComputedStyle(left).zIndex, 10) || 0) - (parseInt(getComputedStyle(right).zIndex, 10) || 0)
      })
      .forEach(function (element) {
        var computedStyle = getComputedStyle(element)

        if (computedStyle.display === 'none') {
          return
        }

        var width = element.offsetWidth || parseFloat(computedStyle.width) || 0
        var height = element.offsetHeight || parseFloat(computedStyle.height) || 0

        if (width <= 0 || height <= 0) {
          return
        }

        var opacity = parseFloat(computedStyle.opacity)
        var hasTransform = computedStyle.transform && computedStyle.transform !== 'none'
        var origin = parseTransformOrigin(computedStyle.transformOrigin, width, height)

        context.save()
        context.globalAlpha = isFinite(opacity) ? opacity : 1
        context.translate(parseFloat(computedStyle.left) || 0, parseFloat(computedStyle.top) || 0)
        context.translate(origin.x, origin.y)

        if (hasTransform) {
          var matrix = new DOMMatrix(computedStyle.transform)
          context.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e, matrix.f)
        }

        context.translate(-origin.x, -origin.y)

        if (element.tagName.toLowerCase() === 'img') {
          context.drawImage(element, 0, 0, width, height)
        } else {
          drawText(context, element, computedStyle, width)
        }

        context.restore()
      })

    if (config.borderStyle !== 'none') {
      context.strokeStyle = config.borderColor
      context.lineWidth = 1
      context.strokeRect(0.5, 0.5, config.width - 1, config.height - 1)
    }
  }

  function captureFrame(requestId, time) {
    var duration = timeline.duration()

    timeline.time(Math.min(Math.max(Number(time) || 0, 0), duration), false)
    drawFrame()

    createImageBitmap(captureCanvas).then(function (bitmap) {
      send('frame', { requestId: requestId, bitmap: bitmap }, [bitmap])
    }).catch(function (error) {
      send('frame', { requestId: requestId, error: error && error.message ? String(error.message) : 'Frame capture failed.' })
    })
  }

  var commands = {
    toggle: function () {
      var duration = timeline.duration()

      if (timeline.time() >= duration || (timeline.paused() && completed)) {
        completed = false
        timeline.restart()
      } else if (timeline.paused()) {
        timeline.play()
      } else {
        timeline.pause()
      }

      sendState(true)
    },

    rate: function (value) {
      var rate = Number(value)

      if (isFinite(rate) && rate > 0) {
        timeline.timeScale(rate)
      }
    },

    loop: function (value) {
      looping = Boolean(value)

      if (looping) {
        completed = false
      }

      applyLoopMode(looping)

      if (looping && timeline.time() >= timeline.duration()) {
        timeline.restart()
      } else if (!looping && timeline.time() >= timeline.duration()) {
        completed = true
        timeline.pause(timeline.duration(), false)
      }

      sendState(true)
    },

    seek: function (value) {
      var duration = timeline.duration()
      var time = Math.min(Math.max(Number(value) || 0, 0), duration)

      timeline.time(time, false)
      completed = time >= duration - 0.03 && !looping
      sendState(true)
    },

    capture: function (value, requestId) {
      captureFrame(requestId, value)
    }
  }

  window.addEventListener('message', function (event) {
    var data = event.data

    if (event.source !== window.parent || !data || data.channel !== CHANNEL || data.token !== config.token) {
      return
    }

    if (data.type !== 'command' || !timeline || typeof commands[data.name] !== 'function') {
      return
    }

    try {
      commands[data.name](data.value, data.requestId)
    } catch (error) {
      reportError(error)
    }
  })

  window.addEventListener('error', function (event) {
    reportError(event.error || { message: event.message })
  })

  try {
    buildStage()

    if (config.layers.length === 0) {
      send('ready', { duration: 0 })
      return
    }

    waitForImages().then(function () {
      if (config.mode === 'capture') {
        startCapture()
      } else {
        startPreview()
      }
    }).catch(reportError)
  } catch (error) {
    reportError(error)
  }
})()
