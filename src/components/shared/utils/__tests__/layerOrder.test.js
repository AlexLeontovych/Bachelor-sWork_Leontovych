import { describe, expect, it } from 'vitest'
import { appendLayers, moveLayerToZIndex, normalizeLayerOrder } from '../layerOrder'

const ids = (layers) => layers.map((layer) => layer.id)
const zIndexes = (layers) => layers.map((layer) => layer.zIndex)

describe('normalizeLayerOrder', () => {
  it('sorts a descending array from the bottom layer to the top one', () => {
    const layers = normalizeLayerOrder([
      { id: 'top', zIndex: 2 },
      { id: 'middle', zIndex: 1 },
      { id: 'bottom', zIndex: 0 }
    ])

    expect(ids(layers)).toEqual(['bottom', 'middle', 'top'])
    expect(zIndexes(layers)).toEqual([0, 1, 2])
  })

  it('closes gaps and keeps the relative order', () => {
    const layers = normalizeLayerOrder([
      { id: 'a', zIndex: 5 },
      { id: 'b', zIndex: 12 },
      { id: 'c', zIndex: 7 }
    ])

    expect(ids(layers)).toEqual(['a', 'c', 'b'])
    expect(zIndexes(layers)).toEqual([0, 1, 2])
  })

  it('keeps array order for layers with equal or missing zIndex', () => {
    const layers = normalizeLayerOrder([{ id: 'first' }, { id: 'second' }, { id: 'third', zIndex: 0 }])

    expect(ids(layers)).toEqual(['first', 'third', 'second'])
    expect(zIndexes(layers)).toEqual([0, 1, 2])
  })

  it('makes the array index equal to zIndex, which the canvas uses as data-image-index', () => {
    const layers = normalizeLayerOrder([
      { id: 'logo', zIndex: 3 },
      { id: 'background', zIndex: 0 },
      { id: 'title', zIndex: 1 }
    ])

    layers.forEach((layer, index) => {
      expect(layer.zIndex).toBe(index)
    })
  })

  it('does not mutate the input and reuses unchanged layers', () => {
    const bottom = { id: 'bottom', zIndex: 0 }
    const source = [{ id: 'top', zIndex: 4 }, bottom]
    const layers = normalizeLayerOrder(source)

    expect(source[0].zIndex).toBe(4)
    expect(layers[0]).toBe(bottom)
  })
})

describe('moveLayerToZIndex', () => {
  const layers = [
    { id: 'bottom', zIndex: 0 },
    { id: 'middle', zIndex: 1 },
    { id: 'top', zIndex: 2 }
  ]

  it('moves the top layer to the bottom', () => {
    const moved = moveLayerToZIndex(layers, 2, 0)

    expect(ids(moved)).toEqual(['top', 'bottom', 'middle'])
    expect(zIndexes(moved)).toEqual([0, 1, 2])
  })

  it('moves the bottom layer to the top', () => {
    const moved = moveLayerToZIndex(layers, 0, 2)

    expect(ids(moved)).toEqual(['middle', 'top', 'bottom'])
    expect(zIndexes(moved)).toEqual([0, 1, 2])
  })

  it('returns the same array when nothing moves or a layer is missing', () => {
    expect(moveLayerToZIndex(layers, 1, 1)).toBe(layers)
    expect(moveLayerToZIndex(layers, 9, 0)).toBe(layers)
  })

  it('repairs an array that was stored in descending order by older versions', () => {
    const legacy = [
      { id: 'top', zIndex: 2 },
      { id: 'middle', zIndex: 1 },
      { id: 'bottom', zIndex: 0 }
    ]
    const moved = moveLayerToZIndex(legacy, 0, 1)

    expect(ids(moved)).toEqual(['middle', 'bottom', 'top'])
    expect(zIndexes(moved)).toEqual([0, 1, 2])
  })
})

describe('appendLayers', () => {
  it('puts new layers on top without reversing existing ones', () => {
    const legacy = [
      { id: 'top', zIndex: 1 },
      { id: 'bottom', zIndex: 0 }
    ]
    const layers = appendLayers(legacy, [{ id: 'new-1' }, { id: 'new-2' }])

    expect(ids(layers)).toEqual(['bottom', 'top', 'new-1', 'new-2'])
    expect(zIndexes(layers)).toEqual([0, 1, 2, 3])
  })
})
