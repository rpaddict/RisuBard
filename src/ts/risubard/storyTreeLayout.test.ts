import { describe, expect, test } from 'vitest'
import type { MemorySaveSlotSummary } from './memorySaveSlots'
import {
    STORY_TREE_CHAIN_PREFIX,
    STORY_TREE_LIVE_NODE_ID,
    STORY_TREE_NODE_HEIGHT,
    STORY_TREE_NODE_WIDTH,
    buildStoryTreeLayout,
    getStoryTreeNodeDimensions,
    parseStoryTreeChainExpandLimit,
    resolveNewTreeCheckpointMeta,
    selectLinearChainExpandNodeIds,
} from './storyTreeLayout'

function slot(id: string, extra: Partial<MemorySaveSlotSummary> = {}): MemorySaveSlotSummary {
    return {
        saveId: id,
        sourceChatId: 'chat-1',
        sourceChatName: id,
        createdAt: '2026-11-28T00:00:00.000Z',
        turnCount: 1,
        ...extra,
    }
}

describe('storyTreeLayout', () => {
    test('places pinned main spine on y=0 and alternates side branches without overlaps', () => {
        const slots: MemorySaveSlotSummary[] = [
            slot('n1', { createdAt: '2026-11-28T00:01:00.000Z', turnCount: 1 }),
            slot('n2', { parentSaveId: 'n1', createdAt: '2026-11-28T00:02:00.000Z', turnCount: 2 }),
            slot('n3', { parentSaveId: 'n2', createdAt: '2026-11-28T00:03:00.000Z', turnCount: 3 }),
            slot('n4', { parentSaveId: 'n3', createdAt: '2026-11-28T00:04:00.000Z', turnCount: 4, isMainPath: true }),
            // Side branches off n2 and n3 (including nested sub-branches)
            slot('side-1', { parentSaveId: 'n2', createdAt: '2026-11-28T00:05:00.000Z', turnCount: 3, nodeTag: 'side' }),
            slot('side-1a', { parentSaveId: 'side-1', createdAt: '2026-11-28T00:06:00.000Z', turnCount: 4, nodeTag: 'ending' }),
            slot('side-1b', { parentSaveId: 'side-1', createdAt: '2026-11-28T00:07:00.000Z', turnCount: 4, nodeTag: 'bad_ending' }),
            slot('side-2', { parentSaveId: 'n3', createdAt: '2026-11-28T00:08:00.000Z', turnCount: 4, nodeTag: 'bad_ending' }),
            // Quick/auto slots must be excluded from tree layout
            slot('__risubard_quick__chat-1', { createdAt: '2026-11-28T00:09:00.000Z' }),
            slot('__risubard_auto__chat-1__0', { createdAt: '2026-11-28T00:10:00.000Z' }),
        ]

        const layout = buildStoryTreeLayout({
            slots,
            activeSaveId: 'n4',
            hasUnsavedProgress: true,
            liveTurnCount: 6,
        })

        // 8 manual nodes + 1 live ghost node
        expect(layout.nodes).toHaveLength(9)
        for (const id of ['n1', 'n2', 'n3', 'n4']) {
            const node = layout.nodes.find((item) => item.id === id)
            expect(node?.isMainPath).toBe(true)
            expect(node?.y).toBe(0)
        }
        expect(layout.nodes.some((n) => n.id === STORY_TREE_LIVE_NODE_ID && n.isLiveGhost)).toBe(true)

        // Verify zero bounding-box overlaps across all positioned nodes
        for (let i = 0; i < layout.nodes.length; i += 1) {
            for (let j = i + 1; j < layout.nodes.length; j += 1) {
                const a = layout.nodes[i]
                const b = layout.nodes[j]
                const overlapX = Math.abs(a.x - b.x) < STORY_TREE_NODE_WIDTH
                const overlapY = Math.abs(a.y - b.y) < STORY_TREE_NODE_HEIGHT
                expect(overlapX && overlapY).toBe(false)
            }
        }
    })

    test('handles disconnected legacy roots cleanly without overlapping', () => {
        const slots = [
            slot('legacy-1', { createdAt: '2026-11-28T00:01:00.000Z', turnCount: 10 }),
            slot('legacy-2', { createdAt: '2026-11-28T00:02:00.000Z', turnCount: 20 }),
            slot('legacy-3', { createdAt: '2026-11-28T00:03:00.000Z', turnCount: 30 }),
        ]
        const layout = buildStoryTreeLayout({ slots })
        expect(layout.nodes).toHaveLength(3)
        const ys = new Set(layout.nodes.map((node) => node.y))
        expect(ys.size).toBe(3)
    })

    test('supports subtree collapse, linear intermediate turn collapse, and main/branch default tag filter', () => {
        const slots = [
            slot('n1', { sourceChatName: '메인 시작', createdAt: '2026-11-28T00:01:00.000Z', turnCount: 1 }),
            slot('n2', { parentSaveId: 'n1', sourceChatName: 'Chat', createdAt: '2026-11-28T00:02:00.000Z', turnCount: 2 }),
            slot('n3', { parentSaveId: 'n2', sourceChatName: 'Chat', createdAt: '2026-11-28T00:03:00.000Z', turnCount: 3 }),
            slot('n4', { parentSaveId: 'n3', sourceChatName: 'Chat', createdAt: '2026-11-28T00:04:00.000Z', turnCount: 4 }),
            slot('end', { parentSaveId: 'n4', sourceChatName: 'Chat', createdAt: '2026-11-28T00:05:00.000Z', turnCount: 5, nodeTag: 'ending', isMainPath: true }),
            slot('side', { parentSaveId: 'n4', sourceChatName: 'Chat', createdAt: '2026-11-28T00:06:00.000Z', turnCount: 5 }),
        ]

        // Linear collapse folds n2 & n3 into a single chain summary node
        const folded = buildStoryTreeLayout({
            slots,
            currentChatName: 'Chat',
            collapseLinearChains: true,
            tagFilter: 'branch',
        })
        const chainNode = folded.nodes.find((n) => n.isChainSummary)
        expect(chainNode?.collapsedNodeIds).toEqual(['n2', 'n3'])
        expect(folded.nodes.some((n) => n.id === 'n2')).toBe(false)
        // Untagged node 'side' is off main path -> matches 'branch' filter; 'n2' is on main path -> matches 'main' filter
        expect(folded.nodes.find((n) => n.id === 'side')?.matchesFilter).toBe(true)
        expect(folded.nodes.find((n) => n.id === 'end')?.matchesFilter).toBe(false)
        const mainFiltered = buildStoryTreeLayout({
            slots,
            currentChatName: 'Chat',
            tagFilter: 'main',
        })
        expect(mainFiltered.nodes.find((n) => n.id === 'n2')?.matchesFilter).toBe(true)
        expect(mainFiltered.nodes.find((n) => n.id === 'side')?.matchesFilter).toBe(false)

        // Branch collapse hides children of n4
        const branchFolded = buildStoryTreeLayout({
            slots,
            currentChatName: 'Chat',
            collapsedBranchIds: new Set(['n4']),
        })
        expect(branchFolded.nodes.some((n) => n.id === 'side')).toBe(false)
        expect(branchFolded.nodes.some((n) => n.id === 'end')).toBe(false)
        expect(branchFolded.nodes.find((n) => n.id === 'n4')?.isBranchCollapsed).toBe(true)
    })

    test('places same-turn reroll live ghost as a sibling under active node parent instead of a child', () => {
        const slots = [
            slot('t39', { createdAt: '2026-11-28T00:01:00.000Z', turnCount: 39 }),
            slot('t40', { parentSaveId: 't39', createdAt: '2026-11-28T00:02:00.000Z', turnCount: 40 }),
        ]
        const layout = buildStoryTreeLayout({
            slots,
            activeSaveId: 't40',
            hasUnsavedProgress: true,
            liveTurnCount: 40,
        })
        const ghost = layout.nodes.find((n) => n.id === STORY_TREE_LIVE_NODE_ID)
        expect(ghost?.isRerollGhost).toBe(true)
        expect(ghost?.parentId).toBe('t39')
    })

    test('keeps main spine stable when switching HEAD to a sibling branch, and folds named linear chains completely', () => {
        const slots = [
            slot('t42', { sourceChatName: '리리아', createdAt: '2026-11-28T00:01:00.000Z', turnCount: 42 }),
            slot('t43-west', { parentSaveId: 't42', sourceChatName: '서쪽', createdAt: '2026-11-28T00:02:00.000Z', turnCount: 43 }),
            slot('t43-east', { parentSaveId: 't42', sourceChatName: '동쪽', createdAt: '2026-11-28T00:03:00.000Z', turnCount: 43 }),
            slot('t45', { parentSaveId: 't43-east', sourceChatName: '돼지마을', createdAt: '2026-11-28T00:04:00.000Z', turnCount: 45 }),
            slot('t47', { parentSaveId: 't45', sourceChatName: 'Chat', createdAt: '2026-11-28T00:05:00.000Z', turnCount: 47 }),
            slot('t48', { parentSaveId: 't47', sourceChatName: 'Chat', createdAt: '2026-11-28T00:06:00.000Z', turnCount: 48 }),
            slot('t50', { parentSaveId: 't48', sourceChatName: 'Chat', createdAt: '2026-11-28T00:07:00.000Z', turnCount: 50 }),
            slot('t52-main', { parentSaveId: 't50', sourceChatName: '돼지마을', createdAt: '2026-11-28T00:08:00.000Z', turnCount: 52 }),
            slot('t52-defeat', { parentSaveId: 't50', sourceChatName: '피그맨 패배', createdAt: '2026-11-28T00:09:00.000Z', turnCount: 52 }),
        ]

        // Switching activeSaveId to t52-defeat must NOT swap t52-main off y=0
        const beforeSwitch = buildStoryTreeLayout({ slots, activeSaveId: 't52-main', currentChatName: 'Chat' })
        const afterSwitch = buildStoryTreeLayout({ slots, activeSaveId: 't52-defeat', currentChatName: 'Chat' })
        expect(beforeSwitch.nodes.find((n) => n.id === 't52-main')?.y).toBe(0)
        expect(afterSwitch.nodes.find((n) => n.id === 't52-main')?.y).toBe(0)
        expect(afterSwitch.nodes.find((n) => n.id === 't52-defeat')?.y).not.toBe(0)

        // Folding linear chains collapses ALL 4 named/unnamed intermediate nodes (t43-east, t45, t47, t48) into one +4 pill
        const folded = buildStoryTreeLayout({
            slots,
            activeSaveId: 't52-main',
            currentChatName: 'Chat',
            collapseLinearChains: true,
        })
        const chainNode = folded.nodes.find((n) => n.isChainSummary)
        expect(chainNode?.collapsedNodeIds).toEqual(['t43-east', 't45', 't47', 't48'])
    })

    test('computes compact 3:4 portrait geometry without node overlaps and narrower horizontal span', () => {
        const slots = [
            slot('root', { createdAt: '2026-11-28T00:01:00.000Z', turnCount: 1 }),
            slot('b1', { parentSaveId: 'root', createdAt: '2026-11-28T00:02:00.000Z', turnCount: 2 }),
            slot('b2', { parentSaveId: 'root', createdAt: '2026-11-28T00:03:00.000Z', turnCount: 2 }),
            slot('b1a', { parentSaveId: 'b1', createdAt: '2026-11-28T00:04:00.000Z', turnCount: 3 }),
        ]
        const square = buildStoryTreeLayout({ slots, nodeShape: 'square' })
        const portrait = buildStoryTreeLayout({ slots, nodeShape: 'portrait' })
        const portraitDims = getStoryTreeNodeDimensions('portrait')

        expect(portraitDims.width / portraitDims.height).toBeCloseTo(3 / 4, 6)
        expect(portrait.bounds.width).toBeLessThan(square.bounds.width)

        for (let i = 0; i < portrait.nodes.length; i += 1) {
            for (let j = i + 1; j < portrait.nodes.length; j += 1) {
                const a = portrait.nodes[i]
                const b = portrait.nodes[j]
                const overlapX = Math.abs(a.x - b.x) < portraitDims.width
                const overlapY = Math.abs(a.y - b.y) < portraitDims.height
                expect(overlapX && overlapY).toBe(false)
            }
        }
    })

    test('expands collapsed linear chains from newest nodes up to the limit and keeps expanded runs unfolded', () => {
        expect(parseStoryTreeChainExpandLimit(null)).toBe(10)
        expect(parseStoryTreeChainExpandLimit('invalid')).toBe(10)
        expect(parseStoryTreeChainExpandLimit('5')).toBe(5)
        expect(parseStoryTreeChainExpandLimit('20')).toBe(20)
        expect(parseStoryTreeChainExpandLimit('all')).toBe('all')

        const ids = Array.from({ length: 12 }, (_, idx) => `n${idx + 2}`)
        expect(selectLinearChainExpandNodeIds(ids, 10)).toEqual(ids.slice(-10))
        expect(selectLinearChainExpandNodeIds(ids, 5)).toEqual(ids.slice(-5))
        expect(selectLinearChainExpandNodeIds(ids, 'all')).toEqual(ids)

        const slots: MemorySaveSlotSummary[] = [
            slot('n1', { createdAt: '2026-11-28T00:01:00.000Z', turnCount: 1 }),
            ...ids.map((id, idx) => slot(id, {
                parentSaveId: idx === 0 ? 'n1' : ids[idx - 1],
                createdAt: `2026-11-28T00:${String(idx + 2).padStart(2, '0')}:00.000Z`,
                turnCount: idx + 2,
            })),
            slot('n14', {
                parentSaveId: 'n13',
                createdAt: '2026-11-28T00:14:00.000Z',
                turnCount: 14,
            }),
        ]

        // Expanding legacy expandedChainIds expands the whole chain at once instead of 1 node at a time
        const legacyExpanded = buildStoryTreeLayout({
            slots,
            activeSaveId: 'n14',
            collapseLinearChains: true,
            expandedChainIds: new Set([`${STORY_TREE_CHAIN_PREFIX}n2`]),
        })
        expect(legacyExpanded.nodes.some((n) => n.isChainSummary)).toBe(false)
        for (const id of ids) {
            expect(legacyExpanded.nodes.some((n) => n.id === id)).toBe(true)
        }

        // Expanding newest 10 leaves oldest 2 folded and keeps the 10 expanded even when selecting a middle node
        const expandedNewest10 = new Set(selectLinearChainExpandNodeIds(ids, 10))
        const partial = buildStoryTreeLayout({
            slots,
            activeSaveId: 'n14',
            selectedId: 'n8',
            collapseLinearChains: true,
            expandedLinearNodeIds: expandedNewest10,
        })
        const remainingChain = partial.nodes.find((n) => n.isChainSummary)
        expect(remainingChain?.collapsedNodeIds).toEqual(['n2', 'n3'])
        for (const id of ids.slice(-10)) {
            expect(partial.nodes.some((n) => n.id === id)).toBe(true)
        }
    })

    test('keeps main spine intact when a side branch grows deeper and resolves checkpoint metadata by branch position', () => {
        const baseSlots: MemorySaveSlotSummary[] = [
            slot('t7', { createdAt: '2026-11-28T00:01:00.000Z', turnCount: 7, nodeTag: 'main', isMainPath: true }),
            slot('t8', { parentSaveId: 't7', createdAt: '2026-11-28T00:02:00.000Z', turnCount: 8 }),
            slot('t9', { parentSaveId: 't8', createdAt: '2026-11-28T00:03:00.000Z', turnCount: 9 }),
            slot('t10', { parentSaveId: 't9', createdAt: '2026-11-28T00:04:00.000Z', turnCount: 10 }),
            slot('t11-main', { parentSaveId: 't10', createdAt: '2026-11-28T00:05:00.000Z', turnCount: 11 }),
            slot('t11-mirko', { parentSaveId: 't10', nodeName: '미르코', createdAt: '2026-11-28T00:06:00.000Z', turnCount: 11 }),
        ]

        // Continuing on the main tip advances isMainPath
        expect(resolveNewTreeCheckpointMeta({
            existingSlots: baseSlots,
            parentSaveId: 't11-main',
        })).toEqual({ nodeTag: undefined, isMainPath: true })

        // Branching off an ancestor on the main spine tags as branch without stealing isMainPath
        expect(resolveNewTreeCheckpointMeta({
            existingSlots: baseSlots,
            parentSaveId: 't10',
        })).toEqual({ nodeTag: 'branch', isMainPath: undefined })

        // Extending an existing off-main branch tags as branch without stealing isMainPath
        const mirkoNextMeta = resolveNewTreeCheckpointMeta({
            existingSlots: baseSlots,
            parentSaveId: 't11-mirko',
        })
        expect(mirkoNextMeta).toEqual({ nodeTag: 'branch', isMainPath: undefined })

        // Saving t12 behind t11-mirko must NOT flip t11-main to branch or move mirko onto y=0
        const withT12: MemorySaveSlotSummary[] = [
            ...baseSlots,
            slot('t12-mirko', {
                parentSaveId: 't11-mirko',
                createdAt: '2026-11-28T00:07:00.000Z',
                turnCount: 12,
                ...mirkoNextMeta,
            }),
        ]

        for (const collapseLinearChains of [false, true]) {
            const layout = buildStoryTreeLayout({
                slots: withT12,
                activeSaveId: 't12-mirko',
                collapseLinearChains,
            })
            expect(layout.mainPathIds.has('t11-main')).toBe(true)
            expect(layout.mainPathIds.has('t11-mirko')).toBe(false)
            expect(layout.mainPathIds.has('t12-mirko')).toBe(false)
            expect(layout.nodes.find((n) => n.id === 't11-main')?.y).toBe(0)
            expect(layout.nodes.find((n) => n.id === 't11-mirko')?.y).not.toBe(0)
            expect(layout.nodes.find((n) => n.id === 't12-mirko')?.y).not.toBe(0)
        }

        // Continuing off a 'side' branch preserves 'side'
        const sideMeta = resolveNewTreeCheckpointMeta({
            existingSlots: [
                ...baseSlots,
                slot('t11-side', { parentSaveId: 't10', nodeTag: 'side', createdAt: '2026-11-28T00:08:00.000Z', turnCount: 11 }),
            ],
            parentSaveId: 't11-side',
        })
        expect(sideMeta).toEqual({ nodeTag: 'side', isMainPath: undefined })

        // Explicitly requesting 'main' on an off-main branch promotes it to main path
        expect(resolveNewTreeCheckpointMeta({
            existingSlots: baseSlots,
            parentSaveId: 't11-mirko',
            requestedNodeTag: 'main',
        })).toEqual({ nodeTag: 'main', isMainPath: true })
    })
})
