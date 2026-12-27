import { describe, expect, test, vi } from 'vitest'

const state = vi.hoisted(() => ({ returnCSSError: false }))

vi.mock('../../storage/database.svelte', () => ({
    appVer: 'test',
    getCurrentCharacter: () => ({}),
    getDatabase: () => ({}),
}) as any)
vi.mock('../../stores.svelte', () => ({
    DBState: { db: state },
    selIdState: { selId: 0 },
    selectedCharID: { set: vi.fn() },
}) as any)
vi.mock('../../globalApi.svelte', () => ({
    aiWatermarkingLawApplies: () => false,
    getFileSrc: vi.fn(async (loc: string) => `/async/${loc}`),
    getFileSrcSync: vi.fn((loc: string) => (globalThis as any).__NODE__ ? `/api/asset/${Buffer.from(loc, 'utf-8').toString('hex')}` : null),
}) as any)
vi.mock('../../process/modules', () => ({
    getModuleAssets: () => [],
    getModuleAssetSources: () => [],
    getModuleLorebooks: () => [],
    getModules: () => [],
}) as any)
vi.mock('../../process/scripts', () => ({ processScriptFull: vi.fn(async (_c: any, data: string) => ({ data, emoChanged: false })) }) as any)
vi.mock('../chatVar.svelte', () => ({
    getChatVar: () => '', setChatVar: () => {}, getGlobalChatVar: () => '',
}) as any)
vi.mock('../../process/infunctions', () => ({ calcString: () => '' }) as any)
vi.mock('../../util', () => ({
    findCharacterbyId: () => undefined, getPersonaPrompt: () => '', getUserIcon: () => '',
    getUserName: () => '', pickHashRand: () => 0, replaceAsync: async (s: string) => s,
}) as any)
vi.mock('../../process/files/inlays', () => ({ getInlayInfosBatch: () => [] }) as any)
vi.mock('../../model/modellist', () => ({ getModelInfo: () => undefined }) as any)
vi.mock('../../cbs', () => ({ registerCBS: () => {} }) as any)
vi.mock('src/lang', () => ({ language: {} }))

import { invalidateAssetsCache, ParseMarkdown, resetAssetsCache, trimMarkdown } from '../parser.svelte'

const encodedStyle = (css: string) => `<risu-style>${Buffer.from(css).toString('hex')}</risu-style>`

describe('trimMarkdown Risu style decoding', () => {
    test('preserves SVG data URI CSS without reparsing it as markup', () => {
        const css = '.logo{background:url("data:image/svg+xml,<svg xmlns=\'http://www.w3.org/2000/svg\'><path d=\'M0 0h1v1H0z\'/></svg>")}'

        const output = trimMarkdown(encodedStyle(css))

        expect(output).toContain('data:image/svg+xml,<svg xmlns=')
        expect(output).toContain('<path d=')
    })

    test('preserves markup-like CSS content as CSS text', () => {
        const css = '.badge::before{content:"<em>literal markup</em>"}'

        const output = trimMarkdown(encodedStyle(css))

        expect(output).toContain('content:"<em>literal markup</em>"')
    })

    test('does not allow decoded CSS to terminate the style element and inject markup', () => {
        const css = '.badge::before{content:"</style><img src=x onerror=alert(1)>"}'

        const output = trimMarkdown(encodedStyle(css))
        const container = document.createElement('div')
        container.innerHTML = output

        expect(container.querySelector('img')).toBeNull()
        expect(output).toContain('<\\/style>')
    })

    test('keeps CSS parse diagnostics outside the style element', () => {
        state.returnCSSError = true

        const output = trimMarkdown(encodedStyle('.broken{'))

        expect(output).toMatch(/^CSS ERROR:/)
        expect(output).not.toContain('<style>')
        state.returnCSSError = false
    })

    test('does not reuse a cached CSS error result when returnCSSError changes', () => {
        const input = encodedStyle('.cache-broken{')
        state.returnCSSError = false
        expect(trimMarkdown(input)).not.toMatch(/^CSS ERROR:/)

        state.returnCSSError = true
        expect(trimMarkdown(input)).toMatch(/^CSS ERROR:/)
        state.returnCSSError = false
    })

    test('compiles identical style blocks identically even when surrounding comments bust trimCache', () => {
        const css = '.calendar-panel .day{color:#383d3c;border-radius:12px}'
        const first = trimMarkdown(`${encodedStyle(css)}<!--calendar-v1:sig-1-->`)
        const second = trimMarkdown(`${encodedStyle(css)}<!--calendar-v1:sig-2-->`)

        expect(first).toBe(second)
        expect(first).toContain('.chattext .x-risu-calendar-panel .x-risu-day{color:#383d3c;border-radius:12px;}')
    })

    test('ParseMarkdown uses ephemeral style tokens for back mode and keeps hex for notrim mode', async () => {
        const css = '.hero-card{color:#fff;background:#111;}'
        const backOutput = await ParseMarkdown(`<style>${css}</style>`, null, 'back')
        expect(backOutput).toContain('<style>.chattext .x-risu-hero-card{color:#fff;background:#111;}</style>')
        expect(backOutput).not.toContain('risu-style')

        const notrimOutput = await ParseMarkdown(`<style>${css}</style>`, null, 'notrim')
        expect(notrimOutput).toContain(`<risu-style>${Buffer.from(css).toString('hex')}</risu-style>`)
        expect(trimMarkdown(notrimOutput)).toContain('.chattext .x-risu-hero-card{color:#fff;background:#111;}')
    })

    test('ParseMarkdown resolves {{raw::...}} synchronously in Node mode and reflects asset rename after invalidation', async () => {
        const prevNode = (globalThis as any).__NODE__
        ;(globalThis as any).__NODE__ = true
        try {
            const charAssets: [string, string, string][] = [['Hero_Idle', 'assets/hero_idle.webp', 'webp']]
            const char = {
                type: 'character',
                chaId: 'test-char-node',
                additionalAssets: charAssets,
                emotionImages: [],
                customscript: [],
                triggerscript: [],
                chats: [],
                chatPage: 0,
            } as any
            resetAssetsCache(charAssets, [], [], char.chaId)

            const before = await ParseMarkdown('img={{raw::Hero_Idle}}', char, 'back')
            const expectedHex = Buffer.from('assets/hero_idle.webp', 'utf-8').toString('hex')
            expect(before).toContain(`/api/asset/${expectedHex}`)

            // Simulate CharConfig in-place rename + cache invalidation
            charAssets[0][0] = 'Hero_Victory'
            invalidateAssetsCache(charAssets, `char:${char.chaId}`)

            const afterOldName = await ParseMarkdown('img={{raw::Hero_Idle}}', char, 'back')
            expect(afterOldName).not.toContain(expectedHex)

            const afterNewName = await ParseMarkdown('img={{raw::Hero_Victory}}', char, 'back')
            expect(afterNewName).toContain(`/api/asset/${expectedHex}`)
        } finally {
            ;(globalThis as any).__NODE__ = prevNode
        }
    })
})
