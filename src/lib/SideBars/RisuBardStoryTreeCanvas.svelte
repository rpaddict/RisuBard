<script lang="ts">
    import { onDestroy } from 'svelte'
    import {
        CheckIcon,
        CircleHelpIcon,
        CopyPlusIcon,
        CornerDownRightIcon,
        CrosshairIcon,
        FlagIcon,
        FoldHorizontalIcon,
        GitBranchIcon,
        GitBranchPlusIcon,
        HandIcon,
        Link2Icon,
        LoaderCircleIcon,
        Maximize2Icon,
        MinusIcon,
        PencilIcon,
        PinIcon,
        PlusIcon,
        RectangleVerticalIcon,
        SaveIcon,
        SkullIcon,
        SparklesIcon,
        SquareIcon,
        StarIcon,
        Trash2Icon,
        UnfoldHorizontalIcon,
        XIcon,
    } from '@lucide/svelte'
    import type {
        MemorySavePreviewMessage,
        MemorySaveSlotSummary,
        StoryNodeRole,
        StoryNodeTag,
    } from 'src/ts/risubard/memorySaveSlots'
    import {
        STORY_TREE_CHAIN_EXPAND_LIMITS,
        STORY_TREE_LIVE_NODE_ID,
        buildStoryTreeLayout,
        getStoryTreeNodeDimensions,
        parseStoryTreeChainExpandLimit,
        selectLinearChainExpandNodeIds,
        type StoryTreeChainExpandLimit,
        type StoryTreeNodeShape,
    } from 'src/ts/risubard/storyTreeLayout'
    import {
        STORY_NODE_TAGS,
        STORY_NODE_TAG_LABELS,
        findNodeDescendants,
        isTreeNodeSlot,
        needsMainPathSync,
        resolveNodeDisplayName,
    } from 'src/ts/risubard/storyTreeState'
    import ShButton from '../UI/GUI/ShButton.svelte'

    interface Props {
        slots: readonly MemorySaveSlotSummary[]
        selectedId: string
        activeSaveId?: string
        hasUnsavedProgress: boolean
        showLiveNode?: boolean
        liveNodeIsEphemeral?: boolean
        liveTurnCount: number
        currentChatName?: string
        previewMessages?: readonly MemorySavePreviewMessage[]
        previewLoading?: boolean
        busy?: boolean
        onSelect: (saveId: string) => void
        onClearSelection?: () => void
        onSwitch: (saveId: string) => void
        onSaveLive?: () => void
        onSaveUnderNode?: (parentSaveId: string) => void
        onDetach?: (saveId: string) => void
        onOverwrite?: (saveId: string) => void
        onUpdateMeta?: (
            saveId: string,
            patch: {
                name?: string | null
                nodeTag?: StoryNodeTag | null
                memo?: string | null
                nodeRole?: StoryNodeRole | null
                parentSaveId?: string | null
                isMainPath?: boolean
            },
        ) => Promise<void> | void
        onDeleteNode?: (saveId: string, mode: 'single' | 'subtree') => void
        onDeleteManyNodes?: (saveIds: string[]) => Promise<boolean> | void
    }

    let {
        slots,
        selectedId,
        activeSaveId,
        hasUnsavedProgress,
        showLiveNode,
        liveNodeIsEphemeral = false,
        liveTurnCount,
        currentChatName = '',
        previewMessages = [],
        previewLoading = false,
        busy = false,
        onSelect,
        onClearSelection,
        onSwitch,
        onSaveLive,
        onSaveUnderNode,
        onDetach,
        onOverwrite,
        onUpdateMeta,
        onDeleteNode,
        onDeleteManyNodes,
    }: Props = $props()

    const NODE_SHAPE_STORAGE_KEY = 'risubard.storyTree.nodeShape'
    const COLLAPSE_LINEAR_STORAGE_KEY = 'risubard.storyTree.collapseLinearChains'
    const CHAIN_EXPAND_LIMIT_STORAGE_KEY = 'risubard.storyTree.chainExpandLimit'
    function readInitialNodeShape(): StoryTreeNodeShape {
        try {
            return localStorage.getItem(NODE_SHAPE_STORAGE_KEY) === 'portrait' ? 'portrait' : 'square'
        } catch {
            return 'square'
        }
    }
    function readInitialCollapseLinearChains(): boolean {
        try {
            return localStorage.getItem(COLLAPSE_LINEAR_STORAGE_KEY) === 'true'
        } catch {
            return false
        }
    }
    function readInitialChainExpandLimit(): StoryTreeChainExpandLimit {
        try {
            return parseStoryTreeChainExpandLimit(localStorage.getItem(CHAIN_EXPAND_LIMIT_STORAGE_KEY))
        } catch {
            return 10
        }
    }

    let tagFilter = $state<StoryNodeTag | 'all'>('all')
    let nodeShape = $state<StoryTreeNodeShape>(readInitialNodeShape())
    const nodeDims = $derived(getStoryTreeNodeDimensions(nodeShape))

    function setNodeShape(next: StoryTreeNodeShape): void {
        if (nodeShape === next) return
        nodeShape = next
        try {
            localStorage.setItem(NODE_SHAPE_STORAGE_KEY, next)
        } catch {
            // Ignore storage failures in private or restricted contexts.
        }
    }
    let collapsedBranchIds = $state<Set<string>>(new Set())
    let collapseLinearChains = $state(readInitialCollapseLinearChains())
    function setCollapseLinearChains(next: boolean): void {
        if (collapseLinearChains === next) return
        collapseLinearChains = next
        try {
            localStorage.setItem(COLLAPSE_LINEAR_STORAGE_KEY, String(next))
        } catch {
            // Ignore storage failures in private or restricted contexts.
        }
    }
    let chainExpandLimit = $state<StoryTreeChainExpandLimit>(readInitialChainExpandLimit())
    function setChainExpandLimit(next: StoryTreeChainExpandLimit): void {
        if (chainExpandLimit === next) return
        chainExpandLimit = next
        try {
            localStorage.setItem(CHAIN_EXPAND_LIMIT_STORAGE_KEY, String(next))
        } catch {
            // Ignore storage failures in private or restricted contexts.
        }
    }
    let expandedLinearNodeIds = $state<Set<string>>(new Set())
    let selectionMode = $state(false)
    let reparentSourceId = $state('')
    let subtreeDeletePreviewRootId = $state('')
    let helpOpen = $state(false)
    let multiSelectedIds = $state<Set<string>>(new Set())
    let marqueeRect = $state<{ left: number; top: number; width: number; height: number } | null>(null)
    let siblingOrder = $state<Record<string, string[]>>({})
    let draggingSiblingId = $state('')
    let dragSwapTargetId = $state('')
    let dragOffsetY = $state(0)
    let suppressNextNodeClick = false
    let editingNodeId = $state('')
    let editTitleDraft = $state('')
    let cancelRenameOnBlur = false
    let cornerMemoDraft = $state('')
    let cornerMemoTargetId = ''
    let viewportEl = $state<HTMLElement | null>(null)
    let panX = $state(48)
    let panY = $state(180)
    let zoom = $state(1)
    let dragging = $state(false)
    let hasFittedOnce = false

    const layout = $derived(buildStoryTreeLayout({
        slots,
        activeSaveId,
        selectedId,
        currentChatName,
        hasUnsavedProgress: showLiveNode ?? hasUnsavedProgress,
        liveTurnCount,
        tagFilter,
        collapsedBranchIds,
        collapseLinearChains,
        expandedLinearNodeIds,
        siblingOrder,
        nodeShape,
    }))

    const userPreviewMessages = $derived(
        previewMessages.filter((message) => message.role === 'user')
    )

    const selectedNodeSlot = $derived(
        selectedId && selectedId !== STORY_TREE_LIVE_NODE_ID
            ? slots.find((slot) => slot.saveId === selectedId && isTreeNodeSlot(slot))
            : undefined
    )

    const reparentSourceSlot = $derived(
        reparentSourceId
            ? slots.find((slot) => slot.saveId === reparentSourceId && isTreeNodeSlot(slot))
            : undefined
    )

    const reparentInvalidIds = $derived.by(() => {
        if (!reparentSourceId) return new Set<string>()
        const invalid = findNodeDescendants(slots.filter(isTreeNodeSlot), reparentSourceId)
        invalid.add(reparentSourceId)
        return invalid
    })

    const subtreeDeletePreviewIds = $derived.by(() => {
        if (!subtreeDeletePreviewRootId) return new Set<string>()
        const ids = findNodeDescendants(slots.filter(isTreeNodeSlot), subtreeDeletePreviewRootId)
        ids.add(subtreeDeletePreviewRootId)
        return ids
    })

    const hasCollapsedItems = $derived(
        collapsedBranchIds.size > 0 || (collapseLinearChains && layout.nodes.some((n) => n.isChainSummary))
    )

    function startReparent(saveId: string): void {
        if (!onUpdateMeta || busy) return
        reparentSourceId = saveId
        editingNodeId = ''
        selectionMode = false
        marqueeRect = null
        multiSelectedIds = new Set()
    }

    function cancelReparent(): void {
        reparentSourceId = ''
    }

    async function applyReparent(nextParentSaveId: string | null): Promise<void> {
        const sourceId = reparentSourceId
        if (!sourceId || !onUpdateMeta || busy) return
        if (nextParentSaveId !== null && reparentInvalidIds.has(nextParentSaveId)) return
        reparentSourceId = ''
        await onUpdateMeta(sourceId, { parentSaveId: nextParentSaveId })
        onSelect(sourceId)
    }

    function handleCanvasKeydown(event: KeyboardEvent): void {
        if (event.key === 'Escape' && reparentSourceId) {
            event.preventDefault()
            event.stopPropagation()
            cancelReparent()
        }
    }

    function toggleSelectionMode(): void {
        selectionMode = !selectionMode
        marqueeRect = null
        if (selectionMode) {
            reparentSourceId = ''
            editingNodeId = ''
            onClearSelection?.()
        } else {
            multiSelectedIds = new Set()
        }
    }

    function toggleMultiSelectNode(saveId: string): void {
        const next = new Set(multiSelectedIds)
        if (next.has(saveId)) next.delete(saveId)
        else next.add(saveId)
        multiSelectedIds = next
    }

    async function handleDeleteMany(): Promise<void> {
        if (!onDeleteManyNodes || multiSelectedIds.size === 0 || busy) return
        const ids = [...multiSelectedIds]
        const deleted = await onDeleteManyNodes(ids)
        if (deleted !== false) {
            multiSelectedIds = new Set()
        }
    }

    $effect(() => {
        // Drop any multi-selected IDs that no longer exist in slots.
        if (multiSelectedIds.size === 0) return
        const existing = new Set(slots.map((slot) => slot.saveId))
        let changed = false
        const next = new Set<string>()
        for (const id of multiSelectedIds) {
            if (existing.has(id)) next.add(id)
            else changed = true
        }
        if (changed) multiSelectedIds = next
    })

    $effect(() => {
        if (reparentSourceId && !reparentSourceSlot) {
            reparentSourceId = ''
        }
    })

    $effect(() => {
        if (subtreeDeletePreviewRootId && (selectedId !== subtreeDeletePreviewRootId || selectionMode || Boolean(reparentSourceId))) {
            subtreeDeletePreviewRootId = ''
        }
    })

    $effect(() => {
        const nextId = selectedNodeSlot?.saveId ?? ''
        cornerMemoTargetId = nextId
        cornerMemoDraft = selectedNodeSlot?.memo ?? ''
    })

    function focusInlineInput(input: HTMLInputElement): void {
        queueMicrotask(() => {
            input.focus()
            input.select()
        })
    }

    function startInlineRename(nodeId: string, event?: MouseEvent): void {
        event?.stopPropagation()
        if (!onUpdateMeta || busy) return
        if (editingNodeId === nodeId) {
            void commitInlineRename(nodeId)
            return
        }
        const target = layout.nodes.find((item) => item.id === nodeId)
        if (!target?.slot) return
        const display = resolveNodeDisplayName(target.slot, slots, currentChatName)
        cancelRenameOnBlur = false
        editTitleDraft = display.explicit
        editingNodeId = nodeId
        onSelect(nodeId)
    }

    function cancelInlineRename(): void {
        cancelRenameOnBlur = true
        editingNodeId = ''
    }

    async function commitInlineRename(nodeId: string): Promise<void> {
        if (cancelRenameOnBlur) {
            cancelRenameOnBlur = false
            return
        }
        if (editingNodeId !== nodeId) return
        editingNodeId = ''
        if (!onUpdateMeta || busy) return
        const target = layout.nodes.find((item) => item.id === nodeId)
        if (!target?.slot) return
        const display = resolveNodeDisplayName(target.slot, slots, currentChatName)
        const nextTitle = editTitleDraft.trim()
        if (nextTitle === display.explicit) return
        if (nextTitle) {
            await onUpdateMeta(nodeId, { name: nextTitle })
        } else {
            await onUpdateMeta(nodeId, { name: null })
        }
    }

    async function applyQuickTag(
        nodeId: string,
        tag: 'main' | 'branch' | 'bad_ending' | 'ending',
        event: MouseEvent,
    ): Promise<void> {
        event.stopPropagation()
        if (!onUpdateMeta || busy) return
        const target = layout.nodes.find((item) => item.id === nodeId)
        if (!target?.slot) return
        const patch: { nodeTag?: StoryNodeTag | null; isMainPath?: boolean } = {}
        if (tag === 'main') {
            if (target.slot.nodeTag !== 'main') patch.nodeTag = 'main'
            if (!target.slot.isMainPath || needsMainPathSync(slots, nodeId)) patch.isMainPath = true
        } else if (tag === 'branch') {
            if (target.slot.nodeTag !== 'branch') patch.nodeTag = 'branch'
            if (target.slot.isMainPath) patch.isMainPath = false
        } else {
            if (target.slot.nodeTag !== tag) patch.nodeTag = tag
        }
        if (Object.keys(patch).length > 0) {
            await onUpdateMeta(nodeId, patch)
        }
    }

    async function commitCornerMemo(): Promise<void> {
        if (!onUpdateMeta || busy || !cornerMemoTargetId) return
        const targetSlot = slots.find((slot) => slot.saveId === cornerMemoTargetId && isTreeNodeSlot(slot))
        if (!targetSlot) return
        const nextMemo = cornerMemoDraft.trim()
        if (nextMemo === (targetSlot.memo ?? '')) return
        await onUpdateMeta(targetSlot.saveId, { memo: nextMemo || null })
    }

    function startSiblingDrag(nodeId: string, event: PointerEvent): void {
        if (selectionMode || reparentSourceId || event.button !== 0 || editingNodeId || busy) return
        const dragged = layout.nodes.find((item) => item.id === nodeId)
        if (!dragged?.slot || !dragged.parentId) return
        const siblings = layout.nodes
            .filter((item) => item.parentId === dragged.parentId && item.slot && !item.isLiveGhost)
            .sort((left, right) => left.y - right.y)
        if (siblings.length < 2) return
        event.preventDefault()
        event.stopPropagation()
        const startY = event.clientY
        let active = false
        let currentTargetId = ''
        const onMove = (next: PointerEvent) => {
            const deltaY = next.clientY - startY
            if (!active) {
                if (Math.abs(deltaY) < 8) return
                active = true
                draggingSiblingId = nodeId
            }
            const offsetWorldY = deltaY / zoom
            dragOffsetY = offsetWorldY
            if (Math.abs(deltaY) < 18) {
                currentTargetId = ''
                dragSwapTargetId = ''
                return
            }
            const worldY = dragged.y + offsetWorldY
            // Direction-aware sibling pick: zero dead zone even if pointer overshoots past the target sibling.
            const candidates = siblings.filter((sibling) =>
                sibling.id !== nodeId && (deltaY < 0 ? sibling.y < dragged.y : sibling.y > dragged.y)
            )
            let closest: typeof dragged | undefined
            let bestDist = Infinity
            for (const sibling of candidates) {
                const dist = Math.abs(sibling.y - worldY)
                if (dist < bestDist) {
                    bestDist = dist
                    closest = sibling
                }
            }
            currentTargetId = closest?.id ?? ''
            dragSwapTargetId = currentTargetId
        }
        const detach = () => {
            document.removeEventListener('pointermove', onMove)
            document.removeEventListener('pointerup', onEnd)
            document.removeEventListener('pointercancel', onEnd)
            if (stopActiveCanvasDrag === detach) stopActiveCanvasDrag = null
        }
        const onEnd = async () => {
            detach()
            const targetId = currentTargetId
            draggingSiblingId = ''
            dragSwapTargetId = ''
            dragOffsetY = 0
            if (!active) return
            suppressNextNodeClick = true
            setTimeout(() => { suppressNextNodeClick = false }, 0)
            if (!targetId || !dragged.parentId) return
            const targetNode = siblings.find((item) => item.id === targetId)
            if (!targetNode) return
            const parentId = dragged.parentId
            const orderedIds = siblings.map((item) => item.id)
            const fromIdx = orderedIds.indexOf(nodeId)
            const toIdx = orderedIds.indexOf(targetId)
            if (fromIdx >= 0 && toIdx >= 0) {
                [orderedIds[fromIdx], orderedIds[toIdx]] = [orderedIds[toIdx], orderedIds[fromIdx]]
            }
            // If swapping with the main spine node, promote the incoming node to main path and sync default main/branch tags.
            const swappingWithMain = (targetNode.isMainPath && !dragged.isMainPath)
                || (dragged.isMainPath && !targetNode.isMainPath)
            if (swappingWithMain && onUpdateMeta) {
                const nextMainNode = targetNode.isMainPath ? dragged : targetNode
                const prevMainNode = targetNode.isMainPath ? targetNode : dragged
                const promotePatch: { isMainPath: boolean; nodeTag?: StoryNodeTag | null } = { isMainPath: true }
                if (nextMainNode.slot?.nodeTag === 'branch') {
                    promotePatch.nodeTag = null
                }
                await onUpdateMeta(nextMainNode.id, promotePatch)
                if (prevMainNode.slot?.nodeTag === 'main') {
                    await onUpdateMeta(prevMainNode.id, { nodeTag: null })
                }
            }
            siblingOrder = { ...siblingOrder, [parentId]: orderedIds }
        }
        stopActiveCanvasDrag?.()
        stopActiveCanvasDrag = detach
        document.addEventListener('pointermove', onMove)
        document.addEventListener('pointerup', onEnd)
        document.addEventListener('pointercancel', onEnd)
    }

    function toggleBranchCollapse(saveId: string, event: MouseEvent): void {
        event.stopPropagation()
        const next = new Set(collapsedBranchIds)
        if (next.has(saveId)) next.delete(saveId)
        else next.add(saveId)
        collapsedBranchIds = next
    }

    function expandChain(collapsedNodeIds: readonly string[]): void {
        const toExpand = selectLinearChainExpandNodeIds(collapsedNodeIds, chainExpandLimit)
        if (toExpand.length === 0) return
        const next = new Set(expandedLinearNodeIds)
        for (const id of toExpand) next.add(id)
        expandedLinearNodeIds = next
    }

    function toggleLinearChainMode(): void {
        setCollapseLinearChains(!collapseLinearChains)
        expandedLinearNodeIds = new Set()
    }

    function expandAll(): void {
        collapsedBranchIds = new Set()
        setCollapseLinearChains(false)
        expandedLinearNodeIds = new Set()
    }

    function clampZoom(value: number): number {
        return Math.min(1.6, Math.max(0.4, Math.round(value * 100) / 100))
    }

    export function fitToView(): void {
        if (!viewportEl || layout.nodes.length === 0) return
        const rect = viewportEl.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) return
        const padding = 44
        const scaleX = (rect.width - padding * 2) / layout.bounds.width
        const scaleY = (rect.height - padding * 2) / layout.bounds.height
        const nextZoom = clampZoom(Math.min(1.12, Math.min(scaleX, scaleY)))
        zoom = nextZoom
        const centerX = (layout.bounds.minX + layout.bounds.maxX) / 2
        const centerY = (layout.bounds.minY + layout.bounds.maxY) / 2
        panX = rect.width / 2 - centerX * nextZoom
        panY = rect.height / 2 - centerY * nextZoom
    }

    function focusHead(): void {
        if (!viewportEl) return
        const target = layout.nodes.find((node) => node.isLiveGhost)
            ?? layout.nodes.find((node) => node.isActive)
            ?? layout.nodes[layout.nodes.length - 1]
        if (!target) return
        const rect = viewportEl.getBoundingClientRect()
        panX = rect.width / 2 - target.x * zoom
        panY = rect.height / 2 - target.y * zoom
    }

    $effect(() => {
        if (viewportEl && layout.nodes.length > 0 && !hasFittedOnce) {
            hasFittedOnce = true
            fitToView()
        }
    })

    function startPan(event: PointerEvent): void {
        if (event.button !== 0) return
        const target = event.target as HTMLElement | null
        if (target?.closest('[data-story-node], [data-canvas-controls], [data-branch-collapse], [data-story-node-quick-actions], [data-story-node-popover], [data-story-node-bubble]')) return
        if (selectionMode && viewportEl) {
            event.preventDefault()
            const bounds = viewportEl.getBoundingClientRect()
            const startX = event.clientX - bounds.left
            const startY = event.clientY - bounds.top
            let moved = false
            const subtractMode = event.altKey
            const updateBox = (clientX: number, clientY: number) => {
                const curX = Math.min(bounds.width, Math.max(0, clientX - bounds.left))
                const curY = Math.min(bounds.height, Math.max(0, clientY - bounds.top))
                marqueeRect = {
                    left: Math.min(startX, curX),
                    top: Math.min(startY, curY),
                    width: Math.abs(curX - startX),
                    height: Math.abs(curY - startY),
                }
            }
            const onMove = (next: PointerEvent) => {
                if (!moved && Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) > 4) {
                    moved = true
                }
                if (moved) updateBox(next.clientX, next.clientY)
            }
            const detach = () => {
                document.removeEventListener('pointermove', onMove)
                document.removeEventListener('pointerup', onEnd)
                document.removeEventListener('pointercancel', onEnd)
                if (stopActiveCanvasDrag === detach) stopActiveCanvasDrag = null
            }
            const onEnd = () => {
                detach()
                const box = marqueeRect
                marqueeRect = null
                if (!moved || !box || (box.width < 4 && box.height < 4)) {
                    multiSelectedIds = new Set()
                    return
                }
                const hitIds: string[] = []
                for (const node of layout.nodes) {
                    if (!node.slot || node.isLiveGhost || node.isChainSummary) continue
                    const nodeLeft = panX + (node.x - nodeDims.width / 2) * zoom
                    const nodeTop = panY + (node.y - nodeDims.height / 2) * zoom
                    const nodeWidth = nodeDims.width * zoom
                    const nodeHeight = nodeDims.height * zoom
                    const intersects = nodeLeft < box.left + box.width
                        && nodeLeft + nodeWidth > box.left
                        && nodeTop < box.top + box.height
                        && nodeTop + nodeHeight > box.top
                    if (intersects) hitIds.push(node.id)
                }
                if (hitIds.length === 0) return
                const next = new Set(multiSelectedIds)
                const allAlreadySelected = hitIds.every((id) => next.has(id))
                if (subtractMode || allAlreadySelected) {
                    for (const id of hitIds) next.delete(id)
                } else {
                    for (const id of hitIds) next.add(id)
                }
                multiSelectedIds = next
            }
            stopActiveCanvasDrag?.()
            stopActiveCanvasDrag = detach
            document.addEventListener('pointermove', onMove)
            document.addEventListener('pointerup', onEnd)
            document.addEventListener('pointercancel', onEnd)
            return
        }
        dragging = true
        let moved = false
        const startClientX = event.clientX
        const startClientY = event.clientY
        const originX = event.clientX - panX
        const originY = event.clientY - panY
        const onMove = (next: PointerEvent) => {
            if (!moved && Math.hypot(next.clientX - startClientX, next.clientY - startClientY) > 4) {
                moved = true
            }
            panX = next.clientX - originX
            panY = next.clientY - originY
        }
        const detach = () => {
            dragging = false
            document.removeEventListener('pointermove', onMove)
            document.removeEventListener('pointerup', onEnd)
            document.removeEventListener('pointercancel', onEnd)
            if (stopActiveCanvasDrag === detach) stopActiveCanvasDrag = null
        }
        const onEnd = () => {
            detach()
            if (!moved) {
                editingNodeId = ''
                if (reparentSourceId) {
                    reparentSourceId = ''
                } else {
                    onClearSelection?.()
                }
            }
        }
        stopActiveCanvasDrag?.()
        stopActiveCanvasDrag = detach
        document.addEventListener('pointermove', onMove)
        document.addEventListener('pointerup', onEnd)
        document.addEventListener('pointercancel', onEnd)
    }

    let stopActiveCanvasDrag: (() => void) | null = null
    onDestroy(() => {
        stopActiveCanvasDrag?.()
    })

    function handleWheel(event: WheelEvent): void {
        if (!viewportEl) return
        const target = event.target as HTMLElement | null
        if (target?.closest('[data-story-node-popover], [data-story-node-bubble]')) return
        event.preventDefault()
        const rect = viewportEl.getBoundingClientRect()
        const cursorX = event.clientX - rect.left
        const cursorY = event.clientY - rect.top
        const worldX = (cursorX - panX) / zoom
        const worldY = (cursorY - panY) / zoom
        const factor = event.deltaY < 0 ? 1.1 : 0.9
        const nextZoom = clampZoom(zoom * factor)
        zoom = nextZoom
        panX = cursorX - worldX * nextZoom
        panY = cursorY - worldY * nextZoom
    }
</script>

<svelte:window onkeydown={handleCanvasKeydown} />

<div class="tree-canvas-shell" data-story-tree-canvas data-story-node-shape={nodeShape}>
    <div class="tree-filter-bar" data-canvas-controls>
        <div class="tree-filter-bar__group">
            <button
                type="button"
                class="tree-filter-pill"
                class:tree-filter-pill--active={tagFilter === 'all'}
                onclick={() => { tagFilter = 'all' }}
            >
                전체 ({slots.filter((s) => !s.saveId.startsWith('__risubard_')).length})
            </button>
            {#each STORY_NODE_TAGS as tag}
                <button
                    type="button"
                    class="tree-filter-pill tree-filter-pill--{tag}"
                    class:tree-filter-pill--active={tagFilter === tag}
                    onclick={() => { tagFilter = tag }}
                >
                    {STORY_NODE_TAG_LABELS[tag]}
                </button>
            {/each}
        </div>
        <div class="tree-filter-bar__controls">
            <label
                class="tree-expand-limit"
                title="접힌 중간 노드를 한 번에 펼칠 최대 개수 (최근 턴부터)"
            >
                <span class="tree-expand-limit__label">노드 펼치기 제한</span>
                <select
                    class="tree-expand-limit__select"
                    data-story-tree-expand-limit
                    aria-label="노드 펼치기 제한"
                    value={String(chainExpandLimit)}
                    onchange={(event) => {
                        setChainExpandLimit(parseStoryTreeChainExpandLimit(event.currentTarget.value))
                    }}
                >
                    {#each STORY_TREE_CHAIN_EXPAND_LIMITS as limit}
                        <option value={String(limit)}>{limit === 'all' ? '전체' : `${limit}개`}</option>
                    {/each}
                </select>
            </label>
            <div
                class="tree-shape-toggle"
                role="group"
                aria-label="노드 형태"
                data-story-tree-shape-toggle
            >
                <button
                    type="button"
                    data-story-tree-shape="square"
                    class="tree-shape-toggle__btn"
                    class:tree-shape-toggle__btn--active={nodeShape === 'square'}
                    aria-pressed={nodeShape === 'square'}
                    aria-label="정사각형 노드 (1:1)"
                    title="정사각형 노드 (1:1)"
                    onclick={() => setNodeShape('square')}
                >
                    <SquareIcon size={12} /><span>1:1</span>
                </button>
                <button
                    type="button"
                    data-story-tree-shape="portrait"
                    class="tree-shape-toggle__btn"
                    class:tree-shape-toggle__btn--active={nodeShape === 'portrait'}
                    aria-pressed={nodeShape === 'portrait'}
                    aria-label="3:4 직사각형 노드"
                    title="3:4 직사각형 노드 (좁고 컴팩트)"
                    onclick={() => setNodeShape('portrait')}
                >
                    <RectangleVerticalIcon size={12} /><span>3:4</span>
                </button>
            </div>
        </div>
    </div>

    {#if helpOpen}
        <div class="tree-help-banner" data-story-tree-help-card data-canvas-controls>
            <div class="tree-help-banner__items">
                <span><strong>클릭</strong> 노드 아래 액션 바 및 우측 하단 최근 메시지 보기</span>
                <span><strong>더블클릭</strong> 노드 이름 인라인 편집</span>
                <span><strong>드래그 / 휠</strong> 캔버스 이동 및 확대/축소</span>
                <span><strong>- / +N</strong> 하위 분기 접기 및 펼치기</span>
                <span><strong>선택 모드</strong> 손 아이콘 클릭 후 다중 선택 및 일괄 삭제</span>
                <span><strong>같은 턴 리롤</strong> 부모 아래 형제 분기로 자동 분기</span>
                <span><strong>노드 뒤 저장 / 연결 변경</strong> 노드 클릭 후 하위 분기 저장 또는 부모 재연결</span>
                <span><strong>삭제</strong> 단일 삭제 또는 하위 전체 삭제로 뒤의 노드까지 일괄 삭제</span>
            </div>
            <button type="button" class="node-popover__close" aria-label="도움말 닫기" onclick={() => { helpOpen = false }}>
                <XIcon size={13} />
            </button>
        </div>
    {/if}

    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
        bind:this={viewportEl}
        class="tree-viewport"
        class:tree-viewport--dragging={dragging}
        class:tree-viewport--selecting={selectionMode}
        onpointerdown={startPan}
        onwheel={handleWheel}
    >
        {#if marqueeRect}
            <div
                data-story-tree-marquee
                class="tree-marquee"
                style={`left:${marqueeRect.left}px;top:${marqueeRect.top}px;width:${marqueeRect.width}px;height:${marqueeRect.height}px;`}
            ></div>
        {/if}
        <div class="tree-canvas-tools" data-canvas-controls>
            {#if onSaveLive}
                <ShButton
                    data-story-tree-save-new
                    size="sm"
                    variant="primary"
                    className="tree-canvas-tool-btn"
                    disabled={busy}
                    aria-label="새 저장 슬롯 만들기"
                    title="현재 위치로 새 저장 슬롯 만들기"
                    onclick={() => onSaveLive?.()}
                >
                    <PlusIcon size={16} />
                </ShButton>
            {/if}
            {#if onDeleteManyNodes}
                <ShButton
                    data-story-tree-select-mode
                    size="sm"
                    variant={selectionMode ? 'primary' : 'outline'}
                    className="tree-canvas-tool-btn"
                    aria-pressed={selectionMode}
                    aria-label="선택 모드"
                    title="선택 모드 (클릭/드래그 다중 선택)"
                    onclick={toggleSelectionMode}
                >
                    <HandIcon size={16} />
                </ShButton>
                {#if selectionMode}
                    <ShButton
                        data-story-tree-multi-delete
                        size="sm"
                        variant="destructive"
                        disabled={multiSelectedIds.size === 0 || busy}
                        aria-label="선택 삭제"
                        title="선택한 노드 일괄 삭제"
                        onclick={() => void handleDeleteMany()}
                    >
                        <Trash2Icon size={15} />{multiSelectedIds.size > 0 ? multiSelectedIds.size : ''}
                    </ShButton>
                    {#if multiSelectedIds.size > 0}
                        <ShButton
                            data-story-tree-select-clear
                            size="sm"
                            variant="outline"
                            aria-label="선택 해제"
                            title="선택 해제"
                            onclick={() => { multiSelectedIds = new Set() }}
                        >
                            <XIcon size={15} />
                        </ShButton>
                    {/if}
                {/if}
            {/if}
            <ShButton
                data-story-tree-fold-linear
                size="sm"
                variant={collapseLinearChains ? 'primary' : 'outline'}
                className="tree-canvas-tool-btn"
                aria-pressed={collapseLinearChains}
                aria-label={collapseLinearChains ? '중간 턴 펼치기' : '중간 턴 접기'}
                title={collapseLinearChains ? '중간 턴 펼치기' : '분기 사이 중간 턴 접기'}
                onclick={toggleLinearChainMode}
            >
                {#if collapseLinearChains}
                    <UnfoldHorizontalIcon size={16} />
                {:else}
                    <FoldHorizontalIcon size={16} />
                {/if}
            </ShButton>
            {#if hasCollapsedItems}
                <ShButton
                    data-story-tree-expand-all
                    size="sm"
                    variant="outline"
                    aria-label="모두 펼치기"
                    title="접힌 분기와 중간 턴 모두 펼치기"
                    onclick={expandAll}
                >
                    모두 펼치기
                </ShButton>
            {/if}
            <ShButton
                data-story-tree-help-toggle
                size="sm"
                variant={helpOpen ? 'primary' : 'outline'}
                className="tree-canvas-tool-btn"
                aria-expanded={helpOpen}
                aria-label="도움말"
                title="스토리 트리 도움말"
                onclick={() => { helpOpen = !helpOpen }}
            >
                <CircleHelpIcon size={16} />
            </ShButton>
        </div>
        {#if selectionMode}
            <aside class="select-mode-guide" data-story-tree-select-guide data-canvas-controls>
                <strong>선택 모드 조작법</strong>
                <ul>
                    <li><b>클릭</b> 선택 추가 / 제외</li>
                    <li><b>드래그</b> 영역 다중 선택 (이미 모두 선택된 영역은 다중 제외)</li>
                    <li><b>Alt + 드래그</b> 영역 다중 제외</li>
                    <li><b>빈 곳 클릭</b> 전체 선택 해제</li>
                </ul>
            </aside>
        {:else if reparentSourceSlot}
            <aside class="reparent-mode-guide" data-story-reparent-guide data-canvas-controls>
                <strong>부모 노드 변경</strong>
                <p>T{reparentSourceSlot.turnCount} 노드를 연결할 부모 노드를 클릭하세요.</p>
                <div class="reparent-mode-guide__actions">
                    {#if reparentSourceSlot.parentSaveId}
                        <ShButton
                            data-story-reparent-detach-root
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onclick={() => void applyReparent(null)}
                        >
                            루트로 분리
                        </ShButton>
                    {/if}
                    <ShButton
                        data-story-reparent-cancel
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onclick={cancelReparent}
                    >
                        취소
                    </ShButton>
                </div>
            </aside>
        {/if}
        {#if layout.nodes.length === 0}
            <div class="tree-empty">
                <p>아직 저장된 스토리 트리 노드가 없습니다.</p>
                <span>상단의 현재 위치 저장 버튼으로 첫 분기점을 만들어 보세요.</span>
            </div>
        {:else}
            <div
                class="tree-stage"
                style={`transform: translate(${panX}px, ${panY}px) scale(${zoom});`}
            >
                <svg class="tree-edges" overflow="visible" aria-hidden="true">
                    {#each layout.edges as edge (edge.id)}
                        <path
                            d={edge.d}
                            class="tree-edge"
                            class:tree-edge--main={edge.isMainPath}
                            class:tree-edge--live={edge.isLiveGhost}
                            class:tree-edge--chain={edge.isChainSummary}
                        />
                    {/each}
                </svg>

                {#each layout.nodes as node (node.id)}
                    {#if node.isLiveGhost}
                        <div
                            class="tree-node-wrap"
                            class:tree-node-wrap--selected={selectedId === STORY_TREE_LIVE_NODE_ID}
                            style={`left:${node.x - nodeDims.width / 2}px;top:${node.y - nodeDims.height / 2}px;width:${nodeDims.width}px;height:${nodeDims.height}px;`}
                        >
                            {#if selectedId === STORY_TREE_LIVE_NODE_ID}
                                <div class="node-popover node-popover--live" data-story-node-popover data-story-live-popover>
                                    <div class="node-popover__head">
                                        <strong>T{liveTurnCount} {liveNodeIsEphemeral ? '임시 위치 (자동저장)' : '미저장 진행분'}</strong>
                                        <button type="button" class="node-popover__close" aria-label="닫기" onclick={() => onClearSelection?.()}>
                                            <XIcon size={13} />
                                        </button>
                                    </div>
                                    <p class="node-popover__desc">
                                        {#if liveNodeIsEphemeral}
                                            대화를 더 진행하지 않고 이동하면 트리에 남지 않습니다. 분기로 남기려면 저장하세요.
                                        {:else}
                                            아직 트리에 저장되지 않은 상태입니다. 지금 바로 체크포인트로 저장할 수 있습니다.
                                        {/if}
                                    </p>
                                    {#if onSaveLive}
                                        <button
                                            type="button"
                                            data-story-live-save
                                            class="node-popover__primary"
                                            disabled={busy}
                                            onclick={() => onSaveLive?.()}
                                        >
                                            <SaveIcon size={13} />이 시점을 트리에 저장
                                        </button>
                                    {/if}
                                </div>
                            {/if}
                            <button
                                type="button"
                                data-story-node={STORY_TREE_LIVE_NODE_ID}
                                class="tree-node tree-node--live"
                                class:tree-node--portrait={nodeShape === 'portrait'}
                                class:tree-node--selected={selectedId === STORY_TREE_LIVE_NODE_ID}
                                title={liveNodeIsEphemeral
                                    ? '불러온 임시 위치입니다. 클릭해 트리에 저장할 수 있습니다'
                                    : node.isRerollGhost
                                        ? '같은 턴 리롤/수정본입니다. 클릭해 분기로 저장할 수 있습니다'
                                        : '미저장 진행분입니다. 클릭해 체크포인트로 저장할 수 있습니다'}
                                onclick={() => {
                                    editingNodeId = ''
                                    onSelect(STORY_TREE_LIVE_NODE_ID)
                                }}
                            >
                                <div class="tree-node__head">
                                    <span class="tree-node__badge tree-node__badge--live">
                                        <SparklesIcon size={10} />{liveNodeIsEphemeral ? '임시' : node.isRerollGhost ? '리롤' : '진행'}
                                    </span>
                                    <strong class="tree-node__turn-hero">T{liveTurnCount}</strong>
                                </div>
                                <div class="tree-node__body">
                                    <span class="tree-node__label">{liveNodeIsEphemeral ? '자동저장' : '미저장'}</span>
                                </div>
                            </button>
                        </div>
                    {:else if node.isChainSummary && node.chainId}
                        {@const collapsedCount = node.collapsedNodeIds?.length ?? 0}
                        {@const stepCount = chainExpandLimit === 'all' ? collapsedCount : Math.min(collapsedCount, chainExpandLimit)}
                        <button
                            type="button"
                            data-story-node={node.id}
                            data-story-chain-expand={node.chainId}
                            class="tree-node tree-node--chain"
                            class:tree-node--delete-preview={Boolean(node.collapsedNodeIds?.some((id) => subtreeDeletePreviewIds.has(id)))}
                            style={`left:${node.x - 29}px;top:${node.y - 22}px;width:58px;height:44px;`}
                            title={stepCount < collapsedCount
                                ? `접힌 중간 저장 ${collapsedCount}개 중 최근 ${stepCount}개 펼치기`
                                : `접힌 중간 저장 ${collapsedCount}개 펼치기`}
                            onclick={() => expandChain(node.collapsedNodeIds ?? [])}
                        >
                            <strong class="tree-node__chain-count">+{collapsedCount}</strong>
                            <span class="tree-node__chain-sub">펼치기</span>
                        </button>
                    {:else if node.slot}
                        {@const effectiveTag = node.slot.nodeTag ?? (node.isMainPath ? 'main' : 'branch')}
                        {@const display = resolveNodeDisplayName(node.slot, slots, currentChatName, effectiveTag)}
                        {@const descendants = findNodeDescendants(slots.filter(isTreeNodeSlot), node.id)}
                        {@const canOverwriteHead = node.isActive && hasUnsavedProgress && (liveTurnCount === node.slot.turnCount || (descendants.size === 0 && liveTurnCount > node.slot.turnCount))}
                        {@const overwriteLabel = liveTurnCount > node.slot.turnCount ? `현재 진행분(T${liveTurnCount})으로 덮어쓰기` : '현재 턴 갱신'}
                        <div
                            class="tree-node-wrap"
                            class:tree-node-wrap--selected={selectedId === node.id}
                            class:tree-node-wrap--popover={editingNodeId === node.id}
                            class:tree-node-wrap--dragging={draggingSiblingId === node.id}
                            style={`left:${node.x - nodeDims.width / 2}px;top:${node.y - nodeDims.height / 2}px;width:${nodeDims.width}px;height:${nodeDims.height}px;${draggingSiblingId === node.id ? `transform:translateY(${dragOffsetY}px);` : ''}`}
                        >
                            {#if !selectionMode && !reparentSourceId && selectedId === node.id && onUpdateMeta}
                                <div
                                    class="tree-node-quick tree-node-quick--top"
                                    data-story-node-top-actions
                                    onpointerdown={(event) => event.stopPropagation()}
                                >
                                    <button
                                        type="button"
                                        data-story-node-quick-edit={node.id}
                                        class="tree-node-quick__btn"
                                        class:tree-node-quick__btn--active={editingNodeId === node.id}
                                        aria-label="이름 변경"
                                        title="이름 변경"
                                        disabled={busy}
                                        onmousedown={(event) => event.preventDefault()}
                                        onclick={(event) => startInlineRename(node.id, event)}
                                    >
                                        <PencilIcon size={15} />
                                    </button>
                                    <span class="tree-node-quick__divider" aria-hidden="true"></span>
                                    <button
                                        type="button"
                                        data-story-node-quick-tag="main"
                                        class="tree-node-quick__btn tree-node-quick__btn--tag-main"
                                        class:tree-node-quick__btn--active={effectiveTag === 'main'}
                                        aria-label="메인으로 지정"
                                        aria-pressed={effectiveTag === 'main'}
                                        title="메인으로 지정"
                                        disabled={busy}
                                        onclick={(event) => void applyQuickTag(node.id, 'main', event)}
                                    >
                                        <StarIcon size={15} />
                                    </button>
                                    <button
                                        type="button"
                                        data-story-node-quick-tag="branch"
                                        class="tree-node-quick__btn tree-node-quick__btn--tag-branch"
                                        class:tree-node-quick__btn--active={effectiveTag === 'branch'}
                                        aria-label="분기로 지정"
                                        aria-pressed={effectiveTag === 'branch'}
                                        title="분기로 지정"
                                        disabled={busy}
                                        onclick={(event) => void applyQuickTag(node.id, 'branch', event)}
                                    >
                                        <GitBranchIcon size={15} />
                                    </button>
                                    <button
                                        type="button"
                                        data-story-node-quick-tag="bad_ending"
                                        class="tree-node-quick__btn tree-node-quick__btn--tag-bad"
                                        class:tree-node-quick__btn--active={effectiveTag === 'bad_ending'}
                                        aria-label="배드 엔딩으로 지정"
                                        aria-pressed={effectiveTag === 'bad_ending'}
                                        title="배드 엔딩으로 지정"
                                        disabled={busy}
                                        onclick={(event) => void applyQuickTag(node.id, 'bad_ending', event)}
                                    >
                                        <SkullIcon size={15} />
                                    </button>
                                    <button
                                        type="button"
                                        data-story-node-quick-tag="ending"
                                        class="tree-node-quick__btn tree-node-quick__btn--tag-ending"
                                        class:tree-node-quick__btn--active={effectiveTag === 'ending'}
                                        aria-label="엔딩으로 지정"
                                        aria-pressed={effectiveTag === 'ending'}
                                        title="엔딩으로 지정"
                                        disabled={busy}
                                        onclick={(event) => void applyQuickTag(node.id, 'ending', event)}
                                    >
                                        <FlagIcon size={15} />
                                    </button>
                                </div>
                            {/if}

                            {#if editingNodeId === node.id}
                                <div
                                    data-story-node={node.id}
                                    data-story-node-active={node.isActive ? 'true' : undefined}
                                    data-story-node-main={node.isMainPath ? 'true' : undefined}
                                    class="tree-node tree-node--selected tree-node--editing"
                                    class:tree-node--portrait={nodeShape === 'portrait'}
                                    class:tree-node--active={node.isActive}
                                    class:tree-node--main-spine={node.isMainPath}
                                    class:tree-node--auto-tip={node.slot.nodeRole === 'auto_tip'}
                                    class:tree-node--tag-main={effectiveTag === 'main'}
                                    class:tree-node--tag-side={effectiveTag === 'side'}
                                    class:tree-node--tag-ending={effectiveTag === 'ending'}
                                    class:tree-node--tag-bad={effectiveTag === 'bad_ending'}
                                    class:tree-node--delete-preview={subtreeDeletePreviewIds.has(node.id)}
                                    onpointerdown={(event) => event.stopPropagation()}
                                >
                                    <div class="tree-node__head">
                                        {#if node.isActive}
                                            <span class="tree-node__badge tree-node__badge--head">HEAD</span>
                                        {:else if node.slot.nodeRole === 'auto_tip'}
                                            <span class="tree-node__badge tree-node__badge--auto">자동</span>
                                        {:else}
                                            <span class="tree-node__badge tree-node__badge--{effectiveTag}">{STORY_NODE_TAG_LABELS[effectiveTag]}</span>
                                        {/if}
                                        <strong class="tree-node__turn-hero">T{node.slot.turnCount}</strong>
                                    </div>
                                    <div class="tree-node__body">
                                        <input
                                            type="text"
                                            maxlength="120"
                                            class="tree-node__inline-input"
                                            data-story-node-inline-title={node.id}
                                            aria-label="노드 이름"
                                            placeholder={display.isInherited ? display.label : '분기 이름'}
                                            bind:value={editTitleDraft}
                                            disabled={busy}
                                            use:focusInlineInput
                                            onclick={(event) => event.stopPropagation()}
                                            onpointerdown={(event) => event.stopPropagation()}
                                            onblur={() => void commitInlineRename(node.id)}
                                            onkeydown={(event) => {
                                                if (event.isComposing) return
                                                if (event.key === 'Enter') {
                                                    event.preventDefault()
                                                    void commitInlineRename(node.id)
                                                } else if (event.key === 'Escape') {
                                                    event.preventDefault()
                                                    cancelInlineRename()
                                                }
                                            }}
                                        />
                                    </div>
                                </div>
                            {:else}
                                <button
                                    type="button"
                                    data-story-node={node.id}
                                    data-story-node-active={node.isActive ? 'true' : undefined}
                                    data-story-node-main={node.isMainPath ? 'true' : undefined}
                                    data-story-node-multi-selected={multiSelectedIds.has(node.id) ? 'true' : undefined}
                                    class="tree-node"
                                    class:tree-node--portrait={nodeShape === 'portrait'}
                                    class:tree-node--selected={selectionMode ? multiSelectedIds.has(node.id) : selectedId === node.id}
                                    class:tree-node--multi-selected={multiSelectedIds.has(node.id)}
                                    class:tree-node--dragging={draggingSiblingId === node.id}
                                    class:tree-node--swap-target={dragSwapTargetId === node.id}
                                    class:tree-node--reparent-source={reparentSourceId === node.id}
                                    class:tree-node--reparent-target={Boolean(reparentSourceId && !reparentInvalidIds.has(node.id))}
                                    class:tree-node--active={node.isActive}
                                    class:tree-node--main-spine={node.isMainPath}
                                    class:tree-node--auto-tip={node.slot.nodeRole === 'auto_tip'}
                                    class:tree-node--dimmed={!node.matchesFilter || Boolean(reparentSourceId && reparentInvalidIds.has(node.id) && reparentSourceId !== node.id)}
                                    class:tree-node--tag-main={effectiveTag === 'main'}
                                    class:tree-node--tag-side={effectiveTag === 'side'}
                                    class:tree-node--tag-ending={effectiveTag === 'ending'}
                                    class:tree-node--tag-bad={effectiveTag === 'bad_ending'}
                                    class:tree-node--delete-preview={subtreeDeletePreviewIds.has(node.id)}
                                    title={reparentSourceId
                                        ? (reparentInvalidIds.has(node.id) ? '이 노드에는 연결할 수 없습니다' : `클릭해 T${node.slot.turnCount} 뒤에 연결`)
                                        : `T${node.slot.turnCount} - ${display.label}${display.isInherited ? ' (상속)' : ''}`}
                                    onpointerdown={(event) => startSiblingDrag(node.id, event)}
                                    onclick={() => {
                                        if (suppressNextNodeClick) {
                                            suppressNextNodeClick = false
                                            return
                                        }
                                        if (reparentSourceId) {
                                            if (!reparentInvalidIds.has(node.id)) {
                                                void applyReparent(node.id)
                                            }
                                            return
                                        }
                                        if (selectionMode) {
                                            toggleMultiSelectNode(node.id)
                                            return
                                        }
                                        if (editingNodeId && editingNodeId !== node.id) editingNodeId = ''
                                        onSelect(node.id)
                                    }}
                                    ondblclick={(event) => {
                                        if (!selectionMode && !reparentSourceId && onUpdateMeta && !busy) {
                                            event.preventDefault()
                                            startInlineRename(node.id, event)
                                        }
                                    }}
                                >
                                    {#if multiSelectedIds.has(node.id)}
                                        <span class="tree-node__check" aria-hidden="true"><CheckIcon size={11} /></span>
                                    {/if}
                                    <div class="tree-node__head">
                                        {#if node.isActive}
                                            <span class="tree-node__badge tree-node__badge--head">HEAD</span>
                                        {:else if node.slot.nodeRole === 'auto_tip'}
                                            <span class="tree-node__badge tree-node__badge--auto">자동</span>
                                        {:else}
                                            <span class="tree-node__badge tree-node__badge--{effectiveTag}">{STORY_NODE_TAG_LABELS[effectiveTag]}</span>
                                        {/if}
                                        <strong class="tree-node__turn-hero">T{node.slot.turnCount}</strong>
                                    </div>
                                    <div class="tree-node__body">
                                        <span
                                            class="tree-node__label"
                                            class:tree-node__label--inherited={display.isInherited}
                                        >{display.label}</span>
                                    </div>
                                </button>
                            {/if}

                            {#if node.childCount > 0}
                                <button
                                    type="button"
                                    data-branch-collapse={node.id}
                                    class="tree-branch-toggle"
                                    class:tree-branch-toggle--collapsed={node.isBranchCollapsed}
                                    aria-label={node.isBranchCollapsed ? `하위 ${node.totalDescendantCount}개 펼치기` : '하위 분기 접기'}
                                    title={node.isBranchCollapsed ? `하위 ${node.totalDescendantCount}개 펼치기` : '하위 분기 접기'}
                                    onclick={(event) => toggleBranchCollapse(node.id, event)}
                                >
                                    {node.isBranchCollapsed ? `+${node.totalDescendantCount}` : '-'}
                                </button>
                            {/if}

                            {#if !selectionMode && !reparentSourceId && selectedId === node.id && editingNodeId !== node.id}
                                <div
                                    class="tree-node-quick"
                                    data-story-node-quick-actions
                                    onpointerdown={(event) => event.stopPropagation()}
                                >
                                    {#if !(node.isActive && !hasUnsavedProgress)}
                                        <button
                                            type="button"
                                            data-story-node-quick-switch={node.id}
                                            class="tree-node-quick__btn tree-node-quick__btn--switch"
                                            aria-label="이 분기로 이동"
                                            title="이 분기로 이동"
                                            onclick={(event) => { event.stopPropagation(); onSwitch(node.id) }}
                                        >
                                            <CornerDownRightIcon size={15} />
                                        </button>
                                    {/if}
                                    {#if onSaveUnderNode && !node.isActive && liveTurnCount > node.slot.turnCount}
                                        <button
                                            type="button"
                                            data-story-node-save-child={node.id}
                                            class="tree-node-quick__btn tree-node-quick__btn--switch"
                                            aria-label={`이 노드 뒤에 현재 위치(T${liveTurnCount}) 저장`}
                                            title={`이 노드 뒤에 현재 위치(T${liveTurnCount}) 저장`}
                                            disabled={busy}
                                            onclick={(event) => { event.stopPropagation(); onSaveUnderNode?.(node.id) }}
                                        >
                                            <GitBranchPlusIcon size={15} />
                                        </button>
                                    {/if}
                                    {#if onUpdateMeta}
                                        <button
                                            type="button"
                                            data-story-node-reparent={node.id}
                                            class="tree-node-quick__btn"
                                            aria-label="부모 노드 변경"
                                            title="부모 노드 변경 (다른 노드 뒤에 연결)"
                                            disabled={busy}
                                            onclick={(event) => { event.stopPropagation(); startReparent(node.id) }}
                                        >
                                            <Link2Icon size={15} />
                                        </button>
                                    {/if}
                                    {#if onDetach}
                                        <button
                                            type="button"
                                            data-story-node-detach={node.id}
                                            class="tree-node-quick__btn"
                                            aria-label="이 시점으로 새 챗 만들기"
                                            title="이 시점으로 새 챗 만들기"
                                            disabled={busy}
                                            onclick={(event) => { event.stopPropagation(); onDetach?.(node.id) }}
                                        >
                                            <CopyPlusIcon size={15} />
                                        </button>
                                    {/if}
                                    {#if canOverwriteHead && onOverwrite}
                                        <button
                                            type="button"
                                            data-story-node-refresh-turn={node.id}
                                            class="tree-node-quick__btn tree-node-quick__btn--switch"
                                            aria-label={overwriteLabel}
                                            title={overwriteLabel}
                                            disabled={busy}
                                            onclick={(event) => { event.stopPropagation(); onOverwrite?.(node.id) }}
                                        >
                                            <SaveIcon size={15} />
                                        </button>
                                    {/if}
                                    {#if node.slot.nodeRole === 'auto_tip' && onUpdateMeta}
                                        <button
                                            type="button"
                                            class="tree-node-quick__btn"
                                            aria-label="수동 체크포인트로 고정"
                                            title="수동 체크포인트로 고정"
                                            disabled={busy}
                                            onclick={(event) => { event.stopPropagation(); void onUpdateMeta?.(node.id, { nodeRole: 'checkpoint' }) }}
                                        >
                                            <PinIcon size={15} />
                                        </button>
                                    {/if}
                                    {#if onDeleteNode}
                                        <span class="tree-node-quick__divider" aria-hidden="true"></span>
                                        <button
                                            type="button"
                                            data-story-node-quick-delete={node.id}
                                            class="tree-node-quick__btn tree-node-quick__btn--delete"
                                            aria-label="이 노드만 삭제"
                                            title={descendants.size > 0
                                                ? '삭제 옵션 열기 (이 노드만 삭제 / 하위 전체 삭제)'
                                                : '이 노드만 삭제'}
                                            disabled={busy}
                                            onclick={(event) => { event.stopPropagation(); onDeleteNode?.(node.id, 'single') }}
                                        >
                                            <Trash2Icon size={15} />
                                        </button>
                                        {#if descendants.size > 0}
                                            <button
                                                type="button"
                                                data-story-node-delete-subtree={node.id}
                                                class="tree-node-quick__btn tree-node-quick__btn--delete tree-node-quick__btn--delete-subtree"
                                                aria-label={`이 노드와 하위 노드 ${descendants.size}개 모두 삭제 (총 ${descendants.size + 1}개)`}
                                                title={`이 노드와 뒤의 하위 노드 ${descendants.size}개 모두 삭제 (총 ${descendants.size + 1}개)`}
                                                disabled={busy}
                                                onmouseenter={() => { subtreeDeletePreviewRootId = node.id }}
                                                onmouseleave={() => { if (subtreeDeletePreviewRootId === node.id) subtreeDeletePreviewRootId = '' }}
                                                onfocus={() => { subtreeDeletePreviewRootId = node.id }}
                                                onblur={() => { if (subtreeDeletePreviewRootId === node.id) subtreeDeletePreviewRootId = '' }}
                                                onclick={(event) => {
                                                    event.stopPropagation()
                                                    subtreeDeletePreviewRootId = ''
                                                    onDeleteNode?.(node.id, 'subtree')
                                                }}
                                            >
                                                <Trash2Icon size={13} />
                                                <span>하위 전체 ({descendants.size + 1})</span>
                                            </button>
                                        {/if}
                                    {/if}
                                </div>
                            {/if}
                        </div>
                    {/if}
                {/each}
            </div>
        {/if}

        {#if !selectionMode && selectedNodeSlot}
            {@const selectedEffectiveTag = selectedNodeSlot.nodeTag ?? (layout.mainPathIds.has(selectedNodeSlot.saveId) ? 'main' : 'branch')}
            {@const selectedDisplay = resolveNodeDisplayName(selectedNodeSlot, slots, currentChatName, selectedEffectiveTag)}
            <aside class="corner-preview" data-story-node-bubble data-canvas-controls>
                <div class="node-bubble__head">
                    <strong>T{selectedNodeSlot.turnCount} {selectedDisplay.label}</strong>
                    <time>{new Date(selectedNodeSlot.createdAt).toLocaleString()}</time>
                </div>
                {#if onUpdateMeta}
                    <input
                        type="text"
                        maxlength="500"
                        class="node-bubble__memo-input"
                        data-story-node-memo-input
                        aria-label="노드 메모"
                        placeholder="메모 입력..."
                        bind:value={cornerMemoDraft}
                        disabled={busy}
                        onblur={() => void commitCornerMemo()}
                        onkeydown={(event) => {
                            if (event.isComposing) return
                            if (event.key === 'Enter') {
                                event.preventDefault()
                                event.currentTarget.blur()
                            } else if (event.key === 'Escape') {
                                event.preventDefault()
                                cornerMemoDraft = selectedNodeSlot?.memo ?? ''
                                event.currentTarget.blur()
                            }
                        }}
                    />
                {:else if selectedNodeSlot.memo}
                    <p class="node-bubble__memo">{selectedNodeSlot.memo}</p>
                {/if}
                {#if previewLoading}
                    <p class="node-bubble__empty"><LoaderCircleIcon size={13} class="animate-spin" />불러오는 중...</p>
                {:else if userPreviewMessages.length === 0}
                    <p class="node-bubble__empty">표시할 최근 메시지가 없습니다.</p>
                {:else}
                    <p class="node-bubble__text">{userPreviewMessages[userPreviewMessages.length - 1].data}</p>
                {/if}
            </aside>
        {/if}

        <div class="tree-zoom-controls" data-canvas-controls>
            <button type="button" aria-label="축소" title="축소" onclick={() => { zoom = clampZoom(zoom - 0.15) }}>
                <MinusIcon size={15} />
            </button>
            <span>{Math.round(zoom * 100)}%</span>
            <button type="button" aria-label="확대" title="확대" onclick={() => { zoom = clampZoom(zoom + 0.15) }}>
                <PlusIcon size={15} />
            </button>
            <button type="button" aria-label="전체 보기" title="전체 보기" onclick={fitToView}>
                <Maximize2Icon size={14} />
            </button>
            <button type="button" aria-label="현재 위치로 이동" title="현재 위치로 이동" onclick={focusHead}>
                <CrosshairIcon size={15} />
            </button>
        </div>
    </div>
</div>

<style>
    .tree-canvas-shell {
        position: relative;
        display: flex;
        min-width: 0;
        min-height: 0;
        flex: 1;
        flex-direction: column;
        overflow: hidden;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.05);
        background: color-mix(in srgb, var(--color-darkbg) 92%, var(--color-bgcolor) 8%);
    }
    .tree-filter-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .35rem;
        padding: .38rem .55rem;
        border-bottom: 1px solid var(--color-darkborderc);
        background: var(--color-darkbg);
    }
    .tree-filter-bar__group {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .28rem;
    }
    .tree-filter-bar__controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .35rem;
    }
    .tree-expand-limit {
        display: inline-flex;
        align-items: center;
        gap: .28rem;
        padding: .1rem .1rem .1rem .48rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-bgcolor) 55%, var(--color-darkbg));
        transition: border-color 120ms ease;
    }
    .tree-expand-limit:hover,
    .tree-expand-limit:focus-within {
        border-color: var(--color-borderc);
    }
    .tree-expand-limit__label {
        color: var(--color-textcolor2);
        font-size: .64rem;
        font-weight: 600;
        line-height: 1.2;
        white-space: nowrap;
    }
    .tree-expand-limit__select {
        border: 0;
        border-radius: 999px;
        padding: .14rem .42rem;
        background: color-mix(in srgb, var(--color-primary) 20%, var(--color-darkbg));
        color: var(--color-textcolor);
        font-size: .64rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        line-height: 1.2;
        cursor: pointer;
        color-scheme: dark;
        outline: none;
    }
    .tree-expand-limit__select:focus-visible {
        box-shadow: 0 0 0 1.5px var(--color-primary);
    }
    .tree-expand-limit__select option {
        background: var(--color-darkbg);
        color: var(--color-textcolor);
    }
    .tree-shape-toggle {
        display: inline-flex;
        align-items: center;
        padding: .1rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-bgcolor) 55%, var(--color-darkbg));
        gap: .12rem;
    }
    .tree-shape-toggle__btn {
        display: inline-flex;
        align-items: center;
        gap: .22rem;
        padding: .14rem .46rem;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor2);
        font-size: .64rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        line-height: 1.2;
        white-space: nowrap;
        transition: background-color 120ms ease, color 120ms ease;
    }
    .tree-shape-toggle__btn:hover {
        color: var(--color-textcolor);
    }
    .tree-shape-toggle__btn--active {
        background: color-mix(in srgb, var(--color-primary) 24%, var(--color-darkbg));
        color: var(--color-primary);
    }
    .tree-canvas-tools {
        position: absolute;
        top: .65rem;
        left: .65rem;
        z-index: 9;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .4rem;
    }
    :global(.tree-canvas-tool-btn) {
        min-width: 2.25rem;
        padding-left: .55rem !important;
        padding-right: .55rem !important;
    }
    .tree-filter-pill {
        display: inline-flex;
        align-items: center;
        gap: .24rem;
        padding: .16rem .48rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor2);
        font-size: .66rem;
        font-weight: 600;
        white-space: nowrap;
    }
    .tree-filter-pill:hover {
        border-color: var(--color-borderc);
        color: var(--color-textcolor);
    }
    .tree-filter-pill--active {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 20%, var(--color-darkbg));
        color: var(--color-textcolor);
    }
    .tree-viewport--selecting {
        cursor: crosshair;
        user-select: none;
    }
    .tree-help-banner {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: .5rem;
        padding: .45rem .65rem;
        border-bottom: 1px solid var(--color-darkborderc);
        background: color-mix(in srgb, var(--color-primary) 8%, var(--color-darkbg));
    }
    .tree-help-banner__items {
        display: flex;
        flex-wrap: wrap;
        gap: .28rem .85rem;
        color: var(--color-textcolor2);
        font-size: .67rem;
        line-height: 1.4;
    }
    .tree-help-banner__items strong {
        margin-right: .24rem;
        color: var(--color-textcolor);
        font-weight: 700;
    }
    .select-mode-guide {
        position: absolute;
        top: .6rem;
        right: .6rem;
        z-index: 9;
        display: flex;
        max-width: 17.5rem;
        flex-direction: column;
        gap: .26rem;
        padding: .5rem .65rem;
        border: 1px solid var(--color-primary);
        border-radius: var(--risu-radius-lg, .75rem);
        background: color-mix(in srgb, var(--color-darkbg) 95%, var(--color-primary) 5%);
        box-shadow: var(--risu-shadow-floating, 0 .45rem 1.2rem color-mix(in srgb, var(--color-shadow) 38%, transparent));
        pointer-events: none;
    }
    .select-mode-guide strong {
        color: var(--color-primary);
        font-size: .7rem;
        font-weight: 700;
    }
    .select-mode-guide ul {
        display: flex;
        flex-direction: column;
        gap: .16rem;
        margin: 0;
        padding: 0;
        list-style: none;
        color: var(--color-textcolor2);
        font-size: .64rem;
        line-height: 1.38;
    }
    .select-mode-guide b {
        margin-right: .24rem;
        color: var(--color-textcolor);
    }
    .reparent-mode-guide {
        position: absolute;
        top: .6rem;
        right: .6rem;
        z-index: 9;
        display: flex;
        max-width: 18rem;
        flex-direction: column;
        gap: .35rem;
        padding: .55rem .7rem;
        border: 1px solid var(--color-primary);
        border-radius: var(--risu-radius-lg, .75rem);
        background: color-mix(in srgb, var(--color-darkbg) 95%, var(--color-primary) 5%);
        box-shadow: var(--risu-shadow-floating, 0 .45rem 1.2rem color-mix(in srgb, var(--color-shadow) 38%, transparent));
    }
    .reparent-mode-guide strong {
        color: var(--color-primary);
        font-size: .72rem;
        font-weight: 700;
    }
    .reparent-mode-guide p {
        margin: 0;
        color: var(--color-textcolor2);
        font-size: .66rem;
        line-height: 1.4;
    }
    .reparent-mode-guide__actions {
        display: flex;
        justify-content: flex-end;
        gap: .35rem;
        margin-top: .15rem;
    }
    .tree-node--reparent-source {
        border-color: var(--color-primary);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 55%, transparent);
    }
    .tree-node--reparent-target {
        border-style: dashed;
        border-color: var(--color-primary);
    }
    .tree-node--reparent-target:hover {
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 42%, transparent);
    }
    .tree-marquee {
        position: absolute;
        z-index: 20;
        pointer-events: none;
        border: 1.5px solid var(--color-primary);
        border-radius: var(--risu-radius-sm, .35rem);
        background: color-mix(in srgb, var(--color-primary) 16%, transparent);
    }
    .tree-node--multi-selected {
        border-color: var(--color-primary);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 55%, transparent);
    }
    .tree-node--dragging {
        opacity: .72;
        cursor: ns-resize;
        transform: scale(1.04);
    }
    .tree-node--swap-target {
        border-style: dashed;
        border-color: var(--color-primary);
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 40%, transparent);
    }
    .tree-node__check {
        position: absolute;
        top: -.35rem;
        left: -.35rem;
        z-index: 4;
        display: grid;
        width: 1.1rem;
        height: 1.1rem;
        place-items: center;
        border-radius: 999px;
        background: var(--color-primary);
        color: var(--color-on-primary, var(--color-darkbg));
    }
    .tree-viewport {
        position: relative;
        flex: 1;
        min-height: 15rem;
        overflow: hidden;
        cursor: grab;
        touch-action: none;
        background-image: radial-gradient(color-mix(in srgb, var(--color-borderc) 24%, transparent) 1px, transparent 1px);
        background-size: 20px 20px;
    }
    .tree-viewport--dragging {
        cursor: grabbing;
        user-select: none;
    }
    .tree-stage {
        position: absolute;
        left: 0;
        top: 0;
        transform-origin: 0 0;
    }
    .tree-edges {
        position: absolute;
        left: 0;
        top: 0;
        width: 1px;
        height: 1px;
        pointer-events: none;
    }
    .tree-edge {
        fill: none;
        stroke: var(--color-borderc);
        stroke-width: 2;
        opacity: .75;
    }
    .tree-edge--main {
        stroke: var(--color-primary);
        stroke-width: 2.75;
        opacity: 1;
    }
    .tree-edge--live, .tree-edge--chain {
        stroke: var(--color-primary);
        stroke-width: 2;
        stroke-dasharray: 5 4;
        opacity: .8;
    }
    .tree-node-wrap {
        position: absolute;
    }
    .tree-node-wrap:hover, .tree-node-wrap--selected {
        z-index: 6;
    }
    .tree-node-wrap--popover {
        z-index: 12;
    }
    .tree-node-wrap--dragging {
        z-index: 20;
        pointer-events: none;
    }
    .tree-node-quick {
        position: absolute;
        left: 50%;
        top: calc(100% + 6px);
        z-index: 9;
        display: flex;
        align-items: center;
        gap: .2rem;
        padding: .22rem .3rem;
        white-space: nowrap;
        transform: translateX(-50%);
        border: 1px solid var(--color-borderc);
        border-radius: 999px;
        background: var(--color-darkbg);
        box-shadow: var(--risu-shadow-floating, 0 .35rem .95rem color-mix(in srgb, var(--color-shadow) 42%, transparent));
    }
    .tree-node-quick--top {
        top: auto;
        bottom: calc(100% + 6px);
    }
    .tree-node-quick__divider {
        width: 1px;
        height: 1rem;
        margin: 0 .06rem;
        background: var(--color-darkborderc);
    }
    .tree-node-quick__btn {
        display: grid;
        width: 1.85rem;
        height: 1.85rem;
        place-items: center;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor);
        transition: background-color 120ms ease, color 120ms ease;
    }
    .tree-node-quick__btn:hover {
        background: color-mix(in srgb, var(--color-selected) 55%, transparent);
    }
    .tree-node-quick__btn--active {
        background: color-mix(in srgb, var(--color-primary) 22%, transparent);
        color: var(--color-primary);
    }
    .tree-node-quick__btn--tag-main:hover,
    .tree-node-quick__btn--tag-main.tree-node-quick__btn--active {
        background: color-mix(in srgb, var(--color-primary) 24%, transparent);
        color: var(--color-primary);
    }
    .tree-node-quick__btn--tag-branch:hover,
    .tree-node-quick__btn--tag-branch.tree-node-quick__btn--active {
        background: color-mix(in srgb, var(--color-selected) 72%, transparent);
        color: var(--color-textcolor);
    }
    .tree-node-quick__btn--tag-bad:hover,
    .tree-node-quick__btn--tag-bad.tree-node-quick__btn--active {
        background: color-mix(in srgb, var(--color-danger) 24%, transparent);
        color: var(--color-danger);
    }
    .tree-node-quick__btn--tag-ending:hover,
    .tree-node-quick__btn--tag-ending.tree-node-quick__btn--active {
        background: color-mix(in srgb, var(--color-success) 24%, transparent);
        color: var(--color-success);
    }
    .tree-node-quick__btn--switch:hover {
        background: color-mix(in srgb, var(--color-primary) 22%, transparent);
        color: var(--color-primary);
    }
    .tree-node-quick__btn--delete:hover {
        background: color-mix(in srgb, var(--color-danger) 22%, transparent);
        color: var(--color-danger);
    }
    .tree-node-quick__btn--delete-subtree {
        display: inline-flex;
        width: auto;
        padding: 0 .52rem;
        gap: .24rem;
        background: color-mix(in srgb, var(--color-danger) 14%, transparent);
        color: var(--color-danger);
        font-size: .66rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }
    .tree-node-quick__btn--delete-subtree:hover,
    .tree-node-quick__btn--delete-subtree:focus-visible {
        background: color-mix(in srgb, var(--color-danger) 28%, transparent);
        color: var(--color-danger);
    }
    .node-popover {
        position: absolute;
        left: 50%;
        bottom: calc(100% + 8px);
        z-index: 14;
        display: flex;
        flex-direction: column;
        gap: .4rem;
        padding: .6rem;
        transform: translateX(-50%);
        border: 1px solid var(--color-borderc);
        border-radius: var(--risu-radius-lg, .75rem);
        background: var(--color-darkbg);
        box-shadow: var(--risu-shadow-overlay, 0 .6rem 1.8rem color-mix(in srgb, var(--color-shadow) 45%, transparent));
        text-align: left;
    }
    .node-popover--live {
        width: 16.5rem;
    }
    .node-popover__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .4rem;
    }
    .node-popover__head strong {
        color: var(--color-textcolor);
        font-size: .74rem;
        font-weight: 700;
    }
    .node-popover__close {
        display: grid;
        width: 1.4rem;
        height: 1.4rem;
        place-items: center;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor2);
    }
    .node-popover__close:hover {
        background: color-mix(in srgb, var(--color-selected) 55%, transparent);
        color: var(--color-textcolor);
    }
    .node-popover__desc {
        margin: 0;
        color: var(--color-textcolor2);
        font-size: .68rem;
        line-height: 1.42;
    }
    .node-popover__primary {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: .3rem;
        width: 100%;
        padding: .38rem .6rem;
        border: 0;
        border-radius: var(--risu-radius-md, .5rem);
        background: var(--color-primary);
        color: var(--color-on-primary, var(--color-darkbg));
        font-size: .72rem;
        font-weight: 700;
    }
    .corner-preview {
        position: absolute;
        right: .6rem;
        bottom: 3.1rem;
        z-index: 8;
        display: flex;
        width: min(21rem, calc(100% - 1.2rem));
        flex-direction: column;
        gap: .32rem;
        padding: .55rem .68rem;
        border: 1px solid var(--color-borderc);
        border-radius: var(--risu-radius-lg, .75rem);
        background: color-mix(in srgb, var(--color-darkbg) 96%, var(--color-selected) 4%);
        box-shadow: var(--risu-shadow-floating, 0 .5rem 1.4rem color-mix(in srgb, var(--color-shadow) 42%, transparent));
        text-align: left;
    }
    .node-bubble__memo {
        margin: 0;
        padding: .26rem .42rem;
        border-radius: var(--risu-radius-sm, .35rem);
        background: color-mix(in srgb, var(--color-primary) 14%, var(--color-darkbg));
        color: var(--color-textcolor);
        font-size: .68rem;
        line-height: 1.4;
    }
    .node-bubble__memo-input {
        width: 100%;
        padding: .26rem .44rem;
        border: 1px solid color-mix(in srgb, var(--color-borderc) 60%, transparent);
        border-radius: var(--risu-radius-sm, .35rem);
        background: color-mix(in srgb, var(--color-bgcolor) 72%, var(--color-darkbg));
        color: var(--color-textcolor);
        font-size: .68rem;
        line-height: 1.35;
        outline: none;
        transition: border-color 120ms ease, background-color 120ms ease;
    }
    .node-bubble__memo-input::placeholder {
        color: var(--color-textcolor2);
        opacity: .75;
    }
    .node-bubble__memo-input:focus {
        border-color: var(--color-primary);
        background: var(--color-bgcolor);
    }
    .node-bubble__head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .4rem;
        color: var(--color-textcolor2);
        font-size: .62rem;
        font-weight: 600;
    }
    .node-bubble__head strong {
        overflow: hidden;
        color: var(--color-primary);
        font-size: .72rem;
        font-weight: 700;
        text-overflow: ellipsis;
        white-space: nowrap;
    }
    .node-bubble__text {
        margin: 0;
        max-height: 6.5rem;
        overflow-y: auto;
        color: var(--color-textcolor);
        font-size: .7rem;
        line-height: 1.45;
        white-space: pre-wrap;
        overflow-wrap: anywhere;
    }
    .node-bubble__empty {
        display: flex;
        align-items: center;
        gap: .3rem;
        margin: 0;
        color: var(--color-textcolor2);
        font-size: .68rem;
    }
    .tree-node {
        position: relative;
        display: flex;
        width: 100%;
        height: 100%;
        flex-direction: column;
        align-items: center;
        justify-content: flex-start;
        gap: .14rem;
        padding: .28rem .24rem .26rem;
        border: 1.5px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.1);
        background: var(--color-darkbg);
        color: var(--color-textcolor);
        text-align: center;
        user-select: none;
        box-shadow: var(--risu-shadow-raised, 0 .3rem .8rem color-mix(in srgb, var(--color-shadow) 22%, transparent));
        transition: border-color 120ms ease, box-shadow 120ms ease, opacity 120ms ease, transform 120ms ease;
    }
    .tree-node--portrait {
        padding: .28rem .2rem .26rem;
    }
    .tree-node__head {
        display: flex;
        width: 100%;
        flex-shrink: 0;
        flex-direction: column;
        align-items: center;
        gap: .12rem;
    }
    .tree-node__body {
        display: flex;
        width: 100%;
        min-height: 0;
        flex: 1;
        align-items: center;
        justify-content: center;
        overflow: hidden;
    }
    .tree-node--dragging {
        cursor: grabbing;
        border-color: var(--color-primary);
        transform: scale(1.04);
        opacity: .92;
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 55%, transparent), 0 .75rem 1.8rem color-mix(in srgb, var(--color-shadow) 45%, transparent);
        transition: none;
    }
    .tree-node--swap-target {
        border-style: dashed;
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 22%, var(--color-darkbg));
        box-shadow: 0 0 0 3px color-mix(in srgb, var(--color-primary) 42%, transparent);
    }
    .tree-node--chain {
        position: absolute;
        justify-content: center;
        border-style: dashed;
        border-color: var(--color-borderc);
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-selected) 36%, var(--color-darkbg));
    }
    .tree-node--chain:hover {
        border-color: var(--color-primary);
    }
    .tree-node:hover {
        border-color: var(--color-borderc);
        transform: translateY(-1px);
    }
    .tree-node--main-spine {
        border-color: color-mix(in srgb, var(--color-primary) 55%, var(--color-darkborderc));
    }
    .tree-node--tag-bad {
        border-color: color-mix(in srgb, var(--color-danger) 65%, var(--color-darkborderc));
    }
    .tree-node--tag-ending {
        border-color: color-mix(in srgb, var(--color-success) 65%, var(--color-darkborderc));
    }
    .tree-node--tag-side {
        border-color: color-mix(in srgb, var(--color-warning) 65%, var(--color-darkborderc));
    }
    .tree-node--auto-tip {
        border-style: dashed;
    }
    .tree-node--active {
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 50%, transparent), 0 .4rem 1.1rem color-mix(in srgb, var(--color-shadow) 26%, transparent);
    }
    .tree-node--selected {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 18%, var(--color-darkbg));
    }
    .tree-node--delete-preview {
        border-color: var(--color-danger);
        background: color-mix(in srgb, var(--color-danger) 16%, var(--color-darkbg));
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-danger) 35%, transparent);
    }
    .tree-node--dimmed {
        opacity: .26;
    }
    .tree-node--live {
        border-style: dashed;
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 10%, var(--color-darkbg));
    }
    .tree-node__chain-count {
        color: var(--color-primary);
        font: 800 .8rem ui-monospace, monospace;
        line-height: 1.1;
    }
    .tree-node__chain-sub {
        color: var(--color-textcolor2);
        font-size: .58rem;
        font-weight: 600;
    }
    .tree-node__badge {
        display: inline-flex;
        max-width: 100%;
        align-items: center;
        gap: .14rem;
        padding: .05rem .36rem;
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-selected) 55%, var(--color-darkbg));
        color: var(--color-textcolor2);
        font-size: .56rem;
        font-weight: 700;
        line-height: 1.25;
        white-space: nowrap;
    }
    .tree-node__badge--head, .tree-node__badge--main, .tree-node__badge--live {
        background: color-mix(in srgb, var(--color-primary) 24%, var(--color-darkbg));
        color: var(--color-primary);
    }
    .tree-node__badge--bad_ending {
        background: color-mix(in srgb, var(--color-danger) 22%, var(--color-darkbg));
        color: var(--color-danger);
    }
    .tree-node__badge--ending {
        background: color-mix(in srgb, var(--color-success) 22%, var(--color-darkbg));
        color: var(--color-success);
    }
    .tree-node__badge--side {
        background: color-mix(in srgb, var(--color-warning) 22%, var(--color-darkbg));
        color: var(--color-warning);
    }
    .tree-node__turn-hero {
        color: var(--color-textcolor);
        font-size: .82rem;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        letter-spacing: -.02em;
        line-height: 1.1;
    }
    .tree-node__label {
        display: -webkit-box;
        width: 100%;
        overflow: hidden;
        color: var(--color-textcolor);
        font-size: .62rem;
        font-weight: 600;
        line-height: 1.2;
        text-align: center;
        word-break: keep-all;
        overflow-wrap: anywhere;
        -webkit-box-orient: vertical;
        -webkit-line-clamp: 2;
        line-clamp: 2;
    }
    .tree-node--portrait .tree-node__label {
        -webkit-line-clamp: 3;
        line-clamp: 3;
    }
    .tree-node__label--inherited {
        color: var(--color-textcolor2);
        font-weight: 500;
    }
    .tree-node--editing {
        user-select: text;
        cursor: default;
    }
    .tree-node__inline-input {
        width: 100%;
        padding: .08rem .24rem;
        border: 1px solid var(--color-primary);
        border-radius: var(--risu-radius-sm, .35rem);
        background: var(--color-bgcolor);
        color: var(--color-textcolor);
        font-size: .64rem;
        font-weight: 600;
        line-height: 1.2;
        text-align: center;
        outline: none;
    }
    .tree-branch-toggle {
        position: absolute;
        top: 50%;
        right: -.52rem;
        z-index: 3;
        display: grid;
        min-width: 1.05rem;
        height: 1.05rem;
        padding: 0 .18rem;
        place-items: center;
        transform: translateY(-50%);
        border: 1px solid var(--color-borderc);
        border-radius: 999px;
        background: var(--color-darkbg);
        color: var(--color-textcolor2);
        font: 700 .56rem ui-monospace, monospace;
        line-height: 1;
        opacity: 0;
        box-shadow: var(--risu-shadow-raised, 0 .15rem .4rem color-mix(in srgb, var(--color-shadow) 30%, transparent));
        transition: opacity 120ms ease, border-color 120ms ease, color 120ms ease;
    }
    .tree-node-wrap:hover .tree-branch-toggle,
    .tree-node-wrap:focus-within .tree-branch-toggle,
    .tree-node-wrap--selected .tree-branch-toggle,
    .tree-branch-toggle--collapsed {
        opacity: 1;
    }
    @media (pointer: coarse) {
        .tree-branch-toggle { opacity: 1; }
    }
    .tree-branch-toggle:hover {
        border-color: var(--color-primary);
        color: var(--color-primary);
    }
    .tree-branch-toggle--collapsed {
        border-color: var(--color-primary);
        background: var(--color-primary);
        color: var(--color-on-primary, var(--color-darkbg));
    }
    .tree-empty {
        display: flex;
        height: 100%;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: .35rem;
        padding: 1.5rem;
        text-align: center;
    }
    .tree-empty p {
        margin: 0;
        color: var(--color-textcolor);
        font-size: .86rem;
        font-weight: 600;
    }
    .tree-empty span {
        color: var(--color-textcolor2);
        font-size: .74rem;
    }
    .tree-zoom-controls {
        position: absolute;
        right: .6rem;
        bottom: .6rem;
        z-index: 6;
        display: flex;
        align-items: center;
        gap: .16rem;
        padding: .2rem .28rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: var(--color-darkbg);
        box-shadow: var(--risu-shadow-raised, 0 .35rem 1rem color-mix(in srgb, var(--color-shadow) 24%, transparent));
    }
    .tree-zoom-controls button {
        display: grid;
        width: 1.65rem;
        height: 1.65rem;
        place-items: center;
        border: 0;
        border-radius: 999px;
        background: transparent;
        color: var(--color-textcolor);
    }
    .tree-zoom-controls button:hover {
        background: color-mix(in srgb, var(--color-primary) 18%, transparent);
        color: var(--color-primary);
    }
    .tree-zoom-controls span {
        min-width: 2.3rem;
        color: var(--color-textcolor2);
        font: 600 .66rem ui-monospace, monospace;
        text-align: center;
    }
</style>
