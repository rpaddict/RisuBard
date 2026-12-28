export interface DestructiveWriteCollectionCounts {
    botPresets: number
    modules: number
    personas: number
    loreBook: number
}

export interface DestructiveWriteStateSnapshot {
    characterCount: number
    chatCount: number
    collections: DestructiveWriteCollectionCounts
}

export interface DestructiveWriteChange {
    reasons: string[]
    before: DestructiveWriteStateSnapshot
    after: DestructiveWriteStateSnapshot
}

export interface DestructiveWriteConfirmation {
    confirmationToken: string
    change: DestructiveWriteChange
}

export function isCanonicalFilesChangedResponse(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false
    const response = value as Record<string, unknown>
    return response.canonicalFilesChanged === true
        || response.code === 'CANONICAL_FILES_CHANGED'
}

/** Files changed outside RisuBard while this tab holds state; the user must review them. */
export function isExternalChangesPendingResponse(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false
    const response = value as Record<string, unknown>
    return response.externalChangesPending === true
        || response.code === 'EXTERNAL_CHANGES_PENDING'
}

export function isEmptyDatabaseRejectedResponse(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false
    const response = value as Record<string, unknown>
    return response.emptyDatabaseRejected === true
        || response.code === 'EMPTY_DATABASE_REJECTED'
}

export function isDatabaseAlreadyExistsResponse(value: unknown): boolean {
    if (!value || typeof value !== 'object') return false
    const response = value as Record<string, unknown>
    return response.databaseAlreadyExists === true
        || response.code === 'DATABASE_ALREADY_EXISTS'
}

function readSnapshot(raw: unknown): DestructiveWriteStateSnapshot | null {
    if (!raw || typeof raw !== 'object') return null
    const obj = raw as Record<string, unknown>
    const col = obj.collections && typeof obj.collections === 'object'
        ? obj.collections as Record<string, unknown>
        : {}
    if (typeof obj.characterCount !== 'number' || typeof obj.chatCount !== 'number') return null
    return {
        characterCount: obj.characterCount,
        chatCount: obj.chatCount,
        collections: {
            botPresets: typeof col.botPresets === 'number' ? col.botPresets : 0,
            modules: typeof col.modules === 'number' ? col.modules : 0,
            personas: typeof col.personas === 'number' ? col.personas : 0,
            loreBook: typeof col.loreBook === 'number' ? col.loreBook : 0,
        },
    }
}

export function readDestructiveWriteConfirmation(value: unknown): DestructiveWriteConfirmation | null {
    if (!value || typeof value !== 'object') return null
    const response = value as Record<string, unknown>
    const flagged = response.destructiveWriteConfirmation === true
        || response.code === 'DESTRUCTIVE_WRITE_CONFIRMATION_REQUIRED'
    if (!flagged || typeof response.confirmationToken !== 'string' || !response.confirmationToken) {
        return null
    }
    const rawChange = response.destructiveChange && typeof response.destructiveChange === 'object'
        ? response.destructiveChange as Record<string, unknown>
        : null
    const before = readSnapshot(rawChange?.before)
    const after = readSnapshot(rawChange?.after)
    if (!before || !after) return null
    const reasons = Array.isArray(rawChange?.reasons)
        ? rawChange.reasons.filter((item): item is string => typeof item === 'string')
        : []
    return {
        confirmationToken: response.confirmationToken,
        change: { reasons, before, after },
    }
}
