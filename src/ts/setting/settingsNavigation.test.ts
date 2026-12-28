import { describe, expect, test } from 'vitest'
import { SettingsRoute } from '../routing'
import {
    getVisibleSettingsSections,
    isSettingsNavigationItemActive,
    settingsSections,
} from './settingsNavigation'

describe('settings navigation registry', () => {
    test('orders the full settings workspace by user task', () => {
        const sections = getVisibleSettingsSections({
            isLite: false,
            isDesktop: true,
            devPanelEnabled: false,
        })

        expect(sections.map((section) => section.id)).toEqual([
            'ai',
            'risubard',
            'experience',
            'extensions',
            'system',
        ])
    })

    test('exposes flattened AI pages directly in the AI section including legacy model', () => {
        const aiSection = settingsSections.find((section) => section.id === 'ai')

        expect(aiSection?.items.map((item) => item.id)).toEqual([
            'model-presets',
            'chat-prompt-presets',
            'auxiliary-ai',
            'legacy-model',
        ])
        expect(aiSection?.items.map((item) => item.route)).toEqual([
            SettingsRoute.ModelPreset,
            SettingsRoute.PromptPreset,
            SettingsRoute.OtherBots,
            SettingsRoute.ChatBot,
        ])
    })

    test('groups RisuBard memory and helper pages by user feature with legacy route aliases', () => {
        const risuBard = settingsSections.find((section) => section.id === 'risubard')
        const wiki = risuBard?.items.find((item) => item.id === 'risubard-wiki')
        const helpers = risuBard?.items.find((item) => item.id === 'risubard-helpers')

        expect(risuBard?.items.map((item) => item.id)).toEqual([
            'risubard-wiki',
            'risubard-grimoire',
            'risubard-helpers',
        ])
        expect(isSettingsNavigationItemActive(wiki!, SettingsRoute.RisuBardCommon)).toBe(true)
        expect(isSettingsNavigationItemActive(wiki!, SettingsRoute.RisuBardChat)).toBe(true)
        expect(isSettingsNavigationItemActive(wiki!, SettingsRoute.RisuBardWikiPrompt)).toBe(true)
        expect(isSettingsNavigationItemActive(helpers!, SettingsRoute.RisuBardInputAssistant)).toBe(true)
        expect(isSettingsNavigationItemActive(helpers!, SettingsRoute.RisuBardAssistantPrompt)).toBe(true)
    })

    test('removes the redundant creation section while keeping global lorebook and regex reachable in extensions', () => {
        const hasCreation = settingsSections.some((section) => String(section.id) === 'creation')
        const routes = settingsSections.flatMap((section) => section.items.map((item) => item.route))
        const extensions = settingsSections.find((section) => section.id === 'extensions')

        expect(hasCreation).toBe(false)
        expect(routes).not.toContain(SettingsRoute.Prompt)
        expect(extensions?.items.map((item) => item.route)).toEqual(expect.arrayContaining([
            SettingsRoute.GlobalLoreBook,
            SettingsRoute.GlobalRegex,
        ]))
    })

    test('exposes display, chat controls, language, sound, and hotkeys directly in experience', () => {
        const experience = settingsSections.find((section) => section.id === 'experience')

        expect(experience?.items.map((item) => item.id)).toEqual([
            'display',
            'chat-controls',
            'language',
            'sound',
            'hotkeys',
        ])
        expect(experience?.items.map((item) => item.route)).toEqual([
            SettingsRoute.Display,
            SettingsRoute.Accessibility,
            SettingsRoute.Language,
            SettingsRoute.SoundAndNotification,
            SettingsRoute.Hotkey,
        ])
    })

    test('assigns every top-level page to one canonical route', () => {
        const routes = settingsSections.flatMap((section) => section.items.map((item) => item.route))

        expect(new Set(routes).size).toBe(routes.length)
        expect(routes).toEqual(expect.arrayContaining([
            SettingsRoute.ModelPreset,
            SettingsRoute.Display,
            SettingsRoute.Accessibility,
            SettingsRoute.Language,
            SettingsRoute.Module,
            SettingsRoute.System,
            SettingsRoute.Advanced,
        ]))
    })

    test('places advanced settings under system and keeps legacy migration aliased to system', () => {
        const system = settingsSections.find((section) => section.id === 'system')
        const systemItem = system?.items.find((item) => item.id === 'system')

        expect(system?.items.map((item) => item.id)).toContain('advanced')
        expect(isSettingsNavigationItemActive(systemItem!, SettingsRoute.Migration)).toBe(true)
    })

    test('exposes privacy-safe developer diagnostics without enabling the internal dev panel', () => {
        const hidden = getVisibleSettingsSections({
            isLite: false,
            isDesktop: true,
            devPanelEnabled: false,
        }).find((section) => section.id === 'system')
        const enabled = getVisibleSettingsSections({
            isLite: false,
            isDesktop: true,
            devPanelEnabled: true,
        }).find((section) => section.id === 'system')

        expect(hidden?.items).toContainEqual(expect.objectContaining({
            id: 'developer',
            route: (SettingsRoute as any).Developer,
        }))
        expect(hidden?.items.map((item) => item.route)).not.toContain(SettingsRoute.DevPanel)
        expect(enabled?.items.map((item) => item.route)).toContain(SettingsRoute.DevPanel)
    })

    test('keeps the lite workspace useful without exposing full-only pages', () => {
        const sections = getVisibleSettingsSections({
            isLite: true,
            isDesktop: true,
            devPanelEnabled: false,
        })

        expect(sections.map((section) => ({
            id: section.id,
            items: section.items.map((item) => item.id),
        }))).toEqual([
            { id: 'experience', items: ['display', 'chat-controls', 'language', 'hotkeys'] },
        ])
    })

    test('hides desktop-only pages on mobile and reveals the dev page explicitly', () => {
        const mobileRoutes = getVisibleSettingsSections({
            isLite: false,
            isDesktop: false,
            devPanelEnabled: false,
        }).flatMap((section) => section.items.map((item) => item.route))
        const devRoutes = getVisibleSettingsSections({
            isLite: false,
            isDesktop: true,
            devPanelEnabled: true,
        }).flatMap((section) => section.items.map((item) => item.route))

        expect(mobileRoutes).not.toContain(SettingsRoute.Hotkey)
        expect(devRoutes).toContain(SettingsRoute.DevPanel)
    })
})
