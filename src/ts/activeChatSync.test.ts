import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createAuthMock = vi.fn(async () => 'test-auth-token')

vi.mock('./globalApi.svelte', () => ({
    forageStorage: {
        createAuth: createAuthMock,
    },
}))

import { reportActiveChat, resetActiveChatSyncForTests } from './activeChatSync'

describe('activeChatSync', () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true }))

    beforeEach(() => {
        vi.useFakeTimers()
        resetActiveChatSyncForTests()
        createAuthMock.mockClear()
        fetchMock.mockClear()
        vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllGlobals()
    })

    it('debounces rapid switches and sends the latest active chat once', async () => {
        reportActiveChat({ characterId: 'c1', characterName: 'Bot 1', chatId: 'ch1', chatName: 'Chat 1' })
        reportActiveChat({ characterId: 'c1', characterName: 'Bot 1', chatId: 'ch2', chatName: 'Chat 2' })

        expect(fetchMock).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(160)

        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0]
        expect(url).toBe('/api/active-chat')
        expect(init?.method).toBe('POST')
        expect(JSON.parse(String(init?.body))).toEqual({
            characterId: 'c1',
            characterName: 'Bot 1',
            chatId: 'ch2',
            chatName: 'Chat 2',
        })
    })

    it('deduplicates identical consecutive snapshots', async () => {
        reportActiveChat({ characterId: 'c1', characterName: 'Bot 1', chatId: 'ch1', chatName: 'Chat 1' }, { immediate: true })
        await vi.runAllTimersAsync()
        expect(fetchMock).toHaveBeenCalledTimes(1)

        reportActiveChat({ characterId: 'c1', characterName: 'Bot 1', chatId: 'ch1', chatName: 'Chat 1' }, { immediate: true })
        await vi.runAllTimersAsync()
        expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('ignores invalid payloads without throwing', async () => {
        reportActiveChat({ characterId: '', chatId: 'ch1' }, { immediate: true })
        reportActiveChat({ characterId: 'c1', chatId: '   ' }, { immediate: true })
        await vi.runAllTimersAsync()
        expect(fetchMock).not.toHaveBeenCalled()
    })
})
