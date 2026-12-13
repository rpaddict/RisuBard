import { describe, expect, it, vi } from 'vitest'
import {
    loadNarrativeMemoryWiki,
    revealWikiDocument,
    saveManualWikiDocument,
    setWikiDocumentContextMode,
    trashWikiDocument,
    retractWikiEvent,
    retractWikiEventsBySourceMessages,
    reviewCanonicalWikiDocument,
    beginBardChatUndo,
    finalizeBardChatUndo,
    getBardChatUndoStatus,
    restoreBardChatUndo,
} from './memoryWiki'

describe('loadNarrativeMemoryWiki', () => {
    it('explains a manual save conflict without replacing the draft', async () => {
        await expect(saveManualWikiDocument({
            characterId: 'character', chatId: 'chat', type: 'character',
            title: '츠구', markdown: '## 츠구', expectedContentHash: 'old',
            createAuth: async () => 'token',
            fetchImpl: vi.fn(async () => new Response('{}', { status: 409 })) as typeof fetch,
        })).rejects.toThrow('다른 변경이 저장되었습니다')
    })
    it('uses authenticated BARDCHAT undo lifecycle routes', async () => {
        const replies = [
            { started: true }, { available: true },
            { available: true }, { restored: true },
        ]
        const fetchMock = vi.fn(async (
            _input: RequestInfo | URL,
            _init?: RequestInit
        ) => new Response(
            JSON.stringify(replies.shift())
        ))
        const fetchImpl = fetchMock as unknown as typeof fetch
        const input = {
            characterId: 'character', chatId: 'chat', fetchImpl,
            createAuth: async () => 'token',
        }

        await expect(beginBardChatUndo(input)).resolves.toEqual({ started: true })
        await expect(finalizeBardChatUndo(input)).resolves.toEqual({ available: true })
        await expect(getBardChatUndoStatus(input)).resolves.toEqual({ available: true })
        await expect(restoreBardChatUndo(input)).resolves.toEqual({ restored: true })
        expect(fetchMock.mock.calls.map(([path]) => path)).toEqual([
            '/api/risubard/memory/wiki/bardchat-undo/begin',
            '/api/risubard/memory/wiki/bardchat-undo/finalize',
            '/api/risubard/memory/wiki/bardchat-undo/status',
            '/api/risubard/memory/wiki/bardchat-undo/restore',
        ])
    })

    it('saves an AI-free Markdown page through the authenticated manual route', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            id: 'concept.oath',
            type: 'concept',
            status: 'active',
            title: '성약',
            aliases: ['맹약'],
            relativePath: 'concepts/성약-oath.md',
            sourceMessageIds: [],
            created: '2026-08-08T00:00:00.000Z',
            updated: '2026-08-08T00:00:00.000Z',
            authoring: 'manual',
            content: '# 성약\n\n직접 기록.',
            links: [],
            contextMode: 'auto',
            contentHash: 'hash-oath',
        }))) as unknown as typeof fetch

        await expect(saveManualWikiDocument({
            characterId: 'character',
            chatId: 'chat',
            type: 'concept',
            title: '성약',
            aliases: ['맹약'],
            markdown: '# 성약\n\n직접 기록.',
            fetchImpl,
            createAuth: async () => 'token',
        })).resolves.toEqual(expect.objectContaining({
            id: 'concept.oath',
            authoring: 'manual',
        }))
        expect(fetchImpl).toHaveBeenCalledWith(
            '/api/risubard/memory/wiki/document/manual-save',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({
                    characterId: 'character',
                    chatId: 'chat',
                    type: 'concept',
                    title: '성약',
                    aliases: ['맹약'],
                    markdown: '# 성약\n\n직접 기록.',
                }),
            })
        )
    })

    it('updates one canonical document context mode with a hash precondition', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            id: 'concept.oath', type: 'concept', status: 'active',
            title: '성약', relativePath: 'concepts/성약-oath.md',
            sourceMessageIds: [], updated: '2026-08-09T00:00:00.000Z',
            content: '# 성약', links: [], authoring: 'manual',
            contextMode: 'always', contentHash: 'hash-next',
        }))) as unknown as typeof fetch

        await expect(setWikiDocumentContextMode({
            characterId: 'character', chatId: 'chat',
            documentId: 'concept.oath', contextMode: 'always',
            expectedContentHash: 'hash-oath', fetchImpl,
            createAuth: async () => 'token',
        })).resolves.toMatchObject({ contextMode: 'always' })
        expect(fetchImpl).toHaveBeenCalledWith(
            '/api/risubard/memory/wiki/document/context-mode',
            expect.objectContaining({
                body: JSON.stringify({
                    characterId: 'character', chatId: 'chat',
                    documentId: 'concept.oath', contextMode: 'always',
                    expectedContentHash: 'hash-oath',
                }),
            })
        )
    })

    it('moves a canonical page to trash through an authenticated request', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            id: 'concept.oath',
            trashed: true,
        }))) as unknown as typeof fetch

        await expect(trashWikiDocument({
            characterId: 'character',
            chatId: 'chat',
            documentId: 'concept.oath',
            fetchImpl,
            createAuth: async () => 'token',
        })).resolves.toEqual({ id: 'concept.oath', trashed: true })
        expect(fetchImpl).toHaveBeenCalledWith(
            '/api/risubard/memory/wiki/document/trash',
            expect.objectContaining({ method: 'POST' })
        )
    })

    it('retracts one event through an authenticated hash-guarded request', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            id: 'event.turn-1', type: 'event', status: 'retracted',
            title: '잘못된 첫 만남', relativePath: 'events/turn-1.md',
            sourceMessageIds: ['assistant-1'],
            updated: '2026-08-12T00:00:00.000Z',
            content: '# 잘못된 첫 만남', links: [], authoring: 'automatic',
            contextMode: 'auto', contentHash: 'hash-retracted',
        }))) as unknown as typeof fetch

        await expect(retractWikiEvent({
            characterId: 'character', chatId: 'chat',
            documentId: 'event.turn-1', expectedContentHash: 'hash-active',
            fetchImpl, createAuth: async () => 'token',
        })).resolves.toMatchObject({ status: 'retracted' })
        expect(fetchImpl).toHaveBeenCalledWith(
            '/api/risubard/memory/wiki/event/retract',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({
                    characterId: 'character', chatId: 'chat',
                    documentId: 'event.turn-1',
                    expectedContentHash: 'hash-active',
                }),
            })
        )
    })

    it('rejects an invalid event retraction receipt', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            id: 'event.turn-1', type: 'event', status: 'active',
            contentHash: 'hash-active',
        }))) as unknown as typeof fetch

        await expect(retractWikiEvent({
            characterId: 'character', chatId: 'chat',
            documentId: 'event.turn-1', expectedContentHash: 'hash-active',
            fetchImpl, createAuth: async () => 'token',
        })).rejects.toThrow('Invalid wiki event retraction receipt')
    })

    it('retracts events linked to confirmed messages before chat deletion', async () => {
        const fetchMock = vi.fn(async (
            _input: RequestInfo | URL,
            _init?: RequestInit,
        ) => new Response(JSON.stringify({
            retractedIds: ['event.turn-1'],
        })))
        const fetchImpl = fetchMock as unknown as typeof fetch
        const sourceMessageIds = Array.from(
            { length: 101 },
            (_, index) => `message-${index}`
        )

        await expect(retractWikiEventsBySourceMessages({
            characterId: 'character', chatId: 'chat',
            sourceMessageIds, fetchImpl,
            createAuth: async () => 'token',
        })).resolves.toEqual({ retractedIds: ['event.turn-1'] })
        expect(fetchMock).toHaveBeenCalledWith(
            '/api/risubard/memory/wiki/event/retract-sources',
            expect.objectContaining({ method: 'POST' })
        )
        const request = fetchMock.mock.calls[0]?.[1] as RequestInit
        expect(JSON.parse(String(request.body)).sourceMessageIds)
            .toEqual(sourceMessageIds)
    })

    it('accepts or reverts a canonical review through an authenticated request', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            id: 'character.lavian', type: 'character', status: 'active',
            title: '라비안', relativePath: 'characters/lavian.md',
            sourceMessageIds: ['turn-1'], updated: '2026-08-11T00:00:00.000Z',
            content: '# 라비안\n\n창을 든다.', links: [],
            authoring: 'ai-assisted', contextMode: 'auto',
            contentHash: 'hash-reviewed', reviewStatus: 'reviewed',
        }))) as unknown as typeof fetch
        await expect(reviewCanonicalWikiDocument({
            characterId: 'character', chatId: 'chat',
            documentId: 'character.lavian', action: 'accept',
            expectedContentHash: 'hash-current', fetchImpl,
            createAuth: async () => 'token',
        })).resolves.toMatchObject({ reviewStatus: 'reviewed' })
        expect(fetchImpl).toHaveBeenCalledWith(
            '/api/risubard/memory/wiki/document/review',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({
                    characterId: 'character', chatId: 'chat',
                    documentId: 'character.lavian', action: 'accept',
                    expectedContentHash: 'hash-current',
                }),
            })
        )
    })

    it('accepts a deleted receipt when reverting a newly automatic canonical', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            id: 'scene.current', reverted: true, deleted: true,
        }))) as unknown as typeof fetch
        await expect(reviewCanonicalWikiDocument({
            characterId: 'character', chatId: 'chat',
            documentId: 'scene.current', action: 'revert',
            expectedContentHash: 'hash-current', fetchImpl,
            createAuth: async () => 'token',
        })).resolves.toEqual({
            id: 'scene.current', reverted: true, deleted: true,
        })
    })

    it('requests the operating system to reveal a wiki document', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true }))) as unknown as typeof fetch

        await expect(revealWikiDocument({
            characterId: 'character',
            chatId: 'chat',
            documentId: 'character.lavian',
            fetchImpl,
            createAuth: async () => 'token',
        })).resolves.toEqual({ ok: true })
        expect(fetchImpl).toHaveBeenCalledWith(
            '/api/risubard/memory/wiki/document/reveal',
            expect.objectContaining({
                method: 'POST',
                body: JSON.stringify({
                    characterId: 'character',
                    chatId: 'chat',
                    documentId: 'character.lavian',
                }),
            })
        )
    })

    it('loads Markdown documents without a graph DTO', async () => {
        const wiki = await loadNarrativeMemoryWiki({
            characterId: 'character',
            chatId: 'chat',
            createAuth: async () => 'token',
            fetchImpl: vi.fn(async () => new Response(JSON.stringify({
                mode: 'markdown',
                wikiPath: 'C:\\Users\\reader\\RisuBard\\wiki',
                health: {
                    danglingLinks: [{ sourceId: 'event.one', target: '리나' }],
                    unlinkedDocumentIds: ['character.lavian'],
                    duplicatePassages: [{
                        documentIds: ['character.lavian', 'event.one'],
                    }],
                },
                documents: [{
                    id: 'event.one',
                    type: 'event',
                    status: 'superseded',
                    supersededBy: 'event.two',
                    title: '약속',
                    relativePath: 'events/turn-one.md',
                    sourceMessageIds: ['message-1'],
                    updated: '2026-08-08T00:00:00.000Z',
                    content: '# 약속\n\n[[리나]]가 돌아오겠다고 약속했다.',
                    links: ['리나'],
                    contextMode: 'auto',
                    contentHash: 'hash-event',
                    retrievalMetadata: { keywords: ['약속', '귀환'], storyTime: { day: 0, precision: 'origin', evidence: '이야기 시작' } },
                }, {
                    id: 'character.lavian',
                    type: 'character',
                    status: 'active',
                    title: '라비안',
                    relativePath: 'characters/라비안.md',
                    sourceMessageIds: ['message-1'],
                    updated: '2026-08-08T00:00:00.000Z',
                    content: '# 라비안\n\n현재 상태.',
                    links: [],
                    contextMode: 'always',
                    contentHash: 'hash-character',
                }],
            }))),
        })

        expect(wiki).toEqual({
            mode: 'markdown',
            wikiPath: 'C:\\Users\\reader\\RisuBard\\wiki',
            health: {
                danglingLinks: [{ sourceId: 'event.one', target: '리나' }],
                unlinkedDocumentIds: ['character.lavian'],
                duplicatePassages: [{
                    documentIds: ['character.lavian', 'event.one'],
                }],
            },
            documents: [
                expect.objectContaining({
                    title: '약속',
                    relativePath: 'events/turn-one.md',
                    links: ['리나'],
                    status: 'superseded',
                    supersededBy: 'event.two',
                    retrievalMetadata: { keywords: ['약속', '귀환'], storyTime: { day: 0, precision: 'origin', evidence: '이야기 시작' } },
                }),
                expect.objectContaining({
                    type: 'character',
                    title: '라비안',
                }),
            ],
        })
    })

    it('rejects failed responses', async () => {
        await expect(loadNarrativeMemoryWiki({
            characterId: 'character',
            chatId: 'chat',
            fetchImpl: vi.fn(async () => new Response('', {
                status: 500,
            })) as unknown as typeof fetch,
            createAuth: async () => 'auth-token',
        })).rejects.toThrow(/500/)
    })

    it('calls browser fetch with the Window-compatible global receiver', async () => {
        const fetchImpl = vi.fn(function (this: unknown) {
            expect(this).toBe(globalThis)
            return Promise.resolve(new Response(JSON.stringify({
                mode: 'markdown',
                wikiPath: '/tmp/wiki',
                health: {
                    danglingLinks: [],
                    unlinkedDocumentIds: [],
                    duplicatePassages: [],
                },
                documents: [],
            })))
        }) as unknown as typeof fetch

        await loadNarrativeMemoryWiki({
            characterId: 'character',
            chatId: 'chat',
            fetchImpl,
            createAuth: async () => 'auth-token',
        })
    })

    it('rejects an unknown memory view mode', async () => {
        await expect(loadNarrativeMemoryWiki({
            characterId: 'character',
            chatId: 'chat',
            fetchImpl: vi.fn(async () => new Response(JSON.stringify({
                mode: 'future',
                baseline: null,
            }))) as unknown as typeof fetch,
            createAuth: async () => 'auth-token',
        })).rejects.toThrow('Invalid RisuBard memory view')
    })
})
