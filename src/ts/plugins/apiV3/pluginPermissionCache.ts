// Plugin V3 permission decisions.
// Decisions are stored under `<script hash>_<permission>`, with optional
// inheritance across verified in-app updates, short-window batching of
// concurrent permission prompts for the same plugin, and explicit per-plugin
// trust (`trustedPlugins`) manageable from plugin settings.

export type PluginPermission = 'fetchLogs' | 'db' | 'dbWrite' | 'mainDom' | 'replacer' | 'provider' | 'sendChat' | 'embedding' | 'inlay' | 'bardWikiWrite'

export type PluginPermissionDecision = 'allow' | 'deny' | 'trust' | 'dismissed'

export const pluginPermissions: PluginPermission[] = ['fetchLogs', 'db', 'dbWrite', 'mainDom', 'replacer', 'provider', 'sendChat', 'embedding', 'inlay', 'bardWikiWrite']

export async function runWithPluginPermission<T>(
    requestPermission: () => Promise<boolean>,
    onAllowed: () => Promise<T>,
    deniedResult: T,
): Promise<T> {
    if (!(await requestPermission())) {
        return deniedResult
    }

    return onAllowed()
}

const grantTimeSuffix = '_lastGrantTime'
const defaultBatchWindowMs = 150

type PluginScriptHasher = (data: Uint8Array) => Promise<string>

export function createPluginScriptHashGetter(script: string, hasher: PluginScriptHasher): () => Promise<string> {
    let scriptHash: Promise<string> | undefined

    return () => {
        scriptHash ??= hasher(new TextEncoder().encode(script))
        return scriptHash
    }
}

export function getPluginPermissionKey(scriptHash: string, permission: PluginPermission): string {
    return `${scriptHash}_${permission}`
}

export type PluginPermissionState = {
    // `<hash>_<permission>` → decision, `<hash>_<permission>_lastGrantTime` → ms.
    cache: [string, boolean | number][]
    // Plugins explicitly marked as trusted by the user.
    trustedPlugins?: string[]
    // Written by older versions, when a decision was also kept per plugin name
    // and carried over to any code under that name. No longer read.
    given?: string[]
    denied?: string[]
}

export interface PluginPermissionGateDeps {
    read(): Promise<PluginPermissionState | null>
    write(state: PluginPermissionState): Promise<void>
    remove(): Promise<void>
    // Single-permission consent dialog (legacy/simple path).
    confirm?(pluginName: string, permission: PluginPermission): Promise<boolean>
    // Batched consent dialog supporting allow, deny, trust, or dismissed.
    confirmBatch?(pluginName: string, permissions: PluginPermission[]): Promise<PluginPermissionDecision>
    // Window (ms) to collect simultaneous permission requests from the same plugin.
    batchWindowMs?: number
    // Optional expiry for 'periodically' reconfirm grants. Null disables periodic re-prompting.
    periodicReconfirmMs?: number | null
    now?: () => number
}

type PendingWaiter = {
    permission: PluginPermission
    reconfirm: boolean | 'periodically'
    resolve: (granted: boolean) => void
    reject: (error: unknown) => void
}

type PendingBatch = {
    pluginName: string
    scriptHash: string
    waiters: PendingWaiter[]
    scheduled: boolean
}

export function createPluginPermissionGate(deps: PluginPermissionGateDeps) {
    const now = deps.now ?? Date.now
    const periodicReconfirmMs = deps.periodicReconfirmMs ?? null
    const batchWindowMs = deps.batchWindowMs ?? (deps.confirmBatch ? defaultBatchWindowMs : 0)
    const decisions = new Map<string, boolean>()
    const grantTimes = new Map<string, number>()
    const trustedPlugins = new Set<string>()
    let loaded: Promise<void> | null = null
    let writing: Promise<void> = Promise.resolve()
    // Serializes permission dialogs. Every plugin shares the single global
    // alertStore, so when several plugins request permission at boot they would
    // otherwise overwrite each other's dialog — only the last one stays clickable
    // and a single click resolves all of them. The chain makes each dialog wait
    // for the previous one to finish, showing them one at a time.
    let dialogChain: Promise<unknown> = Promise.resolve()
    const pendingBatches = new Map<string, PendingBatch>()

    const load = () => loaded ??= (async () => {
        const state = await deps.read()
        for (const [key, value] of state?.cache ?? []) {
            if (typeof value === 'boolean') {
                decisions.set(key, value)
            } else if (typeof value === 'number' && key.endsWith(grantTimeSuffix) && !key.startsWith('[')) {
                // Older versions keyed grant times by JSON-encoded plugin name
                // (`["name","db"]_lastGrantTime`); those are dropped on the next write.
                grantTimes.set(key.slice(0, -grantTimeSuffix.length), value)
            }
        }
        for (const name of state?.trustedPlugins ?? []) {
            if (typeof name === 'string' && name.length > 0) {
                trustedPlugins.add(name)
            }
        }
    })()

    // Writes run in order and each sends the maps as they are when it runs, so
    // the last write always carries every decision.
    const persist = () => {
        writing = writing.catch(() => {}).then(() => {
            const nextState: PluginPermissionState = {
                cache: [
                    ...decisions,
                    ...[...grantTimes].map(([key, time]): [string, number] => [key + grantTimeSuffix, time]),
                ],
            }
            if (trustedPlugins.size > 0) {
                nextState.trustedPlugins = [...trustedPlugins].sort()
            }
            return deps.write(nextState)
        })
        return writing
    }

    const resolveKnown = (
        pluginName: string,
        scriptHash: string,
        permission: PluginPermission,
        reconfirm: boolean | 'periodically',
    ): boolean | undefined => {
        if (trustedPlugins.has(pluginName)) return true
        if (reconfirm === true) return undefined
        const key = getPluginPermissionKey(scriptHash, permission)
        if (reconfirm === 'periodically' && periodicReconfirmMs !== null) {
            const lastGrant = grantTimes.get(key)
            if (!lastGrant || now() - lastGrant > periodicReconfirmMs) return undefined
        }
        return decisions.get(key)
    }

    async function runBatchDialog(batchKey: string, batch: PendingBatch) {
        // Seal this batch right before showing the dialog so any requests arriving
        // while the user is reading the modal start a new batch.
        if (pendingBatches.get(batchKey) === batch) {
            pendingBatches.delete(batchKey)
        }

        const unresolvedPermissions: PluginPermission[] = []
        const unresolvedWaiters: PendingWaiter[] = []
        for (const waiter of batch.waiters) {
            const known = resolveKnown(batch.pluginName, batch.scriptHash, waiter.permission, waiter.reconfirm)
            if (known !== undefined) {
                waiter.resolve(known)
                continue
            }
            if (!unresolvedPermissions.includes(waiter.permission)) {
                unresolvedPermissions.push(waiter.permission)
            }
            unresolvedWaiters.push(waiter)
        }

        if (unresolvedPermissions.length === 0) return

        try {
            const decision = await deps.confirmBatch!(batch.pluginName, unresolvedPermissions)
            if (decision === 'trust') {
                trustedPlugins.add(batch.pluginName)
                const timestamp = now()
                for (const permission of unresolvedPermissions) {
                    const key = getPluginPermissionKey(batch.scriptHash, permission)
                    decisions.set(key, true)
                    if (periodicReconfirmMs !== null) grantTimes.set(key, timestamp)
                }
                await persist()
                for (const waiter of unresolvedWaiters) waiter.resolve(true)
            } else if (decision === 'allow') {
                const timestamp = now()
                for (const permission of unresolvedPermissions) {
                    const key = getPluginPermissionKey(batch.scriptHash, permission)
                    decisions.set(key, true)
                    if (periodicReconfirmMs !== null) grantTimes.set(key, timestamp)
                }
                await persist()
                for (const waiter of unresolvedWaiters) waiter.resolve(true)
            } else if (decision === 'deny') {
                for (const permission of unresolvedPermissions) {
                    const key = getPluginPermissionKey(batch.scriptHash, permission)
                    decisions.set(key, false)
                    grantTimes.delete(key)
                }
                await persist()
                for (const waiter of unresolvedWaiters) waiter.resolve(false)
            } else {
                // Dismissed/replaced by another alert: fail this call without caching a permanent denial.
                for (const waiter of unresolvedWaiters) waiter.resolve(false)
            }
        } catch (error) {
            for (const waiter of unresolvedWaiters) waiter.reject(error)
            throw error
        }
    }

    async function request(
        pluginName: string,
        scriptHash: string,
        permission: PluginPermission,
        reconfirm: boolean | 'periodically' = false,
    ): Promise<boolean> {
        // `requestPluginPermission` hands plugins this call with any string.
        if (!pluginPermissions.includes(permission)) return false
        await load()

        // Fast path: if the answer is already known, skip the serialization queue
        // entirely so cached/granted permissions never block on a pending dialog.
        const early = resolveKnown(pluginName, scriptHash, permission, reconfirm)
        if (early !== undefined) return early

        if (deps.confirmBatch) {
            const batchKey = `${pluginName}\0${scriptHash}`
            let batch = pendingBatches.get(batchKey)
            if (!batch) {
                batch = { pluginName, scriptHash, waiters: [], scheduled: false }
                pendingBatches.set(batchKey, batch)
            }

            const promise = new Promise<boolean>((resolve, reject) => {
                batch!.waiters.push({ permission, reconfirm, resolve, reject })
            })

            if (!batch.scheduled) {
                batch.scheduled = true
                const enqueue = () => {
                    const run = dialogChain.catch(() => {}).then(() => runBatchDialog(batchKey, batch!))
                    dialogChain = run.catch(() => {})
                }
                if (batchWindowMs > 0) {
                    setTimeout(enqueue, batchWindowMs)
                } else {
                    void Promise.resolve().then(enqueue)
                }
            }

            return promise
        }

        const key = getPluginPermissionKey(scriptHash, permission)
        const showDialog = async (): Promise<boolean> => {
            // Re-check under the lock: an earlier queued dialog for the same code
            // may have already answered while we were waiting our turn.
            const recheck = resolveKnown(pluginName, scriptHash, permission, reconfirm)
            if (recheck !== undefined) return recheck
            const granted = await deps.confirm!(pluginName, permission)
            decisions.set(key, granted)
            if (granted && reconfirm === 'periodically' && periodicReconfirmMs !== null) {
                grantTimes.set(key, now())
            }
            await persist()
            return granted
        }

        // Append to the dialog chain so only one permission dialog is shown at a
        // time. The chain swallows rejections, so a single failure never
        // deadlocks every later permission request.
        const run = dialogChain.catch(() => {}).then(showDialog)
        dialogChain = run.catch(() => {})
        return run
    }

    // Copies previously granted permissions from an older version of a plugin
    // to its updated code hash, without carrying over denials or unrequested grants.
    async function inheritScriptPermissions(
        previousScriptHash: string,
        nextScriptHash: string,
    ): Promise<PluginPermission[]> {
        if (!previousScriptHash || !nextScriptHash || previousScriptHash === nextScriptHash) return []
        await load()
        const inherited: PluginPermission[] = []
        const timestamp = now()
        for (const permission of pluginPermissions) {
            const prevKey = getPluginPermissionKey(previousScriptHash, permission)
            const nextKey = getPluginPermissionKey(nextScriptHash, permission)
            if (decisions.get(prevKey) === true && !decisions.has(nextKey)) {
                decisions.set(nextKey, true)
                if (periodicReconfirmMs !== null) {
                    grantTimes.set(nextKey, timestamp)
                }
                inherited.push(permission)
            }
        }
        if (inherited.length > 0) {
            await persist()
        }
        return inherited
    }

    async function getScriptPermissions(scriptHash: string): Promise<Partial<Record<PluginPermission, boolean>>> {
        await load()
        const result: Partial<Record<PluginPermission, boolean>> = {}
        for (const permission of pluginPermissions) {
            const value = decisions.get(getPluginPermissionKey(scriptHash, permission))
            if (value !== undefined) result[permission] = value
        }
        return result
    }

    async function setScriptPermission(
        scriptHash: string,
        permission: PluginPermission,
        decision: boolean | null,
    ): Promise<void> {
        if (!pluginPermissions.includes(permission)) return
        await load()
        const key = getPluginPermissionKey(scriptHash, permission)
        if (decision === null) {
            decisions.delete(key)
            grantTimes.delete(key)
        } else {
            decisions.set(key, decision)
            if (decision && periodicReconfirmMs !== null) grantTimes.set(key, now())
            else grantTimes.delete(key)
        }
        await persist()
    }

    async function isPluginTrusted(pluginName: string): Promise<boolean> {
        await load()
        return trustedPlugins.has(pluginName)
    }

    async function getTrustedPlugins(): Promise<string[]> {
        await load()
        return [...trustedPlugins].sort()
    }

    async function setPluginTrusted(pluginName: string, trusted: boolean): Promise<void> {
        if (!pluginName) return
        await load()
        const changed = trusted ? !trustedPlugins.has(pluginName) : trustedPlugins.has(pluginName)
        if (!changed) return
        if (trusted) trustedPlugins.add(pluginName)
        else trustedPlugins.delete(pluginName)
        await persist()
    }

    // Clears every decision for one version of a plugin's code (and optionally revokes trust).
    async function resetScript(scriptHash: string, pluginName?: string) {
        await load()
        for (const permission of pluginPermissions) {
            const key = getPluginPermissionKey(scriptHash, permission)
            decisions.delete(key)
            grantTimes.delete(key)
        }
        if (pluginName) {
            trustedPlugins.delete(pluginName)
        }
        await persist()
    }

    async function resetAll() {
        await load()
        decisions.clear()
        grantTimes.clear()
        trustedPlugins.clear()
        writing = writing.catch(() => {}).then(() => deps.remove())
        await writing
    }

    return {
        request,
        inheritScriptPermissions,
        getScriptPermissions,
        setScriptPermission,
        isPluginTrusted,
        getTrustedPlugins,
        setPluginTrusted,
        resetScript,
        resetAll,
    }
}
