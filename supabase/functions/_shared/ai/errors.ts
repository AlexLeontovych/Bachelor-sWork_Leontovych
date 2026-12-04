/** Коди помилок AI-шлюзу. Клієнт показує повідомлення за кодом, а не за текстом провайдера. */
export type GatewayErrorCode =
  | 'invalid_request'
  | 'not_a_member'
  | 'subscription_inactive'
  | 'template_not_found'
  | 'brand_not_found'
  | 'variant_not_found'
  | 'model_not_found'
  | 'model_not_in_plan'
  | 'daily_limit_reached'
  | 'insufficient_credits'
  | 'provider_not_configured'
  | 'provider_rate_limited'
  | 'provider_unavailable'
  | 'provider_refused'
  | 'provider_error'
  | 'invalid_output'

const HTTP_STATUS: Record<GatewayErrorCode, number> = {
  invalid_request: 400,
  not_a_member: 403,
  subscription_inactive: 402,
  template_not_found: 404,
  brand_not_found: 404,
  variant_not_found: 404,
  model_not_found: 404,
  model_not_in_plan: 403,
  daily_limit_reached: 429,
  insufficient_credits: 402,
  provider_not_configured: 503,
  provider_rate_limited: 429,
  provider_unavailable: 503,
  provider_refused: 422,
  provider_error: 502,
  invalid_output: 502
}

/** Помилки, після яких має сенс спробувати іншу модель. */
const RETRYABLE: ReadonlySet<GatewayErrorCode> = new Set([
  'provider_not_configured',
  'provider_rate_limited',
  'provider_unavailable'
])

export class GatewayError extends Error {
  readonly code: GatewayErrorCode

  constructor(code: GatewayErrorCode, message: string) {
    super(message)
    this.name = 'GatewayError'
    this.code = code
  }

  get status(): number {
    return HTTP_STATUS[this.code]
  }

  get retryableWithAnotherModel(): boolean {
    return RETRYABLE.has(this.code)
  }
}

/** Переводить HTTP-статус провайдера у код помилки шлюзу. */
export const providerHttpError = (provider: string, status: number, detail = ''): GatewayError => {
  const suffix = detail ? `: ${detail.slice(0, 300)}` : ''

  if (status === 429) {
    return new GatewayError('provider_rate_limited', `${provider} rate limit reached${suffix}`)
  }
  if (status === 401 || status === 403) {
    return new GatewayError('provider_not_configured', `${provider} rejected the API key${suffix}`)
  }
  if (status >= 500) {
    return new GatewayError('provider_unavailable', `${provider} is unavailable (${status})${suffix}`)
  }
  return new GatewayError('provider_error', `${provider} returned ${status}${suffix}`)
}
