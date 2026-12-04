/**
 * Кеш повних рядків проєктів.
 *
 * Рядок проєкту містить зображення у base64 і важить сотні кілобайт, тому
 * перезавантажувати весь список при кожному оновленні дорого. Замість цього
 * з бази спершу береться легкий перелік (id, updated_at), а повні рядки
 * довантажуються тільки для тих проєктів, у яких змінився updated_at
 * або яких ще немає в кеші.
 *
 * Незмінений проєкт повертається тим самим об'єктом, що й минулого разу,
 * тому посилання на його масив images лишається стабільним між оновленнями.
 *
 * @param {{ chunkSize?: number }} [options] chunkSize обмежує кількість id в одному запиті
 *
 * @example
 * const cache = createProjectRowCache()
 * const rows = await cache.resolve(versions, (ids) => fetchRowsByIds(ids))
 */
export const createProjectRowCache = ({ chunkSize = 50 } = {}) => {
  const rows = new Map()

  const isStale = (version) => {
    const cachedRow = rows.get(version.id)
    return !cachedRow || cachedRow.updated_at !== version.updated_at
  }

  return {
    /**
     * Повертає повні рядки у порядку переліку versions.
     *
     * @param {{ id: string, updated_at: string | null }[]} versions актуальний перелік проєктів
     * @param {(ids: string[]) => Promise<object[]>} fetchRows завантажує повні рядки за id
     * @returns {Promise<object[]>}
     */
    async resolve(versions, fetchRows) {
      const staleIds = versions.filter(isStale).map((version) => version.id)

      for (let offset = 0; offset < staleIds.length; offset += chunkSize) {
        const fetchedRows = await fetchRows(staleIds.slice(offset, offset + chunkSize))

        for (const row of fetchedRows || []) {
          rows.set(row.id, row)
        }
      }

      return versions
        .map((version) => rows.get(version.id))
        .filter(Boolean)
    },

    /** Кладе в кеш рядок, щойно отриманий після створення або оновлення. */
    set(row) {
      if (row?.id) {
        rows.set(row.id, row)
      }
    },

    delete(projectId) {
      rows.delete(projectId)
    },

    clear() {
      rows.clear()
    },

    get size() {
      return rows.size
    }
  }
}
