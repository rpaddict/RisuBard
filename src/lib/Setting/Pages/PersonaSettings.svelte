<script lang="ts">
    import { onDestroy, onMount, tick, untrack } from 'svelte'
    import Sortable from 'sortablejs/modular/sortable.core.esm.js'
    import { v4 } from 'uuid'
    import { BracesIcon, BrushIcon, CheckIcon, HandIcon, Maximize2Icon, PlusIcon, SparklesIcon, Trash2Icon, XIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import SettingPage from 'src/lib/UI/GUI/SettingPage.svelte'
    import Help from 'src/lib/Others/Help.svelte'
    import TextInput from 'src/lib/UI/GUI/TextInput.svelte'
    import CbsConditionView from 'src/lib/UI/GUI/CbsConditionView.svelte'
    import ShDialog from 'src/lib/UI/GUI/ShDialog.svelte'
    import SolarBoldIcon from 'src/lib/UI/Icons/SolarBoldIcon.svelte'
    import ShButton from 'src/lib/UI/GUI/ShButton.svelte'
    import PersonaBuilder from '../../Others/PersonaBuilder.svelte'
    import PersonaPortraitDialog from '../../Others/PersonaPortraitDialog.svelte'
    import PersonaToggleDesigner from '../../Others/PersonaToggleDesigner.svelte'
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
    import { buildPersonaToggleEditorMeta } from 'src/ts/personaToggleDesigner'
    import {
        createPromptV2BodyPreviewSegments,
        createPromptV2PreviewValues,
        insertPromptV2BodyCondition,
        type PromptV2Condition,
        type PromptV2Join,
        type PromptV2Operator,
    } from 'src/ts/promptV2'
    import { saveImage, type RisuPersona } from 'src/ts/storage/database.svelte'
    import { sortableOptions } from 'src/ts/util'

    type PersonaManagerScope = 'global' | 'character'
    type PersonaDescriptionEditorMode = 'source' | 'visual'
    const PERSONA_GRID_HEIGHT_KEY = 'risubard-persona-grid-height'
    const PERSONA_DESCRIPTION_HEIGHT_KEY = 'risubard-persona-description-height'
    const PERSONA_DESCRIPTION_MODE_KEY = 'risubard-persona-description-mode'
    const MIN_PERSONA_GRID_HEIGHT = 112
    const MAX_PERSONA_GRID_HEIGHT = 520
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
    let sortable: Sortable | null = null
    let personaGridHeight = $state(204)
    let descriptionHeight = $state(240)
    let popupEditorTimer: ReturnType<typeof setInterval> | null = null
    let stopPersonaGridResize: (() => void) | null = null
    let stopDescriptionResize: (() => void) | null = null
    let personaBuilderOpen = $state(false)
    let personaBuilderTarget = $state<RisuPersona | null>(null)
    let portraitOpen = $state(false)
    let portraitTarget = $state<RisuPersona | null>(null)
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
    const currentStore = $derived(activeStore())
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
        currentStore.length > 0 && (activeScope === 'character' || currentStore.length > 1),
    )
    const allSelected = $derived(currentStore.length > 0 && selectedCount === currentStore.length)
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
        if (selectionMode) {
            destroySortable()
        } else {
            void resetSortable()
        }
    }

    function exitSelectionMode(): void {
        if (!selectionMode) return
        selectionMode = false
        resetMultiSelectState()
        void resetSortable()
    }

    function toggleTileSelection(index: number, event?: MouseEvent): void {
        const store = activeStore()
        if (index < 0 || index >= store.length) return
        const next = new Set(multiSelectedIndices)
        if (event?.shiftKey && lastMultiSelectIndex !== null && lastMultiSelectIndex < store.length) {
            const start = Math.min(lastMultiSelectIndex, index)
            const end = Math.max(lastMultiSelectIndex, index)
            const shouldSelect = !next.has(index)
            for (let idx = start; idx <= end; idx++) {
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
        const store = activeStore()
        if (store.length === 0) return
        if (multiSelectedIndices.size === store.length) {
            multiSelectedIndices = new Set()
            lastMultiSelectIndex = null
        } else {
            multiSelectedIndices = new Set(store.map((_, idx) => idx))
            lastMultiSelectIndex = store.length - 1
        }
    }

    function clearMultiSelection(): void {
        multiSelectedIndices = new Set()
        lastMultiSelectIndex = null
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
        activeScope = scope
        selectPersona(scope === 'global' ? (onSelect ? globalSelectedIndex : DBState.db.selectedPersona) : characterSelectedIndex, false)
        void resetSortable()
    }

    function createPersona(): RisuPersona {
        return { name: 'New Persona', icon: '', personaPrompt: '', note: '', id: v4() }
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
        }
        if (!persona) return
        selectPersona(store.indexOf(persona))
    }

    async function importPersona(): Promise<void> {
        if (activeScope === 'character' && !currentCharacter) return
        const store = editableStore()
        const imported = await importUserPersona(store)
        if (imported) selectPersona(store.indexOf(imported))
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
        activeScope = 'character'
        characterSelectedIndex = characterPersonas.indexOf(clone)
        editingPersona = clone
        bindCharacterPersona(clone)
        void requestImmediateSave()
    }

    function cloneCharacterPersonaToGlobal(): void {
        if (activeScope !== 'character' || !editingPersona) return
        const clone = clonePersonaToStore(editingPersona, DBState.db.personas, v4)
        activeScope = 'global'
        const index = DBState.db.personas.indexOf(clone)
        changeUserPersona(index, 'noSave')
        editingPersona = clone
        void resetSortable()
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

    function destroySortable(): void {
        sortable?.destroy()
        sortable = null
    }

    function initializeSortable(): void {
        destroySortable()
        if (!gridElement || selectionMode) return
        sortable = Sortable.create(gridElement, {
            onEnd: () => {
                const store = activeStore()
                const selected = editingPersona
                const order = Array.from(gridElement.querySelectorAll<HTMLElement>('[data-risu-idx]'))
                    .map((element) => Number(element.dataset.risuIdx))
                const reordered = order.map((index) => store[index]).filter(Boolean)
                if (activeScope === 'global') {
                    DBState.db.personas = reordered
                    const index = Math.max(0, reordered.indexOf(selected!))
                    changeUserPersona(index, 'noSave')
                } else if (currentCharacter) {
                    currentCharacter.personas = reordered
                    characterSelectedIndex = Math.max(0, reordered.indexOf(selected!))
                }
                editingPersona = selected
                void requestImmediateSave()
            },
            ...sortableOptions,
        })
    }

    async function resetSortable(): Promise<void> {
        await tick()
        initializeSortable()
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

    async function copyPersonaBuilderDraft(draft: string): Promise<void> {
        if (!editingPersona || editingPersona !== personaBuilderTarget) return
        if (editingPersona.personaPrompt.trim()
            && editingPersona.personaPrompt.trim() !== draft.trim()
            && !await alertConfirm(language.settingsWorkspace.personaManager.builder.copyConfirm)) return
        editingPersona.personaPrompt = draft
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

    onMount(() => {
        const storedGridHeight = Number(localStorage.getItem(PERSONA_GRID_HEIGHT_KEY))
        const storedHeight = Number(localStorage.getItem(PERSONA_DESCRIPTION_HEIGHT_KEY))
        const storedMode = localStorage.getItem(PERSONA_DESCRIPTION_MODE_KEY)
        if (storedGridHeight) personaGridHeight = normalizePersonaGridHeight(storedGridHeight)
        if (storedHeight) descriptionHeight = normalizeDescriptionHeight(storedHeight)
        if (storedMode === 'source' || storedMode === 'visual') descriptionEditorMode = storedMode
        selectPersona(
            activeScope === 'global' ? globalSelectedIndex : characterSelectedIndex,
            false,
            false,
        )
        initializeSortable()
    })
    onDestroy(() => {
        syncGlobalLegacyFields()
        destroySortable()
        if (popupEditorTimer) clearInterval(popupEditorTimer)
        stopPersonaGridResize?.()
        stopDescriptionResize?.()
        stopMarqueeSelection?.()
    })
</script>

<SettingPage title={language.persona} showTitle={!embedded}>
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

    {#if activeScope === 'character' && !currentCharacter}
        <div class="persona-empty">{language.settingsWorkspace.personaManager.noCharacter}</div>
    {:else}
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
                            disabled={currentStore.length === 0}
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
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
                data-persona-grid
                class="persona-grid"
                class:selecting={selectionMode}
                style:height={`${personaGridHeight}px`}
                bind:this={gridElement}
                onpointerdown={startGridMarquee}
            >
                {#each currentStore as persona, i (persona.id ?? i)}
                    {@const isMultiSelected = selectionMode && multiSelectedIndices.has(i)}
                    <button
                        data-risu-idx={i}
                        data-persona-multi-selected={isMultiSelected ? 'true' : undefined}
                        class="persona-tile"
                        class:selected={selectionMode ? isMultiSelected : i === selectedIndex()}
                        class:multi-selected={isMultiSelected}
                        aria-label={persona.name}
                        aria-pressed={selectionMode ? isMultiSelected : undefined}
                        title={persona.name}
                        use:tooltip={persona.name}
                        onclick={(event) => choosePersona(i, event)}
                    >
                        <span class="persona-thumb">
                            {#if persona.icon}
                                {#await getCharImage(persona.icon, 'plain')}
                                    <span class="persona-placeholder"></span>
                                {:then image}
                                    <img src={image} alt="" />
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
</SettingPage>

{#if personaBuilderTarget}
    <PersonaBuilder
        bind:open={personaBuilderOpen}
        personaName={personaBuilderTarget.name}
        currentDescription={personaBuilderTarget.personaPrompt}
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
    .persona-scope-tabs { display: flex; gap: .25rem; min-width: 0; margin-bottom: .75rem; padding: .25rem; overflow-x: auto; border: 1px solid var(--color-darkborderc); border-radius: var(--risu-radius-xl); background: var(--color-surface-raised); }
    .persona-scope-tabs button { flex: 1 1 0; display: inline-flex; align-items: center; justify-content: center; gap: .4rem; min-width: 5.5rem; padding: .52rem .75rem; border-radius: calc(var(--risu-radius-lg) * 1.1); color: var(--color-textcolor2); font-size: .84rem; font-weight: 650; }
    .persona-scope-tabs button.active { color: var(--color-textcolor); background: var(--color-selected); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--color-borderc) 40%, transparent); }
    .persona-grid-shell { width: 100%; }
    .persona-grid-toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .5rem; margin-bottom: .5rem; min-height: 2rem; }
    .persona-toolbar-status { display: flex; align-items: center; min-width: 0; font-size: .8rem; line-height: 1.35; }
    .persona-toolbar-hint { color: var(--color-textcolor2); }
    .persona-toolbar-count { color: var(--color-primary); font-weight: 650; font-variant-numeric: tabular-nums; }
    .persona-toolbar-warning { color: var(--color-draculared); font-weight: 600; }
    .persona-toolbar-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: .375rem; margin-left: auto; }
    .persona-grid { position: relative; display: flex; flex-wrap: wrap; align-content: flex-start; gap: .65rem; width: 100%; overflow-y: auto; padding: 1rem; border: 1px solid var(--color-darkborderc); border-radius: calc(var(--risu-radius-lg) * 1.3); background: var(--color-surface-raised); scrollbar-gutter: stable; }
    .persona-grid.selecting { user-select: none; cursor: crosshair; border-color: color-mix(in srgb, var(--color-primary) 42%, var(--color-darkborderc)); }
    .persona-marquee-box { position: absolute; z-index: 4; pointer-events: none; border: 1px solid var(--color-primary); border-radius: var(--risu-radius-sm, .25rem); background: color-mix(in srgb, var(--color-primary) 16%, transparent); }
    .persona-grid-resizer { width: 100%; height: .75rem; display: grid; place-items: center; cursor: row-resize; touch-action: none; }
    .persona-grid-resizer span { width: 2.75rem; height: .2rem; border-radius: 999px; background: var(--color-darkborderc); transition: width .15s ease, background .15s ease; }
    .persona-grid-resizer:hover span, .persona-grid-resizer:focus-visible span { width: 3.5rem; background: var(--color-borderc); }
    .persona-tile { flex: 0 0 auto; display: flex; flex-direction: column; align-items: center; gap: .3rem; width: 5rem; min-width: 0; transition: transform .16s ease; }
    .persona-thumb, .persona-create { position: relative; flex: 0 0 auto; width: 5rem; height: 5rem; overflow: hidden; border: 2px solid transparent; border-radius: calc(var(--risu-radius-lg) * 1.1); background: var(--color-textcolor2); box-shadow: var(--risu-shadow-floating, 0 .4rem 1rem color-mix(in srgb, var(--color-shadow) 12%, transparent)); transition: border-color .16s ease, transform .16s ease, background .16s ease; }
    .persona-tile:hover, .persona-create:hover { transform: translateY(-1px); }
    .persona-tile.selected .persona-thumb { border-color: var(--color-primary); }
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
    @media (max-width: 600px) {
        .persona-editor { grid-template-columns: 1fr; }
        .portrait-column { display: flex; justify-content: center; }
        .description-section, .action-toolbar { grid-column: 1; }
        .field-row { grid-template-columns: 3.75rem minmax(0, 1fr); }
    }
</style>
