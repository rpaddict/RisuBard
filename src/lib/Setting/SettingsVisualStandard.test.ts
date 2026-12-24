import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8')

describe('settings visual standard', () => {
    test('defines one semantic page, group, and row grammar', () => {
        const page = source('src/lib/UI/GUI/SettingPage.svelte')
        const renderer = source('src/lib/Setting/SettingRenderer.svelte')
        const row = source('src/lib/Setting/Wrappers/SettingRowLayout.svelte')
        const button = source('src/lib/Setting/Wrappers/SettingButton.svelte')
        const segmented = source('src/lib/Setting/Wrappers/SettingSegmented.svelte')
        const color = source('src/lib/Setting/Wrappers/SettingColor.svelte')

        expect(page).toContain('data-settings-page')
        expect(page).toContain('data-settings-page-header')
        expect(page).toContain('data-settings-page-body')
        expect(page).toContain('description?: string')
        expect(renderer).toContain('data-settings-group')
        expect(renderer).toContain("layout = 'row'")
        expect(renderer).toContain('groupedItems')
        expect(row).toContain('data-setting-row')
        expect(button).toContain('<SettingRowLayout')
        expect(segmented).toContain('<SettingRowLayout')
        expect(color).toContain('<SettingRowLayout')
    })

    test('defines the shared Codex-style surface tokens at the settings root', () => {
        const settings = source('src/lib/Setting/Settings.svelte')
        const alert = source('src/lib/UI/GUI/ShAlert.svelte')

        expect(settings).toContain('--settings-content-width')
        expect(settings).toContain('--settings-surface')
        expect(settings).toContain('--settings-border')
        expect(settings).toContain('--settings-radius')
        expect(settings).toContain(':global(.settings-standard-group)')
        expect(settings).toContain('@media (max-width: 520px)')
        expect(settings).toContain('flex-direction: column')
        expect(alert).toContain('settings-alert--info')
        expect(alert).not.toContain('bg-blue-900')
    })

    test('routes top-level settings pages through the shared page and tab primitives', () => {
        const modelPresets = source('src/lib/Setting/Pages/Model/ModelPresetSettings.svelte')
        const display = source('src/lib/Setting/Pages/DisplaySettings.svelte')
        const wiki = source('src/lib/Setting/Pages/RisuBardCommonSettings.svelte')
        const grimoire = source('src/lib/Setting/Pages/RisuBardGrimoirePromptSettings.svelte')
        const helpers = source('src/lib/Setting/Pages/RisuBardInputAssistantSettings.svelte')
        const prompt = source('src/lib/Setting/Pages/PromptSettings.svelte')

        for (const page of [modelPresets, display, wiki, grimoire, helpers, prompt]) {
            expect(page).toContain('<SettingPage')
            expect(page).toContain('<SettingTabs')
            expect(page).toContain('{#snippet subheader()}')
        }
    })

    test('pins setting page headers and tabs above a framed scroll body across tabbed pages', () => {
        const page = source('src/lib/UI/GUI/SettingPage.svelte')
        const settings = source('src/lib/Setting/Settings.svelte')
        const tabs = source('src/lib/UI/GUI/SettingsSectionTabs.svelte')

        expect(page).toContain('data-settings-page-subheader')
        expect(page).toContain('data-settings-scroll-frame')
        expect(page).toContain('settings-standard-page--framed')
        expect(page).toContain('.settings-standard-page--framed > .settings-standard-page__body > :global(*)')
        expect(page).toContain('flex-shrink: 0')
        expect(settings).toContain('.settings-page:has(> :global(.settings-standard-page--framed))')
        expect(settings).toMatch(/:global\(\.settings-standard-group\)\s*\{[^}]*flex-shrink:\s*0/)
        expect(source('src/lib/Setting/Pages/PromptSettings.svelte')).toMatch(/\.prompt-template-list\s*\{[^}]*flex-shrink:\s*0/)
        expect(tabs).toContain('body.scrollTop = 0')

        const tabbedPages = [
            'src/lib/Setting/Pages/AccessibilitySettings.svelte',
            'src/lib/Setting/Pages/AdvancedSettings.svelte',
            'src/lib/Setting/Pages/BotSettings.svelte',
            'src/lib/Setting/Pages/DisplaySettings.svelte',
            'src/lib/Setting/Pages/InlayImageGallery.svelte',
            'src/lib/Setting/Pages/Model/ModelPresetSettings.svelte',
            'src/lib/Setting/Pages/OtherBotSettings.svelte',
            'src/lib/Setting/Pages/PromptPresetSettings.svelte',
            'src/lib/Setting/Pages/PromptSettings.svelte',
            'src/lib/Setting/Pages/RisuBardCommonSettings.svelte',
            'src/lib/Setting/Pages/RisuBardGrimoirePromptSettings.svelte',
            'src/lib/Setting/Pages/RisuBardInputAssistantSettings.svelte',
            'src/lib/Setting/Pages/SystemSettings.svelte',
        ]
        for (const file of tabbedPages) {
            expect(source(file), file).toContain('{#snippet subheader()}')
        }
    })
})
