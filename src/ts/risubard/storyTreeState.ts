import type { Chat } from '../storage/database.svelte'
import { classifyMemorySaveId } from './memorySavePolicy'
import { countChatTurns, type MemorySaveSlotSummary, type StoryNodeTag } from './memorySaveSlots'

export const STORY_NODE_TAGS: readonly StoryNodeTag[] = [
    'branch',
    'main',
    'side',
    'ending',
    'bad_ending',
] as const

export const STORY_NODE_TAG_LABELS: Record<StoryNodeTag, string> = {
    main: '메인',
    branch: '분기',
    side: '사이드',
    ending: '엔딩',
    bad_ending: '배드엔딩',
}

export function isStoryTreeEnabled(
    globalEnabled: boolean | undefined,
    characterOverride: boolean | undefined,
): boolean {
    if (typeof characterOverride === 'boolean') return characterOverride
    return Boolean(globalEnabled)
}

function fnv1aUpdate(hash: number, text: string): number {
    let result = hash >>> 0
    for (let index = 0; index < text.length; index += 1) {
        result ^= text.charCodeAt(index)
        result = Math.imul(result, 16_777_619)
    }
    return result >>> 0
}

/**
 * Produces a lightweight deterministic fingerprint of a chat's story content
 * (messages and scriptstate) to detect unsaved progress vs read-only browsing.
 */
export function computeChatStoryFingerprint(
    chat: Pick<Chat, 'message' | 'scriptstate'> | undefined,
): string {
    if (!chat || !Array.isArray(chat.message)) return '0:0:0'
    let h1 = 2_166_136_261
    let h2 = 3_332_669_303
    for (const message of chat.message) {
        // Exclude volatile message.chatId so rerolling and swiping back to the
        // saved response restores an identical story fingerprint.
        const segment = `${message.role}|${message.disabled ? 1 : 0}|${message.isComment ? 1 : 0}|${message.data ?? ''}\u0000`
        h1 = fnv1aUpdate(h1, segment)
        h2 = fnv1aUpdate(h2, `${segment.length}:${message.data?.slice(-32) ?? ''}`)
    }
    if (chat.scriptstate && typeof chat.scriptstate === 'object') {
        const keys = Object.keys(chat.scriptstate).sort()
        for (const key of keys) {
            const pair = `${key}=${String(chat.scriptstate[key])}\u0001`
            h1 = fnv1aUpdate(h1, pair)
            h2 = fnv1aUpdate(h2, pair)
        }
    }
    return `${chat.message.length}:${h1.toString(36)}:${h2.toString(36)}`
}

export function isTreeNodeSlot(slot: Pick<MemorySaveSlotSummary, 'saveId'>): boolean {
    return classifyMemorySaveId(slot.saveId).kind === 'manual'
}

export function hasUnsavedStoryProgress(input: {
    chat: Pick<Chat, 'message' | 'scriptstate' | 'risuBardActiveSaveId' | 'risuBardActiveSaveFingerprint' | 'risuBardActiveSaveEphemeral'> | undefined
    slots?: readonly MemorySaveSlotSummary[]
}): boolean {
    const chat = input.chat
    if (!chat || chat.message.length === 0) return false
    const current = computeChatStoryFingerprint(chat)
    if (!chat.risuBardActiveSaveFingerprint) {
        return true
    }
    // Ephemeral autosave/quicksave loads do not count as unsaved until the user actually edits/chats.
    if (chat.risuBardActiveSaveEphemeral) {
        return current !== chat.risuBardActiveSaveFingerprint
    }
    if (!chat.risuBardActiveSaveId) {
        return true
    }
    if (input.slots && !input.slots.some((slot) => slot.saveId === chat.risuBardActiveSaveId)) {
        return true
    }
    return current !== chat.risuBardActiveSaveFingerprint
}

/**
 * Returns true when the Story Tree canvas should show a dashed temporary/live
 * node (either because the user has unsaved progress OR loaded an autosave/quicksave
 * that isn't a tree node yet so they can optionally promote it into a branch).
 */
export function shouldShowLiveTreeNode(input: {
    chat: Pick<Chat, 'message' | 'scriptstate' | 'risuBardActiveSaveId' | 'risuBardActiveSaveFingerprint' | 'risuBardActiveSaveEphemeral'> | undefined
    slots?: readonly MemorySaveSlotSummary[]
}): boolean {
    const chat = input.chat
    if (!chat || chat.message.length === 0) return false
    if (chat.risuBardActiveSaveEphemeral) return true
    return hasUnsavedStoryProgress(input)
}

export type SwitchAutoParkAction =
    | { kind: 'none' }
    | { kind: 'overwrite_tip'; saveId: string; parentSaveId?: string }
    | { kind: 'create_tip'; parentSaveId?: string }

/**
 * Determines which node should be the parent of a new checkpoint/auto-park:
 * - Forward turn progression (currentTurnCount > activeNode.turnCount): child of activeNode.
 * - Same-turn reroll/edit or rewind (currentTurnCount <= activeNode.turnCount):
 *   sibling of activeNode (attached to activeNode.parentSaveId) so T40 never chains into T40 -> T40.
 */
export function resolveBranchParentForCurrentState(input: {
    activeNode?: Pick<MemorySaveSlotSummary, 'saveId' | 'parentSaveId' | 'turnCount'>
    currentTurnCount: number
}): string | undefined {
    const active = input.activeNode
    if (!active) return undefined
    if (input.currentTurnCount > active.turnCount) {
        return active.saveId
    }
    return active.parentSaveId
}

/**
 * Decides whether switching to another Story Tree node requires auto-parking
 * the current unsaved progress, and whether to update an existing childless
 * auto_tip in place or create a new child/sibling auto_tip.
 */
export function resolveSwitchAutoParkAction(input: {
    chat: Pick<Chat, 'message' | 'scriptstate' | 'risuBardActiveSaveId' | 'risuBardActiveSaveFingerprint'> | undefined
    slots: readonly MemorySaveSlotSummary[]
    targetSaveId: string
}): SwitchAutoParkAction {
    if (!hasUnsavedStoryProgress({ chat: input.chat, slots: input.slots })) {
        return { kind: 'none' }
    }
    const activeId = input.chat?.risuBardActiveSaveId
    const treeSlots = input.slots.filter(isTreeNodeSlot)
    const activeNode = activeId
        ? treeSlots.find((slot) => slot.saveId === activeId)
        : undefined
    if (activeNode
        && activeNode.nodeRole === 'auto_tip'
        && activeNode.saveId !== input.targetSaveId) {
        const hasChildren = treeSlots.some((slot) => slot.parentSaveId === activeNode.saveId)
        if (!hasChildren) {
            return {
                kind: 'overwrite_tip',
                saveId: activeNode.saveId,
                parentSaveId: activeNode.parentSaveId,
            }
        }
    }
    const currentTurnCount = input.chat ? countChatTurns(input.chat.message) : 0
    const parentSaveId = resolveBranchParentForCurrentState({
        activeNode,
        currentTurnCount,
    })
    // Reuse an existing childless auto_tip at the same (parent, turn) instead
    // of accumulating duplicate auto-park nodes across repeated rerolls/switches.
    const reusableTip = treeSlots
        .filter((slot) =>
            slot.nodeRole === 'auto_tip'
            && slot.saveId !== input.targetSaveId
            && (slot.parentSaveId ?? undefined) === parentSaveId
            && slot.turnCount === currentTurnCount
            && !treeSlots.some((child) => child.parentSaveId === slot.saveId)
        )
        .sort((left, right) =>
            right.createdAt.localeCompare(left.createdAt)
            || right.saveId.localeCompare(left.saveId)
        )[0]
    if (reusableTip) {
        return {
            kind: 'overwrite_tip',
            saveId: reusableTip.saveId,
            ...(reusableTip.parentSaveId ? { parentSaveId: reusableTip.parentSaveId } : {}),
        }
    }
    return {
        kind: 'create_tip',
        ...(parentSaveId ? { parentSaveId } : {}),
    }
}

export function resolveActiveSaveAfterDeletion(input: {
    activeSaveId?: string
    deletedIds: ReadonlySet<string>
    slotsBeforeDelete: readonly MemorySaveSlotSummary[]
}): { changed: boolean; nextActiveSaveId?: string } {
    const activeId = input.activeSaveId
    if (!activeId || !input.deletedIds.has(activeId)) {
        return { changed: false, nextActiveSaveId: activeId }
    }
    const byId = new Map(input.slotsBeforeDelete.map((slot) => [slot.saveId, slot]))
    const visited = new Set<string>([activeId])
    let cursor = byId.get(activeId)?.parentSaveId
    while (cursor && !visited.has(cursor)) {
        visited.add(cursor)
        const candidate = byId.get(cursor)
        if (!candidate) break
        if (!input.deletedIds.has(candidate.saveId) && isTreeNodeSlot(candidate)) {
            return { changed: true, nextActiveSaveId: candidate.saveId }
        }
        cursor = candidate.parentSaveId
    }
    return { changed: true, nextActiveSaveId: undefined }
}

export type CheckpointSaveTarget =
    | { kind: 'promote_tip'; saveId: string; parentSaveId?: string }
    | { kind: 'create_checkpoint'; parentSaveId?: string }

export function resolveCheckpointSaveTarget(input: {
    chat: Pick<Chat, 'message' | 'scriptstate' | 'risuBardActiveSaveId' | 'risuBardActiveSaveFingerprint'> | undefined
    slots: readonly MemorySaveSlotSummary[]
}): CheckpointSaveTarget {
    const activeId = input.chat?.risuBardActiveSaveId
    const treeSlots = input.slots.filter(isTreeNodeSlot)
    const activeNode = activeId
        ? treeSlots.find((slot) => slot.saveId === activeId)
        : undefined
    if (activeNode
        && activeNode.nodeRole === 'auto_tip'
        && !hasUnsavedStoryProgress({ chat: input.chat, slots: input.slots })) {
        return {
            kind: 'promote_tip',
            saveId: activeNode.saveId,
            parentSaveId: activeNode.parentSaveId,
        }
    }
    const currentTurnCount = input.chat ? countChatTurns(input.chat.message) : 0
    const parentSaveId = resolveBranchParentForCurrentState({
        activeNode,
        currentTurnCount,
    })
    return {
        kind: 'create_checkpoint',
        ...(parentSaveId ? { parentSaveId } : {}),
    }
}

const LEGACY_AUTO_TIP_NAME_RE = /^자동 보존(?:\s*\(T\d+\))?$/

export function explicitNodeName(
    slot: Pick<MemorySaveSlotSummary, 'sourceChatName' | 'nodeName' | 'nodeRole'>,
    currentChatName = '',
): string {
    if (typeof slot.nodeName === 'string') {
        const explicit = slot.nodeName.trim()
        if (!explicit) return ''
        if (slot.nodeRole === 'auto_tip' && LEGACY_AUTO_TIP_NAME_RE.test(explicit)) return ''
        return explicit
    }
    const trimmed = slot.sourceChatName?.trim() ?? ''
    if (!trimmed || trimmed === currentChatName.trim()) return ''
    if (slot.nodeRole === 'auto_tip' && LEGACY_AUTO_TIP_NAME_RE.test(trimmed)) return ''
    return trimmed
}

export interface ResolvedNodeDisplayName {
    label: string
    explicit: string
    inheritedFrom?: string
    isInherited: boolean
}

/**
 * Resolves a node's display label without relying on lagging BardWiki event titles:
 * 1) Explicit user-assigned node name
 * 2) Inherited name from the nearest named ancestor in the branch
 * 3) Clean fallback from nodeRole / nodeTag (turn number is shown separately as the primary anchor)
 */
export function resolveNodeDisplayName(
    slot: Pick<MemorySaveSlotSummary, 'saveId' | 'parentSaveId' | 'sourceChatName' | 'nodeName' | 'turnCount' | 'nodeRole' | 'nodeTag' | 'isMainPath'>,
    allSlots: readonly MemorySaveSlotSummary[] = [],
    currentChatName = '',
    fallbackTag?: StoryNodeTag,
): ResolvedNodeDisplayName {
    const own = explicitNodeName(slot, currentChatName)
    if (own) {
        return { label: own, explicit: own, isInherited: false }
    }
    if (slot.parentSaveId && allSlots.length > 0) {
        const byId = new Map(allSlots.map((item) => [item.saveId, item]))
        const visited = new Set<string>([slot.saveId])
        let cursor: string | undefined = slot.parentSaveId
        while (cursor && !visited.has(cursor)) {
            visited.add(cursor)
            const ancestor = byId.get(cursor)
            if (!ancestor) break
            const ancestorName = explicitNodeName(ancestor, currentChatName)
            if (ancestorName) {
                return {
                    label: ancestorName,
                    explicit: '',
                    inheritedFrom: ancestor.saveId,
                    isInherited: true,
                }
            }
            cursor = ancestor.parentSaveId
        }
    }
    if (slot.nodeRole === 'auto_tip') {
        return { label: '자동 보존', explicit: '', isInherited: false }
    }
    const resolvedTag: StoryNodeTag = slot.nodeTag ?? fallbackTag ?? (slot.isMainPath ? 'main' : 'branch')
    const fallback = STORY_NODE_TAG_LABELS[resolvedTag]
    return { label: fallback, explicit: '', isInherited: false }
}

export function defaultNodeTitle(
    slot: Pick<MemorySaveSlotSummary, 'saveId' | 'parentSaveId' | 'sourceChatName' | 'nodeName' | 'turnCount' | 'nodeRole' | 'nodeTag' | 'isMainPath'>,
    currentChatName = '',
    allSlots: readonly MemorySaveSlotSummary[] = [],
): string {
    return resolveNodeDisplayName(slot, allSlots, currentChatName).label
}

export function findNodeDescendants(
    slots: readonly MemorySaveSlotSummary[],
    rootSaveId: string,
): Set<string> {
    const childrenByParent = new Map<string, string[]>()
    for (const slot of slots) {
        if (!slot.parentSaveId) continue
        const list = childrenByParent.get(slot.parentSaveId) ?? []
        list.push(slot.saveId)
        childrenByParent.set(slot.parentSaveId, list)
    }
    const descendants = new Set<string>()
    const queue = [...(childrenByParent.get(rootSaveId) ?? [])]
    while (queue.length > 0) {
        const current = queue.shift()!
        if (descendants.has(current) || current === rootSaveId) continue
        descendants.add(current)
        for (const child of childrenByParent.get(current) ?? []) {
            queue.push(child)
        }
    }
    return descendants
}

export function findNodeAncestors(
    slots: readonly MemorySaveSlotSummary[],
    saveId: string,
): Set<string> {
    const byId = new Map(slots.map((slot) => [slot.saveId, slot]))
    const ancestors = new Set<string>()
    const visited = new Set<string>([saveId])
    let cursor = byId.get(saveId)?.parentSaveId
    while (cursor && !visited.has(cursor)) {
        visited.add(cursor)
        const parent = byId.get(cursor)
        if (!parent) break
        ancestors.add(parent.saveId)
        cursor = parent.parentSaveId
    }
    return ancestors
}

/**
 * Synchronizes main-path flags and tags across all tree nodes in a chat when
 * `targetSaveId` is designated as the main anchor:
 * - Ancestors on the single path from root to `targetSaveId` become `nodeTag: 'main'`
 *   (and lose `isMainPath` so `targetSaveId` remains the single anchor).
 * - Descendants of `targetSaveId` lose `isMainPath` while preserving their tags.
 * - Divergent branches lose `isMainPath`, and any stale explicit `nodeTag: 'main'`
 *   on them is cleared so they fall back cleanly to `'branch'`.
 */
export function syncMainPathInSlots(
    slots: readonly MemorySaveSlotSummary[],
    targetSaveId: string,
): MemorySaveSlotSummary[] {
    const treeSlots = slots.filter(isTreeNodeSlot)
    const ancestors = findNodeAncestors(treeSlots, targetSaveId)
    const descendants = findNodeDescendants(treeSlots, targetSaveId)
    return slots.map((slot) => {
        if (!isTreeNodeSlot(slot) || slot.saveId === targetSaveId) {
            return slot
        }
        if (ancestors.has(slot.saveId)) {
            if (!slot.isMainPath && slot.nodeTag === 'main') return slot
            const { isMainPath: _removed, ...rest } = slot
            return { ...rest, nodeTag: 'main' }
        }
        if (descendants.has(slot.saveId)) {
            if (!slot.isMainPath) return slot
            const { isMainPath: _removed, ...rest } = slot
            return rest
        }
        if (!slot.isMainPath && slot.nodeTag !== 'main') return slot
        const { isMainPath: _removedMain, nodeTag: _removedTag, ...rest } = slot
        return slot.nodeTag === 'main' ? rest : { ...rest, ...(slot.nodeTag ? { nodeTag: slot.nodeTag } : {}) }
    })
}

export function needsMainPathSync(
    slots: readonly MemorySaveSlotSummary[],
    targetSaveId: string,
): boolean {
    const treeSlots = slots.filter(isTreeNodeSlot)
    const target = treeSlots.find((slot) => slot.saveId === targetSaveId)
    if (!target || !target.isMainPath) return true
    const ancestors = findNodeAncestors(treeSlots, targetSaveId)
    const descendants = findNodeDescendants(treeSlots, targetSaveId)
    for (const slot of treeSlots) {
        if (slot.saveId === targetSaveId) continue
        if (slot.isMainPath) return true
        if (ancestors.has(slot.saveId)) {
            if (slot.nodeTag !== 'main') return true
        } else if (!descendants.has(slot.saveId)) {
            if (slot.nodeTag === 'main') return true
        }
    }
    return false
}
