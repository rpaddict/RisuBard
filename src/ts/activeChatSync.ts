export interface ActiveChatSnapshot {
    characterId: string
    characterName?: string
    chatId: string
    chatName?: string
}

let lastSentFingerprint = ''
let pendingTimer: ReturnType<typeof setTimeout> | null = null
let pendingPayload: ActiveChatSnapshot | null = null

function normalizeSnapshot(snapshot: ActiveChatSnapshot): ActiveChatSnapshot | null {
    const characterId = typeof snapshot.characterId === 'string' ? snapshot.characterId.trim() : ''
    const chatId = typeof snapshot.chatId === 'string' ? snapshot.chatId.trim() : ''
    if (!characterId || !chatId) return null
    return {
        characterId,
        characterName: typeof snapshot.characterName === 'string' ? snapshot.characterName.trim() : '',
        chatId,
        chatName: typeof snapshot.chatName === 'string' ? snapshot.chatName.trim() : '',
    }
}

function fingerprint(snapshot: ActiveChatSnapshot): string {
    return `${snapshot.characterId}\0${snapshot.characterName ?? ''}\0${snapshot.chatId}\0${snapshot.chatName ?? ''}`
}

async function sendActiveChat(snapshot: ActiveChatSnapshot): Promise<void> {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return
    try {
        const { forageStorage } = await import('./globalApi.svelte')
        if (!forageStorage || typeof forageStorage.createAuth !== 'function') return
        const auth = await forageStorage.createAuth()
        if (!auth) return
        const response = await fetch('/api/active-chat', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'risu-auth': auth,
            },
            body: JSON.stringify(snapshot),
        })
        if (response.ok) {
            lastSentFingerprint = fingerprint(snapshot)
        }
    } catch {
        // Non-critical cache update; never disrupt chat navigation.
    }
}

export function reportActiveChat(
    snapshot: ActiveChatSnapshot | null | undefined,
    options: { immediate?: boolean } = {},
): void {
    if (!snapshot) return
    const normalized = normalizeSnapshot(snapshot)
    if (!normalized) return
    const fp = fingerprint(normalized)
    if (fp === lastSentFingerprint && !pendingTimer) return

    pendingPayload = normalized
    if (pendingTimer) {
        clearTimeout(pendingTimer)
        pendingTimer = null
    }

    if (options.immediate) {
        const target = pendingPayload
        pendingPayload = null
        void sendActiveChat(target)
        return
    }

    pendingTimer = setTimeout(() => {
        pendingTimer = null
        const target = pendingPayload
        pendingPayload = null
        if (!target || fingerprint(target) === lastSentFingerprint) return
        void sendActiveChat(target)
    }, 150)
}

export function resetActiveChatSyncForTests(): void {
    if (pendingTimer) {
        clearTimeout(pendingTimer)
        pendingTimer = null
    }
    pendingPayload = null
    lastSentFingerprint = ''
}
