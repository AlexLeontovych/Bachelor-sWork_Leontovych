import { describe, expect, it } from 'vitest'
import {
  EMPTY_SEGMENT_DRAFT,
  buildPersonalizationVariables,
  buildVariantEntranceCode,
  describeAgeRange,
  describeSegmentProfile,
  groupVariantsBySegment,
  languageForLocale,
  nextVariantLabels,
  parseInterests,
  segmentDraftToValues,
  summarizeCoverage,
  summarizeSegment,
  toSegmentDraft,
  validateSegmentDraft,
  type AudienceSegment,
  type CreativeVariant
} from '../campaignModel'

const segment = (patch: Partial<AudienceSegment> = {}): AudienceSegment => ({
  id: 's1',
  name: 'Students',
  description: 'Spend the whole day on campus',
  ageMin: 18,
  ageMax: 24,
  locale: 'uk-UA',
  interests: ['study', 'coffee'],
  painPoints: 'Warm water by noon',
  preferredTone: 'Playful',
  ...patch
})

const variant = (patch: Partial<CreativeVariant> = {}): CreativeVariant => ({
  id: 'v1',
  briefId: 'b1',
  segmentId: 's1',
  projectId: null,
  generationJobId: null,
  label: 'Students 1',
  headline: 'Cold all day',
  bodyText: 'Keeps water cold for 24 hours',
  callToAction: 'Get yours',
  status: 'draft',
  createdAt: '2026-11-30T10:00:00Z',
  ...patch
})

describe('segment draft', () => {
  it('accepts a segment with only a name', () => {
    expect(validateSegmentDraft({ ...EMPTY_SEGMENT_DRAFT, name: 'Parents' })).toBeNull()
  })

  it('rejects a missing name and bad ages', () => {
    expect(validateSegmentDraft(EMPTY_SEGMENT_DRAFT)).toBe('Give the segment a name.')
    expect(validateSegmentDraft({ ...EMPTY_SEGMENT_DRAFT, name: 'A', ageMin: '12' })).toMatch(/13 to 100/)
    expect(validateSegmentDraft({ ...EMPTY_SEGMENT_DRAFT, name: 'A', ageMax: '18.5' })).toMatch(/13 to 100/)
    expect(validateSegmentDraft({ ...EMPTY_SEGMENT_DRAFT, name: 'A', ageMin: '40', ageMax: '20' })).toMatch(/upper age/)
  })

  it('converts a draft to stored values and back', () => {
    const values = segmentDraftToValues({
      name: '  Students ',
      description: ' ',
      ageMin: '18',
      ageMax: '',
      locale: 'uk-UA',
      interests: 'study, Coffee, coffee',
      painPoints: 'Warm water',
      preferredTone: ''
    })
    expect(values).toEqual({
      name: 'Students',
      description: null,
      ageMin: 18,
      ageMax: null,
      locale: 'uk-UA',
      interests: ['study', 'Coffee'],
      painPoints: 'Warm water',
      preferredTone: null
    })
    expect(toSegmentDraft(segment({ ageMax: null, description: null }))).toMatchObject({ ageMin: '18', ageMax: '', description: '', interests: 'study, coffee' })
  })
})

describe('parseInterests', () => {
  it('splits, trims and removes duplicates regardless of case', () => {
    expect(parseInterests('Coffee, study;  coffee\nRunning')).toEqual(['Coffee', 'study', 'Running'])
    expect(parseInterests(' , ,')).toEqual([])
  })

  it('caps the count and the length of an interest', () => {
    const many = Array.from({ length: 30 }, (_, index) => `interest ${index}`).join(',')
    expect(parseInterests(many)).toHaveLength(12)
    expect(parseInterests('x'.repeat(80))[0]).toHaveLength(40)
  })
})

describe('segment descriptions', () => {
  it('describes age ranges', () => {
    expect(describeAgeRange(18, 24)).toBe('18–24')
    expect(describeAgeRange(30, 30)).toBe('30')
    expect(describeAgeRange(45, null)).toBe('45+')
    expect(describeAgeRange(null, 17)).toBe('up to 17')
    expect(describeAgeRange(null, null)).toBeNull()
  })

  it('maps locales to the language of the copy', () => {
    expect(languageForLocale('uk-UA')).toBe('Ukrainian')
    expect(languageForLocale('en-GB')).toBe('English')
    expect(languageForLocale('pl')).toBe('Polish')
    expect(languageForLocale('ja-JP')).toBe('Ukrainian')
    expect(languageForLocale(null)).toBe('Ukrainian')
  })

  it('summarizes a segment for lists', () => {
    expect(summarizeSegment(segment())).toBe('18–24 · Ukrainian · study, coffee')
    expect(summarizeSegment(segment({ ageMin: null, ageMax: null, locale: null, interests: [] }))).toBe('No profile details yet')
  })

  it('writes the profile for the prompt and skips empty fields', () => {
    expect(describeSegmentProfile(segment())).toBe(
      'Who they are: Spend the whole day on campus\nAge range used for targeting: 18–24\nInterests: study, coffee\nWhat bothers them: Warm water by noon'
    )
    expect(describeSegmentProfile(segment({ description: null, ageMin: null, ageMax: null, interests: [], painPoints: ' ' }))).toBe(
      'No details beyond the segment name.'
    )
  })
})

describe('buildPersonalizationVariables', () => {
  const campaign = { name: 'Spring sale', objective: 'conversion' as const, productName: 'AquaSteel bottle', productDescription: 'Steel bottle' }
  const brief = { keyMessage: '20% off until Sunday', callToAction: 'Shop now', mandatoryElements: null, restrictions: null, variantsRequested: 3 }

  it('fills every variable the template expects', () => {
    const variables = buildPersonalizationVariables({ campaign, brief, segment: segment() })
    expect(Object.keys(variables).sort()).toEqual([
      'call_to_action', 'key_message', 'language', 'mandatory_elements', 'objective', 'product_description',
      'product_name', 'restrictions', 'segment_name', 'segment_profile', 'tone', 'variants_count'
    ])
    expect(Object.values(variables).every((value) => String(value).trim().length > 0)).toBe(true)
    expect(variables).toMatchObject({
      product_name: 'AquaSteel bottle',
      objective: 'conversion — get the reader to buy or sign up now',
      call_to_action: 'Shop now',
      mandatory_elements: 'nothing specific',
      restrictions: 'none',
      segment_name: 'Students',
      tone: 'Playful',
      language: 'Ukrainian',
      variants_count: 3
    })
  })

  it('falls back to the campaign name, default tone and language', () => {
    const variables = buildPersonalizationVariables({
      campaign: { ...campaign, productName: ' ', productDescription: null },
      brief: { ...brief, callToAction: '', variantsRequested: 50 },
      segment: segment({ preferredTone: null, locale: null })
    })
    expect(variables).toMatchObject({
      product_name: 'Spring sale',
      product_description: 'not specified',
      call_to_action: 'choose a fitting one',
      tone: 'Friendly',
      language: 'Ukrainian',
      variants_count: 10
    })
  })

  it('keeps long texts within the gateway limits', () => {
    const variables = buildPersonalizationVariables({
      campaign: { ...campaign, productDescription: 'x'.repeat(9000) },
      brief: { ...brief, keyMessage: 'y'.repeat(9000) },
      segment: segment({ description: 'z'.repeat(9000) })
    })
    const total = Object.values(variables).reduce<number>((sum, value) => sum + String(value).length, 0)
    expect(total).toBeLessThan(12000)
    expect(Object.values(variables).every((value) => String(value).length <= 4000)).toBe(true)
  })
})

describe('variants', () => {
  it('numbers new labels after the existing ones of the segment', () => {
    expect(nextVariantLabels('Students', 2, [])).toEqual(['Students 1', 'Students 2'])
    expect(nextVariantLabels('Students', 2, ['Students 1', 'Students 4', 'Parents 9', 'Students draft'])).toEqual(['Students 5', 'Students 6'])
    expect(nextVariantLabels('C++ (pro)', 1, ['C++ (pro) 2'])).toEqual(['C++ (pro) 3'])
    expect(nextVariantLabels('  ', 1, [])).toEqual(['Variant 1'])
  })

  it('groups variants by the segments of the campaign', () => {
    const segments = [segment(), segment({ id: 's2', name: 'Parents' })]
    const variants = [variant(), variant({ id: 'v2', segmentId: 's2' }), variant({ id: 'v3', segmentId: null }), variant({ id: 'v4', segmentId: 'gone' })]
    const { groups, unassigned } = groupVariantsBySegment(segments, variants)

    expect(groups.map((group) => [group.segment.name, group.variants.map((item) => item.id)])).toEqual([['Students', ['v1']], ['Parents', ['v2']]])
    expect(unassigned.map((item) => item.id)).toEqual(['v3', 'v4'])
  })

  it('counts segments with variants and with an approved variant', () => {
    const segments = [segment(), segment({ id: 's2', name: 'Parents' }), segment({ id: 's3', name: 'Athletes' })]
    const variants = [variant({ status: 'approved' }), variant({ id: 'v2', segmentId: 's2', status: 'rejected' })]
    expect(summarizeCoverage(segments, variants)).toEqual({ segments: 3, withVariants: 2, withApproved: 1 })
    expect(summarizeCoverage([], variants)).toEqual({ segments: 0, withVariants: 0, withApproved: 0 })
  })

  it('writes an entrance animation for the layers of a variant', () => {
    expect(buildVariantEntranceCode([{ elementId: 'headline' }, { elementId: 'body' }, {}])).toBe(
      ".fromTo('#headline',{opacity:0,y:30},{opacity:1,y:0,duration:0.6})\n.fromTo('#body',{opacity:0,y:30},{opacity:1,y:0,duration:0.6},'-=0.3')\n"
    )
  })
})
