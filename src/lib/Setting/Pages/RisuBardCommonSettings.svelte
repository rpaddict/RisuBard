<script lang="ts">
    import { language } from 'src/lang'
    import {
        risuBardResponseItems,
        risuBardWikiAnalysisItems,
        risuBardWikiWritingItems,
    } from 'src/ts/setting/risuBardCommonSettingsData'
    import { RisuBardWikiTab } from 'src/ts/routing'
    import { RisuBardWikiSubmenuIndex } from 'src/ts/stores.svelte'
    import SettingPage from 'src/lib/UI/GUI/SettingPage.svelte'
    import SettingTabs from 'src/lib/UI/GUI/SettingTabs.svelte'
    import SettingRenderer from '../SettingRenderer.svelte'
    import RisuBardWikiPromptSettings from './RisuBardWikiPromptSettings.svelte'

    let wikiPromptFullWidth = $state(false)
    let isFullWidth = $derived(
        $RisuBardWikiSubmenuIndex === RisuBardWikiTab.Prompt && wikiPromptFullWidth,
    )
</script>

<SettingPage
    title={language.settingsWorkspace.nav.risubardWiki}
    description={language.settingsWorkspace.pages.risubardWikiDesc}
    fullWidth={isFullWidth}
>
    {#snippet subheader()}
        <SettingTabs
            tabs={[
                { label: language.settingsWorkspace.tabs.wikiResponse, value: RisuBardWikiTab.Response },
                { label: language.settingsWorkspace.tabs.wikiAnalysis, value: RisuBardWikiTab.Analysis },
                { label: language.settingsWorkspace.tabs.wikiWriting, value: RisuBardWikiTab.Writing },
                { label: language.settingsWorkspace.tabs.wikiPrompt, value: RisuBardWikiTab.Prompt },
            ]}
            bind:selected={$RisuBardWikiSubmenuIndex}
            variant="prominent"
        />
    {/snippet}

    <div class="wiki-tab-body" class:wiki-tab-body--fill={isFullWidth}>
        {#if $RisuBardWikiSubmenuIndex === RisuBardWikiTab.Response}
            <SettingRenderer items={risuBardResponseItems} layout="row" compact />
        {:else if $RisuBardWikiSubmenuIndex === RisuBardWikiTab.Analysis}
            <SettingRenderer items={risuBardWikiAnalysisItems} layout="row" compact />
        {:else if $RisuBardWikiSubmenuIndex === RisuBardWikiTab.Writing}
            <SettingRenderer items={risuBardWikiWritingItems} layout="row" compact />
        {:else}
            <RisuBardWikiPromptSettings
                embedded
                onFullWidthChange={(full) => { wikiPromptFullWidth = full }}
            />
        {/if}
    </div>
</SettingPage>

<style>
    .wiki-tab-body {
        min-width: 0;
        padding-top: 0;
    }

    .wiki-tab-body--fill {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        overflow: hidden;
        padding-top: .5rem;
    }

    .wiki-tab-body :global(.settings-standard-row) {
        min-height: 3rem;
        padding: .55rem .85rem;
    }

    .wiki-tab-body :global(.settings-standard-group) {
        margin-bottom: 1.3rem;
    }
</style>
