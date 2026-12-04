import Anthropic from 'npm:@anthropic-ai/sdk@1.14.0'
import { GatewayError } from '../errors.ts'
import type { TextGenerationRequest, TextGenerationResult, TextProvider } from './types.ts'

/**
 * Claude (Anthropic) — платні моделі каталогу.
 *
 * Формат JSON задається інструкцією в промпті шаблону, а результат шлюз перевіряє сам:
 * так усі провайдери проходять одну й ту саму перевірку.
 */
export const createAnthropicProvider = (apiKey: string): TextProvider => {
  const client = new Anthropic({ apiKey })

  return {
    async generateText(request: TextGenerationRequest): Promise<TextGenerationResult> {
      let response
      try {
        response = await client.beta.messages.create({
          model: request.model,
          max_tokens: Math.max(request.maxOutputTokens, 16000),
          // Якщо модель відмовить через класифікатор безпеки, API сам повторить запит на резервній моделі.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          output_config: { effort: 'medium' },
          ...(request.system ? { system: request.system } : {}),
          messages: [{ role: 'user', content: request.prompt }]
        })
      } catch (error) {
        if (error instanceof Anthropic.RateLimitError) {
          throw new GatewayError('provider_rate_limited', 'Claude rate limit reached.')
        }
        if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
          throw new GatewayError('provider_not_configured', 'Claude rejected the API key.')
        }
        if (error instanceof Anthropic.APIConnectionError) {
          throw new GatewayError('provider_unavailable', 'Claude is unreachable.')
        }
        if (error instanceof Anthropic.APIError) {
          const status = typeof error.status === 'number' ? error.status : 0
          throw new GatewayError(
            status >= 500 ? 'provider_unavailable' : 'provider_error',
            `Claude returned ${status || 'an error'}: ${error.message.slice(0, 300)}`
          )
        }
        throw error
      }

      if (response.stop_reason === 'refusal') {
        throw new GatewayError('provider_refused', 'Claude declined this request.')
      }
      if (response.stop_reason === 'max_tokens') {
        throw new GatewayError('invalid_output', 'Claude ran out of output tokens before finishing.')
      }

      const text = response.content
        .filter((block) => block.type === 'text')
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join('')
      if (!text) {
        throw new GatewayError('provider_error', 'Claude returned an empty response.')
      }

      return {
        text,
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        servedByModel: response.model
      }
    }
  }
}
