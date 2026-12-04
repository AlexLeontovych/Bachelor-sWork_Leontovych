import { describe, expect, it } from 'vitest'
import { TIMELINE_PRESETS } from '../../../components/editors/TimelineEditor/timelinePresets'
import { toWebAnimation } from '../presetKeyframes'

describe('toWebAnimation', () => {
  it('turns an entrance preset into two keyframes', () => {
    expect(toWebAnimation('float')).toMatchObject({
      keyframes: [
        { opacity: 0, transform: 'translate(0px, 48px) rotate(0deg) scale(1, 1)' },
        { opacity: 1, transform: 'translate(0px, 0px) rotate(0deg) scale(1, 1)' }
      ],
      iterations: 1,
      direction: 'normal'
    })
  })

  it('scales one axis only when the preset says so', () => {
    expect(toWebAnimation('wipe').keyframes[0].transform).toBe('translate(-28px, 0px) rotate(0deg) scale(0.75, 1)')
  })

  it('repeats and reverses presets that pulse', () => {
    expect(toWebAnimation('heartbeat')).toMatchObject({ iterations: 2, direction: 'alternate' })
    expect(toWebAnimation('jiggle')).toMatchObject({ iterations: 4, direction: 'alternate' })
  })

  it('keeps a fallback curve for browsers without linear()', () => {
    const bounce = toWebAnimation('bounce')
    expect(bounce.easing.startsWith('linear(')).toBe(true)
    expect(bounce.fallbackEasing.startsWith('cubic-bezier(')).toBe(true)
    expect(toWebAnimation('pop').easing).toBe('cubic-bezier(0.34, 1.56, 0.64, 1)')
  })

  it('covers every preset of the editor', () => {
    TIMELINE_PRESETS.forEach((preset) => {
      const animation = toWebAnimation(preset.id)
      expect(animation.keyframes).toHaveLength(2)
      animation.keyframes.forEach((frame) => expect(frame.transform).not.toContain('NaN'))
    })
  })
})
