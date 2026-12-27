import { beforeEach, describe, expect, it } from 'vitest'
import {
    diagnoseMeasuredCacheOutcome,
    diagnosePromptCachePrefix,
    fingerprintPromptForCache,
    observeAndDiagnosePromptCache,
    resetPromptCacheSnapshots,
} from './promptCacheDiagnostic'

describe('prompt cache one-line diagnostics', () => {
    beforeEach(() => {
        resetPromptCacheSnapshots()
    })

    it('reports preserved prefix when only trailing dynamic memory and latest user input change', () => {
        const base = [
            { role: 'system', content: 'A'.repeat(2_000), requestStatusKind: 'systemPrompt' as const },
            { role: 'user', content: 'B'.repeat(1_000), requestStatusKind: 'chatHistory' as const },
            { role: 'assistant', content: 'C'.repeat(1_000), requestStatusKind: 'chatHistory' as const },
        ]
        const first = observeAndDiagnosePromptCache('chat-1', {
            messages: [...base, { role: 'system', content: 'wiki turn 1', requestStatusKind: 'wiki' as const }, { role: 'user', content: 'hi 1' }],
            model: 'claude-sonnet',
            timestampMs: 1_000,
            wikiPlacement: 'before-latest-user',
            cachePrefixRisk: false,
        })
        expect(first.status).toBe('first')

        const second = observeAndDiagnosePromptCache('chat-1', {
            messages: [...base, { role: 'system', content: 'wiki turn 2', requestStatusKind: 'wiki' as const }, { role: 'user', content: 'hi 2' }],
            model: 'claude-sonnet',
            timestampMs: 20_000,
            wikiPlacement: 'before-latest-user',
            cachePrefixRisk: false,
        })
        expect(second.status).toBe('preserved')
        expect(second.prefixMatchPct).toBeGreaterThanOrEqual(95)
        expect(second.summary).toContain('프리픽스')
        expect(second.summary).toContain('BardWiki')
    })

    it('pinpoints early static-prefix breaks, model switches, and TTL expiry gaps', () => {
        const prev = fingerprintPromptForCache({
            messages: [
                { role: 'system', content: 'system v1', requestStatusKind: 'systemPrompt' },
                { role: 'user', content: 'history '.repeat(400), requestStatusKind: 'chatHistory' },
            ],
            model: 'gemini-3-pro',
            timestampMs: 0,
            wikiPlacement: 'before-latest-user',
        })
        const broken = fingerprintPromptForCache({
            messages: [
                { role: 'system', content: 'system v2', requestStatusKind: 'systemPrompt' },
                { role: 'user', content: 'history '.repeat(400), requestStatusKind: 'chatHistory' },
            ],
            model: 'gemini-3-pro',
            timestampMs: 30_000,
            wikiPlacement: 'before-latest-user',
        })
        const diagBroken = diagnosePromptCachePrefix(prev, broken)
        expect(diagBroken.status).toBe('prefix-broken')
        expect(diagBroken.firstChangedIndex).toBe(0)
        expect(diagBroken.summary).toContain('시스템 프롬프트')

        const expired = fingerprintPromptForCache({
            messages: [
                { role: 'system', content: 'system v1', requestStatusKind: 'systemPrompt' },
                { role: 'user', content: 'history '.repeat(400), requestStatusKind: 'chatHistory' },
            ],
            model: 'gemini-3-pro',
            timestampMs: 7 * 60 * 1_000,
            wikiPlacement: 'before-latest-user',
        })
        const diagExpired = diagnosePromptCachePrefix(prev, expired)
        expect(diagExpired.status).toBe('ttl-risk')
        expect(diagExpired.summary).toContain('7분')

        const switched = diagnosePromptCachePrefix(prev, { ...broken, model: 'claude-opus' })
        expect(switched.status).toBe('model-changed')
        expect(switched.summary).toContain('모델 변경')
    })

    it('explains measured provider cache hits, misses, TTL expiry, and prefix changes', () => {
        expect(diagnoseMeasuredCacheOutcome(undefined, {
            timestamp: '2026-12-27T01:00:00.000Z',
            model: 'claude-sonnet',
            inputTokens: 10_000,
            cachedTokens: 8_200,
        })).toContain('캐시 양호 (실측 82%')

        expect(diagnoseMeasuredCacheOutcome(
            {
                timestamp: '2026-12-27T01:00:00.000Z',
                model: 'claude-sonnet',
                inputTokens: 10_000,
                cachedTokens: 8_000,
            },
            {
                timestamp: '2026-12-27T01:08:00.000Z',
                model: 'claude-sonnet',
                inputTokens: 10_200,
                cachedTokens: 0,
            },
        )).toContain('8분 경과')

        expect(diagnoseMeasuredCacheOutcome(
            {
                timestamp: '2026-12-27T01:00:00.000Z',
                model: 'claude-sonnet',
                inputTokens: 10_000,
                cachedTokens: 8_000,
                injectionManifest: {
                    totalTokens: 10_000,
                    items: [{ kind: 'lorebook', name: 'lore', tokens: 500 }],
                },
            },
            {
                timestamp: '2026-12-27T01:01:00.000Z',
                model: 'claude-sonnet',
                inputTokens: 10_200,
                cachedTokens: 0,
                injectionManifest: {
                    totalTokens: 10_200,
                    items: [{ kind: 'lorebook', name: 'lore', tokens: 900 }],
                },
            },
        )).toContain('로어북')
    })
})
