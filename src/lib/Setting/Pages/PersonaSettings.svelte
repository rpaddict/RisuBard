<script lang="ts">
    import { onDestroy, onMount, tick, untrack } from 'svelte'
    import { v4 } from 'uuid'
    import { ArrowLeftIcon, BracesIcon, BrushIcon, CheckIcon, FolderIcon, FolderInputIcon, FolderMinusIcon, FolderOpenIcon, FolderPlusIcon, HandIcon, Maximize2Icon, PaletteIcon, PencilIcon, PlusIcon, SparklesIcon, Trash2Icon, TrashIcon, XIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import SettingPage from 'src/lib/UI/GUI/SettingPage.svelte'
    import Help from 'src/lib/Others/Help.svelte'
    import TextInput from 'src/lib/UI/GUI/TextInput.svelte'
    import CbsConditionView from 'src/lib/UI/GUI/CbsConditionView.svelte'
    import ShDialog from 'src/lib/UI/GUI/ShDialog.svelte'
    import ShDropdownMenu from 'src/lib/UI/GUI/ShDropdownMenu.svelte'
    import ShDropdownMenuTrigger from 'src/lib/UI/GUI/ShDropdownMenuTrigger.svelte'
    import ShDropdownMenuContent from 'src/lib/UI/GUI/ShDropdownMenuContent.svelte'
    import ShDropdownMenuItem from 'src/lib/UI/GUI/ShDropdownMenuItem.svelte'
    import ShDropdownMenuSeparator from 'src/lib/UI/GUI/ShDropdownMenuSeparator.svelte'
    import SolarBoldIcon from 'src/lib/UI/Icons/SolarBoldIcon.svelte'
    import ShButton from 'src/lib/UI/GUI/ShButton.svelte'
    import PersonaBuilder from '../../Others/PersonaBuilder.svelte'
    import PersonaPortraitDialog from '../../Others/PersonaPortraitDialog.svelte'
    import PersonaToggleDesigner from '../../Others/PersonaToggleDesigner.svelte'
    import type { PersonaBuilderMetadata } from 'src/ts/personaKeywordBuilder'
    import { alertConfirm, alertSelect, notifySuccess } from 'src/ts/alert'
    import { getCharImage } from 'src/ts/characters'
    import { tooltip } from 'src/ts/gui/tooltip'
    import {
        changeUserPersona,
        exportUserPersona,
        importUserPersona,
        saveUserPersona,
        selectPersonaImg,
    } from 'src/ts/persona'
    import { DBState, popUpEditorStore, selectedCharID } from 'src/ts/stores.svelte'
    import { requestImmediateSave } from 'src/ts/globalApi.svelte'
    import {
        clonePersonaToStore,
        ensureCharacterPersonas,
        getCharacterPersonas,
        type PersonaScope,
        type PersonaSelection,
    } from 'src/ts/personaScopes'
    import {
        PERSONA_FOLDER_COLORS,
        ensureCharacterPersonaFolders,
        ensureGlobalPersonaFolders,
        getCharacterPersonaFolders,
        getGlobalPersonaFolders,
        groupPersonasByFolder,
        movePersonasToFolder,
        personaFolderColorClass,
        personaSection,
        removePersonaFolderFromStore,
        reorderPersonaByDrop,
    } from 'src/ts/personaFolders'
    import { buildPersonaToggleEditorMeta } from 'src/ts/personaToggleDesigner'
    import {
        createPromptV2BodyPreviewSegments,
        createPromptV2PreviewValues,
        insertPromptV2BodyCondition,
        type PromptV2Condition,
        type PromptV2Join,
        type PromptV2Operator,
    } from 'src/ts/promptV2'
    import { saveImage, type PersonaFolder, type RisuPersona } from 'src/ts/storage/database.svelte'

    type PersonaManagerScope = 'global' | 'character'
    type PersonaDescriptionEditorMode = 'source' | 'visual'
    const PERSONA_GRID_HEIGHT_KEY = 'risubard-persona-grid-height'
    const PERSONA_EXPLORER_WIDTH_KEY = 'risubard-persona-explorer-width'
    const PERSONA_DESCRIPTION_HEIGHT_KEY = 'risubard-persona-description-height'
    const PERSONA_DESCRIPTION_MODE_KEY = 'risubard-persona-description-mode'
    const MIN_PERSONA_GRID_HEIGHT = 112
    const MAX_PERSONA_GRID_HEIGHT = 520
    const MIN_EXPLORER_WIDTH = 240
    const MAX_EXPLORER_WIDTH = 520
    const DEFAULT_EXPLORER_WIDTH = 328
    const MIN_DESCRIPTION_HEIGHT = 160
    const MAX_DESCRIPTION_HEIGHT = 720

    let { embedded = false, initialSelection = null, onSelect }: {
        embedded?: boolean
        initialSelection?: PersonaSelection | null
        onSelect?: (selection: PersonaSelection) => void
    } = $props()
    let activeScope = $state<PersonaManagerScope>(
        untrack(() => initialSelection?.scope ?? 'global'),
    )
    let globalSelectedIndex = $state(untrack(() =>
        initialSelection?.scope === 'global' && onSelect
            ? initialSelection.index
            : DBState.db.selectedPersona,
    ))
    let characterSelectedIndex = $state(untrack(() =>
        initialSelection?.scope === 'character' ? initialSelection.index : 0,
    ))
    let editingPersona = $state<RisuPersona | null>(null)
    let gridElement = $state<HTMLDivElement>()
    let personaGridHeight = $state(204)
    let explorerWidth = $state(DEFAULT_EXPLORER_WIDTH)
    let descriptionHeight = $state(240)
    let popupEditorTimer: ReturnType<typeof setInterval> | null = null
    let stopPersonaGridResize: (() => void) | null = null
    let stopExplorerResize: (() => void) | null = null
    let stopDescriptionResize: (() => void) | null = null
    let personaBuilderOpen = $state(false)
    let personaBuilderTarget = $state<RisuPersona | null>(null)
    let portraitOpen = $state(false)
    let portraitTarget = $state<RisuPersona | null>(null)
    let activeFolderId = $state<string | null>(null)
    let renamingFolderId = $state<string | null>(null)
    let draggedPersonaIndex = $state<number | null>(null)
    let dropTarget = $state<string | null>(null)
    let explorerRevision = $state(0)
    let selectionMode = $state(false)
    let multiSelectedIndices = $state<Set<number>>(new Set())
    let lastMultiSelectIndex = $state<number | null>(null)
    let marqueeRect = $state<{ left: number; top: number; width: number; height: number } | null>(null)
    let suppressNextTileClick = false
    let stopMarqueeSelection: (() => void) | null = null
    let descriptionEditorMode = $state<PersonaDescriptionEditorMode>('source')
    let descriptionField = $state<HTMLTextAreaElement>()
    let descriptionPreviewEl = $state<HTMLPreElement>()
    let descriptionFocused = $state(false)
    let descriptionSelection = $state({ start: 0, end: 0 })
    let descriptionSelectionKnown = $state(false)
    let previewOverrides = $state<Record<string, string>>({})
    let conditionDialogOpen = $state(false)
    let conditionJoin = $state<PromptV2Join>('and')
    let conditionItems = $state<PromptV2Condition[]>([])

    const currentCharacter = $derived(DBState.db.characters[$selectedCharID])
    const currentStore = $derived.by(() => {
        explorerRevision
        return [...activeStore()]
    })
    const currentFolders = $derived.by(() => {
        explorerRevision
        return [...activeFolders()]
    })
    const validFolderIds = $derived(new Set(currentFolders.map((folder) => folder.id).filter(Boolean)))
    const personaGroups = $derived.by(() => {
        explorerRevision
        return groupPersonasByFolder(currentStore, validFolderIds)
    })
    const activeFolderIndex = $derived(
        activeFolderId ? currentFolders.findIndex((folder) => folder.id === activeFolderId) : -1,
    )
    const activeFolder = $derived(activeFolderIndex >= 0 ? currentFolders[activeFolderIndex] : null)
    const activePersonaFolderId = $derived(personaSection(editingPersona, validFolderIds))
    const visibleEntries = $derived(
        activeFolder ? (personaGroups.get(activeFolder.id) ?? []) : (personaGroups.get(null) ?? []),
    )
    const toggleLabels = $derived(language.settingsWorkspace.personaManager.toggles)
    const toggleMeta = $derived(buildPersonaToggleEditorMeta(editingPersona?.customModuleToggle ?? ''))
    const effectivePreviewValues = $derived({
        ...createPromptV2PreviewValues(toggleMeta.definitions),
        ...previewOverrides,
    })
    const descriptionPreviewSegments = $derived.by(() => {
        if (!editingPersona || toggleMeta.definitions.length === 0) return []
        if (!/\{\{#(?:if_pure|if|when)\b/.test(editingPersona.personaPrompt)) return []
        return createPromptV2BodyPreviewSegments(editingPersona.personaPrompt, effectivePreviewValues)
    })
    const hasDescriptionPreview = $derived(
        descriptionPreviewSegments.some((segment) => segment.state !== 'neutral'),
    )
    const selectedCount = $derived(multiSelectedIndices.size)
    const canEnterSelectionMode = $derived(
        visibleEntries.length > 0 && (activeScope === 'character' || currentStore.length > 1 || currentFolders.length > 0),
    )
    const allSelected = $derived(
        visibleEntries.length > 0 && visibleEntries.every((entry) => multiSelectedIndices.has(entry.index)),
    )
    const globalWouldBeEmpty = $derived(
        activeScope === 'global' && selectedCount >= currentStore.length && currentStore.length > 0,
    )
    const canBulkDelete = $derived(selectedCount > 0 && !globalWouldBeEmpty)

    function activeStore(scope: PersonaScope = activeScope): RisuPersona[] {
        if (scope === 'global') return DBState.db.personas
        return currentCharacter ? getCharacterPersonas(currentCharacter) : []
    }

    function editableStore(): RisuPersona[] {
        if (activeScope === 'global') return DBState.db.personas
        return currentCharacter ? ensureCharacterPersonas(currentCharacter) : []
    }

    function activeFolders(scope: PersonaScope = activeScope): PersonaFolder[] {
        if (scope === 'global') return getGlobalPersonaFolders(DBState.db)
        return currentCharacter ? getCharacterPersonaFolders(currentCharacter) : []
    }

    function editableFolders(): PersonaFolder[] {
        if (activeScope === 'global') return ensureGlobalPersonaFolders(DBState.db)
        return currentCharacter ? ensureCharacterPersonaFolders(currentCharacter) : []
    }

    function selectedIndex(): number {
        if (activeScope === 'character') return characterSelectedIndex
        return onSelect ? globalSelectedIndex : DBState.db.selectedPersona
    }

    function syncGlobalLegacyFields(): void {
        if (activeScope !== 'global' || !editingPersona) return
        // A binding picker can edit a different persona from the global selection.
        if (editingPersona !== DBState.db.personas[DBState.db.selectedPersona]) return
        DBState.db.username = editingPersona.name
        DBState.db.userIcon = editingPersona.icon
        DBState.db.personaPrompt = editingPersona.personaPrompt
        DBState.db.userNote = editingPersona.note ?? ''
    }

    function bindCharacterPersona(persona: RisuPersona): void {
        const chat = currentCharacter?.chats?.[currentCharacter.chatPage]
        if (!chat) return
        persona.id ??= v4()
        chat.bindedPersona = persona.id
    }

    function selectPersona(index: number, bindToChat = true, saveCurrent = true): void {
        const store = activeStore()
        if (store.length === 0) {
            editingPersona = null
            characterSelectedIndex = 0
            return
        }
        const safeIndex = Math.min(Math.max(index, 0), store.length - 1)
        if (activeScope === 'global') {
            if (onSelect) globalSelectedIndex = safeIndex
            else changeUserPersona(safeIndex, saveCurrent ? 'save' : 'noSave')
        } else {
            characterSelectedIndex = safeIndex
            if (bindToChat) bindCharacterPersona(store[safeIndex])
        }
        editingPersona = store[safeIndex]
        void requestImmediateSave()
    }

    function choosePersona(index: number, event?: MouseEvent): void {
        if (selectionMode) {
            if (suppressNextTileClick) {
                suppressNextTileClick = false
                return
            }
            toggleTileSelection(index, event)
            return
        }
        selectPersona(index, !onSelect)
        if (!onSelect) return
        const persona = activeStore()[index]
        if (!persona) return
        persona.id ??= v4()
        onSelect({ persona, index, scope: activeScope })
        void requestImmediateSave()
    }

    function resetMultiSelectState(): void {
        stopMarqueeSelection?.()
        multiSelectedIndices = new Set()
        lastMultiSelectIndex = null
        marqueeRect = null
        suppressNextTileClick = false
    }

    function toggleSelectionMode(): void {
        if (!selectionMode && !canEnterSelectionMode) return
        selectionMode = !selectionMode
        resetMultiSelectState()
    }

    function exitSelectionMode(): void {
        if (!selectionMode) return
        selectionMode = false
        resetMultiSelectState()
    }

    function toggleTileSelection(index: number, event?: MouseEvent): void {
        const store = activeStore()
        if (index < 0 || index >= store.length) return
        const next = new Set(multiSelectedIndices)
        const visibleIndices = visibleEntries.map((entry) => entry.index)
        const visibleAnchor = lastMultiSelectIndex !== null ? visibleIndices.indexOf(lastMultiSelectIndex) : -1
        const visibleTarget = visibleIndices.indexOf(index)
        if (event?.shiftKey && visibleAnchor >= 0 && visibleTarget >= 0) {
            const start = Math.min(visibleAnchor, visibleTarget)
            const end = Math.max(visibleAnchor, visibleTarget)
            const shouldSelect = !next.has(index)
            for (let pos = start; pos <= end; pos++) {
                const idx = visibleIndices[pos]
                if (shouldSelect) next.add(idx)
                else next.delete(idx)
            }
        } else if (next.has(index)) {
            next.delete(index)
        } else {
            next.add(index)
        }
        lastMultiSelectIndex = index
        multiSelectedIndices = next
    }

    function toggleSelectAll(): void {
        if (visibleEntries.length === 0) return
        if (allSelected) {
            multiSelectedIndices = new Set()
            lastMultiSelectIndex = null
        } else {
            multiSelectedIndices = new Set(visibleEntries.map((entry) => entry.index))
            lastMultiSelectIndex = visibleEntries[visibleEntries.length - 1].index
        }
    }

    function clearMultiSelection(): void {
        multiSelectedIndices = new Set()
        lastMultiSelectIndex = null
    }

    function openFolder(folderId: string | null): void {
        renamingFolderId = null
        activeFolderId = folderId
        if (selectionMode) {
            clearMultiSelection()
        }
    }

    function focusAndSelect(node: HTMLInputElement): void {
        node.focus()
        node.select()
    }

    function createFolder(): string {
        if (activeScope === 'character' && !currentCharacter) return ''
        const folders = editableFolders()
        const id = v4()
        const nextFolders: PersonaFolder[] = [
            {
                id,
                name: language.settingsWorkspace.personaManager.defaultFolderName(folders.length + 1),
            },
            ...folders,
        ]
        if (activeScope === 'global') DBState.db.personaFolders = nextFolders
        else if (currentCharacter) currentCharacter.personaFolders = nextFolders
        explorerRevision++
        activeFolderId = id
        renamingFolderId = id
        void requestImmediateSave()
        return id
    }

    function updateFolder(folder: PersonaFolder, patch: Partial<PersonaFolder>): void {
        const nextFolders = editableFolders().map((entry) =>
            entry.id === folder.id ? { ...entry, ...patch } : entry,
        )
        if (activeScope === 'global') DBState.db.personaFolders = nextFolders
        else if (currentCharacter) currentCharacter.personaFolders = nextFolders
        explorerRevision++
        void requestImmediateSave()
    }

    function commitFolderName(folder: PersonaFolder, value: string): void {
        const name = value.trim()
        if (name) {
            updateFolder(folder, { name })
        }
        renamingFolderId = null
    }

    async function pickFolderColor(folder: PersonaFolder): Promise<void> {
        const choice = parseInt(await alertSelect([...PERSONA_FOLDER_COLORS.map(([, label]) => label), language.cancel]))
        if (choice >= 0 && choice < PERSONA_FOLDER_COLORS.length) {
            updateFolder(folder, { color: PERSONA_FOLDER_COLORS[choice][0] })
        }
    }

    async function deleteFolder(folder: PersonaFolder): Promise<void> {
        const count = personaGroups.get(folder.id)?.length ?? 0
        const note = count > 0 ? language.settingsWorkspace.personaManager.folderDeleteKeepNote(count) : ''
        if (!await alertConfirm(`${language.removeConfirm}${folder.name ?? ''}${note}`)) return
        const folders = [...editableFolders()]
        const store = editableStore()
        removePersonaFolderFromStore(folders, store, folder.id)
        if (activeScope === 'global') DBState.db.personaFolders = folders
        else if (currentCharacter) currentCharacter.personaFolders = folders
        if (activeFolderId === folder.id) activeFolderId = null
        renamingFolderId = null
        explorerRevision++
        void requestImmediateSave()
    }

    function moveIndicesToFolder(indices: Iterable<number>, targetFolderId: string | null): void {
        const targetFolder = targetFolderId ? currentFolders.find((f) => f.id === targetFolderId) : null
        if (targetFolderId && !targetFolder) return
        const store = editableStore()
        const moved = movePersonasToFolder(store, indices, targetFolderId)
        if (moved === 0) return
        explorerRevision++
        void requestImmediateSave()
        notifySuccess(targetFolder
            ? language.settingsWorkspace.personaManager.movedToFolderToast(moved, targetFolder.name ?? '')
            : language.settingsWorkspace.personaManager.movedOutOfFolderToast(moved))
    }

    function moveSelectedToFolder(targetFolderId: string | null): void {
        if (targetFolderId === '') return
        moveIndicesToFolder(multiSelectedIndices, targetFolderId)
        clearMultiSelection()
    }

    function onTileDragStart(event: DragEvent, index: number): void {
        if (selectionMode) {
            event.preventDefault()
            return
        }
        draggedPersonaIndex = index
        if (event.dataTransfer) {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', String(index))
        }
    }

    function onTileDragEnd(): void {
        draggedPersonaIndex = null
        dropTarget = null
    }

    function dropDraggedPersonaToFolder(targetFolderId: string | null): void {
        const draggedIdx = draggedPersonaIndex
        onTileDragEnd()
        if (draggedIdx === null) return
        moveIndicesToFolder([draggedIdx], targetFolderId)
    }

    function dropDraggedPersonaOntoTile(targetIndex: number): void {
        const draggedIdx = draggedPersonaIndex
        onTileDragEnd()
        if (draggedIdx === null || draggedIdx === targetIndex) return
        const store = activeStore()
        const result = reorderPersonaByDrop(store, draggedIdx, targetIndex, validFolderIds, selectedIndex())
        if (!result) return
        if (activeScope === 'global') {
            DBState.db.personas = result.personas
            if (onSelect) {
                globalSelectedIndex = result.nextActiveIndex
            } else {
                changeUserPersona(result.nextActiveIndex, 'noSave')
            }
            editingPersona = result.personas[result.nextActiveIndex] ?? null
        } else if (currentCharacter) {
            currentCharacter.personas = result.personas
            characterSelectedIndex = result.nextActiveIndex
            editingPersona = result.personas[result.nextActiveIndex] ?? null
        }
        explorerRevision++
        void requestImmediateSave()
    }

    function startGridMarquee(event: PointerEvent): void {
        if (!selectionMode || event.button !== 0 || !gridElement) return
        const target = event.target as HTMLElement | null
        if (target?.closest('[data-persona-create]')) return
        const grid = gridElement
        const startClientX = event.clientX
        const startClientY = event.clientY
        const subtractMode = event.altKey
        let moved = false
        let currentClientX = startClientX
        let currentClientY = startClientY

        const updateBox = (clientX: number, clientY: number) => {
            currentClientX = clientX
            currentClientY = clientY
            const bounds = grid.getBoundingClientRect()
            const startX = Math.min(bounds.width, Math.max(0, startClientX - bounds.left)) + grid.scrollLeft
            const startY = Math.min(bounds.height, Math.max(0, startClientY - bounds.top)) + grid.scrollTop
            const curX = Math.min(bounds.width, Math.max(0, clientX - bounds.left)) + grid.scrollLeft
            const curY = Math.min(bounds.height, Math.max(0, clientY - bounds.top)) + grid.scrollTop
            marqueeRect = {
                left: Math.min(startX, curX),
                top: Math.min(startY, curY),
                width: Math.abs(curX - startX),
                height: Math.abs(curY - startY),
            }
        }

        const cleanup = () => {
            window.removeEventListener('pointermove', onMove)
            window.removeEventListener('pointerup', onEnd)
            window.removeEventListener('pointercancel', onCancel)
            stopMarqueeSelection = null
        }

        const onMove = (next: PointerEvent) => {
            if (!moved && Math.hypot(next.clientX - startClientX, next.clientY - startClientY) > 4) {
                moved = true
            }
            if (moved) {
                next.preventDefault()
                updateBox(next.clientX, next.clientY)
            }
        }

        const onCancel = () => {
            cleanup()
            marqueeRect = null
        }

        const onEnd = () => {
            cleanup()
            const box = marqueeRect
            marqueeRect = null
            if (!moved || !box || (box.width < 4 && box.height < 4)) {
                if (!target?.closest('[data-risu-idx]')) {
                    clearMultiSelection()
                }
                return
            }
            suppressNextTileClick = true
            setTimeout(() => { suppressNextTileClick = false }, 0)

            const selLeft = Math.min(startClientX, currentClientX)
            const selRight = Math.max(startClientX, currentClientX)
            const selTop = Math.min(startClientY, currentClientY)
            const selBottom = Math.max(startClientY, currentClientY)
            const store = activeStore()
            const hitIndices: number[] = []
            for (const tile of grid.querySelectorAll<HTMLElement>('[data-risu-idx]')) {
                const idx = Number(tile.dataset.risuIdx)
                if (!Number.isInteger(idx) || idx < 0 || idx >= store.length) continue
                const rect = tile.getBoundingClientRect()
                const intersects = rect.left < selRight
                    && rect.right > selLeft
                    && rect.top < selBottom
                    && rect.bottom > selTop
                if (intersects) hitIndices.push(idx)
            }
            if (hitIndices.length === 0) return
            const next = new Set(multiSelectedIndices)
            const allAlreadySelected = hitIndices.every((idx) => next.has(idx))
            if (subtractMode || allAlreadySelected) {
                for (const idx of hitIndices) next.delete(idx)
            } else {
                for (const idx of hitIndices) next.add(idx)
            }
            multiSelectedIndices = next
        }

        stopMarqueeSelection?.()
        stopMarqueeSelection = onCancel
        window.addEventListener('pointermove', onMove)
        window.addEventListener('pointerup', onEnd)
        window.addEventListener('pointercancel', onCancel)
    }

    function switchScope(scope: PersonaManagerScope): void {
        if (scope === activeScope) return
        syncGlobalLegacyFields()
        selectionMode = false
        resetMultiSelectState()
        renamingFolderId = null
        activeScope = scope
        selectPersona(scope === 'global' ? (onSelect ? globalSelectedIndex : DBState.db.selectedPersona) : characterSelectedIndex, false)
        const nextValidIds = new Set(activeFolders(scope).map((folder) => folder.id).filter(Boolean))
        activeFolderId = personaSection(editingPersona, nextValidIds)
    }

    function createPersona(): RisuPersona {
        return {
            name: 'New Persona',
            icon: '',
            personaPrompt: '',
            note: '',
            id: v4(),
            ...(activeFolder ? { folderId: activeFolder.id } : {}),
        }
    }

    async function addPersona(): Promise<void> {
        if (activeScope === 'character' && !currentCharacter) return
        const selection = parseInt(await alertSelect([language.createfromScratch, language.importCharacter]))
        const store = editableStore()
        let persona: RisuPersona | null = null
        if (selection === 0) {
            persona = createPersona()
            store.push(persona)
        } else if (selection === 1) {
            persona = await importUserPersona(store)
            if (persona && activeFolder) persona.folderId = activeFolder.id
        }
        if (!persona) return
        selectPersona(store.indexOf(persona))
    }

    async function importPersona(): Promise<void> {
        if (activeScope === 'character' && !currentCharacter) return
        const store = editableStore()
        const imported = await importUserPersona(store)
        if (imported) {
            if (activeFolder) imported.folderId = activeFolder.id
            selectPersona(store.indexOf(imported))
        }
    }

    function duplicateGlobalPersona(): void {
        const source = editingPersona
        if (!source) return
        if (activeScope === 'global') saveUserPersona()
        const store = editableStore()
        const clone = clonePersonaToStore(source, store, v4)
        selectPersona(store.indexOf(clone))
    }

    function cloneGlobalPersonaToCharacter(): void {
        const source = editingPersona
        if (activeScope !== 'global' || !source || !currentCharacter) return
        saveUserPersona()
        const characterPersonas = ensureCharacterPersonas(currentCharacter)
        const clone = clonePersonaToStore(source, characterPersonas, v4)
        clone.folderId = null
        activeScope = 'character'
        activeFolderId = null
        renamingFolderId = null
        characterSelectedIndex = characterPersonas.indexOf(clone)
        editingPersona = clone
        bindCharacterPersona(clone)
        void requestImmediateSave()
    }

    function cloneCharacterPersonaToGlobal(): void {
        if (activeScope !== 'character' || !editingPersona) return
        const clone = clonePersonaToStore(editingPersona, DBState.db.personas, v4)
        clone.folderId = null
        activeScope = 'global'
        activeFolderId = null
        renamingFolderId = null
        const index = DBState.db.personas.indexOf(clone)
        changeUserPersona(index, 'noSave')
        editingPersona = clone
        void requestImmediateSave()
    }

    async function removePersona(): Promise<void> {
        const store = editableStore()
        if (!editingPersona || (activeScope === 'global' && store.length === 1)) return
        if (!await alertConfirm(`${language.removeConfirm}${editingPersona.name}`)) return

        const removedId = editingPersona.id
        store.splice(selectedIndex(), 1)
        if (activeScope === 'character') {
            for (const chat of currentCharacter?.chats ?? []) {
                if (removedId && chat.bindedPersona === removedId) chat.bindedPersona = ''
            }
            characterSelectedIndex = Math.min(characterSelectedIndex, store.length - 1)
        }
        selectPersona(activeScope === 'global' ? 0 : characterSelectedIndex, false, false)
        void requestImmediateSave()
    }

    async function removeSelectedPersonas(): Promise<void> {
        const store = editableStore()
        const selectedSet = new Set(
            Array.from(multiSelectedIndices).filter((idx) => idx >= 0 && idx < store.length),
        )
        if (selectedSet.size === 0) return
        if (activeScope === 'global' && store.length - selectedSet.size < 1) return
        if (!await alertConfirm(language.settingsWorkspace.personaManager.deleteSelectedConfirm(selectedSet.size))) return

        const removedIds = new Set<string>()
        const remaining: RisuPersona[] = []
        const previousGlobalIndex = DBState.db.selectedPersona
        const previousEditingIndex = selectedIndex()
        let nextGlobalIndex = -1
        let nextEditingIndex = -1

        for (let idx = 0; idx < store.length; idx++) {
            const persona = store[idx]
            if (selectedSet.has(idx)) {
                if (persona.id) removedIds.add(persona.id)
                continue
            }
            const keptIndex = remaining.length
            if (idx === previousGlobalIndex) nextGlobalIndex = keptIndex
            if (idx === previousEditingIndex) nextEditingIndex = keptIndex
            remaining.push(persona)
        }

        store.splice(0, store.length, ...remaining)

        if (activeScope === 'character') {
            for (const chat of currentCharacter?.chats ?? []) {
                if (chat.bindedPersona && removedIds.has(chat.bindedPersona)) chat.bindedPersona = ''
            }
            if (remaining.length === 0) {
                characterSelectedIndex = 0
                editingPersona = null
            } else {
                const nextIndex = nextEditingIndex >= 0
                    ? nextEditingIndex
                    : Math.min(characterSelectedIndex, remaining.length - 1)
                selectPersona(nextIndex, false, false)
            }
        } else {
            if (nextGlobalIndex >= 0) {
                DBState.db.selectedPersona = nextGlobalIndex
                syncGlobalLegacyFields()
            } else {
                changeUserPersona(0, 'noSave')
            }
            const nextIndex = nextEditingIndex >= 0 ? nextEditingIndex : 0
            if (onSelect) {
                globalSelectedIndex = nextIndex
                editingPersona = remaining[nextIndex] ?? null
            } else {
                selectPersona(nextIndex, false, false)
            }
        }

        multiSelectedIndices = new Set()
        lastMultiSelectIndex = null
        if (remaining.length === 0 || (activeScope === 'global' && remaining.length <= 1)) {
            exitSelectionMode()
        }
        void requestImmediateSave()
    }

    function normalizeExplorerWidth(value: number): number {
        if (!Number.isFinite(value)) return DEFAULT_EXPLORER_WIDTH
        return Math.min(MAX_EXPLORER_WIDTH, Math.max(MIN_EXPLORER_WIDTH, Math.round(value)))
    }

    function persistExplorerWidth(): void {
        explorerWidth = normalizeExplorerWidth(explorerWidth)
        localStorage.setItem(PERSONA_EXPLORER_WIDTH_KEY, String(explorerWidth))
    }

    function startExplorerResize(event: PointerEvent): void {
        event.preventDefault()
        const startX = event.clientX
        const startWidth = explorerWidth
        stopExplorerResize?.()

        const update = (moveEvent: PointerEvent) => {
            explorerWidth = normalizeExplorerWidth(startWidth + moveEvent.clientX - startX)
        }
        const stop = () => {
            window.removeEventListener('pointermove', update)
            window.removeEventListener('pointerup', stop)
            window.removeEventListener('pointercancel', stop)
            persistExplorerWidth()
            stopExplorerResize = null
        }
        stopExplorerResize = stop
        window.addEventListener('pointermove', update)
        window.addEventListener('pointerup', stop, { once: true })
        window.addEventListener('pointercancel', stop, { once: true })
    }

    function resizeExplorerByKeyboard(event: KeyboardEvent): void {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        explorerWidth = normalizeExplorerWidth(
            explorerWidth + (event.key === 'ArrowRight' ? 16 : -16),
        )
        persistExplorerWidth()
    }

    async function replacePersonaImage(): Promise<void> {
        if (!editingPersona) return
        if (await selectPersonaImg(editingPersona)) {
            syncGlobalLegacyFields()
            void requestImmediateSave()
        }
    }

    function openPortraitDialog(): void {
        if (!editingPersona) return
        portraitTarget = editingPersona
        portraitOpen = true
    }

    async function assignPortrait(png: Uint8Array): Promise<void> {
        const target = portraitTarget
        if (!target) return
        target.icon = await saveImage(png)
        target.id ??= v4()
        if (target === editingPersona) syncGlobalLegacyFields()
        await requestImmediateSave()
    }

    function togglePortraitMode(): void {
        if (!editingPersona) return
        editingPersona.largePortrait = !editingPersona.largePortrait
        syncGlobalLegacyFields()
        void requestImmediateSave()
    }

    function normalizeDescriptionHeight(value: number): number {
        if (!Number.isFinite(value)) return 240
        return Math.min(MAX_DESCRIPTION_HEIGHT, Math.max(MIN_DESCRIPTION_HEIGHT, Math.round(value)))
    }

    function normalizePersonaGridHeight(value: number): number {
        if (!Number.isFinite(value)) return 204
        return Math.min(MAX_PERSONA_GRID_HEIGHT, Math.max(MIN_PERSONA_GRID_HEIGHT, Math.round(value)))
    }

    function persistPersonaGridHeight(): void {
        personaGridHeight = normalizePersonaGridHeight(personaGridHeight)
        localStorage.setItem(PERSONA_GRID_HEIGHT_KEY, String(personaGridHeight))
    }

    function startPersonaGridResize(event: PointerEvent): void {
        event.preventDefault()
        const startY = event.clientY
        const startHeight = personaGridHeight
        stopPersonaGridResize?.()

        const update = (moveEvent: PointerEvent) => {
            personaGridHeight = normalizePersonaGridHeight(startHeight + moveEvent.clientY - startY)
        }
        const stop = () => {
            window.removeEventListener('pointermove', update)
            window.removeEventListener('pointerup', stop)
            persistPersonaGridHeight()
            stopPersonaGridResize = null
        }
        stopPersonaGridResize = stop
        window.addEventListener('pointermove', update)
        window.addEventListener('pointerup', stop, { once: true })
    }

    function resizePersonaGridByKeyboard(event: KeyboardEvent): void {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        personaGridHeight = normalizePersonaGridHeight(
            personaGridHeight + (event.key === 'ArrowDown' ? 16 : -16),
        )
        persistPersonaGridHeight()
    }

    function persistDescriptionHeight(): void {
        descriptionHeight = normalizeDescriptionHeight(descriptionHeight)
        localStorage.setItem(PERSONA_DESCRIPTION_HEIGHT_KEY, String(descriptionHeight))
    }

    function startDescriptionResize(event: PointerEvent): void {
        event.preventDefault()
        const startY = event.clientY
        const startHeight = descriptionHeight
        stopDescriptionResize?.()

        const update = (moveEvent: PointerEvent) => {
            descriptionHeight = normalizeDescriptionHeight(startHeight + moveEvent.clientY - startY)
        }
        const stop = () => {
            window.removeEventListener('pointermove', update)
            window.removeEventListener('pointerup', stop)
            persistDescriptionHeight()
            stopDescriptionResize = null
        }
        stopDescriptionResize = stop
        window.addEventListener('pointermove', update)
        window.addEventListener('pointerup', stop, { once: true })
    }

    function resizeDescriptionByKeyboard(event: KeyboardEvent): void {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        descriptionHeight = normalizeDescriptionHeight(
            descriptionHeight + (event.key === 'ArrowDown' ? 16 : -16),
        )
        persistDescriptionHeight()
    }

    function setDescriptionEditorMode(mode: PersonaDescriptionEditorMode): void {
        descriptionEditorMode = mode
        try { localStorage.setItem(PERSONA_DESCRIPTION_MODE_KEY, mode) } catch {}
    }

    function updatePersonaToggles(nextTemplate: string): void {
        if (!editingPersona) return
        editingPersona.customModuleToggle = nextTemplate
        void requestImmediateSave()
    }

    function updatePreviewValue(key: string, value: string): void {
        previewOverrides = { ...previewOverrides, [key]: value }
    }

    function resetPreviewValues(): void {
        previewOverrides = {}
    }

    function updateDescriptionSelection(): void {
        if (!descriptionField) return
        descriptionSelection = {
            start: descriptionField.selectionStart ?? 0,
            end: descriptionField.selectionEnd ?? 0,
        }
        descriptionSelectionKnown = true
    }

    function syncDescriptionPreviewScroll(): void {
        if (descriptionPreviewEl && descriptionField) {
            descriptionPreviewEl.scrollTop = descriptionField.scrollTop
        }
    }

    function defaultCondition(): PromptV2Condition | null {
        const first = toggleMeta.definitions[0]
        if (!first) return null
        return {
            key: first.key,
            operator: 'is',
            value: first.type === 'switch' ? '1' : first.type === 'select' ? '0' : '',
        }
    }

    function openConditionDialog(): void {
        const first = defaultCondition()
        conditionJoin = 'and'
        conditionItems = first ? [first] : []
        conditionDialogOpen = true
    }

    function addConditionItem(): void {
        const next = defaultCondition()
        if (!next) return
        conditionItems = [...conditionItems, next]
    }

    function updateConditionItem(index: number, patch: Partial<PromptV2Condition>): void {
        conditionItems = conditionItems.map((item, idx) => idx === index ? { ...item, ...patch } : item)
    }

    function selectConditionVariable(index: number, key: string): void {
        const definition = toggleMeta.definitions.find((entry) => entry.key === key)
        const value = definition?.type === 'switch' ? '1' : definition?.type === 'select' ? '0' : ''
        updateConditionItem(index, { key, value })
    }

    function removeConditionItem(index: number): void {
        if (conditionItems.length <= 1) return
        conditionItems = conditionItems.filter((_, idx) => idx !== index)
    }

    async function insertDescriptionSnippet(snippet: string): Promise<void> {
        if (!editingPersona || !snippet) return
        const current = editingPersona.personaPrompt ?? ''
        const start = descriptionSelectionKnown
            ? Math.max(0, Math.min(current.length, descriptionSelection.start))
            : current.length
        const end = descriptionSelectionKnown
            ? Math.max(start, Math.min(current.length, descriptionSelection.end))
            : current.length
        const prefix = start > 0 && !current.slice(0, start).endsWith('\n') ? '\n' : ''
        const suffix = end < current.length && !current.slice(end).startsWith('\n') ? '\n' : ''
        const inserted = `${prefix}${snippet}${suffix}`
        editingPersona.personaPrompt = current.slice(0, start) + inserted + current.slice(end)
        const nextCursor = start + inserted.length
        descriptionSelection = { start: nextCursor, end: nextCursor }
        descriptionSelectionKnown = true
        syncGlobalLegacyFields()
        void requestImmediateSave()
        await tick()
        if (descriptionEditorMode === 'source' && descriptionField) {
            descriptionField.focus()
            descriptionField.setSelectionRange(nextCursor, nextCursor)
        }
    }

    async function insertConditionBlock(): Promise<void> {
        if (!editingPersona || conditionItems.length === 0) return
        const current = editingPersona.personaPrompt ?? ''
        const start = descriptionSelectionKnown
            ? Math.max(0, Math.min(current.length, descriptionSelection.start))
            : current.length
        const end = descriptionSelectionKnown
            ? Math.max(start, Math.min(current.length, descriptionSelection.end))
            : current.length
        try {
            const inserted = insertPromptV2BodyCondition(current, start, end, {
                join: conditionJoin,
                conditions: conditionItems,
            })
            editingPersona.personaPrompt = inserted.body
            descriptionSelection = { start: inserted.selectionStart, end: inserted.selectionEnd }
            descriptionSelectionKnown = true
            conditionDialogOpen = false
            syncGlobalLegacyFields()
            void requestImmediateSave()
            await tick()
            if (descriptionEditorMode === 'source' && descriptionField) {
                descriptionField.focus()
                descriptionField.setSelectionRange(inserted.selectionStart, inserted.selectionEnd)
            }
        } catch {
            return
        }
    }

    function openDescriptionEditor(): void {
        if (!editingPersona) return
        popUpEditorStore.value = editingPersona.personaPrompt
        popUpEditorStore.mode = 'default'
        popUpEditorStore.language = 'markdown'
        popUpEditorStore.open = true
        if (popupEditorTimer) clearInterval(popupEditorTimer)
        popupEditorTimer = setInterval(() => {
            if (popUpEditorStore.open || !editingPersona) return
            editingPersona.personaPrompt = popUpEditorStore.value
            syncGlobalLegacyFields()
            void requestImmediateSave()
            if (popupEditorTimer) clearInterval(popupEditorTimer)
            popupEditorTimer = null
        }, 100)
    }

    function openPersonaBuilder(): void {
        if (!editingPersona) return
        personaBuilderTarget = editingPersona
        personaBuilderOpen = true
    }

    async function copyPersonaBuilderDraft(draft: string, metadata?: PersonaBuilderMetadata): Promise<void> {
        if (!editingPersona || editingPersona !== personaBuilderTarget) return
        if (editingPersona.personaPrompt.trim()
            && editingPersona.personaPrompt.trim() !== draft.trim()
            && !await alertConfirm(language.settingsWorkspace.personaManager.builder.copyConfirm)) return
        editingPersona.personaPrompt = draft
        if (metadata) {
            editingPersona.builderMetadata = safeStructuredClone(metadata)
        }
        syncGlobalLegacyFields()
        await requestImmediateSave()
        notifySuccess(language.settingsWorkspace.personaManager.builder.copied)
    }

    $effect(() => {
        if (activeScope !== 'global' || !editingPersona) return
        editingPersona.name
        editingPersona.icon
        editingPersona.personaPrompt
        editingPersona.note
        syncGlobalLegacyFields()
    })

    $effect(() => {
        editingPersona?.id
        previewOverrides = {}
        descriptionSelection = { start: 0, end: 0 }
        descriptionSelectionKnown = false
    })

    $effect(() => {
        if (activeFolderId && !validFolderIds.has(activeFolderId)) {
            activeFolderId = null
        }
    })

    onMount(() => {
        const storedGridHeight = Number(localStorage.getItem(PERSONA_GRID_HEIGHT_KEY))
        const storedExplorerWidth = Number(localStorage.getItem(PERSONA_EXPLORER_WIDTH_KEY))
        const storedHeight = Number(localStorage.getItem(PERSONA_DESCRIPTION_HEIGHT_KEY))
        const storedMode = localStorage.getItem(PERSONA_DESCRIPTION_MODE_KEY)
        if (storedGridHeight) personaGridHeight = normalizePersonaGridHeight(storedGridHeight)
        if (storedExplorerWidth) explorerWidth = normalizeExplorerWidth(storedExplorerWidth)
        if (storedHeight) descriptionHeight = normalizeDescriptionHeight(storedHeight)
        if (storedMode === 'source' || storedMode === 'visual') descriptionEditorMode = storedMode
        selectPersona(
            activeScope === 'global' ? globalSelectedIndex : characterSelectedIndex,
            false,
            false,
        )
        const initialValidIds = new Set(activeFolders(activeScope).map((folder) => folder.id).filter(Boolean))
        activeFolderId = personaSection(editingPersona, initialValidIds)
    })
    onDestroy(() => {
        syncGlobalLegacyFields()
        if (popupEditorTimer) clearInterval(popupEditorTimer)
        stopPersonaGridResize?.()
        stopExplorerResize?.()
        stopDescriptionResize?.()
        stopMarqueeSelection?.()
    })
</script>

<SettingPage title={language.persona} showTitle={!embedded}>
    <div class="persona-workspace-host" data-persona-workspace-host>
        <div
            class="persona-workspace"
            data-persona-workspace
            style={`--persona-explorer-width: ${explorerWidth}px`}
        >
            <div class="persona-explorer-pane" data-persona-explorer-pane>
                <div data-persona-scope-tabs class="persona-scope-tabs" role="tablist" aria-label={language.persona}>
                    <button role="tab" aria-selected={activeScope === 'global'} class:active={activeScope === 'global'} onclick={() => switchScope('global')}>
                        <SolarBoldIcon name="earth" size={17} />
                        {language.settingsWorkspace.personaManager.globalTab}
                    </button>
                    <button role="tab" aria-selected={activeScope === 'character'} class:active={activeScope === 'character'} onclick={() => switchScope('character')}>
                        <SolarBoldIcon name="people-nearby" size={17} />
                        {language.settingsWorkspace.personaManager.characterTab}
                    </button>
                </div>

                {#if !(activeScope === 'character' && !currentCharacter)}
                    <div class="persona-grid-shell">
                        <div class="persona-grid-toolbar" data-persona-selection-toolbar>
                            <div class="persona-toolbar-status">
                                {#if selectionMode}
                                    {#if globalWouldBeEmpty}
                                        <span class="persona-toolbar-warning">{language.settingsWorkspace.personaManager.keepOneGlobal}</span>
                                    {:else if selectedCount > 0}
                                        <span class="persona-toolbar-count">{language.settingsWorkspace.personaManager.selectedCount(selectedCount)}</span>
                                    {:else}
                                        <span class="persona-toolbar-hint">{language.settingsWorkspace.personaManager.selectModeHint}</span>
                                    {/if}
                                {/if}
                            </div>
                            <div class="persona-toolbar-actions">
                                {#if !selectionMode}
                                    <ShButton
                                        data-persona-folder-create
                                        size="sm"
                                        variant="outline"
                                        aria-label={language.settingsWorkspace.personaManager.newFolder}
                                        title={language.settingsWorkspace.personaManager.newFolder}
                                        onclick={() => { createFolder() }}
                                    >
                                        <FolderPlusIcon size={15} />
                                        <span>{language.settingsWorkspace.personaManager.newFolder}</span>
                                    </ShButton>
                                {/if}
                                <ShButton
                                    data-persona-select-mode
                                    size="sm"
                                    variant={selectionMode ? 'primary' : 'outline'}
                                    disabled={!selectionMode && !canEnterSelectionMode}
                                    aria-pressed={selectionMode}
                                    aria-label={language.settingsWorkspace.personaManager.selectMode}
                                    title={language.settingsWorkspace.personaManager.selectModeTooltip}
                                    onclick={toggleSelectionMode}
                                >
                                    <HandIcon size={15} />
                                    <span>{language.settingsWorkspace.personaManager.selectMode}</span>
                                </ShButton>
                                {#if selectionMode}
                                    <ShButton
                                        data-persona-select-all
                                        size="sm"
                                        variant="outline"
                                        disabled={visibleEntries.length === 0}
                                        aria-label={allSelected ? language.settingsWorkspace.personaManager.clearSelection : language.settingsWorkspace.personaManager.selectAll}
                                        title={allSelected ? language.settingsWorkspace.personaManager.clearSelection : language.settingsWorkspace.personaManager.selectAll}
                                        onclick={toggleSelectAll}
                                    >
                                        {#if allSelected}
                                            <XIcon size={15} />
                                            <span>{language.settingsWorkspace.personaManager.clearSelection}</span>
                                        {:else}
                                            <CheckIcon size={15} />
                                            <span>{language.settingsWorkspace.personaManager.selectAll}</span>
                                        {/if}
                                    </ShButton>
                                    {#if selectedCount > 0 && !allSelected}
                                        <ShButton
                                            data-persona-select-clear
                                            size="sm"
                                            variant="outline"
                                            aria-label={language.settingsWorkspace.personaManager.clearSelection}
                                            title={language.settingsWorkspace.personaManager.clearSelection}
                                            onclick={clearMultiSelection}
                                        >
                                            <XIcon size={15} />
                                        </ShButton>
                                    {/if}
                                    {#if selectedCount > 0}
                                        <ShDropdownMenu>
                                            <ShDropdownMenuTrigger
                                                data-persona-move-to-folder
                                                aria-label={language.settingsWorkspace.personaManager.moveToFolder}
                                                title={language.settingsWorkspace.personaManager.moveToFolder}
                                                class="risu-button-lift inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-md border border-darkborderc bg-darkbg/70 px-2.5 text-xs font-medium text-textcolor transition-colors hover:bg-selected/40 focus-visible:outline-2 focus-visible:outline-borderc cursor-pointer"
                                            >
                                                <FolderInputIcon size={15} />
                                                <span>{language.settingsWorkspace.personaManager.moveToFolder}</span>
                                            </ShDropdownMenuTrigger>
                                            <ShDropdownMenuContent align="end">
                                                {#each currentFolders as folder (folder.id)}
                                                    <ShDropdownMenuItem onSelect={() => moveSelectedToFolder(folder.id)}>
                                                        <FolderInputIcon size={15} />
                                                        <span class="truncate">{folder.name}</span>
                                                    </ShDropdownMenuItem>
                                                {/each}
                                                <ShDropdownMenuItem onSelect={() => moveSelectedToFolder(null)}>
                                                    <FolderMinusIcon size={15} />
                                                    <span>{language.settingsWorkspace.personaManager.moveOutOfFolder}</span>
                                                </ShDropdownMenuItem>
                                                <ShDropdownMenuSeparator />
                                                <ShDropdownMenuItem onSelect={() => moveSelectedToFolder(createFolder())}>
                                                    <FolderPlusIcon size={15} />
                                                    <span>{language.settingsWorkspace.personaManager.moveToNewFolder}</span>
                                                </ShDropdownMenuItem>
                                            </ShDropdownMenuContent>
                                        </ShDropdownMenu>
                                    {/if}
                                    <ShButton
                                        data-persona-multi-delete
                                        size="sm"
                                        variant="destructive"
                                        disabled={!canBulkDelete}
                                        aria-label={language.settingsWorkspace.personaManager.deleteSelected}
                                        title={globalWouldBeEmpty ? language.settingsWorkspace.personaManager.keepOneGlobal : language.settingsWorkspace.personaManager.deleteSelected}
                                        onclick={() => void removeSelectedPersonas()}
                                    >
                                        <Trash2Icon size={15} />
                                        <span>{language.settingsWorkspace.personaManager.deleteSelected}{selectedCount > 0 ? ` (${selectedCount})` : ''}</span>
                                    </ShButton>
                                {/if}
                            </div>
                        </div>

                        {#if activeFolder}
                            {@const openFolderPersonas = personaGroups.get(activeFolder.id) ?? []}
                            {@const isRootDropOver = dropTarget === 'root'}
                            <div
                                role="group"
                                data-persona-folder-bar
                                data-folder-color={activeFolder.color ?? 'default'}
                                ondragover={(e) => {
                                    if (draggedPersonaIndex === null) return
                                    e.preventDefault()
                                    e.stopPropagation()
                                    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
                                    dropTarget = 'root'
                                }}
                                ondragleave={(e) => {
                                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                                    if (dropTarget === 'root') dropTarget = null
                                }}
                                ondrop={(e) => {
                                    e.preventDefault()
                                    e.stopPropagation()
                                    dropDraggedPersonaToFolder(null)
                                }}
                                class="persona-folder-bar {isRootDropOver ? 'drop-over' : personaFolderColorClass(activeFolder.color)}"
                            >
                                <button
                                    type="button"
                                    data-persona-folder-back
                                    aria-label={language.settingsWorkspace.personaManager.folderBack}
                                    title={language.settingsWorkspace.personaManager.folderBack}
                                    class="persona-folder-bar-btn"
                                    onclick={() => openFolder(null)}
                                >
                                    <ArrowLeftIcon size={16} />
                                </button>
                                {#if renamingFolderId === activeFolder.id}
                                    <input
                                        use:focusAndSelect
                                        data-persona-folder-name-input
                                        value={activeFolder.name ?? ''}
                                        aria-label={language.settingsWorkspace.personaManager.folderNameLabel}
                                        class="persona-folder-name-input"
                                        onkeydown={(e) => {
                                            if (e.key === 'Enter') commitFolderName(activeFolder, e.currentTarget.value)
                                            else if (e.key === 'Escape') { e.stopPropagation(); renamingFolderId = null }
                                        }}
                                        onblur={(e) => {
                                            if (renamingFolderId === activeFolder.id) commitFolderName(activeFolder, e.currentTarget.value)
                                        }}
                                    />
                                {:else}
                                    <button
                                        type="button"
                                        class="persona-folder-bar-title"
                                        title={isRootDropOver ? language.settingsWorkspace.personaManager.folderDropToRoot : `${activeFolder.name ?? ''} (${language.settingsWorkspace.personaManager.folderBack})`}
                                        onclick={() => openFolder(null)}
                                    >
                                        <span class="truncate">{isRootDropOver ? language.settingsWorkspace.personaManager.folderDropToRoot : (activeFolder.name ?? '')}</span>
                                        {#if !isRootDropOver}
                                            <span class="persona-folder-bar-count">{openFolderPersonas.length}</span>
                                        {/if}
                                    </button>
                                {/if}
                                <button
                                    type="button"
                                    data-persona-folder-color
                                    class="persona-folder-bar-btn"
                                    aria-label={`${activeFolder.name ?? ''} ${language.settingsWorkspace.personaManager.folderColor}`}
                                    title={language.settingsWorkspace.personaManager.folderColor}
                                    onclick={() => void pickFolderColor(activeFolder)}
                                >
                                    <PaletteIcon size={15} />
                                </button>
                                <button
                                    type="button"
                                    data-persona-folder-rename
                                    class="persona-folder-bar-btn"
                                    aria-label={`${activeFolder.name ?? ''} ${language.settingsWorkspace.personaManager.folderRename}`}
                                    title={language.settingsWorkspace.personaManager.folderRename}
                                    onclick={() => { renamingFolderId = activeFolder.id }}
                                >
                                    <PencilIcon size={15} />
                                </button>
                                <button
                                    type="button"
                                    data-persona-folder-delete
                                    class="persona-folder-bar-btn danger"
                                    aria-label={`${activeFolder.name ?? ''} ${language.settingsWorkspace.personaManager.folderDelete}`}
                                    title={language.settingsWorkspace.personaManager.folderDelete}
                                    onclick={() => void deleteFolder(activeFolder)}
                                >
                                    <TrashIcon size={15} />
                                </button>
                            </div>
                        {/if}

                        <!-- svelte-ignore a11y_no_static_element_interactions -->
                        <div
                            data-persona-grid
                            class="persona-grid"
                            class:selecting={selectionMode}
                            style:height={`${personaGridHeight}px`}
                            bind:this={gridElement}
                            onpointerdown={startGridMarquee}
                        >
                            {#if !activeFolder}
                                {#each currentFolders as folder (folder.id)}
                                    {@const folderPersonas = personaGroups.get(folder.id) ?? []}
                                    {@const containsActive = activePersonaFolderId === folder.id}
                                    {@const isDropOver = dropTarget === `folder:${folder.id}`}
                                    <button
                                        type="button"
                                        data-persona-folder-tile={folder.id}
                                        class="persona-tile persona-folder-tile"
                                        class:selected={containsActive}
                                        class:drop-over={isDropOver}
                                        aria-label={language.settingsWorkspace.personaManager.openFolderLabel(folder.name ?? '', folderPersonas.length)}
                                        title={`${folder.name ?? ''} (${folderPersonas.length})`}
                                        onclick={() => openFolder(folder.id)}
                                        ondragover={(e) => {
                                            if (draggedPersonaIndex === null) return
                                            e.preventDefault()
                                            e.stopPropagation()
                                            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
                                            dropTarget = `folder:${folder.id}`
                                        }}
                                        ondragleave={(e) => {
                                            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                                            if (dropTarget === `folder:${folder.id}`) dropTarget = null
                                        }}
                                        ondrop={(e) => {
                                            e.preventDefault()
                                            e.stopPropagation()
                                            dropDraggedPersonaToFolder(folder.id)
                                        }}
                                    >
                                        <span
                                            class="persona-thumb persona-folder-thumb {personaFolderColorClass(folder.color, true)}"
                                            data-folder-color={folder.color ?? 'default'}
                                        >
                                            {#if containsActive}
                                                <FolderOpenIcon size={24} class="text-primary" />
                                            {:else}
                                                <FolderIcon size={24} class="text-textcolor" />
                                            {/if}
                                            <span class="persona-folder-count-badge">{folderPersonas.length}</span>
                                        </span>
                                        <span data-persona-folder-tile-name class="persona-name">{folder.name ?? ''}</span>
                                    </button>
                                {/each}
                            {/if}

                            {#each visibleEntries as { persona, index: i } (persona.id ?? i)}
                                {@const isMultiSelected = selectionMode && multiSelectedIndices.has(i)}
                                {@const isDropOver = dropTarget === `persona:${i}`}
                                <button
                                    data-risu-idx={i}
                                    data-persona-multi-selected={isMultiSelected ? 'true' : undefined}
                                    draggable={!selectionMode}
                                    class="persona-tile"
                                    class:selected={selectionMode ? isMultiSelected : i === selectedIndex()}
                                    class:multi-selected={isMultiSelected}
                                    class:drop-over={isDropOver}
                                    aria-label={persona.name}
                                    aria-pressed={selectionMode ? isMultiSelected : undefined}
                                    title={persona.name}
                                    use:tooltip={persona.name}
                                    onclick={(event) => choosePersona(i, event)}
                                    ondragstart={(e) => onTileDragStart(e, i)}
                                    ondragend={onTileDragEnd}
                                    ondragover={(e) => {
                                        if (draggedPersonaIndex === null || draggedPersonaIndex === i) return
                                        e.preventDefault()
                                        e.stopPropagation()
                                        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
                                        dropTarget = `persona:${i}`
                                    }}
                                    ondragleave={(e) => {
                                        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                                        if (dropTarget === `persona:${i}`) dropTarget = null
                                    }}
                                    ondrop={(e) => {
                                        e.preventDefault()
                                        e.stopPropagation()
                                        dropDraggedPersonaOntoTile(i)
                                    }}
                                >
                                    <span class="persona-thumb">
                                        {#if persona.icon}
                                            {#await getCharImage(persona.icon, 'plain')}
                                                <span class="persona-placeholder"></span>
                                            {:then image}
                                                <img src={image} alt="" draggable="false" />
                                            {/await}
                                        {:else}
                                            <span class="persona-placeholder"></span>
                                        {/if}
                                        {#if selectionMode}
                                            <span class="persona-check-badge" class:checked={isMultiSelected} aria-hidden="true">
                                                {#if isMultiSelected}
                                                    <CheckIcon size={12} strokeWidth={3} />
                                                {/if}
                                            </span>
                                        {/if}
                                    </span>
                                    <span data-persona-tile-name class="persona-name">{persona.name || 'User'}</span>
                                </button>
                            {/each}

                            {#if activeFolder && visibleEntries.length === 0}
                                <p data-persona-folder-empty class="persona-folder-empty">{language.settingsWorkspace.personaManager.folderEmpty}</p>
                            {/if}

                            {#if !selectionMode}
                                <button
                                    data-persona-create
                                    class="persona-create"
                                    aria-label={language.settingsWorkspace.personaManager.create}
                                    title={language.settingsWorkspace.personaManager.create}
                                    use:tooltip={language.settingsWorkspace.personaManager.create}
                                    onclick={addPersona}
                                ><PlusIcon size={22} /></button>
                            {/if}
                            {#if marqueeRect}
                                <div
                                    data-persona-marquee
                                    class="persona-marquee-box"
                                    style={`left:${marqueeRect.left}px;top:${marqueeRect.top}px;width:${marqueeRect.width}px;height:${marqueeRect.height}px;`}
                                ></div>
                            {/if}
                        </div>
                        <button
                            data-persona-grid-resizer
                            class="persona-grid-resizer"
                            aria-label={language.settingsWorkspace.personaManager.resizeList}
                            title={language.settingsWorkspace.personaManager.resizeList}
                            use:tooltip={language.settingsWorkspace.personaManager.resizeList}
                            onpointerdown={startPersonaGridResize}
                            onkeydown={resizePersonaGridByKeyboard}
                        ><span></span></button>
                    </div>
                {/if}
            </div>

            {#if !(activeScope === 'character' && !currentCharacter)}
                <button
                    type="button"
                    data-persona-split-resizer
                    class="persona-split-resizer"
                    aria-label={language.settingsWorkspace.personaManager.resizeExplorer}
                    title={language.settingsWorkspace.personaManager.resizeExplorer}
                    use:tooltip={language.settingsWorkspace.personaManager.resizeExplorer}
                    onpointerdown={startExplorerResize}
                    onkeydown={resizeExplorerByKeyboard}
                ><span></span></button>
            {/if}

            <div class="persona-editor-pane" data-persona-editor-pane>
                {#if activeScope === 'character' && !currentCharacter}
                    <div class="persona-empty">{language.settingsWorkspace.personaManager.noCharacter}</div>
                {:else}
                    {#if activeScope === 'character' && activeStore().length === 0}
                        <div class="persona-empty compact">{language.settingsWorkspace.personaManager.noCharacterPersonas}</div>
                    {/if}

                    {#if editingPersona}
                        <div class="persona-editor">
                <div class="portrait-column">
                    <div class="portrait-wrap">
                        <button
                            class="portrait-button"
                            onclick={replacePersonaImage}
                            aria-label={language.settingsWorkspace.personaManager.changeImage}
                            title={language.settingsWorkspace.personaManager.changeImage}
                            use:tooltip={language.settingsWorkspace.personaManager.changeImage}
                        >
                            {#if editingPersona.icon}
                                {#await getCharImage(editingPersona.icon, editingPersona.largePortrait ? 'lgcss' : 'css')}
                                    <span class="persona-placeholder large"></span>
                                {:then imageStyle}
                                    <span class="persona-portrait" style={imageStyle}></span>
                                {/await}
                            {:else}
                                <span class="persona-placeholder large"></span>
                            {/if}
                        </button>
                        <button
                            data-persona-portrait-mode
                            class="portrait-mode-button"
                            aria-label={editingPersona.largePortrait
                                ? language.settingsWorkspace.personaManager.useSquareImage
                                : language.settingsWorkspace.personaManager.usePortraitImage}
                            title={editingPersona.largePortrait
                                ? language.settingsWorkspace.personaManager.useSquareImage
                                : language.settingsWorkspace.personaManager.usePortraitImage}
                            use:tooltip={editingPersona.largePortrait
                                ? language.settingsWorkspace.personaManager.useSquareImage
                                : language.settingsWorkspace.personaManager.usePortraitImage}
                            onclick={togglePortraitMode}
                        ><SolarBoldIcon name="smartphone-rotate-2" size={17} /></button>
                        <button
                            data-persona-portrait-open
                            class="portrait-mode-button portrait-ai-button"
                            aria-label={language.settingsWorkspace.personaManager.portrait.launch}
                            title={language.settingsWorkspace.personaManager.portrait.launch}
                            use:tooltip={language.settingsWorkspace.personaManager.portrait.launch}
                            onclick={openPortraitDialog}
                        ><BrushIcon size={16} /></button>
                    </div>
                </div>
                <div class="fields">
                    <label data-persona-field="name" class="field-row">
                        <span class="field-label">{language.name} <Help key="personaName" /></span>
                        <TextInput className="field-input" placeholder="User" bind:value={editingPersona.name} />
                    </label>
                    <label data-persona-field="note" class="field-row">
                        <span class="field-label">{language.note} <Help key="personaNote" /></span>
                        <TextInput className="field-input" bind:value={editingPersona.note} placeholder={language.personaNotePlaceholder} />
                    </label>
                </div>
                <PersonaToggleDesigner
                    personaKey={editingPersona.id ?? `${activeScope}:${selectedIndex()}`}
                    value={editingPersona.customModuleToggle ?? ''}
                    previewValues={effectivePreviewValues}
                    onChange={updatePersonaToggles}
                    onPreviewValueChange={updatePreviewValue}
                    onResetPreview={resetPreviewValues}
                    onInsertSnippet={(snippet) => void insertDescriptionSnippet(snippet)}
                />
                <section data-persona-description class="description-section">
                    <div class="description-heading">
                        <span class="field-label">{language.description} <Help key="personaDescription" /></span>
                        <div class="description-heading-actions">
                            <ShButton
                                size="sm"
                                variant="outline"
                                data-persona-condition-open
                                disabled={toggleMeta.definitions.length === 0}
                                title={toggleMeta.definitions.length === 0 ? toggleLabels.conditionBuilderEmpty : toggleLabels.conditionBuilder}
                                onclick={openConditionDialog}
                            >
                                <BracesIcon size={14} />
                                <span>{toggleLabels.conditionBuilder}</span>
                            </ShButton>
                            <div class="description-mode-tabs" role="group" aria-label={language.promptV2.editorMode}>
                                <button
                                    type="button"
                                    data-persona-description-mode="source"
                                    aria-pressed={descriptionEditorMode === 'source'}
                                    onclick={() => setDescriptionEditorMode('source')}
                                >{toggleLabels.cbsSourceMode}</button>
                                <button
                                    type="button"
                                    data-persona-description-mode="visual"
                                    aria-pressed={descriptionEditorMode === 'visual'}
                                    onclick={() => setDescriptionEditorMode('visual')}
                                >{toggleLabels.cbsVisualMode}</button>
                            </div>
                            <button
                                class="popup-editor-button"
                                aria-label={language.settingsWorkspace.personaManager.openDescriptionEditor}
                                title={language.settingsWorkspace.personaManager.openDescriptionEditor}
                                use:tooltip={language.settingsWorkspace.personaManager.openDescriptionEditor}
                                onclick={openDescriptionEditor}
                            ><Maximize2Icon size={16} /></button>
                        </div>
                    </div>
                    <div class="description-editor" style:height={`${descriptionHeight}px`}>
                        {#if descriptionEditorMode === 'visual'}
                            <CbsConditionView
                                value={editingPersona.personaPrompt}
                                onInput={(next) => {
                                    if (!editingPersona) return
                                    editingPersona.personaPrompt = next
                                    syncGlobalLegacyFields()
                                }}
                                onblur={() => void requestImmediateSave()}
                                variableLabels={toggleMeta.variableLabels}
                                switchVariables={toggleMeta.switchVariables}
                                selectOptionLabels={toggleMeta.selectOptionLabels}
                                previewSegments={descriptionPreviewSegments}
                                showVariableSidebar={false}
                                allowBlockActions
                                onSelectionChange={(selection) => {
                                    descriptionSelection = selection
                                    descriptionSelectionKnown = true
                                }}
                            />
                        {:else}
                            <div class="description-source-wrap">
                                {#if hasDescriptionPreview && !descriptionFocused}
                                    <pre class="description-source-preview" bind:this={descriptionPreviewEl} aria-hidden="true">{#each descriptionPreviewSegments as segment}<span
                                        class:description-preview--active={segment.state === 'active'}
                                        class:description-preview--inactive={segment.state === 'inactive'}
                                    >{segment.text}</span>{/each}{'\n'}</pre>
                                {/if}
                                <textarea
                                    class="description-source-field"
                                    class:description-source-field--preview={hasDescriptionPreview && !descriptionFocused}
                                    data-persona-description-source
                                    bind:this={descriptionField}
                                    bind:value={editingPersona.personaPrompt}
                                    autocomplete="off"
                                    spellcheck="false"
                                    placeholder="Put the description of this persona here."
                                    onfocus={() => {
                                        descriptionFocused = true
                                        updateDescriptionSelection()
                                    }}
                                    onblur={() => {
                                        descriptionFocused = false
                                        void requestImmediateSave()
                                    }}
                                    onselect={updateDescriptionSelection}
                                    onclick={updateDescriptionSelection}
                                    onkeyup={updateDescriptionSelection}
                                    onscroll={syncDescriptionPreviewScroll}
                                ></textarea>
                            </div>
                        {/if}
                    </div>
                    <button
                        data-persona-description-resizer
                        class="description-resizer"
                        aria-label={language.settingsWorkspace.personaManager.resizeDescription}
                        title={language.settingsWorkspace.personaManager.resizeDescription}
                        use:tooltip={language.settingsWorkspace.personaManager.resizeDescription}
                        onpointerdown={startDescriptionResize}
                        onkeydown={resizeDescriptionByKeyboard}
                    ><span></span></button>
                    <div class="builder-launch">
                        <ShButton
                            data-persona-builder-open
                            variant="soft-primary"
                            size="sm"
                            onclick={openPersonaBuilder}
                        ><SparklesIcon size={15} />{language.settingsWorkspace.personaManager.builder.launch}</ShButton>
                    </div>
                </section>
                <div class="action-toolbar" aria-label={language.persona}>
                    <button
                        class="icon-button"
                        aria-label={language.settingsWorkspace.personaManager.duplicate}
                        title={language.settingsWorkspace.personaManager.duplicate}
                        use:tooltip={language.settingsWorkspace.personaManager.duplicate}
                        onclick={duplicateGlobalPersona}
                    ><SolarBoldIcon name="copy" size={18} /></button>
                    {#if activeScope === 'global'}
                        <button
                            class="icon-button"
                            disabled={!currentCharacter}
                            aria-label={language.settingsWorkspace.personaManager.cloneToCharacter}
                            title={language.settingsWorkspace.personaManager.cloneToCharacter}
                            use:tooltip={language.settingsWorkspace.personaManager.cloneToCharacter}
                            onclick={cloneGlobalPersonaToCharacter}
                        ><SolarBoldIcon name="people-nearby" size={19} /></button>
                    {:else}
                        <button
                            class="icon-button"
                            aria-label={language.settingsWorkspace.personaManager.cloneToGlobal}
                            title={language.settingsWorkspace.personaManager.cloneToGlobal}
                            use:tooltip={language.settingsWorkspace.personaManager.cloneToGlobal}
                            onclick={cloneCharacterPersonaToGlobal}
                        ><SolarBoldIcon name="earth" size={19} /></button>
                    {/if}
                    <button
                        class="icon-button"
                        aria-label={language.settingsWorkspace.personaManager.export}
                        title={language.settingsWorkspace.personaManager.export}
                        use:tooltip={language.settingsWorkspace.personaManager.export}
                        onclick={() => exportUserPersona(editingPersona!)}
                    ><SolarBoldIcon name="export" size={18} /></button>
                    <button
                        class="icon-button"
                        aria-label={language.settingsWorkspace.personaManager.import}
                        title={language.settingsWorkspace.personaManager.import}
                        use:tooltip={language.settingsWorkspace.personaManager.import}
                        onclick={importPersona}
                    ><SolarBoldIcon name="import" size={18} /></button>
                    <button
                        class="icon-button danger"
                        disabled={activeScope === 'global' && activeStore().length === 1}
                        aria-label={language.settingsWorkspace.personaManager.remove}
                        title={language.settingsWorkspace.personaManager.remove}
                        use:tooltip={language.settingsWorkspace.personaManager.remove}
                        onclick={removePersona}
                    ><SolarBoldIcon name="trash-bin-trash" size={18} /></button>
                </div>
            </div>
                    {/if}
                {/if}
            </div>
        </div>
    </div>
</SettingPage>

{#if personaBuilderTarget}
    <PersonaBuilder
        bind:open={personaBuilderOpen}
        personaId={personaBuilderTarget.id}
        personaName={personaBuilderTarget.name}
        currentDescription={personaBuilderTarget.personaPrompt}
        initialMetadata={personaBuilderTarget.builderMetadata}
        resolvePersonaIcon={(icon) => getCharImage(icon, 'plain')}
        onCopyDraft={copyPersonaBuilderDraft}
    />
{/if}

{#if portraitTarget}
    <PersonaPortraitDialog bind:open={portraitOpen} persona={portraitTarget} onAssign={assignPortrait} />
{/if}

<ShDialog bind:open={conditionDialogOpen} size="lg" closeOnEscape>
    {#snippet title()}{toggleLabels.conditionBuilderTitle}{/snippet}
    <div class="persona-condition-dialog" data-persona-condition-dialog>
        <div class="persona-condition-header">
            <p>{toggleLabels.conditionBuilderHint}</p>
            {#if conditionItems.length > 1}
                <select class="persona-condition-control" bind:value={conditionJoin} aria-label={language.promptV2.conditionJoin}>
                    <option value="and">{language.promptV2.matchAll}</option>
                    <option value="or">{language.promptV2.matchAny}</option>
                </select>
            {/if}
        </div>
        {#if toggleMeta.definitions.length === 0}
            <p class="persona-condition-empty">{toggleLabels.conditionBuilderEmpty}</p>
        {:else}
            <div class="persona-condition-list">
                {#each conditionItems as condition, conditionIndex}
                    {@const definition = toggleMeta.definitions.find((entry) => entry.key === condition.key)}
                    <div class="persona-condition-row">
                        <span class="persona-condition-index">{conditionIndex + 1}</span>
                        <select
                            class="persona-condition-control grow"
                            value={condition.key}
                            aria-label={language.promptV2.rawVariableKey}
                            onchange={(event) => selectConditionVariable(conditionIndex, event.currentTarget.value)}
                        >
                            {#if !definition}<option value={condition.key}>{condition.key}</option>{/if}
                            {#each toggleMeta.definitions as entry}
                                <option value={entry.key}>{entry.group ? `${entry.group} / ` : ''}{entry.label}</option>
                            {/each}
                        </select>
                        <select
                            class="persona-condition-control op"
                            value={condition.operator}
                            aria-label={language.promptV2.conditionOperator}
                            onchange={(event) => updateConditionItem(conditionIndex, { operator: event.currentTarget.value as PromptV2Operator })}
                        >
                            <option value="is">=</option>
                            <option value="isnot">≠</option>
                            <option value="greater">&gt;</option>
                            <option value="greaterequal">≥</option>
                            <option value="less">&lt;</option>
                            <option value="lessequal">≤</option>
                        </select>
                        {#if definition?.type === 'switch'}
                            <select
                                class="persona-condition-control val"
                                value={condition.value}
                                aria-label={language.promptV2.conditionValue}
                                onchange={(event) => updateConditionItem(conditionIndex, { value: event.currentTarget.value })}
                            >
                                <option value="1">{language.promptV2.on}</option>
                                <option value="0">{language.promptV2.off}</option>
                            </select>
                        {:else if definition?.type === 'select' && definition.options.length > 0}
                            <select
                                class="persona-condition-control val"
                                value={condition.value}
                                aria-label={language.promptV2.conditionValue}
                                onchange={(event) => updateConditionItem(conditionIndex, { value: event.currentTarget.value })}
                            >
                                {#each definition.options as option, optionIndex}
                                    <option value={String(optionIndex)}>{option}</option>
                                {/each}
                            </select>
                        {:else}
                            <input
                                class="persona-condition-control val"
                                value={condition.value}
                                aria-label={language.promptV2.conditionValue}
                                oninput={(event) => updateConditionItem(conditionIndex, { value: event.currentTarget.value })}
                            />
                        {/if}
                        <ShButton
                            size="icon-sm"
                            variant="ghost"
                            disabled={conditionItems.length <= 1}
                            onclick={() => removeConditionItem(conditionIndex)}
                            title={language.remove}
                            aria-label={language.remove}
                        ><Trash2Icon size={15} /></ShButton>
                    </div>
                {/each}
            </div>
            <div class="persona-condition-actions">
                <ShButton size="sm" variant="ghost" onclick={addConditionItem}>
                    <PlusIcon size={14} />{language.promptV2.addCondition}
                </ShButton>
                <ShButton size="sm" data-persona-condition-insert onclick={() => void insertConditionBlock()}>
                    <BracesIcon size={14} />
                    {descriptionSelection.start === descriptionSelection.end ? language.promptV2.insertAtCursor : language.promptV2.wrapSelection}
                </ShButton>
            </div>
        {/if}
    </div>
</ShDialog>

<style>
    .persona-workspace-host {
        container-type: inline-size;
        container-name: persona-workspace;
        display: flex;
        flex-direction: column;
        flex: 1;
        width: 100%;
        min-width: 0;
        min-height: 0;
    }
    .persona-workspace {
        display: flex;
        flex-direction: column;
        flex: 1;
        width: 100%;
        min-width: 0;
        min-height: 0;
    }
    .persona-explorer-pane,
    .persona-editor-pane {
        display: flex;
        flex-direction: column;
        min-width: 0;
    }
    .persona-split-resizer {
        display: none;
    }
    .persona-scope-tabs { display: flex; gap: .25rem; min-width: 0; margin-bottom: .75rem; padding: .25rem; overflow-x: auto; border: 1px solid var(--color-darkborderc); border-radius: var(--risu-radius-xl); background: var(--color-surface-raised); flex-shrink: 0; }
    .persona-scope-tabs button { flex: 1 1 0; display: inline-flex; align-items: center; justify-content: center; gap: .4rem; min-width: 5.5rem; padding: .52rem .75rem; border-radius: calc(var(--risu-radius-lg) * 1.1); color: var(--color-textcolor2); font-size: .84rem; font-weight: 650; }
    .persona-scope-tabs button.active { color: var(--color-textcolor); background: var(--color-selected); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-borderc) 40%, transparent); }
    .persona-grid-shell { display: flex; flex-direction: column; width: 100%; min-height: 0; }
    .persona-grid-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; margin-bottom: .5rem; min-height: 2rem; flex-shrink: 0; }
    .persona-toolbar-status { display: flex; align-items: center; min-width: 0; font-size: .8rem; line-height: 1.35; }
    .persona-toolbar-hint { color: var(--color-textcolor2); }
    .persona-toolbar-count { color: var(--color-primary); font-weight: 650; font-variant-numeric: tabular-nums; }
    .persona-toolbar-warning { color: var(--color-draculared); font-weight: 600; }
    .persona-toolbar-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: .375rem; margin-left: auto; }
    .persona-folder-bar {
        display: flex;
        align-items: center;
        gap: .25rem;
        margin-bottom: .5rem;
        padding: .25rem .35rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: var(--risu-radius-lg);
        background: color-mix(in srgb, var(--color-darkbutton) 65%, var(--color-surface-raised));
        color: var(--color-textcolor);
        transition: border-color .15s ease, background .15s ease, box-shadow .15s ease;
        flex-shrink: 0;
    }
    .persona-folder-bar[data-folder-color='red'] { background: rgb(127 29 29 / 0.9); }
    .persona-folder-bar[data-folder-color='yellow'] { background: rgb(113 63 18 / 0.9); }
    .persona-folder-bar[data-folder-color='green'] { background: rgb(20 83 45 / 0.9); }
    .persona-folder-bar[data-folder-color='blue'] { background: rgb(30 58 138 / 0.9); }
    .persona-folder-bar[data-folder-color='indigo'] { background: rgb(49 46 129 / 0.9); }
    .persona-folder-bar[data-folder-color='purple'] { background: rgb(88 28 135 / 0.9); }
    .persona-folder-bar[data-folder-color='pink'] { background: rgb(131 24 67 / 0.9); }
    .persona-folder-bar.drop-over {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-selected) 68%, transparent);
        box-shadow: 0 0 0 1px var(--color-primary);
    }
    .persona-folder-bar-btn {
        display: grid;
        place-items: center;
        flex-shrink: 0;
        width: 1.85rem;
        height: 1.85rem;
        border-radius: var(--risu-radius-md, .4rem);
        color: var(--color-textcolor2);
        cursor: pointer;
        transition: color .14s ease, background .14s ease;
    }
    .persona-folder-bar-btn:hover {
        color: var(--color-primary);
        background: color-mix(in srgb, var(--color-selected) 45%, transparent);
    }
    .persona-folder-bar-btn.danger:hover {
        color: var(--color-draculared);
        background: color-mix(in srgb, var(--color-draculared) 14%, transparent);
    }
    .persona-folder-bar-title {
        display: flex;
        flex: 1 1 0;
        min-width: 0;
        align-items: center;
        gap: .4rem;
        padding: .2rem .35rem;
        border-radius: var(--risu-radius-md, .4rem);
        font-size: .84rem;
        font-weight: 600;
        text-align: left;
        cursor: pointer;
    }
    .persona-folder-bar-count {
        flex-shrink: 0;
        font-size: .75rem;
        font-variant-numeric: tabular-nums;
        color: var(--color-textcolor2);
    }
    .persona-folder-name-input {
        flex: 1 1 0;
        min-width: 0;
        padding: .22rem .5rem;
        border: 1px solid var(--color-borderc);
        border-radius: var(--risu-radius-md, .4rem);
        background: var(--color-bgcolor);
        color: var(--color-textcolor);
        font-size: .84rem;
        outline: none;
    }
    .persona-grid {
        position: relative;
        display: flex;
        flex-wrap: wrap;
        align-content: flex-start;
        gap: .65rem;
        width: 100%;
        overflow-y: auto;
        padding: 1rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.3);
        background: var(--color-surface-raised);
        scrollbar-gutter: stable;
        scrollbar-width: thin;
        scrollbar-color: color-mix(in srgb, var(--color-textcolor2) 40%, transparent) transparent;
    }
    .persona-grid.selecting { user-select: none; cursor: crosshair; border-color: color-mix(in srgb, var(--color-primary) 42%, var(--color-darkborderc)); }
    .persona-marquee-box { position: absolute; z-index: 4; pointer-events: none; border: 1px solid var(--color-primary); border-radius: var(--risu-radius-sm, .25rem); background: color-mix(in srgb, var(--color-primary) 16%, transparent); }
    .persona-grid-resizer { width: 100%; height: .75rem; display: grid; place-items: center; cursor: row-resize; touch-action: none; }
    .persona-grid-resizer span { width: 2.75rem; height: .2rem; border-radius: 999px; background: var(--color-darkborderc); transition: width .15s ease, background .15s ease; }
    .persona-grid-resizer:hover span, .persona-grid-resizer:focus-visible span { width: 3.5rem; background: var(--color-borderc); }
    .persona-tile { flex: 0 0 auto; display: flex; flex-direction: column; align-items: center; gap: .3rem; width: 5rem; min-width: 0; transition: transform .16s ease; }
    .persona-thumb, .persona-create { position: relative; flex: 0 0 auto; width: 5rem; height: 5rem; overflow: hidden; border: 2px solid transparent; border-radius: calc(var(--risu-radius-lg) * 1.1); background: var(--color-textcolor2); box-shadow: var(--risu-shadow-floating, 0 .4rem 1rem color-mix(in srgb, var(--color-shadow) 12%, transparent)); transition: border-color .16s ease, transform .16s ease, background .16s ease, box-shadow .16s ease; }
    .persona-folder-thumb { display: grid; place-items: center; border-color: var(--color-darkborderc); background: var(--color-darkbutton); box-shadow: none; }
    .persona-folder-thumb[data-folder-color='red'] { background: rgb(127 29 29 / 0.8); }
    .persona-folder-thumb[data-folder-color='yellow'] { background: rgb(113 63 18 / 0.8); }
    .persona-folder-thumb[data-folder-color='green'] { background: rgb(20 83 45 / 0.8); }
    .persona-folder-thumb[data-folder-color='blue'] { background: rgb(30 58 138 / 0.8); }
    .persona-folder-thumb[data-folder-color='indigo'] { background: rgb(49 46 129 / 0.8); }
    .persona-folder-thumb[data-folder-color='purple'] { background: rgb(88 28 135 / 0.8); }
    .persona-folder-thumb[data-folder-color='pink'] { background: rgb(131 24 67 / 0.8); }
    .persona-folder-count-badge {
        position: absolute;
        top: .3rem;
        right: .3rem;
        padding: 0 .35rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-darkbg) 86%, transparent);
        color: var(--color-textcolor);
        font-size: .65rem;
        font-weight: 650;
        line-height: 1.05rem;
        font-variant-numeric: tabular-nums;
    }
    .persona-folder-empty {
        grid-column: 1 / -1;
        width: 100%;
        margin: .5rem 0;
        color: var(--color-textcolor2);
        font-size: .8rem;
        text-align: center;
    }
    .persona-tile:hover, .persona-create:hover { transform: translateY(-1px); }
    .persona-tile.selected .persona-thumb { border-color: var(--color-primary); }
    .persona-tile.drop-over .persona-thumb { border-color: var(--color-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 38%, transparent); transform: scale(1.04); }
    .persona-tile.multi-selected .persona-thumb { box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 30%, transparent), var(--risu-shadow-floating, 0 .4rem 1rem color-mix(in srgb, var(--color-shadow) 12%, transparent)); }
    .persona-check-badge { position: absolute; top: .3rem; right: .3rem; width: 1.25rem; height: 1.25rem; display: grid; place-items: center; border: 1.5px solid color-mix(in srgb, var(--color-textcolor) 65%, transparent); border-radius: 999px; background: color-mix(in srgb, var(--color-darkbg) 72%, transparent); color: var(--color-primary-foreground, var(--color-darkbg)); transition: background .14s ease, border-color .14s ease, transform .14s ease; }
    .persona-check-badge.checked { border-color: var(--color-primary); background: var(--color-primary); transform: scale(1.04); }
    .persona-name { display: block; width: 100%; overflow: hidden; color: var(--color-textcolor2); font-size: .75rem; line-height: 1.2; text-align: center; text-overflow: ellipsis; white-space: nowrap; }
    .persona-tile.selected .persona-name { color: var(--color-textcolor); font-weight: 650; }
    .persona-create { display: grid; place-items: center; border-color: var(--color-darkborderc); color: var(--color-textcolor2); background: color-mix(in srgb, var(--color-selected) 34%, var(--color-darkbg)); box-shadow: none; }
    .persona-create:hover { border-color: var(--color-borderc); color: var(--color-textcolor); background: var(--color-selected); }
    .persona-thumb img, .persona-placeholder, .persona-portrait { display: block; width: 100%; height: 100%; object-fit: cover; object-position: top; }
    .persona-placeholder { background: color-mix(in srgb, var(--color-textcolor2) 65%, var(--color-darkbg)); }
    .persona-editor { display: grid; grid-template-columns: 8.5rem minmax(0, 1fr); gap: 1rem 1.25rem; width: 100%; margin-top: .75rem; padding: 1rem; border: 1px solid var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * 1.3); background: var(--color-surface-raised); }
    .portrait-column { min-width: 0; }
    .portrait-wrap { position: relative; width: 8.5rem; height: 8.5rem; }
    .portrait-button, .persona-placeholder.large { width: 8.5rem; height: 8.5rem; overflow: hidden; border-radius: calc(var(--risu-radius-lg) * 1.2); }
    .portrait-button { display: block; box-shadow: var(--risu-shadow-overlay, 0 .5rem 1.5rem color-mix(in srgb, var(--color-shadow) 16%, transparent)); }
    .portrait-mode-button { position: absolute; right: .45rem; bottom: .45rem; width: 2rem; height: 2rem; display: grid; place-items: center; border: 1px solid color-mix(in srgb, var(--color-textcolor) 26%, transparent); border-radius: var(--risu-radius-lg); color: var(--color-textcolor); background: color-mix(in srgb, var(--color-darkbg) 86%, transparent); box-shadow: var(--risu-shadow-floating, 0 .3rem .8rem color-mix(in srgb, var(--color-shadow) 28%, transparent)); backdrop-filter: blur(6px); }
    .portrait-mode-button:hover { background: var(--color-selected); }
    .portrait-ai-button { right: auto; left: .45rem; }
    .fields { display: flex; min-width: 0; flex-direction: column; justify-content: center; gap: .75rem; }
    .field-row { display: grid; grid-template-columns: 4.25rem minmax(0, 1fr); align-items: center; gap: .75rem; }
    .field-label { display: inline-flex; align-items: center; gap: .2rem; color: var(--color-textcolor2); font-size: .82rem; white-space: nowrap; }
    .field-row :global(.field-input) { min-width: 0; margin: 0; }
    .description-section { grid-column: 1 / -1; min-width: 0; }
    .description-heading { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; min-height: 2rem; margin-bottom: .35rem; }
    .description-heading-actions { display: inline-flex; flex-wrap: wrap; align-items: center; gap: .4rem; margin-left: auto; }
    .description-mode-tabs { display: inline-flex; align-items: center; gap: .15rem; padding: .18rem; border: 1px solid var(--color-darkborderc); border-radius: var(--risu-radius-lg); background: var(--color-darkbg); }
    .description-mode-tabs button { min-height: 1.7rem; padding: .15rem .55rem; border-radius: calc(var(--risu-radius-lg) * 0.8); color: var(--color-textcolor2); font-size: .75rem; font-weight: 600; cursor: pointer; }
    .description-mode-tabs button[aria-pressed='true'] { color: var(--color-textcolor); background: var(--color-selected); }
    .popup-editor-button { width: 2rem; height: 2rem; display: grid; place-items: center; border-radius: calc(var(--risu-radius-lg) * 0.9); color: var(--color-textcolor2); }
    .popup-editor-button:hover { color: var(--color-textcolor); background: var(--color-selected); }
    .description-editor { min-height: 10rem; overflow: hidden; border: 1px solid var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * 1.1); background: var(--color-surface-inset); }
    .description-editor:focus-within { border-color: var(--color-borderc); }
    .description-editor :global(> div) { height: 100%; min-height: 0; }
    .description-source-wrap { position: relative; width: 100%; height: 100%; }
    .description-source-preview,
    .description-source-field { width: 100%; height: 100%; margin: 0; padding: .6rem .85rem; font-family: inherit; font-size: .88rem; line-height: 1.6; white-space: pre-wrap; overflow-wrap: break-word; overflow-y: auto; }
    .description-source-preview { position: absolute; inset: 0; pointer-events: none; color: var(--color-textcolor); overflow: hidden; }
    .description-preview--active { color: color-mix(in srgb, var(--color-info) 86%, var(--color-textcolor)); }
    .description-preview--inactive { color: color-mix(in srgb, var(--color-textcolor2) 42%, var(--color-bgcolor)); opacity: .7; }
    .description-source-field { position: relative; z-index: 1; border: 0; background: transparent; color: var(--color-textcolor); resize: none; outline: none; }
    .description-source-field--preview { color: transparent; caret-color: var(--color-textcolor); }
    .persona-condition-dialog { display: flex; flex-direction: column; gap: .8rem; }
    .persona-condition-header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; }
    .persona-condition-header p,
    .persona-condition-empty { margin: 0; color: var(--color-textcolor2); font-size: .82rem; line-height: 1.45; }
    .persona-condition-list { display: flex; flex-direction: column; gap: .45rem; }
    .persona-condition-row { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
    .persona-condition-index { width: 1.25rem; color: var(--color-textcolor2); font-size: .78rem; text-align: center; font-variant-numeric: tabular-nums; }
    .persona-condition-control { height: 2.1rem; min-width: 0; padding: 0 .55rem; border: 1px solid var(--color-darkborderc); border-radius: var(--risu-radius-md, .4rem); background: var(--color-surface-inset); color: var(--color-textcolor); font-size: .82rem; outline: none; }
    .persona-condition-control.grow { flex: 1 1 10rem; }
    .persona-condition-control.op { flex: 0 0 4.2rem; }
    .persona-condition-control.val { flex: 1 1 7.5rem; }
    .persona-condition-control:focus { border-color: var(--color-borderc); }
    .persona-condition-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; padding-top: .45rem; border-top: 1px solid var(--color-darkborderc); }
    .description-resizer { width: 100%; height: .75rem; display: grid; place-items: center; cursor: row-resize; touch-action: none; }
    .description-resizer span { width: 2.75rem; height: .2rem; border-radius: 999px; background: var(--color-darkborderc); transition: width .15s ease, background .15s ease; }
    .description-resizer:hover span, .description-resizer:focus-visible span { width: 3.5rem; background: var(--color-borderc); }
    .builder-launch { display: flex; justify-content: flex-end; margin-top: .25rem; }
    .action-toolbar { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: .45rem; padding-top: .85rem; border-top: 1px solid var(--color-darkborderc); }
    .icon-button { width: 2.35rem; height: 2.35rem; display: grid; place-items: center; border: 1px solid var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * 1.16); color: var(--color-textcolor2); background: color-mix(in srgb, var(--color-darkbg) 78%, transparent); transition: color .15s ease, border-color .15s ease, background .15s ease, transform .15s ease; }
    .icon-button:hover:not(:disabled) { transform: translateY(-1px); border-color: var(--color-borderc); color: var(--color-textcolor); background: var(--color-selected); }
    .icon-button.danger:hover:not(:disabled) { border-color: color-mix(in srgb, var(--color-draculared) 70%, var(--color-darkborderc)); color: var(--color-draculared); background: color-mix(in srgb, var(--color-draculared) 12%, var(--color-darkbg)); }
    .icon-button:disabled { cursor: not-allowed; opacity: .38; }
    .persona-empty { padding: 2.5rem 1rem; border: 1px dashed var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * 1.3); color: var(--color-textcolor2); text-align: center; }
    .persona-empty.compact { margin-top: .75rem; padding: 1rem; }

    @container persona-workspace (min-width: 780px) {
        .persona-workspace {
            flex-direction: row;
            align-items: stretch;
            overflow: hidden;
        }
        .persona-explorer-pane {
            flex: 0 0 var(--persona-explorer-width, 328px);
            width: var(--persona-explorer-width, 328px);
            min-width: 240px;
            max-width: min(520px, 50%);
            min-height: 0;
            overflow: hidden;
        }
        .persona-explorer-pane .persona-grid-shell {
            flex: 1;
            min-height: 0;
        }
        .persona-explorer-pane .persona-grid {
            display: grid;
            grid-template-columns: repeat(auto-fill, minmax(4.5rem, 1fr));
            justify-items: center;
            align-content: start;
            flex: 1;
            min-height: 0;
            height: auto !important;
            gap: .55rem;
            padding: .75rem;
        }
        .persona-explorer-pane .persona-tile {
            width: 100%;
            max-width: 5rem;
        }
        .persona-explorer-pane .persona-thumb,
        .persona-explorer-pane .persona-create {
            width: 4.5rem;
            height: 4.5rem;
        }
        .persona-explorer-pane .persona-grid-resizer {
            display: none;
        }
        .persona-split-resizer {
            display: grid;
            place-items: center;
            flex: 0 0 .9rem;
            width: .9rem;
            cursor: col-resize;
            touch-action: none;
        }
        .persona-split-resizer span {
            width: .2rem;
            height: 3rem;
            border-radius: 999px;
            background: var(--color-darkborderc);
            transition: height .15s ease, background .15s ease;
        }
        .persona-split-resizer:hover span,
        .persona-split-resizer:focus-visible span {
            height: 4.25rem;
            background: var(--color-borderc);
        }
        .persona-editor-pane {
            flex: 1 1 0;
            min-width: 0;
            min-height: 0;
            overflow-y: auto;
            padding-right: .15rem;
            scrollbar-gutter: stable;
            scrollbar-width: thin;
            scrollbar-color: color-mix(in srgb, var(--color-textcolor2) 40%, transparent) transparent;
        }
        .persona-editor-pane .persona-editor {
            margin-top: 0;
        }
        .persona-editor-pane .persona-empty.compact {
            margin-top: 0;
        }
    }

    @media (max-width: 600px) {
        .persona-editor { grid-template-columns: 1fr; }
        .portrait-column { display: flex; justify-content: center; }
        .description-section, .action-toolbar { grid-column: 1; }
        .field-row { grid-template-columns: 3.75rem minmax(0, 1fr); }
    }
</style>
