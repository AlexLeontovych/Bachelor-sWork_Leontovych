import { describe, expect, it, vi } from 'vitest'
import { createProjectRowCache } from '../projectRowCache'

const row = (id, updatedAt, extra = {}) => ({ id, updated_at: updatedAt, images: [], ...extra })
const version = (id, updatedAt) => ({ id, updated_at: updatedAt })

describe('createProjectRowCache', () => {
  it('fetches every row on the first call and keeps the order of versions', async () => {
    const cache = createProjectRowCache()
    const fetchRows = vi.fn(async (ids) => ids.map((id) => row(id, 't1')).reverse())

    const rows = await cache.resolve([version('b', 't1'), version('a', 't1')], fetchRows)

    expect(fetchRows).toHaveBeenCalledTimes(1)
    expect(fetchRows).toHaveBeenCalledWith(['b', 'a'])
    expect(rows.map((item) => item.id)).toEqual(['b', 'a'])
  })

  it('does not fetch anything when no project changed', async () => {
    const cache = createProjectRowCache()
    const versions = [version('a', 't1'), version('b', 't1')]
    const firstRows = await cache.resolve(versions, async (ids) => ids.map((id) => row(id, 't1')))
    const fetchRows = vi.fn()

    const secondRows = await cache.resolve(versions, fetchRows)

    expect(fetchRows).not.toHaveBeenCalled()
    expect(secondRows[0]).toBe(firstRows[0])
    expect(secondRows[0].images).toBe(firstRows[0].images)
  })

  it('fetches only the projects whose updated_at changed', async () => {
    const cache = createProjectRowCache()
    await cache.resolve(
      [version('a', 't1'), version('b', 't1')],
      async (ids) => ids.map((id) => row(id, 't1'))
    )
    const fetchRows = vi.fn(async (ids) => ids.map((id) => row(id, 't2', { name: 'changed' })))

    const rows = await cache.resolve([version('a', 't1'), version('b', 't2')], fetchRows)

    expect(fetchRows).toHaveBeenCalledWith(['b'])
    expect(rows[1].name).toBe('changed')
  })

  it('drops projects that are no longer listed and fetches new ones', async () => {
    const cache = createProjectRowCache()
    await cache.resolve(
      [version('a', 't1'), version('b', 't1')],
      async (ids) => ids.map((id) => row(id, 't1'))
    )
    const fetchRows = vi.fn(async (ids) => ids.map((id) => row(id, 't1')))

    const rows = await cache.resolve([version('b', 't1'), version('c', 't1')], fetchRows)

    expect(fetchRows).toHaveBeenCalledWith(['c'])
    expect(rows.map((item) => item.id)).toEqual(['b', 'c'])
  })

  it('skips a listed project when its row could not be fetched', async () => {
    const cache = createProjectRowCache()

    const rows = await cache.resolve([version('a', 't1'), version('gone', 't1')], async () => [row('a', 't1')])

    expect(rows.map((item) => item.id)).toEqual(['a'])
  })

  it('splits large id lists into chunks', async () => {
    const cache = createProjectRowCache({ chunkSize: 2 })
    const fetchRows = vi.fn(async (ids) => ids.map((id) => row(id, 't1')))

    await cache.resolve(['a', 'b', 'c', 'd', 'e'].map((id) => version(id, 't1')), fetchRows)

    expect(fetchRows.mock.calls.map(([ids]) => ids)).toEqual([['a', 'b'], ['c', 'd'], ['e']])
  })

  it('uses a row stored with set() instead of fetching it again', async () => {
    const cache = createProjectRowCache()
    cache.set(row('a', 't2', { name: 'saved' }))
    const fetchRows = vi.fn()

    const rows = await cache.resolve([version('a', 't2')], fetchRows)

    expect(fetchRows).not.toHaveBeenCalled()
    expect(rows[0].name).toBe('saved')
  })

  it('fetches a deleted row again if it is listed', async () => {
    const cache = createProjectRowCache()
    cache.set(row('a', 't1'))
    cache.delete('a')
    const fetchRows = vi.fn(async (ids) => ids.map((id) => row(id, 't1')))

    await cache.resolve([version('a', 't1')], fetchRows)

    expect(fetchRows).toHaveBeenCalledWith(['a'])
  })
})
