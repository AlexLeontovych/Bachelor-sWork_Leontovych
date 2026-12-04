import { GatewayError, providerHttpError } from './errors.ts'
import { PROVIDER_TIMEOUT_MS, type FetchLike } from './providers/types.ts'

/** Модель ембедингів і розмірність вектора. Розмірність збігається зі стовпцем brand_chunks.embedding. */
export const EMBEDDING_MODEL = 'gemini-embedding-2'
export const EMBEDDING_DIMENSIONS = 768

const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta'
const BATCH_SIZE = 50
/** Запас до межі моделі (8192 токени на один текст). */
const MAX_INPUT_CHARS = 8000

export interface TextEmbedder {
  readonly model: string
  embedDocuments(items: Array<{ title: string | null; text: string }>): Promise<number[][]>
  embedQuery(text: string): Promise<number[]>
}

// gemini-embedding-2 не має параметра task_type: призначення тексту задається префіксом у самому тексті.
export const formatDocumentInput = (title: string | null, text: string): string =>
  `title: ${title?.trim() || 'none'} | text: ${text}`.slice(0, MAX_INPUT_CHARS)

export const formatQueryInput = (text: string): string => `task: search result | query: ${text}`.slice(0, MAX_INPUT_CHARS)

/** Зводить вектор до одиничної довжини, щоб косинусна відстань не залежала від масштабу. */
export const normalizeVector = (values: number[]): number[] => {
  const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0))
  return norm > 0 ? values.map((value) => value / norm) : values
}

/** Текстовий запис вектора, який приймає pgvector. */
export const toVectorLiteral = (values: number[]): string => `[${values.join(',')}]`

const readValues = (entry: unknown): number[] => {
  const values = (entry as { values?: unknown } | null)?.values
  if (!Array.isArray(values) || values.length !== EMBEDDING_DIMENSIONS || values.some((value) => typeof value !== 'number')) {
    throw new GatewayError('provider_error', 'Gemini returned an embedding of an unexpected shape.')
  }
  return normalizeVector(values as number[])
}

/** Ембединги Gemini API. Працюють з тим самим ключем, що й текстові моделі Gemini. */
export const createGeminiEmbedder = (apiKey: string, fetchImpl: FetchLike = fetch): TextEmbedder => {
  const post = async (method: string, body: Record<string, unknown>): Promise<Record<string, unknown>> => {
    let response: Response
    try {
      response = await fetchImpl(`${BASE_URL}/models/${EMBEDDING_MODEL}:${method}`, {
        method: 'POST',
        headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
      })
    } catch (error) {
      throw new GatewayError('provider_unavailable', `Gemini embedding request failed: ${error instanceof Error ? error.message : 'network error'}`)
    }
    if (!response.ok) {
      throw providerHttpError('Gemini', response.status, await response.text().catch(() => ''))
    }
    return (await response.json()) as Record<string, unknown>
  }

  const toRequest = (text: string) => ({
    model: `models/${EMBEDDING_MODEL}`,
    content: { parts: [{ text }] },
    outputDimensionality: EMBEDDING_DIMENSIONS
  })

  return {
    model: EMBEDDING_MODEL,

    async embedDocuments(items) {
      const vectors: number[][] = []
      for (let start = 0; start < items.length; start += BATCH_SIZE) {
        const batch = items.slice(start, start + BATCH_SIZE)
        const payload = await post('batchEmbedContents', {
          requests: batch.map((item) => toRequest(formatDocumentInput(item.title, item.text)))
        })
        const embeddings = Array.isArray(payload.embeddings) ? payload.embeddings : []
        if (embeddings.length !== batch.length) {
          throw new GatewayError('provider_error', 'Gemini returned a different number of embeddings than requested.')
        }
        vectors.push(...embeddings.map(readValues))
      }
      return vectors
    },

    async embedQuery(text) {
      const payload = await post('embedContent', toRequest(formatQueryInput(text)))
      return readValues(payload.embedding)
    }
  }
}
