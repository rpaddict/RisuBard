<script lang="ts">
    import { onMount } from 'svelte'
    import { FolderDownIcon } from '@lucide/svelte'
    import { language } from 'src/lang'
    import Accordion from 'src/lib/UI/Accordion.svelte'
    import CheckInput from 'src/lib/UI/GUI/CheckInput.svelte'
    import ShButton from 'src/lib/UI/GUI/ShButton.svelte'
    import TextInput from 'src/lib/UI/GUI/TextInput.svelte'
    import {
        getPortraitAutoSaveConfig,
        portraitAutoSaveAvailable,
        savePortraitAutoSaveConfig,
        type PortraitAutoSaveReason,
    } from 'src/ts/bardPainter/portraitAutoSaveApi'

    const copy = $derived(language.settingsWorkspace.personaManager.portrait)
    const available = portraitAutoSaveAvailable()

    let enabled = $state(false)
    let folderPath = $state('')
    let savedPath = $state('')
    let loading = $state(false)
    let saving = $state(false)
    let message = $state('')
    let error = $state('')

    function reasonText(reason: PortraitAutoSaveReason, fallback?: string): string {
        switch (reason) {
            case 'path-required': return copy.autoSaveErrors.pathRequired
            case 'not-absolute': return copy.autoSaveErrors.notAbsolute
            case 'not-directory': return copy.autoSaveErrors.notDirectory
            case 'not-writable': return copy.autoSaveErrors.notWritable
            default: return fallback || copy.autoSaveErrors.notWritable
        }
    }

    async function load() {
        if (!available) return
        loading = true
        error = ''
        try {
            const config = await getPortraitAutoSaveConfig()
            enabled = config.enabled
            folderPath = config.folderPath
            savedPath = config.folderPath
        } catch {
            error = copy.autoSaveErrors.loadFailed
        } finally {
            loading = false
        }
    }

    async function submit() {
        if (!available || saving) return
        saving = true
        error = ''
        message = ''
        try {
            const result = await savePortraitAutoSaveConfig({ enabled, folderPath })
            if ('reason' in result) {
                error = reasonText(result.reason, result.error)
                return
            }
            enabled = result.config.enabled
            folderPath = result.config.folderPath
            savedPath = result.config.folderPath
            message = copy.autoSaveSaved
        } catch (cause) {
            error = cause instanceof Error && cause.message ? cause.message : copy.autoSaveErrors.notWritable
        } finally {
            saving = false
        }
    }

    onMount(() => { void load() })
</script>

<div class="mt-4" data-portrait-autosave-settings>
    <Accordion name={copy.autoSaveSettingsTitle} styled>
        <p class="autosave-desc">{copy.autoSaveSettingsDesc}</p>
        {#if !available}
            <p class="autosave-note">{copy.autoSaveNodeOnly}</p>
        {:else}
            <div class="autosave-toggle">
                <CheckInput
                    bind:check={enabled}
                    name={copy.autoSaveSettingsEnable}
                    onChange={() => {
                        message = ''
                        error = ''
                        if (!enabled || savedPath) void submit()
                    }}
                />
            </div>

            <div class="autosave-path-row">
                <label class="autosave-label" for="portrait-autosave-folder-input">{copy.autoSaveFolderLabel}</label>
                <div class="autosave-input-group">
                    <TextInput
                        id="portrait-autosave-folder-input"
                        className="flex-1"
                        placeholder={copy.autoSaveFolderPlaceholder}
                        disabled={loading || saving}
                        onkeydown={(event) => { if (event.key === 'Enter' && !event.isComposing) void submit() }}
                        bind:value={folderPath}
                    />
                    <ShButton
                        data-portrait-autosave-save
                        variant="primary"
                        size="sm"
                        disabled={loading || saving}
                        onclick={submit}
                    >
                        <FolderDownIcon size={15} />
                        {copy.autoSaveSaveButton}
                    </ShButton>
                </div>
            </div>

            {#if error}
                <p class="autosave-feedback error" data-portrait-autosave-error role="alert">{error}</p>
            {:else if message}
                <p class="autosave-feedback ok" data-portrait-autosave-status role="status">{message}</p>
            {/if}
        {/if}
    </Accordion>
</div>

<style>
    .autosave-desc {
        margin: 0 0 .75rem;
        color: var(--color-textcolor2);
        font-size: .82rem;
        line-height: 1.5;
        word-break: keep-all;
    }

    .autosave-note {
        margin: 0;
        color: var(--color-textcolor2);
        font-size: .82rem;
    }

    .autosave-toggle {
        margin-bottom: .75rem;
    }

    .autosave-path-row {
        display: flex;
        flex-direction: column;
        gap: .35rem;
    }

    .autosave-label {
        color: var(--color-textcolor);
        font-size: .82rem;
        font-weight: 600;
    }

    .autosave-input-group {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: .5rem;
    }

    .autosave-feedback {
        margin: .65rem 0 0;
        font-size: .8rem;
        line-height: 1.45;
    }

    .autosave-feedback.ok {
        color: var(--color-success);
    }

    .autosave-feedback.error {
        color: var(--color-danger);
    }
</style>
