import { describe, expect, it, vi } from 'vitest'
import { createBardLoreEntry, createBardLoreSettings, type BardLoreEntry } from './bardLore'
import { collectBardLoreDecisionCandidates, selectBardLoreEntries } from './bardLoreRetrieval'
import {
    classifyBardLoreEntriesWithDecisions,
    scoreBardLoreCandidatesWithDecisions,
} from './bardLoreDecisionFilter'
import { normalizeRisuBardSourceRerankerSettings, type SourceRerankerFetch } from '../risubard/sourceRerankerApi'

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

const makeLore = (
    id: string,
    overrides: Partial<Parameters<typeof createBardLoreEntry>[0]> & { bard?: Partial<BardLoreEntry['bard']> },
) => {
    const { bard, ...rest } = overrides
    const entry = createBardLoreEntry({
        id,
        key: '',
        secondkey: '',
        comment: id,
        content: '',
        insertorder: 100,
        mode: 'normal',
        alwaysActive: false,
        selective: false,
        ...rest,
    })
    return bard ? { ...entry, bard: { ...entry.bard, ...bard } } : entry
}

describe('Grimoire Decisions filter and fast classifier', () => {
    it('promotes high-scoring semantic lore candidates and filters out incidental sparse noise', async () => {
        const entries = [
            makeLore('faction-red', {
                comment: '붉은 십자 기사단',
                key: '십자기사단',
                content: '붉은 망토와 흰 문장 제복을 입은 제국 정예 부대.',
                bard: {
                    kind: 'faction',
                    activation: 'retrieve',
                    summary: '붉은 제복과 흰 문장을 두른 제국 정예 부대',
                    tags: ['제복', '제국'],
                },
            }),
            makeLore('noise-tavern', {
                comment: '항구 주점',
                key: '항구주점',
                content: '병사들이 쉬어 가는 선술집이다.',
                bard: {
                    kind: 'location',
                    activation: 'retrieve',
                    summary: '항구 근처 선술집',
                    tags: ['선술집'],
                },
            }),
        ]
        const settings = createBardLoreSettings({ decisionFilterEnabled: true, decisionFilterMinScore: 0.4 })
        const query = '붉은 제복을 입은 병사들이 성문으로 행진해 온다.'
        const candidates = collectBardLoreDecisionCandidates({ query, priorityQuery: query, entries, settings })
        expect(candidates.map((c) => c.id)).toContain('faction-red')

        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: Object.fromEntries(candidates.map((c, idx) => [
                    `l${idx}`,
                    { type: 'noul', noul: c.id === 'faction-red' ? 0.91 : 0.12 },
                ])),
            },
        }))

        const decisionScores = await scoreBardLoreCandidatesWithDecisions({
            query,
            priorityQuery: query,
            candidates,
            settings: googleSettings,
            fetcher,
        })
        const result = selectBardLoreEntries({
            query,
            priorityQuery: query,
            entries,
            tokenCounts: { 'faction-red': 120, 'noise-tavern': 120 },
            settings,
            decisionScores,
        })

        expect(result.selected.map((s) => s.entry.id)).toEqual(['faction-red'])
        expect(result.selected[0].reason).toBe('decision')
        expect(result.excluded.find((e) => e.entry.id === 'noise-tavern')?.reason).toBe('decision-filtered')
    })

    it('classifies kind, activation, and injection in batches using choice questions', async () => {
        const entries = [
            makeLore('sys-1', { comment: '상태창 규칙', content: '[Status | HP | Location] 매 응답 끝에 출력한다.' }),
            makeLore('char-1', { comment: '아리아', key: '아리아', content: '북부 항구 출신의 은발 검사.' }),
        ]
        const fetcher = vi.fn<SourceRerankerFetch>(async () => ({
            ok: true,
            status: 200,
            data: {
                answers: {
                    k0: { type: 'choice', choice: 'system' },
                    a0: { type: 'choice', choice: 'required' },
                    i0: { type: 'choice', choice: 'full' },
                    k1: { type: 'choice', choice: 'character' },
                    a1: { type: 'choice', choice: 'retrieve' },
                    i1: { type: 'choice', choice: 'full' },
                },
            },
        }))

        const classified = await classifyBardLoreEntriesWithDecisions({
            entries,
            settings: googleSettings,
            fetcher,
        })

        expect(fetcher).toHaveBeenCalledTimes(1)
        expect(classified).toEqual([
            { id: 'sys-1', kind: 'system', activation: 'required', injection: 'full' },
            { id: 'char-1', kind: 'character', activation: 'retrieve', injection: 'full' },
        ])
    })
})
