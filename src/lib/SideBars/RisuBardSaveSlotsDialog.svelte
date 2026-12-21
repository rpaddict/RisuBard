<script lang="ts">
    import { onDestroy } from 'svelte'
    import { ArrowDownIcon, ArrowUpIcon, Clock3Icon, GitBranchIcon, ListIcon, LoaderCircleIcon, Maximize2Icon, Minimize2Icon, PencilIcon, PlusIcon, SaveIcon, Trash2Icon, XIcon, ZapIcon } from '@lucide/svelte'
    import loadIcon from 'src/assets/solar-bold/undo-left-square-bold.svg'
    import { alertConfirm, alertInput } from 'src/ts/alert'
    import { forageStorage } from 'src/ts/globalApi.svelte'
    import { classifyMemorySaveId, quickSaveId } from 'src/ts/risubard/memorySavePolicy'
    import {
        deleteMemorySaveNode,
        deleteMemorySaveSlot,
        listMemorySaveSlots,
        previewMemorySaveSlot,
        renameMemorySaveSlot,
        shouldConfirmMemorySaveLoad,
        updateMemorySaveSlotMeta,
        type MemorySavePreviewMessage,
        type MemorySaveSlotSummary,
        type StoryNodeRole,
        type StoryNodeTag,
    } from 'src/ts/risubard/memorySaveSlots'
    import { STORY_NODE_TAG_LABELS, defaultNodeTitle, explicitNodeName, findNodeDescendants, isTreeNodeSlot, resolveActiveSaveAfterDeletion, resolveBranchParentForCurrentState, syncMainPathInSlots } from 'src/ts/risubard/storyTreeState'
    import { STORY_TREE_LIVE_NODE_ID, resolveNewTreeCheckpointMeta } from 'src/ts/risubard/storyTreeLayout'
    import ShButton from '../UI/GUI/ShButton.svelte'
    import CheckInput from '../UI/GUI/CheckInput.svelte'
    import ShDialog from '../UI/GUI/ShDialog.svelte'
    import SolarAssetIcon from '../UI/Icons/SolarAssetIcon.svelte'
    import RisuBardStoryTreeCanvas from './RisuBardStoryTreeCanvas.svelte'

    export interface SaveCheckpointOptions {
        name?: string
        nodeRole?: StoryNodeRole
        nodeTag?: StoryNodeTag
        memo?: string
        parentSaveId?: string
        isMainPath?: boolean
    }

    interface Props {
        open: boolean
        characterId: string
        characterName?: string
        currentChatId: string
        currentChatName?: string
        currentLatestMessageId?: string
        mode?: 'save' | 'load'
        storyTreeEnabled?: boolean
        confirmStoryTreeDelete?: boolean
        onConfirmStoryTreeDeleteChange?: (enabled: boolean) => void
        activeSaveId?: string
        hasUnsavedProgress?: boolean
        showLiveNode?: boolean
        liveNodeIsEphemeral?: boolean
        liveTurnCount?: number
        onToggleStoryTreeForBot?: (enabled: boolean) => void
        onOpenChange(open: boolean): void
        onLoad(saveId: string, asNewChat: boolean): Promise<void>
        onSave?(saveId?: string, overwrite?: boolean, options?: SaveCheckpointOptions): Promise<MemorySaveSlotSummary>
        onActiveSaveInvalidated?(nextActiveSaveId?: string): void
    }

    let {
        open,
        characterId,
        characterName = '',
        currentChatId,
        currentChatName = '',
        currentLatestMessageId,
        mode = $bindable('load'),
        storyTreeEnabled = false,
        confirmStoryTreeDelete = true,
        onConfirmStoryTreeDeleteChange,
        activeSaveId,
        hasUnsavedProgress = false,
        showLiveNode,
        liveNodeIsEphemeral = false,
        liveTurnCount = 0,
        onToggleStoryTreeForBot,
        onOpenChange,
        onLoad,
        onSave,
        onActiveSaveInvalidated,
    }: Props = $props()

    let activeView = $state<'tree' | 'list'>('tree')
    let dialogMaximized = $state(false)
    let customDialogSize = $state<{ width: number; height: number } | null>(null)
    type DeleteConfirmChoice = 'cancel' | 'single' | 'subtree'
    let pendingDeleteConfirm = $state<{
        message: string
        primaryLabel: string
        primaryChoice: 'single' | 'subtree'
        primaryVariant: 'outline' | 'destructive'
        subtreeLabel?: string
        resolve: (choice: DeleteConfirmChoice) => void
    } | null>(null)
    let dontAskDeleteAgain = $state(false)
    const showingTree = $derived(activeView === 'tree')

    function confirmStoryTreeDeletion(
        message: string,
        options?: {
            primaryLabel?: string
            primaryChoice?: 'single' | 'subtree'
            primaryVariant?: 'outline' | 'destructive'
            subtreeLabel?: string
        },
    ): Promise<DeleteConfirmChoice> {
        const primaryChoice = options?.primaryChoice ?? 'single'
        if (!confirmStoryTreeDelete) return Promise.resolve(primaryChoice)
        dontAskDeleteAgain = false
        return new Promise<DeleteConfirmChoice>((resolve) => {
            pendingDeleteConfirm = {
                message,
                primaryLabel: options?.primaryLabel ?? '삭제',
                primaryChoice,
                primaryVariant: options?.primaryVariant ?? 'destructive',
                ...(options?.subtreeLabel ? { subtreeLabel: options.subtreeLabel } : {}),
                resolve,
            }
        })
    }

    function finishDeleteConfirm(choice: DeleteConfirmChoice): void {
        const current = pendingDeleteConfirm
        pendingDeleteConfirm = null
        if (choice !== 'cancel' && dontAskDeleteAgain) {
            onConfirmStoryTreeDeleteChange?.(false)
        }
        dontAskDeleteAgain = false
        current?.resolve(choice)
    }

    function startDialogResize(event: PointerEvent): void {
        if (event.button !== 0 || dialogMaximized) return
        const dialogEl = (event.currentTarget as HTMLElement | null)?.closest('.save-slot-dialog') as HTMLElement | null
        if (!dialogEl) return
        event.preventDefault()
        const startX = event.clientX
        const startY = event.clientY
        const rect = dialogEl.getBoundingClientRect()
        const startW = rect.width
        const startH = rect.height
        const onMove = (next: PointerEvent) => {
            const maxW = Math.max(520, window.innerWidth - 16)
            const maxH = Math.max(420, window.innerHeight - 16)
            const width = Math.min(maxW, Math.max(520, Math.round(startW + (next.clientX - startX) * 2)))
            const height = Math.min(maxH, Math.max(420, Math.round(startH + (next.clientY - startY) * 2)))
            customDialogSize = { width, height }
            dialogEl.style.width = `${width}px`
            dialogEl.style.height = `${height}px`
            dialogEl.style.maxHeight = `${maxH}px`
        }
        const onEnd = () => {
            document.removeEventListener('pointermove', onMove)
            document.removeEventListener('pointerup', onEnd)
            document.removeEventListener('pointercancel', onEnd)
            if (stopActiveDialogDrag === onEnd) stopActiveDialogDrag = null
        }
        stopActiveDialogDrag?.()
        stopActiveDialogDrag = onEnd
        document.addEventListener('pointermove', onMove)
        document.addEventListener('pointerup', onEnd)
        document.addEventListener('pointercancel', onEnd)
    }

    let stopActiveDialogDrag: (() => void) | null = null
    onDestroy(() => {
        stopActiveDialogDrag?.()
    })

    let slots = $state<MemorySaveSlotSummary[]>([])
    let slotsLoaded = $state(false)
    let selectedId = $state('')
    let sortAscending = $state(false)
    let loading = $state(false)
    let loadingId = $state('')
    let loadAsNewChat = $state(false)
    let previewLoadingId = $state('')
    let previewCache = $state<Record<string, MemorySavePreviewMessage[]>>({})
    let error = $state('')
    let requestSequence = 0
    let previewSequence = 0
    let workspaceElement = $state<HTMLElement | null>(null)
    let previewShare = $state(38)
    const workspaceStyle = $derived(`grid-template-rows:minmax(12rem,${100 - previewShare}fr) .75rem minmax(8rem,${previewShare}fr);`)
    const reservedQuickId = $derived(currentChatId ? quickSaveId(currentChatId) : '')

    const sortedSlots = $derived.by(() => [...slots].sort((left, right) => {
        const comparison = left.createdAt.localeCompare(right.createdAt) || left.saveId.localeCompare(right.saveId)
        return sortAscending ? comparison : -comparison
    }))
    const autosaveSlots = $derived(sortedSlots.filter((slot) => classifyMemorySaveId(slot.saveId).kind === 'auto'))
    const treeAutosaveSlots = $derived.by(() => [...slots]
        .filter((slot) => classifyMemorySaveId(slot.saveId).kind === 'auto')
        .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || right.saveId.localeCompare(left.saveId)))
    const quickSlot = $derived(slots.find((slot) => slot.saveId === reservedQuickId))
    const manualSlots = $derived(sortedSlots.filter((slot) => classifyMemorySaveId(slot.saveId).kind === 'manual'))
    const selectedSlot = $derived(slots.find((slot) => slot.saveId === selectedId))
    const selectedAutosaveSlot = $derived(
        showingTree && selectedSlot && classifyMemorySaveId(selectedSlot.saveId).kind === 'auto'
            ? selectedSlot
            : undefined
    )
    const selectedPreview = $derived(previewCache[selectedId] ?? [])
    const selectedIsManual = $derived(selectedSlot && classifyMemorySaveId(selectedSlot.saveId).kind === 'manual')
    const activeIsDangling = $derived(Boolean(
        storyTreeEnabled
        && slotsLoaded
        && activeSaveId
        && !slots.some((slot) => slot.saveId === activeSaveId && isTreeNodeSlot(slot))
    ))
    const effectiveActiveSaveId = $derived(activeIsDangling ? undefined : activeSaveId)
    const effectiveHasUnsavedProgress = $derived(activeIsDangling ? liveTurnCount > 0 : hasUnsavedProgress)
    const effectiveShowLiveNode = $derived(activeIsDangling ? liveTurnCount > 0 : (showLiveNode ?? hasUnsavedProgress))
    let checkedIds = $state<string[]>([])
    let browserElement = $state<HTMLElement | null>(null)
    let marquee = $state<{ left: number, top: number, width: number, height: number } | null>(null)
    let suppressNextClick = false
    const deleteTargetIds = $derived(checkedIds.length > 0 ? checkedIds : selectedIsManual ? [selectedId] : [])
    const deleteLabel = $derived(deleteTargetIds.length > 1 ? `선택한 파일 ${deleteTargetIds.length}개 삭제` : '선택한 파일 삭제')

    function slotLabel(slot: MemorySaveSlotSummary): string {
        const classification = classifyMemorySaveId(slot.saveId)
        if (classification.kind === 'quick') return 'QUICKSAVE'
        if (classification.kind === 'auto') return `AUTO ${classification.index + 1}`
        const explicit = explicitNodeName(slot, currentChatName)
        if (explicit) return explicit
        const index = manualSlots.findIndex((candidate) => candidate.saveId === slot.saveId)
        return `SAVE ${String(Math.max(0, index) + 1).padStart(2, '0')}`
    }

    async function ensurePreview(saveId: string): Promise<void> {
        if (!saveId || previewCache[saveId] || previewLoadingId === saveId) return
        const sequence = ++previewSequence
        previewLoadingId = saveId
        try {
            const messages = await previewMemorySaveSlot({ characterId, saveId, fetchImpl: fetch, createAuth: () => forageStorage.createAuth() })
            if (sequence !== previewSequence) return
            previewCache[saveId] = messages
            previewCache = { ...previewCache }
        } catch (cause) {
            if (sequence === previewSequence) error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            if (sequence === previewSequence) previewLoadingId = ''
        }
    }

    function selectSlot(saveId: string, event?: MouseEvent): void {
        const isManual = classifyMemorySaveId(saveId).kind === 'manual'
        if (isManual && event && (event.ctrlKey || event.metaKey)) {
            const base = checkedIds.length > 0 ? checkedIds : selectedIsManual ? [selectedId] : []
            checkedIds = base.includes(saveId) ? base.filter((id) => id !== saveId) : [...base, saveId]
        } else if (isManual && event?.shiftKey && selectedIsManual) {
            const order = manualSlots.map((slot) => slot.saveId)
            const [from, to] = [order.indexOf(selectedId), order.indexOf(saveId)].sort((left, right) => left - right)
            checkedIds = order.slice(from, to + 1)
            return
        } else {
            checkedIds = []
        }
        selectedId = saveId
        void ensurePreview(saveId)
    }

    function isMarked(saveId: string): boolean { return saveId === selectedId || checkedIds.includes(saveId) }

    function startMarquee(event: PointerEvent): void {
        const browser = browserElement
        if (!browser || event.button !== 0 || event.pointerType === 'touch' || loadingId) return
        const target = event.target as HTMLElement
        if (target.closest('[data-save-file-toolbar], input, label, button:not(.save-slot__select)')) return
        suppressNextClick = false
        const additive = event.ctrlKey || event.metaKey
        const initial = additive ? [...deleteTargetIds] : []
        const point = (clientX: number, clientY: number) => {
            const bounds = browser.getBoundingClientRect()
            return { x: clientX - bounds.left + browser.scrollLeft, y: clientY - bounds.top + browser.scrollTop }
        }
        const start = point(event.clientX, event.clientY)
        let last = { x: event.clientX, y: event.clientY }
        let dragging = false
        let hits: string[] = []
        const update = () => {
            const current = point(last.x, last.y)
            const rect = { left: Math.min(start.x, current.x), top: Math.min(start.y, current.y), width: Math.abs(current.x - start.x), height: Math.abs(current.y - start.y) }
            marquee = rect
            const bounds = browser.getBoundingClientRect()
            hits = [...browser.querySelectorAll<HTMLElement>('[data-save-slot-kind="manual"][data-save-id]')].filter((card) => {
                const box = card.getBoundingClientRect()
                const left = box.left - bounds.left + browser.scrollLeft
                const top = box.top - bounds.top + browser.scrollTop
                return left < rect.left + rect.width && left + box.width > rect.left && top < rect.top + rect.height && top + box.height > rect.top
            }).map((card) => card.dataset.saveId!)
            checkedIds = [...new Set([...initial, ...hits])]
        }
        const move = (next: PointerEvent) => {
            last = { x: next.clientX, y: next.clientY }
            if (!dragging) {
                if (Math.hypot(next.clientX - event.clientX, next.clientY - event.clientY) < 5) return
                dragging = true
                window.getSelection()?.removeAllRanges()
            }
            const bounds = browser.getBoundingClientRect()
            if (next.clientY > bounds.bottom - 24) browser.scrollTop += 16
            else if (next.clientY < bounds.top + 24) browser.scrollTop -= 16
            update()
        }
        const detach = () => {
            document.removeEventListener('pointermove', move)
            document.removeEventListener('pointerup', end)
            document.removeEventListener('pointercancel', end)
            browser.removeEventListener('scroll', onScroll)
            if (stopActiveDialogDrag === detach) stopActiveDialogDrag = null
        }
        const end = () => {
            detach()
            marquee = null
            if (dragging) {
                suppressNextClick = true
                const focus = hits[0] ?? checkedIds[0]
                if (focus && !checkedIds.includes(selectedId)) { selectedId = focus; void ensurePreview(focus) }
            } else if (!target.closest('.save-slot')) {
                checkedIds = []
            }
        }
        const onScroll = () => { if (dragging) update() }
        stopActiveDialogDrag?.()
        stopActiveDialogDrag = detach
        document.addEventListener('pointermove', move)
        document.addEventListener('pointerup', end)
        document.addEventListener('pointercancel', end)
        browser.addEventListener('scroll', onScroll)
    }

    function consumeMarqueeClick(event: MouseEvent): void {
        if (!suppressNextClick) return
        suppressNextClick = false
        event.preventDefault()
        event.stopPropagation()
    }

    function deleteByKeyboard(event: KeyboardEvent): void {
        if (event.key !== 'Delete' || (event.target as HTMLElement).closest('input, textarea')) return
        if (deleteTargetIds.length === 0) return
        event.preventDefault()
        void deleteSelected()
    }

    function firstSelectedId(next: MemorySaveSlotSummary[]): string {
        if (storyTreeEnabled && activeSaveId && next.some((slot) => slot.saveId === activeSaveId)) {
            return activeSaveId
        }
        const quick = next.find((slot) => slot.saveId === reservedQuickId)
        if (!storyTreeEnabled && quick) return quick.saveId
        const treeSlots = next.filter(isTreeNodeSlot)
        if (storyTreeEnabled && treeSlots.length > 0) {
            return [...treeSlots].sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0].saveId
        }
        return [...next].sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]?.saveId ?? ''
    }

    async function switchTreeNode(saveId: string, asNewChat = false): Promise<void> {
        if (loadingId) return
        const sequence = requestSequence
        error = ''
        try {
            if (sequence !== requestSequence || !open) return
            loadingId = saveId
            await onLoad(saveId, asNewChat)
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            loadingId = ''
        }
    }

    async function updateTreeNodeMeta(
        saveId: string,
        patch: {
            name?: string | null
            nodeTag?: StoryNodeTag | null
            memo?: string | null
            nodeRole?: StoryNodeRole | null
            parentSaveId?: string | null
            isMainPath?: boolean
        },
    ): Promise<void> {
        if (loadingId) return
        const sequence = requestSequence
        loadingId = saveId
        error = ''
        try {
            const updated = await updateMemorySaveSlotMeta({
                characterId,
                saveId,
                ...patch,
                fetchImpl: fetch,
                createAuth: () => forageStorage.createAuth(),
            })
            if (sequence !== requestSequence) return
            const replaced = slots.map((slot) => (slot.saveId === updated.saveId ? updated : slot))
            slots = patch.isMainPath === true
                ? syncMainPathInSlots(replaced, updated.saveId)
                : replaced
        } catch (cause) {
            if (sequence === requestSequence) error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            if (sequence === requestSequence) loadingId = ''
        }
    }

    async function deleteTreeNode(saveId: string, deleteMode: 'single' | 'subtree'): Promise<void> {
        if (loadingId) return
        const target = slots.find((slot) => slot.saveId === saveId)
        if (!target) return
        const descendants = findNodeDescendants(slots.filter(isTreeNodeSlot), saveId)
        const label = defaultNodeTitle(target, currentChatName, slots)
        const totalSubtreeCount = descendants.size + 1
        const chosenMode = deleteMode === 'subtree'
            ? await confirmStoryTreeDeletion(
                `'${label}' 노드와 뒤의 하위 노드 ${descendants.size}개(총 ${totalSubtreeCount}개)를 모두 삭제할까요?`,
                {
                    primaryLabel: `하위 전체 삭제 (${totalSubtreeCount})`,
                    primaryChoice: 'subtree',
                    primaryVariant: 'destructive',
                },
            )
            : descendants.size > 0
                ? await confirmStoryTreeDeletion(
                    `'${label}' 노드를 어떻게 삭제할까요?\n이 노드만 삭제하면 뒤의 노드 ${descendants.size}개는 상위 노드에 자동으로 이어집니다.`,
                    {
                        primaryLabel: '이 노드만 삭제',
                        primaryChoice: 'single',
                        primaryVariant: 'outline',
                        subtreeLabel: `하위 전체 삭제 (${totalSubtreeCount})`,
                    },
                )
                : await confirmStoryTreeDeletion(`'${label}' 노드를 삭제할까요?`)
        if (chosenMode === 'cancel') return
        const resolvedDeleteMode: 'single' | 'subtree' = chosenMode
        const sequence = requestSequence
        loadingId = saveId
        error = ''
        try {
            const result = await deleteMemorySaveNode({
                characterId,
                saveId,
                mode: resolvedDeleteMode,
                fetchImpl: fetch,
                createAuth: () => forageStorage.createAuth(),
            })
            if (sequence !== requestSequence) return
            const slotsBeforeDelete = slots
            const deletedSet = new Set(result.deletedIds)
            const reparentMap = new Map(result.reparented.map((item) => [item.saveId, item.parentSaveId]))
            slots = slots
                .filter((slot) => !deletedSet.has(slot.saveId))
                .map((slot) => {
                    if (!reparentMap.has(slot.saveId)) return slot
                    const nextParent = reparentMap.get(slot.saveId)
                    if (nextParent) return { ...slot, parentSaveId: nextParent }
                    const { parentSaveId: _removed, ...rest } = slot
                    return rest
                })
            for (const removedId of deletedSet) delete previewCache[removedId]
            previewCache = { ...previewCache }
            const activeUpdate = resolveActiveSaveAfterDeletion({
                activeSaveId,
                deletedIds: deletedSet,
                slotsBeforeDelete,
            })
            if (activeUpdate.changed) {
                onActiveSaveInvalidated?.(activeUpdate.nextActiveSaveId)
            }
            if (deletedSet.has(selectedId)) {
                selectedId = firstSelectedId(slots)
                if (selectedId) void ensurePreview(selectedId)
            }
        } catch (cause) {
            if (sequence === requestSequence) error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            if (sequence === requestSequence) loadingId = ''
        }
    }

    async function deleteManyTreeNodes(saveIds: string[]): Promise<boolean> {
        if (loadingId || saveIds.length === 0) return false
        const targets = saveIds
            .map((id) => slots.find((slot) => slot.saveId === id && isTreeNodeSlot(slot)))
            .filter((slot): slot is MemorySaveSlotSummary => Boolean(slot))
        if (targets.length === 0) return false
        const previewNames = targets.slice(0, 6).map((slot) => `T${slot.turnCount} ${defaultNodeTitle(slot, currentChatName, slots)}`).join('\n')
            + (targets.length > 6 ? `\n외 ${targets.length - 6}개` : '')
        const confirmMessage = `선택한 노드 ${targets.length}개를 삭제할까요? 연결된 하위 분기는 상위 노드에 자동으로 이어집니다.\n${previewNames}`
        if (await confirmStoryTreeDeletion(confirmMessage) === 'cancel') return false
        const sequence = requestSequence
        loadingId = '#delete-many'
        error = ''
        const slotsBeforeDelete = slots
        let currentSlots = [...slots]
        const allDeletedIds = new Set<string>()
        try {
            for (const target of targets) {
                if (!currentSlots.some((slot) => slot.saveId === target.saveId)) continue
                const result = await deleteMemorySaveNode({
                    characterId,
                    saveId: target.saveId,
                    mode: 'single',
                    fetchImpl: fetch,
                    createAuth: () => forageStorage.createAuth(),
                })
                if (sequence !== requestSequence) return false
                const deletedSet = new Set(result.deletedIds)
                for (const id of deletedSet) allDeletedIds.add(id)
                const reparentMap = new Map(result.reparented.map((item) => [item.saveId, item.parentSaveId]))
                currentSlots = currentSlots
                    .filter((slot) => !deletedSet.has(slot.saveId))
                    .map((slot) => {
                        if (!reparentMap.has(slot.saveId)) return slot
                        const nextParent = reparentMap.get(slot.saveId)
                        if (nextParent) return { ...slot, parentSaveId: nextParent }
                        const { parentSaveId: _removed, ...rest } = slot
                        return rest
                    })
                for (const removedId of deletedSet) delete previewCache[removedId]
            }
            slots = currentSlots
            previewCache = { ...previewCache }
            const activeUpdate = resolveActiveSaveAfterDeletion({
                activeSaveId,
                deletedIds: allDeletedIds,
                slotsBeforeDelete,
            })
            if (activeUpdate.changed) {
                onActiveSaveInvalidated?.(activeUpdate.nextActiveSaveId)
            }
            if (selectedId && !currentSlots.some((slot) => slot.saveId === selectedId)) {
                selectedId = ''
            }
            return true
        } catch (cause) {
            if (sequence === requestSequence) {
                slots = currentSlots
                previewCache = { ...previewCache }
                const activeUpdate = resolveActiveSaveAfterDeletion({
                    activeSaveId,
                    deletedIds: allDeletedIds,
                    slotsBeforeDelete,
                })
                if (activeUpdate.changed) {
                    onActiveSaveInvalidated?.(activeUpdate.nextActiveSaveId)
                }
                error = cause instanceof Error ? cause.message : String(cause)
            }
            return false
        } finally {
            if (sequence === requestSequence) loadingId = ''
        }
    }

    async function saveNewTreeCheckpoint(): Promise<void> {
        if (loading || loadingId || !onSave) return
        const activeNode = activeSaveId
            ? slots.find((slot) => slot.saveId === activeSaveId && isTreeNodeSlot(slot))
            : undefined
        const parentSaveId = resolveBranchParentForCurrentState({
            activeNode,
            currentTurnCount: liveTurnCount,
        })
        const meta = resolveNewTreeCheckpointMeta({
            existingSlots: slots,
            parentSaveId,
        })
        await save(undefined, false, {
            nodeRole: 'checkpoint',
            ...(meta.nodeTag ? { nodeTag: meta.nodeTag } : {}),
            ...(meta.isMainPath !== undefined ? { isMainPath: meta.isMainPath } : {}),
        })
    }

    async function saveTreeCheckpointUnderParent(parentSaveId: string): Promise<void> {
        if (loading || loadingId || !onSave) return
        const meta = resolveNewTreeCheckpointMeta({
            existingSlots: slots,
            parentSaveId,
        })
        await save(undefined, false, {
            parentSaveId,
            nodeRole: 'checkpoint',
            ...(meta.nodeTag ? { nodeTag: meta.nodeTag } : {}),
            ...(meta.isMainPath !== undefined ? { isMainPath: meta.isMainPath } : {}),
        })
    }

    async function refresh(): Promise<void> {
        const sequence = ++requestSequence
        ++previewSequence
        slots = []
        slotsLoaded = false
        selectedId = ''
        previewCache = {}
        previewLoadingId = ''
        loading = true
        error = ''
        try {
            const next = await listMemorySaveSlots({ characterId, sourceChatId: currentChatId, fetchImpl: fetch, createAuth: () => forageStorage.createAuth() })
            if (sequence !== requestSequence) return
            slots = next
            slotsLoaded = true
            if (storyTreeEnabled && activeSaveId && !next.some((slot) => slot.saveId === activeSaveId && isTreeNodeSlot(slot))) {
                onActiveSaveInvalidated?.(undefined)
            }
            selectedId = firstSelectedId(next)
            if (selectedId) void ensurePreview(selectedId)
        } catch (cause) {
            if (sequence === requestSequence) error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            if (sequence === requestSequence) loading = false
        }
    }

    async function load(saveId: string): Promise<void> {
        if (loadingId) return
        const sequence = requestSequence
        error = ''
        try {
            if (!loadAsNewChat && shouldConfirmMemorySaveLoad(currentLatestMessageId, slots) && !await alertConfirm(
                '저장하지 않은 채팅은 사라집니다. 불러올까요?',
                { tier: 'top' },
            )) return
            if (sequence !== requestSequence || !open) return
            loadingId = saveId
            await onLoad(saveId, loadAsNewChat)
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            loadingId = ''
        }
    }

    async function save(saveId?: string, overwrite = saveId !== undefined, options?: SaveCheckpointOptions): Promise<void> {
        if (loading || loadingId || !onSave) return
        const target = slots.find((slot) => slot.saveId === saveId)
        const createsReservedQuickSlot = saveId === reservedQuickId && !target
        if (saveId !== undefined && !target && !createsReservedQuickSlot) return
        const sequence = requestSequence
        loadingId = saveId ?? '#new'
        error = ''
        try {
            if (target && !await alertConfirm(`이 슬롯에 현재 채팅을 덮어쓸까요? 기존 저장 내용은 교체됩니다.\n${slotLabel(target)}`)) return
            if (sequence !== requestSequence || !open) return
            const saved = options !== undefined
                ? await onSave(saveId, target ? overwrite : false, options)
                : await onSave(saveId, target ? overwrite : false)
            if (sequence !== requestSequence) return
            const nextSlots = [
                ...slots.filter((slot) => slot.saveId !== saved.saveId),
                saved,
            ]
            slots = saved.isMainPath
                ? syncMainPathInSlots(nextSlots, saved.saveId)
                : nextSlots
            selectedId = saved.saveId
            ++previewSequence
            previewLoadingId = ''
            delete previewCache[saved.saveId]
            previewCache = { ...previewCache }
            void ensurePreview(saved.saveId)
        } catch (cause) {
            if (sequence === requestSequence) error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            loadingId = ''
        }
    }

    async function renameSlot(target: MemorySaveSlotSummary): Promise<void> {
        if (classifyMemorySaveId(target.saveId).kind !== 'manual' || loadingId) return
        const sequence = requestSequence
        loadingId = target.saveId
        try {
            const name = await alertInput('저장된 파일 이름 변경', [], explicitNodeName(target, currentChatName) || target.sourceChatName)
            if (!name?.trim() || sequence !== requestSequence || !open) return
            const renamed = await renameMemorySaveSlot({ characterId, saveId: target.saveId, name, fetchImpl: fetch, createAuth: () => forageStorage.createAuth() })
            if (sequence !== requestSequence) return
            slots = slots.map((slot) => slot.saveId === renamed.saveId ? renamed : slot)
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            loadingId = ''
        }
    }

    async function deleteSelected(): Promise<void> {
        if (loadingId) return
        const targets = deleteTargetIds
            .map((saveId) => slots.find((slot) => slot.saveId === saveId))
            .filter((slot): slot is MemorySaveSlotSummary => Boolean(slot) && classifyMemorySaveId(slot!.saveId).kind === 'manual')
        if (targets.length === 0) return
        const sequence = requestSequence
        loadingId = '#delete'
        error = ''
        const deleted = new Set<string>()
        const slotsBeforeDelete = slots
        try {
            const names = targets.slice(0, 8).map(slotLabel).join('\n') + (targets.length > 8 ? `\n외 ${targets.length - 8}개` : '')
            const question = targets.length > 1 ? `저장된 파일 ${targets.length}개를 삭제할까요?` : '저장된 파일을 삭제할까요?'
            if (!await alertConfirm(`${question}\n${names}`)) return
            if (sequence !== requestSequence || !open) return
            for (const target of targets) {
                await deleteMemorySaveSlot({ characterId, saveId: target.saveId, fetchImpl: fetch, createAuth: () => forageStorage.createAuth() })
                if (sequence !== requestSequence) return
                deleted.add(target.saveId)
            }
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            if (deleted.size > 0 && sequence === requestSequence) {
                slots = slots.filter((slot) => !deleted.has(slot.saveId))
                for (const saveId of deleted) delete previewCache[saveId]
                previewCache = { ...previewCache }
                const activeUpdate = resolveActiveSaveAfterDeletion({
                    activeSaveId,
                    deletedIds: deleted,
                    slotsBeforeDelete,
                })
                if (activeUpdate.changed) {
                    onActiveSaveInvalidated?.(activeUpdate.nextActiveSaveId)
                }
                checkedIds = checkedIds.filter((saveId) => !deleted.has(saveId))
                if (deleted.has(selectedId)) {
                    selectedId = checkedIds[0] ?? firstSelectedId(slots)
                    if (selectedId) void ensurePreview(selectedId)
                }
            }
            loadingId = ''
        }
    }

    async function loadAutosaveFromTree(saveId: string): Promise<void> {
        if (loadingId) return
        const sequence = requestSequence
        error = ''
        try {
            if (shouldConfirmMemorySaveLoad(currentLatestMessageId, slots) && !await alertConfirm(
                '저장하지 않은 채팅은 사라집니다. 불러올까요?',
                { tier: 'top' },
            )) return
            if (sequence !== requestSequence || !open) return
            loadingId = saveId
            await onLoad(saveId, false)
        } catch (cause) {
            error = cause instanceof Error ? cause.message : String(cause)
        } finally {
            loadingId = ''
        }
    }

    function savedAt(value: string): string { return new Date(value).toLocaleString() }
    function shortSavedAt(value: string): string {
        const date = new Date(value)
        if (Number.isNaN(date.getTime())) return ''
        const now = new Date()
        const time = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
        const sameDay = date.getFullYear() === now.getFullYear()
            && date.getMonth() === now.getMonth()
            && date.getDate() === now.getDate()
        return sameDay ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`
    }
    function setPreviewShare(value: number): void { previewShare = Math.min(60, Math.max(25, Math.round(value))) }
    function startPreviewResize(event: PointerEvent): void {
        if (!workspaceElement || event.button !== 0) return
        event.preventDefault()
        const bounds = workspaceElement.getBoundingClientRect()
        const update = (clientY: number) => { if (bounds.height > 0) setPreviewShare((bounds.bottom - clientY) / bounds.height * 100) }
        const move = (next: PointerEvent) => update(next.clientY)
        const end = () => {
            document.removeEventListener('pointermove', move)
            document.removeEventListener('pointerup', end)
            document.removeEventListener('pointercancel', end)
            if (stopActiveDialogDrag === end) stopActiveDialogDrag = null
        }
        update(event.clientY)
        stopActiveDialogDrag?.()
        stopActiveDialogDrag = end
        document.addEventListener('pointermove', move)
        document.addEventListener('pointerup', end)
        document.addEventListener('pointercancel', end)
    }
    function resizePreviewByKeyboard(event: KeyboardEvent): void {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        setPreviewShare(previewShare + (event.key === 'ArrowUp' ? 5 : -5))
    }

    $effect(() => {
        if (open) {
            activeView = storyTreeEnabled ? 'tree' : 'list'
        }
    })

    $effect(() => {
        if (open && characterId && currentChatId) void refresh()
        return () => { ++requestSequence; ++previewSequence }
    })
</script>

{#snippet slotCard(slot: MemorySaveSlotSummary, kind: 'auto' | 'quick' | 'manual')}
    <li data-save-slot-kind={kind} data-save-id={slot.saveId} class:save-slot--selected={isMarked(slot.saveId)} class="save-slot">
        <button type="button" class="save-slot__select risu-button-lift" aria-pressed={isMarked(slot.saveId)} onclick={(event) => selectSlot(slot.saveId, event)}>
            <strong>{slotLabel(slot)}</strong>
            <span class="save-slot__turn">
                TURN {slot.turnCount}
                {#if storyTreeEnabled && slot.nodeTag}
                    <em class="save-slot__tag">{STORY_NODE_TAG_LABELS[slot.nodeTag]}</em>
                {/if}
                {#if storyTreeEnabled && activeSaveId === slot.saveId}
                    <em class="save-slot__tag save-slot__tag--head">HEAD</em>
                {/if}
            </span>
            <span class="save-slot__time"><Clock3Icon size={12} />{savedAt(slot.createdAt)}</span>
        </button>
        {#if kind === 'manual'}
            <ShButton data-save-file-rename variant="ghost" className="save-slot__rename" size="icon-xs" aria-label={`${slotLabel(slot)} 이름 변경`} title="파일 이름 변경" disabled={Boolean(loadingId)} onclick={(event) => { event.stopPropagation(); selectSlot(slot.saveId); void renameSlot(slot) }}><PencilIcon size={15} /></ShButton>
        {/if}
        <ShButton data-save-file-load={mode === 'load' ? true : undefined} data-save-file-overwrite={mode === 'save' ? true : undefined} className="save-slot__action" size="icon-sm" aria-label={`${slotLabel(slot)} ${mode === 'save' ? '덮어쓰기' : '불러오기'}`} title={mode === 'save' ? '현재 채팅으로 덮어쓰기' : '선택한 저장 파일 불러오기'} disabled={Boolean(loadingId) || (mode === 'save' && !onSave)} onclick={(event) => { event.stopPropagation(); if (mode === 'save') void save(slot.saveId); else void load(slot.saveId) }}>
            {#if loadingId === slot.saveId}<LoaderCircleIcon size={20} class="animate-spin" />{:else if mode === 'save'}<SaveIcon size={18} />{:else}<SolarAssetIcon src={loadIcon} name="undo-left-square-bold" size={22} />{/if}
        </ShButton>
    </li>
{/snippet}

<ShDialog {open} onOpenChange={onOpenChange} size="xl" tier="base" contentClass={`save-slot-dialog${showingTree ? ' save-slot-dialog--story-tree' : ''}${dialogMaximized ? ' save-slot-dialog--maximized' : ''}`} bodyClass="save-slot-dialog__body" ariaLabel={storyTreeEnabled ? '스토리 트리 및 채팅 저장' : '채팅 저장 및 불러오기'}>
    {#snippet headerActions()}
        <div class="save-dialog-header">
            <div class="save-dialog-header__left">
                <div data-story-tree-view-switcher role="group" aria-label="목록 및 트리 전환" class="save-dialog-header__modes">
                    <ShButton data-story-view="list" size="sm" variant={activeView === 'list' ? 'primary' : 'outline'} aria-pressed={activeView === 'list'} disabled={Boolean(loadingId)} onclick={() => { activeView = 'list' }}><ListIcon size={14} />목록</ShButton>
                    <ShButton data-story-view="tree" size="sm" variant={activeView === 'tree' ? 'primary' : 'outline'} aria-pressed={activeView === 'tree'} disabled={Boolean(loadingId)} onclick={() => { activeView = 'tree' }}><GitBranchIcon size={14} />트리</ShButton>
                </div>
                {#if activeView === 'list'}
                    <div data-save-mode-switcher role="group" aria-label="저장 및 불러오기 전환" class="save-dialog-header__modes">
                        <ShButton data-save-mode="save" size="sm" variant={mode === 'save' ? 'primary' : 'outline'} aria-pressed={mode === 'save'} disabled={Boolean(loadingId) || !onSave} onclick={() => { mode = 'save' }}>저장하기</ShButton>
                        <ShButton data-save-mode="load" size="sm" variant={mode === 'load' ? 'primary' : 'outline'} aria-pressed={mode === 'load'} disabled={Boolean(loadingId)} onclick={() => { mode = 'load' }}>불러오기</ShButton>
                    </div>
                {/if}
            </div>
            <div class="save-dialog-header__right">
                <button
                    type="button"
                    data-save-dialog-maximize
                    class="dialog-size-btn"
                    aria-label={dialogMaximized ? '창 크기 복원' : '창 최대화'}
                    title={dialogMaximized ? '창 크기 복원' : '창 최대화'}
                    onclick={() => {
                        dialogMaximized = !dialogMaximized
                        if (dialogMaximized) customDialogSize = null
                    }}
                >
                    {#if dialogMaximized}<Minimize2Icon size={14} />{:else}<Maximize2Icon size={14} />{/if}
                </button>
                <strong data-save-dialog-context>{characterName || characterId}<span>/</span>{currentChatName || currentChatId}</strong>
            </div>
        </div>
    {/snippet}

    <div class="save-ledger">
        {#if error}<p class="save-ledger__error">{error}</p>{/if}
        {#if loading && slots.length === 0}
            <div class="save-ledger__empty"><LoaderCircleIcon size={20} class="animate-spin" />저장된 파일을 읽는 중…</div>
        {:else if showingTree}
            <div class="story-tree-workspace" data-story-tree-workspace>
                <section class="tree-autosave-bar" data-story-tree-autosave-bar aria-label="자동저장">
                    <div class="tree-autosave-bar__head">
                        <div class="tree-autosave-bar__label">
                            <Clock3Icon size={12} />
                            <span>AUTOSAVE</span>
                        </div>
                        <span class="tree-autosave-bar__count">{treeAutosaveSlots.length}</span>
                    </div>
                    {#if treeAutosaveSlots.length === 0}
                        <div class="tree-autosave-bar__empty">자동저장 대기 중</div>
                    {:else}
                        <ol class="tree-autosave-bar__list" data-story-tree-autosave-list>
                            {#each treeAutosaveSlots as slot (slot.saveId)}
                                {@const isSelected = selectedId === slot.saveId}
                                <li
                                    class="tree-autosave-chip"
                                    class:tree-autosave-chip--selected={isSelected}
                                    data-story-tree-autosave-slot={slot.saveId}
                                >
                                    <button
                                        type="button"
                                        class="tree-autosave-chip__select"
                                        aria-pressed={isSelected}
                                        title={`${slotLabel(slot)} (${slot.turnCount}턴, ${savedAt(slot.createdAt)}) — 클릭: 미리보기 / 더블클릭: 불러오기`}
                                        disabled={Boolean(loadingId)}
                                        onclick={() => {
                                            if (isSelected) selectedId = ''
                                            else selectSlot(slot.saveId)
                                        }}
                                        ondblclick={() => void loadAutosaveFromTree(slot.saveId)}
                                    >
                                        <strong>{slotLabel(slot)}</strong>
                                        <span class="tree-autosave-chip__turn">T{slot.turnCount}</span>
                                        <span class="tree-autosave-chip__time">{shortSavedAt(slot.createdAt)}</span>
                                    </button>
                                    <button
                                        type="button"
                                        class="tree-autosave-chip__load"
                                        data-story-tree-autosave-load={slot.saveId}
                                        aria-label={`${slotLabel(slot)} 불러오기`}
                                        title={`${slotLabel(slot)} 불러오기`}
                                        disabled={Boolean(loadingId)}
                                        onclick={() => void loadAutosaveFromTree(slot.saveId)}
                                    >
                                        {#if loadingId === slot.saveId}
                                            <LoaderCircleIcon size={13} class="animate-spin" />
                                        {:else}
                                            <SolarAssetIcon src={loadIcon} name="undo-left-square-bold" size={14} />
                                        {/if}
                                    </button>
                                </li>
                            {/each}
                        </ol>
                    {/if}
                </section>
                {#if selectedAutosaveSlot}
                    <div class="tree-autosave-preview" data-story-tree-autosave-preview>
                        <div class="tree-autosave-preview__meta">
                            <strong>{slotLabel(selectedAutosaveSlot)}</strong>
                            <span>{selectedAutosaveSlot.turnCount}턴</span>
                            <span class="tree-autosave-preview__time">{savedAt(selectedAutosaveSlot.createdAt)}</span>
                        </div>
                        <div class="tree-autosave-preview__body">
                            {#if previewLoadingId === selectedAutosaveSlot.saveId}
                                <span class="tree-autosave-preview__empty"><LoaderCircleIcon size={12} class="animate-spin" />미리보기 읽는 중…</span>
                            {:else if selectedPreview.length === 0}
                                <span class="tree-autosave-preview__empty">표시할 최근 대화가 없습니다.</span>
                            {:else}
                                {@const lastMessage = selectedPreview[selectedPreview.length - 1]}
                                <span class="tree-autosave-preview__role">{lastMessage.role === 'user' ? 'USER' : 'CHAR'}</span>
                                <p class="tree-autosave-preview__text">{lastMessage.data}</p>
                            {/if}
                        </div>
                        <div class="tree-autosave-preview__actions">
                            <ShButton
                                data-story-tree-autosave-preview-load
                                size="xs"
                                variant="primary"
                                disabled={Boolean(loadingId)}
                                onclick={() => void loadAutosaveFromTree(selectedAutosaveSlot.saveId)}
                            >
                                {#if loadingId === selectedAutosaveSlot.saveId}<LoaderCircleIcon size={12} class="animate-spin" />{/if}불러오기
                            </ShButton>
                            <button
                                type="button"
                                class="tree-autosave-preview__close"
                                aria-label="자동저장 미리보기 닫기"
                                onclick={() => { selectedId = '' }}
                            >
                                <XIcon size={13} />
                            </button>
                        </div>
                    </div>
                {/if}
                <div class="story-tree-workspace__canvas">
                    <RisuBardStoryTreeCanvas
                    {slots}
                    {selectedId}
                    activeSaveId={effectiveActiveSaveId}
                    hasUnsavedProgress={effectiveHasUnsavedProgress}
                    showLiveNode={effectiveShowLiveNode}
                    {liveNodeIsEphemeral}
                    {liveTurnCount}
                    {currentChatName}
                    previewMessages={selectedPreview}
                    previewLoading={previewLoadingId === selectedId}
                    busy={Boolean(loadingId)}
                    onSelect={(saveId) => {
                        if (saveId === STORY_TREE_LIVE_NODE_ID) {
                            selectedId = STORY_TREE_LIVE_NODE_ID
                        } else {
                            selectSlot(saveId)
                        }
                    }}
                    onClearSelection={() => { selectedId = '' }}
                    onSaveLive={onSave ? () => void saveNewTreeCheckpoint() : undefined}
                    onSaveUnderNode={onSave ? (parentSaveId) => void saveTreeCheckpointUnderParent(parentSaveId) : undefined}
                    onSwitch={(saveId) => void switchTreeNode(saveId, false)}
                    onDetach={(saveId) => void switchTreeNode(saveId, true)}
                    onOverwrite={(saveId) => void save(saveId, true)}
                    onUpdateMeta={updateTreeNodeMeta}
                    onDeleteNode={(saveId, deleteMode) => void deleteTreeNode(saveId, deleteMode)}
                    onDeleteManyNodes={deleteManyTreeNodes}
                />
                </div>
            </div>
        {:else}
            <div data-save-file-workspace class="save-workspace" style={workspaceStyle} bind:this={workspaceElement}>
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div data-save-file-browser class="slot-browser" class:slot-browser--marquee={marquee} bind:this={browserElement} onpointerdown={startMarquee} onclickcapture={consumeMarqueeClick} onkeydown={deleteByKeyboard}>
                    {#if marquee}<div data-save-marquee class="slot-marquee" style={`left:${marquee.left}px;top:${marquee.top}px;width:${marquee.width}px;height:${marquee.height}px;`}></div>{/if}
                    <section class="slot-section slot-section--auto" aria-labelledby="autosave-heading">
                        <div class="slot-section__head"><strong id="autosave-heading">AUTOSAVE</strong><span>{autosaveSlots.length}</span></div>
                        <ol data-autosave-strip class="autosave-strip">
                            {#if autosaveSlots.length === 0}
                                <li class="save-slot save-slot--empty"><span>자동저장 대기 중</span></li>
                            {:else}
                                {#each autosaveSlots as slot (slot.saveId)}{@render slotCard(slot, 'auto')}{/each}
                            {/if}
                        </ol>
                    </section>

                    <section class="slot-section slot-section--manual" aria-labelledby="manual-save-heading">
                        <div class="slot-section__head">
                            <strong id="manual-save-heading">SAVE FILES</strong>
                            <div data-save-file-toolbar class="save-ledger__toolbar">
                                {#if mode === 'save'}
                                    <ShButton data-save-file-new variant="primary" size="sm" disabled={loading || Boolean(loadingId) || !onSave} onclick={() => void save()}>
                                        {#if loadingId === '#new'}<LoaderCircleIcon size={16} class="animate-spin" />{:else}<PlusIcon size={16} />{/if}새 슬롯
                                    </ShButton>
                                {/if}
                                {#if mode === 'load'}
                                    <CheckInput bind:check={loadAsNewChat} name="새 챗으로 불러오기" margin={false} className="save-load-new-chat" />
                                    <span class="save-ledger__divider"></span>
                                {/if}
                                {#if checkedIds.length > 1}<span data-save-file-checked-count class="save-ledger__count">{checkedIds.length}개 선택</span>{/if}
                                <ShButton data-save-file-delete variant="destructive" size="icon-sm" aria-label={deleteLabel} title={`${deleteLabel} (Delete)`} disabled={deleteTargetIds.length === 0 || Boolean(loadingId)} onclick={() => void deleteSelected()}>{#if loadingId === '#delete'}<LoaderCircleIcon size={16} class="animate-spin" />{:else}<Trash2Icon size={16} />{/if}</ShButton>
                                <span class="save-ledger__divider"></span>
                                <ShButton data-save-file-sort variant="ghost" size="icon-sm" aria-label={sortAscending ? '새 파일을 위로 정렬' : '오래된 파일을 위로 정렬'} title={sortAscending ? '현재: 오래된 파일부터' : '현재: 새 파일부터'} onclick={() => { sortAscending = !sortAscending }}>{#if sortAscending}<ArrowUpIcon size={16} />{:else}<ArrowDownIcon size={16} />{/if}</ShButton>
                            </div>
                        </div>
                        <ol data-save-file-grid class="manual-grid">
                            {#if quickSlot}
                                {@render slotCard(quickSlot, 'quick')}
                            {:else}
                                <li data-save-slot-kind="quick" class="save-slot save-slot--quick-empty">
                                    <button type="button" class="save-slot__select" disabled={mode === 'load' || !onSave || Boolean(loadingId)} onclick={() => void save(reservedQuickId, false)}>
                                        <strong>QUICKSAVE</strong><ZapIcon size={22} /><span>{mode === 'save' ? '클릭하여 생성' : '저장된 파일 없음'}</span>
                                    </button>
                                </li>
                            {/if}
                            {#each manualSlots as slot (slot.saveId)}{@render slotCard(slot, 'manual')}{/each}
                        </ol>
                    </section>
                </div>

                <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
                <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
                <div data-preview-resize-handle class="preview-resize-handle" role="separator" tabindex="0" aria-label="저장 파일 목록과 프리뷰 영역 크기 조절" aria-orientation="horizontal" aria-valuemin="25" aria-valuemax="60" aria-valuenow={previewShare} onpointerdown={startPreviewResize} onkeydown={resizePreviewByKeyboard}><span></span></div>

                <aside data-save-file-preview class="save-preview">
                    <div class="save-preview__head">{#if selectedSlot}<strong>'{slotLabel(selectedSlot)}' 최근 대화</strong>{/if}</div>
                    <div class="save-preview__body">
                        {#if previewLoadingId === selectedId}
                            <div class="save-preview__empty"><LoaderCircleIcon size={18} class="animate-spin" />프리뷰 읽는 중…</div>
                        {:else if selectedPreview.length === 0}
                            <div class="save-preview__empty">표시할 최근 대화가 없습니다.</div>
                        {:else}
                            {#each selectedPreview as message}
                                <article class:save-preview__message--user={message.role === 'user'} class="save-preview__message"><span>{message.role === 'user' ? 'USER' : 'CHARACTER'}</span><p>{message.data}</p></article>
                            {/each}
                        {/if}
                    </div>
                </aside>
            </div>
        {/if}
    </div>
    {#if !dialogMaximized}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
            data-save-dialog-resize-handle
            class="dialog-resize-grip"
            title="드래그하여 창 크기 조절"
            onpointerdown={startDialogResize}
        ></div>
    {/if}
</ShDialog>

<ShDialog
    open={Boolean(pendingDeleteConfirm)}
    onOpenChange={(nextOpen) => { if (!nextOpen) finishDeleteConfirm('cancel') }}
    size="sm"
    tier="top"
    contentClass="story-delete-confirm-dialog"
    ariaLabel="노드 삭제 확인"
>
    {#if pendingDeleteConfirm}
        <div class="delete-confirm" data-story-delete-confirm-dialog>
            <strong class="delete-confirm__title">노드 삭제 확인</strong>
            <p class="delete-confirm__message">{pendingDeleteConfirm.message}</p>
            <label class="delete-confirm__checkbox">
                <input
                    type="checkbox"
                    data-story-delete-dont-ask
                    bind:checked={dontAskDeleteAgain}
                />
                <span>앞으로 묻지 않기 <em>(RisuBard 공통 설정에서 다시 켤 수 있습니다)</em></span>
            </label>
            <div class="delete-confirm__actions">
                <ShButton variant="outline" size="sm" onclick={() => finishDeleteConfirm('cancel')}>취소</ShButton>
                <ShButton
                    data-story-delete-confirm-submit
                    variant={pendingDeleteConfirm.primaryVariant}
                    size="sm"
                    onclick={() => finishDeleteConfirm(pendingDeleteConfirm.primaryChoice)}
                >
                    {pendingDeleteConfirm.primaryLabel}
                </ShButton>
                {#if pendingDeleteConfirm.subtreeLabel}
                    <ShButton
                        data-story-delete-confirm-subtree
                        variant="destructive"
                        size="sm"
                        onclick={() => finishDeleteConfirm('subtree')}
                    >
                        {pendingDeleteConfirm.subtreeLabel}
                    </ShButton>
                {/if}
            </div>
        </div>
    {/if}
</ShDialog>

<style>
    :global(.save-slot-dialog) { position: fixed; width: min(70.4rem, calc(100vw - 2rem)); max-width: calc(100vw - 1rem); min-width: min(36rem, calc(100vw - 2rem)); height: 91vh; max-height: calc(100vh - 1rem); overflow: hidden; background: var(--color-darkbg); }
    :global(.save-slot-dialog--story-tree) { width: min(86rem, calc(100vw - 2rem)); height: 92vh; }
    :global(.save-slot-dialog--maximized) { width: calc(100vw - 1rem) !important; height: calc(100vh - 1rem) !important; max-height: calc(100vh - 1rem) !important; }
    :global(.story-delete-confirm-dialog) { background: var(--color-darkbg); }
    .delete-confirm { display: flex; flex-direction: column; gap: .75rem; }
    .delete-confirm__title { color: var(--color-textcolor); font-size: .95rem; font-weight: 700; }
    .delete-confirm__message { margin: 0; color: var(--color-textcolor); font-size: .78rem; line-height: 1.5; white-space: pre-wrap; }
    .delete-confirm__checkbox { display: flex; align-items: flex-start; gap: .45rem; color: var(--color-textcolor); font-size: .74rem; cursor: pointer; }
    .delete-confirm__checkbox input { margin-top: .16rem; accent-color: var(--color-primary); }
    .delete-confirm__checkbox em { display: block; font-style: normal; color: var(--color-textcolor2); font-size: .66rem; margin-top: .1rem; }
    .delete-confirm__actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .45rem; margin-top: .25rem; }
    :global(.save-slot-dialog__body) { position: relative; flex: 1; min-height: 0; }
    .dialog-size-btn { display: grid; width: 1.75rem; height: 1.75rem; place-items: center; border: 1px solid var(--color-darkborderc); border-radius: 999px; background: var(--color-bgcolor); color: var(--color-textcolor2); }
    .dialog-size-btn:hover { border-color: var(--color-borderc); color: var(--color-textcolor); }
    .dialog-resize-grip { position: absolute; right: 0; bottom: 0; z-index: 30; width: 1.1rem; height: 1.1rem; cursor: nwse-resize; touch-action: none; background: linear-gradient(135deg, transparent 50%, var(--color-borderc) 50%, var(--color-borderc) 62%, transparent 62%, transparent 74%, var(--color-borderc) 74%, var(--color-borderc) 86%, transparent 86%); opacity: .65; }
    .dialog-resize-grip:hover { opacity: 1; }
    .save-dialog-header { display: flex; min-width: 0; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
    .save-dialog-header__left, .save-dialog-header__right { display: flex; min-width: 0; align-items: center; gap: .5rem; flex-wrap: wrap; }
    .save-dialog-header__modes { display: flex; gap: .4rem; }
    .save-dialog-header__right > strong { display: flex; min-width: 0; align-items: center; gap: .4rem; overflow: hidden; color: var(--color-textcolor); font-size: 1rem; line-height: 1.25; white-space: nowrap; text-overflow: ellipsis; }
    .save-dialog-header__right > strong span { color: var(--color-textcolor2); font-weight: 400; }
    .story-tree-workspace { position: relative; display: flex; flex: 1; flex-direction: column; gap: .45rem; min-height: 0; min-width: 0; }
    .story-tree-workspace__canvas { position: relative; display: flex; flex: 1; min-height: 0; min-width: 0; }
    .tree-autosave-bar { display: flex; flex-direction: column; gap: .38rem; padding: .45rem .6rem; border: 1px solid var(--color-darkborderc); border-radius: var(--risu-radius-lg); background: color-mix(in srgb, var(--color-darkbg) 88%, var(--color-selected) 12%); }
    .tree-autosave-bar__head { display: flex; align-items: center; justify-content: space-between; gap: .5rem; min-height: 1rem; }
    .tree-autosave-bar__label { display: inline-flex; align-items: center; gap: .32rem; flex-shrink: 0; color: var(--color-textcolor2); font: 700 .66rem ui-monospace, monospace; letter-spacing: .11em; }
    .tree-autosave-bar__count { color: var(--color-textcolor2); font: 600 .64rem ui-monospace, monospace; font-variant-numeric: tabular-nums; }
    .tree-autosave-bar__empty { display: flex; align-items: center; justify-content: center; min-height: 4.35rem; border: 1px dashed var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * .85); color: var(--color-textcolor2); font-size: .72rem; }
    .tree-autosave-bar__list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 12.25rem), 1fr)); align-content: start; gap: .38rem; min-height: 4.35rem; max-height: 6.75rem; margin: 0; padding: 0 .15rem 0 0; list-style: none; overflow-y: auto; overflow-x: hidden; scrollbar-color: var(--color-borderc) transparent; scrollbar-width: thin; }
    .tree-autosave-chip { display: flex; min-width: 0; min-height: 1.95rem; align-items: stretch; overflow: hidden; border: 1px solid var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * .85); background: var(--color-darkbg); transition: border-color 140ms ease, background 140ms ease; }
    .tree-autosave-chip:hover, .tree-autosave-chip:focus-within { border-color: var(--color-borderc); }
    .tree-autosave-chip--selected { border-color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 18%, var(--color-darkbg)); }
    .tree-autosave-chip__select { display: flex; flex: 1; min-width: 0; align-items: center; gap: .38rem; padding: .28rem .5rem; color: var(--color-textcolor); font-size: .71rem; line-height: 1.2; white-space: nowrap; }
    .tree-autosave-chip__select strong { flex-shrink: 0; font: 700 .71rem ui-monospace, monospace; font-variant-numeric: tabular-nums; letter-spacing: .02em; }
    .tree-autosave-chip__turn { flex-shrink: 0; color: var(--color-primary); font: 700 .67rem ui-monospace, monospace; font-variant-numeric: tabular-nums; }
    .tree-autosave-chip__time { margin-left: auto; overflow: hidden; color: var(--color-textcolor2); font-size: .65rem; font-variant-numeric: tabular-nums; text-overflow: ellipsis; }
    .tree-autosave-chip__load { display: inline-flex; flex-shrink: 0; align-items: center; justify-content: center; width: 1.85rem; border-left: 1px solid var(--color-darkborderc); color: var(--color-textcolor2); transition: background 120ms ease, color 120ms ease; }
    .tree-autosave-chip__load:hover:not(:disabled), .tree-autosave-chip__load:focus-visible:not(:disabled) { background: color-mix(in srgb, var(--color-primary) 22%, transparent); color: var(--color-primary); }
    .tree-autosave-chip__select:disabled, .tree-autosave-chip__load:disabled { opacity: .55; cursor: not-allowed; }
    .tree-autosave-preview { display: flex; align-items: center; gap: .6rem; padding: .35rem .55rem; border: 1px solid color-mix(in srgb, var(--color-primary) 42%, var(--color-darkborderc)); border-radius: var(--risu-radius-lg); background: color-mix(in srgb, var(--color-darkbg) 86%, var(--color-primary) 14%); font-size: .72rem; }
    .tree-autosave-preview__meta { display: inline-flex; align-items: center; gap: .38rem; flex-shrink: 0; color: var(--color-textcolor2); font-size: .66rem; }
    .tree-autosave-preview__meta strong { color: var(--color-textcolor); font: 700 .7rem ui-monospace, monospace; }
    .tree-autosave-preview__time { display: none; }
    @media (min-width: 900px) { .tree-autosave-preview__time { display: inline; } }
    .tree-autosave-preview__body { display: flex; flex: 1; min-width: 0; align-items: center; gap: .38rem; }
    .tree-autosave-preview__role { flex-shrink: 0; padding: .04rem .28rem; border-radius: 999px; background: var(--color-darkbg); color: var(--color-textcolor2); font: 700 .58rem ui-monospace, monospace; letter-spacing: .06em; }
    .tree-autosave-preview__text { margin: 0; min-width: 0; overflow: hidden; color: var(--color-textcolor); text-overflow: ellipsis; white-space: nowrap; }
    .tree-autosave-preview__empty { display: inline-flex; align-items: center; gap: .3rem; color: var(--color-textcolor2); font-size: .68rem; }
    .tree-autosave-preview__actions { display: inline-flex; flex-shrink: 0; align-items: center; gap: .3rem; }
    .tree-autosave-preview__close { display: grid; width: 1.5rem; height: 1.5rem; place-items: center; border-radius: 999px; color: var(--color-textcolor2); }
    .tree-autosave-preview__close:hover, .tree-autosave-preview__close:focus-visible { background: color-mix(in srgb, var(--color-textcolor) 12%, transparent); color: var(--color-textcolor); }
    .save-slot__tag { display: inline-block; margin-left: .28rem; padding: .04rem .3rem; border-radius: 999px; background: color-mix(in srgb, var(--color-selected) 60%, var(--color-darkbg)); color: var(--color-textcolor); font-style: normal; font-size: .56rem; vertical-align: middle; }
    .save-slot__tag--head { background: color-mix(in srgb, var(--color-primary) 26%, var(--color-darkbg)); color: var(--color-primary); }
    .save-ledger { display: flex; height: 100%; min-height: 0; flex-direction: column; padding-top: .75rem; border-top: 1px solid var(--color-darkborderc); }
    .save-ledger__error { margin: 0 0 .5rem; color: var(--color-danger); font-size: .76rem; }
    .save-ledger__empty, .save-preview__empty { display: flex; min-height: 8rem; align-items: center; justify-content: center; gap: .45rem; color: var(--color-textcolor2); font-size: .78rem; }
    .save-ledger__empty { flex: 1; border: 1px dashed var(--color-darkborderc); border-radius: var(--risu-radius-lg); }
    .save-workspace { display: grid; flex: 1; min-height: 0; }
    .slot-browser--marquee { user-select: none; }
    .slot-marquee { position: absolute; z-index: 3; pointer-events: none; border: 1px solid var(--color-primary); border-radius: var(--risu-radius-sm); background: color-mix(in srgb, var(--color-primary) 16%, transparent); }
    .save-ledger__count { margin-right: .3rem; color: var(--color-textcolor2); font-size: .72rem; white-space: nowrap; }
    .slot-browser { position: relative; min-height: 0; overflow-y: auto; padding-right: .35rem; scrollbar-color: var(--color-borderc) transparent; scrollbar-width: thin; }
    .slot-section + .slot-section { margin-top: .85rem; padding-top: .8rem; border-top: 1px solid var(--color-darkborderc); }
    .slot-section__head, .save-ledger__toolbar, .save-preview__head { display: flex; align-items: center; }
    .slot-section__head { min-height: 2rem; justify-content: space-between; gap: .75rem; margin-bottom: .45rem; }
    .slot-section__head > strong { color: var(--color-textcolor2); font: 700 .68rem ui-monospace, monospace; letter-spacing: .13em; }
    .slot-section__head > span { color: var(--color-textcolor2); font-size: .65rem; }
    .save-ledger__toolbar { flex-wrap: wrap; gap: .2rem; margin-left: auto; }
    :global(.save-load-new-chat) { margin-right: .2rem; font-size: .75rem; white-space: nowrap; }
    .save-ledger__divider { width: 1px; height: 1.1rem; margin: 0 .2rem; background: var(--color-darkborderc); }
    .autosave-strip, .manual-grid { margin: 0; padding: 0; list-style: none; }
    .autosave-strip { display: grid; grid-auto-columns: minmax(7rem, 1fr); grid-auto-flow: column; gap: .55rem; overflow-x: auto; padding-bottom: .25rem; scrollbar-width: thin; }
    .manual-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(8.5rem, 9.25rem)); align-content: start; justify-content: start; gap: .55rem; }
    .save-slot { position: relative; display: grid; aspect-ratio: 1; min-width: 0; overflow: hidden; border: 1px solid var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * 1.2); background: color-mix(in srgb, var(--color-darkbg) 82%, var(--color-selected) 18%); transition: border-color 140ms ease, box-shadow 140ms ease, background 140ms ease; }
    .autosave-strip .save-slot { width: min(8.6rem, 18vw); }
    .save-slot:hover, .save-slot:focus-within { border-color: var(--color-borderc); box-shadow: var(--risu-shadow-floating, 0 .45rem 1.25rem color-mix(in srgb, var(--color-shadow) 18%, transparent)); }
    .save-slot--selected { border-color: var(--color-primary); background: color-mix(in srgb, var(--color-primary) 25%, var(--color-darkbg)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-primary) 45%, transparent); }
    .save-slot__select { display: flex; min-width: 0; flex-direction: column; align-items: flex-start; justify-content: flex-start; gap: .3rem; padding: .65rem; text-align: left; }
    .save-slot__select strong { box-sizing: border-box; width: 100%; overflow: hidden; padding-right: 1.8rem; color: var(--color-textcolor); font: 750 .9rem ui-monospace, monospace; letter-spacing: .025em; line-height: 1.25; text-overflow: ellipsis; white-space: nowrap; }
    .save-slot__turn { margin-top: .35rem; color: var(--color-primary); font: 750 .8rem ui-monospace, monospace; }
    .save-slot__time { display: flex; align-items: center; gap: .2rem; margin-top: auto; padding-right: 2rem; color: var(--color-textcolor2); font-size: .62rem; line-height: 1.25; }
    :global(.save-slot__rename) { position: absolute; z-index: 1; top: .3rem; right: .3rem; width: 1.7rem; height: 1.7rem; border-radius: calc(var(--risu-radius-lg) * 0.76); color: var(--color-textcolor2); opacity: .78; }
    :global(.save-slot__rename:hover), :global(.save-slot__rename:focus-visible) { color: var(--color-textcolor); opacity: 1; }
    :global(.save-slot__action) { position: absolute; right: .38rem; bottom: .38rem; width: 2rem; height: 2rem; border-radius: calc(var(--risu-radius-lg) * 0.8); }
    .save-slot--empty, .save-slot--quick-empty { border-style: dashed; background: transparent; }
    .save-slot--empty { place-items: center; color: var(--color-textcolor2); font-size: .7rem; }
    .save-slot--quick-empty .save-slot__select { align-items: center; justify-content: center; color: var(--color-textcolor2); text-align: center; }
    .save-slot--quick-empty .save-slot__select:disabled { opacity: .6; }
    .save-slot--quick-empty .save-slot__select span { font-size: .64rem; }
    .preview-resize-handle { display: grid; width: 100%; height: .75rem; place-items: center; padding: 0; border: 0; background: transparent; cursor: row-resize; touch-action: none; }
    .preview-resize-handle span { width: 4rem; height: .2rem; border-radius: 999px; background: var(--color-darkborderc); transition: width 120ms ease, background 120ms ease; }
    .preview-resize-handle:hover span, .preview-resize-handle:focus-visible span { width: 5.5rem; background: var(--color-borderc); }
    .save-preview { display: flex; min-width: 0; min-height: 0; flex-direction: column; overflow: hidden; border: 1px solid var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * 1.1); background: color-mix(in srgb, var(--color-darkbg) 90%, var(--color-selected) 10%); }
    .save-preview__head { min-height: 2.25rem; padding: .55rem .75rem; border-bottom: 1px solid var(--color-darkborderc); }
    .save-preview__head strong { overflow: hidden; color: var(--color-textcolor); font-size: .75rem; letter-spacing: .05em; text-overflow: ellipsis; white-space: nowrap; }
    .save-preview__body { display: flex; flex: 1; flex-direction: column; gap: .45rem; padding: .65rem; overflow-y: auto; scrollbar-width: thin; }
    .save-preview__message { align-self: flex-start; max-width: 94%; padding: .5rem .58rem; border: 1px solid var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * 0.96); background: var(--color-darkbg); }
    .save-preview__message--user { align-self: flex-end; background: color-mix(in srgb, var(--color-selected) 45%, var(--color-darkbg)); }
    .save-preview__message > span { color: var(--color-textcolor2); font-size: .56rem; letter-spacing: .08em; }
    .save-preview__message p { margin: .2rem 0 0; color: var(--color-textcolor); font-size: .72rem; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; }
    @media (max-width: 767px) {
        :global(.save-slot-dialog) { left: 0; top: 0; width: 100dvw; min-width: 100dvw; max-width: 100dvw; height: 100dvh; max-height: 100dvh; padding: .75rem; transform: none; border: 0; border-radius: 0; }
        /* Keep a distinct selector: Oxc incorrectly folds independent translate/transform properties. */
        :global(.save-slot-dialog.save-slot-dialog) { translate: none; }
        .save-dialog-header { align-items: flex-start; flex-direction: column-reverse; gap: .55rem; }
        .save-dialog-header__right > strong { width: 100%; font-size: 1rem; }
        .manual-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
        .autosave-strip { grid-auto-columns: 7.25rem; }
        .autosave-strip .save-slot { width: 7.25rem; }
    }
</style>
