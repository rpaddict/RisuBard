export type DisplayNameEntry = string | { id?: string; chaId?: string; name?: string }

export type NewChatNameMode = 'persona' | 'new-chat' | 'custom'

export function normalizeNewChatNameMode(value: unknown): NewChatNameMode {
    if (value === 'new-chat' || value === 'custom' || value === 'persona') {
        return value
    }
    return 'persona'
}

export function normalizeDisplayName(name: unknown): string {
    return typeof name === 'string'
        ? name.trim().normalize('NFC').toUpperCase().toLowerCase()
        : ''
}

export function hasDisplayNameCollision(
    name: string,
    existing: Iterable<DisplayNameEntry>,
    excludedId?: string,
): boolean {
    const normalized = normalizeDisplayName(name)
    if (!normalized) return false
    for (const entry of existing) {
        if (typeof entry === 'string') {
            if (normalizeDisplayName(entry) === normalized) return true
            continue
        }
        const isExcluded = excludedId !== undefined
            && (entry.id === excludedId || entry.chaId === excludedId)
        if (!isExcluded && normalizeDisplayName(entry.name) === normalized) return true
    }
    return false
}

export function createUniqueDisplayName(
    name: string,
    existing: Iterable<DisplayNameEntry>,
    excludedId?: string,
): string {
    const base = name.trim()
    if (!hasDisplayNameCollision(base, existing, excludedId)) return base

    let index = 2
    while (hasDisplayNameCollision(`${base} (${index})`, existing, excludedId)) index++
    return `${base} (${index})`
}

export function createNumberedDisplayName(
    baseName: string,
    existing: Iterable<DisplayNameEntry>,
    fallbackBase = 'New Chat',
): string {
    const base = baseName.trim() || fallbackBase
    let index = 1
    while (hasDisplayNameCollision(`${base} ${index}`, existing)) index++
    return `${base} ${index}`
}

export function createNewChatDisplayName(options: {
    mode?: unknown
    customName?: unknown
    resolvePersonaName: () => string
    existing: Iterable<DisplayNameEntry>
    fallbackBase?: string
}): string {
    const fallback = options.fallbackBase?.trim() || 'New Chat'
    const mode = normalizeNewChatNameMode(options.mode)
    let baseName = fallback
    if (mode === 'custom') {
        baseName = typeof options.customName === 'string' ? options.customName.trim() : ''
    } else if (mode === 'persona') {
        baseName = options.resolvePersonaName().trim()
    }
    return createNumberedDisplayName(baseName, options.existing, fallback)
}

export function createIncrementedCopyDisplayName(
    originalName: string,
    existing: Iterable<DisplayNameEntry>,
    fallbackBase = 'Chat',
): string {
    const cleaned = originalName.trim().replace(/\s*\(Copy(?: \d+)?\)$/i, '').trim() || fallbackBase
    const numbered = /^(.+?)\s+(\d+)$/.exec(cleaned)
    let base = cleaned
    let index = 2
    if (numbered) {
        const parsed = Number.parseInt(numbered[2], 10)
        if (Number.isSafeInteger(parsed) && parsed >= 0) {
            base = numbered[1].trim()
            index = parsed + 1
        }
    }
    while (hasDisplayNameCollision(`${base} ${index}`, existing)) index++
    return `${base} ${index}`
}
