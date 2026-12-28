import type { MarkdownWikiDocument } from './risubard-markdown-wiki'
import { wikiHeadingLabelsPattern } from '../../src/ts/risubard/wikiWritingLanguage'
import { storyTimeStamp, type MemoryStoryTime, type PresentStoryTime } from '../../packages/risubard-core/src/memoryMetadata'

/**
 * The change ledger is not stored anywhere: it is read back from the
 * `State Changes` section the writer adds to each event, so events written
 * before that section existed simply contribute nothing.
 */
export interface LedgerChange {
    subject: string
    attribute?: string
    after: string
}

export interface LedgerEntry {
    item: string
    after: string
    sequence: number
}

export interface LedgerEntryWithHistory extends LedgerEntry {
    /** Earlier values for the same item superseded by later events, newest first. */
    supersededValues: string[]
}

const MAX_LEDGER_ENTRIES = 16
const MAX_SUPERSEDED_VALUES = 3
const LEDGER_CANON_TYPES = new Set([
    'character',
    'location',
    'item',
    'faction',
    'creature',
    'concept',
    'other',
])

const changesHeading = new RegExp(`^#{2,6}[\\t ]+(?:${wikiHeadingLabelsPattern('changes')})[\\t ]*$`, 'iu')
const anyHeading = /^#{1,6}[\t ]+/u
const parsedChanges = new WeakMap<MarkdownWikiDocument, LedgerChange[]>()

function normalizedIdentity(value: string): string {
    return value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, '')
}

/** `- subject / attribute: after` or `- subject: after`, tolerant of hand edits. */
export function parseLedgerLine(line: string): LedgerChange | undefined {
    const match = /^\s*[-*][\t ]+(.+)$/u.exec(line)
    if (!match) return undefined
    const body = match[1].trim()
    const colon = body.search(/[:：]/u)
    if (colon <= 0) return undefined
    const head = body.slice(0, colon).trim()
    const after = body.slice(colon + 1).trim()
    if (!head || !after) return undefined
    const slash = head.indexOf(' / ')
    const subject = (slash >= 0 ? head.slice(0, slash) : head).trim()
    const attribute = slash >= 0 ? head.slice(slash + 3).trim() : ''
    if (!subject) return undefined
    return attribute ? { subject, attribute, after } : { subject, after }
}

export function eventLedgerChanges(document: MarkdownWikiDocument): LedgerChange[] {
    if (document.type !== 'event') return []
    const cached = parsedChanges.get(document)
    if (cached) return cached
    const changes: LedgerChange[] = []
    let inSection = false
    for (const line of document.content.split(/\r?\n/u)) {
        const trimmed = line.trim()
        if (anyHeading.test(trimmed)) {
            inSection = changesHeading.test(trimmed)
            continue
        }
        if (!inSection) continue
        const change = parseLedgerLine(line)
        if (change) changes.push(change)
    }
    parsedChanges.set(document, changes)
    return changes
}

interface InternalLedgerRecord {
    item: string
    after: string
    sequence: number
    order: number
    supersededValues: string[]
}

function recordLedgerValue(
    ledger: Map<string, InternalLedgerRecord>,
    key: string,
    next: { item: string; after: string; sequence: number; order: number },
): void {
    const previous = ledger.get(key)
    if (!previous) {
        ledger.set(key, { ...next, supersededValues: [] })
        return
    }
    const nextWins = previous.order < next.order
        || (previous.order === next.order && previous.sequence <= next.sequence)
    if (nextWins) {
        const prevNorm = normalizedIdentity(previous.after)
        const nextNorm = normalizedIdentity(next.after)
        const superseded = prevNorm !== nextNorm
            ? [previous.after, ...previous.supersededValues.filter((value) => normalizedIdentity(value) !== prevNorm)]
                .slice(0, MAX_SUPERSEDED_VALUES)
            : previous.supersededValues
        ledger.set(key, { ...next, supersededValues: superseded })
        return
    }
    const prevNorm = normalizedIdentity(previous.after)
    const olderNorm = normalizedIdentity(next.after)
    if (olderNorm !== prevNorm && !previous.supersededValues.some((value) => normalizedIdentity(value) === olderNorm)) {
        previous.supersededValues = [...previous.supersededValues, next.after].slice(0, MAX_SUPERSEDED_VALUES)
    }
}

/**
 * Folds the event change ledger for canonical pages (characters, locations,
 * items, factions, creatures, concepts, and other notes). Each change goes to
 * the single eligible document whose title or alias is the longest match inside
 * its subject, keeping the newest state and recording superseded values for
 * contradiction reconciliation against stale canon prose.
 */
export function buildCanonicalLedgers(
    documents: readonly MarkdownWikiDocument[],
    sequences: ReadonlyMap<string, number>,
    storyOrders?: ReadonlyMap<string, number>,
    types: ReadonlySet<string> = LEDGER_CANON_TYPES,
): Map<string, LedgerEntryWithHistory[]> {
    const targets = documents.filter((document) => types.has(document.type))
        .map((document) => ({
            id: document.id,
            identities: [...new Set([document.title, ...(document.aliases ?? [])]
                .map(normalizedIdentity).filter((identity) => identity.length >= 2))],
        }))
    const ledgers = new Map<string, Map<string, InternalLedgerRecord>>()
    if (targets.length === 0) return new Map()
    for (const event of documents) {
        const sequence = sequences.get(event.id)
        if (sequence === undefined) continue
        const order = storyOrders?.get(event.id) ?? sequence
        for (const change of eventLedgerChanges(event)) {
            const subject = normalizedIdentity(change.subject)
            let best = 0
            let owners: string[] = []
            for (const target of targets) {
                const length = Math.max(0, ...target.identities
                    .filter((identity) => subject.includes(identity))
                    .map((identity) => identity.length))
                if (length === 0 || length < best) continue
                if (length > best) {
                    best = length
                    owners = []
                }
                owners.push(target.id)
            }
            if (owners.length !== 1) continue
            const item = change.attribute ?? change.subject
            const key = normalizedIdentity(item)
            const ledger = ledgers.get(owners[0]) ?? new Map<string, InternalLedgerRecord>()
            recordLedgerValue(ledger, key, { item, after: change.after, sequence, order })
            ledgers.set(owners[0], ledger)
        }
    }
    return new Map([...ledgers].map(([id, ledger]) => [id,
        [...ledger.values()]
            .sort((left, right) => right.order - left.order || right.sequence - left.sequence)
            .slice(0, MAX_LEDGER_ENTRIES)
            .map(({ item, after, sequence, supersededValues }) => ({ item, after, sequence, supersededValues }))]))
}

/**
 * Folds the ledger for every character: each change goes to the one
 * character whose title or alias is the longest match inside its subject,
 * and only the latest value of each item survives.
 */
export function buildCharacterLedgers(
    documents: readonly MarkdownWikiDocument[],
    sequences: ReadonlyMap<string, number>,
    storyOrders?: ReadonlyMap<string, number>,
): Map<string, LedgerEntry[]> {
    const characterLedgers = buildCanonicalLedgers(documents, sequences, storyOrders, new Set(['character']))
    return new Map([...characterLedgers].map(([id, entries]) => [
        id,
        entries.map(({ item, after, sequence }) => ({ item, after, sequence })),
    ]))
}

/**
 * Detects when a canonical page's prose still asserts a superseded value while
 * missing the latest confirmed value from the change ledger.
 */
export function findStaleLedgerConflict(
    canonContent: string | undefined,
    entry: Pick<LedgerEntry, 'after'> & { supersededValues?: readonly string[] },
    preNormalizedBody?: string,
): string | undefined {
    if (!entry.supersededValues?.length) return undefined
    const normalizedBody = preNormalizedBody ?? (canonContent ? normalizedIdentity(canonContent) : '')
    if (!normalizedBody) return undefined
    const normalizedAfter = normalizedIdentity(entry.after)
    if (normalizedAfter.length >= 2 && normalizedBody.includes(normalizedAfter)) return undefined
    for (const stale of entry.supersededValues) {
        const normalizedStale = normalizedIdentity(stale)
        if (normalizedStale.length >= 2
            && normalizedStale !== normalizedAfter
            && normalizedBody.includes(normalizedStale)) {
            return stale
        }
    }
    return undefined
}

export function formatCharacterLedger(
    entries: readonly (LedgerEntry & { supersededValues?: readonly string[] })[],
    eventTimes: ReadonlyMap<number, MemoryStoryTime>,
    presentTime?: PresentStoryTime,
    canonContent?: string,
): string {
    if (entries.length === 0) return ''
    const normalizedBody = canonContent ? normalizedIdentity(canonContent) : undefined
    return [
        '[Change ledger: the latest recorded value of each item, newest first. It comes from event records and outranks older wording in this canon.]',
        ...entries.map((entry) => {
            const stamp = storyTimeStamp(eventTimes.get(entry.sequence), presentTime)
            const stale = findStaleLedgerConflict(canonContent, entry, normalizedBody)
            const conflictNote = stale ? ` [reconciled: supersedes stale "${stale}" in canon]` : ''
            return `- ${entry.item}: ${entry.after} (#${entry.sequence}${stamp ? `, ${stamp}` : ''})${conflictNote}`
        }),
    ].join('\n')
}
