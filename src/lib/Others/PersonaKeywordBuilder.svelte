<script lang="ts">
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
        getSelectedKeywordChips,
        randomizePersonaKeywords,
        removePersonaKeywordChip,
        toggleAppearanceOption,
        toggleDriveOption,
        toggleNuanceOption,
        toggleSpectrumLevel,
        toggleSpeechRegister,
        toggleSpeechStyle,
        type AppearanceMultiGroupId,
        type AppearanceSingleGroupId,
        type PersonaKeywordOutputLang,
        type PersonaKeywordState,
        type PersonaKeywordTabId,
        type SpectrumLevel,
    } from 'src/ts/personaKeywordBuilder'

    interface Props {
        disabled?: boolean
        onApplySheet: (sheet: string, mode: 'replace' | 'append', outputLang: PersonaKeywordOutputLang) => void
        onRefineWithAi: (sheet: string, outputLang: PersonaKeywordOutputLang) => void
    }

    let {
        disabled = false,
        onApplySheet,
        onRefineWithAi,
    }: Props = $props()

    function resolveInitialLang(): PersonaKeywordOutputLang {
        return getCurrentLocale().toLowerCase().startsWith('ko') ? 'ko' : 'en'
    }

    let expanded = $state(true)
    let activeTab = $state<PersonaKeywordTabId>('spectrum')
    let keywordState = $state<PersonaKeywordState>(createEmptyPersonaKeywordState(resolveInitialLang()))

    const uiLang = $derived<PersonaKeywordOutputLang>(
        language.settingsWorkspace.personaManager.builder.keywordBuilder.outputLangKo === '한국어'
            && language.settingsWorkspace.personaManager.builder.keywordBuilder.applyReplace === '초안에 적용'
            ? 'ko'
            : 'en',
    )
    const copy = $derived(language.settingsWorkspace.personaManager.builder.keywordBuilder)
    const counts = $derived(getPersonaKeywordCounts(keywordState))
    const selectedChips = $derived(getSelectedKeywordChips(keywordState, uiLang))
    const visibleChips = $derived(selectedChips.slice(0, 12))
    const hiddenChipCount = $derived(Math.max(0, selectedChips.length - visibleChips.length))
    const generatedSheet = $derived(buildPersonaKeywordSheet(keywordState))
    const hasSelection = $derived(generatedSheet.length > 0)

    const tabs = $derived<Array<{ id: PersonaKeywordTabId; label: string; count: number }>>([
        { id: 'spectrum', label: copy.tabSpectrum, count: counts.spectrum },
        { id: 'drive', label: copy.tabDrive, count: counts.drive },
        { id: 'tone', label: copy.tabTone, count: counts.tone },
        { id: 'appearance', label: copy.tabAppearance, count: counts.appearance },
    ])

    export function resetSelections() {
        keywordState = createEmptyPersonaKeywordState(keywordState.outputLang)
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

    function handleRefine() {
        if (disabled || !generatedSheet) return
        onRefineWithAi(generatedSheet, keywordState.outputLang)
    }

    function isAppearanceSelected(groupId: string, mode: 'single' | 'multi', optionId: string): boolean {
        if (mode === 'single') {
            return keywordState.appearanceSingle[groupId as AppearanceSingleGroupId] === optionId
        }
        return keywordState.appearanceMulti[groupId as AppearanceMultiGroupId].includes(optionId)
    }
</script>

<section data-persona-keyword-builder class="keyword-builder">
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
                <SlidersHorizontalIcon size={16} class="kb-title-icon" />
                <span class="kb-title">{copy.title}</span>
                {#if counts.total > 0}
                    <span data-persona-keyword-count class="kb-count-pill">{copy.selectedCount(counts.total)}</span>
                {/if}
            </span>
            <ChevronDownIcon size={16} class={`kb-chevron ${expanded ? 'open' : ''}`} />
        </button>

        <div class="kb-header-actions">
            <div class="kb-lang-switch" role="group" aria-label={copy.outputLangLabel}>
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
                size="sm"
                variant="outline"
                disabled={disabled}
                onclick={handleRandomize}
                title={copy.randomize}
            >
                <DicesIcon size={14} />
                <span>{copy.randomize}</span>
            </ShButton>
            <ShButton
                data-persona-keyword-clear
                size="icon-sm"
                variant="ghost"
                disabled={disabled || counts.total === 0}
                onclick={handleClear}
                aria-label={copy.clear}
                title={copy.clear}
            ><RotateCcwIcon size={14} /></ShButton>
        </div>
    </div>

    {#if expanded}
        <p class="kb-subtitle">{copy.subtitle}</p>

        <div class="kb-archetypes" aria-label={copy.quickArchetypes}>
            <span class="kb-strip-label">{copy.quickArchetypes}</span>
            <div class="kb-archetype-list">
                {#each PERSONA_KEYWORD_ARCHETYPES as archetype (archetype.id)}
                    <button
                        type="button"
                        data-persona-keyword-archetype={archetype.id}
                        class="kb-archetype-chip"
                        class:active={keywordState.activeArchetypeId === archetype.id}
                        aria-pressed={keywordState.activeArchetypeId === archetype.id}
                        title={archetype.summary[uiLang]}
                        disabled={disabled}
                        onclick={() => handleArchetype(archetype.id)}
                    >{archetype.label[uiLang]}</button>
                {/each}
            </div>
        </div>

        <div class="kb-tabs" role="tablist" aria-label={copy.title}>
            {#each tabs as tab (tab.id)}
                <button
                    type="button"
                    role="tab"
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

        <div class="kb-panel" role="tabpanel">
            {#if activeTab === 'spectrum'}
                <div class="kb-spectrum-list">
                    {#each PERSONA_SPECTRUM_AXES as axis (axis.id)}
                        {@const activeLevel = keywordState.spectrum[axis.id]}
                        <div class="kb-spectrum-row" data-persona-spectrum-axis={axis.id}>
                            <div class="kb-spectrum-meta">
                                <span class="kb-axis-title">{axis.title[uiLang]}</span>
                                <span class="kb-axis-poles">
                                    {axis.leftPole[uiLang]} ↔ {axis.rightPole[uiLang]}
                                </span>
                            </div>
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
                    {/each}
                </div>
            {:else if activeTab === 'drive'}
                <div class="kb-group-stack">
                    {#each PERSONA_DRIVE_GROUPS as group (group.id)}
                        <div class="kb-group" data-persona-drive-group={group.id}>
                            <div class="kb-group-head">
                                <h3>{group.title[uiLang]}</h3>
                                <span>{group.hint[uiLang]}</span>
                            </div>
                            <div class="kb-chip-grid">
                                {#each group.options as option (option.id)}
                                    {@const active = keywordState.drives[group.id].includes(option.id)}
                                    <button
                                        type="button"
                                        data-persona-drive-option={`${group.id}:${option.id}`}
                                        class="kb-tag-chip"
                                        class:active
                                        aria-pressed={active}
                                        title={option.output[keywordState.outputLang]}
                                        disabled={disabled}
                                        onclick={() => { keywordState = toggleDriveOption(keywordState, group.id, option.id) }}
                                    >{option.label[uiLang]}</button>
                                {/each}
                            </div>
                        </div>
                    {/each}
                </div>
            {:else if activeTab === 'tone'}
                <div class="kb-group-stack">
                    <div class="kb-group">
                        <div class="kb-group-head">
                            <h3>{copy.nuanceTitle}</h3>
                            <span>{copy.nuanceHint}</span>
                        </div>
                        <div class="kb-chip-grid">
                            {#each PERSONA_NUANCE_OPTIONS as option (option.id)}
                                {@const active = keywordState.nuances.includes(option.id)}
                                <button
                                    type="button"
                                    data-persona-nuance-option={option.id}
                                    class="kb-tag-chip"
                                    class:active
                                    aria-pressed={active}
                                    title={option.output[keywordState.outputLang]}
                                    disabled={disabled}
                                    onclick={() => { keywordState = toggleNuanceOption(keywordState, option.id) }}
                                >{option.label[uiLang]}</button>
                            {/each}
                        </div>
                    </div>

                    <div class="kb-group">
                        <div class="kb-group-head">
                            <h3>{copy.speechRegisterTitle}</h3>
                        </div>
                        <div class="kb-chip-grid">
                            {#each PERSONA_SPEECH_REGISTER_OPTIONS as option (option.id)}
                                {@const active = keywordState.speechRegister === option.id}
                                <button
                                    type="button"
                                    data-persona-speech-register={option.id}
                                    class="kb-tag-chip"
                                    class:active
                                    aria-pressed={active}
                                    title={option.output[keywordState.outputLang]}
                                    disabled={disabled}
                                    onclick={() => { keywordState = toggleSpeechRegister(keywordState, option.id) }}
                                >{option.label[uiLang]}</button>
                            {/each}
                        </div>
                    </div>

                    <div class="kb-group">
                        <div class="kb-group-head">
                            <h3>{copy.speechStyleTitle}</h3>
                        </div>
                        <div class="kb-chip-grid">
                            {#each PERSONA_SPEECH_STYLE_OPTIONS as option (option.id)}
                                {@const active = keywordState.speechStyles.includes(option.id)}
                                <button
                                    type="button"
                                    data-persona-speech-style={option.id}
                                    class="kb-tag-chip"
                                    class:active
                                    aria-pressed={active}
                                    title={option.output[keywordState.outputLang]}
                                    disabled={disabled}
                                    onclick={() => { keywordState = toggleSpeechStyle(keywordState, option.id) }}
                                >{option.label[uiLang]}</button>
                            {/each}
                        </div>
                    </div>

                    <div class="kb-custom-field">
                        <label for="persona-keyword-custom-trait">{copy.customTraitLabel}</label>
                        <input
                            id="persona-keyword-custom-trait"
                            data-persona-keyword-custom-trait
                            type="text"
                            bind:value={keywordState.customTrait}
                            placeholder={copy.customTraitPlaceholder}
                            disabled={disabled}
                        />
                    </div>
                </div>
            {:else}
                <div class="kb-appearance-grid">
                    {#each PERSONA_APPEARANCE_GROUPS as group (group.id)}
                        <div class="kb-group" data-persona-appearance-group={group.id}>
                            <div class="kb-group-head">
                                <h3>{group.title[uiLang]}</h3>
                            </div>
                            <div class="kb-chip-grid">
                                {#each group.options as option (option.id)}
                                    {@const active = isAppearanceSelected(group.id, group.mode, option.id)}
                                    <button
                                        type="button"
                                        data-persona-appearance-option={`${group.id}:${option.id}`}
                                        class="kb-tag-chip"
                                        class:active
                                        aria-pressed={active}
                                        title={option.output[keywordState.outputLang]}
                                        disabled={disabled}
                                        onclick={() => { keywordState = toggleAppearanceOption(keywordState, group.id, option.id) }}
                                    >{option.label[uiLang]}</button>
                                {/each}
                            </div>
                        </div>
                    {/each}
                </div>

                <div class="kb-custom-field">
                    <label for="persona-keyword-custom-appearance">{copy.customAppearanceLabel}</label>
                    <input
                        id="persona-keyword-custom-appearance"
                        data-persona-keyword-custom-appearance
                        type="text"
                        bind:value={keywordState.customAppearance}
                        placeholder={copy.customAppearancePlaceholder}
                        disabled={disabled}
                    />
                </div>
            {/if}
        </div>

        <div class="kb-footer">
            <div class="kb-summary">
                {#if visibleChips.length > 0}
                    <div class="kb-selected-chips">
                        {#each visibleChips as chip (chip.key)}
                            <button
                                type="button"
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

            <div class="kb-apply-actions">
                <ShButton
                    data-persona-keyword-apply-replace
                    size="sm"
                    variant="primary"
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
                    variant="soft-primary"
                    disabled={disabled || !hasSelection}
                    onclick={handleRefine}
                >
                    <SparklesIcon size={14} />
                    <span>{copy.refineWithAi}</span>
                </ShButton>
            </div>
        </div>
    {/if}
</section>

<style>
    .keyword-builder {
        display: flex;
        flex-direction: column;
        gap: .7rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.3);
        padding: .85rem;
        background: var(--color-surface-raised);
    }

    .kb-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .55rem;
    }

    .kb-collapse-trigger {
        display: inline-flex;
        align-items: center;
        gap: .5rem;
        min-height: 2rem;
        padding: .2rem .35rem;
        border-radius: calc(var(--risu-radius-lg) * .85);
        color: var(--color-textcolor);
        text-align: left;
        transition: background-color 140ms ease;
    }

    .kb-collapse-trigger:hover {
        background: color-mix(in srgb, var(--color-selected) 45%, transparent);
    }

    .kb-collapse-trigger:focus-visible,
    .kb-lang-switch button:focus-visible,
    .kb-archetype-chip:focus-visible,
    .kb-tab:focus-visible,
    .kb-spectrum-cell:focus-visible,
    .kb-tag-chip:focus-visible,
    .kb-selected-chip:focus-visible {
        outline: 2px solid var(--color-borderc);
        outline-offset: 1px;
    }

    .kb-title-wrap {
        display: inline-flex;
        align-items: center;
        gap: .45rem;
        flex-wrap: wrap;
    }

    .kb-title-wrap :global(.kb-title-icon) {
        color: var(--color-primary);
        flex-shrink: 0;
    }

    .kb-title {
        font-size: .9rem;
        font-weight: 650;
        color: var(--color-textcolor);
    }

    .kb-count-pill {
        display: inline-flex;
        align-items: center;
        padding: .1rem .45rem;
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-primary) 18%, var(--color-surface-inset));
        color: var(--color-textcolor);
        font-size: .72rem;
        font-weight: 600;
        font-variant-numeric: tabular-nums;
    }

    .kb-collapse-trigger :global(.kb-chevron) {
        color: var(--color-textcolor2);
        transition: transform 160ms ease;
        flex-shrink: 0;
    }

    .kb-collapse-trigger :global(.kb-chevron.open) {
        transform: rotate(180deg);
    }

    .kb-header-actions {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: .4rem;
    }

    .kb-lang-switch {
        display: inline-flex;
        align-items: center;
        padding: 2px;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * .85);
        background: var(--color-surface-inset);
    }

    .kb-lang-switch button {
        min-height: 1.7rem;
        padding: .15rem .55rem;
        border-radius: calc(var(--risu-radius-lg) * .65);
        font-size: .74rem;
        font-weight: 600;
        color: var(--color-textcolor2);
        transition: background-color 140ms ease, color 140ms ease;
    }

    .kb-lang-switch button:hover:not(:disabled) {
        color: var(--color-textcolor);
    }

    .kb-lang-switch button.active {
        background: var(--color-binding);
        color: var(--color-binding-text);
    }

    .kb-subtitle {
        margin: -.2rem 0 0;
        font-size: .78rem;
        line-height: 1.45;
        color: var(--color-textcolor2);
    }

    .kb-archetypes {
        display: flex;
        align-items: flex-start;
        gap: .55rem;
        padding-top: .1rem;
    }

    .kb-strip-label {
        flex-shrink: 0;
        padding-top: .28rem;
        font-size: .74rem;
        font-weight: 600;
        color: var(--color-textcolor2);
    }

    .kb-archetype-list {
        display: flex;
        flex-wrap: wrap;
        gap: .35rem;
        min-width: 0;
    }

    .kb-archetype-chip {
        min-height: 1.85rem;
        padding: .2rem .6rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 999px;
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .75rem;
        font-weight: 550;
        transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
    }

    .kb-archetype-chip:hover:not(:disabled) {
        border-color: var(--color-borderc);
        background: color-mix(in srgb, var(--color-selected) 55%, var(--color-surface-inset));
    }

    .kb-archetype-chip.active {
        border-color: var(--color-primary);
        background: color-mix(in srgb, var(--color-primary) 22%, var(--color-surface-inset));
        color: var(--color-textcolor);
        font-weight: 650;
    }

    .kb-tabs {
        display: flex;
        flex-wrap: wrap;
        gap: .3rem;
        border-bottom: 1px solid color-mix(in srgb, var(--color-darkborderc) 80%, transparent);
        padding-bottom: .5rem;
    }

    .kb-tab {
        display: inline-flex;
        align-items: center;
        gap: .38rem;
        min-height: 2rem;
        padding: .25rem .7rem;
        border-radius: calc(var(--risu-radius-lg) * .85);
        font-size: .8rem;
        font-weight: 600;
        color: var(--color-textcolor2);
        transition: background-color 140ms ease, color 140ms ease;
    }

    .kb-tab:hover {
        color: var(--color-textcolor);
        background: color-mix(in srgb, var(--color-selected) 45%, transparent);
    }

    .kb-tab.active {
        background: color-mix(in srgb, var(--color-primary) 18%, var(--color-surface-inset));
        color: var(--color-textcolor);
    }

    .kb-tab-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 1.15rem;
        height: 1.15rem;
        padding: 0 .3rem;
        border-radius: 999px;
        background: var(--color-binding);
        color: var(--color-binding-text);
        font-size: .68rem;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
    }

    .kb-panel {
        display: flex;
        flex-direction: column;
        gap: .75rem;
    }

    .kb-spectrum-list {
        display: flex;
        flex-direction: column;
        gap: .55rem;
    }

    .kb-spectrum-row {
        display: grid;
        grid-template-columns: minmax(9.5rem, 12rem) minmax(0, 1fr);
        align-items: center;
        gap: .65rem;
    }

    .kb-spectrum-meta {
        display: flex;
        flex-direction: column;
        gap: .1rem;
        min-width: 0;
    }

    .kb-axis-title {
        font-size: .8rem;
        font-weight: 650;
        color: var(--color-textcolor);
    }

    .kb-axis-poles {
        font-size: .71rem;
        color: var(--color-textcolor2);
        overflow-wrap: anywhere;
    }

    .kb-spectrum-track {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(3.2rem, .62fr) minmax(0, 1fr) minmax(0, 1fr);
        gap: 3px;
        padding: 3px;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * .95);
        background: var(--color-surface-inset);
    }

    .kb-spectrum-cell {
        min-height: 2rem;
        padding: .25rem .35rem;
        border-radius: calc(var(--risu-radius-lg) * .7);
        font-size: .74rem;
        font-weight: 550;
        line-height: 1.25;
        color: var(--color-textcolor2);
        text-align: center;
        word-break: keep-all;
        overflow-wrap: break-word;
        transition: background-color 140ms ease, color 140ms ease;
    }

    .kb-spectrum-cell:hover:not(:disabled) {
        background: color-mix(in srgb, var(--color-selected) 55%, transparent);
        color: var(--color-textcolor);
    }

    .kb-spectrum-cell.active {
        background: var(--color-binding);
        color: var(--color-binding-text);
        font-weight: 650;
    }

    .kb-spectrum-neutral {
        font-size: .7rem;
        opacity: .72;
    }

    .kb-spectrum-neutral.neutral-active {
        background: color-mix(in srgb, var(--color-darkborderc) 55%, transparent);
        color: var(--color-textcolor);
        opacity: 1;
    }

    .kb-group-stack {
        display: flex;
        flex-direction: column;
        gap: .8rem;
    }

    .kb-appearance-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: .75rem .9rem;
    }

    .kb-group {
        display: flex;
        flex-direction: column;
        gap: .4rem;
        min-width: 0;
    }

    .kb-group-head {
        display: flex;
        flex-wrap: wrap;
        align-items: baseline;
        gap: .45rem;
    }

    .kb-group-head h3 {
        margin: 0;
        font-size: .8rem;
        font-weight: 650;
        color: var(--color-textcolor);
    }

    .kb-group-head span {
        font-size: .72rem;
        color: var(--color-textcolor2);
    }

    .kb-chip-grid {
        display: flex;
        flex-wrap: wrap;
        gap: .35rem;
    }

    .kb-tag-chip {
        min-height: 1.95rem;
        padding: .22rem .62rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * .85);
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .76rem;
        font-weight: 500;
        line-height: 1.25;
        transition: background-color 140ms ease, border-color 140ms ease, color 140ms ease;
    }

    .kb-tag-chip:hover:not(:disabled) {
        border-color: var(--color-borderc);
        background: color-mix(in srgb, var(--color-selected) 55%, var(--color-surface-inset));
    }

    .kb-tag-chip.active {
        border-color: var(--color-binding-border);
        background: var(--color-binding);
        color: var(--color-binding-text);
        font-weight: 600;
    }

    .kb-custom-field {
        display: flex;
        flex-direction: column;
        gap: .32rem;
    }

    .kb-custom-field label {
        font-size: .76rem;
        font-weight: 600;
        color: var(--color-textcolor2);
    }

    .kb-custom-field input {
        width: 100%;
        min-height: 2.2rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * .9);
        padding: .4rem .65rem;
        background: var(--color-surface-inset);
        color: var(--color-textcolor);
        font-size: .8rem;
        outline: none;
    }

    .kb-custom-field input:focus {
        border-color: var(--color-borderc);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-borderc) 30%, transparent);
    }

    .kb-footer {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .65rem;
        padding-top: .65rem;
        border-top: 1px solid color-mix(in srgb, var(--color-darkborderc) 80%, transparent);
    }

    .kb-summary {
        display: flex;
        flex-direction: column;
        gap: .3rem;
        flex: 1 1 18rem;
        min-width: 0;
    }

    .kb-selected-chips {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .3rem;
    }

    .kb-selected-chip {
        display: inline-flex;
        align-items: center;
        gap: .25rem;
        min-height: 1.65rem;
        padding: .1rem .48rem;
        border: 1px solid color-mix(in srgb, var(--color-primary) 45%, var(--color-darkborderc));
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-primary) 14%, var(--color-surface-inset));
        color: var(--color-textcolor);
        font-size: .72rem;
        font-weight: 550;
    }

    .kb-selected-chip:hover:not(:disabled) {
        background: color-mix(in srgb, var(--color-primary) 26%, var(--color-surface-inset));
    }

    .kb-more-chips {
        font-size: .72rem;
        font-weight: 600;
        color: var(--color-textcolor2);
        padding-left: .15rem;
    }

    .kb-empty-hint {
        margin: 0;
        font-size: .76rem;
        line-height: 1.4;
        color: var(--color-textcolor2);
    }

    .kb-dense-warning {
        margin: 0;
        font-size: .74rem;
        line-height: 1.4;
        color: var(--color-warning);
    }

    .kb-apply-actions {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .4rem;
        flex-shrink: 0;
    }

    @media (max-width: 760px) {
        .kb-spectrum-row {
            grid-template-columns: 1fr;
            gap: .3rem;
        }

        .kb-spectrum-cell {
            padding: .24rem .2rem;
            font-size: .72rem;
        }

        .kb-appearance-grid {
            grid-template-columns: 1fr;
        }

        .kb-archetypes {
            flex-direction: column;
            gap: .3rem;
        }

        .kb-strip-label {
            padding-top: 0;
        }
    }
</style>
