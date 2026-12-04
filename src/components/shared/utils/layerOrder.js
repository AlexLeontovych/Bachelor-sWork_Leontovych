/**
 * Порядок шарів редактора.
 *
 * Інваріант: масив шарів завжди відсортований від нижнього шару до верхнього,
 * а zIndex дорівнює позиції в масиві. Полотно, список шарів, превʼю та експорт
 * покладаються на цей порядок, тому індекс елемента в масиві збігається з його
 * data-image-index у DOM.
 *
 * Раніше після перетягування шарів масив зберігався у зворотному порядку, і
 * анімація та перейменування потрапляли не в той шар (знахідка аудиту M-15).
 */

/**
 * Сортує шари за zIndex і перенумеровує їх від 0.
 *
 * @param {Array<object>} layers
 * @returns {Array<object>} новий масив; вхідний не змінюється
 *
 * @example
 * setImages(normalizeLayerOrder(restoredImages))
 */
export const normalizeLayerOrder = (layers) => (
  layers
    .map((layer, position) => ({ layer, position }))
    .sort((left, right) => (
      ((left.layer.zIndex ?? left.position) - (right.layer.zIndex ?? right.position)) ||
      (left.position - right.position)
    ))
    .map(({ layer }, index) => (layer.zIndex === index ? layer : { ...layer, zIndex: index }))
)

/**
 * Переміщує шар на місце іншого шару. Обидва шари задаються своїм zIndex —
 * так їх ідентифікує список шарів.
 *
 * @param {Array<object>} layers
 * @param {number} fromZIndex zIndex шару, який перетягують
 * @param {number} toZIndex zIndex шару, на місце якого його ставлять
 * @returns {Array<object>} нормалізований масив або вхідний, якщо переміщення неможливе
 *
 * @example
 * setImages(moveLayerToZIndex(images, draggedZIndex, targetZIndex))
 */
export const moveLayerToZIndex = (layers, fromZIndex, toZIndex) => {
  if (fromZIndex === toZIndex) {
    return layers
  }

  const ordered = normalizeLayerOrder(layers)
  const fromIndex = layers.findIndex((layer) => layer.zIndex === fromZIndex)
  const toIndex = layers.findIndex((layer) => layer.zIndex === toZIndex)

  if (fromIndex === -1 || toIndex === -1) {
    return layers
  }

  const fromPosition = ordered.findIndex((layer) => layer.id === layers[fromIndex].id)
  const toPosition = ordered.findIndex((layer) => layer.id === layers[toIndex].id)
  const reordered = [...ordered]
  const [moved] = reordered.splice(fromPosition, 1)

  reordered.splice(toPosition, 0, moved)

  return reordered.map((layer, index) => ({ ...layer, zIndex: index }))
}

/**
 * Додає шари поверх наявних.
 *
 * @param {Array<object>} layers
 * @param {Array<object>} newLayers
 * @returns {Array<object>}
 *
 * @example
 * setImages((previous) => appendLayers(previous, [newTextLayer]))
 */
export const appendLayers = (layers, newLayers) => {
  const ordered = normalizeLayerOrder(layers)

  return [
    ...ordered,
    ...newLayers.map((layer, index) => ({ ...layer, zIndex: ordered.length + index }))
  ]
}
