import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'
import { settingsSections } from 'src/ts/setting/settingsNavigation'
import { SettingsRoute } from 'src/ts/routing'

const pagePath = resolve(
    process.cwd(),
    'src/lib/Setting/Pages/RisuBardWikiPromptSettings.svelte'
)
const blockPath = resolve(
    process.cwd(),
    'src/lib/Setting/Pages/RisuBardWikiPromptBlock.svelte'
)
const referencePath = resolve(
    process.cwd(),
    'src/lib/Setting/Pages/RisuBardWikiPromptReferenceSheet.svelte'
)
const textAreaPath = resolve(
    process.cwd(),
    'src/lib/UI/GUI/TextAreaInput.svelte'
)
const settingsPath = resolve(process.cwd(), 'src/lib/Setting/Settings.svelte')
const searchIndexPath = resolve(process.cwd(), 'src/ts/setting/searchIndex.ts')

describe('RisuBard Wiki Prompt settings', () => {
    test('opens the preset list as a folder organizer outside the editor flex layout', () => {
        const page = readFileSync(pagePath, 'utf8')
        expect(page).toContain('{#snippet headerActions()}')
        expect(page).toMatch(/<PresetHeader\s+compact/)
        expect(page).toContain('<ShDialog bind:open={choosingPreset}')
        expect(page).toContain('{#snippet title()}{language.risuBardWikiPrompt.title}{/snippet}')
        expect(page).toContain('kind="wikiPromptPresets"')
        expect(page).toContain('bind:selectedFolderId={selectedPresetFolder}')
        expect(page).toContain('aria-pressed={isActive}')
    })

    test('mirrors the chat preset tabs and per-row preset actions', () => {
        const page = readFileSync(pagePath, 'utf8')
        const v1 = readFileSync(resolve(process.cwd(), 'src/lib/Setting/Pages/RisuBardWikiPromptV1Editor.svelte'), 'utf8')
        expect(page).toMatch(/basicInfo, value: 0[\s\S]*language\.prompt, value: 1[\s\S]*promptV2\.tab, value: 2/)
        expect(page).toContain('<RisuBardWikiPromptV1Editor')
        expect(page).toContain('onclick={() => duplicatePreset(preset, selectedPresetFolder)}')
        expect(page).toMatch(/onclick=\{\(\) => exportPreset\(preset\)\}[^>]*><DownloadIcon \/>/)
        expect(page).toContain('onclick={() => deletePreset(preset)}')
        expect(page).toContain('aria-pressed={renaming}')
        expect(page).toContain('{#if renaming && !preset.builtin}')
        expect(v1).toContain('<RisuBardWikiPromptBlock')
        expect(v1).toContain("addBlock('response')")
        expect(v1).toContain('canToggle={preset.builtin && optionalBuiltinIds.has(block.id)}')
    })

    test('allows only optional built-in block toggles without unlocking their content', () => {
        const workspace = readFileSync(resolve(process.cwd(), 'src/lib/Setting/Pages/RisuBardWikiPromptV2Workspace.svelte'), 'utf8')
        expect(workspace).toContain("block.id === 'default-character-equipment'")
        expect(workspace).toContain("block.id === 'default-length-compression'")
        expect(workspace).toContain('disabled={!canToggle()}')
        expect(workspace).toContain('setSelectedEnabled(event.currentTarget.checked)')
        expect(workspace).toContain('readOnly={!canEdit()}')
    })

    test('aliases the legacy Wiki prompt route inside consolidated BardWiki settings', () => {
        expect(settingsSections[1].items).toContainEqual(expect.objectContaining({
            id: 'risubard-wiki',
            route: SettingsRoute.RisuBardCommon,
            aliases: expect.arrayContaining([SettingsRoute.RisuBardWikiPrompt]),
        }))
        expect(readFileSync(resolve(process.cwd(), 'src/lib/Setting/Pages/RisuBardCommonSettings.svelte'), 'utf8')).toContain(
            '<RisuBardWikiPromptSettings'
        )
        expect(readFileSync(searchIndexPath, 'utf8')).toContain(
            'case SettingsRoute.RisuBardWikiPrompt: return language.settingsWorkspace.nav.risubardWiki;'
        )
    })

    test('reuses the AI preset page hierarchy and exposes create and file actions', () => {
        const source = readFileSync(pagePath, 'utf8')

        expect(source).toContain('<SettingPage')
        expect(source).toContain('<PresetHeader')
        expect(source).toContain('<SettingTabs')
        expect(source).toContain('createWikiPromptPreset')
        expect(source).toContain('function createPreset(folderId?: string | null)')
        expect(source).toContain('onclick={() => createPreset(selectedFolderId)}')
        expect(source).toContain('language.risuBardWikiPrompt.createPreset')
        expect(source).toContain('duplicateWikiPromptPreset')
        expect(source).toContain('serializeWikiPromptPreset')
        expect(source).toContain('parseWikiPromptPreset')
        expect(source).toContain('deleteWikiPromptPreset')
        expect(source).toContain("selectSingleFile(['json'])")
        expect(source).toContain('downloadFile(')
    })

    test('uses the Prompt V2 workspace and keeps only the built-in preset immutable', () => {
        const page = readFileSync(pagePath, 'utf8')
        const block = readFileSync(blockPath, 'utf8')

        expect(page).toContain('<RisuBardWikiPromptV2Workspace')
        expect(page).toContain('readonly={activePreset.builtin}')
        expect(page).toContain('fullWidth={activeTab === 2}')
        expect(page).toContain('disabled={activePreset.builtin}')
        expect(block).toContain('block.readonly')
        const workspace = readFileSync(
            resolve(process.cwd(), 'src/lib/Setting/Pages/RisuBardWikiPromptV2Workspace.svelte'),
            'utf8'
        )
        expect(workspace).toContain("PromptV2BlockEditor")
        expect(workspace).toContain("block.type === 'core-ref'")
        expect(workspace).toContain('critical={selectedBlock?.type ===')
        expect(readFileSync(textAreaPath, 'utf8')).toContain('class:resize-y={resizable}')
    })

    test('supports writing and response targets and opens a field reference sheet', () => {
        const page = readFileSync(pagePath, 'utf8')
        const workspace = readFileSync(
            resolve(process.cwd(), 'src/lib/Setting/Pages/RisuBardWikiPromptV2Workspace.svelte'),
            'utf8'
        )
        const reference = readFileSync(referencePath, 'utf8')

        expect(workspace).toContain("addBlock('both')")
        expect(workspace).toContain("addBlock('response')")
        expect(workspace).toContain('value="canonical-rewrite"')
        expect(page).toContain('<RisuBardWikiPromptReferenceSheet')
        expect(reference).toContain('<ShDialog')
        expect(reference).toContain('establishedEvents')
        expect(reference).toContain('stateChanges')
        expect(reference).toContain('persistentFacts')
        expect(reference).toContain('canonicalUpdateCandidates')
        expect(reference).toContain('schemaVersion / title')
        expect(reference).toContain('helpProgramOwnedFields')
    })
})
