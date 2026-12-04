export interface TextGenerationRequest {
  /** Ідентифікатор моделі в API провайдера. */
  model: string
  system: string | null
  prompt: string
  /** JSON Schema очікуваної відповіді; null — відповідь довільним текстом. */
  jsonSchema: Record<string, unknown> | null
  maxOutputTokens: number
}

export interface TextGenerationResult {
  text: string
  inputTokens: number | null
  outputTokens: number | null
  /** Модель, яка фактично відповіла (може відрізнятися від запитаної після резервного перемикання). */
  servedByModel: string
}

export interface TextProvider {
  generateText(request: TextGenerationRequest): Promise<TextGenerationResult>
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const PROVIDER_TIMEOUT_MS = 45000

export const toTokenCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : null
