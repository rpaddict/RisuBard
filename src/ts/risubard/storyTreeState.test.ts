import { describe, expect, test } from 'vitest'
import type { Chat } from '../storage/database.svelte'
import type { MemorySaveSlotSummary } from './memorySaveSlots'
import {
    computeChatStoryFingerprint,
    findNodeAncestors,
    findNodeDescendants,
    hasUnsavedStoryProgress,
    isStoryTreeEnabled,
    needsMainPathSync,
    resolveActiveSaveAfterDeletion,
    resolveCheckpointSaveTarget,
    resolveNodeDisplayName,
    resolveSwitchAutoParkAction,
    shouldShowLiveTreeNode,
    syncMainPathInSlots,
} from './storyTreeState'

function makeChat(messages: Array<{ role: 'user' | 'char'; chatId: string; data: string }>, extra: Partial<Chat> = {}): Chat {
    return {
        id: 'chat-1',
        name: '테스트 챗',
        note: '',
        localLore: [],
        message: messages,
        ...extra,
    } as Chat
}

function makeSlot(id: string, extra: Partial<MemorySaveSlotSummary> = {}): MemorySaveSlotSummary {
    return {
        saveId: id,
        sourceChatId: 'chat-1',
        sourceChatName: id,
        createdAt: '2026-11-28T00:00:00.000Z',
        turnCount: 1,
        ...extra,
    }
}

describe('storyTreeState', () => {
    test('resolves global default and per-bot override cleanly', () => {
        expect(isStoryTreeEnabled(false, undefined)).toBe(false)
        expect(isStoryTreeEnabled(true, undefined)).toBe(true)
        expect(isStoryTreeEnabled(false, true)).toBe(true)
        expect(isStoryTreeEnabled(true, false)).toBe(false)
    })

    test('skips auto-park when switching away without unsaved changes', () => {
        const chat = makeChat([{ role: 'char', chatId: 'm1', data: '안녕' }])
        chat.risuBardActiveSaveId = 'n1'
        chat.risuBardActiveSaveFingerprint = computeChatStoryFingerprint(chat)
        const slots = [makeSlot('n1', { nodeRole: 'checkpoint' }), makeSlot('n2', { nodeRole: 'checkpoint' })]

        expect(hasUnsavedStoryProgress({ chat, slots })).toBe(false)
        expect(resolveSwitchAutoParkAction({ chat, slots, targetSaveId: 'n2' })).toEqual({ kind: 'none' })
    })

    test('creates child auto_tip when diverged from a manual checkpoint on a newer turn, and sibling auto_tip on same-turn reroll', () => {
        const chat = makeChat([{ role: 'char', chatId: 'm1', data: '안녕' }])
        chat.risuBardActiveSaveId = 'n1'
        chat.risuBardActiveSaveFingerprint = computeChatStoryFingerprint(chat)
        chat.message.push(
            { role: 'user', chatId: 'm2', data: '새 선택' },
            { role: 'char', chatId: 'm3', data: '다음 턴 응답' },
        )

        const slots = [
            makeSlot('root', { nodeRole: 'checkpoint', turnCount: 0 }),
            makeSlot('n1', { nodeRole: 'checkpoint', parentSaveId: 'root', turnCount: 1 }),
            makeSlot('n2', { nodeRole: 'checkpoint', parentSaveId: 'root', turnCount: 1 }),
        ]
        // Turn 2 > Turn 1 -> child of n1
        expect(resolveSwitchAutoParkAction({ chat, slots, targetSaveId: 'n2' })).toEqual({
            kind: 'create_tip',
            parentSaveId: 'n1',
        })

        // Same-turn reroll (Turn 1 === Turn 1, message text changed) -> sibling of n1 under 'root'
        const rerolled = makeChat([{ role: 'char', chatId: 'm1', data: '리롤된 응답' }])
        rerolled.risuBardActiveSaveId = 'n1'
        rerolled.risuBardActiveSaveFingerprint = computeChatStoryFingerprint(
            makeChat([{ role: 'char', chatId: 'm1', data: '안녕' }]),
        )
        expect(resolveSwitchAutoParkAction({ chat: rerolled, slots, targetSaveId: 'n2' })).toEqual({
            kind: 'create_tip',
            parentSaveId: 'root',
        })
    })

    test('overwrites childless auto_tip in place, but creates a child when auto_tip already has children', () => {
        const chat = makeChat([{ role: 'char', chatId: 'm1', data: '초기' }])
        chat.risuBardActiveSaveId = 'tip-1'
        chat.risuBardActiveSaveFingerprint = computeChatStoryFingerprint(chat)
        chat.message.push({ role: 'char', chatId: 'm2', data: '추가 진행' })

        const childlessSlots = [
            makeSlot('root', { nodeRole: 'checkpoint' }),
            makeSlot('tip-1', { nodeRole: 'auto_tip', parentSaveId: 'root' }),
        ]
        expect(resolveSwitchAutoParkAction({ chat, slots: childlessSlots, targetSaveId: 'root' })).toEqual({
            kind: 'overwrite_tip',
            saveId: 'tip-1',
            parentSaveId: 'root',
        })

        const branchedSlots = [
            ...childlessSlots,
            makeSlot('child-of-tip', { nodeRole: 'checkpoint', parentSaveId: 'tip-1' }),
        ]
        expect(resolveSwitchAutoParkAction({ chat, slots: branchedSlots, targetSaveId: 'root' })).toEqual({
            kind: 'create_tip',
            parentSaveId: 'tip-1',
        })
    })

    test('promotes unchanged auto_tip to checkpoint on manual save', () => {
        const chat = makeChat([{ role: 'char', chatId: 'm1', data: '진행' }])
        chat.risuBardActiveSaveId = 'tip-1'
        chat.risuBardActiveSaveFingerprint = computeChatStoryFingerprint(chat)
        const slots = [
            makeSlot('root', { nodeRole: 'checkpoint' }),
            makeSlot('tip-1', { nodeRole: 'auto_tip', parentSaveId: 'root' }),
        ]
        expect(resolveCheckpointSaveTarget({ chat, slots })).toEqual({
            kind: 'promote_tip',
            saveId: 'tip-1',
            parentSaveId: 'root',
        })
    })

    test('finds all descendants for subtree deletion and cycle prevention', () => {
        const slots = [
            makeSlot('root'),
            makeSlot('a', { parentSaveId: 'root' }),
            makeSlot('b', { parentSaveId: 'a' }),
            makeSlot('c', { parentSaveId: 'a' }),
            makeSlot('d', { parentSaveId: 'root' }),
        ]
        expect([...findNodeDescendants(slots, 'a')].sort()).toEqual(['b', 'c'])
        expect([...findNodeDescendants(slots, 'root')].sort()).toEqual(['a', 'b', 'c', 'd'])
    })

    test('inherits branch name from nearest named ancestor and ignores lagging BardWiki event title', () => {
        const slots = [
            makeSlot('root', { sourceChatName: '지하 배수로 루트', turnCount: 40 }),
            makeSlot('child-1', {
                parentSaveId: 'root',
                sourceChatName: 'New Chat 12',
                turnCount: 41,
                latestEvent: { title: '이전 턴 바드위키 사건', excerpt: '...' },
            }),
            makeSlot('child-2', {
                parentSaveId: 'child-1',
                sourceChatName: 'New Chat 12',
                turnCount: 42,
            }),
            makeSlot('unnamed-root', {
                sourceChatName: 'New Chat 12',
                turnCount: 10,
                nodeTag: 'side',
            }),
        ]
        expect(resolveNodeDisplayName(slots[0], slots, 'New Chat 12')).toEqual({
            label: '지하 배수로 루트',
            explicit: '지하 배수로 루트',
            isInherited: false,
        })
        expect(resolveNodeDisplayName(slots[2], slots, 'New Chat 12')).toEqual({
            label: '지하 배수로 루트',
            explicit: '',
            inheritedFrom: 'root',
            isInherited: true,
        })
        expect(resolveNodeDisplayName(slots[3], slots, 'New Chat 12')).toEqual({
            label: '사이드',
            explicit: '',
            isInherited: false,
        })
    })

    test('shows ephemeral autosave load as a temporary tree node without auto-parking on switch unless edited', () => {
        const chat = makeChat([{ role: 'char', chatId: 'm1', data: '자동저장 시점' }])
        chat.risuBardActiveSaveId = 'n1'
        chat.risuBardActiveSaveFingerprint = computeChatStoryFingerprint(chat)
        chat.risuBardActiveSaveEphemeral = true
        const slots = [makeSlot('n1', { nodeRole: 'checkpoint', turnCount: 1 })]

        // Visible as temporary node in tree so user can promote it if desired
        expect(shouldShowLiveTreeNode({ chat, slots })).toBe(true)
        // But switching away untouched must NOT create an auto_tip node
        expect(hasUnsavedStoryProgress({ chat, slots })).toBe(false)
        expect(resolveSwitchAutoParkAction({ chat, slots, targetSaveId: 'n1' })).toEqual({ kind: 'none' })

        // Once user actually progresses a turn, auto-park engages
        chat.message.push({ role: 'char', chatId: 'm2', data: '새로 진행한 턴' })
        expect(hasUnsavedStoryProgress({ chat, slots })).toBe(true)
        expect(resolveSwitchAutoParkAction({ chat, slots, targetSaveId: 'n1' })).toEqual({
            kind: 'create_tip',
            parentSaveId: 'n1',
        })
    })

    test('treats reroll swipe-back with same text as unchanged even if chatId changed', () => {
        const original = makeChat([{ role: 'char', chatId: 'old-id', data: '저장된 응답' }])
        const savedFingerprint = computeChatStoryFingerprint(original)

        const swipedBack = makeChat([{ role: 'char', chatId: 'new-reroll-id', data: '저장된 응답' }])
        swipedBack.risuBardActiveSaveId = 'n1'
        swipedBack.risuBardActiveSaveFingerprint = savedFingerprint
        const slots = [makeSlot('n1', { nodeRole: 'checkpoint', turnCount: 1 })]

        expect(hasUnsavedStoryProgress({ chat: swipedBack, slots })).toBe(false)
        expect(resolveSwitchAutoParkAction({ chat: swipedBack, slots, targetSaveId: 'n2' })).toEqual({ kind: 'none' })
    })

    test('reuses an existing childless auto_tip at the same parent and turn instead of creating duplicates', () => {
        const rerolled = makeChat([{ role: 'char', chatId: 'm1', data: '두 번째 리롤' }])
        rerolled.risuBardActiveSaveId = 't12'
        rerolled.risuBardActiveSaveFingerprint = computeChatStoryFingerprint(
            makeChat([{ role: 'char', chatId: 'm1', data: '원본 T12' }]),
        )
        const slots = [
            makeSlot('t10', { nodeRole: 'checkpoint', turnCount: 0 }),
            makeSlot('t12', { nodeRole: 'checkpoint', parentSaveId: 't10', turnCount: 1 }),
            makeSlot('tip-existing', { nodeRole: 'auto_tip', parentSaveId: 't10', turnCount: 1 }),
        ]

        // Switching to t12 or t10 reuses tip-existing instead of spawning another auto_tip
        expect(resolveSwitchAutoParkAction({ chat: rerolled, slots, targetSaveId: 't12' })).toEqual({
            kind: 'overwrite_tip',
            saveId: 'tip-existing',
            parentSaveId: 't10',
        })

        // Switching directly TO tip-existing must NOT overwrite tip-existing before loading it
        expect(resolveSwitchAutoParkAction({ chat: rerolled, slots, targetSaveId: 'tip-existing' })).toEqual({
            kind: 'create_tip',
            parentSaveId: 't10',
        })

        // An auto_tip that already has children is never overwritten
        const branched = [...slots, makeSlot('child', { nodeRole: 'checkpoint', parentSaveId: 'tip-existing', turnCount: 2 })]
        expect(resolveSwitchAutoParkAction({ chat: rerolled, slots: branched, targetSaveId: 't12' })).toEqual({
            kind: 'create_tip',
            parentSaveId: 't10',
        })
    })

    test('resolves nearest surviving ancestor when the active HEAD node is deleted', () => {
        const slots = [
            makeSlot('t10', { nodeRole: 'checkpoint', turnCount: 10 }),
            makeSlot('t12', { nodeRole: 'checkpoint', parentSaveId: 't10', turnCount: 12 }),
            makeSlot('t19', { nodeRole: 'auto_tip', parentSaveId: 't12', turnCount: 19 }),
        ]

        expect(resolveActiveSaveAfterDeletion({
            activeSaveId: 't19',
            deletedIds: new Set(['t19']),
            slotsBeforeDelete: slots,
        })).toEqual({ changed: true, nextActiveSaveId: 't12' })

        expect(resolveActiveSaveAfterDeletion({
            activeSaveId: 't19',
            deletedIds: new Set(['t12', 't19']),
            slotsBeforeDelete: slots,
        })).toEqual({ changed: true, nextActiveSaveId: 't10' })

        expect(resolveActiveSaveAfterDeletion({
            activeSaveId: 't19',
            deletedIds: new Set(['t10', 't12', 't19']),
            slotsBeforeDelete: slots,
        })).toEqual({ changed: true, nextActiveSaveId: undefined })

        expect(resolveActiveSaveAfterDeletion({
            activeSaveId: 't12',
            deletedIds: new Set(['t19']),
            slotsBeforeDelete: slots,
        })).toEqual({ changed: false, nextActiveSaveId: 't12' })
    })

    test('strips legacy baked turn suffix from auto_tip display name and stops it leaking to children', () => {
        const slots = [
            makeSlot('root', { sourceChatName: '메인 챗', nodeRole: 'checkpoint', turnCount: 10 }),
            makeSlot('tip', { sourceChatName: '자동 보존 (T12)', nodeRole: 'auto_tip', parentSaveId: 'root', turnCount: 19 }),
            makeSlot('child', { sourceChatName: '메인 챗', nodeRole: 'checkpoint', parentSaveId: 'tip', turnCount: 20 }),
        ]
        expect(resolveNodeDisplayName(slots[1], slots, '메인 챗')).toEqual({
            label: '자동 보존',
            explicit: '',
            isInherited: false,
        })
        expect(resolveNodeDisplayName(slots[2], slots, '메인 챗')).toEqual({
            label: '분기',
            explicit: '',
            isInherited: false,
        })
    })

    test('preserves unnamed node inheritance and explicit node names when chat title changes', () => {
        const slots = [
            makeSlot('root', { sourceChatName: '지하 배수로 루트', nodeName: '지하 배수로 루트', turnCount: 10 }),
            makeSlot('child-1', { parentSaveId: 'root', sourceChatName: '이전 챗 제목', nodeName: '', turnCount: 15 }),
            makeSlot('child-2', { parentSaveId: 'child-1', sourceChatName: '새 챗 제목', nodeName: '', turnCount: 20 }),
            makeSlot('tip', { parentSaveId: 'child-2', sourceChatName: '이전 챗 제목', nodeName: '', nodeRole: 'auto_tip', turnCount: 22 }),
            makeSlot('orphan', { sourceChatName: '이전 챗 제목', nodeName: '', nodeTag: 'side', turnCount: 5 }),
        ]

        // Chat renamed from '이전 챗 제목' to '새 챗 제목': unnamed nodes must NOT revert to '이전 챗 제목'
        expect(resolveNodeDisplayName(slots[1], slots, '새 챗 제목')).toEqual({
            label: '지하 배수로 루트',
            explicit: '',
            inheritedFrom: 'root',
            isInherited: true,
        })
        expect(resolveNodeDisplayName(slots[2], slots, '새 챗 제목')).toEqual({
            label: '지하 배수로 루트',
            explicit: '',
            inheritedFrom: 'root',
            isInherited: true,
        })
        expect(resolveNodeDisplayName(slots[3], slots, '새 챗 제목')).toEqual({
            label: '지하 배수로 루트',
            explicit: '',
            inheritedFrom: 'root',
            isInherited: true,
        })
        expect(resolveNodeDisplayName(slots[4], slots, '새 챗 제목')).toEqual({
            label: '사이드',
            explicit: '',
            isInherited: false,
        })

        // Chat renamed to match an explicitly named node: explicit node name must NOT be erased
        expect(resolveNodeDisplayName(slots[0], slots, '지하 배수로 루트')).toEqual({
            label: '지하 배수로 루트',
            explicit: '지하 배수로 루트',
            isInherited: false,
        })
        expect(resolveNodeDisplayName(slots[1], slots, '지하 배수로 루트')).toEqual({
            label: '지하 배수로 루트',
            explicit: '',
            inheritedFrom: 'root',
            isInherited: true,
        })
    })

    test('uses main fallback label for unnamed main-path nodes instead of branch', () => {
        const mainRoot = makeSlot('root', {
            sourceChatName: '새 채팅',
            nodeName: '',
            nodeRole: 'checkpoint',
            isMainPath: true,
            turnCount: 1,
        })
        const mainChild = makeSlot('child', {
            parentSaveId: 'root',
            sourceChatName: '새 채팅',
            nodeName: '',
            nodeRole: 'checkpoint',
            turnCount: 2,
        })

        expect(resolveNodeDisplayName(mainRoot, [mainRoot], '새 채팅')).toEqual({
            label: '메인',
            explicit: '',
            isInherited: false,
        })
        expect(resolveNodeDisplayName(mainChild, [mainRoot, mainChild], '새 채팅', 'main')).toEqual({
            label: '메인',
            explicit: '',
            isInherited: false,
        })
        expect(resolveNodeDisplayName(mainChild, [mainRoot, mainChild], '새 채팅', 'branch')).toEqual({
            label: '분기',
            explicit: '',
            isInherited: false,
        })
    })

    test('syncMainPathInSlots promotes all ancestors to main and demotes divergent main branches', () => {
        const slots = [
            makeSlot('t7', { nodeTag: 'main', turnCount: 7 }),
            makeSlot('t10', { parentSaveId: 't7', nodeTag: 'main', turnCount: 10 }),
            makeSlot('t11-upper', { parentSaveId: 't10', nodeTag: 'branch', turnCount: 11 }),
            makeSlot('t13', { parentSaveId: 't11-upper', nodeTag: 'branch', turnCount: 13 }),
            makeSlot('t15', { parentSaveId: 't13', nodeTag: 'main', isMainPath: true, turnCount: 15 }),
            makeSlot('t16-child', { parentSaveId: 't15', nodeTag: 'branch', turnCount: 16 }),
            makeSlot('t11-mirko', { parentSaveId: 't10', nodeName: '미르코', nodeTag: 'main', isMainPath: true, turnCount: 11 }),
            makeSlot('t12-side', { parentSaveId: 't11-mirko', nodeTag: 'side', turnCount: 12 }),
        ]

        expect([...findNodeAncestors(slots, 't15')].sort()).toEqual(['t10', 't11-upper', 't13', 't7'])
        expect(needsMainPathSync(slots, 't15')).toBe(true)

        const synced = syncMainPathInSlots(slots, 't15')
        const byId = new Map(synced.map((slot) => [slot.saveId, slot]))

        expect(byId.get('t7')?.nodeTag).toBe('main')
        expect(byId.get('t10')?.nodeTag).toBe('main')
        expect(byId.get('t11-upper')?.nodeTag).toBe('main')
        expect(byId.get('t13')?.nodeTag).toBe('main')
        expect(byId.get('t15')?.nodeTag).toBe('main')
        expect(byId.get('t15')?.isMainPath).toBe(true)
        // Descendant preserves its own tag
        expect(byId.get('t16-child')?.nodeTag).toBe('branch')
        // Divergent previous main branch loses isMainPath and stale 'main' tag, while 'side' stays intact
        expect(byId.get('t11-mirko')?.isMainPath).toBeUndefined()
        expect(byId.get('t11-mirko')?.nodeTag).toBeUndefined()
        expect(byId.get('t12-side')?.nodeTag).toBe('side')

        expect(needsMainPathSync(synced, 't15')).toBe(false)
    })
})
