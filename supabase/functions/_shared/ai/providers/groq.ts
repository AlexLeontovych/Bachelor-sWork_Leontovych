import { GatewayError, providerHttpError } from '../errors.ts'
import {
  PROVIDER_TIMEOUT_MS,
  toTokenCount,
  type FetchLike,
  type TextGenerationRequest,
  type TextGenerationResult,
  type TextProvider
} from './types.ts'

const ENDPOINT = 'https://api.groq.com/openai/v1/chat/completions'

/** Groq (OpenAI-сумісний API), безкоштовний рівень. */
export const createGroqProvider = (apiKey: string, fetchImpl: FetchLike = fetch): TextProvider => ({
  async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
    const messages: Array<{ role: 'system' | 'user'; content: string }> = []
    if (request.system) {
      messages.push({ role: 'system', content: request.system })
    }
    messages.push({ role: 'user', content: request.prompt })

    const body: Record<string, unknown> = {
      model: request.model,
      messages,
      max_completion_tokens: request.maxOutputTokens
    }
    if (request.jsonSchema) {
      // Режим json_object вимагає слова "JSON" у промпті — шаблони про це просять явно.
      body.response_format = { type: 'json_object' }
    }

    let response: Response
    try {
      response = await fetchImpl(ENDPOINT, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
      })
    } catch (error) {
      throw new GatewayError('provider_unavailable', `Groq request failed: ${error instanceof Error ? error.message : 'network error'}`)
    }

    if (!response.ok) {
      throw providerHttpError('Groq', response.status, await response.text().catch(() => ''))
    }

    const payload = (await response.json()) as {
      model?: string
      choices?: Array<{ message?: { content?: string | null } }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    const text = payload.choices?.[0]?.message?.content ?? ''
    if (!text) {
      throw new GatewayError('provider_error', 'Groq returned an empty response.')
    }

    return {
      text,
      inputTokens: toTokenCount(payload.usage?.prompt_tokens),
      outputTokens: toTokenCount(payload.usage?.completion_tokens),
      servedByModel: payload.model ?? request.model
    }
  }
})
