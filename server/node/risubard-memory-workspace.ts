import { isAbsolute, relative, resolve } from 'node:path'

export interface MemoryWorkspace {
    directory: string
    stateFile: string
    eventsFile: string
}

function requireString(value: unknown, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`${label} must not be empty`)
    }
    return value
}

function encodeId(id: string, label: string): string {
    const normalized = requireString(id, label)
    return `id-${Buffer.from(normalized, 'utf8').toString('base64url')}`
}

function confinedPath(root: string, ...segments: string[]): string {
    const target = resolve(root, ...segments)
    const relation = relative(root, target)
    if (relation === '..'
        || relation.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`)
        || resolve(target) === resolve(root)) {
        throw new Error('Memory workspace path escapes its storage root')
    }
    return target
}

export function resolveMemoryWorkspace(
    userDataDirectory: string,
    characterId: string,
    chatId: string
): MemoryWorkspace {
    requireString(userDataDirectory, 'userDataDirectory')
    if (!isAbsolute(userDataDirectory)) {
        throw new Error('userDataDirectory must be absolute')
    }
    const storageRoot = resolve(userDataDirectory, 'risubard')
    const directory = confinedPath(
        storageRoot,
        'characters',
        encodeId(characterId, 'characterId'),
        'chats',
        encodeId(chatId, 'chatId')
    )
    return {
        directory,
        stateFile: confinedPath(directory, 'narrative-state.json'),
        eventsFile: confinedPath(directory, 'events.jsonl'),
    }
}
