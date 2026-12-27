import { describe, expect, test } from 'vitest'
import {
    groupPersonasByFolder,
    movePersonasToFolder,
    personaFolderColorClass,
    personaSection,
    removePersonaFolderFromStore,
    reorderPersonaByDrop,
} from './personaFolders'
import type { PersonaFolder, RisuPersona } from './storage/database.svelte'

function makePersona(id: string, name: string, folderId: string | null = null): RisuPersona {
    return { id, name, icon: '', personaPrompt: '', note: '', folderId }
}

describe('personaFolders helpers', () => {
    test('groups valid folder members and rescues orphaned folder references back to root', () => {
        const valid = new Set(['f1'])
        const personas = [
            makePersona('p1', 'Root One'),
            makePersona('p2', 'In Folder', 'f1'),
            makePersona('p3', 'Orphan', 'deleted-folder'),
        ]

        expect(personaSection(personas[2], valid)).toBeNull()
        const groups = groupPersonasByFolder(personas, valid)
        expect(groups.get(null)?.map((e) => e.persona.id)).toEqual(['p1', 'p3'])
        expect(groups.get('f1')?.map((e) => e.persona.id)).toEqual(['p2'])
    })

    test('moves personas into and out of folders without counting no-ops', () => {
        const personas = [
            makePersona('p1', 'One'),
            makePersona('p2', 'Two', 'f1'),
        ]

        expect(movePersonasToFolder(personas, [0, 1], 'f1')).toBe(1)
        expect(personas.map((p) => p.folderId)).toEqual(['f1', 'f1'])

        expect(movePersonasToFolder(personas, [0, 1], null)).toBe(2)
        expect(personas.map((p) => p.folderId)).toEqual([null, null])
    })

    test('reorders personas by drag-and-drop and preserves active persona index', () => {
        const valid = new Set(['f1'])
        const personas = [
            makePersona('p1', 'One'),
            makePersona('p2', 'Two'),
            makePersona('p3', 'Three', 'f1'),
        ]

        const result = reorderPersonaByDrop(personas, 0, 2, valid, 1)
        expect(result).not.toBeNull()
        expect(result!.personas.map((p) => p.id)).toEqual(['p2', 'p1', 'p3'])
        expect(result!.personas[1].folderId).toBe('f1')
        expect(result!.nextActiveIndex).toBe(0)
    })

    test('removes a folder and moves its personas back to root without deleting them', () => {
        const folders: PersonaFolder[] = [
            { id: 'f1', name: 'Work', color: 'blue' },
            { id: 'f2', name: 'Fantasy', color: 'purple' },
        ]
        const personas = [
            makePersona('p1', 'One', 'f1'),
            makePersona('p2', 'Two', 'f2'),
            makePersona('p3', 'Three', 'f1'),
        ]

        const released = removePersonaFolderFromStore(folders, personas, 'f1')
        expect(released).toBe(2)
        expect(folders.map((f) => f.id)).toEqual(['f2'])
        expect(personas.map((p) => p.folderId)).toEqual([null, 'f2', null])
        expect(personaFolderColorClass('blue', true)).toBe('bg-blue-900/80')
        expect(personaFolderColorClass('default', false)).toBe('')
    })
})
