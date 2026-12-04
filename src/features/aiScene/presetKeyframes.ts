// Пресети анімації редактора у вигляді, який програє браузер без GSAP (Web Animations API).
// Потрібно лише для попереднього перегляду сцени у вікні: у проєкті анімацію виконує GSAP.
import { getTimelinePreset } from '../../components/editors/TimelineEditor/timelinePresets'
import type { TimelinePresetId } from '../../components/editors/TimelineEditor/timelineTypes'

type PresetVars = Record<string, string | number | boolean>

/** Типова крива GSAP (power1.out) і дві іменовані криві, які вживають пресети. */
const DEFAULT_EASING = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)'
const EASINGS: Record<string, string> = {
  'back.out(1.7)': 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  'bounce.out':
    'linear(0, 0.004, 0.016, 0.035, 0.063, 0.098, 0.141 13.6%, 0.25, 0.391, 0.563, 0.765, 1, 0.891 40.9%, 0.848, 0.813, 0.785, 0.766, 0.754, 0.75, 0.754, 0.766, 0.785, 0.813, 0.848, 0.891 68.2%, 1 72.7%, 0.973, 0.953, 0.941, 0.938, 0.941, 0.953, 0.973, 1, 0.988, 0.984, 0.988, 1)'
}

const numberOf = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)

const transformOf = (vars: PresetVars): string => {
  const scale = numberOf(vars.scale, 1)
  return `translate(${numberOf(vars.x, 0)}px, ${numberOf(vars.y, 0)}px) rotate(${numberOf(vars.rotation, 0)}deg) scale(${numberOf(vars.scaleX, scale)}, ${scale})`
}

export interface WebAnimationPreset {
  keyframes: Array<{ opacity: number; transform: string }>
  easing: string
  /** Запасна крива для браузерів без linear(). */
  fallbackEasing: string
  iterations: number
  direction: 'normal' | 'alternate'
}

/**
 * @example
 * const { keyframes, easing, iterations, direction } = toWebAnimation('pop')
 * node.animate(keyframes, { duration: 500, easing, iterations, direction, fill: 'both' })
 */
export const toWebAnimation = (presetId: TimelinePresetId): WebAnimationPreset => {
  const preset = getTimelinePreset(presetId)
  const easing = EASINGS[String(preset.toVars.ease)] ?? DEFAULT_EASING

  return {
    keyframes: [
      { opacity: numberOf(preset.fromVars.opacity, 1), transform: transformOf(preset.fromVars) },
      { opacity: numberOf(preset.toVars.opacity, 1), transform: transformOf(preset.toVars) }
    ],
    easing,
    fallbackEasing: easing.startsWith('linear(') ? DEFAULT_EASING : easing,
    iterations: numberOf(preset.toVars.repeat, 0) + 1,
    direction: preset.toVars.yoyo === true ? 'alternate' : 'normal'
  }
}
