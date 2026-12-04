import { GatewayError } from './errors.ts'

export interface CatalogModel {
  id: string
  providerCode: string
  code: string
  name: string
  modality: 'text' | 'image' | 'embedding'
  tier: 'free' | 'paid'
  creditsPerRequest: number
  sortOrder: number
  /** Добовий ліміт запитів для плану простору; null — без ліміту. */
  dailyRequestLimit: number | null
}

export interface SubscriptionState {
  status: string
  periodEnd: string
}

/** Чи чинна підписка простору на момент запиту. */
export const assertActiveSubscription = (subscription: SubscriptionState | null, now = new Date()): void => {
  if (!subscription || subscription.status !== 'active' || new Date(subscription.periodEnd) <= now) {
    throw new GatewayError('subscription_inactive', 'The workspace has no active subscription.')
  }
}

/**
 * Черга моделей для запиту.
 * Якщо модель названа явно — тільки вона. Інакше беремо доступні плану моделі потрібної
 * модальності: спершу безкоштовні, далі платні, у порядку каталогу. Наступна в черзі
 * використовується, коли попередня недоступна (ліміт провайдера, збій, немає ключа).
 */
export const selectModelCandidates = (
  planModels: CatalogModel[],
  modality: CatalogModel['modality'],
  requestedModelId?: string | null
): CatalogModel[] => {
  const suitable = planModels.filter((model) => model.modality === modality)

  if (requestedModelId) {
    const requested = suitable.find((model) => model.id === requestedModelId)
    if (!requested) {
      throw new GatewayError('model_not_in_plan', 'The requested model is not available on the workspace plan.')
    }
    return [requested]
  }

  if (suitable.length === 0) {
    throw new GatewayError('model_not_in_plan', `The workspace plan has no ${modality} models.`)
  }

  return [...suitable].sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === 'free' ? -1 : 1
    return a.sortOrder - b.sortOrder
  })
}

/** Чому модель зараз не можна використати, або null, якщо можна. */
export const checkModelAllowance = (
  model: CatalogModel,
  usage: { requestsToday: number; creditBalance: number }
): GatewayError | null => {
  if (model.dailyRequestLimit !== null && usage.requestsToday >= model.dailyRequestLimit) {
    return new GatewayError(
      'daily_limit_reached',
      `Daily limit of ${model.dailyRequestLimit} requests for ${model.name} is reached.`
    )
  }

  if (model.creditsPerRequest > usage.creditBalance) {
    return new GatewayError(
      'insufficient_credits',
      `${model.name} costs ${model.creditsPerRequest} credits, the workspace has ${usage.creditBalance}.`
    )
  }

  return null
}

/** Скільки запитів до моделі ще залишилося сьогодні; null — ліміту немає. */
export const remainingRequestsToday = (model: CatalogModel, requestsToday: number): number | null =>
  model.dailyRequestLimit === null ? null : Math.max(model.dailyRequestLimit - requestsToday, 0)
