import { describe, expect, it } from 'vitest'
import {
  buildPexelsSearchUrl,
  buildPixabaySearchUrl,
  buildStockFileUrl,
  coverCrop,
  isStockFileUrl,
  isStockProvider,
  mapPexelsPhoto,
  mapPixabayPhoto,
  orientationForBox,
  sanitizeStockQuery,
  stockCacheKey
} from '../stockPhotos'

const pexelsPhoto = (overrides: Record<string, unknown> = {}) => ({
  id: 2014422,
  width: 3024,
  height: 2016,
  url: 'https://www.pexels.com/photo/brown-rocks-during-golden-hour-2014422/',
  photographer: 'Joey Farina',
  photographer_url: 'https://www.pexels.com/@joey',
  avg_color: '#978E82',
  src: { original: 'https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg' },
  alt: 'Brown Rocks During Golden Hour',
  ...overrides
})

const pixabayHit = (overrides: Record<string, unknown> = {}) => ({
  id: 195893,
  pageURL: 'https://pixabay.com/photos/blossom-bloom-flower-195893/',
  type: 'photo',
  tags: 'blossom, bloom, flower',
  previewURL: 'https://cdn.pixabay.com/photo/2013/10/15/09/12/flower-195893_150.jpg',
  webformatURL: 'https://pixabay.com/get/35bbf209e13e39d2_640.jpg',
  largeImageURL: 'https://pixabay.com/get/ed6a99fd0a76647_1280.jpg',
  imageWidth: 4000,
  imageHeight: 2250,
  user_id: 48777,
  user: 'Josch13',
  ...overrides
})

describe('sanitizeStockQuery and stockCacheKey', () => {
  it('keeps one clean line of limited length', () => {
    expect(sanitizeStockQuery('  steel   water\nbottle\t desk ')).toBe('steel water bottle desk')
    expect(sanitizeStockQuery('x'.repeat(200))).toHaveLength(80)
    expect(sanitizeStockQuery(null)).toBe('')
    expect(sanitizeStockQuery(42)).toBe('42')
  })

  it('gives the same cache key to the same words written differently', () => {
    expect(stockCacheKey('  Coffee   CUP ')).toBe('coffee cup')
    expect(stockCacheKey('coffee cup')).toBe('coffee cup')
  })
})

describe('orientationForBox', () => {
  it('picks the orientation that loses the least when cropped', () => {
    expect(orientationForBox(1024, 600)).toBe('landscape')
    expect(orientationForBox(390, 884)).toBe('portrait')
    expect(orientationForBox(300, 320)).toBe('square')
  })
})

describe('providers', () => {
  it('knows the two libraries and nothing else', () => {
    expect(isStockProvider('pixabay')).toBe(true)
    expect(isStockProvider('pexels')).toBe(true)
    expect(isStockProvider('toString')).toBe(false)
    expect(isStockProvider(null)).toBe(false)
  })

  it('accepts file addresses only on the hosts of the library', () => {
    expect(isStockFileUrl('pixabay', 'https://pixabay.com/get/abc_1280.jpg')).toBe(true)
    expect(isStockFileUrl('pixabay', 'https://cdn.pixabay.com/photo/a_150.jpg')).toBe(true)
    expect(isStockFileUrl('pixabay', 'https://images.pexels.com/photos/1/a.jpeg')).toBe(false)
    expect(isStockFileUrl('pixabay', 'http://pixabay.com/get/abc.jpg')).toBe(false)
    expect(isStockFileUrl('pixabay', 'https://pixabay.com.evil.example/get/abc.jpg')).toBe(false)
    expect(isStockFileUrl('pexels', 'https://images.pexels.com/photos/1/a.jpeg')).toBe(true)
    expect(isStockFileUrl('pexels', 'not a url')).toBe(false)
  })
})

describe('Pixabay', () => {
  it('builds a search for safe photos only', () => {
    const url = new URL(buildPixabaySearchUrl({ apiKey: 'k', query: 'coffee & cake', orientation: 'portrait', perPage: 1, page: 9 }))
    expect(url.origin + url.pathname).toBe('https://pixabay.com/api/')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      key: 'k',
      q: 'coffee & cake',
      image_type: 'photo',
      orientation: 'vertical',
      safesearch: 'true',
      // бібліотека не приймає менше трьох результатів
      per_page: '3',
      page: '5'
    })
    expect(new URL(buildPixabaySearchUrl({ apiKey: 'k', query: 'x', orientation: 'square', perPage: 6, page: 1 })).searchParams.get('orientation')).toBe('all')
  })

  it('maps a hit of the library', () => {
    expect(mapPixabayPhoto(pixabayHit())).toEqual({
      provider: 'pixabay',
      externalId: '195893',
      width: 4000,
      height: 2250,
      alt: 'blossom, bloom, flower',
      author: 'Josch13',
      authorUrl: 'https://pixabay.com/users/Josch13-48777/',
      pageUrl: 'https://pixabay.com/photos/blossom-bloom-flower-195893/',
      thumbUrl: 'https://cdn.pixabay.com/photo/2013/10/15/09/12/flower-195893_150.jpg',
      previewUrl: 'https://pixabay.com/get/35bbf209e13e39d2_640.jpg',
      fileUrl: 'https://pixabay.com/get/ed6a99fd0a76647_1280.jpg',
      avgColor: null
    })
  })

  it('rejects hits that point outside the library', () => {
    expect(mapPixabayPhoto(pixabayHit({ largeImageURL: 'https://evil.example/a.jpg' }))).toBeNull()
    expect(mapPixabayPhoto(pixabayHit({ webformatURL: 'http://pixabay.com/get/a.jpg' }))).toBeNull()
    expect(mapPixabayPhoto(pixabayHit({ pageURL: 'javascript:alert(1)' }))).toBeNull()
    expect(mapPixabayPhoto(pixabayHit({ imageWidth: 0 }))).toBeNull()
    expect(mapPixabayPhoto(pixabayHit({ id: '' }))).toBeNull()
    expect(mapPixabayPhoto(null)).toBeNull()
  })

  it('tolerates a missing author', () => {
    expect(mapPixabayPhoto(pixabayHit({ user: ' ', tags: undefined }))).toMatchObject({ author: 'Unknown author', authorUrl: null, alt: '' })
    expect(mapPixabayPhoto(pixabayHit({ user: 'Ann Lee/x', user_id: 7 }))?.authorUrl).toBe('https://pixabay.com/users/Ann%20Lee%2Fx-7/')
  })

  it('uses the file of the library as it is: the app crops it', () => {
    expect(buildStockFileUrl({ provider: 'pixabay', fileUrl: 'https://pixabay.com/get/abc_1280.jpg' }, 512, 600)).toBe('https://pixabay.com/get/abc_1280.jpg')
  })
})

describe('Pexels', () => {
  it('encodes the query and clamps paging', () => {
    const url = new URL(buildPexelsSearchUrl({ query: 'coffee & cake', orientation: 'portrait', perPage: 50, page: 0 }))
    expect(url.origin + url.pathname).toBe('https://api.pexels.com/v1/search')
    expect(Object.fromEntries(url.searchParams)).toEqual({ query: 'coffee & cake', orientation: 'portrait', per_page: '8', page: '1' })
  })

  it('maps a photo of the library', () => {
    expect(mapPexelsPhoto(pexelsPhoto())).toEqual({
      provider: 'pexels',
      externalId: '2014422',
      width: 3024,
      height: 2016,
      alt: 'Brown Rocks During Golden Hour',
      author: 'Joey Farina',
      authorUrl: 'https://www.pexels.com/@joey',
      pageUrl: 'https://www.pexels.com/photo/brown-rocks-during-golden-hour-2014422/',
      thumbUrl: 'https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&h=160',
      previewUrl: 'https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg?auto=compress&cs=tinysrgb&h=650&w=940',
      fileUrl: 'https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg',
      avgColor: '#978e82'
    })
  })

  it('drops the query string of the file address', () => {
    expect(mapPexelsPhoto(pexelsPhoto({ src: { original: 'https://images.pexels.com/photos/1/a.jpeg?w=9999&x=1' } }))?.fileUrl).toBe('https://images.pexels.com/photos/1/a.jpeg')
  })

  it('rejects records that point outside the library', () => {
    expect(mapPexelsPhoto(pexelsPhoto({ src: { original: 'https://evil.example/photo.jpeg' } }))).toBeNull()
    expect(mapPexelsPhoto(pexelsPhoto({ src: { original: 'http://images.pexels.com/photos/1/a.jpeg' } }))).toBeNull()
    expect(mapPexelsPhoto(pexelsPhoto({ url: 'javascript:alert(1)' }))).toBeNull()
    expect(mapPexelsPhoto(pexelsPhoto({ width: 0 }))).toBeNull()
    expect(mapPexelsPhoto(pexelsPhoto({ id: null }))).toBeNull()
  })

  it('tolerates missing optional fields', () => {
    const photo = mapPexelsPhoto(pexelsPhoto({ photographer: ' ', photographer_url: 'https://elsewhere.example/@joey', avg_color: 'grey', alt: undefined }))
    expect(photo).toMatchObject({ author: 'Unknown author', authorUrl: null, avgColor: null, alt: '' })
  })

  it('asks the library to crop the photo to the layer box', () => {
    const url = new URL(buildStockFileUrl({ provider: 'pexels', fileUrl: 'https://images.pexels.com/photos/1/a.jpeg' }, 512.4, 600))
    expect(url.origin + url.pathname).toBe('https://images.pexels.com/photos/1/a.jpeg')
    expect(Object.fromEntries(url.searchParams)).toEqual({ auto: 'compress', cs: 'tinysrgb', fit: 'crop', w: '512', h: '600' })
  })
})

describe('buildStockFileUrl', () => {
  it('refuses addresses outside the library and unknown libraries', () => {
    expect(() => buildStockFileUrl({ provider: 'pexels', fileUrl: 'https://evil.example/a.jpeg' }, 100, 100)).toThrow()
    expect(() => buildStockFileUrl({ provider: 'pixabay', fileUrl: 'https://images.pexels.com/photos/1/a.jpeg' }, 100, 100)).toThrow()
    expect(() => buildStockFileUrl({ provider: 'other' as never, fileUrl: 'https://pixabay.com/get/a.jpg' }, 100, 100)).toThrow()
  })
})

describe('coverCrop', () => {
  it('cuts the sides of a photo that is wider than the box', () => {
    expect(coverCrop(1280, 853, 512, 600)).toEqual({ sx: 276, sy: 0, sw: 728, sh: 853 })
  })

  it('cuts the top and bottom of a photo that is taller than the box', () => {
    expect(coverCrop(853, 1280, 1024, 600)).toEqual({ sx: 0, sy: 390, sw: 853, sh: 500 })
  })

  it('takes the whole photo when the proportions match', () => {
    expect(coverCrop(1280, 750, 1024, 600)).toEqual({ sx: 0, sy: 0, sw: 1280, sh: 750 })
  })
})
