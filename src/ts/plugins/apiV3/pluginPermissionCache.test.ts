import { describe, expect, it } from 'vitest'
import {
    createPluginPermissionGate,
    createPluginScriptHashGetter,
    pluginPermissions,
    runWithPluginPermission,
    type PluginPermission,
    type PluginPermissionDecision,
    type PluginPermissionState,
} from './pluginPermissionCache'

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const DAY = 24 * 60 * 60 * 1000

// The gate against an in-memory copy of the server state file. `restart()`
// builds a fresh gate over the same stored state, like a page reload.
function makeHarness(initial: PluginPermissionState | null = null) {
    let stored: PluginPermissionState | null = initial && structuredClone(initial)
    const events: string[] = []
    let answer: (pluginName: string, permission: PluginPermission) => boolean = () => true
    let live = 0
    let maxLive = 0
    let clock = 1_000_000

    const deps = {
        read: async () => stored && structuredClone(stored),
        write: async (state: PluginPermissionState) => { stored = structuredClone(state) },
        remove: async () => { stored = null },
        confirm: async (pluginName: string, permission: PluginPermission) => {
            events.push(`ask ${pluginName} ${permission}`)
            live++
            maxLive = Math.max(maxLive, live)
            try {
                await sleep(5)
                return answer(pluginName, permission)
            } finally {
                live--
            }
        },
        now: () => clock,
    }

    return {
        events,
        asks: () => events.filter((e) => e.startsWith('ask ')),
        stored: () => stored,
        maxLive: () => maxLive,
        setAnswer: (fn: typeof answer) => { answer = fn },
        advance: (ms: number) => { clock += ms },
        restart: () => createPluginPermissionGate(deps),
    }
}

describe('createPluginScriptHashGetter', () => {
    it('hashes the loaded plugin script only once', async () => {
        let hashCalls = 0
        const getScriptHash = createPluginScriptHashGetter('plugin-script', async (data) => {
            hashCalls++
            expect(new TextDecoder().decode(data)).toBe('plugin-script')
            return 'script-hash'
        })

        expect(hashCalls).toBe(0)
        const hashes = await Promise.all([getScriptHash(), getScriptHash(), getScriptHash()])
        expect(hashes).toEqual(['script-hash', 'script-hash', 'script-hash'])
        expect(hashCalls).toBe(1)
    })
})

describe('plugin permission gate', () => {
    it('asks once for the same code, also after a restart', async () => {
        const h = makeHarness()
        const gate = h.restart()

        expect(await gate.request('Plug', 'code-1', 'mainDom')).toBe(true)
        expect(await gate.request('Plug', 'code-1', 'mainDom')).toBe(true)
        expect(await h.restart().request('Plug', 'code-1', 'mainDom')).toBe(true)

        expect(h.asks()).toEqual(['ask Plug mainDom'])
        expect(h.stored()).toEqual({ cache: [['code-1_mainDom', true]] })
    })

    it('asks again when the code under the same name changes', async () => {
        const h = makeHarness()
        const gate = h.restart()
        await gate.request('Plug', 'code-1', 'db')

        // An update, or another plugin reinstalled under the same name.
        h.setAnswer(() => false)
        expect(await gate.request('Plug', 'code-2', 'db')).toBe(false)
        expect(h.asks()).toEqual(['ask Plug db', 'ask Plug db'])

        // The old code's grant is its own decision and is untouched.
        expect(await gate.request('Plug', 'code-1', 'db')).toBe(true)
        expect(h.asks()).toHaveLength(2)
    })

    it('keeps each permission separate', async () => {
        const h = makeHarness()
        const gate = h.restart()
        await gate.request('Plug', 'code-1', 'fetchLogs')

        h.setAnswer(() => false)
        expect(await gate.request('Plug', 'code-1', 'db')).toBe(false)
        expect(await gate.request('Plug', 'code-1', 'fetchLogs')).toBe(true)
        expect(h.asks()).toEqual(['ask Plug fetchLogs', 'ask Plug db'])
    })

    it('remembers a denial for that code across restarts', async () => {
        const h = makeHarness()
        h.setAnswer(() => false)
        const gate = h.restart()

        expect(await gate.request('Plug', 'code-1', 'mainDom')).toBe(false)
        expect(await gate.request('Plug', 'code-1', 'mainDom')).toBe(false)
        expect(await h.restart().request('Plug', 'code-1', 'mainDom')).toBe(false)
        expect(h.asks()).toEqual(['ask Plug mainDom'])

        h.setAnswer(() => true)
        expect(await gate.request('Plug', 'code-2', 'mainDom')).toBe(true)
        expect(h.asks()).toHaveLength(2)
    })

    it('keeps a granted periodic permission without re-prompting after 3 days by default', async () => {
        const h = makeHarness()
        const gate = h.restart()

        expect(await gate.request('Plug', 'code-1', 'db', 'periodically')).toBe(true)
        h.advance(10 * DAY)
        expect(await h.restart().request('Plug', 'code-1', 'db', 'periodically')).toBe(true)
        expect(h.asks()).toEqual(['ask Plug db'])
    })

    it('supports optional periodic reconfirmation while exempting trusted plugins', async () => {
        let stored: PluginPermissionState | null = null
        let clock = 1_000_000
        let asks = 0
        const makeGate = () => createPluginPermissionGate({
            read: async () => stored && structuredClone(stored),
            write: async (state) => { stored = structuredClone(state) },
            remove: async () => { stored = null },
            confirm: async () => { asks++; return true },
            periodicReconfirmMs: 3 * DAY,
            now: () => clock,
        })

        const gate = makeGate()
        expect(await gate.request('Plug', 'code-1', 'db', 'periodically')).toBe(true)
        clock += 4 * DAY
        expect(await makeGate().request('Plug', 'code-1', 'db', 'periodically')).toBe(true)
        expect(asks).toBe(2)

        const trustedGate = makeGate()
        await trustedGate.setPluginTrusted('Plug', true)
        clock += 10 * DAY
        expect(await makeGate().request('Plug', 'code-1', 'db', 'periodically')).toBe(true)
        expect(asks).toBe(2)
    })

    it('concurrent identical periodic requests prompt only once', async () => {
        const h = makeHarness()
        const gate = h.restart()

        const results = await Promise.all([1, 2, 3].map(() => gate.request('Plug', 'code-1', 'replacer', 'periodically')))

        expect(results).toEqual([true, true, true])
        expect(h.asks()).toEqual(['ask Plug replacer'])
    })

    it('ignores the name-keyed decisions of older versions but keeps their code-keyed grants', async () => {
        const h = makeHarness({
            given: [JSON.stringify(['Plug', 'db']), JSON.stringify(['Plug', 'fetchLogs']), 'Plug'],
            denied: [JSON.stringify(['Plug', 'mainDom'])],
            cache: [
                ['code-1_fetchLogs', true],
                [JSON.stringify(['Plug', 'db']) + '_lastGrantTime', 1_000_000],
            ],
        })
        const gate = h.restart()

        // Unchanged code keeps its grant without a dialog.
        expect(await gate.request('Plug', 'code-1', 'fetchLogs')).toBe(true)
        expect(h.asks()).toEqual([])
        // The name grant no longer carries over to changed code...
        expect(await gate.request('Plug', 'code-2', 'fetchLogs')).toBe(true)
        // ...and the name denial no longer blocks a fresh question.
        expect(await gate.request('Plug', 'code-1', 'mainDom')).toBe(true)
        expect(h.asks()).toEqual(['ask Plug fetchLogs', 'ask Plug mainDom'])

        // The next write drops the legacy lists and name-keyed grant times.
        expect(h.stored()).toEqual({
            cache: [['code-1_fetchLogs', true], ['code-2_fetchLogs', true], ['code-1_mainDom', true]],
        })
    })

    it('shows one dialog at a time and resolves queued duplicates with the first answer', async () => {
        const h = makeHarness()
        h.setAnswer((pluginName) => pluginName !== 'B')
        const gate = h.restart()

        const results = await Promise.all([
            gate.request('A', 'code-a', 'db'),
            gate.request('B', 'code-b', 'db'),
            gate.request('A', 'code-a', 'db'),
            gate.request('C', 'code-c', 'bardWikiWrite'),
        ])

        expect(results).toEqual([true, false, true, true])
        expect(h.maxLive()).toBe(1)
        expect(h.asks()).toEqual(['ask A db', 'ask B db', 'ask C bardWikiWrite'])
    })

    it('a failing dialog does not block later requests', async () => {
        const h = makeHarness()
        h.setAnswer((pluginName) => {
            if (pluginName === 'A') throw new Error('dialog failed')
            return true
        })
        const gate = h.restart()

        const first = gate.request('A', 'code-a', 'db')
        const second = gate.request('B', 'code-b', 'db')

        await expect(first).rejects.toThrow('dialog failed')
        expect(await second).toBe(true)
    })

    it('refuses an unknown permission without a dialog or a record', async () => {
        const h = makeHarness()
        const gate = h.restart()

        expect(await gate.request('Plug', 'code-1', 'everything' as PluginPermission)).toBe(false)
        expect(h.events).toEqual([])
        expect(h.stored()).toBeNull()
    })

    it('reset clears one version of the code; reset all removes the file', async () => {
        const h = makeHarness()
        const gate = h.restart()
        await gate.request('Plug', 'code-1', 'db', 'periodically')
        await gate.request('Plug', 'code-1', 'fetchLogs')
        await gate.request('Other', 'code-2', 'db')

        await gate.resetScript('code-1')
        expect(h.stored()).toEqual({ cache: [['code-2_db', true]] })
        await gate.request('Plug', 'code-1', 'db')
        await gate.request('Other', 'code-2', 'db')
        expect(h.asks()).toHaveLength(4)

        await gate.resetAll()
        expect(h.stored()).toBeNull()
        await gate.request('Other', 'code-2', 'db')
        expect(h.asks()).toHaveLength(5)
    })

    it('inherits only previously granted permissions onto an updated script hash', async () => {
        const h = makeHarness()
        const gate = h.restart()
        await gate.request('JevCache', 'v1-hash', 'fetchLogs')
        await gate.request('JevCache', 'v1-hash', 'db')
        h.setAnswer(() => false)
        await gate.request('JevCache', 'v1-hash', 'mainDom')

        const inherited = await gate.inheritScriptPermissions('v1-hash', 'v2-hash')
        expect(inherited).toEqual(['fetchLogs', 'db'])

        const reloaded = h.restart()
        h.setAnswer(() => true)
        // Previously granted permissions do not prompt again on v2.
        expect(await reloaded.request('JevCache', 'v2-hash', 'fetchLogs')).toBe(true)
        expect(await reloaded.request('JevCache', 'v2-hash', 'db')).toBe(true)
        expect(h.asks()).toHaveLength(3)

        // Denied or newly requested permissions still prompt on v2.
        expect(await reloaded.request('JevCache', 'v2-hash', 'mainDom')).toBe(true)
        expect(await reloaded.request('JevCache', 'v2-hash', 'replacer')).toBe(true)
        expect(h.asks()).toHaveLength(5)
    })

    it('batches concurrent permission requests for the same plugin into a single prompt', async () => {
        let stored: PluginPermissionState | null = null
        const batches: Array<{ pluginName: string, permissions: PluginPermission[] }> = []
        let decision: PluginPermissionDecision = 'allow'
        const makeGate = () => createPluginPermissionGate({
            read: async () => stored && structuredClone(stored),
            write: async (state) => { stored = structuredClone(state) },
            remove: async () => { stored = null },
            confirmBatch: async (pluginName, permissions) => {
                batches.push({ pluginName, permissions: [...permissions] })
                await sleep(5)
                return decision
            },
            batchWindowMs: 20,
        })

        const gate = makeGate()
        const results = await Promise.all([
            gate.request('JevCache', 'v1-hash', 'fetchLogs'),
            gate.request('JevCache', 'v1-hash', 'db'),
            gate.request('JevCache', 'v1-hash', 'mainDom'),
            gate.request('JevCache', 'v1-hash', 'fetchLogs'),
        ])

        expect(results).toEqual([true, true, true, true])
        expect(batches).toEqual([
            { pluginName: 'JevCache', permissions: ['fetchLogs', 'db', 'mainDom'] },
        ])
        // Subsequent requests hit cache without prompting.
        expect(await makeGate().request('JevCache', 'v1-hash', 'db')).toBe(true)
        expect(batches).toHaveLength(1)
    })

    it('remembers per-plugin trust across updates, supports manual toggles, and clears trust on reset', async () => {
        let stored: PluginPermissionState | null = null
        const batches: PluginPermission[][] = []
        let decision: PluginPermissionDecision = 'trust'
        const makeGate = () => createPluginPermissionGate({
            read: async () => stored && structuredClone(stored),
            write: async (state) => { stored = structuredClone(state) },
            remove: async () => { stored = null },
            confirmBatch: async (_pluginName, permissions) => {
                batches.push([...permissions])
                return decision
            },
            batchWindowMs: 0,
        })

        const gate = makeGate()
        expect(await gate.request('JevCache', 'v1-hash', 'fetchLogs')).toBe(true)
        expect(await gate.isPluginTrusted('JevCache')).toBe(true)
        expect(stored?.trustedPlugins).toEqual(['JevCache'])

        // Updated script hash and new permissions are allowed immediately while trusted.
        const afterRestart = makeGate()
        expect(await afterRestart.request('JevCache', 'v2-hash', 'db')).toBe(true)
        expect(await afterRestart.request('JevCache', 'v2-hash', 'bardWikiWrite')).toBe(true)
        expect(batches).toHaveLength(1)

        // Revoking trust restores per-script checks and manual permission toggles.
        await afterRestart.setPluginTrusted('JevCache', false)
        await afterRestart.setScriptPermission('v2-hash', 'fetchLogs', false)
        expect(await afterRestart.getScriptPermissions('v2-hash')).toEqual({ fetchLogs: false })
        expect(await afterRestart.request('JevCache', 'v2-hash', 'fetchLogs')).toBe(false)

        // Dismissed/replaced prompts do not persist a permanent denial.
        decision = 'dismissed'
        expect(await afterRestart.request('JevCache', 'v2-hash', 'replacer')).toBe(false)
        expect((await afterRestart.getScriptPermissions('v2-hash')).replacer).toBeUndefined()

        // Reset with plugin name also clears trust.
        await afterRestart.setPluginTrusted('JevCache', true)
        await afterRestart.resetScript('v2-hash', 'JevCache')
        expect(await afterRestart.isPluginTrusted('JevCache')).toBe(false)
        expect(await afterRestart.getScriptPermissions('v2-hash')).toEqual({})
    })

    it('supports dbWrite permission in the registry, inheritance, trust, and runWithPluginPermission', async () => {
        expect(pluginPermissions).toContain('dbWrite')

        const h = makeHarness()
        const gate = h.restart()
        expect(await gate.request('LorePlugin', 'v1', 'dbWrite', 'periodically')).toBe(true)
        expect(await gate.inheritScriptPermissions('v1', 'v2')).toEqual(['dbWrite'])
        expect(await h.restart().request('LorePlugin', 'v2', 'dbWrite', 'periodically')).toBe(true)
        expect(h.asks()).toEqual(['ask LorePlugin dbWrite'])

        let executed = false
        const denied = await runWithPluginPermission(
            async () => false,
            async () => {
                executed = true
                return 'written'
            },
            'denied',
        )
        expect(denied).toBe('denied')
        expect(executed).toBe(false)

        const allowed = await runWithPluginPermission(
            async () => true,
            async () => {
                executed = true
                return 'written'
            },
            'denied',
        )
        expect(allowed).toBe('written')
        expect(executed).toBe(true)
    })
})
