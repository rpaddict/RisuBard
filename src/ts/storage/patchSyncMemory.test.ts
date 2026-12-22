import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, test, vi } from 'vitest'

const globalApiSource = readFileSync(resolve(process.cwd(), 'src/ts/globalApi.svelte.ts'), 'utf8')
const stylesSource = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8')

function sliceGlobalApi(startMarker: string, endMarker: string) {
    const start = globalApiSource.indexOf(startMarker)
    const end = globalApiSource.indexOf(endMarker, start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    return ts.transpile(globalApiSource.slice(start, end), { target: ts.ScriptTarget.ES2022 })
}

describe('patch-sync browser memory footprint', () => {
    test('skips eager RisuSaveEncoder initialization and deep acknowledgedDb clone when supportsPatchSync is enabled', () => {
        const initSectionStart = globalApiSource.indexOf('let encoder: RisuSaveEncoder | null = null')
        const initSectionEnd = globalApiSource.indexOf('const liveChatMetadataBaseline:', initSectionStart)
        expect(initSectionStart).toBeGreaterThan(-1)
        expect(initSectionEnd).toBeGreaterThan(initSectionStart)

        const initSection = globalApiSource.slice(initSectionStart, initSectionEnd)
        expect(initSection).toContain('if (!supportsPatchSync)')
        expect(initSection).toContain('patcher.structuralSnapshot()')
        expect(initSection).not.toContain('patcher.snapshot()')
    })

    test('rebase does not construct a persistent RisuSaveEncoder in patch-sync mode', async () => {
        const code = sliceGlobalApi(
            '    async function rebaseTrackedLocalChangesOnLatestServerDb(',
            '    async function resolveCanonicalSaveConflict(',
        )
        const encoderInit = vi.fn(async () => {})
        const patcherInit = vi.fn(async () => {})
        let local: any = { characters: [], botPresets: [], modules: [], plugins: [] }
        const remote = { characters: [], botPresets: [], modules: [], plugins: [] }
        const flags = { character: [], chat: [], root: true, botPreset: false, modules: false, plugins: false, pluginCustomStorage: false }

        const create = new Function('getDatabase', 'setDatabase', 'changeTracker', 'encoderInit', 'patcherInit', `
            let changed = false, encoder = { stale: true }, patcher = null;
            const supportsPatchSync = true;
            const safeStructuredClone = structuredClone;
            const forageStorage = { setDbEtag() {}, getItem: async () => new Uint8Array([1]) };
            const decodeRisuSave = async () => (${JSON.stringify(remote)});
            const requeueTrackedChanges = () => {};
            const convertStubsToPlaceholders = chats => chats;
            class RisuSaveEncoder { init = encoderInit }
            class RisuSavePatcher { init = patcherInit }
            ${code}
            return { rebase: rebaseTrackedLocalChangesOnLatestServerDb, getEncoder: () => encoder };
        `)

        const runtime = create(() => local, (next: any) => { local = next }, flags, encoderInit, patcherInit)
        await runtime.rebase('etag', local, structuredClone(flags))

        expect(encoderInit).not.toHaveBeenCalled()
        expect(patcherInit).toHaveBeenCalledOnce()
        expect(runtime.getEncoder()).toBeNull()
    })

    test('full-write fallback builds a transient encoder without retaining it on the outer scope', () => {
        const fallbackStart = globalApiSource.indexOf('        if (!saved) {')
        const fallbackEnd = globalApiSource.indexOf('        updateKnownChatsAfterSuccessfulSave(', fallbackStart)
        expect(fallbackStart).toBeGreaterThan(-1)
        expect(fallbackEnd).toBeGreaterThan(fallbackStart)

        const fallback = globalApiSource.slice(fallbackStart, fallbackEnd)
        expect(fallback).toContain('const fullEncoder = new RisuSaveEncoder()')
        expect(fallback).toContain('encoded = fullEncoder.encode()')
    })
})

describe('mobile root pull-to-refresh guard', () => {
    test('sets overscroll-behavior-y: contain on html, body in styles.css', () => {
        const rootRule = stylesSource.match(/html,\s*body\s*\{[\s\S]*?\}/)
        expect(rootRule?.[0]).toContain('overscroll-behavior-y: contain;')
    })
})
