import { get } from 'svelte/store'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./globalApi.svelte', () => ({ forageStorage: { createAuth: async () => '' } }))
vi.mock('./stores.svelte', () => ({ DBState: { db: { language: 'ko' } } }))

import { checkRisuUpdate, dismissUpdatePopup, updatePopupStore, waitForServerRestart } from './update'

const info = {
    currentVersion: '0.9.101',
    latestVersion: '0.9.102',
    hasUpdate: true,
    severity: 'optional',
    releaseUrl: '',
    releaseName: '',
    publishedAt: '',
}

describe('update popup', () => {
    beforeEach(() => {
        localStorage.clear()
        updatePopupStore.set(null)
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(info))))
    })

    it('shows the same version again when the popup closed without "later"', async () => {
        await checkRisuUpdate()
        expect(get(updatePopupStore)?.latestVersion).toBe('0.9.102')
        // An update that was started, then failed or was interrupted.
        dismissUpdatePopup()
        await checkRisuUpdate()
        expect(get(updatePopupStore)?.latestVersion).toBe('0.9.102')
    })

    it('stays hidden for a version the user put off', async () => {
        await checkRisuUpdate()
        dismissUpdatePopup(true)
        await checkRisuUpdate()
        expect(get(updatePopupStore)).toBeNull()
    })
})

describe('waitForServerRestart', () => {
    it('polls /api/update-check?local=1 and resolves once expected version responds', async () => {
        const fetchMock = vi.fn()
            .mockRejectedValueOnce(new Error('ECONNREFUSED'))
            .mockResolvedValueOnce(new Response(JSON.stringify({ currentVersion: '1.1.10', bootId: 'boot-new' })))
        vi.stubGlobal('fetch', fetchMock)

        await waitForServerRestart('1.1.10', {
            previousBootId: 'boot-old',
            previousVersion: '1.1.9',
            initialDelayMs: 0,
            pollIntervalMs: 5,
            timeoutMs: 1000,
        })

        expect(fetchMock).toHaveBeenCalledWith(
            '/api/update-check?local=1',
            expect.objectContaining({ cache: 'no-store' }),
        )
    })

    it('fails fast when a new server bootId comes up still on the old version', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
            currentVersion: '1.1.9',
            bootId: 'boot-restarted-old',
        }))))

        await expect(waitForServerRestart('1.1.10', {
            previousBootId: 'boot-original',
            previousVersion: '1.1.9',
            initialDelayMs: 0,
            pollIntervalMs: 5,
            timeoutMs: 5000,
        })).rejects.toThrow(/restarted on v1\.1\.9 instead of v1\.1\.10/i)
    })

    it('fails fast on legacy servers without bootId if old version returns repeatedly after disconnect', async () => {
        let calls = 0
        const fetchMock = vi.fn(async () => {
            calls += 1
            if (calls === 1) throw new Error('connection reset')
            return new Response(JSON.stringify({ currentVersion: '1.1.9' }))
        })
        vi.stubGlobal('fetch', fetchMock)

        await expect(waitForServerRestart('1.1.10', {
            previousVersion: '1.1.9',
            initialDelayMs: 0,
            pollIntervalMs: 5,
            timeoutMs: 5000,
        })).rejects.toThrow(/still running v1\.1\.9 instead of v1\.1\.10/i)
    })

    it('enforces per-request timeout and overall deadline when fetch hangs', async () => {
        vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })))

        const startedAt = Date.now()
        await expect(waitForServerRestart('1.1.10', {
            initialDelayMs: 0,
            pollIntervalMs: 5,
            requestTimeoutMs: 25,
            timeoutMs: 90,
        })).rejects.toThrow(/did not restart within timeout/i)
        expect(Date.now() - startedAt).toBeLessThan(1000)
    })

    it('stops immediately when aborted by caller', async () => {
        const controller = new AbortController()
        vi.stubGlobal('fetch', vi.fn((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })))

        const promise = waitForServerRestart('1.1.10', {
            initialDelayMs: 0,
            pollIntervalMs: 5,
            requestTimeoutMs: 5000,
            timeoutMs: 60000,
            signal: controller.signal,
        })
        setTimeout(() => controller.abort(), 20)
        await expect(promise).rejects.toThrow()
    })
})
