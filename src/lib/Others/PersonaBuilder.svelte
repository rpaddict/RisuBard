<script lang="ts">
    import { onDestroy, tick } from 'svelte'
    import { ChevronLeftIcon, ChevronRightIcon, FileTextIcon, LoaderCircleIcon, PaletteIcon, RotateCcwIcon, SendIcon, SparklesIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import ShButton from 'src/lib/UI/GUI/ShButton.svelte'
    import ShDialog from 'src/lib/UI/GUI/ShDialog.svelte'
    import ManagerResizeHandles from 'src/lib/UI/GUI/ManagerResizeHandles.svelte'
    import DraftSplitHandle from 'src/lib/UI/GUI/DraftSplitHandle.svelte'
    import { persistElementHeight } from 'src/ts/gui/resizableSize'
    import { getModuleLorebooksWithSources } from 'src/ts/process/modules'
    import { requestChatData } from 'src/ts/process/request/request'
    import {
        DEFAULT_PERSONA_BUILDER_TASK_PROMPT,
        buildPersonaBuilderMessages,
        clearPersonaBuilderSessionDraft,
        collectPersonaBuilderSources,
        loadPersonaBuilderSessionDraft,
        matchPersonaBuilderCharacterLorebook,
        movePersonaBuilderOriginalHistory,
        personaBuilderDraftStorageKey,
        recordPersonaBuilderOriginalHistory,
        resolvePersonaBuilderPromptPreset,
        savePersonaBuilderSessionDraft,
        type PersonaBuilderSelections,
        type PersonaBuilderSourceSnapshot,
    } from 'src/ts/personaBuilder'
    import { getActivePromptOverlayTemplate, getCurrentCharacter, type character } from 'src/ts/storage/database.svelte'
    import { DBState } from 'src/ts/stores.svelte'
    import PersonaPromptPresetEditor from './PersonaPromptPresetEditor.svelte'
    import PersonaKeywordBuilder from './PersonaKeywordBuilder.svelte'
    import {
        buildPersonaKeywordRefinementInstruction,
        collectPersonaKeywordImportCandidates,
        mergePersonaKeywordSheet,
        resolveNextPersonaBuilderMetadata,
        sanitizePersonaBuilderMetadata,
        updateKeywordRefinementInstruction,
        type PersonaBuilderMetadata,
        type PersonaKeywordBuilderUiSnapshot,
        type PersonaKeywordCategoryId,
        type PersonaKeywordOutputLang,
        type PersonaKeywordRefineMode,
    } from 'src/ts/personaKeywordBuilder'

    interface Props {
        open?: boolean
        personaId?: string
        personaName: string
        currentDescription: string
        initialMetadata?: PersonaBuilderMetadata
        resolvePersonaIcon?: (icon: string) => Promise<string>
        onCopyDraft: (draft: string, metadata?: PersonaBuilderMetadata) => void | Promise<void>
    }

    let {
        open = $bindable(false),
        personaId = '',
        personaName,
        currentDescription,
        initialMetadata = undefined,
        resolvePersonaIcon = undefined,
        onCopyDraft,
    }: Props = $props()
    const copy = $derived(language.settingsWorkspace.personaManager.builder)
    const draftStorageKey = $derived(personaBuilderDraftStorageKey(personaId, personaName))
    const uiLang = $derived<PersonaKeywordOutputLang>(
        language.settingsWorkspace.personaManager.builder.keywordBuilder.outputLangKo === '한국어'
            && language.settingsWorkspace.personaManager.builder.keywordBuilder.applyReplace === '초안에 적용'
            ? 'ko'
            : 'en',
    )

    let taskInstruction = $state(DEFAULT_PERSONA_BUILDER_TASK_PROMPT)
    let styleInstruction = $state('')
    let taskPresetId = $state('builtin:task-default')
    let stylePresetId = $state('')
    let coreConcept = $state('')
    let excludeExistingDraft = $state(false)
    let userInstruction = $state('')
    let originalDraft = $state('')
    let originalHistory = $state<string[]>([])
    let originalHistoryIndex = $state(0)
    let draft = $state('')
    const hasExistingPersonaText = $derived(Boolean(draft.trim() || originalDraft.trim()))
    let sources = $state<PersonaBuilderSourceSnapshot>({
        systemPrompt: '',
        characterDescription: '',
        characterLorebook: '',
        moduleLorebook: '',
    })
    let selections = $state<PersonaBuilderSelections>({
        systemPrompt: true,
        characterDescription: true,
        characterLorebook: false,
        moduleLorebook: false,
    })
    let activePromptModal = $state<'task' | 'style' | null>(null)
    let currentCharacter = $state<character | undefined>()
    let savedPersonaMetadata = $state<PersonaBuilderMetadata | undefined>(undefined)
    let generating = $state(false)
    let error = $state('')
    const importCandidates = $derived(collectPersonaKeywordImportCandidates({
        globalPersonas: DBState.db.personas ?? [],
        characterPersonas: currentCharacter?.personas ?? [],
        characterName: currentCharacter?.name,
        excludePersonaId: personaId,
        uiLang,
    }))
    let abortController: AbortController | null = null
    let dialogElement = $state<HTMLElement | null>(null)
    let draftComparisonElement = $state<HTMLElement | null>(null)
    let keywordBuilder = $state<ReturnType<typeof PersonaKeywordBuilder> | null>(null)
    let latestKeywordSnapshot = $state<PersonaKeywordBuilderUiSnapshot | undefined>(undefined)
    let lastAutoKeywordInstruction = $state('')
    let baseDescription = $state('')
    let restoredFromDraft = $state(false)
    let draftSavedIndicator = $state(false)
    let sessionReady = false
    let skipNextDraftRestore = false
    let skipNextInitialMetadata = false
    let activeDraftStorageKey = ''
    let saveDraftTimer: ReturnType<typeof setTimeout> | null = null
    let wasOpen = false

    function clearDraftSaveTimer() {
        if (saveDraftTimer !== null) {
            clearTimeout(saveDraftTimer)
            saveDraftTimer = null
        }
    }

    function persistSessionDraftNow(targetKey = activeDraftStorageKey || draftStorageKey) {
        if (!sessionReady || !targetKey) return
        clearDraftSaveTimer()
        const saved = savePersonaBuilderSessionDraft(targetKey, {
            baseDescription,
            taskInstruction,
            styleInstruction,
            taskPresetId,
            stylePresetId,
            coreConcept,
            excludeExistingDraft,
            userInstruction,
            lastAutoKeywordInstruction,
            originalDraft,
            originalHistory: [...originalHistory],
            originalHistoryIndex,
            draft,
            selections: { ...selections },
            keywordUi: latestKeywordSnapshot ?? keywordBuilder?.getSnapshot(),
        })
        if (saved) draftSavedIndicator = true
    }

    function scheduleSessionDraftSave() {
        if (!sessionReady || !open) return
        clearDraftSaveTimer()
        saveDraftTimer = setTimeout(() => {
            saveDraftTimer = null
            persistSessionDraftNow()
        }, 250)
    }

    function abortRequest() {
        abortController?.abort()
        abortController = null
        generating = false
    }

    async function initializeBuilder(initialDraft = '') {
        abortRequest()
        clearDraftSaveTimer()
        sessionReady = false
        const shouldSkipRestore = skipNextDraftRestore
        skipNextDraftRestore = false
        const shouldUseInitialMetadata = !skipNextInitialMetadata
        skipNextInitialMetadata = false
        const storageKey = draftStorageKey
        activeDraftStorageKey = storageKey
        savedPersonaMetadata = sanitizePersonaBuilderMetadata(initialMetadata)

        const { risuChatParser } = await import('src/ts/parser/parser.svelte')
        currentCharacter = getCurrentCharacter() ?? undefined
        sources = collectPersonaBuilderSources({
            database: { ...DBState.db, promptTemplate: getActivePromptOverlayTemplate(DBState.db) ?? undefined },
            character: currentCharacter,
            moduleLorebooks: getModuleLorebooksWithSources(),
            parsePrompt: (text, role) => risuChatParser(text, { chara: currentCharacter, role }),
        })
        const defaultSelections: PersonaBuilderSelections = {
            systemPrompt: !!sources.systemPrompt,
            characterDescription: !!sources.characterDescription,
            characterLorebook: false,
            moduleLorebook: false,
        }
        const selectedStylePreset = resolvePersonaBuilderPromptPreset(
            DBState.db.personaBuilderPromptPresets ?? [],
            'style',
            DBState.db.personaBuilderStylePromptPresetId,
        )

        const saved = !shouldSkipRestore && !initialDraft
            ? loadPersonaBuilderSessionDraft(storageKey)
            : null

        if (saved) {
            selections = {
                systemPrompt: defaultSelections.systemPrompt && saved.selections.systemPrompt,
                characterDescription: defaultSelections.characterDescription && saved.selections.characterDescription,
                characterLorebook: defaultSelections.characterLorebook && saved.selections.characterLorebook,
                moduleLorebook: defaultSelections.moduleLorebook && saved.selections.moduleLorebook,
            }
            taskInstruction = saved.taskInstruction || DEFAULT_PERSONA_BUILDER_TASK_PROMPT
            styleInstruction = saved.styleInstruction
            taskPresetId = saved.taskPresetId || 'builtin:task-default'
            stylePresetId = saved.stylePresetId
            coreConcept = saved.coreConcept ?? ''
            excludeExistingDraft = Boolean(saved.excludeExistingDraft)
            userInstruction = saved.userInstruction
            lastAutoKeywordInstruction = saved.lastAutoKeywordInstruction ?? ''
            // Sync untouched originalDraft when the persona description changed externally while closed.
            const externalChanged = saved.baseDescription !== currentDescription
            const originalUntouched = saved.originalDraft === saved.baseDescription && saved.originalHistory.length <= 1
            if (externalChanged && originalUntouched && !saved.draft.trim()) {
                originalDraft = currentDescription
                originalHistory = [currentDescription]
                originalHistoryIndex = 0
                baseDescription = currentDescription
            } else {
                originalDraft = saved.originalDraft
                originalHistory = saved.originalHistory
                originalHistoryIndex = saved.originalHistoryIndex
                baseDescription = saved.baseDescription || currentDescription
            }
            draft = saved.draft
            error = ''
            restoredFromDraft = true
            draftSavedIndicator = true
            await tick()
            if (saved.keywordUi) {
                keywordBuilder?.restoreSnapshot(saved.keywordUi)
                latestKeywordSnapshot = keywordBuilder?.getSnapshot()
            } else {
                keywordBuilder?.resetSelections()
                latestKeywordSnapshot = keywordBuilder?.getSnapshot()
            }
        } else {
            const restoredMeta = shouldUseInitialMetadata && !initialDraft
                ? savedPersonaMetadata
                : undefined
            selections = defaultSelections
            taskInstruction = DEFAULT_PERSONA_BUILDER_TASK_PROMPT
            styleInstruction = selectedStylePreset?.content ?? ''
            taskPresetId = 'builtin:task-default'
            stylePresetId = selectedStylePreset?.id ?? ''
            coreConcept = restoredMeta?.coreConcept ?? ''
            excludeExistingDraft = false
            userInstruction = ''
            lastAutoKeywordInstruction = ''
            originalDraft = currentDescription
            originalHistory = [currentDescription]
            originalHistoryIndex = 0
            baseDescription = currentDescription
            draft = initialDraft
            error = ''
            restoredFromDraft = false
            draftSavedIndicator = false
            await tick()
            if (restoredMeta) {
                keywordBuilder?.restoreKeywordState(restoredMeta.keywordState)
            } else {
                keywordBuilder?.resetSelections()
            }
            latestKeywordSnapshot = keywordBuilder?.getSnapshot()
        }

        sessionReady = true
        document.querySelector<HTMLTextAreaElement>('[data-persona-builder-instruction]')?.focus({ preventScroll: true })
    }

    function applyKeywordSheet(
        sheet: string,
        mode: 'replace' | 'append',
    ) {
        if (generating || !sheet.trim()) return
        error = ''
        excludeExistingDraft = false
        const baseDraft = mode === 'append'
            ? (draft.trim() ? draft : originalDraft)
            : draft
        draft = mergePersonaKeywordSheet(baseDraft, sheet, mode)
    }

    function handleRefineModeChange(mode: PersonaKeywordRefineMode) {
        if (mode !== 'overwrite') excludeExistingDraft = false
    }

    async function refineKeywordSheetWithAi(
        sheet: string,
        outputLang: PersonaKeywordOutputLang,
        refineMode: PersonaKeywordRefineMode = 'preserve',
        selectedCategories: PersonaKeywordCategoryId[] = [],
    ) {
        const hasCoreConcept = coreConcept.trim().length > 0
        if (generating || (!sheet.trim() && !hasCoreConcept)) return
        error = ''
        const hasBase = Boolean(draft.trim() || originalDraft.trim())
        const effectiveMode: PersonaKeywordRefineMode = hasBase ? refineMode : 'overwrite'
        excludeExistingDraft = effectiveMode === 'overwrite' && hasBase

        const nextAutoInstruction = buildPersonaKeywordRefinementInstruction(outputLang, {
            mode: effectiveMode,
            sheet,
            selectedCategories,
            hasCoreConcept,
        })
        userInstruction = updateKeywordRefinementInstruction(
            userInstruction,
            nextAutoInstruction,
            lastAutoKeywordInstruction,
        )
        lastAutoKeywordInstruction = nextAutoInstruction
        persistSessionDraftNow()
        await tick()
        const input = document.querySelector<HTMLTextAreaElement>('[data-persona-builder-instruction]')
        input?.focus()
        input?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
    }

    function resetBuilder() {
        clearPersonaBuilderSessionDraft(activeDraftStorageKey || draftStorageKey)
        skipNextDraftRestore = true
        skipNextInitialMetadata = true
        restoredFromDraft = false
        draftSavedIndicator = false
        latestKeywordSnapshot = undefined
        void initializeBuilder('')
    }

    async function sendRequest() {
        if (generating) return
        error = ''
        const requestCharacter = currentCharacter
        const requestInput = {
            taskInstruction,
            styleInstruction,
            coreConcept,
            userInstruction,
            draft: excludeExistingDraft ? '' : (draft.trim() ? draft : originalDraft),
            selections: { ...selections },
            sources: { ...sources, characterLorebook: '' },
        }
        let formated
        try {
            formated = buildPersonaBuilderMessages(requestInput)
        }
        catch (cause) {
            error = cause instanceof Error && cause.message === 'persona-builder-task-required'
                ? copy.taskRequired
                : copy.instructionRequired
            return
        }

        const controller = new AbortController()
        abortController = controller
        generating = true
        try {
            if (requestInput.selections.characterLorebook) {
                const matched = await matchPersonaBuilderCharacterLorebook({
                    character: requestCharacter,
                    coreConcept: requestInput.coreConcept,
                    userInstruction: requestInput.userInstruction,
                    draft: requestInput.draft,
                })
                if (controller.signal.aborted) return
                requestInput.sources.characterLorebook = matched.content
                requestInput.sources.characterLorebookSources = matched.sources
                formated = buildPersonaBuilderMessages(requestInput)
            }
            const response = await requestChatData({
                formated,
                bias: {},
                currentChar: requestCharacter,
                useStreaming: false,
                noMultiGen: true,
                tools: [],
                disablePromptCache: true,
                logSource: 'other',
                logPurpose: 'persona-builder',
            }, 'model', controller.signal)
            if (controller.signal.aborted) return
            if (response.type !== 'success') {
                error = response.type === 'fail' && response.result.trim()
                    ? response.result.trim()
                    : copy.requestFailed
                return
            }
            const result = response.result.trim()
            if (!result) {
                error = copy.emptyResponse
                return
            }
            draft = result
            excludeExistingDraft = false
            persistSessionDraftNow()
        }
        catch (cause) {
            if (!controller.signal.aborted) {
                error = cause instanceof Error && cause.message ? cause.message : copy.requestFailed
            }
        }
        finally {
            if (abortController === controller) {
                abortController = null
                generating = false
            }
        }
    }

    function recordOriginalDraft(value = originalDraft) {
        const history = recordPersonaBuilderOriginalHistory(originalHistory, originalHistoryIndex, value)
        originalHistory = history.entries
        originalHistoryIndex = history.index
    }

    function navigateOriginalHistory(offset: -1 | 1) {
        if (generating) return
        const history = movePersonaBuilderOriginalHistory(originalHistory, originalHistoryIndex, offset)
        if (!history) return
        originalHistory = history.entries
        originalHistoryIndex = history.index
        originalDraft = history.value
        error = ''
    }

    async function copyDraft() {
        if (!draft.trim() || generating) return
        error = ''
        try {
            const copiedDraft = draft.trim()
            const currentSnapshot = keywordBuilder?.getSnapshot() ?? latestKeywordSnapshot
            const nextMetadata = resolveNextPersonaBuilderMetadata(savedPersonaMetadata, {
                keywordState: currentSnapshot?.keywordState,
                coreConcept,
            })
            await onCopyDraft(copiedDraft, nextMetadata)
            savedPersonaMetadata = nextMetadata
            originalDraft = copiedDraft
            baseDescription = copiedDraft
            recordOriginalDraft(copiedDraft)
            persistSessionDraftNow()
        }
        catch (cause) {
            error = cause instanceof Error && cause.message ? cause.message : copy.copyFailed
        }
    }

    $effect(() => {
        if (open && !wasOpen) void initializeBuilder()
        if (!open && wasOpen) {
            activePromptModal = null
            persistSessionDraftNow()
            sessionReady = false
            abortRequest()
        }
        wasOpen = open
    })

    $effect(() => {
        if (!open) return
        void taskInstruction
        void styleInstruction
        void taskPresetId
        void stylePresetId
        void coreConcept
        void excludeExistingDraft
        void userInstruction
        void originalDraft
        void originalHistory
        void originalHistoryIndex
        void draft
        void selections.systemPrompt
        void selections.characterDescription
        void selections.characterLorebook
        void selections.moduleLorebook
        void latestKeywordSnapshot
        scheduleSessionDraftSave()
    })

    onDestroy(() => {
        persistSessionDraftNow()
        clearDraftSaveTimer()
        abortRequest()
    })
</script>

<ShDialog
    bind:open
    size="xl"
    tier="base"
    overlayClass="z-[45]"
    closeOnEscape={true}
    closeOnOutsideClick={true}
    bind:contentElement={dialogElement}
    contentClass="persona-builder-dialog z-[45]"
    bodyClass="persona-builder-dialog-body min-h-0 flex-1 overflow-y-auto"
    closeAriaLabel={copy.close}
>
    {#snippet title()}
        <span class="inline-flex flex-wrap items-center gap-2">
            <SparklesIcon size={19} />{copy.title}
            {#if restoredFromDraft}
                <span data-persona-builder-draft-status class="draft-status-pill">{copy.draftRestored}</span>
            {:else if draftSavedIndicator}
                <span data-persona-builder-draft-status class="draft-status-pill">{copy.draftSaved}</span>
            {/if}
        </span>
    {/snippet}
    {#snippet description()}{copy.description(personaName)}{/snippet}

    <div class="persona-builder-root">
        <PersonaKeywordBuilder
            bind:this={keywordBuilder}
            bind:coreConcept
            disabled={generating}
            hasExistingDraft={hasExistingPersonaText}
            importCandidates={importCandidates}
            resolvePersonaIcon={resolvePersonaIcon}
            onApplySheet={(sheet, mode) => applyKeywordSheet(sheet, mode)}
            onRefineWithAi={(sheet, outputLang, refineMode, selectedCategories) => void refineKeywordSheetWithAi(sheet, outputLang, refineMode, selectedCategories)}
            onRefineModeChange={handleRefineModeChange}
            onDraftStateChange={(snapshot) => { latestKeywordSnapshot = snapshot }}
        >
            {#snippet topToolbar()}
                <div class="compact-top-bar">
                    <fieldset data-persona-builder-context class="context-bar">
                        <legend class="sr-only">{copy.contextTitle}</legend>
                        <span class="context-bar-label">{copy.contextTitle}</span>
                        <div class="context-options">
                            <label class:unavailable={!sources.systemPrompt} class:checked={selections.systemPrompt} title={!sources.systemPrompt ? copy.contextUnavailable : undefined}>
                                <input type="checkbox" bind:checked={selections.systemPrompt} disabled={!sources.systemPrompt} />
                                <span>{copy.systemPrompt}</span>
                            </label>
                            <label class:unavailable={!sources.characterDescription} class:checked={selections.characterDescription} title={!sources.characterDescription ? copy.contextUnavailable : undefined}>
                                <input type="checkbox" bind:checked={selections.characterDescription} disabled={!sources.characterDescription} />
                                <span>{copy.characterDescription}</span>
                            </label>
                            <label class:unavailable={!sources.characterLorebook} class:checked={selections.characterLorebook} title={!sources.characterLorebook ? copy.contextUnavailable : undefined}>
                                <input type="checkbox" bind:checked={selections.characterLorebook} disabled={!sources.characterLorebook} />
                                <span>{copy.characterLorebook}</span>
                            </label>
                            <label class:unavailable={!sources.moduleLorebook} class:checked={selections.moduleLorebook} title={!sources.moduleLorebook ? copy.contextUnavailable : undefined}>
                                <input type="checkbox" bind:checked={selections.moduleLorebook} disabled={!sources.moduleLorebook} />
                                <span>{copy.moduleLorebook}</span>
                            </label>
                        </div>
                    </fieldset>
                    <div class="prompt-modal-triggers">
                        <ShButton
                            data-persona-builder-open-task-prompt
                            size="xs"
                            variant="outline"
                            disabled={generating}
                            onclick={() => { activePromptModal = 'task' }}
                        >
                            <FileTextIcon size={13} />
                            <span>{copy.taskPrompt}</span>
                        </ShButton>
                        <ShButton
                            data-persona-builder-open-style-prompt
                            size="xs"
                            variant={styleInstruction.trim() ? 'default' : 'outline'}
                            disabled={generating}
                            onclick={() => { activePromptModal = 'style' }}
                        >
                            <PaletteIcon size={13} />
                            <span>{copy.stylePrompt}</span>
                        </ShButton>
                    </div>
                </div>
                {#if !currentCharacter}
                    <p class="no-character-hint">{copy.noCharacterContext}</p>
                {/if}
            {/snippet}

            {#snippet mainWorkspace()}
                <section class="builder-section">
                    <div class="instruction-header">
                        <label for="persona-builder-instruction">{copy.instructionLabel}</label>
                        {#if excludeExistingDraft}
                            <span data-persona-builder-exclude-draft-badge class="exclude-draft-pill">{copy.excludeDraftBadge}</span>
                        {/if}
                    </div>
                    <div data-persona-builder-instruction-row class="instruction-row">
                        <textarea
                            id="persona-builder-instruction"
                            data-persona-builder-instruction
                            class="builder-textarea instruction"
                            use:persistElementHeight={'persona-builder-instruction'}
                            bind:value={userInstruction}
                            placeholder={copy.instructionPlaceholder}
                            disabled={generating}
                        ></textarea>
                        <div data-persona-builder-instruction-actions class="instruction-actions">
                            <ShButton
                                data-persona-builder-send
                                size="icon"
                                variant={generating ? 'destructive' : 'primary'}
                                disabled={generating}
                                aria-label={copy.send}
                                title={copy.send}
                                onclick={sendRequest}
                            >
                                {#if generating}
                                    <LoaderCircleIcon class="animate-spin" size={17} />
                                {:else}
                                    <SendIcon size={17} />
                                {/if}
                            </ShButton>
                            <ShButton
                                data-persona-builder-reset
                                size="icon"
                                variant="outline"
                                aria-label={copy.reset}
                                title={copy.reset}
                                onclick={resetBuilder}
                            ><RotateCcwIcon size={17} /></ShButton>
                        </div>
                    </div>
                </section>

                <section class="builder-section draft-section" aria-busy={generating}>
                    <div bind:this={draftComparisonElement} data-persona-builder-draft-comparison class="draft-comparison">
                        <div class="draft-pane" data-draft-pane="original">
                            <div class="draft-heading justify-between gap-2">
                                <label for="persona-builder-original">{copy.originalDraft}</label>
                                <div class="flex items-center gap-1">
                                    <ShButton
                                        data-persona-builder-original-previous
                                        variant="outline"
                                        size="icon-sm"
                                        disabled={generating || originalHistoryIndex <= 0}
                                        aria-label={copy.previousOriginal}
                                        title={copy.previousOriginal}
                                        onclick={() => navigateOriginalHistory(-1)}
                                    ><ChevronLeftIcon size={16} /></ShButton>
                                    <ShButton
                                        data-persona-builder-original-next
                                        variant="outline"
                                        size="icon-sm"
                                        disabled={generating || originalHistoryIndex >= originalHistory.length - 1}
                                        aria-label={copy.nextOriginal}
                                        title={copy.nextOriginal}
                                        onclick={() => navigateOriginalHistory(1)}
                                    ><ChevronRightIcon size={16} /></ShButton>
                                </div>
                            </div>
                            <textarea
                                id="persona-builder-original"
                                data-persona-builder-original
                                class="builder-textarea draft"
                                use:persistElementHeight={'persona-builder-original'}
                                bind:value={originalDraft}
                                onchange={() => recordOriginalDraft()}
                                placeholder={copy.originalDraftPlaceholder}
                                aria-label={copy.originalDraft}
                                disabled={generating}
                            ></textarea>
                        </div>
                        <DraftSplitHandle target={draftComparisonElement} ariaLabel={`${copy.originalDraft} / ${copy.revisedDraft}`}
                            resizeStorageKey="persona-builder-draft-split" />
                        <div class="draft-pane" data-draft-pane="revision">
                            <div class="draft-heading flex items-center justify-between gap-2">
                                <label for="persona-builder-draft">{copy.revisedDraft}</label>
                                <div class="flex items-center gap-2">
                                    {#if generating}<LoaderCircleIcon class="animate-spin text-textcolor2" size={17} />{/if}
                                    <ShButton
                                        data-persona-builder-copy
                                        variant="success"
                                        size="sm"
                                        disabled={!draft.trim() || generating}
                                        aria-label={copy.copyDraft}
                                        title={copy.copyDraft}
                                        onclick={copyDraft}
                                    >{copy.copyDraft}</ShButton>
                                </div>
                            </div>
                            <textarea
                                id="persona-builder-draft"
                                data-persona-builder-draft
                                class="builder-textarea draft"
                                use:persistElementHeight={'persona-builder-revision'}
                                bind:value={draft}
                                oninput={() => { excludeExistingDraft = false }}
                                placeholder={copy.draftPlaceholder}
                                disabled={generating}
                            ></textarea>
                        </div>
                    </div>
                </section>

                {#if error}
                    <p role="alert" class="error-message">{error}</p>
                {/if}
            {/snippet}
        </PersonaKeywordBuilder>

        <ManagerResizeHandles target={dialogElement} centered resizeStorageKey="persona-builder-dialog" />
    </div>
</ShDialog>

<ShDialog
    open={activePromptModal !== null}
    onOpenChange={(next) => { if (!next) activePromptModal = null }}
    size="lg"
    tier="alert"
    closeOnEscape={true}
    closeOnOutsideClick={true}
    contentClass="bg-darkbg"
    bodyClass="min-h-0 overflow-y-auto"
    closeAriaLabel={copy.close}
>
    {#snippet title()}
        {activePromptModal === 'task' ? copy.taskPrompt : copy.stylePrompt}
    {/snippet}
    {#if activePromptModal === 'task'}
        <PersonaPromptPresetEditor kind="task" inline bind:value={taskInstruction} bind:selectedId={taskPresetId} />
    {:else if activePromptModal === 'style'}
        <PersonaPromptPresetEditor kind="style" inline bind:value={styleInstruction} bind:selectedId={stylePresetId} />
    {/if}
</ShDialog>

<style>
    :global(.persona-builder-dialog) {
        width: min(var(--manager-width, 72rem), calc(100vw - 2rem));
        max-width: calc(100vw - 2rem);
        height: min(var(--manager-height, 90dvh), calc(100dvh - 2rem));
        max-height: calc(100dvh - 2rem);
        background: var(--color-surface-base);
        overflow: hidden;
    }
    .persona-builder-root {
        display: flex;
        flex-direction: column;
        min-height: 0;
        height: 100%;
    }
    @media (min-width: 900px) {
        :global(.persona-builder-dialog-body) {
            overflow: hidden;
        }
    }
    .draft-status-pill {
        display: inline-flex;
        align-items: center;
        padding: .12rem .5rem;
        border: 1px solid color-mix(in srgb, var(--color-primary) 40%, var(--color-darkborderc));
        border-radius: 999px;
        background: color-mix(in srgb, var(--color-primary) 14%, var(--color-surface-inset));
        color: var(--color-textcolor2);
        font-size: .72rem;
        font-weight: 550;
    }
    .compact-top-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .5rem .75rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.15);
        padding: .45rem .65rem;
        background: var(--color-surface-raised);
    }
    .context-bar {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .4rem;
        border: 0;
        margin: 0;
        padding: 0;
        min-width: 0;
    }
    .context-bar-label {
        font-size: .74rem;
        font-weight: 650;
        color: var(--color-textcolor2);
        white-space: nowrap;
        margin-right: .15rem;
    }
    .context-options {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .3rem;
    }
    .context-bar label {
        display: inline-flex;
        align-items: center;
        gap: .35rem;
        min-height: 1.75rem;
        border: 1px solid var(--color-darkborderc);
        border-radius: 9999px;
        padding: .12rem .55rem;
        color: var(--color-textcolor2);
        background: var(--color-surface-inset);
        cursor: pointer;
        transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;
    }
    .context-bar label.checked {
        border-color: color-mix(in srgb, var(--color-primary) 45%, var(--color-darkborderc));
        background: color-mix(in srgb, var(--color-primary) 10%, var(--color-surface-inset));
        color: var(--color-textcolor);
    }
    .context-bar label.unavailable {
        opacity: .42;
        cursor: not-allowed;
    }
    .context-bar input {
        flex: 0 0 auto;
        accent-color: var(--color-primary);
        width: .85rem;
        height: .85rem;
    }
    .context-bar label span {
        font-size: .74rem;
        font-weight: 550;
        line-height: 1.2;
        white-space: nowrap;
    }
    .prompt-modal-triggers {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .35rem;
        margin-left: auto;
    }
    .no-character-hint {
        margin: -.35rem 0 0;
        padding-left: .25rem;
        color: var(--color-textcolor2);
        font-size: .74rem;
    }
    .builder-section {
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.2);
        padding: .75rem .85rem;
        background: var(--color-surface-raised);
        display: flex;
        flex-direction: column;
        gap: .45rem;
    }
    .builder-section label {
        color: var(--color-textcolor);
        font-size: .84rem;
        font-weight: 650;
    }
    .instruction-header {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .4rem;
    }
    .exclude-draft-pill {
        display: inline-flex;
        align-items: center;
        padding: .12rem .52rem;
        border: 1px solid color-mix(in srgb, var(--color-binding-border) 60%, var(--color-darkborderc));
        border-radius: 9999px;
        background: color-mix(in srgb, var(--color-binding) 18%, var(--color-surface-inset));
        color: var(--color-textcolor);
        font-size: .71rem;
        font-weight: 600;
    }
    .instruction-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: stretch; gap: .5rem; }
    .instruction-actions { display: flex; flex-direction: column; justify-content: space-between; gap: .45rem; }
    .builder-textarea {
        width: 100%;
        resize: vertical;
        border: 1px solid var(--color-darkborderc);
        border-radius: calc(var(--risu-radius-lg) * 1.05);
        padding: .65rem .75rem;
        color: var(--color-textcolor);
        background: var(--color-surface-inset);
        font-size: .85rem;
        line-height: 1.55;
        outline: none;
    }
    .builder-textarea:focus {
        border-color: var(--color-borderc);
        box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-borderc) 32%, transparent);
    }
    .builder-textarea.instruction { min-height: 6rem; }
    .builder-textarea.draft { min-height: 13rem; }
    .builder-textarea:disabled { opacity: .65; }
    .draft-section { min-height: 16rem; flex: 1 1 auto; }
    .draft-comparison { display: grid; grid-template-columns: minmax(0, var(--draft-left-width, 1fr)) 1rem minmax(0, var(--draft-right-width, 1fr)); min-height: 0; align-items: stretch; flex: 1 1 auto; }
    .draft-pane { display: grid; min-width: 0; min-height: 0; grid-template-rows: 2rem minmax(13rem, 1fr); gap: .45rem; }
    .draft-pane:first-child { padding-right: .375rem; }
    .draft-pane:last-child { padding-left: .375rem; }
    .draft-heading { display: flex; min-width: 0; height: 2rem; align-items: center; }
    .draft-pane .builder-textarea { box-sizing: border-box; min-height: 0; height: 100%; resize: vertical; overflow-y: scroll; scrollbar-gutter: stable; }
    .error-message {
        margin: 0;
        border: 1px solid color-mix(in srgb, var(--color-draculared) 55%, var(--color-darkborderc));
        border-radius: calc(var(--risu-radius-lg) * 1.1);
        padding: .7rem .8rem;
        color: var(--color-draculared);
        background: color-mix(in srgb, var(--color-draculared) 10%, var(--color-surface-base));
        font-size: .85rem;
    }
    @media (max-width: 700px) {
        :global(.persona-builder-dialog) {
            width: calc(100vw - 1rem);
            max-width: calc(100vw - 1rem);
            height: calc(100dvh - 1rem);
            max-height: calc(100dvh - 1rem);
        }
        .draft-comparison { grid-template-columns: 1fr; }
        .draft-pane:first-child, .draft-pane:last-child { padding: 0; }
        .compact-top-bar, .builder-section { padding: .6rem; }
    }
</style>
