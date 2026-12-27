import { describe, expect, test } from 'vitest'
import type { MarkdownWikiDocument } from './risubard-markdown-wiki'
import { inquireMarkdownDocuments } from './risubard-markdown-inquiry'
import { buildCanonicalLedgers, findStaleLedgerConflict, formatCharacterLedger } from './risubard-change-ledger'
import { annotateProvenanceReferences, collectReverseProvenanceRequests } from './risubard-provenance'
import { buildCharacterIdentities, formatEventPerspectiveBoundary, isEventVisibleToPerspective } from './risubard-knowledge-boundary'
import { accumulateLinkActivation, applyLateralInhibition, computeSpreadingImpulse, continuousTemporalDecayBonus } from './risubard-spreading-activation'
import { buildDiverseSlate, buildTopicalFeatureTokens } from './risubard-slate-packer'

function doc(
    input: Partial<MarkdownWikiDocument> & Pick<MarkdownWikiDocument, 'id' | 'type' | 'title' | 'content'>
): MarkdownWikiDocument {
    const folder = input.type === 'event' ? 'events'
        : input.type === 'character' ? 'characters'
        : input.type === 'item' ? 'items'
        : input.type === 'location' ? 'locations'
        : 'notes'
    return {
        status: 'active',
        aliases: [],
        sourceMessageIds: [],
        updated: '2026-12-25T00:00:00.000Z',
        links: [],
        contextMode: 'auto',
        contentHash: `hash-${input.id}`,
        relativePath: `${folder}/${input.id}.md`,
        ...input,
    }
}

describe('1. Infini Memory: generalized canonical ledger and contradiction reconciliation', () => {
    test('folds state changes for items and locations and flags stale contradicting prose', () => {
        const sword = doc({
            id: 'item-sword',
            type: 'item',
            title: '은빛 검',
            content: '## 은빛 검\n\n### 현재 상태\n\n검날은 온전하며 카일이 소지 중이다.',
        })
        const e1 = doc({
            id: 'e1',
            type: 'event',
            title: '검 수령',
            sequence: 1,
            content: '## 검 수령\n\n### 이야기 요약\n\n- 검을 받았다.\n\n### 상태 변화\n\n- 은빛 검 / 상태: 온전\n- 은빛 검 / 소유자: 카일',
        })
        const e2 = doc({
            id: 'e2',
            type: 'event',
            title: '검 파손',
            sequence: 2,
            content: '## 검 파손\n\n### 이야기 요약\n\n- 전투에서 검이 부러졌다.\n\n### 상태 변화\n\n- 은빛 검 / 상태: 파손됨',
        })

        const sequences = new Map([['e1', 1], ['e2', 2]])
        const ledgers = buildCanonicalLedgers([sword, e1, e2], sequences)
        const swordEntries = ledgers.get('item-sword')!
        expect(swordEntries[0]).toMatchObject({ item: '상태', after: '파손됨', sequence: 2, supersededValues: ['온전'] })
        expect(findStaleLedgerConflict(sword.content, swordEntries[0])).toBe('온전')

        const formatted = formatCharacterLedger(swordEntries, new Map(), undefined, sword.content)
        expect(formatted).toContain('- 상태: 파손됨 (#2) [reconciled: supersedes stale "온전" in canon]')
        expect(formatted).not.toContain('[reconciled: supersedes stale "카일"')

        const inquired = inquireMarkdownDocuments({
            documents: [sword, e1, e2],
            currentInput: '은빛 검 상태가 어때?',
        })
        const swordSource = inquired.sources.find((source) => source.id.includes('items/item-sword.md'))!
        expect(swordSource.content).toContain('[Change ledger:')
        expect(swordSource.content).toContain('파손됨 (#2) [reconciled: supersedes stale "온전" in canon]')
    })
})

describe('2. ReverieMem: perspective-bounded visibility and boundary tagging', () => {
    const alice = doc({ id: 'char-alice', type: 'character', title: '앨리스', content: '## 앨리스' })
    const bob = doc({ id: 'char-bob', type: 'character', title: '밥', content: '## 밥' })
    const secretEvent = doc({
        id: 'ev-secret',
        type: 'event',
        title: '지하실 밀약',
        sequence: 1,
        links: ['앨리스'],
        content: '## 지하실 밀약\n\n### 이야기 요약\n\n- 앨리스가 혼자 지하실에서 암구호 별빛을 숨겼다.',
    })
    const sharedEvent = doc({
        id: 'ev-shared',
        type: 'event',
        title: '광장 회동',
        sequence: 2,
        links: ['앨리스', '밥'],
        content: '## 광장 회동\n\n### 이야기 요약\n\n- 앨리스와 밥이 광장에서 암구호 이야기를 꺼냈다.',
    })

    test('tags out-of-perspective events with witnessed vs absent characters', () => {
        const identities = buildCharacterIdentities([alice, bob])
        const label = formatEventPerspectiveBoundary(secretEvent, identities, new Set(['char-bob']))
        expect(label).toBe('[Perspective boundary: witnessed by 앨리스; absent (밥) do not know these details unless told later]')
        expect(formatEventPerspectiveBoundary(sharedEvent, identities, new Set(['char-bob']))).toBeUndefined()
        expect(isEventVisibleToPerspective(secretEvent, identities, new Set(['char-bob']))).toBe(false)
        expect(isEventVisibleToPerspective(secretEvent, identities, new Set(['char-alice']))).toBe(true)

        const tagged = inquireMarkdownDocuments({
            documents: [alice, bob, secretEvent, sharedEvent],
            currentInput: '지하실 밀약 암구호 별빛을 밥에게 물어본다',
            perspectiveCharacterIds: ['char-bob'],
            perspectiveMode: 'tag',
        })
        const secretSource = tagged.sources.find((source) => source.id.includes('ev-secret.md'))!
        expect(secretSource.content).toContain('[Perspective boundary: witnessed by 앨리스; absent (밥)')
    })

    test('filters out non-witnessed events when perspectiveMode is strict', () => {
        const strict = inquireMarkdownDocuments({
            documents: [alice, bob, secretEvent, sharedEvent],
            currentInput: '지하실 밀약 암구호 별빛',
            perspectiveCharacterIds: ['char-bob'],
            perspectiveMode: 'strict',
        })
        expect(strict.sources.some((source) => source.id.includes('ev-secret.md'))).toBe(false)
        expect(strict.sources.some((source) => source.id.includes('ev-shared.md'))).toBe(true)
    })
})

describe('3. AgentMemRec: budgeted diverse slate ordering with query coverage', () => {
    test('promotes complementary query-facet documents over near-duplicate siblings', () => {
        const dup1 = {
            id: 'd1',
            type: 'location',
            score: 20,
            updated: '2026-12-25T00:00:00.000Z',
            featureTokens: buildTopicalFeatureTokens({ title: '북부 요새 성벽', aliases: [], keywords: ['요새', '성벽', '방어'], links: '' }),
            coveredQueryTerms: new Set(['요새']),
        }
        const dup2 = {
            id: 'd2',
            type: 'location',
            score: 19.5,
            updated: '2026-12-25T00:00:00.000Z',
            featureTokens: buildTopicalFeatureTokens({ title: '북부 요새 성벽 외곽', aliases: [], keywords: ['요새', '성벽', '방어'], links: '' }),
            coveredQueryTerms: new Set(['요새']),
        }
        const complementary = {
            id: 'd3',
            type: 'location',
            score: 18,
            updated: '2026-12-25T00:00:00.000Z',
            featureTokens: buildTopicalFeatureTokens({ title: '지하 수로 비밀통로', aliases: [], keywords: ['수로', '열쇠'], links: '' }),
            coveredQueryTerms: new Set(['수로', '열쇠']),
        }
        const slate = buildDiverseSlate([dup1, dup2, complementary])
        expect(slate.map((item) => item.id)).toEqual(['d1', 'd3', 'd2'])
    })

    test('preserves pinned candidates ahead of diverse reordering', () => {
        const pinned = {
            id: 'p1',
            type: 'character',
            score: 10_000,
            updated: '2026-12-25T00:00:00.000Z',
            pinned: true,
            featureTokens: new Set(['alice']),
            coveredQueryTerms: new Set(['alice']),
        }
        const other = {
            id: 'o1',
            type: 'character',
            score: 20,
            updated: '2026-12-25T00:00:00.000Z',
            featureTokens: new Set(['bob']),
            coveredQueryTerms: new Set(['bob']),
        }
        const slate = buildDiverseSlate([pinned, other])
        expect(slate.map((item) => item.id)).toEqual(['p1', 'o1'])
    })
})

describe('4. Agent Zero Memory: provenance verification and reverse provenance expansion', () => {
    test('flags explicitly retracted event references without breaking active stamps', () => {
        const text = '검을 얻었다 (#1). 폐기된 소문 (#2). 기록 없는 옛 표시 (#3).'
        const times = new Map([[1, { day: 0, precision: 'origin' as const, evidence: '첫날' }]])
        const annotated = annotateProvenanceReferences(text, times, { day: 3, sequence: 5 }, new Set([2]))
        expect(annotated).toContain('(#1, day 0, 3 days ago)')
        expect(annotated).toContain('(#2) [unverified: event no longer active]')
        expect(annotated).toContain('(#3).')
    })

    test('requests source messages for events cited by selected canon pages via reverse provenance', () => {
        const ev = doc({
            id: 'ev-1',
            type: 'event',
            title: '맹세의 밤',
            sequence: 4,
            sourceMessageIds: ['msg-4'],
            content: '## 맹세의 밤\n\n### 이야기 요약\n\n- 맹세했다.\n\n### 상태 변화\n\n- 레온 / 서약: 충성 맹세',
        })
        const leon = doc({
            id: 'char-leon',
            type: 'character',
            title: '레온',
            content: '## 레온\n\n### 현재 상태\n\n충성을 맹세했다 (#4).',
        })
        const requests = collectReverseProvenanceRequests({
            selectedCanonDocuments: [{ document: leon, content: leon.content }],
            eventsBySequence: new Map([[4, ev]]),
            alreadyRequestedMessageIds: new Set(),
            remainingSlots: 4,
        })
        expect(requests).toEqual([{ messageId: 'msg-4', eventTitle: '맹세의 밤', documentId: 'ev-1' }])

        const inquired = inquireMarkdownDocuments({
            documents: [leon, ev],
            currentInput: '레온의 현재 상태는?',
            sourceLimit: 4,
        })
        expect(inquired.evidenceRequests.some((request) => request.messageId === 'msg-4')).toBe(true)
    })
})

describe('5. SYNAPSE: spreading activation, lateral inhibition, and temporal decay', () => {
    test('attenuates high-degree hubs and boosts multi-path convergence', () => {
        const focused = computeSpreadingImpulse({ hop: 0, sourceDirectScore: 15, sourceLinkScore: 0, sourceDegree: 1 })
        const hub = computeSpreadingImpulse({ hop: 0, sourceDirectScore: 15, sourceLinkScore: 0, sourceDegree: 16 })
        expect(focused).toBeGreaterThan(hub)

        const singlePath = accumulateLinkActivation(0, focused)
        const converged = accumulateLinkActivation(singlePath, focused)
        expect(converged).toBeGreaterThan(singlePath)
    })

    test('applies soft lateral inhibition to weak peripheral link-only candidates', () => {
        const strong = { hop: 1, directScore: 0, linkScore: 12 }
        const weak = { hop: 2, directScore: 0, linkScore: 3 }
        applyLateralInhibition([strong, weak])
        expect(strong.linkScore).toBe(12)
        expect(weak.linkScore).toBeLessThan(3)
    })

    test('applies continuous temporal decay only for non-past queries', () => {
        const newer = continuousTemporalDecayBonus({ sequence: 50, latestSequence: 50, pastIntent: false, chronologyIntent: false })
        const older = continuousTemporalDecayBonus({ sequence: 5, latestSequence: 50, pastIntent: false, chronologyIntent: false })
        expect(newer).toBeGreaterThan(older)
        expect(continuousTemporalDecayBonus({ sequence: 50, latestSequence: 50, pastIntent: true, chronologyIntent: false })).toBe(0)
        expect(continuousTemporalDecayBonus({ sequence: 50, latestSequence: 50, pastIntent: false, chronologyIntent: true })).toBe(0)
    })

    test('converging wikilinks lift a shared bridge document above single-link hub neighbors', () => {
        const seedA = doc({ id: 'seed-a', type: 'concept', title: '붉은 열쇠', links: ['비밀 금고', '잡다한 방'], content: '## 붉은 열쇠' })
        const seedB = doc({ id: 'seed-b', type: 'concept', title: '푸른 문양', links: ['비밀 금고'], content: '## 푸른 문양' })
        const bridge = doc({ id: 'vault', type: 'location', title: '비밀 금고', content: '## 비밀 금고\n\n열쇠와 문양이 모이는 곳.' })
        const peripheral = doc({ id: 'junk', type: 'location', title: '잡다한 방', content: '## 잡다한 방\n\n평범한 창고.' })

        const result = inquireMarkdownDocuments({
            documents: [seedA, seedB, bridge, peripheral],
            currentInput: '붉은 열쇠 푸른 문양',
        })
        const vaultPriority = result.sources.find((source) => source.id.includes('vault.md'))?.priority ?? 0
        const junkPriority = result.sources.find((source) => source.id.includes('junk.md'))?.priority ?? 0
        expect(vaultPriority).toBeGreaterThan(junkPriority)
    })
})
