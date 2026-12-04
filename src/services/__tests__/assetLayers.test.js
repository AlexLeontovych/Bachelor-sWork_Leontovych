import { describe, expect, it, vi } from 'vitest'
import { buildAssetPath, createAssetStore, isImageLayer, toStoredLayer } from '../assetLayers'

const WORKSPACE = '11111111-1111-1111-1111-111111111111'

const createBlob = (content, type = 'image/png') => ({ content, type, size: content.length })

/** Сховище з підробленими залежностями: «файли» — це рядки, хеш — сам вміст. */
const createTestStore = (overrides = {}) => {
  const uploaded = new Map()
  const registered = []
  const deps = {
    loadBlob: vi.fn(async (source) => createBlob(source.replace(/^(blob|data):/, ''))),
    hashBlob: vi.fn(async (blob) => `hash-${blob.content}`),
    findAsset: vi.fn(async (workspaceId, sha256) => {
      const match = registered.find((asset) => asset.workspaceId === workspaceId && asset.sha256 === sha256)
      return match ? { storagePath: match.storagePath } : null
    }),
    uploadAsset: vi.fn(async (storagePath, blob) => {
      uploaded.set(storagePath, blob)
    }),
    registerAsset: vi.fn(async (asset) => {
      registered.push(asset)
    }),
    downloadAsset: vi.fn(async (storagePath) => createBlob(`downloaded:${storagePath}`)),
    createObjectUrl: vi.fn((blob) => `blob:object-url/${blob.content}`),
    ...overrides
  }

  return { store: createAssetStore(deps), deps, uploaded, registered }
}

const imageLayer = (overrides = {}) => ({
  id: 'logo',
  name: 'Logo',
  zIndex: 0,
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  elementId: 'logo',
  className: '',
  trackingId: 'logo',
  opacity: 1,
  rotation: 0,
  ...overrides
})

describe('buildAssetPath', () => {
  it('builds a content-addressed path inside the workspace folder', () => {
    expect(buildAssetPath(WORKSPACE, 'abc', 'image/png')).toBe(`${WORKSPACE}/abc.png`)
    expect(buildAssetPath(WORKSPACE, 'abc', 'image/jpeg')).toBe(`${WORKSPACE}/abc.jpg`)
    expect(buildAssetPath(WORKSPACE, 'abc', 'image/svg+xml')).toBe(`${WORKSPACE}/abc.svg`)
  })

  it('rejects types the bucket does not accept', () => {
    expect(() => buildAssetPath(WORKSPACE, 'abc', 'image/bmp')).toThrow(/not supported/)
    expect(() => buildAssetPath(WORKSPACE, 'abc', '')).toThrow(/not supported/)
  })
})

describe('toStoredLayer', () => {
  it('keeps only the asset path for image layers', () => {
    const stored = toStoredLayer(imageLayer({
      url: 'blob:local',
      base64: 'data:image/png;base64,AAAA',
      assetPath: `${WORKSPACE}/abc.png`,
      size: 1234,
      locked: 1
    }))

    expect(stored).not.toHaveProperty('url')
    expect(stored).not.toHaveProperty('base64')
    expect(stored).toMatchObject({ id: 'logo', assetPath: `${WORKSPACE}/abc.png`, size: 1234, visible: true, locked: true })
  })

  it('keeps text fields for text layers and adds no asset fields', () => {
    const stored = toStoredLayer({ id: 't', type: 'text', text: 'Hello', fontSize: 20, visible: false, zIndex: 1 })

    expect(stored).toMatchObject({ id: 't', type: 'text', text: 'Hello', fontSize: 20, visible: false, locked: false })
    expect(stored).not.toHaveProperty('assetPath')
  })

  it('treats a layer without a type as an image', () => {
    expect(isImageLayer({ id: 'legacy' })).toBe(true)
    expect(isImageLayer({ type: 'text' })).toBe(false)
  })
})

describe('persistLayers', () => {
  it('uploads a local image once and stores only its path', async () => {
    const { store, deps, uploaded, registered } = createTestStore()
    const [stored] = await store.persistLayers([imageLayer({ url: 'blob:pixels' })], WORKSPACE)
    const expectedPath = `${WORKSPACE}/hash-pixels.png`

    expect(stored.assetPath).toBe(expectedPath)
    expect(stored.size).toBe('pixels'.length)
    expect(stored).not.toHaveProperty('url')
    expect(uploaded.has(expectedPath)).toBe(true)
    expect(registered).toEqual([{ workspaceId: WORKSPACE, storagePath: expectedPath, sha256: 'hash-pixels', mimeType: 'image/png', sizeBytes: 6 }])
    expect(deps.uploadAsset).toHaveBeenCalledTimes(1)
  })

  it('does not upload a file that is already registered in the workspace', async () => {
    const { store, deps } = createTestStore()

    await store.persistLayers([imageLayer({ url: 'blob:pixels' })], WORKSPACE)
    const [stored] = await store.persistLayers([imageLayer({ id: 'copy', url: 'blob:pixels' })], WORKSPACE)

    expect(stored.assetPath).toBe(`${WORKSPACE}/hash-pixels.png`)
    expect(deps.uploadAsset).toHaveBeenCalledTimes(1)
    expect(deps.registerAsset).toHaveBeenCalledTimes(1)
  })

  it('passes the source of a stock photo to the asset record', async () => {
    const { store, registered } = createTestStore()
    const stockSource = { provider: 'pexels', externalId: '42', author: 'Ann Lee', pageUrl: 'https://www.pexels.com/photo/42/' }
    const [stored, plain] = await store.persistLayers([
      imageLayer({ id: 'photo', url: 'blob:stock', stockSource }),
      imageLayer({ id: 'upload', url: 'blob:upload' })
    ], WORKSPACE)

    expect(registered.find((asset) => asset.stockSource)).toMatchObject({ stockSource })
    expect(registered.filter((asset) => 'stockSource' in asset)).toHaveLength(1)
    // у шарі, що зберігається в базі, джерела немає: воно лежить у записі файла
    expect(stored).not.toHaveProperty('stockSource')
    expect(plain).not.toHaveProperty('stockSource')
  })

  it('uploads one image used by several layers only once', async () => {
    const { store, deps } = createTestStore()
    const stored = await store.persistLayers([
      imageLayer({ id: 'a', url: 'blob:same' }),
      imageLayer({ id: 'b', url: 'blob:same' })
    ], WORKSPACE)

    expect(stored.map((layer) => layer.assetPath)).toEqual([`${WORKSPACE}/hash-same.png`, `${WORKSPACE}/hash-same.png`])
    expect(deps.loadBlob).toHaveBeenCalledTimes(1)
    expect(deps.uploadAsset).toHaveBeenCalledTimes(1)
  })

  it('skips layers that already have an asset path', async () => {
    const { store, deps } = createTestStore()
    const [stored] = await store.persistLayers([imageLayer({ url: 'blob:cached', assetPath: `${WORKSPACE}/known.png` })], WORKSPACE)

    expect(stored.assetPath).toBe(`${WORKSPACE}/known.png`)
    expect(deps.loadBlob).not.toHaveBeenCalled()
  })

  it('migrates a legacy base64 layer', async () => {
    const { store, uploaded } = createTestStore()
    const [stored] = await store.persistLayers([imageLayer({ url: 'data:legacy', base64: 'data:legacy' })], WORKSPACE)

    expect(stored.assetPath).toBe(`${WORKSPACE}/hash-legacy.png`)
    expect(stored).not.toHaveProperty('base64')
    expect(uploaded.size).toBe(1)
  })

  it('leaves text layers and empty image layers untouched', async () => {
    const { store, deps } = createTestStore()
    const stored = await store.persistLayers([
      { id: 't', type: 'text', text: 'Hi', zIndex: 0 },
      imageLayer({ id: 'empty', url: '' })
    ], WORKSPACE)

    expect(stored[0]).toMatchObject({ id: 't', text: 'Hi' })
    expect(stored[1].assetPath).toBeNull()
    expect(deps.uploadAsset).not.toHaveBeenCalled()
  })

  it('fails the whole save when an upload fails', async () => {
    const { store } = createTestStore({ uploadAsset: vi.fn(async () => { throw new Error('quota exceeded') }) })

    await expect(store.persistLayers([imageLayer({ url: 'blob:pixels' })], WORKSPACE)).rejects.toThrow('quota exceeded')
  })

  it('fails for an unsupported image type instead of storing a broken layer', async () => {
    const { store } = createTestStore({ loadBlob: vi.fn(async () => createBlob('bmp-data', 'image/bmp')) })

    await expect(store.persistLayers([imageLayer({ url: 'blob:bitmap' })], WORKSPACE)).rejects.toThrow(/not supported/)
  })

  it('requires a workspace', async () => {
    const { store } = createTestStore()

    await expect(store.persistLayers([imageLayer({ url: 'blob:pixels' })], null)).rejects.toThrow(/workspace/i)
  })
})

describe('hydrateLayers', () => {
  it('downloads a stored image and gives the layer an object URL', async () => {
    const { store, deps } = createTestStore()
    const [layer] = await store.hydrateLayers([imageLayer({ assetPath: `${WORKSPACE}/abc.png` })])

    expect(layer.url).toBe(`blob:object-url/downloaded:${WORKSPACE}/abc.png`)
    expect(deps.downloadAsset).toHaveBeenCalledWith(`${WORKSPACE}/abc.png`)
  })

  it('downloads each file once per session', async () => {
    const { store, deps } = createTestStore()
    const layers = [
      imageLayer({ id: 'a', assetPath: `${WORKSPACE}/abc.png` }),
      imageLayer({ id: 'b', assetPath: `${WORKSPACE}/abc.png` })
    ]

    await store.hydrateLayers(layers)
    await store.hydrateLayers(layers)

    expect(deps.downloadAsset).toHaveBeenCalledTimes(1)
  })

  it('reuses the local copy of a file uploaded in this session', async () => {
    const { store, deps } = createTestStore()
    const [stored] = await store.persistLayers([imageLayer({ url: 'blob:pixels' })], WORKSPACE)
    const [layer] = await store.hydrateLayers([stored])

    expect(layer.url).toBe('blob:pixels')
    expect(deps.downloadAsset).not.toHaveBeenCalled()
    expect(store.ownsObjectUrl('blob:pixels')).toBe(true)
  })

  it('leaves text layers, legacy layers and already displayed layers as they are', async () => {
    const { store, deps } = createTestStore()
    const text = { id: 't', type: 'text', text: 'Hi' }
    const legacy = imageLayer({ id: 'legacy', base64: 'data:image/png;base64,AAAA' })
    const displayed = imageLayer({ id: 'shown', url: 'blob:shown', assetPath: `${WORKSPACE}/abc.png` })
    const result = await store.hydrateLayers([text, legacy, displayed])

    expect(result).toEqual([text, legacy, displayed])
    expect(deps.downloadAsset).not.toHaveBeenCalled()
  })

  it('returns an empty url for a file that cannot be loaded and retries next time', async () => {
    const downloadAsset = vi.fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(createBlob('second-try'))
    const { store } = createTestStore({ downloadAsset })
    const layers = [imageLayer({ assetPath: `${WORKSPACE}/abc.png` })]

    const [failed] = await store.hydrateLayers(layers)
    const [recovered] = await store.hydrateLayers(layers)

    expect(failed.url).toBe('')
    expect(recovered.url).toBe('blob:object-url/second-try')
  })

  it('marks downloaded object URLs as owned by the session cache', async () => {
    const { store } = createTestStore()
    const [layer] = await store.hydrateLayers([imageLayer({ assetPath: `${WORKSPACE}/abc.png` })])

    expect(store.ownsObjectUrl(layer.url)).toBe(true)
    expect(store.ownsObjectUrl('blob:someone-else')).toBe(false)
  })
})
