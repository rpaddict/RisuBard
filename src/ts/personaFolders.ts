import type { PersonaFolder, RisuPersona, character } from './storage/database.svelte'

export type PersonaFolderColorId =
    | 'red'
    | 'green'
    | 'blue'
    | 'yellow'
    | 'indigo'
    | 'purple'
    | 'pink'
    | 'default'

export const PERSONA_FOLDER_COLORS: readonly (readonly [PersonaFolderColorId, string])[] = [
    ['red', '빨강'],
    ['green', '초록'],
    ['blue', '파랑'],
    ['yellow', '노랑'],
    ['indigo', '남색'],
    ['purple', '보라'],
    ['pink', '분홍'],
    ['default', '기본 색'],
] as const

export function getGlobalPersonaFolders(db: { personaFolders?: PersonaFolder[] }): PersonaFolder[] {
    return db.personaFolders ?? []
}

export function ensureGlobalPersonaFolders(db: { personaFolders?: PersonaFolder[] }): PersonaFolder[] {
    db.personaFolders ??= []
    return db.personaFolders
}

export function getCharacterPersonaFolders(char?: character | null): PersonaFolder[] {
    return char?.personaFolders ?? []
}

export function ensureCharacterPersonaFolders(char: character): PersonaFolder[] {
    char.personaFolders ??= []
    return char.personaFolders
}

export function personaSection(
    persona: Pick<RisuPersona, 'folderId'> | null | undefined,
    validFolderIds: ReadonlySet<string>,
): string | null {
    const folderId = persona?.folderId
    return folderId && validFolderIds.has(folderId) ? folderId : null
}

export function groupPersonasByFolder(
    personas: readonly RisuPersona[],
    validFolderIds: ReadonlySet<string>,
): Map<string | null, { persona: RisuPersona; index: number }[]> {
    const groups = new Map<string | null, { persona: RisuPersona; index: number }[]>()
    personas.forEach((persona, index) => {
        const key = personaSection(persona, validFolderIds)
        const entry = { persona, index }
        const list = groups.get(key)
        if (list) list.push(entry)
        else groups.set(key, [entry])
    })
    return groups
}

export function personaFolderColorClass(color: string | undefined, tile = false): string {
    switch (color) {
        case 'red': return tile ? 'bg-red-900/80' : 'bg-red-900'
        case 'yellow': return tile ? 'bg-yellow-900/80' : 'bg-yellow-900'
        case 'green': return tile ? 'bg-green-900/80' : 'bg-green-900'
        case 'blue': return tile ? 'bg-blue-900/80' : 'bg-blue-900'
        case 'indigo': return tile ? 'bg-indigo-900/80' : 'bg-indigo-900'
        case 'purple': return tile ? 'bg-purple-900/80' : 'bg-purple-900'
        case 'pink': return tile ? 'bg-pink-900/80' : 'bg-pink-900'
        default: return tile ? 'bg-darkbutton' : ''
    }
}

export function movePersonasToFolder(
    personas: RisuPersona[],
    indices: Iterable<number>,
    targetFolderId: string | null,
): number {
    let moved = 0
    for (const index of indices) {
        const persona = personas[index]
        if (!persona) continue
        if ((persona.folderId ?? null) === targetFolderId) continue
        persona.folderId = targetFolderId
        moved++
    }
    return moved
}

export function reorderPersonaByDrop(
    personas: readonly RisuPersona[],
    draggedIndex: number,
    targetIndex: number,
    validFolderIds: ReadonlySet<string>,
    activeIndex: number,
): { personas: RisuPersona[]; nextActiveIndex: number } | null {
    if (
        draggedIndex === targetIndex
        || draggedIndex < 0
        || targetIndex < 0
        || draggedIndex >= personas.length
        || targetIndex >= personas.length
    ) {
        return null
    }
    const activePersona = personas[activeIndex]
    const dragged = personas[draggedIndex]
    const target = personas[targetIndex]
    dragged.folderId = personaSection(target, validFolderIds)

    const next = [...personas]
    next.splice(draggedIndex, 1)
    const insertAt = next.indexOf(target)
    next.splice(insertAt < 0 ? targetIndex : insertAt, 0, dragged)

    const nextActiveIndex = activePersona ? Math.max(0, next.indexOf(activePersona)) : 0
    return { personas: next, nextActiveIndex }
}

export function removePersonaFolderFromStore(
    folders: PersonaFolder[],
    personas: RisuPersona[],
    folderId: string,
): number {
    const folderIndex = folders.findIndex((folder) => folder.id === folderId)
    if (folderIndex >= 0) {
        folders.splice(folderIndex, 1)
    }
    let released = 0
    for (const persona of personas) {
        if (persona.folderId === folderId) {
            persona.folderId = null
            released++
        }
    }
    return released
}
