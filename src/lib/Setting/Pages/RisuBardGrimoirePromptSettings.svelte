<script lang="ts">
    import { language } from 'src/lang'
    import { RisuBardGrimoireTab } from 'src/ts/routing'
    import { RisuBardGrimoireSubmenuIndex } from 'src/ts/stores.svelte'
    import { risuBardGrimoireItems } from 'src/ts/setting/risuBardCommonSettingsData'
    import SettingPage from 'src/lib/UI/GUI/SettingPage.svelte'
    import SettingTabs from 'src/lib/UI/GUI/SettingTabs.svelte'
    import SettingRenderer from '../SettingRenderer.svelte'
    import RisuBardGrimoirePromptWorkspace from './RisuBardGrimoirePromptWorkspace.svelte'
</script>

<SettingPage
    title={language.settingsWorkspace.nav.risubardGrimoire}
    description={language.settingsWorkspace.pages.risubardGrimoireDesc}
    fullWidth={$RisuBardGrimoireSubmenuIndex === RisuBardGrimoireTab.Prompt}
>
    {#snippet subheader()}
        <SettingTabs
            tabs={[
                { label: language.settingsWorkspace.tabs.grimoireSettings, value: RisuBardGrimoireTab.Settings },
                { label: language.settingsWorkspace.tabs.grimoirePrompt, value: RisuBardGrimoireTab.Prompt },
            ]}
            bind:selected={$RisuBardGrimoireSubmenuIndex}
            variant="prominent"
        />
    {/snippet}

    {#if $RisuBardGrimoireSubmenuIndex === RisuBardGrimoireTab.Settings}
        <div class="grimoire-settings-body">
            <SettingRenderer items={risuBardGrimoireItems} layout="row" compact />
        </div>
    {:else}
        <div class="grimoire-prompt-body">
            <RisuBardGrimoirePromptWorkspace />
        </div>
    {/if}
</SettingPage>

<style>
    .grimoire-settings-body {
        padding-top: 0;
    }

    .grimoire-prompt-body {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: column;
        padding-top: .5rem;
    }
</style>
