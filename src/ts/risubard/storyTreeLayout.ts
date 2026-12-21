import type { MemorySaveSlotSummary, StoryNodeTag } from './memorySaveSlots'
import { isTreeNodeSlot } from './storyTreeState'

export const STORY_TREE_LIVE_NODE_ID = '__risubard_live_head__'
export const STORY_TREE_CHAIN_PREFIX = '__risubard_chain__:'
export const STORY_TREE_COL_GAP = 98
export const STORY_TREE_ROW_GAP = 88
export const STORY_TREE_NODE_WIDTH = 78
export const STORY_TREE_NODE_HEIGHT = 78

export type StoryTreeNodeShape = 'square' | 'portrait'
export type StoryTreeChainExpandLimit = 5 | 10 | 20 | 'all'

export const STORY_TREE_CHAIN_EXPAND_LIMITS: readonly StoryTreeChainExpandLimit[] = [5, 10, 20, 'all']
export const DEFAULT_STORY_TREE_CHAIN_EXPAND_LIMIT: StoryTreeChainExpandLimit = 10

export function parseStoryTreeChainExpandLimit(raw: string | null | undefined): StoryTreeChainExpandLimit {
    if (raw === '5') return 5
    if (raw === '10') return 10
    if (raw === '20') return 20
    if (raw === 'all') return 'all'
    return DEFAULT_STORY_TREE_CHAIN_EXPAND_LIMIT
}

export function selectLinearChainExpandNodeIds(
    collapsedNodeIds: readonly string[],
    limit: StoryTreeChainExpandLimit = DEFAULT_STORY_TREE_CHAIN_EXPAND_LIMIT,
): string[] {
    if (collapsedNodeIds.length === 0) return []
    if (limit === 'all' || collapsedNodeIds.length <= limit) {
        return [...collapsedNodeIds]
    }
    return collapsedNodeIds.slice(-limit)
}

export interface StoryTreeNodeDimensions {
    width: number
    height: number
    colGap: number
    rowGap: number
}

export const STORY_TREE_NODE_DIMENSIONS: Record<StoryTreeNodeShape, StoryTreeNodeDimensions> = {
    square: {
        width: STORY_TREE_NODE_WIDTH,
        height: STORY_TREE_NODE_HEIGHT,
        colGap: STORY_TREE_COL_GAP,
        rowGap: STORY_TREE_ROW_GAP,
    },
    portrait: {
        width: 66,
        height: 88,
        colGap: 86,
        rowGap: 98,
    },
}

export function getStoryTreeNodeDimensions(shape: StoryTreeNodeShape = 'square'): StoryTreeNodeDimensions {
    return STORY_TREE_NODE_DIMENSIONS[shape] ?? STORY_TREE_NODE_DIMENSIONS.square
}

export interface StoryTreeLayoutNode {
    id: string
    slot?: MemorySaveSlotSummary
    parentId?: string
    depth: number
    x: number
    y: number
    isMainPath: boolean
    isActive: boolean
    isLiveGhost: boolean
    isRerollGhost: boolean
    isChainSummary: boolean
    chainId?: string
    collapsedNodeIds?: string[]
    matchesFilter: boolean
    childCount: number
    totalDescendantCount: number
    isBranchCollapsed: boolean
}

export interface StoryTreeLayoutEdge {
    id: string
    fromId: string
    toId: string
    d: string
    isMainPath: boolean
    isLiveGhost: boolean
    isChainSummary: boolean
}

export interface StoryTreeLayoutResult {
    nodes: StoryTreeLayoutNode[]
    edges: StoryTreeLayoutEdge[]
    mainPathIds: Set<string>
    collapsibleChainCount: number
    bounds: {
        minX: number
        maxX: number
        minY: number
        maxY: number
        width: number
        height: number
    }
}

interface InternalNode {
    id: string
    slot?: MemorySaveSlotSummary
    parentId?: string
    children: InternalNode[]
    depth: number
    isLiveGhost: boolean
    isRerollGhost: boolean
    isChainSummary: boolean
    chainId?: string
    collapsedNodeIds?: string[]
    createdAt: string
    totalDescendantCount: number
    originalChildCount: number
}

function bezierPath(x1: number, y1: number, x2: number, y2: number, nodeWidth: number): string {
    const startX = x1 + nodeWidth / 2
    const endX = x2 - nodeWidth / 2
    const span = Math.max(0, endX - startX)
    const deltaX = Math.max(8, Math.min(22, span * 0.55))
    return `M ${startX} ${y1} C ${startX + deltaX} ${y1}, ${endX - deltaX} ${y2}, ${endX} ${y2}`
}

function subtreeDepth(node: InternalNode): number {
    if (node.children.length === 0) return 1
    let maxChild = 0
    for (const child of node.children) {
        maxChild = Math.max(maxChild, subtreeDepth(child))
    }
    return 1 + maxChild
}

function countDescendants(node: InternalNode): number {
    let total = 0
    for (const child of node.children) {
        if (child.isLiveGhost) continue
        total += 1 + countDescendants(child)
    }
    node.totalDescendantCount = total
    return total
}

function measureSubtreeLanes(node: InternalNode): number {
    if (node.children.length === 0) return 1
    let total = 0
    for (const child of node.children) {
        total += measureSubtreeLanes(child)
    }
    return Math.max(1, total)
}

function placeSubtree(
    node: InternalNode,
    startLane: number,
    direction: -1 | 1,
    coords: Map<string, { x: number; y: number }>,
    dims: StoryTreeNodeDimensions,
): number {
    const span = measureSubtreeLanes(node)
    const centerLane = startLane + (span - 1) / 2
    coords.set(node.id, {
        x: node.depth * dims.colGap,
        y: direction * centerLane * dims.rowGap,
    })
    let cursor = startLane
    for (const child of node.children) {
        cursor = placeSubtree(child, cursor, direction, coords, dims)
    }
    return startLane + span
}

function isNonMainBranchTag(tag: StoryNodeTag | undefined): boolean {
    return tag === 'branch' || tag === 'side' || tag === 'bad_ending'
}

function findMainSpineLeaf(
    root: InternalNode,
    byId: ReadonlyMap<string, InternalNode>,
): InternalNode {
    const isNonMainNode = (node: InternalNode): boolean => {
        if (isNonMainBranchTag(node.slot?.nodeTag)) return true
        if (node.isChainSummary && node.collapsedNodeIds?.length) {
            return node.collapsedNodeIds.some((id) => isNonMainBranchTag(byId.get(id)?.slot?.nodeTag))
        }
        return false
    }
    const explicitMainWeight = (node: InternalNode): number => {
        if (node.slot?.nodeTag === 'main') return 1
        if (node.isChainSummary && node.collapsedNodeIds?.length) {
            return node.collapsedNodeIds.reduce(
                (sum, id) => sum + (byId.get(id)?.slot?.nodeTag === 'main' ? 1 : 0),
                0,
            )
        }
        return 0
    }

    let best = root
    let bestExplicitMainCount = explicitMainWeight(root)
    let bestDepth = root.depth
    const visit = (node: InternalNode, pathExplicitMainCount: number, isRoot: boolean): void => {
        if (node.isLiveGhost) return
        if (!isRoot && isNonMainNode(node)) return
        const nextExplicitMainCount = pathExplicitMainCount + explicitMainWeight(node)
        if (!node.isChainSummary && (
            nextExplicitMainCount > bestExplicitMainCount
            || (nextExplicitMainCount === bestExplicitMainCount && node.depth > bestDepth)
        )) {
            best = node
            bestExplicitMainCount = nextExplicitMainCount
            bestDepth = node.depth
        }
        for (const child of node.children) {
            visit(child, nextExplicitMainCount, false)
        }
    }
    visit(root, 0, true)
    return best
}

function canCompressLinearNode(
    node: InternalNode,
    activeSaveId: string | undefined,
    selectedId: string | undefined,
    expandedLinearNodeIds: ReadonlySet<string>,
): boolean {
    if (node.isLiveGhost || node.isChainSummary || !node.slot) return false
    if (node.id === activeSaveId || node.id === selectedId) return false
    if (expandedLinearNodeIds.has(node.id)) return false
    if (node.slot.isMainPath) return false
    if (node.slot.nodeTag === 'ending' || node.slot.nodeTag === 'bad_ending') return false
    // Strictly linear pass-through node between branch points (even if named)
    return node.children.length === 1 && !node.children[0].isLiveGhost
}

export function buildStoryTreeLayout(input: {
    slots: readonly MemorySaveSlotSummary[]
    activeSaveId?: string
    selectedId?: string
    currentChatName?: string
    hasUnsavedProgress?: boolean
    liveTurnCount?: number
    tagFilter?: StoryNodeTag | 'all'
    collapsedBranchIds?: ReadonlySet<string>
    collapseLinearChains?: boolean
    expandedChainIds?: ReadonlySet<string>
    expandedLinearNodeIds?: ReadonlySet<string>
    siblingOrder?: Readonly<Record<string, readonly string[]>>
    nodeShape?: StoryTreeNodeShape
}): StoryTreeLayoutResult {
    const dims = getStoryTreeNodeDimensions(input.nodeShape)
    const collapsedBranchIds = input.collapsedBranchIds ?? new Set<string>()
    const expandedChainIds = input.expandedChainIds ?? new Set<string>()
    const expandedLinearNodeIds = input.expandedLinearNodeIds ?? new Set<string>()
    const siblingOrder = input.siblingOrder ?? {}

    const treeSlots = input.slots
        .filter(isTreeNodeSlot)
        .slice()
        .sort((left, right) =>
            left.createdAt.localeCompare(right.createdAt)
            || left.saveId.localeCompare(right.saveId)
        )

    const byId = new Map<string, InternalNode>()
    for (const slot of treeSlots) {
        byId.set(slot.saveId, {
            id: slot.saveId,
            slot,
            parentId: slot.parentSaveId,
            children: [],
            depth: 0,
            isLiveGhost: false,
            isRerollGhost: false,
            isChainSummary: false,
            createdAt: slot.createdAt,
            totalDescendantCount: 0,
            originalChildCount: 0,
        })
    }

    const roots: InternalNode[] = []
    for (const node of byId.values()) {
        if (!node.parentId || node.parentId === node.id || !byId.has(node.parentId)) {
            node.parentId = undefined
            roots.push(node)
            continue
        }
        const visited = new Set<string>([node.id])
        let cursor: string | undefined = node.parentId
        let cyclic = false
        while (cursor) {
            if (visited.has(cursor)) {
                cyclic = true
                break
            }
            visited.add(cursor)
            cursor = byId.get(cursor)?.parentId
        }
        if (cyclic) {
            node.parentId = undefined
            roots.push(node)
        }
        else {
            byId.get(node.parentId)!.children.push(node)
        }
    }

    if (input.hasUnsavedProgress) {
        const activeAnchor = input.activeSaveId ? byId.get(input.activeSaveId) : undefined
        const liveTurn = input.liveTurnCount ?? 0
        const isSameTurnReroll = Boolean(
            activeAnchor?.slot && liveTurn <= activeAnchor.slot.turnCount
        )
        // Same-turn reroll attaches as a sibling under activeAnchor's parent, not as a child of activeAnchor.
        const ghostParent = isSameTurnReroll
            ? (activeAnchor?.parentId ? byId.get(activeAnchor.parentId) : undefined)
            : activeAnchor
        const ghost: InternalNode = {
            id: STORY_TREE_LIVE_NODE_ID,
            parentId: ghostParent?.id,
            children: [],
            depth: 0,
            isLiveGhost: true,
            isRerollGhost: isSameTurnReroll,
            isChainSummary: false,
            createdAt: '9999-12-31T23:59:59.999Z',
            totalDescendantCount: 0,
            originalChildCount: 0,
        }
        byId.set(ghost.id, ghost)
        if (ghostParent) ghostParent.children.push(ghost)
        else roots.push(ghost)
    }

    // Record true descendant counts before applying branch collapses.
    for (const root of roots) countDescendants(root)
    for (const node of byId.values()) {
        node.originalChildCount = node.children.filter((child) => !child.isLiveGhost).length
    }

    // Prune children of collapsed branches (keeping live ghost if directly attached).
    const pruneCollapsed = (node: InternalNode): void => {
        if (collapsedBranchIds.has(node.id)) {
            node.children = node.children.filter((child) => child.isLiveGhost)
            return
        }
        for (const child of node.children) pruneCollapsed(child)
    }
    for (const root of roots) pruneCollapsed(root)

    // Optionally fold linear runs of intermediate checkpoints into compact summary pills.
    let collapsibleChainCount = 0
    const foldLinearChains = (parent: InternalNode): void => {
        const nextChildren: InternalNode[] = []
        for (const child of parent.children) {
            if (canCompressLinearNode(child, input.activeSaveId, input.selectedId, expandedLinearNodeIds)) {
                const run: InternalNode[] = []
                let cursor: InternalNode = child
                while (canCompressLinearNode(cursor, input.activeSaveId, input.selectedId, expandedLinearNodeIds)) {
                    run.push(cursor)
                    cursor = cursor.children[0]
                }
                const chainId = `${STORY_TREE_CHAIN_PREFIX}${run[0].id}`
                collapsibleChainCount += 1
                if (input.collapseLinearChains && !expandedChainIds.has(chainId)) {
                    const summaryNode: InternalNode = {
                        id: chainId,
                        parentId: parent.id,
                        children: [cursor],
                        depth: 0,
                        isLiveGhost: false,
                        isRerollGhost: false,
                        isChainSummary: true,
                        chainId,
                        collapsedNodeIds: run.map((item) => item.id),
                        createdAt: run[0].createdAt,
                        totalDescendantCount: run.length + cursor.totalDescendantCount,
                        originalChildCount: 1,
                    }
                    cursor.parentId = summaryNode.id
                    nextChildren.push(summaryNode)
                    foldLinearChains(cursor)
                    continue
                }
                nextChildren.push(child)
                foldLinearChains(cursor)
                continue
            }
            nextChildren.push(child)
            foldLinearChains(child)
        }
        parent.children = nextChildren
    }
    for (const root of roots) foldLinearChains(root)

    // Rebuild visible node map after pruning/folding.
    const visibleById = new Map<string, InternalNode>()
    const collectVisible = (node: InternalNode, depth: number): void => {
        node.depth = depth
        visibleById.set(node.id, node)
        for (const child of node.children) collectVisible(child, depth + 1)
    }
    for (const root of roots) collectVisible(root, 0)

    // Determine main spine path: pinned isMainPath node -> main spine leaf in its subtree -> root, else primary root's main spine leaf (independent of activeSaveId!).
    const mainPathIds = new Set<string>()
    const pinned = treeSlots.find((slot) => slot.isMainPath && visibleById.has(slot.saveId))
    const pinnedNode = pinned ? visibleById.get(pinned.saveId) : undefined
    let spineTarget: InternalNode | undefined = pinnedNode ? findMainSpineLeaf(pinnedNode, byId) : undefined
    if (!spineTarget && roots.length > 0) {
        const sortedRoots = roots.slice().sort((left, right) => {
            const leftBranch = isNonMainBranchTag(left.slot?.nodeTag) ? 1 : 0
            const rightBranch = isNonMainBranchTag(right.slot?.nodeTag) ? 1 : 0
            if (leftBranch !== rightBranch) return leftBranch - rightBranch
            const leftMain = left.slot?.nodeTag === 'main' ? 1 : 0
            const rightMain = right.slot?.nodeTag === 'main' ? 1 : 0
            if (leftMain !== rightMain) return rightMain - leftMain
            return subtreeDepth(right) - subtreeDepth(left)
        })
        spineTarget = findMainSpineLeaf(sortedRoots[0], byId)
    }
    let primaryRootId: string | undefined
    if (spineTarget) {
        let cursor: InternalNode | undefined = spineTarget
        while (cursor) {
            mainPathIds.add(cursor.id)
            primaryRootId = cursor.id
            cursor = cursor.parentId ? visibleById.get(cursor.parentId) : undefined
        }
    }

    // Apply user-customized sibling ordering before lane assignment.
    const sortByCustomOrder = (parentKey: string, list: InternalNode[]): InternalNode[] => {
        const order = siblingOrder[parentKey]
        if (!order || order.length === 0) return list
        const rank = new Map(order.map((id, idx) => [id, idx]))
        return list.slice().sort((left, right) => {
            const lr = rank.get(left.id) ?? Number.MAX_SAFE_INTEGER
            const rr = rank.get(right.id) ?? Number.MAX_SAFE_INTEGER
            return lr - rr
        })
    }
    for (const node of visibleById.values()) {
        if (node.children.length > 1) {
            node.children = sortByCustomOrder(node.id, node.children)
        }
    }

    const coords = new Map<string, { x: number; y: number }>()
    let upperNextLane = 1
    let lowerNextLane = 1

    const primaryRoot = roots.find((root) => root.id === primaryRootId) ?? roots[0]
    if (primaryRoot) {
        let spineCursor: InternalNode | undefined = primaryRoot
        let sideToggle: -1 | 1 = -1
        while (spineCursor) {
            coords.set(spineCursor.id, {
                x: spineCursor.depth * dims.colGap,
                y: 0,
            })
            let nextMainChild: InternalNode | undefined
            const sideChildren: InternalNode[] = []
            for (const child of spineCursor.children) {
                if (mainPathIds.has(child.id) && !nextMainChild) {
                    nextMainChild = child
                }
                else {
                    sideChildren.push(child)
                }
            }
            const customOrder = siblingOrder[spineCursor.id]
            for (const side of sideChildren) {
                if (customOrder && customOrder.length > 0) {
                    const mainIndex = nextMainChild ? customOrder.indexOf(nextMainChild.id) : -1
                    const sideIndex = customOrder.indexOf(side.id)
                    if (mainIndex >= 0 && sideIndex >= 0) {
                        if (sideIndex < mainIndex) {
                            upperNextLane = placeSubtree(side, upperNextLane, -1, coords, dims)
                        }
                        else {
                            lowerNextLane = placeSubtree(side, lowerNextLane, 1, coords, dims)
                        }
                        continue
                    }
                }
                if (sideToggle === -1) {
                    upperNextLane = placeSubtree(side, upperNextLane, -1, coords, dims)
                    sideToggle = 1
                }
                else {
                    lowerNextLane = placeSubtree(side, lowerNextLane, 1, coords, dims)
                    sideToggle = -1
                }
            }
            spineCursor = nextMainChild
        }
    }

    for (const root of roots) {
        if (root === primaryRoot) continue
        lowerNextLane = placeSubtree(root, lowerNextLane, 1, coords, dims)
    }

    const filter = input.tagFilter ?? 'all'
    const nodes: StoryTreeLayoutNode[] = []
    const edges: StoryTreeLayoutEdge[] = []

    for (const node of visibleById.values()) {
        const position = coords.get(node.id) ?? { x: node.depth * dims.colGap, y: 0 }
        const onMainPath = mainPathIds.has(node.id)
        const effectiveTag: StoryNodeTag = node.slot?.nodeTag ?? (onMainPath ? 'main' : 'branch')
        const matchesFilter = filter === 'all'
            || node.isLiveGhost
            || node.isChainSummary
            || effectiveTag === filter
        nodes.push({
            id: node.id,
            slot: node.slot,
            parentId: node.parentId,
            depth: node.depth,
            x: position.x,
            y: position.y,
            isMainPath: onMainPath,
            isActive: Boolean(input.activeSaveId && node.id === input.activeSaveId),
            isLiveGhost: node.isLiveGhost,
            isRerollGhost: node.isRerollGhost,
            isChainSummary: node.isChainSummary,
            chainId: node.chainId,
            collapsedNodeIds: node.collapsedNodeIds,
            matchesFilter,
            childCount: node.originalChildCount,
            totalDescendantCount: node.totalDescendantCount,
            isBranchCollapsed: collapsedBranchIds.has(node.id),
        })
        if (node.parentId && coords.has(node.parentId)) {
            const parentPos = coords.get(node.parentId)!
            edges.push({
                id: `${node.parentId}->${node.id}`,
                fromId: node.parentId,
                toId: node.id,
                d: bezierPath(parentPos.x, parentPos.y, position.x, position.y, dims.width),
                isMainPath: mainPathIds.has(node.parentId) && mainPathIds.has(node.id),
                isLiveGhost: node.isLiveGhost,
                isChainSummary: node.isChainSummary,
            })
        }
    }

    if (nodes.length === 0) {
        return {
            nodes,
            edges,
            mainPathIds,
            collapsibleChainCount,
            bounds: { minX: 0, maxX: 0, minY: 0, maxY: 0, width: 0, height: 0 },
        }
    }

    const halfW = dims.width / 2 + 24
    const halfH = dims.height / 2 + 24
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const node of nodes) {
        minX = Math.min(minX, node.x - halfW)
        maxX = Math.max(maxX, node.x + halfW)
        minY = Math.min(minY, node.y - halfH)
        maxY = Math.max(maxY, node.y + halfH)
    }

    return {
        nodes,
        edges,
        mainPathIds,
        collapsibleChainCount,
        bounds: {
            minX,
            maxX,
            minY,
            maxY,
            width: Math.max(1, maxX - minX),
            height: Math.max(1, maxY - minY),
        },
    }
}

export function resolveNewTreeCheckpointMeta(input: {
    existingSlots: readonly MemorySaveSlotSummary[]
    parentSaveId?: string
    requestedNodeTag?: StoryNodeTag
    requestedIsMainPath?: boolean
}): {
    nodeTag?: StoryNodeTag
    isMainPath?: boolean
} {
    const existingTreeSlots = input.existingSlots.filter(isTreeNodeSlot)
    if (existingTreeSlots.length === 0) {
        return {
            nodeTag: input.requestedNodeTag ?? 'main',
            isMainPath: input.requestedIsMainPath ?? true,
        }
    }

    if (input.requestedNodeTag === 'main') {
        return {
            nodeTag: 'main',
            isMainPath: input.requestedIsMainPath ?? true,
        }
    }

    const currentLayout = buildStoryTreeLayout({ slots: existingTreeSlots })
    const parent = input.parentSaveId
        ? existingTreeSlots.find((slot) => slot.saveId === input.parentSaveId)
        : undefined
    const parentOnMainPath = Boolean(parent && currentLayout.mainPathIds.has(parent.saveId))
    const parentHasMainChild = Boolean(
        parent && existingTreeSlots.some(
            (slot) => slot.parentSaveId === parent.saveId && currentLayout.mainPathIds.has(slot.saveId),
        ),
    )

    if (parentOnMainPath && !parentHasMainChild) {
        if (isNonMainBranchTag(input.requestedNodeTag)) {
            return {
                nodeTag: input.requestedNodeTag,
                isMainPath: input.requestedIsMainPath,
            }
        }
        return {
            nodeTag: input.requestedNodeTag,
            isMainPath: input.requestedIsMainPath ?? true,
        }
    }

    if (parent && !parentOnMainPath) {
        const inheritedTag: StoryNodeTag = parent.nodeTag === 'side' ? 'side' : 'branch'
        return {
            nodeTag: input.requestedNodeTag ?? inheritedTag,
            isMainPath: input.requestedIsMainPath,
        }
    }

    return {
        nodeTag: input.requestedNodeTag ?? 'branch',
        isMainPath: input.requestedIsMainPath,
    }
}
