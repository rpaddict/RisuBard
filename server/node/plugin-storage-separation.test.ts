import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const { createUserDataRepository, PLUGIN_STORAGE_PATH } = require('./user-data-repository.cjs')
const { createDirectWriteTracker } = require('./direct-write-tracker.cjs')
const { writeCanonicalProjection } = require('./canonical-projection-writer.cjs')
const { listCanonicalBackupEntries } = require('./canonical-backup-inventory.cjs')
const { createExternalChangeReview } = require('./external-change-review.cjs')
const { atomicWriteJson } = require('./file-store.cjs')

function makeRoot() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'bard-plugin-storage-'))
}

function makeDatabase(pluginPayload: Record<string, unknown> = { myPlugin: { data: 'x'.repeat(2048), apiKey: 'secret-val' } }) {
    return {
        language: 'ko',
        customCSS: 'body {}',
        botPresets: [{ id: 'preset-1', name: 'Main' }],
        modules: [],
        personas: [],
        loreBook: [],
        pluginCustomStorage: pluginPayload,
        characters: [{
            chaId: 'char-1',
            type: 'character',
            name: 'Alice',
            chats: [{ id: 'chat-1', name: 'First', message: [{ role: 'user', data: 'hello' }] }],
        }],
    }
}

describe('pluginCustomStorage separation into settings/plugin-storage.json', () => {
    it('stores pluginCustomStorage separately from settings/app.json and skips rewriting it on ordinary preset/chat saves', async () => {
        const dataRoot = makeRoot()
        try {
            const repository = createUserDataRepository({ dataRoot })
            const database = makeDatabase()
            repository.importLegacyDatabase(database, { mode: 'sync' })

            const appJson = JSON.parse(fs.readFileSync(path.join(dataRoot, 'settings/app.json'), 'utf8'))
            const secretsJson = JSON.parse(fs.readFileSync(path.join(dataRoot, 'secrets/credentials.json'), 'utf8'))
            const pluginStorageFile = path.join(dataRoot, PLUGIN_STORAGE_PATH)

            expect(appJson.pluginCustomStorage).toBeUndefined()
            expect(secretsJson.pluginCustomStorage).toBeUndefined()
            expect(fs.existsSync(pluginStorageFile)).toBe(true)
            expect(repository.exportLegacyDatabase()).toEqual(database)
            expect(repository.loadStartupDatabase().pluginCustomStorage).toEqual(database.pluginCustomStorage)

            // Included in canonical backup inventory automatically under settings/
            const backupEntries = await listCanonicalBackupEntries(dataRoot)
            expect(backupEntries.map((entry: any) => entry.sortKey)).toContain(`risubard-data/${PLUGIN_STORAGE_PATH}`)

            // Direct-write tracker keeps root settings and pluginCustomStorage separate
            const tracker = createDirectWriteTracker()
            tracker.observe('db', [{ op: 'replace', path: '/customCSS', value: 'body { color: red; }' }], database)
            const presetScope = tracker.take('db')
            expect(presetScope).toBe('botPresetState')

            const updatedSettings = { ...database, customCSS: 'body { color: red; }' }
            const settingsWrite = writeCanonicalProjection({ repository, database: updatedSettings, directCollection: presetScope })
            expect(settingsWrite.strategy).toBe('bot-presets-direct')
            expect(settingsWrite.fallbackUsed).toBe(false)
            // Must NOT stage the large plugin storage payload when only root settings changed
            expect(settingsWrite.result.transaction.stagedBytes).toBeLessThan(1500)

            // Plugin-only patch uses plugin-storage-direct and writes only settings/plugin-storage.json
            tracker.observe('db', [{ op: 'replace', path: '/pluginCustomStorage/myPlugin/data', value: 'updated' }], updatedSettings)
            const pluginScope = tracker.take('db')
            expect(pluginScope).toBe('pluginStorage')

            const updatedPlugin = { ...updatedSettings, pluginCustomStorage: { myPlugin: { data: 'updated', apiKey: 'secret-val' } } }
            const pluginWrite = writeCanonicalProjection({ repository, database: updatedPlugin, directCollection: pluginScope })
            expect(pluginWrite.strategy).toBe('plugin-storage-direct')
            expect(pluginWrite.fallbackUsed).toBe(false)
            expect(pluginWrite.result.files).toBe(1)
            expect(repository.exportLegacyDatabase()).toEqual(updatedPlugin)
        } finally {
            fs.rmSync(dataRoot, { recursive: true, force: true })
        }
    })

    it('reads legacy roots that still keep pluginCustomStorage inside settings/app.json and migrates losslessly on first direct save', () => {
        const dataRoot = makeRoot()
        try {
            const repository = createUserDataRepository({ dataRoot })
            const base = makeDatabase()
            const { pluginCustomStorage, ...withoutPlugin } = base
            repository.importLegacyDatabase(withoutPlugin, { mode: 'sync' })

            // Simulate legacy layout: pluginCustomStorage embedded inside settings/app.json & secrets/credentials.json
            const legacySettings = JSON.parse(fs.readFileSync(path.join(dataRoot, 'settings/app.json'), 'utf8'))
            legacySettings.pluginCustomStorage = { legacyPlugin: { text: 'kept' } }
            atomicWriteJson(dataRoot, 'settings/app.json', legacySettings)
            const legacySecrets = JSON.parse(fs.readFileSync(path.join(dataRoot, 'secrets/credentials.json'), 'utf8'))
            legacySecrets.pluginCustomStorage = { legacyPlugin: { token: 'legacy-secret' } }
            atomicWriteJson(dataRoot, 'secrets/credentials.json', legacySecrets)

            const reopened = createUserDataRepository({ dataRoot })
            const exported = reopened.exportLegacyDatabase()
            expect(exported.pluginCustomStorage).toEqual({ legacyPlugin: { text: 'kept', token: 'legacy-secret' } })
            expect(fs.existsSync(path.join(dataRoot, PLUGIN_STORAGE_PATH))).toBe(false)

            // A root-settings-only direct save must migrate pluginCustomStorage instead of dropping it
            const next = { ...exported, customCSS: 'h1 {}' }
            reopened.syncLegacyPresetState(next)
            expect(fs.existsSync(path.join(dataRoot, PLUGIN_STORAGE_PATH))).toBe(true)
            expect(JSON.parse(fs.readFileSync(path.join(dataRoot, 'settings/app.json'), 'utf8')).pluginCustomStorage).toBeUndefined()
            expect(reopened.exportLegacyDatabase().pluginCustomStorage).toEqual({ legacyPlugin: { text: 'kept', token: 'legacy-secret' } })
        } finally {
            fs.rmSync(dataRoot, { recursive: true, force: true })
        }
    })

    it('describes external edits to settings/plugin-storage.json cleanly in externalChangeReview', () => {
        const dataRoot = makeRoot()
        try {
            const repository = createUserDataRepository({ dataRoot })
            const database = makeDatabase({ p1: { value: 'before' } })
            repository.importLegacyDatabase(database, { mode: 'sync' })

            const pluginPath = path.join(dataRoot, PLUGIN_STORAGE_PATH)
            fs.writeFileSync(pluginPath, JSON.stringify({ schemaVersion: 1, present: true, data: { p1: { value: 'after' } } }, null, 2))

            const review = createExternalChangeReview({ repository, dataRoot })
            const result = review.inspect('rev-1', database, [{ path: PLUGIN_STORAGE_PATH, status: 'changed' }])
            expect(result.errors).toEqual([])
            expect(result.changes).toEqual([
                expect.objectContaining({
                    kind: 'settings',
                    path: PLUGIN_STORAGE_PATH,
                    fields: [expect.objectContaining({ field: 'p1' })],
                }),
            ])
        } finally {
            fs.rmSync(dataRoot, { recursive: true, force: true })
        }
    })
})
