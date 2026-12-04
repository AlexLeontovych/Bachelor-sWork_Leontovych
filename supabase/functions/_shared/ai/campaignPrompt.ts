// Тексти про кампанію та сегмент, які потрапляють у промпти.
// Використовуються і застосунком (генерація під сегмент), і шлюзом (оцінка варіанта),
// тому генератор і суддя бачать сегмент описаним однаково.

export interface SegmentProfileInput {
  description: string | null
  ageMin: number | null
  ageMax: number | null
  interests: string[]
  painPoints: string | null
}

/** Мови, якими пишеться текст. Код зберігається в сегменті, назва йде в промпт. */
export const SEGMENT_LOCALES: Array<{ code: string; language: string }> = [
  { code: 'uk-UA', language: 'Ukrainian' },
  { code: 'en-US', language: 'English' },
  { code: 'pl-PL', language: 'Polish' },
  { code: 'de-DE', language: 'German' },
  { code: 'es-ES', language: 'Spanish' }
]

export const DEFAULT_LANGUAGE = 'Ukrainian'

export const OBJECTIVE_GOALS: Record<string, { label: string; goal: string }> = {
  awareness: { label: 'Awareness', goal: 'make people remember the product' },
  traffic: { label: 'Traffic', goal: 'get the reader to open the landing page' },
  conversion: { label: 'Conversion', goal: 'get the reader to buy or sign up now' },
  retention: { label: 'Retention', goal: 'bring existing customers back' }
}

/** Ціль кампанії одним рядком для промпту. */
export const describeObjective = (objective: string): string => {
  const entry = OBJECTIVE_GOALS[objective] ?? OBJECTIVE_GOALS.awareness
  return `${entry.label.toLowerCase()} — ${entry.goal}`
}

/** Мова тексту для локалі сегмента: спершу точний збіг, потім за кодом мови. */
export const languageForLocale = (locale: string | null | undefined): string => {
  if (!locale) return DEFAULT_LANGUAGE
  const exact = SEGMENT_LOCALES.find((item) => item.code === locale)
  if (exact) return exact.language
  const sameLanguage = SEGMENT_LOCALES.find((item) => item.code.slice(0, 2) === locale.slice(0, 2).toLowerCase())
  return sameLanguage?.language ?? DEFAULT_LANGUAGE
}

export const describeAgeRange = (ageMin: number | null, ageMax: number | null): string | null => {
  if (ageMin !== null && ageMax !== null) return ageMin === ageMax ? `${ageMin}` : `${ageMin}–${ageMax}`
  if (ageMin !== null) return `${ageMin}+`
  if (ageMax !== null) return `up to ${ageMax}`
  return null
}

/** Профіль сегмента текстом для промпту. Порожні поля пропускаються. */
export const describeSegmentProfile = (segment: SegmentProfileInput): string => {
  const age = describeAgeRange(segment.ageMin, segment.ageMax)
  const lines = [
    segment.description?.trim() ? `Who they are: ${segment.description.trim()}` : null,
    age ? `Age range used for targeting: ${age}` : null,
    segment.interests.length > 0 ? `Interests: ${segment.interests.join(', ')}` : null,
    segment.painPoints?.trim() ? `What bothers them: ${segment.painPoints.trim()}` : null
  ].filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : 'No details beyond the segment name.'
}
