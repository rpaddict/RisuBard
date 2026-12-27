import type { MarkdownWikiDocument } from './risubard-markdown-wiki'
import { storyTimeStamp, type MemoryStoryTime, type PresentStoryTime } from '../../packages/risubard-core/src/memoryMetadata'
import type { LedgerEntry } from './risubard-change-ledger'

const EVENT_REF_PATTERN = /\(#(\d{1,6})\)/gu
const MAX_PROVENANCE_EVENTS = 8

/**
 * Annotates `(#N)` provenance pointers on canon text with the referenced event's
 * story time stamp, and flags references to explicitly retracted/superseded
 * events so the model does not rely on invalidated history.
 */
export function annotateProvenanceReferences(
    content: string,
    eventTimes: ReadonlyMap<number, MemoryStoryTime>,
    presentTime: PresentStoryTime | undefined,
    inactiveSequences?: ReadonlySet<number>,
): string {
    const checkInactive = inactiveSequences !== undefined && inactiveSequences.size > 0
    if (eventTimes.size === 0 && !checkInactive) return content
    return content.replace(EVENT_REF_PATTERN, (match, value: string) => {
        const sequence = Number(value)
        if (!Number.isSafeInteger(sequence) || sequence <= 0) return match
        if (checkInactive && inactiveSequences.has(sequence)) {
            return `(#${value}) [unverified: event no longer active]`
        }
        const stamp = storyTimeStamp(eventTimes.get(sequence), presentTime)
        return stamp ? `(#${value}, ${stamp})` : match
    })
}

/**
 * Extracts active event sequence numbers referenced inside a canon document's
 * change ledger or `(#N)` inline provenance markers, newest first.
 */
export function extractReferencedEventSequences(
    content: string,
    ledgerEntries: readonly LedgerEntry[] | undefined,
    activeSequences: ReadonlySet<number>,
): number[] {
    const referenced = new Set<number>()
    for (const entry of ledgerEntries ?? []) {
        if (activeSequences.has(entry.sequence)) referenced.add(entry.sequence)
    }
    for (const match of content.matchAll(EVENT_REF_PATTERN)) {
        const sequence = Number(match[1])
        if (Number.isSafeInteger(sequence) && activeSequences.has(sequence)) {
            referenced.add(sequence)
        }
    }
    return [...referenced].sort((left, right) => right - left)
}

export interface ProvenanceEvidenceRequest {
    messageId: string
    eventTitle: string
    documentId?: string
}

/**
 * Reverse provenance expansion (Agent Zero style): when selected canon pages
 * cite active events via their change ledger or `(#N)` markers whose original
 * chat messages were not already requested by selected event pages, queues
 * their source messages as low-priority provenance evidence within the
 * remaining `sourceLimit` room.
 */
export function collectReverseProvenanceRequests(input: {
    selectedCanonDocuments: ReadonlyArray<{
        document: MarkdownWikiDocument
        content: string
        ledgerEntries?: readonly LedgerEntry[]
    }>
    eventsBySequence: ReadonlyMap<number, MarkdownWikiDocument>
    alreadyRequestedMessageIds: ReadonlySet<string>
    remainingSlots: number
}): ProvenanceEvidenceRequest[] {
    if (input.remainingSlots <= 0 || input.eventsBySequence.size === 0) return []
    const activeSequences = new Set(input.eventsBySequence.keys())
    const seenMessages = new Set(input.alreadyRequestedMessageIds)
    const seenEvents = new Set<string>()
    const requests: ProvenanceEvidenceRequest[] = []
    let inspectedEvents = 0

    for (const item of input.selectedCanonDocuments) {
        if (requests.length >= input.remainingSlots || inspectedEvents >= MAX_PROVENANCE_EVENTS) break
        const sequences = extractReferencedEventSequences(item.content, item.ledgerEntries, activeSequences)
        for (const sequence of sequences) {
            if (requests.length >= input.remainingSlots || inspectedEvents >= MAX_PROVENANCE_EVENTS) break
            const event = input.eventsBySequence.get(sequence)
            if (!event || seenEvents.has(event.id)) continue
            seenEvents.add(event.id)
            inspectedEvents += 1
            for (const messageId of event.sourceMessageIds) {
                if (requests.length >= input.remainingSlots) break
                if (seenMessages.has(messageId)) continue
                seenMessages.add(messageId)
                requests.push({
                    messageId,
                    eventTitle: event.title,
                    documentId: event.id,
                })
            }
        }
    }
    return requests
}
