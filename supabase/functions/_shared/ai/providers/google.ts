import { GatewayError, providerHttpError } from '../errors.ts'
import {
  PROVIDER_TIMEOUT_MS,
  toTokenCount,
  type FetchLike,
  type TextGenerationRequest,
  type TextGenerationResult,
  type TextProvider
} from './types.ts'

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const API_REVISION = '2026-05-20'

type InteractionStep = { type?: string; content?: Array<{ type?: string; text?: string }> | string }

/** Текст останнього кроку моделі. Формат сирої відповіді в документації описаний лише через `steps`. */
const readOutputText = (payload: Record<string, unknown>): string => {
  if (typeof payload.output_text === 'string' && payload.output_text.length > 0) {
    return payload.output_text
  }

  const steps = Array.isArray(payload.steps) ? (payload.steps as InteractionStep[]) : []
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const content = steps[index]?.content
    if (typeof content === 'string' && content.length > 0) return content
    if (Array.isArray(content)) {
      const text = content
        .filter((part) => typeof part?.text === 'string')
        .map((part) => part.text)
        .join('')
      if (text.length > 0) return text
    }
  }

  return ''
}

/** Gemini API (Interactions API), безкоштовний рівень. */
export const createGoogleProvider = (apiKey: string, fetchImpl: FetchLike = fetch): TextProvider => ({
  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    const body: Record<string, unknown> = {
      model: request.model,
      input: request.prompt,
      store: false,
      generation_config: { max_output_tokens: request.maxOutputTokens }
    }
    if (request.system) {
      body.system_instruction = request.system
    }
    if (request.jsonSchema) {
      body.response_format = { type: 'text', mime_type: 'application/json', schema: request.jsonSchema }
    }

    let response: Response
    try {
      response = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
          'Api-Revision': API_REVISION
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
      })
    } catch (error) {
      throw new GatewayError('provider_unavailable', `Gemini request failed: ${error instanceof Error ? error.message : 'network error'}`)
    }

    if (!response.ok) {
      throw providerHttpError('Gemini', response.status, await response.text().catch(() => ''))
    }

    const payload = (await response.json()) as Record<string, unknown>
    const text = readOutputText(payload)
    if (!text) {
      throw new GatewayError('provider_error', 'Gemini returned an empty response.')
    }

    const usage = (payload.usage ?? {}) as Record<string, unknown>
    return {
      text,
      inputTokens: toTokenCount(usage.total_input_tokens ?? usage.input_tokens),
      outputTokens: toTokenCount(usage.total_output_tokens ?? usage.output_tokens),
      servedByModel: typeof payload.model === 'string' ? payload.model : request.model
    }
  }
})
