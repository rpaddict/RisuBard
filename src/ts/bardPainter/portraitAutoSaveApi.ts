// Client for server/node/portrait-autosave.cjs

export interface PortraitAutoSaveConfig {
    enabled: boolean
    folderPath: string
}

export type PortraitAutoSaveReason =
    | 'path-required'
    | 'not-absolute'
    | 'not-directory'
    | 'not-writable'
    | 'disabled'
    | 'invalid-image'
    | 'write-failed'

export type PortraitAutoSaveUpdateResult =
    | { ok: true; config: PortraitAutoSaveConfig }
    | { ok: false; reason: PortraitAutoSaveReason; error: string }

export type PortraitAutoSaveWriteResult =
    | { saved: true; filename: string; path: string; number: number }
    | { saved: false; reason: PortraitAutoSaveReason; error?: string }

export function portraitAutoSaveAvailable(): boolean {
    return !!(globalThis as { __NODE__?: boolean }).__NODE__
}

async function authHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
    const { forageStorage } = await import('../globalApi.svelte')
    return {
        'risu-auth': await forageStorage.createAuth(),
        ...extra,
    }
}

export async function getPortraitAutoSaveConfig(): Promise<PortraitAutoSaveConfig> {
    if (!portraitAutoSaveAvailable()) {
        return { enabled: false, folderPath: '' }
    }
    const response = await fetch('/api/persona-portrait/autosave', {
        headers: await authHeaders(),
    })
    if (!response.ok) {
        throw new Error(`Portrait auto-save config unavailable (${response.status})`)
    }
    const data = await response.json()
    return {
        enabled: Boolean(data?.enabled),
        folderPath: typeof data?.folderPath === 'string' ? data.folderPath : '',
    }
}

export async function savePortraitAutoSaveConfig(
    input: PortraitAutoSaveConfig,
): Promise<PortraitAutoSaveUpdateResult> {
    const response = await fetch('/api/persona-portrait/autosave', {
        method: 'PUT',
        headers: await authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(input),
    })
    const data = await response.json().catch(() => ({}))
    if (response.status === 400) {
        return {
            ok: false,
            reason: (data?.reason as PortraitAutoSaveReason) || 'not-writable',
            error: typeof data?.error === 'string' ? data.error : 'Invalid folder settings.',
        }
    }
    if (!response.ok) {
        throw new Error(typeof data?.error === 'string' ? data.error : `Failed to save auto-save settings (${response.status})`)
    }
    return {
        ok: true,
        config: {
            enabled: Boolean(data?.enabled),
            folderPath: typeof data?.folderPath === 'string' ? data.folderPath : '',
        },
    }
}

export async function savePortraitToAutoSaveFolder(
    personaName: string,
    png: Uint8Array,
): Promise<PortraitAutoSaveWriteResult> {
    if (!portraitAutoSaveAvailable()) {
        return { saved: false, reason: 'disabled' }
    }
    const response = await fetch('/api/persona-portrait/autosave/save', {
        method: 'POST',
        headers: await authHeaders({
            'Content-Type': 'application/octet-stream',
            'x-persona-name': encodeURIComponent(personaName || 'persona'),
        }),
        body: new Blob([new Uint8Array(png)], { type: 'application/octet-stream' }),
    })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) {
        return {
            saved: false,
            reason: (data?.reason as PortraitAutoSaveReason) || 'write-failed',
            error: typeof data?.error === 'string' ? data.error : `Auto-save failed (${response.status})`,
        }
    }
    return data as PortraitAutoSaveWriteResult
}
