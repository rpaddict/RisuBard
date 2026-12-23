import { describe, expect, test } from 'vitest'
import { flushSync } from 'svelte'
import { fastSnapshot, NO_TRANSFERABLES_SYMBOL } from './fastSnapshot.svelte'
import {
    invalidateCharacterSnapshotCache,
    invalidateModuleSnapshotCache,
    snapshotDatabaseFieldForPlugin,
} from '../plugins/apiV3/pluginSnapshotCache.svelte'
import { DBState, selectedCharID } from '../stores.svelte'

describe('fastSnapshot', () => {
    test('clones nested $state structures into plain objects and marks JSON-safe results', () => {
        const state = $state({
            name: 'test',
            count: 3,
            flag: true,
            nothing: null as null | string,
            assets: [
                ['hero', 'assets/hero.png', 'png'],
                ['bg', 'assets/bg.webp', 'webp'],
            ],
            nested: { a: [1, 2, { b: 'ok' }] },
        })

        const snap = fastSnapshot(state)
        expect(snap).toEqual({
            name: 'test',
            count: 3,
            flag: true,
            nothing: null,
            assets: [
                ['hero', 'assets/hero.png', 'png'],
                ['bg', 'assets/bg.webp', 'webp'],
            ],
            nested: { a: [1, 2, { b: 'ok' }] },
        })
        expect(snap).not.toBe(state)
        expect((snap as any)[NO_TRANSFERABLES_SYMBOL]).toBe(true)

        // Mutating snapshot does not affect reactive state
        snap.assets[0][0] = 'mutated'
        expect(state.assets[0][0]).toBe('hero')
    })

    test('preserves cycles and omits NO_TRANSFERABLES_SYMBOL for non-plain/binary values', () => {
        const cyclic: any = { label: 'root' }
        cyclic.self = cyclic
        const cyclicSnap = fastSnapshot(cyclic)
        expect(cyclicSnap.label).toBe('root')
        expect(cyclicSnap.self).toBe(cyclicSnap)

        const withBinary = $state({
            bytes: new Uint8Array([1, 2, 3]),
            createdAt: new Date('2026-01-01T00:00:00Z'),
        })
        const binSnap = fastSnapshot(withBinary)
        expect(binSnap.bytes).toEqual(new Uint8Array([1, 2, 3]))
        expect(binSnap.createdAt).toBeInstanceOf(Date)
        expect((binSnap as any)[NO_TRANSFERABLES_SYMBOL]).toBeUndefined()
    })
})

describe('plugin snapshot cache', () => {
    test('reuses unchanged module snapshots and invalidates only edited modules', () => {
        invalidateModuleSnapshotCache()
        DBState.db = {
            modules: [
                { id: 'm1', name: 'Mod 1', assets: [['a', 'p1', 'png']] },
                { id: 'm2', name: 'Mod 2', assets: [['b', 'p2', 'png']] },
            ],
            characters: [],
        } as any
        flushSync()

        // Prime lazy watcher and flush its initial subscription pass
        snapshotDatabaseFieldForPlugin('modules', DBState.db.modules)
        flushSync()

        const first = snapshotDatabaseFieldForPlugin('modules', DBState.db.modules)
        const second = snapshotDatabaseFieldForPlugin('modules', DBState.db.modules)
        expect(first[0]).toBe(second[0])
        expect(first[1]).toBe(second[1])
        expect((second as any)[NO_TRANSFERABLES_SYMBOL]).toBe(true)

        // Mutating module 0 non-asset field invalidates module 0 only
        DBState.db.modules[0].name = 'Mod 1 Updated'
        flushSync()
        const third = snapshotDatabaseFieldForPlugin('modules', DBState.db.modules)
        expect(third[0]).not.toBe(second[0])
        expect(third[0].name).toBe('Mod 1 Updated')
        expect(third[1]).toBe(second[1])

        // Mutating module 1 assets length invalidates module 1 immediately even before flushSync
        DBState.db.modules[1].assets!.push(['c', 'p3', 'png'])
        const fourth = snapshotDatabaseFieldForPlugin('modules', DBState.db.modules)
        expect(fourth[1]).not.toBe(third[1])
        expect(fourth[1].assets).toHaveLength(2)
        expect(fourth[0]).toBe(third[0])
    })

    test('snapshots selected character fresh while caching inactive characters', () => {
        invalidateCharacterSnapshotCache()
        DBState.db = {
            modules: [],
            characters: [
                { chaId: 'c1', name: 'Active', chatPage: 0, chats: [{ id: 'ch1', message: [] }] },
                { chaId: 'c2', name: 'Inactive', chatPage: 0, chats: [{ id: 'ch2', message: [] }] },
            ],
        } as any
        selectedCharID.set(0)
        flushSync()

        const first = snapshotDatabaseFieldForPlugin('characters', DBState.db.characters)
        const second = snapshotDatabaseFieldForPlugin('characters', DBState.db.characters)
        // Selected character is always freshly snapshotted
        expect(first[0]).not.toBe(second[0])
        // Inactive character reuses cached snapshot
        expect(first[1]).toBe(second[1])

        // Switching selected character invalidates old/new entries
        selectedCharID.set(1)
        const third = snapshotDatabaseFieldForPlugin('characters', DBState.db.characters)
        expect(third[1]).not.toBe(second[1])
    })
})
