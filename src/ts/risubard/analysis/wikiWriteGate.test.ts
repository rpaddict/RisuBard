import { describe, expect, it, vi } from 'vitest'
import { evaluateWikiWriteGate, normalizeWikiWriteGatePolicy } from './wikiWriteGate'
import { normalizeRisuBardSourceRerankerSettings, type SourceRerankerFetch } from '../sourceRerankerApi'

const googleSettings = (() => {
    const base = normalizeRisuBardSourceRerankerSettings(undefined)
    return {
        ...base,
        method: 'decisions' as const,
        decisionsProvider: 'google' as const,
        decisionsProfiles: {
            ...base.decisionsProfiles,
            google: { url: '', key: 'test-key', model: 'gemini-decision-2', minScore: 0.3 },
        },
    }
})()

describe('BardWiki write pre-gate', () => {
    it('normalizes policies safely', () => {
        expect(normalizeWikiWriteGatePolicy('event-only')).toBe('event-only')
        expect(normalizeWikiWriteGatePolicy('skip-trivial')).toBe('skip-trivial')
        expect(normalizeWikiWriteGatePolicy('unknown')).toBe('off')
    })

    it('downgrades routine turns to event-only under event-only policy and skips pure filler under skip-trivial', async () => {
        const lowFetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: {
                    has_notable_event: { type: 'noul', noul: 0.1 },
                    has_lasting_change: { type: 'noul', noul: 0.08 },
                    d0: { type: 'noul', noul: 0.05 },
                },
            },
        }))
        const docs = [{ id: 'char-aria', type: 'character', title: '아리아' }]

        const eventOnly = await evaluateWikiWriteGate({
            policy: 'event-only',
            confirmedTurnText: '[user] 안녕?\n[assistant] 좋은 아침이야.',
            canonicalDocuments: docs,
            settings: googleSettings,
            fetcher: lowFetcher,
        })
        expect(eventOnly.action).toBe('event-only')

        const skipped = await evaluateWikiWriteGate({
            policy: 'skip-trivial',
            confirmedTurnText: '[user] 안녕?\n[assistant] 좋은 아침이야.',
            canonicalDocuments: docs,
            settings: googleSettings,
            fetcher: lowFetcher,
        })
        expect(skipped.action).toBe('skip-all')
    })

    it('returns full mode with prioritized touched canonical document IDs when lasting changes occur', async () => {
        const hitFetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: {
                    has_notable_event: { type: 'noul', noul: 0.92 },
                    has_lasting_change: { type: 'noul', noul: 0.88 },
                    d0: { type: 'noul', noul: 0.12 },
                    d1: { type: 'noul', noul: 0.94 },
                },
            },
        }))
        const docs = [
            { id: 'char-aria', type: 'character', title: '아리아' },
            { id: 'char-kyle', type: 'character', title: '카일' },
        ]
        const decision = await evaluateWikiWriteGate({
            policy: 'event-only',
            confirmedTurnText: '[assistant] 카일은 은검을 부러뜨리고 맹세를 철회했다.',
            canonicalDocuments: docs,
            settings: googleSettings,
            fetcher: hitFetcher,
        })
        expect(decision.action).toBe('full')
        expect(decision.priorityDocumentIds).toEqual(['char-kyle'])
    })
})
