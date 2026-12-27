import { describe, expect, it } from 'vitest'
import {
    buildEpistemicLedger,
    eventKnowledgeBoundaries,
    formatEpistemicLedgerBlock,
    parseKnowledgeBoundaryLine,
    selectActiveEpistemicEntries,
} from './risubard-epistemic-ledger'
import { inquireMarkdownDocuments } from './risubard-markdown-inquiry'
import {
    formatKnowledgeBoundaryLine,
    parseMemoryWriterDraft,
    serializeMemoryWriterDraft,
} from '../../src/ts/risubard/analysis/memoryWriter'
import type { MarkdownWikiDocument } from './risubard-markdown-wiki'

function doc(overrides: Partial<MarkdownWikiDocument> & Pick<MarkdownWikiDocument, 'id' | 'type' | 'title' | 'content'>): MarkdownWikiDocument {
    return {
        status: 'active',
        aliases: [],
        relativePath: `${overrides.type}s/${overrides.id}.md`,
        created: '2026-10-01T00:00:00.000Z',
        updated: '2026-10-01T00:00:00.000Z',
        authoring: 'automatic',
        sourceMessageIds: [],
        links: [],
        contextMode: 'auto',
        contentHash: 'hash',
        ...overrides,
    }
}

describe('markdown epistemic ledger and secret boundaries', () => {
    it('parses extended characterKnowledge stances while staying backward-compatible with legacy drafts', () => {
        const extended = parseMemoryWriterDraft(JSON.stringify({
            title: '은밀한 거래',
            establishedEvents: ['엘레나가 가짜 인장을 숨겼다.'],
            stateChanges: [],
            characterKnowledge: [
                {
                    character: '알렉스',
                    topic: '가짜 인장',
                    fact: '엘레나가 진짜 인장을 빼돌렸다',
                    stance: 'hidden_from',
                    gap: '알렉스에게 숨김',
                },
                {
                    character: '마르코',
                    topic: '가짜 인장',
                    fact: '인장이 위조일지 모른다고 의심함',
                    stance: 'suspects',
                    gap: null,
                },
                {
                    character: '엘레나',
                    topic: null,
                    fact: '방에 불이 켜져 있었다',
                    stance: 'knows',
                    gap: null,
                },
            ],
            persistentFacts: [],
            openContinuity: [],
            canonicalUpdateCandidates: [],
            keywords: ['인장'],
            temporalHint: {
                elapsedDays: 0,
                evidence: '',
                timeline: 'present',
                flashbackAmount: null,
                flashbackUnit: 'day',
                calendar: '',
            },
        }))
        expect(extended.characterKnowledge).toHaveLength(3)
        expect(formatKnowledgeBoundaryLine(extended.characterKnowledge[2], 'ko')).toBeUndefined()

        const md = serializeMemoryWriterDraft(extended, 'ko')
        expect(md).toContain('### 지식 경계')
        expect(md).toContain('- 알렉스 / 가짜 인장 [은폐]: 엘레나가 진짜 인장을 빼돌렸다 (알렉스에게 숨김)')
        expect(md).toContain('- 마르코 / 가짜 인장 [추측]: 인장이 위조일지 모른다고 의심함')
        expect(md).not.toContain('방에 불이 켜져 있었다')

        const legacy = parseMemoryWriterDraft(JSON.stringify({
            title: '구형 초안',
            establishedEvents: ['대화가 오갔다.'],
            stateChanges: [],
            characterKnowledge: [{ character: '알렉스', fact: '열쇠가 없다', stance: 'believes' }],
            persistentFacts: [],
            openContinuity: [],
            canonicalUpdateCandidates: [],
        }))
        expect(legacy.characterKnowledge[0]).toEqual({
            character: '알렉스',
            fact: '열쇠가 없다',
            stance: 'believes',
        })
    })

    it('folds secrets in story order, keeps partial suspicion unresolved, and clears only on full knows', () => {
        const alex = doc({ id: 'char-alex', type: 'character', title: '알렉스', aliases: ['렉스'], content: '## 알렉스\n탐정' })
        const marco = doc({ id: 'char-marco', type: 'character', title: '마르코', content: '## 마르코\n상인' })
        const e1 = doc({
            id: 'ev-1',
            type: 'event',
            title: '인장 은폐',
            sourceMessageIds: ['m1'],
            content: [
                '## 인장 은폐',
                '### 이야기 요약',
                '- 엘레나가 진짜 인장을 숨겼다.',
                '### 지식 경계',
                '- 알렉스 / 가짜 인장 [은폐]: 진짜 인장의 행방을 숨기고 있음',
                '- 마르코 / 가짜 인장 [추측]: 위조 인장일 수 있다고 의심함',
            ].join('\n'),
        })
        const e2 = doc({
            id: 'ev-2',
            type: 'event',
            title: '마르코의 의심 지속',
            sourceMessageIds: ['m2'],
            content: [
                '## 마르코의 의심 지속',
                '### 이야기 요약',
                '- 마르코가 장부를 다시 살폈다.',
                '### 지식 경계',
                '- 마르코 / 가짜 인장 [추측]: 여전히 확증 없이 의심만 품고 있음',
            ].join('\n'),
        })
        const e3 = doc({
            id: 'ev-3',
            type: 'event',
            title: '알렉스의 진실 파악',
            sourceMessageIds: ['m3'],
            content: [
                '## 알렉스의 진실 파악',
                '### 이야기 요약',
                '- 렉스가 진짜 인장을 찾아냈다.',
                '### 지식 경계',
                '- 렉스 / 가짜 인장 [인지]: 엘레나가 숨긴 진짜 인장을 직접 발견함',
            ].join('\n'),
        })

        expect(parseKnowledgeBoundaryLine('- 렉스 / 가짜 인장 [인지]: 직접 발견')).toEqual({
            character: '렉스',
            topic: '가짜 인장',
            stance: 'knows',
            detail: '직접 발견',
        })
        expect(eventKnowledgeBoundaries(e1)).toHaveLength(2)

        const beforeReveal = buildEpistemicLedger(
            [alex, marco, e1, e2],
            new Map([['ev-1', 1], ['ev-2', 2]]),
        )
        expect(beforeReveal.byCharacterId.get('char-alex')?.[0].stance).toBe('hidden_from')
        expect(beforeReveal.byCharacterId.get('char-marco')?.[0].stance).toBe('suspects')

        const afterReveal = buildEpistemicLedger(
            [alex, marco, e1, e2, e3],
            new Map([['ev-1', 1], ['ev-2', 2], ['ev-3', 3]]),
        )
        // Alex resolved via alias '렉스' with full `knows`; Marco stays unresolved as `suspects`.
        expect(afterReveal.byCharacterId.get('char-alex')).toBeUndefined()
        expect(afterReveal.byCharacterId.get('char-marco')).toHaveLength(1)
        expect(afterReveal.byCharacterId.get('char-marco')?.[0].stance).toBe('suspects')

        const active = selectActiveEpistemicEntries({
            ledger: afterReveal,
            activeCharacterIds: new Set(['char-marco']),
            activeCharacterNames: ['마르코'],
            queryTerms: ['인장'],
        })
        const formatted = formatEpistemicLedgerBlock(active, new Map())
        expect(formatted).toContain('마르코 [partial suspicion only, #2]')
    })

    it('reserves a dedicated epistemic boundary block in inquiry even when general canon documents fill the budget', () => {
        const longProse = '알렉스의 긴 배경 설명과 일상 기록이 이어진다. '.repeat(220)
        const alex = doc({ id: 'char-alex', type: 'character', title: '알렉스', content: `## 알렉스\n### 현재 상태\n${longProse}` })
        const elena = doc({ id: 'char-elena', type: 'character', title: '엘레나', content: `## 엘레나\n### 현재 상태\n${longProse}` })
        const secretEvent = doc({
            id: 'ev-secret',
            type: 'event',
            title: '배신 모의',
            sourceMessageIds: ['m10'],
            content: [
                '## 배신 모의',
                '### 이야기 요약',
                '- 엘레나가 밤에 밀서를 보냈다.',
                '### 지식 경계',
                '- 알렉스 / 밀서 [은폐]: 엘레나가 적국에 밀서를 보낸 사실을 알렉스에게 숨기고 있음',
            ].join('\n'),
        })
        const result = inquireMarkdownDocuments({
            documents: [alex, elena, secretEvent],
            currentInput: '알렉스가 엘레나에게 오늘 밤 계획을 묻는다.',
            tokenBudget: { target: 800, events: 400, perSource: 800, maximum: 1_200 },
        })
        const epistemicSource = result.sources.find((source) => source.id === 'narrative-memory:epistemic-ledger')
        expect(epistemicSource).toBeDefined()
        expect(epistemicSource!.content).toContain('알렉스 [secret hidden from character, #1]')
        expect(epistemicSource!.content).toContain('밀서')
        expect(result.metrics.selectedTokens).toBeLessThanOrEqual(1_200)
    })
})
