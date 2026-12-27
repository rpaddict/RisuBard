import { writable } from 'svelte/store'
import { describe, expect, it, vi } from 'vitest'
import { isStableAlwaysActiveLore } from './lorebookStablePrefix'

const { mockDBState, mockModuleSources, mockDownloadFile, mockSelectSingleFile } = vi.hoisted(() => ({
    mockDBState: { db: {} as any },
    mockModuleSources: [] as Array<{ scopeId: string; entry: any }>,
    mockDownloadFile: vi.fn(),
    mockSelectSingleFile: vi.fn(),
}))

vi.mock('../stores.svelte', () => ({
    DBState: mockDBState,
    selectedCharID: writable(0),
}))
vi.mock('../tokenizer', () => ({
    tokenize: vi.fn(async () => 1),
}))
vi.mock('../parser/parser.svelte', () => ({
    risuChatParser: (value: string) => value,
}))
vi.mock('../util', () => ({
    findCharacterbyId: vi.fn(),
    pickHashRand: vi.fn(() => 1),
    parseKeyValue: () => [],
    selectSingleFile: mockSelectSingleFile,
}))
vi.mock('../alert', () => ({
    alertError: vi.fn(),
    notifySuccess: vi.fn(),
}))
vi.mock('../../lang', () => ({
    getCurrentLocale: () => 'en',
    language: {},
}))
vi.mock('../globalApi.svelte', () => ({
    downloadFile: mockDownloadFile,
    saveAsset: vi.fn(),
}))
vi.mock('./modules', () => ({
    getModuleLorebooks: () => [],
    getModuleLorebooksWithSources: () => mockModuleSources,
}))

import { convertImportedLorebook, exportLoreBook, importLoreBook, loadLoreBookV3Prompt } from './lorebook.svelte'
import { buildPersonaBuilderMessages, matchPersonaBuilderCharacterLorebook } from '../personaBuilder'
import { buildInjectionManifest } from '../status/requestStatus'
import { fingerprintLegacyLore, upgradeLegacyLorebook, createBardLoreSettings } from '../lorebook/bardLore'

function lore(comment: string, key: string, content: string) {
    return {
        comment,
        key,
        content,
        mode: 'normal' as const,
        insertorder: 100,
        alwaysActive: false,
        secondkey: '',
        selective: false,
        useRegex: false,
    }
}

describe('Grimoire live prompt retrieval', () => {
    it('keeps A history and local lore while B is selected during prompt retrieval', async () => {
        mockModuleSources.length = 0
        const a = { id: 'a', localLore: [lore('A lore', 'A keyword', 'A FACT')], message: [{ role: 'user', data: 'A keyword' }] }
        const b = { id: 'b', localLore: [lore('B lore', 'B keyword', 'B FACT')], message: [{ role: 'user', data: 'B keyword' }] }
        const character = { chaId: 'bot', name: 'bot', chatPage: 1, globalLore: [], chats: [a, b] }
        mockDBState.db = { username: 'user', loreBookDepth: 3, loreBookToken: 8000, characters: [character] }

        const result = await loadLoreBookV3Prompt({ character: character as any, chat: a as any })

        expect(result.actives.map(entry => entry.prompt)).toEqual(['A FACT'])
        expect(character.chatPage).toBe(1)
        expect(b.message).toEqual([{ role: 'user', data: 'B keyword' }])
    })

    it.each([0, 1, 3, 20])('injects a named character with a %s-message window and ignores disabled history', async (contextMessages) => {
        mockModuleSources.length = 0
        const sources = [
            { ...lore('카이넬 레오', '카이넬 레오', 'LEO PROFILE'), id: 'leo' },
            { ...lore('비활성 인물', '비활성 인물', 'DISABLED PROFILE'), id: 'disabled' },
        ]
        const bardLore = upgradeLegacyLorebook(sources, () => 'unused', createBardLoreSettings({ contextMessages }))
        bardLore.mode = 'bard'
        bardLore.metadata.forEach((metadata) => { metadata.kind = 'character' })
        const character = {
            chaId: 'test', name: 'test', chatPage: 0, globalLore: sources, bardLore,
            chats: [{ id: 'chat', localLore: [], message: [
                { role: 'user', data: '비활성 인물' },
                { role: 'char', data: '경계', disabled: 'allBefore' },
                { role: 'char', data: '장소 설명: 여성 전용 지역' },
                { role: 'user', data: '카이넬 레오를 만난다.' },
                { role: 'char', data: '여자 캐릭터 3명', isComment: true },
                { role: 'user', data: '비활성 인물', disabled: true },
                { role: 'char', data: '그는 지도를 펼친다.' },
            ] }],
        }
        mockDBState.db = { username: 'user', loreBookDepth: 3, loreBookToken: 8000, characters: [character] }
        const result = await loadLoreBookV3Prompt()
        expect(result.actives).toContainEqual(expect.objectContaining({
            prompt: 'LEO PROFILE', requestStatusKind: 'grimoire',
        }))
        expect(result.actives.some((active) => active.prompt === 'DISABLED PROFILE')).toBe(false)
        expect(result.matchLog.find((log) => log.source === 'Grimoire query plan')?.prompt).toBe('카이넬 레오를 만난다.')
    })

    it('uses the active first message to bootstrap ambient scene retrieval in a new chat', async () => {
        mockModuleSources.length = 0
        const sources = [
            { ...lore('학교', '학교', 'SCHOOL FACT'), id: 'school' },
            { ...lore('신입생', '', 'STUDENT PROFILE'), id: 'student' },
        ]
        const bardLore = upgradeLegacyLorebook(sources, () => 'unused', createBardLoreSettings({ contextMessages: 3 }))
        bardLore.mode = 'bard'
        bardLore.metadata[0].kind = 'location'
        bardLore.metadata[1].kind = 'character'
        bardLore.metadata[1].links = [{ targetId: 'school', relation: 'attends', retrieval: 'ambient' }]
        const character = {
            chaId: 'test',
            name: 'test',
            firstMessage: '학교 복도에서 새로운 하루가 시작된다.',
            alternateGreetings: [],
            chatPage: 0,
            globalLore: sources,
            bardLore,
            chats: [{ id: 'chat', fmIndex: -1, localLore: [], message: [
                { role: 'user', data: '주위를 둘러본다.' },
            ] }],
        }
        mockDBState.db = { username: 'user', loreBookDepth: 3, loreBookToken: 8000, characters: [character] }

        const result = await loadLoreBookV3Prompt()

        expect(result.actives.map((entry) => entry.prompt)).toEqual(expect.arrayContaining([
            'SCHOOL FACT',
            'STUDENT PROFILE',
        ]))
    })
})

function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((done) => { resolve = done })
    return { promise, resolve }
}

function importedFile(comment: string) {
    return {
        data: Buffer.from(JSON.stringify({
            type: 'risu',
            data: [lore(comment, comment, `${comment} content`)],
        })),
    }
}

describe('persona builder character lorebook search', () => {
    function prepare(entries: ReturnType<typeof lore>[], settings: Record<string, unknown> = {}) {
        mockModuleSources.splice(0, mockModuleSources.length, {
            scopeId: 'module:hidden', entry: { ...lore('Module', '', 'MODULE SECRET'), alwaysActive: true },
        })
        const character = {
            chaId: 'builder-character', name: 'Builder character', chatPage: 0,
            globalLore: entries,
            chats: [{
                id: 'chat-1', message: [{ role: 'user', data: 'chat-only keyword' }],
                localLore: [{ ...lore('Local', '', 'LOCAL SECRET'), alwaysActive: true }],
                scriptstate: { '$__internal_ka_sticky': 'true' },
            }],
            loreSettings: {
                tokenBudget: 8000, scanDepth: 1, recursiveScanning: false,
                matchingMode: 'partial', ...settings,
            },
        }
        mockDBState.db = {
            username: 'user', loreBookDepth: 5, loreBookToken: 8000,
            characters: [character],
        }
        return character
    }

    it('carries only matched entry names from the search into the request manifest', async () => {
        const character = prepare([
            lore('라이잘린 슈타우트', '라이잘린 슈타우트, 라이자, Ryza', '연금술사\n## 내부 제목'),
            lore('Unmatched', 'other', 'NOT INJECTED'),
        ])
        const userInstruction = '라이자가 나오는 셋팅에 어울리는 남자 캐릭터를 만들어 줘'
        const matched = await matchPersonaBuilderCharacterLorebook({ character: character as any, userInstruction, draft: '' })
        expect(matched).toMatchObject({
            content: expect.stringContaining('## 라이잘린 슈타우트'),
            sources: [{ kind: 'lorebook', name: '라이잘린 슈타우트', role: 'user', content: expect.stringContaining('연금술사') }],
        })
        const messages = buildPersonaBuilderMessages({
            taskInstruction: 'Create a persona', styleInstruction: '', userInstruction, draft: '',
            selections: { systemPrompt: false, characterDescription: false, characterLorebook: true, moduleLorebook: false },
            sources: {
                systemPrompt: '', characterDescription: '', moduleLorebook: '',
                characterLorebook: matched.content, characterLorebookSources: matched.sources,
            },
        })
        const manifest = await buildInjectionManifest(messages, [232, 25839], async (source) => source.content.length)
        expect(manifest.items.filter((item) => item.kind === 'lorebook')).toEqual([
            { kind: 'lorebook', name: '라이잘린 슈타우트', tokens: expect.any(Number) },
        ])
        expect(manifest.items.some((item) => item.kind === 'chatHistory')).toBe(false)
    })

    it('matches input and draft without injecting unrelated, local, or module lore', async () => {
        const character = prepare([
            lore('Input match', 'moon', 'MOON FACT'),
            lore('Draft match', 'sun', 'SUN FACT'),
            lore('Unrelated', 'chat-only', 'UNRELATED SECRET'),
            { ...lore('Always', '', 'ALWAYS FACT'), alwaysActive: true },
            { ...lore('Disabled', 'moon', 'DISABLED SECRET'), enabled: false },
            { ...lore('Folder', 'moon', 'FOLDER SECRET'), mode: 'folder' },
        ] as ReturnType<typeof lore>[])
        const before = JSON.stringify(character)
        const context = await matchPersonaBuilderCharacterLorebook({
            character: character as any, userInstruction: 'Describe the moon', draft: 'Lives near the sun',
        })
        expect(context.content).toContain('MOON FACT')
        expect(context.content).toContain('SUN FACT')
        expect(context.content).toContain('ALWAYS FACT')
        expect(context.content).not.toContain('SECRET')
        expect(JSON.stringify(character)).toBe(before)
    })

    it('reevaluates changed drafts and honors secondary keys and word boundaries', async () => {
        const character = prepare([
            { ...lore('Selective', 'alice', 'SELECTIVE FACT'), selective: true, secondkey: 'mage' },
            lore('Longer name', 'aliceford', 'WRONG NAME'),
        ], { matchingMode: 'word-boundary' })
        const input = { character: character as any, userInstruction: 'Alice, please', draft: 'A mage.' }
        expect((await matchPersonaBuilderCharacterLorebook(input)).content).toContain('SELECTIVE FACT')
        expect(await matchPersonaBuilderCharacterLorebook({ ...input, draft: 'A warrior.' })).toEqual({ content: '', sources: [] })
        expect(await matchPersonaBuilderCharacterLorebook({ ...input, userInstruction: 'Alicea' })).toEqual({ content: '', sources: [] })
    })

    it('uses chat decorators, recursive scanning, and token priority without mutating activation state', async () => {
        const character = prepare([
            { ...lore('Seed', 'seed', '@@keep_activate_after_match\nbridge'), id: 'seed', insertorder: 300 },
            { ...lore('Bridge', 'bridge', 'BRIDGE FACT'), insertorder: 200 },
            { ...lore('Sticky', 'absent', '@@keep_activate_after_match\nSTICKY SECRET'), id: 'sticky' },
            lore('Excluded', 'seed', '@@exclude_keys blocked\nEXCLUDED SECRET'),
            lore('Low priority', 'seed', 'BUDGET SECRET'),
        ] as ReturnType<typeof lore>[], { recursiveScanning: true, maxRecursionSteps: 2, tokenBudget: 2 })
        const before = JSON.stringify(character)
        const context = await matchPersonaBuilderCharacterLorebook({
            character: character as any, userInstruction: 'seed blocked', draft: '',
        })
        expect(context.content).toContain('bridge')
        expect(context.content).toContain('BRIDGE FACT')
        expect(context.content).not.toContain('SECRET')
        expect(context.content).not.toContain('@@')
        expect(JSON.stringify(character)).toBe(before)
    })

    it('does not fall back to the selected chat when no character or no keys match', async () => {
        const character = prepare([lore('Unrelated', 'chat-only', 'SECRET')])
        expect(await matchPersonaBuilderCharacterLorebook({ userInstruction: 'other', draft: '' })).toEqual({ content: '', sources: [] })
        expect(await matchPersonaBuilderCharacterLorebook({
            character: character as any, userInstruction: 'other', draft: '',
        })).toEqual({ content: '', sources: [] })
    })
})

describe('lorebook recursion steps', () => {
    it('uses bounded Bard Lore entries instead of analyzed always-active character lore', async () => {
        mockModuleSources.length = 0
        const bardEntry = (id: string, content: string, activation: string, aliases: string[] = [], tags: string[] = []) => ({
            ...lore(id, aliases.join(', '), content),
            id,
            bard: {
                sourceLegacyId: id,
                sourceHash: id,
                kind: activation === 'required' ? 'system' : 'location',
                activation,
                aliases,
                tags,
                summary: '',
                facets: [],
                injection: 'full',
                links: [],
            },
        })
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 1,
            characters: [{
                chaId: 'bard-character',
                name: 'storywriter',
                chatPage: 0,
                globalLore: [
                    { ...lore('format', '', 'STATUS FORMAT'), id: 'format' },
                    { ...lore('mall', '', 'MALL DATE FACT'), id: 'mall' },
                    { ...lore('dorm', '', 'DORM FACT'), id: 'dorm' },
                    { ...lore('Legacy dump', '', 'LEGACY WORLD DUMP'), id: 'dump', alwaysActive: true },
                ],
                bardLore: {
                    schemaVersion: 2,
                    mode: 'bard',
                    settings: { targetTokens: 20, maximumTokens: 30, maxEntries: 3, contextMessages: 2 },
                    metadata: [
                        bardEntry('format', 'STATUS FORMAT', 'required').bard,
                        bardEntry('mall', 'MALL DATE FACT', 'retrieve', [], ['시내']).bard,
                        bardEntry('dorm', 'DORM FACT', 'retrieve', [], ['기숙사']).bard,
                        { ...bardEntry('dump', 'LEGACY WORLD DUMP', 'retrieve', [], ['세계']).bard, summary: '세계 설정 덤프' },
                    ],
                    derivedEntries: [],
                },
                chats: [{
                    localLore: [],
                    message: [
                        { role: 'user', data: '시내로 가자' },
                        { role: 'user', data: '좋아' },
                    ],
                }],
                loreSettings: {
                    tokenBudget: 1,
                    scanDepth: 3,
                    recursiveScanning: true,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()
        const prompts = result.actives.map((entry) => entry.prompt)

        expect(prompts).toEqual(expect.arrayContaining(['STATUS FORMAT', 'MALL DATE FACT']))
        expect(result.actives.map((entry) => [entry.source, entry.requestStatusKind])).toEqual(expect.arrayContaining([
            ['format', 'grimoireRequired'],
            ['mall', 'grimoire'],
        ]))
        expect(result.matchLog.some((entry) => entry.source === 'Grimoire query plan')).toBe(true)
        expect(prompts).not.toContain('DORM FACT')
        expect(prompts.join('\n')).not.toContain('LEGACY')
    })

    it('skips local and module lorebook entries duplicated by active Grimoire entries while preserving distinct entries', async () => {
        mockModuleSources.length = 0
        mockModuleSources.push(
            {
                scopeId: 'module:beyond',
                entry: { ...lore('최우선주의사항', '', 'TOP PRIORITY RULES\r\nLINE 2'), alwaysActive: true },
            },
            {
                scopeId: 'module:beyond',
                entry: { ...lore('모듈 고유 규칙', '', 'MODULE ONLY RULE'), alwaysActive: true },
            },
        )
        mockDBState.db = {
            username: 'user',
            loreBookToken: 2000,
            loreBookDepth: 3,
            characters: [{
                chaId: 'char-grimoire-dedup',
                name: '비욘드',
                chatPage: 0,
                globalLore: [
                    { ...lore('최우선주의사항', '', 'TOP PRIORITY RULES\nLINE 2'), id: 'top-rule', alwaysActive: true },
                    { ...lore('New Lore 56', '', 'SYSTEM RULE 56'), id: 'lore-56', alwaysActive: true },
                ],
                bardLore: {
                    mode: 'bard',
                    schemaVersion: 2,
                    settings: {
                        targetTokens: 200,
                        maximumTokens: 500,
                        maxEntries: 5,
                        contextMessages: 4,
                        maxExpansionHops: 1,
                        maxExpansionEntries: 1,
                    },
                    metadata: [
                        {
                            sourceLegacyId: 'top-rule',
                            sourceHash: 'top-rule',
                            kind: 'system',
                            activation: 'required',
                            aliases: [],
                            tags: [],
                            summary: '',
                            facets: [],
                            injection: 'full',
                            links: [],
                        },
                        {
                            sourceLegacyId: 'lore-56',
                            sourceHash: 'lore-56',
                            kind: 'system',
                            activation: 'required',
                            aliases: [],
                            tags: [],
                            summary: '',
                            facets: [],
                            injection: 'full',
                            links: [],
                        },
                    ],
                    derivedEntries: [],
                },
                chats: [{
                    id: 'chat-dedup',
                    localLore: [
                        { ...lore('New Lore 56', '', '  SYSTEM RULE 56  '), alwaysActive: true },
                        { ...lore('채팅 메모', '', 'CHAT ONLY FACT'), alwaysActive: true },
                    ],
                    message: [
                        { role: 'user', data: '안녕' },
                    ],
                }],
                loreSettings: {
                    tokenBudget: 2000,
                    scanDepth: 3,
                    recursiveScanning: true,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()

        const summary = result.actives.map((entry) => [entry.source, entry.requestStatusKind, entry.prompt])
        expect(summary).toHaveLength(4)
        expect(summary).toEqual(expect.arrayContaining([
            ['최우선주의사항', 'grimoireRequired', 'TOP PRIORITY RULES\nLINE 2'],
            ['New Lore 56', 'grimoireRequired', 'SYSTEM RULE 56'],
            ['채팅 메모', 'lorebook', 'CHAT ONLY FACT'],
            ['모듈 고유 규칙', 'lorebook', 'MODULE ONLY RULE'],
        ]))
    })

    it('gives the latest user input priority when selecting bounded Grimoire entries', async () => {
        mockModuleSources.length = 0
        const sources = [
            { ...lore('Haania', 'Haania, Hanya', 'HAANIA FACT'), id: 'haania' },
            { ...lore('Lilia', 'Lilia', 'LILIA FACT'), id: 'lilia' },
            { ...lore('Game Over', 'game over, gameover', 'GAME OVER INSTRUCTIONS'), id: 'game-over' },
        ]
        const metadata = sources.map((source) => ({
            sourceLegacyId: source.id,
            sourceHash: source.id,
            kind: 'other',
            activation: 'retrieve',
            aliases: [],
            tags: [],
            summary: '',
            facets: [],
            injection: 'full',
            links: [],
        }))
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 8_000,
            characters: [{
                chaId: 'bard-character',
                name: 'storywriter',
                chatPage: 0,
                globalLore: sources,
                bardLore: {
                    schemaVersion: 2,
                    mode: 'bard',
                    settings: { targetTokens: 2, maximumTokens: 3, maxEntries: 3, contextMessages: 3 },
                    metadata,
                    derivedEntries: [],
                },
                chats: [{
                    localLore: [],
                    message: [
                        { role: 'user', data: 'Haania가 보였다.' },
                        { role: 'char', data: 'Lilia가 쓰러졌다.' },
                        { role: 'user', data: 'game over' },
                    ],
                }],
                loreSettings: {
                    tokenBudget: 8_000,
                    scanDepth: 3,
                    recursiveScanning: false,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()

        expect(result.actives).toContainEqual(expect.objectContaining({
            prompt: 'GAME OVER INSTRUCTIONS',
            source: 'Game Over',
            requestStatusKind: 'grimoire',
        }))
    })

    it('keeps alwaysActive false on retrieved Grimoire entries and only treats required entries as stable prefix lore', async () => {
        mockModuleSources.length = 0
        const sources = [
            { ...lore('World Rule', '', 'WORLD RULE'), id: 'world-rule', alwaysActive: true },
            { ...lore('Haania', 'Haania', 'HAANIA FACT'), id: 'haania', alwaysActive: false },
        ]
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 8_000,
            characters: [{
                chaId: 'bard-character',
                name: 'storywriter',
                chatPage: 0,
                globalLore: sources,
                bardLore: {
                    schemaVersion: 2,
                    mode: 'bard',
                    settings: { targetTokens: 100, maximumTokens: 200, maxEntries: 5, contextMessages: 3 },
                    metadata: [
                        {
                            sourceLegacyId: 'world-rule',
                            sourceHash: 'world-rule',
                            kind: 'rule',
                            activation: 'required',
                            aliases: [],
                            tags: [],
                            summary: '',
                            facets: [],
                            injection: 'full',
                            links: [],
                        },
                        {
                            sourceLegacyId: 'haania',
                            sourceHash: 'haania',
                            kind: 'character',
                            activation: 'retrieve',
                            aliases: [],
                            tags: [],
                            summary: '',
                            facets: [],
                            injection: 'full',
                            links: [],
                        },
                    ],
                    derivedEntries: [],
                },
                chats: [{
                    localLore: [],
                    message: [{ role: 'user', data: 'Haania가 나타났다.' }],
                }],
                loreSettings: {
                    tokenBudget: 8_000,
                    scanDepth: 3,
                    recursiveScanning: false,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()
        const requiredActive = result.actives.find((entry) => entry.source === 'World Rule')
        const retrievedActive = result.actives.find((entry) => entry.source === 'Haania')

        expect(requiredActive).toBeDefined()
        expect(retrievedActive).toBeDefined()
        expect(requiredActive?.requestStatusKind).toBe('grimoireRequired')
        expect(retrievedActive?.requestStatusKind).toBe('grimoire')
        expect(retrievedActive?.sourceIdentity.entry.alwaysActive).toBe(false)
        expect(isStableAlwaysActiveLore(requiredActive!)).toBe(true)
        expect(isStableAlwaysActiveLore(retrievedActive!)).toBe(false)
    })

    it('returns BardWiki character hints for model-visible Grimoire lore', async () => {
        mockModuleSources.length = 0
        const source = { ...lore('Haania', '', 'Name: Haania (Hanya)'), id: 'haania' }
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 8_000,
            characters: [{
                chaId: 'bard-character',
                name: 'storywriter',
                chatPage: 0,
                globalLore: [source],
                bardLore: {
                    schemaVersion: 2,
                    mode: 'bard',
                    settings: {
                        targetTokens: 4_000,
                        maximumTokens: 8_000,
                        maxEntries: 12,
                        contextMessages: 3,
                    },
                    metadata: [{
                        sourceLegacyId: 'haania',
                        sourceHash: fingerprintLegacyLore(
                            source as Parameters<typeof fingerprintLegacyLore>[0]
                        ),
                        kind: 'character',
                        activation: 'required',
                        aliases: ['Haania', 'Hania', '하니아', 'Hanya', '수녀'],
                        tags: [],
                        summary: '리리아를 헌신적으로 돌보는 보조 수녀',
                        facets: [],
                        injection: 'full',
                        links: [],
                    }],
                    derivedEntries: [],
                },
                chats: [{
                    localLore: [],
                    message: [
                        { role: 'char', data: '리리아가 숨을 몰아쉰다.' },
                        { role: 'user', data: '손을 뻗는다.' },
                    ],
                }],
                loreSettings: {
                    tokenBudget: 8_000,
                    scanDepth: 3,
                    recursiveScanning: false,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()

        expect(result.actives.map((entry) => entry.source)).toContain('Haania')
        expect(result.bardWikiEntityHints).toEqual([{
            kind: 'character',
            names: ['Haania', 'Hania', '하니아', 'Hanya', '수녀'],
        }])
    })

    it('returns BardWiki character hints for model-visible legacy character lore', async () => {
        mockModuleSources.length = 0
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 8_000,
            characters: [{
                chaId: 'legacy-character',
                name: 'storywriter',
                chatPage: 0,
                globalLore: [{
                    ...lore('Haania', 'Hania,하니아,Hanya,수녀', 'Name: Haania (Hanya)'),
                    alwaysActive: true,
                }],
                chats: [{
                    localLore: [],
                    message: [{ role: 'user', data: '손을 뻗는다.' }],
                }],
                loreSettings: {
                    tokenBudget: 8_000,
                    scanDepth: 3,
                    recursiveScanning: false,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()

        expect(result.bardWikiEntityHints).toEqual([{
            kind: 'character',
            names: ['Haania', 'Hania', '하니아', 'Hanya', '수녀'],
        }])
    })

    it('tolerates a missing secondary key in model-visible legacy character lore', async () => {
        mockModuleSources.length = 0
        const legacyEntry = {
            ...lore('Official Proper Noun Glossary', 'proper noun,transliteration', 'Glossary body'),
            alwaysActive: true,
        }
        delete (legacyEntry as Partial<typeof legacyEntry>).secondkey
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 8_000,
            characters: [{
                chaId: 'legacy-character',
                name: 'storywriter',
                chatPage: 0,
                globalLore: [legacyEntry],
                chats: [{
                    localLore: [],
                    message: [{ role: 'user', data: 'continue' }],
                }],
                loreSettings: {
                    tokenBudget: 8_000,
                    scanDepth: 3,
                    recursiveScanning: false,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()

        expect(result.bardWikiEntityHints).toEqual([{
            kind: 'character',
            names: ['Official Proper Noun Glossary', 'proper noun', 'transliteration'],
        }])
    })

    it('injects a legacy lore body for a multi-word whitespace key', async () => {
        mockModuleSources.length = 0
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 8_000,
            characters: [{
                chaId: 'game-over-character',
                name: 'storywriter',
                chatPage: 0,
                globalLore: [lore(
                    '게임 오버',
                    'game over, gameover',
                    'GAME OVER INSTRUCTIONS'
                )],
                chats: [{
                    localLore: [],
                    message: [{ role: 'user', data: 'game over' }],
                }],
                loreSettings: {
                    tokenBudget: 8_000,
                    scanDepth: 3,
                    recursiveScanning: false,
                    maxRecursionSteps: 1,
                    matchingMode: 'whitespace',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()

        expect(result.actives).toEqual([
            expect.objectContaining({
                source: '게임 오버',
                prompt: 'GAME OVER INSTRUCTIONS',
                requestStatusKind: 'lorebook',
            }),
        ])
    })

    it('does not activate newly discovered keys during the same sweep', async () => {
        mockModuleSources.length = 0
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 8000,
            characters: [{
                name: 'storywriter',
                chatPage: 0,
                globalLore: [
                    lore('alice', 'alice', 'bobby'),
                    lore('bobby', 'bobby', 'toby'),
                    lore('toby', 'toby', 'controls people'),
                ],
                chats: [{
                    localLore: [],
                    message: [{ role: 'user', data: 'alice' }],
                }],
                loreSettings: {
                    tokenBudget: 8000,
                    scanDepth: 5,
                    recursiveScanning: true,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()

        expect(result.actives.map((entry) => entry.source)).toEqual(['alice'])
    })

    it('filters disabled entries without losing character, chat, or module source identity', async () => {
        const enabledCharacter = { ...lore('Enabled character', '', 'Character prompt'), alwaysActive: true }
        const enabledChat = { ...lore('Enabled chat', '', 'Chat prompt'), alwaysActive: true }
        const enabledModule = { ...lore('Enabled module', '', 'Module prompt'), alwaysActive: true }
        mockModuleSources.splice(0, mockModuleSources.length,
            {
                scopeId: 'module:module-1',
                entry: { ...lore('Disabled module', '', 'Disabled module prompt'), alwaysActive: true, enabled: false },
            },
            { scopeId: 'module:module-1', entry: enabledModule },
        )
        mockDBState.db = {
            username: 'user',
            loreBookDepth: 5,
            loreBookToken: 8000,
            characters: [{
                chaId: 'character-1',
                name: 'storywriter',
                chatPage: 0,
                globalLore: [
                    { ...lore('Disabled character', '', 'Disabled character prompt'), alwaysActive: true, enabled: false },
                    enabledCharacter,
                ],
                chats: [{
                    id: 'chat-1',
                    localLore: [
                        { ...lore('Disabled chat', '', 'Disabled chat prompt'), alwaysActive: true, enabled: false },
                        enabledChat,
                    ],
                    message: [],
                }],
                loreSettings: {
                    tokenBudget: 8000,
                    scanDepth: 5,
                    recursiveScanning: false,
                    maxRecursionSteps: 1,
                    matchingMode: 'partial',
                },
            }],
        }

        const result = await loadLoreBookV3Prompt()

        expect(result.actives.map(({ source, prompt }) => ({ source, prompt }))).toEqual(expect.arrayContaining([
            { source: 'Enabled character', prompt: 'Character prompt' },
            { source: 'Enabled chat', prompt: 'Chat prompt' },
            { source: 'Enabled module', prompt: 'Module prompt' },
        ]))
        expect(result.actives.map((entry) => entry.prompt).join('\n')).not.toContain('Disabled')
        expect(result.activeSources.map(({ sourceIdentity }) => ({
            scopeId: sourceIdentity.scopeId,
            source: sourceIdentity.entry.comment,
        }))).toEqual([
            { scopeId: 'character:character-1', source: 'Enabled character' },
            { scopeId: 'chat:chat-1', source: 'Enabled chat' },
            { scopeId: 'module:module-1', source: 'Enabled module' },
        ])
    })
})

describe('Risu lorebook import compatibility', () => {
    it('preserves enabled state, numeric IDs, and unknown fields without backfilling missing enabled', () => {
        const rawEntries = [
            { ...lore('Disabled raw', 'raw', 'Raw disabled'), id: 17, enabled: false, unknownField: { keep: true } },
            { ...lore('Legacy raw', 'legacy', 'Raw legacy'), id: 18, unknownField: 'legacy' },
        ]

        const imported = convertImportedLorebook({ type: 'risu', data: rawEntries })

        expect(imported).toEqual(rawEntries)
        expect(imported.map((entry) => entry.enabled)).toEqual([false, undefined])
        expect(imported.map((entry) => entry.id)).toEqual([17, 18])
    })

    it('maps external disabled entries while keeping missing enabled active', () => {
        const imported = convertImportedLorebook({
            entries: {
                disabled: {
                    enabled: false,
                    key: ['disabled'],
                    comment: 'Disabled external',
                    content: 'Disabled external content',
                    order: 10,
                    constant: false,
                } as never,
                legacy: {
                    key: ['legacy'],
                    comment: 'Legacy external',
                    content: 'Legacy external content',
                    order: 20,
                    constant: false,
                } as never,
            },
        })

        expect(imported.map((entry) => entry.enabled)).toEqual([false, true])
    })

    it('serializes raw Risu enabled state, numeric IDs, and unknown fields unchanged', async () => {
        const rawEntries = [
            { ...lore('Raw export', 'raw', 'Raw export content'), id: 91, enabled: false, unknownField: { keep: true } },
        ]
        mockDBState.db = {
            characters: [{
                chatPage: 0,
                globalLore: rawEntries,
                chats: [{ localLore: [] }],
            }],
        }
        mockDownloadFile.mockReset()

        await exportLoreBook('global')

        expect(mockDownloadFile).toHaveBeenCalledOnce()
        const exported = JSON.parse(Buffer.from(mockDownloadFile.mock.calls[0][1]).toString('utf-8'))
        expect(exported).toMatchObject({ type: 'risu', ver: 1 })
        expect(exported.data).toEqual(rawEntries)
    })

    it('exports only selected entries, drops orphan folder keys, and uses unique filenames across repeated exports', async () => {
        const folder = { ...lore('Places', '\uf000folder:places', ''), mode: 'folder' as const, id: 'folder-1' }
        const child = { ...lore('Library', 'books', 'Quiet room'), id: 'child-1', folder: '\uf000folder:places' }
        const root = { ...lore('Weather', 'rain', 'Storms'), id: 'root-1' }
        mockDBState.db = {
            characters: [{
                chatPage: 0,
                globalLore: [folder, child, root],
                chats: [{ localLore: [] }],
            }],
        }
        mockDownloadFile.mockReset()

        await exportLoreBook('global', [child])
        await exportLoreBook('global', [child, root])

        expect(mockDownloadFile).toHaveBeenCalledTimes(2)
        const [firstName, firstBytes] = mockDownloadFile.mock.calls[0]
        const [secondName, secondBytes] = mockDownloadFile.mock.calls[1]
        expect(firstName).toMatch(/^lorebook_selected_export_\d{8}_\d{6}(?:_\d+)?\.json$/)
        expect(secondName).toMatch(/^lorebook_selected_export_\d{8}_\d{6}(?:_\d+)?\.json$/)
        expect(secondName).not.toBe(firstName)

        const firstPayload = JSON.parse(new TextDecoder().decode(firstBytes))
        expect(firstPayload.data).toHaveLength(1)
        expect(firstPayload.data[0]).toMatchObject({ id: 'child-1', comment: 'Library' })
        expect(firstPayload.data[0].folder).toBeUndefined()
        // Live entry must remain untouched
        expect(child.folder).toBe('\uf000folder:places')

        const secondPayload = JSON.parse(new TextDecoder().decode(secondBytes))
        expect(secondPayload.data.map((item: { id: string }) => item.id)).toEqual(['child-1', 'root-1'])
    })
})

describe('Risu lorebook import owner routing', () => {
    it('appends to the captured character current lore after character reorder and concurrent edit', async () => {
        const target = { chaId: 'char-a', chatPage: 0, globalLore: [lore('old', 'old', 'old')], chats: [] }
        const other = { chaId: 'char-b', chatPage: 0, globalLore: [], chats: [] }
        mockDBState.db = { characters: [target, other], loreBook: [{ id: 'page', data: [] }], loreBookPage: 0 }
        const picker = deferred<{ data: Buffer }>()
        mockSelectSingleFile.mockReturnValueOnce(picker.promise)

        const pending = importLoreBook('global')
        mockDBState.db.characters.reverse()
        target.globalLore = [lore('concurrent', 'concurrent', 'concurrent')]
        picker.resolve(importedFile('imported'))
        await pending

        expect(target.globalLore.map((entry) => entry.comment)).toEqual(['concurrent', 'imported'])
        expect(other.globalLore).toEqual([])
    })

    it('appends to the captured chat current lore after chat reorder and concurrent edit', async () => {
        const targetChat = { id: 'chat-a', localLore: [lore('old', 'old', 'old')] }
        const otherChat = { id: 'chat-b', localLore: [] }
        const character = {
            chaId: 'char-a',
            chatPage: 0,
            globalLore: [],
            chats: [targetChat, otherChat],
        }
        mockDBState.db = { characters: [character], loreBook: [{ id: 'page', data: [] }], loreBookPage: 0 }
        const picker = deferred<{ data: Buffer }>()
        mockSelectSingleFile.mockReturnValueOnce(picker.promise)

        const pending = importLoreBook('local')
        character.chats.reverse()
        targetChat.localLore = [lore('concurrent', 'concurrent', 'concurrent')]
        picker.resolve(importedFile('imported'))
        await pending

        expect(targetChat.localLore.map((entry) => entry.comment)).toEqual(['concurrent', 'imported'])
        expect(otherChat.localLore).toEqual([])
    })

    it('appends to the captured global page current lore after page reorder', async () => {
        const targetPage = { id: 'page-a', name: 'A', data: [lore('old', 'old', 'old')] }
        const otherPage = { id: 'page-b', name: 'B', data: [] }
        mockDBState.db = { characters: [], loreBook: [targetPage, otherPage], loreBookPage: 0 }
        const picker = deferred<{ data: Buffer }>()
        mockSelectSingleFile.mockReturnValueOnce(picker.promise)

        const pending = importLoreBook('sglobal')
        mockDBState.db.loreBook.reverse()
        targetPage.data = [lore('concurrent', 'concurrent', 'concurrent')]
        picker.resolve(importedFile('imported'))
        await pending

        expect(targetPage.data.map((entry) => entry.comment)).toEqual(['concurrent', 'imported'])
        expect(otherPage.data).toEqual([])
    })

    it('aborts when the captured owner was deleted or replaced while the picker was open', async () => {
        const target = { chaId: 'char-a', chatPage: 0, globalLore: [], chats: [] }
        mockDBState.db = { characters: [target], loreBook: [{ id: 'page', data: [] }], loreBookPage: 0 }
        const picker = deferred<{ data: Buffer }>()
        mockSelectSingleFile.mockReturnValueOnce(picker.promise)

        const pending = importLoreBook('global')
        const replacement = { chaId: 'char-a', chatPage: 0, globalLore: [], chats: [] }
        mockDBState.db.characters = [replacement]
        picker.resolve(importedFile('orphaned'))
        await pending

        expect(target.globalLore).toEqual([])
        expect(replacement.globalLore).toEqual([])
    })
})

describe('first message key search', () => {
    function greetingChat(chatOverrides: Record<string, unknown> = {}, scanDepth = 2) {
        mockModuleSources.length = 0
        const character = {
            chaId: 'greet', name: 'bot', chatPage: 0,
            firstMessage: '하이츠 얼라이언스 기숙사 로비에 모였다.',
            alternateGreetings: ['훈련장 한가운데에서 시작한다.'],
            loreSettings: { scanDepth },
            globalLore: [lore('기숙사', '기숙사', 'DORM FACT'), lore('훈련장', '훈련장', 'GYM FACT')],
            chats: [{ id: 'chat', fmIndex: -1, localLore: [], message: [{ role: 'user', data: '주위를 둘러본다.' }], ...chatOverrides }],
        }
        mockDBState.db = { username: 'user', loreBookDepth: 3, loreBookToken: 8000, characters: [character] }
        return character
    }
    const prompts = (result: Awaited<ReturnType<typeof loadLoreBookV3Prompt>>) => result.actives.map((entry) => entry.prompt)

    it('activates lore from the selected greeting on the first turn', async () => {
        greetingChat()
        const result = await loadLoreBookV3Prompt()
        expect(prompts(result)).toEqual(['DORM FACT'])
        expect(result.matchLog).toContainEqual(expect.objectContaining({ source: 'first message', activated: '기숙사' }))
    })

    it('uses the alternate greeting chosen by fmIndex', async () => {
        greetingChat({ fmIndex: 0 })
        expect(prompts(await loadLoreBookV3Prompt())).toEqual(['GYM FACT'])
    })

    it('prefers the rendered greeting from request assembly over the raw source', async () => {
        const character = greetingChat()
        const result = await loadLoreBookV3Prompt({
            character: character as any,
            chat: character.chats[0] as any,
            renderedFirstMessage: '훈련장으로 향한다.',
        })
        expect(prompts(result)).toEqual(['GYM FACT'])
    })

    it('keeps scan depth semantics: the greeting is outside a depth that the chat already fills', async () => {
        greetingChat({}, 1)
        expect(prompts(await loadLoreBookV3Prompt())).toEqual([])
    })

    it('skips the greeting when it is disabled or hidden by an allBefore marker', async () => {
        greetingChat({ firstMessageDisabled: true })
        expect(prompts(await loadLoreBookV3Prompt())).toEqual([])
        greetingChat({ message: [{ role: 'char', data: '경계', disabled: 'allBefore' }, { role: 'user', data: '주위를 둘러본다.' }] }, 5)
        expect(prompts(await loadLoreBookV3Prompt())).toEqual([])
    })

    it('searches every stored message when scan depth exceeds the chat length', async () => {
        greetingChat({ firstMessageDisabled: true, message: [
            { role: 'user', data: '훈련장에 간다.' },
            { role: 'char', data: '도착했다.' },
            { role: 'user', data: '둘러본다.' },
        ] }, 5)
        expect(prompts(await loadLoreBookV3Prompt())).toEqual(['GYM FACT'])
    })
})

describe('lorebook regex keys and activation flags', () => {
    function prepare(entries: any[], messages: string[]) {
        mockModuleSources.length = 0
        const chat = { id: 'chat', localLore: [], scriptstate: {} as Record<string, string>, message: messages.map((data) => ({ role: 'user', data })) }
        const character = { chaId: 'regex', name: 'regex', chatPage: 0, globalLore: entries, chats: [chat] }
        mockDBState.db = { username: 'user', loreBookDepth: 3, loreBookToken: 8000, characters: [character] }
        return { character, chat }
    }

    it('matches /pattern/flags and /pattern/ keys without rewriting the entry key', async () => {
        const flagged = { ...lore('Flagged', '/dragon\\s+king/i', 'FLAGGED FACT'), useRegex: true }
        const bare = { ...lore('Bare', '/castle/', 'BARE FACT'), useRegex: true }
        const notRegex = { ...lore('Not regex', 'castle', 'NOT REGEX FACT'), useRegex: true }
        const multiKey = { ...lore('Multi', '/nomatch/,/castle/', 'MULTI FACT'), useRegex: true }
        prepare([flagged, bare, notRegex, multiKey], ['The DRAGON  King rests in the castle.'])

        const result = await loadLoreBookV3Prompt()
        const prompts = result.actives.map((entry) => entry.prompt)

        expect(prompts).toEqual(expect.arrayContaining(['FLAGGED FACT', 'BARE FACT', 'MULTI FACT']))
        expect(prompts).not.toContain('NOT REGEX FACT')
        expect(flagged.key).toBe('/dragon\\s+king/i')
        expect(multiKey.key).toBe('/nomatch/,/castle/')
    })

    it('skips malformed regex keys instead of disabling the entry (legacy bots)', async () => {
        const mixedPlain = { ...lore('Mixed plain', '/dragon\\s+king/i,용왕', 'MIXED PLAIN FACT'), useRegex: true }
        const brokenFirst = { ...lore('Broken first', '/[unclosed/i,/castle/', 'BROKEN FIRST FACT'), useRegex: true }
        const onlyBroken = { ...lore('Only broken', '/[unclosed/i,castle', 'ONLY BROKEN FACT'), useRegex: true }
        prepare([mixedPlain, brokenFirst, onlyBroken], ['The DRAGON  King rests in the castle.'])

        const prompts = (await loadLoreBookV3Prompt()).actives.map((entry) => entry.prompt)

        expect(prompts).toEqual(expect.arrayContaining(['MIXED PLAIN FACT', 'BROKEN FIRST FACT']))
        expect(prompts).not.toContain('ONLY BROKEN FACT')
    })

    it('records keep-activate flags only for the entry that declared them', async () => {
        const keeper = { ...lore('Keeper', 'alpha', '@@keep_activate_after_match\nKEEPER FACT'), id: 'keeper' }
        const plain = { ...lore('Plain', 'beta', 'PLAIN FACT'), id: 'plain' }
        const { chat } = prepare([keeper, plain], ['alpha and beta'])

        const result = await loadLoreBookV3Prompt()

        expect(result.actives.map((entry) => entry.prompt)).toEqual(expect.arrayContaining(['KEEPER FACT', 'PLAIN FACT']))
        expect(chat.scriptstate['$__internal_ka_keeper']).toBe('true')
        expect(chat.scriptstate['$__internal_ka_plain']).toBeUndefined()
    })
})
