import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, test } from 'vitest'

const settingsPath = resolve(process.cwd(), 'src/lib/Setting/Settings.svelte')
const environmentPath = resolve(process.cwd(), 'src/lib/Setting/ExperienceSettingsWorkspace.svelte')
const sidebarPath = resolve(process.cwd(), 'src/lib/SideBars/Sidebar.svelte')
const appPath = resolve(process.cwd(), 'src/App.svelte')
const personaManagerPath = resolve(process.cwd(), 'src/lib/Others/PersonaManager.svelte')
const backupPath = resolve(process.cwd(), 'src/lib/Setting/Pages/SystemBackup.svelte')
const accessibilityPath = resolve(process.cwd(), 'src/lib/Setting/Pages/AccessibilitySettings.svelte')
const searchManifestPath = resolve(process.cwd(), 'src/ts/setting/searchManifestData.ts')

describe('settings consolidation', () => {
    test('keeps V1 backup and transfer work on the System backup tab', () => {
        const settings = readFileSync(settingsPath, 'utf8')
        const backup = readFileSync(backupPath, 'utf8')
        const searchManifest = readFileSync(searchManifestPath, 'utf8')

        expect(settings).not.toContain('<MigrationSettings')
        expect(settings).toContain('SettingsRoute.Migration')
        expect(settings).toContain('SystemTab.Backups')
        expect(searchManifest).not.toContain('manual.page.migration')
        for (const operation of [
            'SaveLocalBackupForUpstream',
            'ImportFromSaveZip',
            'CleanupMigratedFiles',
            'SavePartialLocalBackup',
            'exportAsDataset',
        ]) expect(backup).toContain(operation)
        expect(backup).not.toContain('V2Import')
        expect(backup).not.toContain('nativeRuntime')
    })

    test('uses stronger secondary text contrast inside settings', () => {
        const source = readFileSync(settingsPath, 'utf8')

        expect(source).toContain('--risu-theme-textcolor2: color-mix(')
        expect(source).toContain('var(--risu-theme-textcolor) 82%')
    })

    test('removes nested workspace wrappers and renders flattened top-level pages directly', () => {
        const source = readFileSync(settingsPath, 'utf8')

        expect(existsSync(environmentPath)).toBe(false)
        expect(source).not.toContain('<AISettingsWorkspace')
        expect(source).not.toContain('<ExperienceSettingsWorkspace')
        expect(source).toContain('<ModelPresetSettings />')
        expect(source).toContain('<OtherBotSettings />')
        expect(source).toContain('<BotSettings />')
        expect(source).toContain('<DisplaySettings />')
        expect(source).toContain('<AccessibilitySettings />')
        expect(source).toContain('<LanguageSettings />')
    })

    test('moves save and load settings from System backup to Chat Controls Save tab', () => {
        const backup = readFileSync(backupPath, 'utf8')
        const accessibility = readFileSync(accessibilityPath, 'utf8')

        expect(backup).not.toContain('risuBardSystemSaveItems')
        expect(backup).not.toContain('data-system-save-settings')
        expect(accessibility).toContain('risuBardSystemSaveItems')
        expect(accessibility).toContain('AccessibilityTab.Save')
        expect(accessibility).toContain('data-chat-save-settings')
    })

    test('keeps persona management as an overlay at the top of the bot sidebar', () => {
        const sidebar = readFileSync(sidebarPath, 'utf8')
        const app = readFileSync(appPath, 'utf8')
        const settings = readFileSync(settingsPath, 'utf8')

        expect(sidebar).toContain('data-sidebar-persona')
        expect(sidebar).toContain('openPersonaManager.set(true)')
        expect(sidebar.indexOf('data-sidebar-persona')).toBeLessThan(sidebar.indexOf('data-character-vault-button'))
        expect(app).toContain('<PersonaManager')
        expect(settings).not.toContain("import PersonaSettings from './Pages/PersonaSettings.svelte'")
        expect(settings).not.toContain('$SettingsMenuIndex === SettingsRoute.Persona')
    })

    test('keeps persona management below nested alerts and popup editors', () => {
        const personaManager = readFileSync(personaManagerPath, 'utf8')

        expect(personaManager).toContain('z-index: 40;')
        expect(personaManager).not.toContain('z-index: 80;')
    })
})
