import type { MessageGenerationInfo } from './storage/database.svelte'

export interface ChatSwipeGenerationInfoMessage {
    swipeId?: number
    swipes?: string[]
    generationInfo?: MessageGenerationInfo
    swipeGenerationInfos?: Array<MessageGenerationInfo | null>
}

function clonePlainValue(value: unknown): unknown {
    if (value === null || typeof value !== 'object') return value
    if (Array.isArray(value)) return value.map(clonePlainValue)
    const cloned: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
        if (entry !== undefined) cloned[key] = clonePlainValue(entry)
    }
    return cloned
}

export function cloneGenerationInfo(
    info: MessageGenerationInfo | null | undefined,
): MessageGenerationInfo | null {
    if (!info) return null
    return clonePlainValue(info) as MessageGenerationInfo
}

export function getSwipeGenerationInfos(
    message: ChatSwipeGenerationInfoMessage,
    swipeCount: number,
): Array<MessageGenerationInfo | null> {
    const stored = message.swipeGenerationInfos
    const infos = stored
        ? stored.map((info) => cloneGenerationInfo(info))
        : []

    while (infos.length < swipeCount) {
        infos.push(null)
    }

    if (!stored && swipeCount === 1 && message.generationInfo) {
        infos[0] = cloneGenerationInfo(message.generationInfo)
    }

    return infos.slice(0, swipeCount)
}

export function restoreSelectedSwipeGenerationInfo(
    message: ChatSwipeGenerationInfoMessage,
): boolean {
    const infos = message.swipeGenerationInfos
    if (!infos) return false

    const selected = cloneGenerationInfo(infos[message.swipeId ?? 0])
    if (!selected) {
        delete message.generationInfo
        return false
    }

    message.generationInfo = selected
    return true
}

export function syncSelectedSwipeGenerationInfo(
    message: ChatSwipeGenerationInfoMessage,
): boolean {
    const infos = message.swipeGenerationInfos
    if (!Array.isArray(infos)) return false
    const index = message.swipeId ?? 0
    if (index < 0 || index >= infos.length) return false
    infos[index] = cloneGenerationInfo(message.generationInfo)
    return true
}
