import { describe, expect, it } from 'vitest'
import {
    applyDatabasePatch,
    assertDbFieldFilter,
    dropFieldFilteredKeys,
    FIELD_FILTERED_KEYS_TAG,
    patchReadsDatabase,
    projectDbValue,
} from './databaseFieldAccess'

const allowedKeys = ['characters', 'modules', 'plugins', 'temperature', 'pluginCustomStorage']

describe('databaseFieldAccess', () => {
    it('projects included fields while preserving character identity keys', () => {
        const characters = [
            { chaId: 'c1', name: 'Alice', globalLore: [{ key: 'k' }], chats: [{ id: 'chat-1' }] },
        ]
        const projected = projectDbValue('characters', characters, {
            include: { characters: ['globalLore'] },
        })

        expect(projected.filtered).toBe(true)
        expect(projected.value).toEqual([
            { chaId: 'c1', globalLore: [{ key: 'k' }] },
        ])
    })

    it('validates filter options against allowed database keys', () => {
        expect(() => assertDbFieldFilter({ include: { secretKey: ['a'] } }, allowedKeys)).toThrow()
        expect(() => assertDbFieldFilter({ unknown: {} }, allowedKeys)).toThrow()
        expect(() => assertDbFieldFilter({ include: { characters: ['globalLore'] } }, allowedKeys)).not.toThrow()
    })

    it('drops tagged field-filtered keys on full writes to avoid accidental data loss', () => {
        const { db, dropped } = dropFieldFilteredKeys({
            characters: [{ chaId: 'c1' }],
            temperature: 80,
            [FIELD_FILTERED_KEYS_TAG]: ['characters'],
        })

        expect(dropped).toEqual(['characters'])
        expect(db).toEqual({ temperature: 80 })
    })

    it('applies atomic lorebook patches and collects modified character IDs', () => {
        const db = {
            characters: [
                {
                    chaId: 'char-1',
                    globalLore: [{ key: 'old', content: 'v1' }],
                    chats: [{ id: 'chat-1', localLore: [] as any[] }],
                },
            ],
            modules: [{ id: 'mod-1', lorebook: [] as any[] }],
            plugins: [{ name: 'keep' }],
            temperature: 70,
        }

        const ops = [
            { op: 'test', path: ['characters', 0, 'chaId'], value: 'char-1' },
            { op: 'replace', path: ['characters', 0, 'globalLore'], value: [{ key: 'new', content: 'v2' }] },
            { op: 'replace', path: ['characters', 0, 'chats', 0, 'localLore'], value: [{ key: 'chat-lore', content: 'ok' }] },
            { op: 'replace', path: ['modules', 0, 'lorebook'], value: [{ key: 'mod-lore', content: 'ok' }] },
        ]

        expect(patchReadsDatabase(ops)).toBe(true)
        const result = applyDatabasePatch(db, ops, {
            allowedKeys,
            readOnlyPaths: [['plugins']],
        })

        expect(result.characterIds).toEqual(['char-1'])
        expect(db.characters[0].globalLore).toEqual([{ key: 'new', content: 'v2' }])
        expect(db.characters[0].chats[0].localLore).toEqual([{ key: 'chat-lore', content: 'ok' }])
        expect(db.modules[0].lorebook).toEqual([{ key: 'mod-lore', content: 'ok' }])
    })

    it('aborts the whole patch when a test fails and blocks read-only or unsafe paths', () => {
        const db = {
            characters: [{ chaId: 'char-1', globalLore: [] }],
            plugins: [{ name: 'keep' }],
            temperature: 70,
        }

        expect(() => applyDatabasePatch(db, [
            { op: 'replace', path: ['temperature'], value: 90 },
            { op: 'test', path: ['characters', 0, 'chaId'], value: 'wrong-id' },
        ], {
            allowedKeys,
            readOnlyPaths: [['plugins']],
        })).toThrow(/test failed/)
        expect(db.temperature).toBe(70)

        expect(() => applyDatabasePatch(db, [
            { op: 'replace', path: ['plugins', 0, 'name'], value: 'hacked' },
        ], {
            allowedKeys,
            readOnlyPaths: [['plugins']],
        })).toThrow(/read-only/)

        expect(() => applyDatabasePatch(db, [
            { op: 'replace', path: ['characters', 0, '__proto__'], value: {} },
        ], {
            allowedKeys,
            readOnlyPaths: [['plugins']],
        })).toThrow()
    })
})
