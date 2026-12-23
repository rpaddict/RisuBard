<script lang="ts">
    import SettingRenderer from "../SettingRenderer.svelte";
    import {
        accessibilityEditingItems,
        accessibilityScrollItems,
        accessibilitySidebarItems,
        accessibilityOtherItems,
    } from "src/ts/setting/accessibilitySettingsData";
    import { risuBardSystemSaveItems } from "src/ts/setting/risuBardCommonSettingsData";
    import { AccessibilityTab } from "src/ts/routing";
    import SettingPage from "src/lib/UI/GUI/SettingPage.svelte";
    import SettingTabs from "src/lib/UI/GUI/SettingTabs.svelte";
    import { language } from "src/lang";
    import { AccessibilitySubmenuIndex } from "src/ts/stores.svelte";

    let { embedded = false }: { embedded?: boolean } = $props();
</script>

<SettingPage
    title={language.settingsWorkspace.nav.chatControls}
    description={language.settingsWorkspace.experienceWorkspace.sections.accessibility}
    showTitle={!embedded}
>
    {#snippet subheader()}
        <SettingTabs
            tabs={[
                { label: language.accTabEditing, value: AccessibilityTab.Editing },
                { label: language.accTabScroll, value: AccessibilityTab.Scroll },
                { label: language.accTabSidebar, value: AccessibilityTab.Sidebar },
                { label: language.settingsWorkspace.tabs.chatConvenience, value: AccessibilityTab.Others },
                { label: language.settingsWorkspace.tabs.chatSave, value: AccessibilityTab.Save },
            ]}
            bind:selected={$AccessibilitySubmenuIndex}
            variant="prominent"
        />
    {/snippet}

    {#if $AccessibilitySubmenuIndex === AccessibilityTab.Editing}
        <SettingRenderer items={accessibilityEditingItems} layout="row" />
    {:else if $AccessibilitySubmenuIndex === AccessibilityTab.Scroll}
        <SettingRenderer items={accessibilityScrollItems} layout="row" />
    {:else if $AccessibilitySubmenuIndex === AccessibilityTab.Sidebar}
        <SettingRenderer items={accessibilitySidebarItems} layout="row" />
    {:else if $AccessibilitySubmenuIndex === AccessibilityTab.Others}
        <SettingRenderer items={accessibilityOtherItems} layout="row" />
    {:else if $AccessibilitySubmenuIndex === AccessibilityTab.Save}
        <div data-chat-save-settings>
            <SettingRenderer items={risuBardSystemSaveItems} layout="row" />
        </div>
    {/if}
</SettingPage>
