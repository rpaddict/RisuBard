<script lang="ts">
    import type { Snippet } from 'svelte'
    import { ChevronDownIcon, DicesIcon, RotateCcwIcon, SlidersHorizontalIcon, SparklesIcon, XIcon } from '@lucide/svelte'
    import { getCurrentLocale, language } from 'src/lang'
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
        createEmptyPersonaKeywordState,
        getPersonaKeywordCounts,
        getSelectedKeywordCategories,
        getSelectedKeywordChips,
        randomizePersonaKeywords,
        removePersonaKeywordChip,
        sanitizePersonaKeywordState,
        toggleAppearanceOption,
        toggleDriveOption,
        toggleNuanceOption,
        toggleSpectrumLevel,
        toggleSpeechRegister,
        toggleSpeechStyle,
        type AppearanceMultiGroupId,
        type AppearanceSingleGroupId,
        type PersonaKeywordBuilderUiSnapshot,
        type PersonaKeywordCategoryId,
        type PersonaKeywordOutputLang,
        type PersonaKeywordRefineMode,
        type PersonaKeywordState,
        type PersonaKeywordTabId,
        type SpectrumLevel,
    } from 'src/ts/personaKeywordBuilder'

    interface Props {
        disabled?: boolean
        hasExistingDraft?: boolean
        coreConcept?: string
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

    const uiLang = $derived<PersonaKeywordOutputLang>(
        language.settingsWorkspace.personaManager.builder.keywordBuilder.outputLangKo === '한국어'
            && language.settingsWorkspace.personaManager.builder.keywordBuilder.applyReplace === '초안에 적용'
            ? 'ko'
            : 'en',
    )
    const copy = $derived(language.settingsWorkspace.personaManager.builder.keywordBuilder)
    const counts = $derived(getPersonaKeywordCounts(keywordState))
    const selectedChips = $derived(getSelectedKeywordChips(keywordState, uiLang))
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

    export function resetSelections() {
        keywordState = createEmptyPersonaKeywordState(keywordState.outputLang)
        refineModeChoice = null
    }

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

        {#if expanded}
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
                        onclick={() => { activeTab = tab.id }}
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
                                            <button
                                                type="button"
                                                data-persona-spectrum-option={`${axis.id}:-2`}
                                                class="kb-spectrum-cell"
                                                class:active={activeLevel === -2}
                                                aria-pressed={activeLevel === -2}
                                                disabled={disabled}
                                                title={axis.options[0].output[keywordState.outputLang]}
                                                onclick={() => handleSpectrum(axis.id, -2)}
                                            >{axis.options[0].label[uiLang]}</button>
                                            <button
                                                type="button"
                                                data-persona-spectrum-option={`${axis.id}:-1`}
                                                class="kb-spectrum-cell"
                                                class:active={activeLevel === -1}
                                                aria-pressed={activeLevel === -1}
                                                disabled={disabled}
                                                title={axis.options[1].output[keywordState.outputLang]}
                                                onclick={() => handleSpectrum(axis.id, -1)}
                                            >{axis.options[1].label[uiLang]}</button>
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
                                            <button
                                                type="button"
                                                data-persona-spectrum-option={`${axis.id}:1`}
                                                class="kb-spectrum-cell"
                                                class:active={activeLevel === 1}
                                                aria-pressed={activeLevel === 1}
                                                disabled={disabled}
                                                title={axis.options[2].output[keywordState.outputLang]}
                                                onclick={() => handleSpectrum(axis.id, 1)}
                                            >{axis.options[2].label[uiLang]}</button>
                                            <button
                                                type="button"
                                                data-persona-spectrum-option={`${axis.id}:2`}
                                                class="kb-spectrum-cell"
                                                class:active={activeLevel === 2}
                                                aria-pressed={activeLevel === 2}
                                                disabled={disabled}
                                                title={axis.options[3].output[keywordState.outputLang]}
                                                onclick={() => handleSpectrum(axis.id, 2)}
                                            >{axis.options[3].label[uiLang]}</button>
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
                                                <button
                                                    type="button"
                                                    data-skin-part="button"
                                                    data-skin-variant={active ? 'binding' : 'default'}
                                                    data-persona-drive-option={`${group.id}:${option.id}`}
                                                    class="risu-button-lift kb-pill-btn"
                                                    class:active
                                                    aria-pressed={active}
                                                    title={option.output[keywordState.outputLang]}
                                                    disabled={disabled}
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
                                            <button
                                                type="button"
                                                data-skin-part="button"
                                                data-skin-variant={active ? 'binding' : 'default'}
                                                data-persona-nuance-option={option.id}
                                                class="risu-button-lift kb-pill-btn"
                                                class:active
                                                aria-pressed={active}
                                                title={option.output[keywordState.outputLang]}
                                                disabled={disabled}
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
                                            <button
                                                type="button"
                                                data-skin-part="button"
                                                data-skin-variant={active ? 'binding' : 'default'}
                                                data-persona-speech-register={option.id}
                                                class="risu-button-lift kb-pill-btn"
                                                class:active
                                                aria-pressed={active}
                                                title={option.output[keywordState.outputLang]}
                                                disabled={disabled}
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
                                            <button
                                                type="button"
                                                data-skin-part="button"
                                                data-skin-variant={active ? 'binding' : 'default'}
                                                data-persona-speech-style={option.id}
                                                class="risu-button-lift kb-pill-btn"
                                                class:active
                                                aria-pressed={active}
                                                title={option.output[keywordState.outputLang]}
                                                disabled={disabled}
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
                                                <button
                                                    type="button"
                                                    data-skin-part="button"
                                                    data-skin-variant={active ? 'binding' : 'default'}
                                                    data-persona-appearance-option={`${group.id}:${option.id}`}
                                                    class="risu-button-lift kb-pill-btn"
                                                    class:active
                                                    aria-pressed={active}
                                                    title={option.output[keywordState.outputLang]}
                                                    disabled={disabled}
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
                    data-skin-part="input"
                    data-persona-builder-core-concept
                    class="kb-concept-input"
                    rows="2"
                    bind:value={coreConcept}
                    placeholder={copy.coreConceptPlaceholder}
                    disabled={disabled}
                ></textarea>
            </div>

            <div class="kb-dock-selection">
                {#if visibleChips.length > 0}
                    <div class="kb-selected-chips">
                        {#each visibleChips as chip (chip.key)}
                            <button
                                type="button"
                                data-skin-part="chip"
                                data-skin-variant="secondary"
                                class="kb-selected-chip"
                                aria-label={copy.removeChip(chip.label)}
                                title={copy.removeChip(chip.label)}
                                disabled={disabled}
                                onclick={() => { keywordState = removePersonaKeywordChip(keywordState, chip) }}
                            >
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
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: .35rem;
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

    .kb-pill-btn:hover:not(:disabled):not(.active) {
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
        border-radius: 9999px;
        font-size: .72rem;
        font-weight: 550;
        line-height: 1.2;
        color: var(--color-textcolor2);
        text-align: center;
        word-break: keep-all;
        overflow-wrap: break-word;
        transition: background-color 140ms ease, color 140ms ease, box-shadow 140ms ease;
    }

    .kb-spectrum-cell:hover:not(:disabled):not(.active) {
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
        padding: .5rem .72rem;
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .82rem;
        line-height: 1.48;
        outline: none;
        transition: border-color 140ms ease, box-shadow 140ms ease;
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

    .kb-selected-chip:hover:not(:disabled) {
        background: color-mix(in srgb, var(--color-binding) 40%, var(--color-darkbutton));
        border-color: var(--color-binding-border);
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
