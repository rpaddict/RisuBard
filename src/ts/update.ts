import { writable, get } from "svelte/store"
import { forageStorage } from "./globalApi.svelte"
import { DBState } from "./stores.svelte"

export interface UpdateInfo {
    currentVersion: string
    latestVersion: string
    hasUpdate: boolean
    severity: 'none' | 'optional' | 'required' | 'outdated'
    releaseUrl: string
    releaseName: string
    publishedAt: string
    popupMessage?: string
    disabled?: boolean
    bootId?: string
    deploymentType?: 'portable' | 'git' | 'docker'
    canSelfUpdate?: boolean
    manualOnly?: boolean
}

export interface SelfUpdateProgress {
    step: 'checking' | 'downloading' | 'extracting' | 'replacing' | 'restarting' | 'done' | 'error' | 'reconnecting'
    progress: number | null
    message: string
}

export interface WaitForServerRestartOptions {
    previousBootId?: string
    previousVersion?: string
    timeoutMs?: number
    requestTimeoutMs?: number
    initialDelayMs?: number
    pollIntervalMs?: number
    signal?: AbortSignal
}

class RestartVersionMismatchError extends Error {}

let activeUpdateAbort: AbortController | null = null

export function cancelSelfUpdateWait() {
    activeUpdateAbort?.abort()
    activeUpdateAbort = null
    selfUpdateProgressStore.set(null)
}

/** Reactive store for update info — used by home screen and popup */
export const updateInfoStore = writable<UpdateInfo | null>(null)

/** Independent store for the update popup — does not collide with alertStore */
export const updatePopupStore = writable<UpdateInfo | null>(null)

/** Self-update progress — non-null while an update is running */
export const selfUpdateProgressStore = writable<SelfUpdateProgress | null>(null)

export async function checkRisuUpdate(): Promise<UpdateInfo | null> {
    try {
        const lang = encodeURIComponent(DBState.db?.language || '')
        const res = await fetch(`/api/update-check?lang=${lang}`)
        if (!res.ok) return null
        const data: UpdateInfo = await res.json()
        updateInfoStore.set(data)

        if (data.hasUpdate) {
            showUpdatePopupOnce(data)
        }

        return data
    } catch {
        return null
    }
}

const DISMISSED_KEY = 'risuNodeOnly_dismissedUpdateVersion'

function showUpdatePopupOnce(info: UpdateInfo) {
    const dismissed = localStorage.getItem(DISMISSED_KEY)
    if (dismissed === info.latestVersion) return
    updatePopupStore.set(info)
}

/**
 * Closes the popup. Only an explicit "later" remembers the version; an update
 * that was started but failed, was interrupted, or the page closing all leave
 * the popup to return on the next check while the version is still behind.
 */
export function dismissUpdatePopup(remember = false) {
    const info = get(updatePopupStore)
    if (remember && info) {
        try { localStorage.setItem(DISMISSED_KEY, info.latestVersion) } catch {}
    }
    updatePopupStore.set(null)
}

/** Execute self-update (portable only). Streams NDJSON progress, then waits for server restart. */
export async function executeSelfUpdate(): Promise<void> {
    activeUpdateAbort?.abort()
    const controller = new AbortController()
    activeUpdateAbort = controller
    const set = (p: SelfUpdateProgress) => selfUpdateProgressStore.set(p)
    const currentInfo = get(updateInfoStore) ?? get(updatePopupStore)
    set({ step: 'checking', progress: 0, message: 'Starting update...' })

    try {
        const auth = await forageStorage.createAuth()
        const res = await fetch('/api/self-update', {
            method: 'POST',
            headers: { 'risu-auth': auth },
            signal: controller.signal,
        })

        if (!res.ok) {
            const err = await res.json().catch(() => ({ error: 'Unknown error' }))
            throw new Error(err.error || `HTTP ${res.status}`)
        }

        // Read NDJSON stream
        const reader = res.body!.getReader()
        const decoder = new TextDecoder()
        let buf = ''

        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            buf += decoder.decode(value, { stream: true })
            const lines = buf.split('\n')
            buf = lines.pop()! // keep incomplete line in buffer
            for (const line of lines) {
                if (!line) continue
                try {
                    const progress: SelfUpdateProgress = JSON.parse(line)
                    set(progress)
                    if (progress.step === 'error') throw new Error(progress.message)
                } catch (e) {
                    if (e instanceof SyntaxError) continue
                    throw e
                }
            }
        }

        // Server is restarting — poll until the new version is actually running
        set({ step: 'reconnecting', progress: null, message: 'Waiting for server to restart...' })
        const expectedVersion = currentInfo?.latestVersion ?? ''
        await waitForServerRestart(expectedVersion, {
            previousBootId: currentInfo?.bootId,
            previousVersion: currentInfo?.currentVersion,
            signal: controller.signal,
        })

        if (controller.signal.aborted) return
        set({ step: 'done', progress: 100, message: 'Update complete!' })
    } catch (e: any) {
        if (controller.signal.aborted) return
        set({ step: 'error', progress: null, message: e.message || 'Update failed' })
    } finally {
        if (activeUpdateAbort === controller) {
            activeUpdateAbort = null
        }
    }
}

function createAbortError(): Error {
    const err = new Error('Update wait cancelled')
    err.name = 'AbortError'
    return err
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.reject(createAbortError())
    if (ms <= 0) return Promise.resolve()
    return new Promise((resolve, reject) => {
        const onAbort = () => {
            clearTimeout(timer)
            reject(createAbortError())
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort)
            resolve()
        }, ms)
        signal?.addEventListener('abort', onAbort, { once: true })
    })
}

async function fetchWithTimeout(url: string, timeoutMs: number, signal?: AbortSignal): Promise<Response> {
    if (signal?.aborted) throw createAbortError()
    const requestController = new AbortController()
    const onParentAbort = () => requestController.abort()
    signal?.addEventListener('abort', onParentAbort, { once: true })
    const timer = setTimeout(() => requestController.abort(), Math.max(1, timeoutMs))
    try {
        return await fetch(url, { cache: 'no-store', signal: requestController.signal })
    } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onParentAbort)
    }
}

export async function waitForServerRestart(
    expectedVersion: string,
    optionsOrTimeout: number | WaitForServerRestartOptions = {},
): Promise<void> {
    const options: WaitForServerRestartOptions = typeof optionsOrTimeout === 'number'
        ? { timeoutMs: optionsOrTimeout }
        : optionsOrTimeout
    const timeoutMs = options.timeoutMs ?? 180000
    const requestTimeoutMs = options.requestTimeoutMs ?? 8000
    const initialDelayMs = options.initialDelayMs ?? 3000
    const pollIntervalMs = options.pollIntervalMs ?? 2000
    const { previousBootId, previousVersion, signal } = options

    const deadline = Date.now() + timeoutMs
    // Give the server a moment to shut down before polling
    await sleepAbortable(Math.min(initialDelayMs, timeoutMs), signal)

    let sawDisconnect = false
    let sameOldVersionAfterDisconnect = 0

    while (Date.now() < deadline) {
        if (signal?.aborted) throw createAbortError()
        const remaining = deadline - Date.now()
        if (remaining <= 0) break

        try {
            const res = await fetchWithTimeout('/api/update-check?local=1', Math.min(requestTimeoutMs, remaining), signal)
            if (res.ok) {
                const data: UpdateInfo = await res.json()
                // Verify the new server is actually running the updated version,
                // not the old process still alive after a failed restart
                if (data.currentVersion === expectedVersion) return

                // If the server booted a new process (bootId changed) without
                // reaching the target version, the update failed or rolled back.
                if (previousBootId && data.bootId && data.bootId !== previousBootId && data.currentVersion !== expectedVersion) {
                    throw new RestartVersionMismatchError(
                        `Server restarted on v${data.currentVersion} instead of v${expectedVersion}. Check update.log on the server.`
                    )
                }

                // Fallback for older servers without bootId: if the connection
                // dropped and returned repeatedly on the previous version, fail fast.
                if (sawDisconnect && previousVersion && data.currentVersion === previousVersion) {
                    sameOldVersionAfterDisconnect += 1
                    if (sameOldVersionAfterDisconnect >= 3) {
                        throw new RestartVersionMismatchError(
                            `Server is still running v${data.currentVersion} instead of v${expectedVersion}. Check update.log on the server.`
                        )
                    }
                }
            } else {
                sawDisconnect = true
                sameOldVersionAfterDisconnect = 0
            }
        } catch (err) {
            if (signal?.aborted) throw err
            if (err instanceof RestartVersionMismatchError) throw err
            sawDisconnect = true
            sameOldVersionAfterDisconnect = 0
        }

        const waitRemaining = deadline - Date.now()
        if (waitRemaining <= 0) break
        await sleepAbortable(Math.min(pollIntervalMs, waitRemaining), signal)
    }
    throw new Error('Server did not restart within timeout. Check update.log on the server.')
}
