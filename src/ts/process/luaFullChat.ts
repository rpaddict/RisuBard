import type { Message } from '../storage/database.svelte'

interface LuaChatEntry {
    role?: unknown
    data?: unknown
}

/**
 * Applies a Lua setFullChat() result. Lua only sees role and data, so a
 * rebuilt message keeps everything else of the message it replaces (chatId,
 * time, saying, generationInfo, BardWiki confirmation). Without this every
 * setFullChat erased message identity and BardWiki skipped those turns.
 *
 * Same length: messages pair by position, so edited text keeps its identity.
 * Otherwise only an unchanged role and text pairs, each source used once.
 */
export function mergeLuaFullChat(
    previous: readonly Message[],
    incoming: readonly LuaChatEntry[]
): Message[] {
    const entries = incoming.map((entry) => ({
        role: (entry?.role === 'user' ? 'user' : 'char') as Message['role'],
        data: typeof entry?.data === 'string' ? entry.data : String(entry?.data ?? ''),
    }))
    if (entries.length === previous.length) {
        return entries.map((entry, index) => previous[index]?.role === entry.role
            ? { ...previous[index], ...entry }
            : entry)
    }
    const indexByKey = new Map<string, number[]>()
    for (let i = 0; i < previous.length; i++) {
        const message = previous[i]
        const key = `${message.role}\u0000${message.data}`
        let bucket = indexByKey.get(key)
        if (!bucket) {
            bucket = []
            indexByKey.set(key, bucket)
        }
        bucket.push(i)
    }
    const cursorByKey = new Map<string, number>()
    return entries.map((entry) => {
        const key = `${entry.role}\u0000${entry.data}`
        const bucket = indexByKey.get(key)
        if (!bucket) return entry
        const cursor = cursorByKey.get(key) ?? 0
        if (cursor >= bucket.length) return entry
        cursorByKey.set(key, cursor + 1)
        return { ...previous[bucket[cursor]], ...entry }
    })
}
