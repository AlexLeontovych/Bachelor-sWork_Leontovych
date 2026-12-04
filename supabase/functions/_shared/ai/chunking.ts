export interface ChunkOptions {
  /** Найбільший розмір фрагмента в символах. */
  maxChars?: number
  /** Скільки символів попереднього фрагмента повторюється на початку наступного. */
  overlapChars?: number
  /** Найбільша кількість фрагментів з одного документа. */
  maxChunks?: number
}

export const DEFAULT_CHUNK_CHARS = 1200
export const DEFAULT_OVERLAP_CHARS = 150
export const MAX_CHUNKS_PER_DOCUMENT = 300

const SENTENCE_END = /(?<=[.!?…])\s+/u

/** Зводить пробіли й переноси до одного вигляду, абзаци лишає розділеними порожнім рядком. */
export const normalizeDocumentText = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[\t  ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

/** Ділить задовгий шматок: спершу за реченнями, а речення без розділових знаків — за словами. */
const splitLongPiece = (piece: string, maxChars: number): string[] => {
  if (piece.length <= maxChars) return [piece]

  const result: string[] = []
  for (const sentence of piece.split(SENTENCE_END)) {
    if (sentence.length <= maxChars) {
      result.push(sentence)
      continue
    }
    let current = ''
    for (const word of sentence.split(' ')) {
      // слово, довше за фрагмент (наприклад, адреса), ріжемо жорстко
      const parts = word.length > maxChars ? word.match(new RegExp(`.{1,${maxChars}}`, 'gsu')) ?? [word] : [word]
      for (const part of parts) {
        if (current && current.length + 1 + part.length > maxChars) {
          result.push(current)
          current = part
        } else {
          current = current ? `${current} ${part}` : part
        }
      }
    }
    if (current) result.push(current)
  }
  return result
}

/** Хвіст попереднього фрагмента для перекриття: з початку слова, не довший за overlapChars. */
const takeOverlap = (chunk: string, overlapChars: number): string => {
  if (overlapChars <= 0 || chunk.length <= overlapChars) return ''
  const tail = chunk.slice(-overlapChars)
  const firstSpace = tail.search(/\s/)
  return firstSpace >= 0 ? tail.slice(firstSpace + 1).trim() : ''
}

/**
 * Ділить текст документа на фрагменти для бази знань.
 * Межі проходять по абзацах і реченнях, сусідні фрагменти трохи перекриваються,
 * щоб думка на межі не втрачалась під час пошуку.
 *
 * @example
 * chunkText('Перший абзац.\n\nДругий абзац.', { maxChars: 400 })
 */
export const chunkText = (text: string, options: ChunkOptions = {}): string[] => {
  const maxChars = Math.max(options.maxChars ?? DEFAULT_CHUNK_CHARS, 50)
  const overlapChars = Math.min(Math.max(options.overlapChars ?? DEFAULT_OVERLAP_CHARS, 0), Math.floor(maxChars / 3))
  const maxChunks = options.maxChunks ?? MAX_CHUNKS_PER_DOCUMENT

  const normalized = normalizeDocumentText(text)
  if (!normalized) return []

  const pieces = normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\n/g, ' ').trim())
    .filter(Boolean)
    .flatMap((paragraph) => splitLongPiece(paragraph, maxChars - overlapChars))

  const chunks: string[] = []
  let current = ''

  for (const piece of pieces) {
    if (current && current.length + 1 + piece.length > maxChars) {
      chunks.push(current)
      const overlap = takeOverlap(current, overlapChars)
      current = overlap ? `${overlap} ${piece}` : piece
    } else {
      current = current ? `${current}\n${piece}` : piece
    }
  }
  if (current) chunks.push(current)

  return chunks.slice(0, maxChunks)
}

/** Груба оцінка кількості токенів: кирилиця кодується щільніше за латиницю. */
export const estimateTokenCount = (text: string): number => {
  const cyrillic = (text.match(/[Ѐ-ӿ]/g) ?? []).length
  const other = text.length - cyrillic
  return Math.max(Math.ceil(cyrillic / 2 + other / 4), 1)
}
