import { describe, expect, it } from 'vitest'
import {
  contrastRatio,
  describeBrandLimit,
  describeContrast,
  describeDocumentState,
  normalizeHex,
  toLayerFontWeight
} from '../brandKit'

describe('normalizeHex', () => {
  it('accepts short and long forms in any case', () => {
    expect(normalizeHex('#2F5BFF')).toBe('#2f5bff')
    expect(normalizeHex('2f5bff')).toBe('#2f5bff')
    expect(normalizeHex(' #2F5 ')).toBe('#22ff55')
  })

  it('rejects anything that is not a colour', () => {
    expect(normalizeHex('')).toBeNull()
    expect(normalizeHex('#12345')).toBeNull()
    expect(normalizeHex('blue')).toBeNull()
    expect(normalizeHex('#gggggg')).toBeNull()
  })
})

describe('contrast', () => {
  it('measures black on white as the maximum', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0)
    expect(contrastRatio('#ffffff', '#000')).toBeCloseTo(21, 0)
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1)
    expect(contrastRatio('nope', '#ffffff')).toBeNull()
  })

  it('grades the text colour against the background', () => {
    expect(describeContrast({ text: '#171a1f', background: '#ffffff' })?.level).toBe('good')
    expect(describeContrast({ text: '#8a8f98', background: '#ffffff' })?.level).toBe('large-only')
    expect(describeContrast({ text: '#d0d0d0', background: '#ffffff' })?.level).toBe('poor')
    expect(describeContrast({ text: '#171a1f' })).toBeNull()
  })
})

describe('describeBrandLimit', () => {
  it('allows a new brand below the limit', () => {
    expect(describeBrandLimit(1, 3)).toMatchObject({ canCreate: true, label: '1 of 3 brands on this plan' })
    expect(describeBrandLimit(0, 1)).toMatchObject({ canCreate: true, label: '0 of 1 brand on this plan' })
  })

  it('blocks a new brand at the limit', () => {
    expect(describeBrandLimit(3, 3).canCreate).toBe(false)
    expect(describeBrandLimit(4, 3).canCreate).toBe(false)
  })

  it('has no limit on plans without one', () => {
    expect(describeBrandLimit(12, null)).toMatchObject({ canCreate: true, label: '12 brands · no limit on this plan' })
  })
})

describe('describeDocumentState', () => {
  it('tells vector search from keyword search', () => {
    expect(describeDocumentState({ status: 'indexed', chunkCount: 4, embeddingModel: 'gemini-embedding-2' })).toEqual({ tone: 'ok', label: '4 fragments · search by meaning' })
    expect(describeDocumentState({ status: 'indexed', chunkCount: 1, embeddingModel: null })).toEqual({ tone: 'partial', label: '1 fragment · keyword search only' })
  })

  it('reports waiting and failed documents', () => {
    expect(describeDocumentState({ status: 'pending', chunkCount: 0, embeddingModel: null }).tone).toBe('waiting')
    expect(describeDocumentState({ status: 'failed', chunkCount: 0, embeddingModel: null, errorMessage: 'Indexing failed. Try again.' })).toEqual({ tone: 'error', label: 'Indexing failed. Try again.' })
  })
})

describe('toLayerFontWeight', () => {
  it('maps numeric weights to the two values the editor uses', () => {
    expect(toLayerFontWeight(400)).toBe('normal')
    expect(toLayerFontWeight(600)).toBe('bold')
    expect(toLayerFontWeight(undefined)).toBe('normal')
  })
})
