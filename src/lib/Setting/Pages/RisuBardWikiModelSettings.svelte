<script lang="ts">
    import { TriangleAlert } from '@lucide/svelte'
    import { language } from 'src/lang'
    import SelectInput from 'src/lib/UI/GUI/SelectInput.svelte'
    import OptionInput from 'src/lib/UI/GUI/OptionInput.svelte'
    import ModelList from 'src/lib/UI/ModelList.svelte'
    import ModelPresetList from 'src/lib/UI/ModelPresetList.svelte'
    import { hasLegacyModel } from 'src/ts/model/modellist'
    import { normalizeRisuBardModelMode } from 'src/ts/risubard/risuBardSettings'
    import { resolveBardWikiModelSelection } from 'src/ts/risubard/wikiModelSelection'
    import { DBState } from 'src/ts/stores.svelte'

    let mode = $derived(normalizeRisuBardModelMode(DBState.db.risuBardModelMode))
    let presetId = $derived(DBState.db.risuBardModelPresetId ?? '')
    let legacyModelId = $derived(DBState.db.risuBardLegacyModelId ?? '')
    let resolution = $derived(resolveBardWikiModelSelection({
        risuBardModelMode: mode,
        risuBardModelPresetId: presetId,
        risuBardLegacyModelId: legacyModelId,
    }, DBState.db, (id) => hasLegacyModel(id, DBState.db)))

    function onModeChange(value: string) {
        DBState.db.risuBardModelMode = normalizeRisuBardModelMode(value)
    }
</script>

<div
    data-setting-row
    data-setting-id="risubard.chat.modelMode"
    class="settings-standard-row wiki-model-row border-t border-darkborderc"
>
    <div class="wiki-model-main">
        <span class="text-sm text-textcolor">{language.risuBardModelModeLabel}</span>
        <div class="shrink-0">
            <SelectInput
                className="w-48"
                size="sm"
                ariaLabel={language.risuBardModelModeLabel}
                value={mode}
                onchange={(event) => onModeChange(event.currentTarget.value)}
            >
                <OptionInput value="memory">{language.modelModeSub}</OptionInput>
                <OptionInput value="model">{language.modelModeMain}</OptionInput>
                <OptionInput value="preset">{language.modelModePreset}</OptionInput>
                <OptionInput value="legacy">{language.modelModeLegacy}</OptionInput>
            </SelectInput>
        </div>
    </div>

    {#if mode === 'preset' || mode === 'legacy'}
        <div class="wiki-model-picker" data-wiki-model-picker={mode}>
            <span class="text-xs text-textcolor2">
                {mode === 'preset'
                    ? language.risuBardWikiModelPresetSelectLabel
                    : language.risuBardWikiModelLegacySelectLabel}
            </span>
            <div class="wiki-model-picker-control">
                {#if mode === 'preset'}
                    <ModelPresetList
                        warnIfEmpty
                        titleLabel={language.risuBardWikiModelPresetSelectLabel}
                        value={presetId}
                        onChange={(id) => { DBState.db.risuBardModelPresetId = id }}
                    />
                {:else}
                    <ModelList
                        compact
                        blankable
                        blankLabel={language.risuBardWikiModelSelectPlaceholder}
                        titleLabel={language.risuBardWikiModelLegacySelectLabel}
                        value={legacyModelId}
                        onChange={(id) => { DBState.db.risuBardLegacyModelId = id }}
                    />
                {/if}
            </div>
        </div>
    {/if}

    {#if resolution.fallbackMessage}
        <div class="wiki-model-warning" role="status" data-wiki-model-fallback-warning>
            <TriangleAlert size={14} class="shrink-0 text-warning" aria-hidden="true" />
            <span>{resolution.fallbackMessage}</span>
        </div>
    {/if}
</div>

<style>
    .wiki-model-row {
        display: grid;
        gap: .55rem;
        min-width: 0;
    }

    .wiki-model-main {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
        min-width: 0;
    }

    .wiki-model-picker {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: .5rem 1rem;
        padding-top: .5rem;
        border-top: 1px solid color-mix(in srgb, var(--color-darkborderc) 60%, transparent);
    }

    .wiki-model-picker-control {
        width: 16rem;
        max-width: 100%;
        min-width: 0;
    }

    .wiki-model-warning {
        display: flex;
        align-items: flex-start;
        gap: .45rem;
        padding: .45rem .65rem;
        border: 1px solid color-mix(in srgb, var(--color-warning) 45%, var(--color-darkborderc));
        border-radius: calc(var(--risu-radius-md) * .95);
        background: color-mix(in srgb, var(--color-warning) 10%, var(--color-darkbg));
        color: var(--color-textcolor);
        font-size: .78rem;
        line-height: 1.45;
    }

    @media (max-width: 480px) {
        .wiki-model-main {
            flex-wrap: wrap;
        }
        .wiki-model-picker-control {
            width: 100%;
        }
    }
</style>
