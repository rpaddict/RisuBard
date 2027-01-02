<script lang="ts">
    import { onDestroy, tick, type Snippet } from 'svelte'
    import {
        ArrowLeftIcon,
        CheckIcon,
        ChevronDownIcon,
        ChevronRightIcon,
        ClipboardPasteIcon,
        CopyIcon,
        DicesIcon,
        RotateCcwIcon,
        SlidersHorizontalIcon,
        SparklesIcon,
        UsersIcon,
        XIcon,
    } from '@lucide/svelte'
    import { getCurrentLocale, language } from 'src/lang'
    import { persistElementHeight } from 'src/ts/gui/resizableSize'
    import ShButton from 'src/lib/UI/GUI/ShButton.svelte'
    import {
        PERSONA_APPEARANCE_GROUPS,
        PERSONA_DRIVE_GROUPS,
        PERSONA_KEYWORD_ARCHETYPES,
        PERSONA_NUANCE_OPTIONS,
        PERSONA_SPECTRUM_AXES,
        PERSONA_SPEECH_REGISTER_OPTIONS,
        PERSONA_SPEECH_STYLE_OPTIONS,
        applyPersonaKeywordArchetype,
        buildPersonaKeywordSheet,
        buildSelectedConflictSummaryMap,
        createEmptyPersonaKeywordState,
        getConflictingOptionKinds,
        getOptionConflictsAgainstSelected,
        getPersonaKeywordCounts,
        getSelectedKeywordCategories,
        getSelectedKeywordChips,
        getSelectedKeywordConflicts,
        hasPersonaKeywordSelections,
        parsePersonaKeywordPayload,
        randomizePersonaKeywords,
        removePersonaKeywordChip,
        sanitizePersonaKeywordState,
        serializePersonaKeywordPayload,
        toggleAppearanceOption,
        toggleDriveOption,
        toggleNuanceOption,
        toggleSpectrumLevel,
        toggleSpeechRegister,
        toggleSpeechStyle,
        type AppearanceMultiGroupId,
        type AppearanceSingleGroupId,
        type KeywordConflictKind,
        type PersonaKeywordBuilderUiSnapshot,
        type PersonaKeywordCategoryId,
        type PersonaKeywordImportCandidate,
        type PersonaKeywordOutputLang,
        type PersonaKeywordRefineMode,
        type PersonaKeywordState,
        type PersonaKeywordTabId,
        type SelectedKeywordConflictPair,
        type SpectrumLevel,
    } from 'src/ts/personaKeywordBuilder'

    interface Props {
        disabled?: boolean
        hasExistingDraft?: boolean
        coreConcept?: string
        importCandidates?: PersonaKeywordImportCandidate[]
        resolvePersonaIcon?: (icon: string) => Promise<string>
        onApplySheet: (sheet: string, mode: 'replace' | 'append', outputLang: PersonaKeywordOutputLang) => void
        onRefineWithAi: (
            sheet: string,
            outputLang: PersonaKeywordOutputLang,
            refineMode: PersonaKeywordRefineMode,
            selectedCategories: PersonaKeywordCategoryId[],
        ) => void
        onRefineModeChange?: (mode: PersonaKeywordRefineMode) => void
        onDraftStateChange?: (snapshot: PersonaKeywordBuilderUiSnapshot) => void
        topToolbar?: Snippet
        mainWorkspace?: Snippet
    }

    let {
        disabled = false,
        hasExistingDraft = false,
        coreConcept = $bindable(''),
        importCandidates = [],
        resolvePersonaIcon = undefined,
        onApplySheet,
        onRefineWithAi,
        onRefineModeChange,
        onDraftStateChange,
        topToolbar,
        mainWorkspace,
    }: Props = $props()

    function resolveInitialLang(): PersonaKeywordOutputLang {
        return getCurrentLocale().toLowerCase().startsWith('ko') ? 'ko' : 'en'
    }

    let expanded = $state(true)
    let activeTab = $state<PersonaKeywordTabId>('spectrum')
    let refineModeChoice = $state<PersonaKeywordRefineMode | null>(null)
    let keywordState = $state<PersonaKeywordState>(createEmptyPersonaKeywordState(resolveInitialLang()))
    // Track collapsed section keys inside the sidebar; quick archetypes start folded to save space.
    let collapsedGroups = $state<Record<string, boolean>>({ archetypes: true })
    let importPanelOpen = $state(false)
    let importIncludeConcept = $state(false)
    let importSearch = $state('')
    let pasteFallbackOpen = $state(false)
    let pasteFallbackText = $state('')
    let copiedRecently = $state(false)
    let hoveredOptionKey = $state<string | null>(null)
    let feedbackMessage = $state('')
    let feedbackKind = $state<'success' | 'error'>('success')
    let feedbackTimer: ReturnType<typeof setTimeout> | null = null
    let copiedTimer: ReturnType<typeof setTimeout> | null = null

    const uiLang = $derived<PersonaKeywordOutputLang>(
        language.settingsWorkspace.personaManager.builder.keywordBuilder.outputLangKo === '한국어'
            && language.settingsWorkspace.personaManager.builder.keywordBuilder.applyReplace === '초안에 적용'
            ? 'ko'
            : 'en',
    )
    const copy = $derived(language.settingsWorkspace.personaManager.builder.keywordBuilder)
    const counts = $derived(getPersonaKeywordCounts(keywordState))
    const selectedChips = $derived(getSelectedKeywordChips(keywordState, uiLang))
    const selectedConflicts = $derived(getSelectedKeywordConflicts(keywordState, uiLang))
    const selectedConflictMap = $derived(buildSelectedConflictSummaryMap(selectedConflicts))
    const contradictionPairs = $derived(selectedConflicts.filter((pair) => pair.kind === 'contradiction'))
    const contrastPairs = $derived(selectedConflicts.filter((pair) => pair.kind === 'contrast'))
    const hoveredConflictMap = $derived(hoveredOptionKey ? getConflictingOptionKinds(hoveredOptionKey) : null)
    const hoveredSelfConflict = $derived(
        hoveredOptionKey ? getOptionConflictsAgainstSelected(hoveredOptionKey, selectedChips) : undefined,
    )
    const selectedCategories = $derived(getSelectedKeywordCategories(keywordState))
    const visibleChips = $derived(selectedChips.slice(0, 14))
    const hiddenChipCount = $derived(Math.max(0, selectedChips.length - visibleChips.length))
    const generatedSheet = $derived(buildPersonaKeywordSheet(keywordState))
    const hasSelection = $derived(generatedSheet.length > 0)
    const canRefineWithAi = $derived(hasSelection || coreConcept.trim().length > 0)
    const effectiveRefineMode = $derived<PersonaKeywordRefineMode>(
        hasExistingDraft ? (refineModeChoice ?? 'preserve') : 'overwrite',
    )
    const refineModeHint = $derived(
        effectiveRefineMode === 'preserve'
            ? copy.refineModePreserveHint
            : effectiveRefineMode === 'transform'
                ? copy.refineModeTransformHint
                : copy.refineModeOverwriteHint,
    )
    const activeArchetypeLabel = $derived(
        PERSONA_KEYWORD_ARCHETYPES.find((a) => a.id === keywordState.activeArchetypeId)?.label[uiLang] ?? '',
    )
    const filteredImportCandidates = $derived.by(() => {
        const query = importSearch.trim().toLocaleLowerCase()
        if (!query) return importCandidates
        return importCandidates.filter((candidate) =>
            candidate.name.toLocaleLowerCase().includes(query)
            || candidate.previewLabels.some((label) => label.toLocaleLowerCase().includes(query))
            || (candidate.metadata.coreConcept?.toLocaleLowerCase().includes(query) ?? false),
        )
    })
    const canCopyKeywords = $derived(counts.total > 0 || coreConcept.trim().length > 0)

    const tabs = $derived<Array<{ id: PersonaKeywordTabId; label: string; count: number }>>([
        { id: 'spectrum', label: copy.tabSpectrum, count: counts.spectrum },
        { id: 'drive', label: copy.tabDrive, count: counts.drive },
        { id: 'tone', label: copy.tabTone, count: counts.tone },
        { id: 'appearance', label: copy.tabAppearance, count: counts.appearance },
    ])

    export function getSnapshot(): PersonaKeywordBuilderUiSnapshot {
        return {
            keywordState: $state.snapshot(keywordState),
            expanded,
            activeTab,
            refineModeChoice,
        }
    }

    export function restoreSnapshot(raw: unknown) {
        if (!raw || typeof raw !== 'object') return
        const obj = raw as Record<string, unknown>
        keywordState = sanitizePersonaKeywordState(obj.keywordState, resolveInitialLang())
        if (typeof obj.expanded === 'boolean') expanded = obj.expanded
        if (obj.activeTab === 'spectrum' || obj.activeTab === 'drive' || obj.activeTab === 'tone' || obj.activeTab === 'appearance') {
            activeTab = obj.activeTab
        }
        const rawMode = obj.refineModeChoice
        if (rawMode === 'preserve' || rawMode === 'transform' || rawMode === 'overwrite') {
            refineModeChoice = rawMode
        } else if (rawMode === null) {
            refineModeChoice = null
        }
    }

    export function restoreKeywordState(raw: unknown) {
        keywordState = sanitizePersonaKeywordState(raw, resolveInitialLang())
        importPanelOpen = false
        pasteFallbackOpen = false
    }

    export function resetSelections() {
        keywordState = createEmptyPersonaKeywordState(keywordState.outputLang)
        hoveredOptionKey = null
        refineModeChoice = null
        importPanelOpen = false
        pasteFallbackOpen = false
        pasteFallbackText = ''
        clearFeedback()
    }

    function clearFeedback() {
        if (feedbackTimer !== null) {
            clearTimeout(feedbackTimer)
            feedbackTimer = null
        }
        feedbackMessage = ''
    }

    function showFeedback(message: string, kind: 'success' | 'error' = 'success') {
        clearFeedback()
        feedbackMessage = message
        feedbackKind = kind
        feedbackTimer = setTimeout(() => {
            feedbackTimer = null
            feedbackMessage = ''
        }, 3200)
    }

    function candidateInitial(name: string): string {
        const trimmed = name.trim()
        return trimmed ? trimmed.slice(0, 1).toLocaleUpperCase() : 'U'
    }

    async function writeClipboardText(text: string): Promise<boolean> {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text)
                return true
            }
        } catch {
            // Fall through to execCommand fallback
        }
        try {
            const area = document.createElement('textarea')
            area.value = text
            area.setAttribute('readonly', '')
            area.style.position = 'fixed'
            area.style.opacity = '0'
            document.body.appendChild(area)
            area.select()
            const ok = document.execCommand('copy')
            document.body.removeChild(area)
            return ok
        } catch {
            return false
        }
    }

    async function handleCopyKeywords() {
        if (disabled || !canCopyKeywords) return
        const payload = serializePersonaKeywordPayload(keywordState, coreConcept)
        const ok = await writeClipboardText(payload)
        if (!ok) {
            showFeedback(copy.copyKeywordsFailed, 'error')
            return
        }
        if (copiedTimer !== null) clearTimeout(copiedTimer)
        copiedRecently = true
        copiedTimer = setTimeout(() => {
            copiedTimer = null
            copiedRecently = false
        }, 1800)
        showFeedback(copy.copiedKeywords, 'success')
    }

    function applyPastedText(rawText: string): boolean {
        const parsed = parsePersonaKeywordPayload(rawText, keywordState.outputLang)
        if (!parsed) {
            showFeedback(copy.pasteKeywordsInvalid, 'error')
            return false
        }
        keywordState = parsed.keywordState
        if (parsed.coreConcept && (!coreConcept.trim() || !hasPersonaKeywordSelections(parsed.keywordState))) {
            coreConcept = parsed.coreConcept
        }
        pasteFallbackOpen = false
        pasteFallbackText = ''
        importPanelOpen = false
        showFeedback(copy.pastedKeywords, 'success')
        return true
    }

    async function handlePasteKeywords() {
        if (disabled) return
        if (pasteFallbackOpen) {
            pasteFallbackOpen = false
            return
        }
        try {
            if (navigator.clipboard?.readText) {
                const text = await navigator.clipboard.readText()
                applyPastedText(text)
                return
            }
        } catch {
            // Fall through to inline paste box
        }
        pasteFallbackOpen = true
        pasteFallbackText = ''
        expanded = true
        await tick()
        document.querySelector<HTMLTextAreaElement>('[data-persona-keyword-paste-input]')?.focus()
    }

    function handleToggleImportPanel() {
        if (disabled) return
        importPanelOpen = !importPanelOpen
        if (importPanelOpen) {
            expanded = true
            pasteFallbackOpen = false
            importSearch = ''
        }
    }

    function handleImportCandidate(candidate: PersonaKeywordImportCandidate) {
        if (disabled) return
        keywordState = sanitizePersonaKeywordState(candidate.metadata.keywordState, keywordState.outputLang)
        if (importIncludeConcept && candidate.metadata.coreConcept) {
            coreConcept = candidate.metadata.coreConcept
        }
        importPanelOpen = false
        importSearch = ''
        showFeedback(copy.importedFromPersona(candidate.name), 'success')
    }

    onDestroy(() => {
        if (feedbackTimer !== null) clearTimeout(feedbackTimer)
        if (copiedTimer !== null) clearTimeout(copiedTimer)
    })

    $effect(() => {
        onDraftStateChange?.(getSnapshot())
    })

    function isGroupOpen(groupKey: string): boolean {
        return collapsedGroups[groupKey] !== true
    }

    function toggleGroup(groupKey: string) {
        collapsedGroups = {
            ...collapsedGroups,
            [groupKey]: isGroupOpen(groupKey),
        }
    }

    function setOutputLang(lang: PersonaKeywordOutputLang) {
        keywordState = { ...keywordState, outputLang: lang }
    }

    function handleArchetype(id: string) {
        if (disabled) return
        keywordState = applyPersonaKeywordArchetype(keywordState, id)
    }

    function handleSpectrum(axisId: (typeof PERSONA_SPECTRUM_AXES)[number]['id'], level: SpectrumLevel) {
        if (disabled) return
        keywordState = toggleSpectrumLevel(keywordState, axisId, level)
    }

    function handleRandomize() {
        if (disabled) return
        keywordState = randomizePersonaKeywords(keywordState, 'all')
    }

    function handleClear() {
        if (disabled) return
        resetSelections()
    }

    function handleApply(mode: 'replace' | 'append') {
        if (disabled || !generatedSheet) return
        onApplySheet(generatedSheet, mode, keywordState.outputLang)
    }

    function selectRefineMode(mode: PersonaKeywordRefineMode) {
        refineModeChoice = mode
        onRefineModeChange?.(mode)
    }

    function handleRefine() {
        if (disabled || !canRefineWithAi) return
        onRefineWithAi(generatedSheet, keywordState.outputLang, effectiveRefineMode, selectedCategories)
    }

    function isAppearanceSelected(groupId: string, mode: 'single' | 'multi', optionId: string): boolean {
        if (mode === 'single') {
            return keywordState.appearanceSingle[groupId as AppearanceSingleGroupId] === optionId
        }
        return keywordState.appearanceMulti[groupId as AppearanceMultiGroupId].includes(optionId)
    }

    function setHoveredOption(optionKey: string) {
        if (disabled) return
        hoveredOptionKey = optionKey
    }

    function clearHoveredOption(optionKey: string) {
        if (hoveredOptionKey === optionKey) {
            hoveredOptionKey = null
        }
    }

    function getOptionVisualConflict(optionKey: string, isSelected: boolean): {
        highlight?: KeywordConflictKind
        preview?: KeywordConflictKind
        selected?: KeywordConflictKind
    } {
        if (hoveredOptionKey === optionKey && hoveredSelfConflict) {
            return { highlight: hoveredSelfConflict.kind }
        }
        if (hoveredOptionKey && hoveredOptionKey !== optionKey && hoveredConflictMap) {
            const kind = hoveredConflictMap.get(optionKey)
            if (kind) {
                return isSelected ? { highlight: kind } : { preview: kind }
            }
        }
        if (isSelected) {
            const existing = selectedConflictMap.get(optionKey)
            if (existing) {
                return { selected: existing.kind }
            }
        }
        return {}
    }

    function formatConflictNote(kind: KeywordConflictKind, peerLabels: string): string {
        return kind === 'contradiction'
            ? copy.conflictContradictionTitle(peerLabels)
            : copy.conflictContrastTitle(peerLabels)
    }

    function buildOptionTitle(optionKey: string, baseTitle: string): string {
        const conflict = getOptionConflictsAgainstSelected(optionKey, selectedChips)
        if (!conflict) return baseTitle
        const peerLabels = conflict.peers.map((peer) => peer.label).join(', ')
        return `${baseTitle} (${formatConflictNote(conflict.kind, peerLabels)})`
    }

    function buildChipTitle(chipKey: string, chipLabel: string): string {
        const base = copy.removeChip(chipLabel)
        const conflict = selectedConflictMap.get(chipKey)
        if (!conflict) return base
        const peerLabels = conflict.peers.map((peer) => peer.label).join(', ')
        return `${base} (${formatConflictNote(conflict.kind, peerLabels)})`
    }

    function formatConflictPairs(pairs: readonly SelectedKeywordConflictPair[]): string {
        const shown = pairs.slice(0, 3).map((pair) => `${pair.aLabel} ↔ ${pair.bLabel}`).join(', ')
        return pairs.length > 3 ? `${shown} (+${pairs.length - 3})` : shown
    }
</script>

<div class="kb-shell-host">
<div class="kb-shell" class:kb-shell--split={Boolean(mainWorkspace)}>
    <!-- Left Sidebar (wide) / Top Section (narrow): everything above the custom input row -->
    <aside data-persona-keyword-builder class="kb-sidebar">
        <div class="kb-header">
            <button
                type="button"
                data-persona-keyword-toggle
                class="kb-collapse-trigger"
                aria-expanded={expanded}
                aria-label={expanded ? copy.collapse : copy.expand}
                onclick={() => { expanded = !expanded }}
            >
                <span class="kb-title-wrap">
                    <SlidersHorizontalIcon size={15} class="kb-title-icon" />
                    <span class="kb-title">{copy.title}</span>
                    {#if counts.total > 0}
                        <span data-persona-keyword-count class="kb-count-pill">{copy.selectedCount(counts.total)}</span>
                    {/if}
                </span>
                <ChevronDownIcon size={15} class={`kb-chevron ${expanded ? 'open' : ''}`} />
            </button>

            <div class="kb-header-actions">
                <div class="kb-segmented" role="group" aria-label={copy.outputLangLabel}>
                    <button
                        type="button"
                        data-persona-keyword-lang="ko"
                        class:active={keywordState.outputLang === 'ko'}
                        aria-pressed={keywordState.outputLang === 'ko'}
                        disabled={disabled}
                        onclick={() => setOutputLang('ko')}
                    >{copy.outputLangKo}</button>
                    <button
                        type="button"
                        data-persona-keyword-lang="en"
                        class:active={keywordState.outputLang === 'en'}
                        aria-pressed={keywordState.outputLang === 'en'}
                        disabled={disabled}
                        onclick={() => setOutputLang('en')}
                    >{copy.outputLangEn}</button>
                </div>
                <ShButton
                    data-persona-keyword-randomize
                    size="xs"
                    variant="default"
                    disabled={disabled}
                    onclick={handleRandomize}
                    title={copy.randomize}
                >
                    <DicesIcon size={13} />
                    <span>{copy.randomize}</span>
                </ShButton>
                <div class="kb-icon-actions">
                    <ShButton
                        data-persona-keyword-copy
                        size="icon-xs"
                        variant="outline"
                        disabled={disabled || !canCopyKeywords}
                        onclick={() => void handleCopyKeywords()}
                        aria-label={copy.copyKeywords}
                        title={copy.copyKeywords}
                    >
                        {#if copiedRecently}
                            <CheckIcon size={13} />
                        {:else}
                            <CopyIcon size={13} />
                        {/if}
                    </ShButton>
                    <ShButton
                        data-persona-keyword-paste
                        size="icon-xs"
                        variant={pasteFallbackOpen ? 'default' : 'outline'}
                        disabled={disabled}
                        onclick={() => void handlePasteKeywords()}
                        aria-label={copy.pasteKeywords}
                        title={copy.pasteKeywords}
                    ><ClipboardPasteIcon size={13} /></ShButton>
                    <ShButton
                        data-persona-keyword-clear
                        size="icon-xs"
                        variant="outline"
                        disabled={disabled || counts.total === 0}
                        onclick={handleClear}
                        aria-label={copy.clear}
                        title={copy.clear}
                    ><RotateCcwIcon size={13} /></ShButton>
                </div>
            </div>
        </div>

        {#if expanded}
            <button
                type="button"
                data-persona-keyword-import-toggle
                class="kb-reuse-trigger"
                class:active={importPanelOpen}
                aria-expanded={importPanelOpen}
                disabled={disabled}
                onclick={handleToggleImportPanel}
            >
                <span class="kb-reuse-trigger-left">
                    <UsersIcon size={14} />
                    <span>{copy.importFromPersona}</span>
                    {#if importCandidates.length > 0}
                        <span class="kb-reuse-count">{importCandidates.length}</span>
                    {/if}
                </span>
                {#if importPanelOpen}
                    <ArrowLeftIcon size={13} class="kb-reuse-arrow" />
                {:else}
                    <ChevronRightIcon size={14} class="kb-reuse-arrow" />
                {/if}
            </button>

            {#if feedbackMessage}
                <p
                    data-persona-keyword-feedback
                    class="kb-feedback"
                    class:is-error={feedbackKind === 'error'}
                    role="status"
                >{feedbackMessage}</p>
            {/if}

            {#if pasteFallbackOpen}
                <div class="kb-paste-box" data-persona-keyword-paste-fallback>
                    <label for="persona-keyword-paste-input">{copy.pasteFallbackTitle}</label>
                    <textarea
                        id="persona-keyword-paste-input"
                        data-skin-part="input"
                        data-persona-keyword-paste-input
                        rows="3"
                        bind:value={pasteFallbackText}
                        placeholder={copy.pasteFallbackPlaceholder}
                        disabled={disabled}
                    ></textarea>
                    <div class="kb-paste-actions">
                        <ShButton
                            data-persona-keyword-paste-cancel
                            size="xs"
                            variant="outline"
                            disabled={disabled}
                            onclick={() => { pasteFallbackOpen = false; pasteFallbackText = '' }}
                        >{copy.pasteCancel}</ShButton>
                        <ShButton
                            data-persona-keyword-paste-apply
                            size="xs"
                            variant="primary"
                            disabled={disabled || !pasteFallbackText.trim()}
                            onclick={() => applyPastedText(pasteFallbackText)}
                        >{copy.pasteApply}</ShButton>
                    </div>
                </div>
            {/if}

            {#if importPanelOpen}
                <div class="kb-import-panel" data-persona-keyword-import-panel>
                    <div class="kb-import-controls">
                        <button
                            type="button"
                            class="kb-import-back"
                            data-persona-keyword-import-back
                            onclick={() => { importPanelOpen = false }}
                        >
                            <ArrowLeftIcon size={13} />
                            <span>{copy.importBack}</span>
                        </button>
                        <label class="kb-import-option">
                            <input
                                type="checkbox"
                                data-persona-keyword-import-include-concept
                                bind:checked={importIncludeConcept}
                                disabled={disabled}
                            />
                            <span>{copy.importIncludeConcept}</span>
                        </label>
                        {#if importCandidates.length >= 4}
                            <input
                                type="search"
                                class="kb-import-search"
                                data-skin-part="input"
                                data-persona-keyword-import-search
                                bind:value={importSearch}
                                placeholder={copy.importSearchPlaceholder}
                                disabled={disabled}
                            />
                        {/if}
                    </div>

                    <div class="kb-sidebar-scroll kb-import-list">
                        {#if importCandidates.length === 0}
                            <p class="kb-import-empty" data-persona-keyword-import-empty>{copy.importEmpty}</p>
                        {:else if filteredImportCandidates.length === 0}
                            <p class="kb-import-empty" data-persona-keyword-import-empty>{copy.importNoMatches}</p>
                        {:else}
                            {#each filteredImportCandidates as candidate (candidate.key)}
                                <button
                                    type="button"
                                    class="kb-import-card"
                                    data-persona-keyword-import-item={candidate.personaId || candidate.key}
                                    disabled={disabled}
                                    onclick={() => handleImportCandidate(candidate)}
                                >
                                    <span class="kb-import-avatar" aria-hidden="true">
                                        {#if candidate.icon && resolvePersonaIcon}
                                            {#await resolvePersonaIcon(candidate.icon)}
                                                <span class="kb-import-avatar-fallback">{candidateInitial(candidate.name)}</span>
                                            {:then src}
                                                {#if src}
                                                    <img src={src} alt="" draggable="false" />
                                                {:else}
                                                    <span class="kb-import-avatar-fallback">{candidateInitial(candidate.name)}</span>
                                                {/if}
                                            {:catch}
                                                <span class="kb-import-avatar-fallback">{candidateInitial(candidate.name)}</span>
                                            {/await}
                                        {:else}
                                            <span class="kb-import-avatar-fallback">{candidateInitial(candidate.name)}</span>
                                        {/if}
                                    </span>
                                    <span class="kb-import-card-body">
                                        <span class="kb-import-card-top">
                                            <span class="kb-import-name">{candidate.name}</span>
                                            <span class="kb-import-scope" class:is-character={candidate.scope === 'character'}>
                                                {candidate.scope === 'character' ? (candidate.scopeLabel || copy.importScopeCharacter) : copy.importScopeGlobal}
                                            </span>
                                            {#if candidate.totalCount > 0}
                                                <span class="kb-import-count">{copy.selectedCount(candidate.totalCount)}</span>
                                            {/if}
                                        </span>
                                        {#if candidate.previewLabels.length > 0}
                                            <span class="kb-import-chips">
                                                {#each candidate.previewLabels as label}
                                                    <span class="kb-import-chip">{label}</span>
                                                {/each}
                                                {#if candidate.totalCount > candidate.previewLabels.length}
                                                    <span class="kb-import-chip kb-import-chip--more">+{candidate.totalCount - candidate.previewLabels.length}</span>
                                                {/if}
                                            </span>
                                        {:else if candidate.metadata.coreConcept}
                                            <span class="kb-import-concept-only">{copy.importConceptOnly}</span>
                                        {/if}
                                        {#if importIncludeConcept && candidate.metadata.coreConcept}
                                            <span class="kb-import-concept-preview">{candidate.metadata.coreConcept}</span>
                                        {/if}
                                    </span>
                                </button>
                            {/each}
                        {/if}
                    </div>
                </div>
            {:else}
            <!-- Category Tabs: counts displayed ONLY here (+ header summary) -->
            <div class="kb-tabs" data-skin-part="tabs" role="tablist" aria-label={copy.title}>
                {#each tabs as tab (tab.id)}
                    <button
                        type="button"
                        role="tab"
                        data-skin-part="tab"
                        data-skin-state={activeTab === tab.id ? 'active' : undefined}
                        data-persona-keyword-tab={tab.id}
                        aria-selected={activeTab === tab.id}
                        class="kb-tab"
                        class:active={activeTab === tab.id}
                        onclick={() => { activeTab = tab.id; hoveredOptionKey = null }}
                    >
                        <span>{tab.label}</span>
                        {#if tab.count > 0}
                            <span class="kb-tab-badge">{tab.count}</span>
                        {/if}
                    </button>
                {/each}
            </div>

            <!-- Scrollable Collapsible Groups inside Sidebar -->
            <div class="kb-sidebar-scroll" role="tabpanel">
                <!-- Collapsible Quick Archetypes -->
                <div class="kb-group-card">
                    <button
                        type="button"
                        data-persona-group-toggle="archetypes"
                        class="kb-group-trigger"
                        aria-expanded={isGroupOpen('archetypes')}
                        onclick={() => toggleGroup('archetypes')}
                    >
                        <span class="kb-group-trigger-title">
                            <span>{copy.quickArchetypes}</span>
                            {#if activeArchetypeLabel && !isGroupOpen('archetypes')}
                                <span class="kb-group-summary">{activeArchetypeLabel}</span>
                            {/if}
                        </span>
                        <ChevronDownIcon size={14} class={`kb-chevron ${isGroupOpen('archetypes') ? 'open' : ''}`} />
                    </button>
                    {#if isGroupOpen('archetypes')}
                        <div class="kb-group-body" aria-label={copy.quickArchetypes}>
                            <div class="kb-chip-grid">
                                {#each PERSONA_KEYWORD_ARCHETYPES as archetype (archetype.id)}
                                    {@const isActive = keywordState.activeArchetypeId === archetype.id}
                                    <button
                                        type="button"
                                        data-skin-part="button"
                                        data-skin-variant={isActive ? 'binding' : 'default'}
                                        data-persona-keyword-archetype={archetype.id}
                                        class="risu-button-lift kb-pill-btn kb-pill-btn--compact"
                                        class:active={isActive}
                                        aria-pressed={isActive}
                                        title={archetype.summary[uiLang]}
                                        disabled={disabled}
                                        onclick={() => handleArchetype(archetype.id)}
                                    >{archetype.label[uiLang]}</button>
                                {/each}
                            </div>
                        </div>
                    {/if}
                </div>

                {#if activeTab === 'spectrum'}
                    <div class="kb-group-stack">
                        {#each PERSONA_SPECTRUM_AXES as axis (axis.id)}
                            {@const activeLevel = keywordState.spectrum[axis.id]}
                            {@const groupKey = `spectrum:${axis.id}`}
                            <div class="kb-group-card" data-persona-spectrum-axis={axis.id}>
                                <button
                                    type="button"
                                    data-persona-group-toggle={groupKey}
                                    class="kb-group-trigger"
                                    aria-expanded={isGroupOpen(groupKey)}
                                    onclick={() => toggleGroup(groupKey)}
                                >
                                    <span class="kb-group-trigger-title">
                                        <span>{axis.title[uiLang]}</span>
                                        <span class="kb-axis-poles">{axis.leftPole[uiLang]} ↔ {axis.rightPole[uiLang]}</span>
                                    </span>
                                    <ChevronDownIcon size={14} class={`kb-chevron ${isGroupOpen(groupKey) ? 'open' : ''}`} />
                                </button>
                                {#if isGroupOpen(groupKey)}
                                    <div class="kb-group-body">
                                        <div class="kb-spectrum-track" role="group" aria-label={axis.title[uiLang]}>
                                            {#each [axis.options[0], axis.options[1]] as opt (opt.level)}
                                                {@const optKey = `spectrum:${axis.id}:${opt.level}`}
                                                {@const optConflict = getOptionVisualConflict(optKey, activeLevel === opt.level)}
                                                <button
                                                    type="button"
                                                    data-persona-spectrum-option={`${axis.id}:${opt.level}`}
                                                    data-conflict-highlight={optConflict.highlight}
                                                    data-conflict-preview={optConflict.preview}
                                                    data-conflict-selected={optConflict.selected}
                                                    class="kb-spectrum-cell"
                                                    class:active={activeLevel === opt.level}
                                                    aria-pressed={activeLevel === opt.level}
                                                    disabled={disabled}
                                                    title={buildOptionTitle(optKey, opt.output[keywordState.outputLang])}
                                                    onpointerenter={() => setHoveredOption(optKey)}
                                                    onpointerleave={() => clearHoveredOption(optKey)}
                                                    onfocus={() => setHoveredOption(optKey)}
                                                    onblur={() => clearHoveredOption(optKey)}
                                                    onclick={() => handleSpectrum(axis.id, opt.level)}
                                                >{opt.label[uiLang]}</button>
                                            {/each}
                                            <button
                                                type="button"
                                                data-persona-spectrum-option={`${axis.id}:0`}
                                                class="kb-spectrum-cell kb-spectrum-neutral"
                                                class:neutral-active={activeLevel === 0}
                                                aria-pressed={activeLevel === 0}
                                                aria-label={copy.neutralAria(axis.title[uiLang])}
                                                title={copy.neutral}
                                                disabled={disabled}
                                                onclick={() => handleSpectrum(axis.id, 0)}
                                            >{copy.neutral}</button>
                                            {#each [axis.options[2], axis.options[3]] as opt (opt.level)}
                                                {@const optKey = `spectrum:${axis.id}:${opt.level}`}
                                                {@const optConflict = getOptionVisualConflict(optKey, activeLevel === opt.level)}
                                                <button
                                                    type="button"
                                                    data-persona-spectrum-option={`${axis.id}:${opt.level}`}
                                                    data-conflict-highlight={optConflict.highlight}
                                                    data-conflict-preview={optConflict.preview}
                                                    data-conflict-selected={optConflict.selected}
                                                    class="kb-spectrum-cell"
                                                    class:active={activeLevel === opt.level}
                                                    aria-pressed={activeLevel === opt.level}
                                                    disabled={disabled}
                                                    title={buildOptionTitle(optKey, opt.output[keywordState.outputLang])}
                                                    onpointerenter={() => setHoveredOption(optKey)}
                                                    onpointerleave={() => clearHoveredOption(optKey)}
                                                    onfocus={() => setHoveredOption(optKey)}
                                                    onblur={() => clearHoveredOption(optKey)}
                                                    onclick={() => handleSpectrum(axis.id, opt.level)}
                                                >{opt.label[uiLang]}</button>
                                            {/each}
                                        </div>
                                    </div>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {:else if activeTab === 'drive'}
                    <div class="kb-group-stack">
                        {#each PERSONA_DRIVE_GROUPS as group (group.id)}
                            {@const groupKey = `drive:${group.id}`}
                            <div class="kb-group-card" data-persona-drive-group={group.id}>
                                <button
                                    type="button"
                                    data-persona-group-toggle={groupKey}
                                    class="kb-group-trigger"
                                    aria-expanded={isGroupOpen(groupKey)}
                                    onclick={() => toggleGroup(groupKey)}
                                >
                                    <span class="kb-group-trigger-title">
                                        <span>{group.title[uiLang]}</span>
                                    </span>
                                    <ChevronDownIcon size={14} class={`kb-chevron ${isGroupOpen(groupKey) ? 'open' : ''}`} />
                                </button>
                                {#if isGroupOpen(groupKey)}
                                    <div class="kb-group-body">
                                        <p class="kb-group-hint">{group.hint[uiLang]}</p>
                                        <div class="kb-chip-grid">
                                            {#each group.options as option (option.id)}
                                                {@const active = keywordState.drives[group.id].includes(option.id)}
                                                {@const optionKey = `drive:${group.id}:${option.id}`}
                                                {@const conflict = getOptionVisualConflict(optionKey, active)}
                                                <button
                                                    type="button"
                                                    data-skin-part="button"
                                                    data-skin-variant={active ? 'binding' : 'default'}
                                                    data-persona-drive-option={`${group.id}:${option.id}`}
                                                    data-conflict-highlight={conflict.highlight}
                                                    data-conflict-preview={conflict.preview}
                                                    data-conflict-selected={conflict.selected}
                                                    class="risu-button-lift kb-pill-btn"
                                                    class:active
                                                    aria-pressed={active}
                                                    title={buildOptionTitle(optionKey, option.output[keywordState.outputLang])}
                                                    disabled={disabled}
                                                    onpointerenter={() => setHoveredOption(optionKey)}
                                                    onpointerleave={() => clearHoveredOption(optionKey)}
                                                    onfocus={() => setHoveredOption(optionKey)}
                                                    onblur={() => clearHoveredOption(optionKey)}
                                                    onclick={() => { keywordState = toggleDriveOption(keywordState, group.id, option.id) }}
                                                >{option.label[uiLang]}</button>
                                            {/each}
                                        </div>
                                    </div>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {:else if activeTab === 'tone'}
                    <div class="kb-group-stack">
                        <div class="kb-group-card">
                            <button
                                type="button"
                                data-persona-group-toggle="tone:nuances"
                                class="kb-group-trigger"
                                aria-expanded={isGroupOpen('tone:nuances')}
                                onclick={() => toggleGroup('tone:nuances')}
                            >
                                <span class="kb-group-trigger-title"><span>{copy.nuanceTitle}</span></span>
                                <ChevronDownIcon size={14} class={`kb-chevron ${isGroupOpen('tone:nuances') ? 'open' : ''}`} />
                            </button>
                            {#if isGroupOpen('tone:nuances')}
                                <div class="kb-group-body">
                                    <p class="kb-group-hint">{copy.nuanceHint}</p>
                                    <div class="kb-chip-grid">
                                        {#each PERSONA_NUANCE_OPTIONS as option (option.id)}
                                            {@const active = keywordState.nuances.includes(option.id)}
                                            {@const optionKey = `nuance:${option.id}`}
                                            {@const conflict = getOptionVisualConflict(optionKey, active)}
                                            <button
                                                type="button"
                                                data-skin-part="button"
                                                data-skin-variant={active ? 'binding' : 'default'}
                                                data-persona-nuance-option={option.id}
                                                data-conflict-highlight={conflict.highlight}
                                                data-conflict-preview={conflict.preview}
                                                data-conflict-selected={conflict.selected}
                                                class="risu-button-lift kb-pill-btn"
                                                class:active
                                                aria-pressed={active}
                                                title={buildOptionTitle(optionKey, option.output[keywordState.outputLang])}
                                                disabled={disabled}
                                                onpointerenter={() => setHoveredOption(optionKey)}
                                                onpointerleave={() => clearHoveredOption(optionKey)}
                                                onfocus={() => setHoveredOption(optionKey)}
                                                onblur={() => clearHoveredOption(optionKey)}
                                                onclick={() => { keywordState = toggleNuanceOption(keywordState, option.id) }}
                                            >{option.label[uiLang]}</button>
                                        {/each}
                                    </div>
                                </div>
                            {/if}
                        </div>

                        <div class="kb-group-card">
                            <button
                                type="button"
                                data-persona-group-toggle="tone:register"
                                class="kb-group-trigger"
                                aria-expanded={isGroupOpen('tone:register')}
                                onclick={() => toggleGroup('tone:register')}
                            >
                                <span class="kb-group-trigger-title"><span>{copy.speechRegisterTitle}</span></span>
                                <ChevronDownIcon size={14} class={`kb-chevron ${isGroupOpen('tone:register') ? 'open' : ''}`} />
                            </button>
                            {#if isGroupOpen('tone:register')}
                                <div class="kb-group-body">
                                    <div class="kb-chip-grid">
                                        {#each PERSONA_SPEECH_REGISTER_OPTIONS as option (option.id)}
                                            {@const active = keywordState.speechRegister === option.id}
                                            {@const optionKey = `speechRegister:${option.id}`}
                                            {@const conflict = getOptionVisualConflict(optionKey, active)}
                                            <button
                                                type="button"
                                                data-skin-part="button"
                                                data-skin-variant={active ? 'binding' : 'default'}
                                                data-persona-speech-register={option.id}
                                                data-conflict-highlight={conflict.highlight}
                                                data-conflict-preview={conflict.preview}
                                                data-conflict-selected={conflict.selected}
                                                class="risu-button-lift kb-pill-btn"
                                                class:active
                                                aria-pressed={active}
                                                title={buildOptionTitle(optionKey, option.output[keywordState.outputLang])}
                                                disabled={disabled}
                                                onpointerenter={() => setHoveredOption(optionKey)}
                                                onpointerleave={() => clearHoveredOption(optionKey)}
                                                onfocus={() => setHoveredOption(optionKey)}
                                                onblur={() => clearHoveredOption(optionKey)}
                                                onclick={() => { keywordState = toggleSpeechRegister(keywordState, option.id) }}
                                            >{option.label[uiLang]}</button>
                                        {/each}
                                    </div>
                                </div>
                            {/if}
                        </div>

                        <div class="kb-group-card">
                            <button
                                type="button"
                                data-persona-group-toggle="tone:style"
                                class="kb-group-trigger"
                                aria-expanded={isGroupOpen('tone:style')}
                                onclick={() => toggleGroup('tone:style')}
                            >
                                <span class="kb-group-trigger-title"><span>{copy.speechStyleTitle}</span></span>
                                <ChevronDownIcon size={14} class={`kb-chevron ${isGroupOpen('tone:style') ? 'open' : ''}`} />
                            </button>
                            {#if isGroupOpen('tone:style')}
                                <div class="kb-group-body">
                                    <div class="kb-chip-grid">
                                        {#each PERSONA_SPEECH_STYLE_OPTIONS as option (option.id)}
                                            {@const active = keywordState.speechStyles.includes(option.id)}
                                            {@const optionKey = `speechStyle:${option.id}`}
                                            {@const conflict = getOptionVisualConflict(optionKey, active)}
                                            <button
                                                type="button"
                                                data-skin-part="button"
                                                data-skin-variant={active ? 'binding' : 'default'}
                                                data-persona-speech-style={option.id}
                                                data-conflict-highlight={conflict.highlight}
                                                data-conflict-preview={conflict.preview}
                                                data-conflict-selected={conflict.selected}
                                                class="risu-button-lift kb-pill-btn"
                                                class:active
                                                aria-pressed={active}
                                                title={buildOptionTitle(optionKey, option.output[keywordState.outputLang])}
                                                disabled={disabled}
                                                onpointerenter={() => setHoveredOption(optionKey)}
                                                onpointerleave={() => clearHoveredOption(optionKey)}
                                                onfocus={() => setHoveredOption(optionKey)}
                                                onblur={() => clearHoveredOption(optionKey)}
                                                onclick={() => { keywordState = toggleSpeechStyle(keywordState, option.id) }}
                                            >{option.label[uiLang]}</button>
                                        {/each}
                                    </div>
                                </div>
                            {/if}
                        </div>
                    </div>
                {:else}
                    <div class="kb-group-stack">
                        {#each PERSONA_APPEARANCE_GROUPS as group (group.id)}
                            {@const groupKey = `appearance:${group.id}`}
                            <div class="kb-group-card" data-persona-appearance-group={group.id}>
                                <button
                                    type="button"
                                    data-persona-group-toggle={groupKey}
                                    class="kb-group-trigger"
                                    aria-expanded={isGroupOpen(groupKey)}
                                    onclick={() => toggleGroup(groupKey)}
                                >
                                    <span class="kb-group-trigger-title"><span>{group.title[uiLang]}</span></span>
                                    <ChevronDownIcon size={14} class={`kb-chevron ${isGroupOpen(groupKey) ? 'open' : ''}`} />
                                </button>
                                {#if isGroupOpen(groupKey)}
                                    <div class="kb-group-body">
                                        <div class="kb-chip-grid">
                                            {#each group.options as option (option.id)}
                                                {@const active = isAppearanceSelected(group.id, group.mode, option.id)}
                                                {@const optionKey = `${group.mode === 'single' ? 'appearanceSingle' : 'appearanceMulti'}:${group.id}:${option.id}`}
                                                {@const conflict = getOptionVisualConflict(optionKey, active)}
                                                <button
                                                    type="button"
                                                    data-skin-part="button"
                                                    data-skin-variant={active ? 'binding' : 'default'}
                                                    data-persona-appearance-option={`${group.id}:${option.id}`}
                                                    data-conflict-highlight={conflict.highlight}
                                                    data-conflict-preview={conflict.preview}
                                                    data-conflict-selected={conflict.selected}
                                                    class="risu-button-lift kb-pill-btn"
                                                    class:active
                                                    aria-pressed={active}
                                                    title={buildOptionTitle(optionKey, option.output[keywordState.outputLang])}
                                                    disabled={disabled}
                                                    onpointerenter={() => setHoveredOption(optionKey)}
                                                    onpointerleave={() => clearHoveredOption(optionKey)}
                                                    onfocus={() => setHoveredOption(optionKey)}
                                                    onblur={() => clearHoveredOption(optionKey)}
                                                    onclick={() => { keywordState = toggleAppearanceOption(keywordState, group.id, option.id) }}
                                                >{option.label[uiLang]}</button>
                                            {/each}
                                        </div>
                                    </div>
                                {/if}
                            </div>
                        {/each}
                    </div>
                {/if}
            </div>

            <!-- Custom keyword input stays docked to the left sidebar matching the active tab -->
            <div class="kb-sidebar-footer">
                <div class="kb-custom-row">
                    {#if activeTab === 'appearance'}
                        <label for="persona-keyword-custom-appearance">{copy.customAppearanceLabel}</label>
                        <input
                            id="persona-keyword-custom-appearance"
                            data-skin-part="input"
                            data-persona-keyword-custom-appearance
                            type="text"
                            bind:value={keywordState.customAppearance}
                            placeholder={copy.customAppearancePlaceholder}
                            disabled={disabled}
                        />
                    {:else}
                        <label for="persona-keyword-custom-trait">{copy.customTraitLabel}</label>
                        <input
                            id="persona-keyword-custom-trait"
                            data-skin-part="input"
                            data-persona-keyword-custom-trait
                            type="text"
                            bind:value={keywordState.customTrait}
                            placeholder={copy.customTraitPlaceholder}
                            disabled={disabled}
                        />
                    {/if}
                </div>
            </div>
            {/if}
        {/if}
    </aside>

    <!-- Right Main Workspace: minimal top toolbar + core concept & keyword dock + AI instruction + Original/Revision -->
    <div class="kb-main">
        {@render topToolbar?.()}

        <section class="kb-dock" data-persona-keyword-dock>
            <!-- Core concept & unique identity anchor -->
            <div class="kb-concept-field">
                <div class="kb-concept-head">
                    <label for="persona-builder-core-concept">{copy.coreConceptLabel}</label>
                    <span class="kb-concept-hint">{copy.coreConceptHint}</span>
                </div>
                <textarea
                    id="persona-builder-core-concept"
                    data-persona-builder-core-concept
                    class="kb-concept-input"
                    rows="2"
                    use:persistElementHeight={'persona-builder-core-concept'}
                    bind:value={coreConcept}
                    placeholder={copy.coreConceptPlaceholder}
                    disabled={disabled}
                ></textarea>
            </div>

            <div class="kb-dock-selection">
                {#if visibleChips.length > 0}
                    <div class="kb-selected-chips">
                        {#each visibleChips as chip (chip.key)}
                            {@const chipConflict = getOptionVisualConflict(chip.key, true)}
                            {@const chipMarkKind = chipConflict.highlight ?? chipConflict.selected}
                            <button
                                type="button"
                                data-skin-part="chip"
                                data-skin-variant="secondary"
                                data-persona-selected-chip={chip.key}
                                data-conflict-highlight={chipConflict.highlight}
                                data-conflict-selected={chipConflict.selected}
                                class="kb-selected-chip"
                                aria-label={copy.removeChip(chip.label)}
                                title={buildChipTitle(chip.key, chip.label)}
                                disabled={disabled}
                                onpointerenter={() => setHoveredOption(chip.key)}
                                onpointerleave={() => clearHoveredOption(chip.key)}
                                onfocus={() => setHoveredOption(chip.key)}
                                onblur={() => clearHoveredOption(chip.key)}
                                onclick={() => { clearHoveredOption(chip.key); keywordState = removePersonaKeywordChip(keywordState, chip) }}
                            >
                                {#if chipMarkKind}
                                    <span class="kb-chip-conflict-mark" data-conflict-kind={chipMarkKind} aria-hidden="true">
                                        {chipMarkKind === 'contradiction' ? '!' : '↔'}
                                    </span>
                                {/if}
                                <span>{chip.label}</span>
                                <XIcon size={12} />
                            </button>
                        {/each}
                        {#if hiddenChipCount > 0}
                            <span class="kb-more-chips">{copy.moreSelected(hiddenChipCount)}</span>
                        {/if}
                    </div>
                {:else}
                    <p class="kb-empty-hint">{copy.emptySelection}</p>
                {/if}
                {#if contradictionPairs.length > 0}
                    <p class="kb-conflict-summary kb-conflict-summary--contradiction" data-persona-keyword-conflict-summary="contradiction" role="status">
                        <span class="kb-conflict-badge" aria-hidden="true">!</span>
                        <span>{copy.conflictContradictionSummary(formatConflictPairs(contradictionPairs))}</span>
                    </p>
                {/if}
                {#if contrastPairs.length > 0}
                    <p class="kb-conflict-summary kb-conflict-summary--contrast" data-persona-keyword-conflict-summary="contrast" role="status">
                        <span class="kb-conflict-badge" aria-hidden="true">↔</span>
                        <span>{copy.conflictContrastSummary(formatConflictPairs(contrastPairs))}</span>
                    </p>
                {/if}
                {#if counts.density === 'dense'}
                    <p class="kb-dense-warning" role="status">{copy.denseHint}</p>
                {/if}
            </div>

            <div class="kb-dock-controls">
                {#if hasExistingDraft}
                    <div class="kb-refine-mode" data-persona-keyword-refine-mode-bar>
                        <div class="kb-refine-mode-row">
                            <span class="kb-strip-label">{copy.refineModeLabel}</span>
                            <div class="kb-segmented kb-segmented--wrap" role="radiogroup" aria-label={copy.refineModeLabel}>
                                <button
                                    type="button"
                                    role="radio"
                                    data-persona-keyword-refine-mode="preserve"
                                    class:active={effectiveRefineMode === 'preserve'}
                                    aria-checked={effectiveRefineMode === 'preserve'}
                                    disabled={disabled}
                                    onclick={() => selectRefineMode('preserve')}
                                >{copy.refineModePreserve}</button>
                                <button
                                    type="button"
                                    role="radio"
                                    data-persona-keyword-refine-mode="transform"
                                    class:active={effectiveRefineMode === 'transform'}
                                    aria-checked={effectiveRefineMode === 'transform'}
                                    disabled={disabled}
                                    onclick={() => selectRefineMode('transform')}
                                >{copy.refineModeTransform}</button>
                                <button
                                    type="button"
                                    role="radio"
                                    data-persona-keyword-refine-mode="overwrite"
                                    class:active={effectiveRefineMode === 'overwrite'}
                                    aria-checked={effectiveRefineMode === 'overwrite'}
                                    disabled={disabled}
                                    onclick={() => selectRefineMode('overwrite')}
                                >{copy.refineModeOverwrite}</button>
                            </div>
                        </div>
                        <p class="kb-refine-mode-hint">{refineModeHint}</p>
                    </div>
                {/if}

                <div class="kb-apply-actions">
                    <ShButton
                        data-persona-keyword-apply-replace
                        size="sm"
                        variant="default"
                        disabled={disabled || !hasSelection}
                        onclick={() => handleApply('replace')}
                    >{copy.applyReplace}</ShButton>
                    <ShButton
                        data-persona-keyword-apply-append
                        size="sm"
                        variant="outline"
                        disabled={disabled || !hasSelection}
                        onclick={() => handleApply('append')}
                    >{copy.applyAppend}</ShButton>
                    <ShButton
                        data-persona-keyword-refine-ai
                        size="sm"
                        variant="primary"
                        disabled={disabled || !canRefineWithAi}
                        onclick={handleRefine}
                    >
                        <SparklesIcon size={14} />
                        <span>{copy.refineWithAi}</span>
                    </ShButton>
                </div>
            </div>
        </section>

        {@render mainWorkspace?.()}
    </div>
</div>
</div>

<style>
    .kb-shell-host {
        --kb-contradiction: var(--color-danger);
        --kb-contrast: color-mix(in srgb, var(--color-info) 52%, var(--color-success));
        container: kb-shell / inline-size;
        display: flex;
        flex-direction: column;
        min-height: 0;
        flex: 1 1 auto;
        height: 100%;
    }

    .kb-shell {
        display: flex;
        flex-direction: column;
        gap: .75rem;
        min-height: 0;
        flex: 1 1 auto;
        overflow-y: auto;
    }

    .kb-sidebar {
        display: flex;
        flex-direction: column;
        gap: .6rem;
        min-width: 0;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.25);
        padding: .75rem;
        background: var(--color-surface-raised);
    }

    .kb-sidebar-scroll {
        display: flex;
        flex-direction: column;
        gap: .5rem;
        min-height: 0;
    }

    .kb-main {
        display: flex;
        flex-direction: column;
        gap: .75rem;
        min-width: 0;
        min-height: 0;
        flex: 1 1 0;
    }

    /* Wide split layout (matches PersonaSettings explorer + editor split) */
    @container kb-shell (min-width: 54rem) {
        .kb-shell--split {
            display: grid;
            grid-template-columns: clamp(20.5rem, 35%, 25.5rem) minmax(0, 1fr);
            gap: .85rem;
            height: 100%;
            overflow: hidden;
        }

        .kb-shell--split .kb-sidebar {
            min-height: 0;
            height: 100%;
            overflow: hidden;
        }

        .kb-shell--split .kb-sidebar-scroll {
            flex: 1 1 0;
            overflow-y: auto;
            padding-right: .2rem;
            scrollbar-gutter: stable;
            scrollbar-width: thin;
            scrollbar-color: color-mix(in srgb, var(--color-textcolor2) 38%, transparent) transparent;
        }

        .kb-shell--split .kb-main {
            height: 100%;
            overflow-y: auto;
            padding-right: .2rem;
            scrollbar-gutter: stable;
            scrollbar-width: thin;
            scrollbar-color: color-mix(in srgb, var(--color-textcolor2) 38%, transparent) transparent;
        }
    }

    /* Sidebar header */
    .kb-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .45rem;
        flex-shrink: 0;
    }

    .kb-collapse-trigger {
        display: inline-flex;
        align-items: center;
        gap: .4rem;
        min-height: 1.9rem;
        padding: .15rem .3rem;
        border-radius: calc(var(--risu-radius-lg) * .85);
        color: var(--color-textcolor);
        text-align: left;
        transition: background-color 140ms ease;
    }

    .kb-collapse-trigger:hover {
        background: color-mix(in srgb, var(--color-selected) 45%, transparent);
    }

    .kb-collapse-trigger:focus-visible,
    .kb-segmented button:focus-visible,
    .kb-tab:focus-visible,
    .kb-group-trigger:focus-visible,
    .kb-spectrum-cell:focus-visible,
    .kb-pill-btn:focus-visible,
    .kb-selected-chip:focus-visible {
        outline: 2px solid var(--color-borderc);
        outline-offset: 1px;
    }

    .kb-title-wrap {
        display: inline-flex;
        align-items: center;
        gap: .4rem;
        flex-wrap: wrap;
    }

    .kb-title-wrap :global(.kb-title-icon) {
        color: var(--color-primary);
        flex-shrink: 0;
    }

    .kb-title {
        font-size: .86rem;
        font-weight: 700;
        letter-spacing: -.01em;
        color: var(--color-textcolor);
    }

    .kb-count-pill {
        display: inline-flex;
        align-items: center;
        height: 1.25rem;
        padding: 0 .45rem;
        border-radius: 9999px;
        background: var(--color-binding);
        color: var(--color-binding-text);
        font-size: .69rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
    }

    :global(.kb-chevron) {
        color: var(--color-textcolor2);
        transition: transform 150ms ease;
        flex-shrink: 0;
    }

    :global(.kb-chevron.open) {
        transform: rotate(180deg);
    }

    .kb-header-actions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: .35rem;
        width: 100%;
    }

    .kb-icon-actions {
        display: inline-flex;
        align-items: center;
        gap: .28rem;
        margin-left: auto;
    }

    .kb-reuse-trigger {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .45rem;
        width: 100%;
        min-height: 2rem;
        padding: .3rem .65rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * .95);
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .76rem;
        font-weight: 600;
        text-align: left;
        flex-shrink: 0;
        transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
    }

    .kb-reuse-trigger:hover:not(:disabled) {
        background: color-mix(in srgb, var(--color-selected) 55%, var(--color-surface-inset));
        border-color: var(--color-borderc);
    }

    .kb-reuse-trigger.active {
        background: color-mix(in srgb, var(--color-binding) 22%, var(--color-surface-inset));
        border-color: var(--color-binding-border);
    }

    .kb-reuse-trigger:focus-visible,
    .kb-import-back:focus-visible,
    .kb-import-card:focus-visible {
        outline: 2px solid var(--color-borderc);
        outline-offset: 1px;
    }

    .kb-reuse-trigger-left {
        display: inline-flex;
        align-items: center;
        gap: .4rem;
        min-width: 0;
    }

    .kb-reuse-count {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 1.25rem;
        height: 1.15rem;
        padding: 0 .35rem;
        border-radius: 9999px;
        background: color-mix(in srgb, var(--color-binding) 28%, var(--color-darkbutton));
        color: var(--color-textcolor);
        font-size: .68rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
    }

    :global(.kb-reuse-arrow) {
        color: var(--color-textcolor2);
        flex-shrink: 0;
    }

    .kb-feedback {
        margin: 0;
        padding: .35rem .58rem;
        border-radius: calc(var(--risu-radius-lg) * .85);
        border: 1px solid color-mix(in srgb, var(--color-binding-border) 60%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--color-binding) 16%, var(--color-surface-inset));
        color: var(--color-textcolor);
        font-size: .73rem;
        line-height: 1.4;
        flex-shrink: 0;
    }

    .kb-feedback.is-error {
        border-color: color-mix(in srgb, var(--color-danger) 65%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--color-danger) 14%, var(--color-surface-inset));
    }

    .kb-paste-box {
        display: flex;
        flex-direction: column;
        gap: .38rem;
        padding: .55rem .62rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.05);
        background: var(--color-surface-inset);
        flex-shrink: 0;
    }

    .kb-paste-box label {
        font-size: .73rem;
        font-weight: 650;
        color: var(--color-textcolor);
    }

    .kb-paste-box textarea {
        width: 100%;
        resize: vertical;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * .85);
        padding: .42rem .58rem;
        background: var(--color-surface-raised);
        color: var(--color-textcolor);
        font-size: .75rem;
        line-height: 1.4;
        outline: none;
    }

    .kb-paste-box textarea:focus {
        border-color: var(--color-borderc);
    }

    .kb-paste-actions {
        display: flex;
        justify-content: flex-end;
        gap: .35rem;
    }

    .kb-import-panel {
        display: flex;
        flex-direction: column;
        gap: .5rem;
        min-height: 0;
        flex: 1 1 0;
    }

    .kb-import-controls {
        display: flex;
        flex-direction: column;
        gap: .4rem;
        flex-shrink: 0;
    }

    .kb-import-back {
        display: inline-flex;
        align-items: center;
        gap: .32rem;
        align-self: flex-start;
        padding: .15rem .35rem;
        border-radius: calc(var(--risu-radius-lg) * .75);
        color: var(--color-textcolor2);
        font-size: .74rem;
        font-weight: 600;
        transition: color 140ms ease, background-color 140ms ease;
    }

    .kb-import-back:hover {
        color: var(--color-textcolor);
        background: color-mix(in srgb, var(--color-selected) 45%, transparent);
    }

    .kb-import-option {
        display: inline-flex;
        align-items: center;
        gap: .4rem;
        font-size: .75rem;
        color: var(--color-textcolor2);
        cursor: pointer;
        user-select: none;
    }

    .kb-import-option input {
        accent-color: var(--color-primary);
    }

    .kb-import-search {
        width: 100%;
        min-height: 1.95rem;
        padding: .24rem .68rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 9999px;
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .76rem;
        outline: none;
    }

    .kb-import-search:focus {
        border-color: var(--color-borderc);
    }

    .kb-import-list {
        gap: .42rem;
    }

    .kb-import-empty {
        margin: 0;
        padding: .9rem .7rem;
        border: 1px dashed var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.05);
        background: var(--color-surface-inset);
        color: var(--color-textcolor2);
        font-size: .76rem;
        line-height: 1.48;
        word-break: keep-all;
    }

    .kb-import-card {
        display: flex;
        align-items: flex-start;
        gap: .62rem;
        width: 100%;
        padding: .55rem .62rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.05);
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        text-align: left;
        transition: border-color 140ms ease, background-color 140ms ease;
    }

    .kb-import-card:hover:not(:disabled) {
        border-color: var(--color-borderc);
        background: color-mix(in srgb, var(--color-selected) 52%, var(--color-surface-inset));
    }

    .kb-import-card:disabled {
        opacity: .6;
    }

    .kb-import-avatar {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 2.5rem;
        height: 2.5rem;
        border-radius: calc(var(--risu-radius-lg) * .9);
        overflow: hidden;
        flex-shrink: 0;
        border: 1px solid var(--color-darkborderc);
        background: var(--color-surface-raised);
    }

    .kb-import-avatar img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
    }

    .kb-import-avatar-fallback {
        font-size: .88rem;
        font-weight: 700;
        color: var(--color-textcolor2);
    }

    .kb-import-card-body {
        display: flex;
        flex-direction: column;
        gap: .3rem;
        min-width: 0;
        flex: 1 1 auto;
    }

    .kb-import-card-top {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: .3rem;
        min-width: 0;
    }

    .kb-import-name {
        font-size: .8rem;
        font-weight: 700;
        color: var(--color-textcolor);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        max-width: 100%;
    }

    .kb-import-scope {
        display: inline-flex;
        align-items: center;
        padding: .05rem .38rem;
        border-radius: 9999px;
        border: 1px solid var(--color-darkborderc);
        background: var(--color-surface-raised);
        color: var(--color-textcolor2);
        font-size: .65rem;
        font-weight: 600;
        max-width: 7.5rem;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .kb-import-scope.is-character {
        border-color: color-mix(in srgb, var(--color-binding-border) 60%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--color-binding) 18%, var(--color-surface-raised));
        color: var(--color-textcolor);
    }

    .kb-import-count {
        margin-left: auto;
        font-size: .68rem;
        font-weight: 650;
        color: var(--color-textcolor2);
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
    }

    .kb-import-chips {
        display: flex;
        flex-wrap: wrap;
        gap: .22rem;
    }

    .kb-import-chip {
        display: inline-flex;
        align-items: center;
        padding: .06rem .38rem;
        border-radius: 9999px;
        background: color-mix(in srgb, var(--color-binding) 20%, var(--color-darkbutton));
        color: var(--color-textcolor);
        font-size: .68rem;
        font-weight: 550;
    }

    .kb-import-chip--more {
        background: var(--color-surface-raised);
        color: var(--color-textcolor2);
        font-variant-numeric: tabular-nums;
    }

    .kb-import-concept-only {
        font-size: .71rem;
        color: var(--color-textcolor2);
    }

    .kb-import-concept-preview {
        font-size: .71rem;
        line-height: 1.35;
        color: var(--color-textcolor2);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    /* Segmented pill control */
    .kb-segmented {
        display: inline-flex;
        align-items: center;
        padding: 2px;
        border: 1px solid var(--color-darkborderc);
        border-radius: 9999px;
        background: var(--color-surface-inset);
    }

    .kb-segmented--wrap {
        flex-wrap: wrap;
        border-radius: calc(var(--risu-radius-lg) * 1.15);
    }

    .kb-segmented button {
        min-height: 1.6rem;
        padding: .12rem .58rem;
        border-radius: 9999px;
        font-size: .73rem;
        font-weight: 600;
        color: var(--color-textcolor2);
        white-space: nowrap;
        transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
    }

    .kb-segmented button:hover:not(:disabled):not(.active) {
        color: var(--color-textcolor);
    }

    .kb-segmented button.active {
        background: var(--color-binding);
        color: var(--color-binding-text);
        box-shadow: var(--risu-shadow-raised, 0 1px 2px color-mix(in srgb, var(--color-shadow) 35%, transparent));
    }

    /* Top category tabs (2x2 inside compact sidebar for crisp readability, 4-col when wide) */
    .kb-tabs {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 4px;
        padding: 4px;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.05);
        background: var(--color-surface-inset);
        flex-shrink: 0;
    }

    .kb-tab {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: .35rem;
        min-height: 2.1rem;
        padding: .22rem .5rem;
        border-radius: calc(var(--risu-radius-lg) * .8);
        font-size: .78rem;
        font-weight: 600;
        color: var(--color-textcolor2);
        white-space: nowrap;
        transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
    }

    .kb-tab:hover:not(.active) {
        color: var(--color-textcolor);
        background: color-mix(in srgb, var(--color-selected) 45%, transparent);
    }

    .kb-tab.active {
        background: var(--color-darkbutton);
        color: var(--color-textcolor);
        box-shadow:
            0 1px 3px color-mix(in srgb, var(--color-shadow) 32%, transparent),
            inset 0 0 0 1px color-mix(in srgb, var(--color-borderc) 45%, transparent);
    }

    .kb-tab-badge {
        flex-shrink: 0;
        min-width: 1.15rem;
        height: 1.15rem;
        padding: 0 .3rem;
        border-radius: 9999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: .68rem;
        font-weight: 700;
        line-height: 1;
        font-variant-numeric: tabular-nums;
        background: var(--color-binding-border);
        color: var(--color-binding-text);
    }

    /* Collapsible group cards (matching sidebar ShAccordion group cards) */
    .kb-group-stack {
        display: flex;
        flex-direction: column;
        gap: .45rem;
        flex-shrink: 0;
    }

    .kb-group-card {
        flex-shrink: 0;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.05);
        background: color-mix(in srgb, var(--color-darkbutton) 32%, var(--color-surface-inset));
        overflow: hidden;
    }

    .kb-group-trigger {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: .5rem;
        width: 100%;
        min-height: 2.25rem;
        padding: .45rem .7rem;
        background: color-mix(in srgb, var(--color-darkbutton) 65%, var(--color-surface-inset));
        color: var(--color-textcolor);
        font-size: .8rem;
        font-weight: 650;
        text-align: left;
        transition: background-color 140ms ease;
    }

    .kb-group-trigger:hover {
        background: var(--color-selected);
    }

    .kb-group-trigger-title {
        display: inline-flex;
        align-items: baseline;
        gap: .45rem;
        min-width: 0;
        flex-wrap: wrap;
    }

    .kb-group-summary {
        font-size: .72rem;
        font-weight: 550;
        color: var(--color-primary);
    }

    .kb-axis-poles {
        font-size: .7rem;
        font-weight: 500;
        color: var(--color-textcolor2);
    }

    .kb-group-body {
        display: flex;
        flex-direction: column;
        gap: .45rem;
        padding: .6rem .7rem;
        border-top: 1px solid color-mix(in srgb, var(--color-darkborderc) 75%, transparent);
    }

    .kb-group-hint {
        margin: 0;
        font-size: .72rem;
        line-height: 1.38;
        color: var(--color-textcolor2);
    }

    .kb-chip-grid {
        display: flex;
        flex-wrap: wrap;
        gap: .36rem;
    }

    /* Tactile pill toggle buttons */
    .kb-pill-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-height: 2rem;
        padding: .22rem .68rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 9999px;
        background: var(--color-darkbutton);
        color: var(--color-textcolor2);
        font-size: .77rem;
        font-weight: 550;
        line-height: 1.25;
        white-space: nowrap;
        transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
    }

    .kb-pill-btn--compact {
        min-height: 1.85rem;
        padding: .18rem .6rem;
        font-size: .74rem;
    }

    .kb-pill-btn:hover:not(:disabled):not(.active):not([data-conflict-highlight]) {
        border-color: var(--color-borderc);
        background: var(--color-selected);
        color: var(--color-textcolor);
    }

    .kb-pill-btn.active {
        border-color: var(--color-binding-border);
        background: var(--color-binding);
        color: var(--color-binding-text);
        font-weight: 650;
        box-shadow: var(--risu-shadow-raised, 0 1px 3px color-mix(in srgb, var(--color-shadow) 35%, transparent));
    }

    .kb-pill-btn:disabled {
        opacity: .5;
        pointer-events: none;
    }

    /* Compact 5-step spectrum pill track */
    .kb-spectrum-track {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(2.5rem, .62fr) minmax(0, 1fr) minmax(0, 1fr);
        gap: 3px;
        padding: 3px;
        border: 1px solid var(--color-darkborderc);
        border-radius: 9999px;
        background: var(--color-surface-inset);
    }

    .kb-spectrum-cell {
        min-height: 1.95rem;
        padding: .2rem .22rem;
        border: 1px solid transparent;
        border-radius: 9999px;
        font-size: .72rem;
        font-weight: 550;
        line-height: 1.2;
        color: var(--color-textcolor2);
        text-align: center;
        word-break: keep-all;
        overflow-wrap: break-word;
        transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
    }

    .kb-spectrum-cell:hover:not(:disabled):not(.active):not([data-conflict-highlight]) {
        background: color-mix(in srgb, var(--color-selected) 60%, transparent);
        color: var(--color-textcolor);
    }

    .kb-spectrum-cell.active {
        background: var(--color-binding);
        color: var(--color-binding-text);
        font-weight: 700;
        box-shadow: var(--risu-shadow-raised, 0 1px 3px color-mix(in srgb, var(--color-shadow) 35%, transparent));
    }

    .kb-spectrum-neutral {
        font-size: .69rem;
        opacity: .72;
    }

    .kb-spectrum-neutral.neutral-active {
        background: color-mix(in srgb, var(--color-darkbutton) 85%, transparent);
        color: var(--color-textcolor);
        opacity: 1;
    }

    /* Sidebar bottom custom keyword input */
    .kb-sidebar-footer {
        flex-shrink: 0;
        padding-top: .5rem;
        border-top: 1px solid color-mix(in srgb, var(--color-darkborderc) 75%, transparent);
    }

    /* Right Workspace Core Concept & Keyword Dock */
    .kb-dock {
        display: flex;
        flex-direction: column;
        gap: .6rem;
        padding: .75rem .85rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.2);
        background: var(--color-surface-raised);
    }

    .kb-concept-field {
        display: flex;
        flex-direction: column;
        gap: .32rem;
    }

    .kb-concept-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .35rem;
    }

    .kb-concept-head label {
        font-size: .8rem;
        font-weight: 650;
        color: var(--color-textcolor);
    }

    .kb-concept-hint {
        font-size: .71rem;
        font-weight: 550;
        color: var(--color-textcolor2);
    }

    .kb-concept-input {
        width: 100%;
        min-height: 3.35rem;
        resize: vertical;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.05);
        padding: .65rem .75rem;
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .85rem;
        line-height: 1.55;
        outline: none;
    }

    .kb-concept-input:focus {
        border-color: var(--color-borderc);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-borderc) 32%, transparent);
    }

    .kb-concept-input:disabled {
        opacity: .65;
    }

    .kb-custom-row {
        display: flex;
        flex-direction: column;
        gap: .28rem;
    }

    .kb-custom-row label {
        font-size: .73rem;
        font-weight: 650;
        color: var(--color-textcolor2);
    }

    .kb-custom-row input {
        width: 100%;
        min-height: 2.05rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 9999px;
        padding: .28rem .75rem;
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .78rem;
        outline: none;
        transition: border-color 140ms ease, box-shadow 140ms ease;
    }

    .kb-custom-row input:focus {
        border-color: var(--color-borderc);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-borderc) 32%, transparent);
    }

    .kb-dock-selection {
        display: flex;
        flex-direction: column;
        gap: .3rem;
    }

    .kb-selected-chips {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .32rem;
    }

    .kb-selected-chip {
        display: inline-flex;
        align-items: center;
        gap: .28rem;
        min-height: 1.7rem;
        padding: .12rem .52rem;
        border: 1px solid color-mix(in srgb, var(--color-binding-border) 60%, var(--color-darkborderc));
        border-radius: 9999px;
        background: color-mix(in srgb, var(--color-binding) 24%, var(--color-darkbutton));
        color: var(--color-textcolor);
        font-size: .73rem;
        font-weight: 600;
        transition: background-color 140ms ease, border-color 140ms ease;
    }

    .kb-selected-chip:hover:not(:disabled):not([data-conflict-highlight]) {
        background: color-mix(in srgb, var(--color-binding) 40%, var(--color-darkbutton));
        border-color: var(--color-binding-border);
    }

    /* Colorblind-safe conflict/contrast cues:
       contradiction = red solid (+ !), contrast = teal dashed (+ ↔). */
    .kb-pill-btn[data-conflict-preview="contradiction"],
    .kb-spectrum-cell[data-conflict-preview="contradiction"] {
        border-style: solid;
        border-color: color-mix(in srgb, var(--kb-contradiction) 58%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--kb-contradiction) 11%, var(--color-darkbutton));
        color: color-mix(in srgb, var(--kb-contradiction) 45%, var(--color-textcolor));
    }

    .kb-pill-btn[data-conflict-preview="contrast"],
    .kb-spectrum-cell[data-conflict-preview="contrast"] {
        border-style: dashed;
        border-color: color-mix(in srgb, var(--kb-contrast) 64%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--kb-contrast) 11%, var(--color-darkbutton));
        color: color-mix(in srgb, var(--kb-contrast) 45%, var(--color-textcolor));
    }

    .kb-pill-btn[data-conflict-selected="contradiction"],
    .kb-spectrum-cell[data-conflict-selected="contradiction"],
    .kb-selected-chip[data-conflict-selected="contradiction"] {
        border-style: solid;
        border-color: color-mix(in srgb, var(--kb-contradiction) 84%, var(--color-darkborderc));
        box-shadow: 0 0 0 1px color-mix(in srgb, var(--kb-contradiction) 42%, transparent);
    }

    .kb-pill-btn[data-conflict-selected="contrast"],
    .kb-spectrum-cell[data-conflict-selected="contrast"],
    .kb-selected-chip[data-conflict-selected="contrast"] {
        border-style: dashed;
        border-color: color-mix(in srgb, var(--kb-contrast) 86%, var(--color-darkborderc));
        box-shadow: 0 0 0 1px color-mix(in srgb, var(--kb-contrast) 36%, transparent);
    }

    .kb-pill-btn[data-conflict-highlight="contradiction"],
    .kb-spectrum-cell[data-conflict-highlight="contradiction"],
    .kb-selected-chip[data-conflict-highlight="contradiction"] {
        border-style: solid;
        border-color: var(--kb-contradiction);
        background: color-mix(in srgb, var(--kb-contradiction) 24%, var(--color-surface-raised));
        color: var(--color-textcolor);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--kb-contradiction) 36%, transparent);
    }

    .kb-pill-btn[data-conflict-highlight="contrast"],
    .kb-spectrum-cell[data-conflict-highlight="contrast"],
    .kb-selected-chip[data-conflict-highlight="contrast"] {
        border-style: dashed;
        border-color: var(--kb-contrast);
        background: color-mix(in srgb, var(--kb-contrast) 22%, var(--color-surface-raised));
        color: var(--color-textcolor);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--kb-contrast) 34%, transparent);
    }

    .kb-chip-conflict-mark {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: .95rem;
        height: .95rem;
        padding: 0 .18rem;
        border-radius: 9999px;
        font-size: .64rem;
        font-weight: 800;
        line-height: 1;
    }

    .kb-chip-conflict-mark[data-conflict-kind="contradiction"] {
        background: color-mix(in srgb, var(--kb-contradiction) 24%, transparent);
        color: var(--kb-contradiction);
    }

    .kb-chip-conflict-mark[data-conflict-kind="contrast"] {
        background: color-mix(in srgb, var(--kb-contrast) 24%, transparent);
        color: var(--kb-contrast);
    }

    .kb-conflict-summary {
        display: flex;
        align-items: flex-start;
        gap: .38rem;
        margin: 0;
        padding: .34rem .55rem;
        border-radius: calc(var(--risu-radius-lg) * .85);
        font-size: .72rem;
        line-height: 1.42;
        word-break: keep-all;
    }

    .kb-conflict-summary--contradiction {
        border: 1px solid color-mix(in srgb, var(--kb-contradiction) 62%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--kb-contradiction) 12%, var(--color-surface-inset));
        color: var(--color-textcolor);
    }

    .kb-conflict-summary--contrast {
        border: 1px dashed color-mix(in srgb, var(--kb-contrast) 68%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--kb-contrast) 11%, var(--color-surface-inset));
        color: var(--color-textcolor);
    }

    .kb-conflict-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        min-width: 1.05rem;
        height: 1.05rem;
        margin-top: .08rem;
        border-radius: 9999px;
        font-size: .66rem;
        font-weight: 800;
        line-height: 1;
    }

    .kb-conflict-summary--contradiction .kb-conflict-badge {
        background: color-mix(in srgb, var(--kb-contradiction) 25%, transparent);
        color: var(--kb-contradiction);
    }

    .kb-conflict-summary--contrast .kb-conflict-badge {
        background: color-mix(in srgb, var(--kb-contrast) 25%, transparent);
        color: var(--kb-contrast);
    }

    .kb-more-chips {
        font-size: .72rem;
        font-weight: 650;
        color: var(--color-textcolor2);
        padding-left: .15rem;
    }

    .kb-empty-hint {
        margin: 0;
        font-size: .75rem;
        line-height: 1.4;
        color: var(--color-textcolor2);
    }

    .kb-dense-warning {
        margin: 0;
        font-size: .73rem;
        line-height: 1.4;
        color: var(--color-warning);
    }

    .kb-dock-controls {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .6rem;
        padding-top: .55rem;
        border-top: 1px solid color-mix(in srgb, var(--color-darkborderc) 75%, transparent);
    }

    .kb-refine-mode {
        display: flex;
        flex-direction: column;
        gap: .25rem;
        min-width: 0;
        flex: 1 1 17rem;
    }

    .kb-refine-mode-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .45rem;
    }

    .kb-strip-label {
        flex-shrink: 0;
        font-size: .74rem;
        font-weight: 650;
        color: var(--color-textcolor2);
        white-space: nowrap;
    }

    .kb-refine-mode-hint {
        margin: 0;
        font-size: .71rem;
        line-height: 1.38;
        color: var(--color-textcolor2);
        word-break: keep-all;
        text-wrap: pretty;
    }

    .kb-apply-actions {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: flex-end;
        gap: .4rem;
        margin-left: auto;
        flex-shrink: 0;
    }
</style>
