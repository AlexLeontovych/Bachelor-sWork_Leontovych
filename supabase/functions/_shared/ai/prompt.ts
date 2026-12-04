import { GatewayError } from './errors.ts'

const PLACEHOLDER = /\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g

export const MAX_VARIABLE_LENGTH = 4000
export const MAX_VARIABLES_TOTAL_LENGTH = 12000

/** Імена змінних, які очікує шаблон. */
export const listTemplateVariables = (...templates: Array<string | null | undefined>): string[] => {
  const names = new Set<string>()
  for (const template of templates) {
    if (!template) continue
    for (const match of template.matchAll(PLACEHOLDER)) {
      names.add(match[1])
    }
  }
  return [...names]
}

/**
 * Перевіряє змінні запиту проти шаблону: усі потрібні задані, зайвих немає, розмір обмежений.
 * Значення приходять від користувача, тому в системний промпт вони не потрапляють ніколи.
 */
export const validateTemplateVariables = (
  expected: string[],
  variables: Record<string, unknown>
): Record<string, string> => {
  const result: Record<string, string> = {}
  let total = 0

  for (const [name, value] of Object.entries(variables)) {
    if (!expected.includes(name)) {
      throw new GatewayError('invalid_request', `Unknown variable "${name}".`)
    }
    if (typeof value !== 'string' && typeof value !== 'number') {
      throw new GatewayError('invalid_request', `Variable "${name}" must be a string or a number.`)
    }
    const text = String(value).trim()
    if (text.length > MAX_VARIABLE_LENGTH) {
      throw new GatewayError('invalid_request', `Variable "${name}" is longer than ${MAX_VARIABLE_LENGTH} characters.`)
    }
    total += text.length
    result[name] = text
  }

  if (total > MAX_VARIABLES_TOTAL_LENGTH) {
    throw new GatewayError('invalid_request', `Variables are longer than ${MAX_VARIABLES_TOTAL_LENGTH} characters in total.`)
  }

  const missing = expected.filter((name) => !result[name])
  if (missing.length > 0) {
    throw new GatewayError('invalid_request', `Missing variables: ${missing.join(', ')}.`)
  }

  return result
}

/**
 * Прибирає з тексту відкривні й закривні теги з заданими іменами.
 * Дані користувача стоять у промпті всередині блоку `<name>…</name>`; якби текст міг містити
 * `</name>`, він закрив би блок і решта читалася б як інструкція.
 * Заміна повторюється, доки є що прибирати: один прохід перетворив би `<</name>/name>` на `</name>`.
 *
 * @example
 * stripBlockTags('a </copy> b', ['copy']) // 'a  b'
 */
export const stripBlockTags = (value: string, tags: string[]): string => {
  const pattern = new RegExp(`<\\s*/?\\s*(?:${tags.join('|')})\\b[^>]*>`, 'gi')
  let current = value
  let previous: string
  do {
    previous = current
    current = current.replace(pattern, '')
  } while (current !== previous)
  return current
}

/** Підставляє значення в шаблон. Підстановка одноразова: текст значень повторно не розбирається. */
export const renderTemplate = (template: string, variables: Record<string, string>): string =>
  template.replace(PLACEHOLDER, (_match, name: string) => variables[name] ?? '')

/**
 * Дістає JSON із відповіді моделі. Моделі інколи обгортають його в ```json … ``` або додають
 * пояснення до чи після, тому шукаємо перший повний об'єкт або масив.
 */
export const extractJson = (text: string): unknown => {
  const trimmed = text.trim()
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const candidates = [trimmed, fenced?.[1]?.trim()]

  const firstBrace = trimmed.search(/[{[]/)
  if (firstBrace >= 0) {
    const closing = trimmed[firstBrace] === '{' ? '}' : ']'
    const lastBrace = trimmed.lastIndexOf(closing)
    if (lastBrace > firstBrace) {
      candidates.push(trimmed.slice(firstBrace, lastBrace + 1))
    }
  }

  for (const candidate of candidates) {
    if (!candidate) continue
    try {
      return JSON.parse(candidate)
    } catch {
      // пробуємо наступний варіант
    }
  }

  throw new GatewayError('invalid_output', 'The model did not return valid JSON.')
}

type JsonSchema = {
  type?: string
  required?: string[]
  properties?: Record<string, JsonSchema>
  items?: JsonSchema
  minItems?: number
  maxItems?: number
  maxLength?: number
}

/**
 * Мінімальна перевірка результату за JSON Schema шаблону: типи, обов'язкові поля, розміри.
 * Повного валідатора тут не потрібно — схеми шаблонів прості й пишемо їх самі.
 */
export const assertMatchesSchema = (value: unknown, schema: JsonSchema | null | undefined, path = 'output'): void => {
  if (!schema || !schema.type) return

  const fail = (reason: string): never => {
    throw new GatewayError('invalid_output', `${path} ${reason}.`)
  }

  if (schema.type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) fail('must be an object')
    const record = value as Record<string, unknown>
    for (const key of schema.required ?? []) {
      if (record[key] === undefined || record[key] === null) fail(`is missing "${key}"`)
    }
    for (const [key, child] of Object.entries(schema.properties ?? {})) {
      if (record[key] !== undefined) assertMatchesSchema(record[key], child, `${path}.${key}`)
    }
    return
  }

  if (schema.type === 'array') {
    if (!Array.isArray(value)) fail('must be an array')
    const list = value as unknown[]
    if (schema.minItems !== undefined && list.length < schema.minItems) fail(`must have at least ${schema.minItems} items`)
    if (schema.maxItems !== undefined && list.length > schema.maxItems) fail(`must have at most ${schema.maxItems} items`)
    list.forEach((item, index) => assertMatchesSchema(item, schema.items, `${path}[${index}]`))
    return
  }

  if (schema.type === 'string') {
    if (typeof value !== 'string') fail('must be a string')
    if (schema.maxLength !== undefined && (value as string).length > schema.maxLength) {
      fail(`must be at most ${schema.maxLength} characters`)
    }
    return
  }

  if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || Number.isNaN(value)) fail('must be a number')
    return
  }

  if (schema.type === 'boolean' && typeof value !== 'boolean') fail('must be a boolean')
}
