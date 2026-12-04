import { describe, expect, it, vi } from 'vitest'
import { GatewayError, providerHttpError } from '../ai/errors'
import {
  assertActiveSubscription,
  checkModelAllowance,
  remainingRequestsToday,
  selectModelCandidates,
  type CatalogModel
} from '../ai/policy'
import {
  assertMatchesSchema,
  extractJson,
  listTemplateVariables,
  renderTemplate,
  validateTemplateVariables
} from '../ai/prompt'
import { createGoogleProvider } from '../ai/providers/google'
import { createGroqProvider } from '../ai/providers/groq'

const model = (overrides: Partial<CatalogModel>): CatalogModel => ({
  id: 'm1',
  providerCode: 'google',
  code: 'test-model',
  name: 'Test model',
  modality: 'text',
  tier: 'free',
  creditsPerRequest: 0,
  sortOrder: 10,
  dailyRequestLimit: 20,
  ...overrides
})

const codeOf = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    return error instanceof GatewayError ? error.code : 'not-a-gateway-error'
  }
  return 'no-error'
}

describe('prompt templates', () => {
  it('lists the variables a template expects once each', () => {
    expect(listTemplateVariables('Write {{count}} ads for {{ product }}. {{count}} only.', null)).toEqual(['count', 'product'])
  })

  it('renders values without re-reading placeholders inside them', () => {
    const rendered = renderTemplate('Product: {{product}}. Tone: {{tone}}.', { product: '{{tone}}', tone: 'calm' })
    expect(rendered).toBe('Product: {{tone}}. Tone: calm.')
  })

  it('rejects unknown, missing, oversized and non-text variables', () => {
    expect(codeOf(() => validateTemplateVariables(['a'], { a: 'x', b: 'y' }))).toBe('invalid_request')
    expect(codeOf(() => validateTemplateVariables(['a', 'b'], { a: 'x' }))).toBe('invalid_request')
    expect(codeOf(() => validateTemplateVariables(['a'], { a: '   ' }))).toBe('invalid_request')
    expect(codeOf(() => validateTemplateVariables(['a'], { a: 'x'.repeat(4001) }))).toBe('invalid_request')
    expect(codeOf(() => validateTemplateVariables(['a'], { a: { nested: true } }))).toBe('invalid_request')
  })

  it('limits the total size of all variables', () => {
    const names = ['a', 'b', 'c', 'd']
    const values = Object.fromEntries(names.map((name) => [name, 'x'.repeat(3500)]))
    expect(codeOf(() => validateTemplateVariables(names, values))).toBe('invalid_request')
  })

  it('trims values and accepts numbers', () => {
    expect(validateTemplateVariables(['a', 'n'], { a: '  hi ', n: 3 })).toEqual({ a: 'hi', n: '3' })
  })
})

describe('model output', () => {
  it('reads plain, fenced and wrapped JSON', () => {
    expect(extractJson('{"a":1}')).toEqual({ a: 1 })
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(extractJson('Here you go:\n{"a":[1,2]}\nHope it helps.')).toEqual({ a: [1, 2] })
    expect(extractJson('[1,2,3]')).toEqual([1, 2, 3])
  })

  it('reports output that is not JSON', () => {
    expect(codeOf(() => extractJson('Sorry, I cannot help with that.'))).toBe('invalid_output')
    expect(codeOf(() => extractJson('{"a": 1'))).toBe('invalid_output')
  })

  const schema = {
    type: 'object',
    required: ['variants'],
    properties: {
      variants: {
        type: 'array',
        minItems: 1,
        maxItems: 3,
        items: {
          type: 'object',
          required: ['headline'],
          properties: { headline: { type: 'string', maxLength: 10 } }
        }
      }
    }
  }

  it('accepts output that matches the template schema', () => {
    expect(() => assertMatchesSchema({ variants: [{ headline: 'Sale' }] }, schema)).not.toThrow()
    expect(() => assertMatchesSchema({ anything: true }, null)).not.toThrow()
  })

  it('rejects missing fields, wrong types and broken limits', () => {
    expect(codeOf(() => assertMatchesSchema({}, schema))).toBe('invalid_output')
    expect(codeOf(() => assertMatchesSchema({ variants: 'none' }, schema))).toBe('invalid_output')
    expect(codeOf(() => assertMatchesSchema({ variants: [] }, schema))).toBe('invalid_output')
    expect(codeOf(() => assertMatchesSchema({ variants: [{}, {}, {}, {}] }, schema))).toBe('invalid_output')
    expect(codeOf(() => assertMatchesSchema({ variants: [{ headline: 'Far too long headline' }] }, schema))).toBe('invalid_output')
    expect(codeOf(() => assertMatchesSchema({ variants: [{ headline: 5 }] }, schema))).toBe('invalid_output')
  })
})

describe('access policy', () => {
  it('requires an active subscription that has not ended', () => {
    const now = new Date('2026-12-01T00:00:00Z')
    expect(codeOf(() => assertActiveSubscription(null, now))).toBe('subscription_inactive')
    expect(codeOf(() => assertActiveSubscription({ status: 'expired', periodEnd: '2027-01-01T00:00:00Z' }, now))).toBe('subscription_inactive')
    expect(codeOf(() => assertActiveSubscription({ status: 'active', periodEnd: '2026-11-30T00:00:00Z' }, now))).toBe('subscription_inactive')
    expect(codeOf(() => assertActiveSubscription({ status: 'active', periodEnd: '2026-12-02T00:00:00Z' }, now))).toBe('no-error')
  })

  it('orders candidates: free models first, then by catalogue order', () => {
    const candidates = selectModelCandidates(
      [
        model({ id: 'paid', tier: 'paid', creditsPerRequest: 10, sortOrder: 5 }),
        model({ id: 'free-b', sortOrder: 30 }),
        model({ id: 'free-a', sortOrder: 20 }),
        model({ id: 'image', modality: 'image', sortOrder: 1 })
      ],
      'text'
    )
    expect(candidates.map((m) => m.id)).toEqual(['free-a', 'free-b', 'paid'])
  })

  it('uses only the requested model and refuses one outside the plan', () => {
    const plan = [model({ id: 'a' }), model({ id: 'b' })]
    expect(selectModelCandidates(plan, 'text', 'b').map((m) => m.id)).toEqual(['b'])
    expect(codeOf(() => selectModelCandidates(plan, 'text', 'c'))).toBe('model_not_in_plan')
    expect(codeOf(() => selectModelCandidates(plan, 'image'))).toBe('model_not_in_plan')
  })

  it('stops at the daily limit and at an insufficient balance', () => {
    expect(checkModelAllowance(model({}), { requestsToday: 19, creditBalance: 0 })).toBeNull()
    expect(checkModelAllowance(model({}), { requestsToday: 20, creditBalance: 0 })?.code).toBe('daily_limit_reached')
    expect(checkModelAllowance(model({ dailyRequestLimit: null }), { requestsToday: 100000, creditBalance: 0 })).toBeNull()

    const paid = model({ tier: 'paid', creditsPerRequest: 10, dailyRequestLimit: null })
    expect(checkModelAllowance(paid, { requestsToday: 0, creditBalance: 9 })?.code).toBe('insufficient_credits')
    expect(checkModelAllowance(paid, { requestsToday: 0, creditBalance: 10 })).toBeNull()
  })

  it('reports the remaining daily requests', () => {
    expect(remainingRequestsToday(model({ dailyRequestLimit: 20 }), 5)).toBe(15)
    expect(remainingRequestsToday(model({ dailyRequestLimit: 20 }), 25)).toBe(0)
    expect(remainingRequestsToday(model({ dailyRequestLimit: null }), 5)).toBeNull()
  })
})

describe('provider errors', () => {
  it('maps provider HTTP statuses and marks which ones allow another model', () => {
    expect(providerHttpError('X', 429).code).toBe('provider_rate_limited')
    expect(providerHttpError('X', 401).code).toBe('provider_not_configured')
    expect(providerHttpError('X', 503).code).toBe('provider_unavailable')
    expect(providerHttpError('X', 400).code).toBe('provider_error')

    expect(providerHttpError('X', 429).retryableWithAnotherModel).toBe(true)
    expect(providerHttpError('X', 503).retryableWithAnotherModel).toBe(true)
    expect(providerHttpError('X', 400).retryableWithAnotherModel).toBe(false)
    expect(new GatewayError('invalid_output', 'x').retryableWithAnotherModel).toBe(false)
  })

  it('gives every error an HTTP status for the client', () => {
    expect(new GatewayError('insufficient_credits', 'x').status).toBe(402)
    expect(new GatewayError('daily_limit_reached', 'x').status).toBe(429)
    expect(new GatewayError('not_a_member', 'x').status).toBe(403)
  })
})

const request = { model: 'test-model', system: 'Be brief.', prompt: 'Say hi as JSON.', jsonSchema: { type: 'object' }, maxOutputTokens: 256 }
const jsonReply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('Gemini provider', () => {
  it('sends the documented request and reads text from the last step', async () => {
    const fetchMock = vi.fn(async () =>
      jsonReply({
        model: 'test-model',
        steps: [
          { type: 'thought', content: [{ type: 'text', text: '' }] },
          { type: 'model_output', content: [{ type: 'text', text: '{"hi":' }, { type: 'text', text: 'true}' }] }
        ],
        usage: { total_input_tokens: 12, total_output_tokens: 5 }
      })
    )
    const result = await createGoogleProvider('test-key', fetchMock).generateText(request)

    expect(result).toEqual({ text: '{"hi":true}', inputTokens: 12, outputTokens: 5, servedByModel: 'test-model' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/interactions')
    expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('test-key')
    expect(JSON.parse(String(init.body))).toEqual({
      model: 'test-model',
      input: 'Say hi as JSON.',
      store: false,
      generation_config: { max_output_tokens: 256 },
      system_instruction: 'Be brief.',
      response_format: { type: 'text', mime_type: 'application/json', schema: { type: 'object' } }
    })
  })

  it('reports rate limits, empty answers and network failures', async () => {
    const limited = createGoogleProvider('k', async () => jsonReply({ error: 'quota' }, 429))
    await expect(limited.generateText(request)).rejects.toMatchObject({ code: 'provider_rate_limited' })

    const empty = createGoogleProvider('k', async () => jsonReply({ steps: [] }))
    await expect(empty.generateText(request)).rejects.toMatchObject({ code: 'provider_error' })

    const offline = createGoogleProvider('k', async () => {
      throw new Error('socket closed')
    })
    await expect(offline.generateText(request)).rejects.toMatchObject({ code: 'provider_unavailable' })
  })
})

describe('Groq provider', () => {
  it('sends a chat completion request and reads the answer with usage', async () => {
    const fetchMock = vi.fn(async () =>
      jsonReply({
        model: 'test-model',
        choices: [{ message: { content: '{"hi":true}' } }],
        usage: { prompt_tokens: 20, completion_tokens: 6 }
      })
    )
    const result = await createGroqProvider('test-key', fetchMock).generateText(request)

    expect(result).toEqual({ text: '{"hi":true}', inputTokens: 20, outputTokens: 6, servedByModel: 'test-model' })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-key')
    expect(JSON.parse(String(init.body))).toEqual({
      model: 'test-model',
      messages: [
        { role: 'system', content: 'Be brief.' },
        { role: 'user', content: 'Say hi as JSON.' }
      ],
      max_completion_tokens: 256,
      response_format: { type: 'json_object' }
    })
  })

  it('omits the system message and JSON mode when they are not needed', async () => {
    const fetchMock = vi.fn(async () => jsonReply({ choices: [{ message: { content: 'hello' } }] }))
    const result = await createGroqProvider('k', fetchMock).generateText({ ...request, system: null, jsonSchema: null })

    expect(result.text).toBe('hello')
    expect(result.inputTokens).toBeNull()
    const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body))
    expect(body.messages).toEqual([{ role: 'user', content: 'Say hi as JSON.' }])
    expect(body.response_format).toBeUndefined()
  })

  it('reports an unavailable provider', async () => {
    const down = createGroqProvider('k', async () => jsonReply({ error: 'down' }, 502))
    await expect(down.generateText(request)).rejects.toMatchObject({ code: 'provider_unavailable' })
  })
})
