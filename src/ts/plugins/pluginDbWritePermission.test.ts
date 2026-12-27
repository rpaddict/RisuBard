import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'

describe('plugin dbWrite permission contract and localization', () => {
    test('declares dbWriteConsent in every shipped language and permission label metadata in en/ko', async () => {
        for (const language of ['en', 'ko', 'cn', 'de', 'es', 'vi', 'zh-Hant']) {
            const dictionary = await readFile(`src/lang/${language}.ts`, 'utf8')
            expect(dictionary).toContain('dbWriteConsent')
        }

        for (const language of ['en', 'ko']) {
            const dictionary = await readFile(`src/lang/${language}.ts`, 'utf8')
            expect(dictionary).toMatch(/pluginPermissionLabels[\s\S]*dbWrite\s*:/)
        }
    })

    test('wires dbWrite permission across all V3 database write APIs and patchDatabase', async () => {
        const v3Source = await readFile('src/ts/plugins/apiV3/v3.svelte.ts', 'utf8')

        expect(v3Source).toContain('dbWrite: language.dbWriteConsent')
        expect(v3Source).toContain("getPermission('dbWrite', 'periodically')")
        expect(v3Source).toContain('setPluginCharacter = withDbWrite(')
        expect(v3Source).toContain('setDatabaseLite: withDbWrite(')
        expect(v3Source).toContain('setDatabase: withDbWrite(')
        expect(v3Source).toContain('setCharacterToIndex: withDbWrite(')
        expect(v3Source).toContain('setChatToIndex: withDbWrite(')
        expect(v3Source).toContain('patchDatabase: async (operations: any) =>')
    })
})
