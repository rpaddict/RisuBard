import type { MarkdownWikiDocument } from './risubard-markdown-wiki'
import { wikiHeadingLabelsPattern } from '../../src/ts/risubard/wikiWritingLanguage'
import {
    storyTimeStamp,
    type CharacterKnowledgeStance,
    type MemoryStoryTime,
    type PresentStoryTime,
} from '../../packages/risubard-core/src/memoryMetadata'

/**
 * The epistemic ledger is not stored in any database or sidecar index:
 * it is folded deterministically at recall time from the `Knowledge Boundaries`
 * section written inside active event Markdown files, mirroring the change ledger.
 */
export interface KnowledgeBoundaryRecord {
    character: string
    topic?: string
    stance: CharacterKnowledgeStance
    detail: string
}

export interface EpistemicLedgerEntry {
    /** Matched active character document ID when uniquely identified, otherwise undefined. */
    characterId?: string
    characterName: string
    topic?: string
    stance: Exclude<CharacterKnowledgeStance, 'knows'>
    detail: string
    sequence: number
    order: number
}

export interface EpistemicLedger {
    byCharacterId: Map<string, EpistemicLedgerEntry[]>
    unresolved: EpistemicLedgerEntry[]
}

const MAX_ENTRIES_PER_CHARACTER = 12
const MAX_ACTIVE_LEDGER_ENTRIES = 16

const knowledgeHeading = new RegExp(`^#{2,6}[\\t ]+(?:${wikiHeadingLabelsPattern('knowledge')})[\\t ]*$`, 'iu')
const anyHeading = /^#{1,6}[\t ]+/u
const parsedBoundaries = new WeakMap<MarkdownWikiDocument, KnowledgeBoundaryRecord[]>()

const STANCE_PRIORITY: Record<Exclude<CharacterKnowledgeStance, 'knows'>, number> = {
    hidden_from: 4,
    unaware: 3,
    believes: 2,
    suspects: 1,
}

const STANCE_TOKENS = new Map<string, CharacterKnowledgeStance>([
    ['hidden_from', 'hidden_from'],
    ['hidden', 'hidden_from'],
    ['secret', 'hidden_from'],
    ['은폐', 'hidden_from'],
    ['비밀', 'hidden_from'],
    ['隠蔽', 'hidden_from'],
    ['隐瞒', 'hidden_from'],
    ['隱瞞', 'hidden_from'],
    ['unaware', 'unaware'],
    ['모름', 'unaware'],
    ['미인지', 'unaware'],
    ['부재', 'unaware'],
    ['不知', 'unaware'],
    ['suspects', 'suspects'],
    ['suspect', 'suspects'],
    ['partial', 'suspects'],
    ['추측', 'suspects'],
    ['의심', 'suspects'],
    ['推測', 'suspects'],
    ['怀疑', 'suspects'],
    ['懷疑', 'suspects'],
    ['believes', 'believes'],
    ['mistaken', 'believes'],
    ['오해', 'believes'],
    ['착각', 'believes'],
    ['誤認', 'believes'],
    ['误信', 'believes'],
    ['誤信', 'believes'],
    ['knows', 'knows'],
    ['resolved', 'knows'],
    ['인지', 'knows'],
    ['알게됨', 'knows'],
    ['認知', 'knows'],
    ['知晓', 'knows'],
    ['知曉', 'knows'],
])

function normalizedIdentity(value: string): string {
    return value.normalize('NFKC').toLocaleLowerCase().replace(/\s+/gu, '')
}

function parseStanceToken(raw: string): CharacterKnowledgeStance | undefined {
    const key = raw.normalize('NFKC').toLocaleLowerCase().trim()
    return STANCE_TOKENS.get(key)
}

/**
 * Parses `- character / topic [stance]: detail` or `- character [stance]: detail`,
 * tolerant of manual Obsidian edits across supported languages.
 */
export function parseKnowledgeBoundaryLine(line: string): KnowledgeBoundaryRecord | undefined {
    const bullet = /^\s*[-*][\t ]+(.+)$/u.exec(line)
    if (!bullet) return undefined
    const body = bullet[1].trim()
    const match = /^(.+?)\s*\[([^\]]+)\]\s*[:：]\s*(.+)$/u.exec(body)
    if (!match) return undefined
    const head = match[1].trim()
    const stance = parseStanceToken(match[2])
    const detail = match[3].trim()
    if (!head || !stance || !detail) return undefined
    const slash = head.indexOf(' / ')
    const character = (slash >= 0 ? head.slice(0, slash) : head).trim()
    const topic = slash >= 0 ? head.slice(slash + 3).trim() : ''
    if (!character) return undefined
    return topic ? { character, topic, stance, detail } : { character, stance, detail }
}

export function eventKnowledgeBoundaries(document: MarkdownWikiDocument): KnowledgeBoundaryRecord[] {
    if (document.type !== 'event') return []
    const cached = parsedBoundaries.get(document)
    if (cached) return cached
    const records: KnowledgeBoundaryRecord[] = []
    let inSection = false
    for (const line of document.content.split(/\r?\n/u)) {
        const trimmed = line.trim()
        if (anyHeading.test(trimmed)) {
            inSection = knowledgeHeading.test(trimmed)
            continue
        }
        if (!inSection) continue
        const record = parseKnowledgeBoundaryLine(line)
        if (record) records.push(record)
    }
    parsedBoundaries.set(document, records)
    return records
}

interface InternalEpistemicState {
    characterId?: string
    characterName: string
    topic?: string
    stance: CharacterKnowledgeStance
    detail: string
    sequence: number
    order: number
}

function matchCharacterTarget(
    rawCharacter: string,
    targets: ReadonlyArray<{ id: string; title: string; identities: string[] }>,
): { id: string; title: string } | undefined {
    const subject = normalizedIdentity(rawCharacter)
    if (!subject) return undefined
    let best = 0
    let owners: Array<{ id: string; title: string }> = []
    for (const target of targets) {
        const length = Math.max(0, ...target.identities
            .filter((identity) => subject.includes(identity))
            .map((identity) => identity.length))
        if (length === 0 || length < best) continue
        if (length > best) {
            best = length
            owners = []
        }
        owners.push({ id: target.id, title: target.title })
    }
    return owners.length === 1 ? owners[0] : undefined
}

/**
 * Folds active event knowledge boundaries in story order.
 * Only full `knows` resolves an earlier secret, unawareness, suspicion, or
 * mistaken belief on the same (character, topic) key; partial stances
 * (`suspects`, `believes`) never promote to full knowledge.
 */
export function buildEpistemicLedger(
    documents: readonly MarkdownWikiDocument[],
    sequences: ReadonlyMap<string, number>,
    storyOrders?: ReadonlyMap<string, number>,
): EpistemicLedger {
    const targets = documents
        .filter((document) => document.type === 'character' && document.status === 'active')
        .map((document) => ({
            id: document.id,
            title: document.title,
            identities: [...new Set([document.title, ...(document.aliases ?? [])]
                .map(normalizedIdentity).filter((identity) => identity.length >= 2))],
        }))
    const orderedEvents = documents
        .filter((document) => document.type === 'event' && sequences.has(document.id))
        .map((document) => {
            const sequence = sequences.get(document.id)!
            return {
                document,
                sequence,
                order: storyOrders?.get(document.id) ?? sequence,
            }
        })
        .sort((left, right) => left.order - right.order || left.sequence - right.sequence)

    const states = new Map<string, InternalEpistemicState>()
    for (const { document, sequence, order } of orderedEvents) {
        for (const record of eventKnowledgeBoundaries(document)) {
            const owner = matchCharacterTarget(record.character, targets)
            const characterKey = owner ? `id:${owner.id}` : `name:${normalizedIdentity(record.character)}`
            const topicKey = record.topic
                ? `topic:${normalizedIdentity(record.topic)}`
                : `fact:${normalizedIdentity(record.detail.slice(0, 64))}`
            const key = `${characterKey}::${topicKey}`
            const previous = states.get(key)
            if (previous && (previous.order > order || (previous.order === order && previous.sequence > sequence))) {
                continue
            }
            states.set(key, {
                characterId: owner?.id,
                characterName: owner?.title ?? record.character,
                ...(record.topic ? { topic: record.topic } : {}),
                stance: record.stance,
                detail: record.detail,
                sequence,
                order,
            })
        }
    }

    const unresolved: EpistemicLedgerEntry[] = []
    const byCharacterId = new Map<string, EpistemicLedgerEntry[]>()
    for (const state of states.values()) {
        // Resolved full knowledge clears the boundary from active enforcement.
        if (state.stance === 'knows') continue
        const entry: EpistemicLedgerEntry = {
            ...(state.characterId ? { characterId: state.characterId } : {}),
            characterName: state.characterName,
            ...(state.topic ? { topic: state.topic } : {}),
            stance: state.stance,
            detail: state.detail,
            sequence: state.sequence,
            order: state.order,
        }
        unresolved.push(entry)
        if (entry.characterId) {
            const list = byCharacterId.get(entry.characterId) ?? []
            list.push(entry)
            byCharacterId.set(entry.characterId, list)
        }
    }

    const compareEntries = (left: EpistemicLedgerEntry, right: EpistemicLedgerEntry) =>
        STANCE_PRIORITY[right.stance] - STANCE_PRIORITY[left.stance]
        || right.order - left.order
        || right.sequence - left.sequence

    unresolved.sort(compareEntries)
    for (const [id, list] of byCharacterId) {
        list.sort(compareEntries)
        byCharacterId.set(id, list.slice(0, MAX_ENTRIES_PER_CHARACTER))
    }
    return { byCharacterId, unresolved }
}

/**
 * Selects unresolved boundaries relevant to the active scene's characters or
 * directly mentioned by the current query terms.
 */
export function selectActiveEpistemicEntries(input: {
    ledger: EpistemicLedger
    activeCharacterIds: ReadonlySet<string>
    activeCharacterNames: readonly string[]
    queryTerms: readonly string[]
    limit?: number
}): EpistemicLedgerEntry[] {
    const { ledger, activeCharacterIds, activeCharacterNames, queryTerms } = input
    const limit = input.limit ?? MAX_ACTIVE_LEDGER_ENTRIES
    if (ledger.unresolved.length === 0 || limit <= 0) return []
    const normalizedNames = activeCharacterNames
        .map(normalizedIdentity)
        .filter((name) => name.length >= 2)
    const normalizedTerms = queryTerms
        .map(normalizedIdentity)
        .filter((term) => term.length >= 2)
    const relevant: EpistemicLedgerEntry[] = []
    for (const entry of ledger.unresolved) {
        const ownerActive = entry.characterId !== undefined && activeCharacterIds.has(entry.characterId)
        const haystack = normalizedIdentity(`${entry.characterName} ${entry.topic ?? ''} ${entry.detail}`)
        const mentionsActive = normalizedNames.some((name) => haystack.includes(name))
        const matchesQuery = normalizedTerms.some((term) => haystack.includes(term))
        if (!ownerActive && !mentionsActive && !matchesQuery) continue
        relevant.push(entry)
        if (relevant.length >= limit) break
    }
    return relevant
}

const PROMPT_STANCE_LABEL: Record<Exclude<CharacterKnowledgeStance, 'knows'>, string> = {
    hidden_from: 'secret hidden from character',
    unaware: 'unaware',
    believes: 'mistaken belief',
    suspects: 'partial suspicion only',
}

export function formatEpistemicLedgerBlock(
    entries: readonly EpistemicLedgerEntry[],
    eventTimes: ReadonlyMap<number, MemoryStoryTime>,
    presentTime?: PresentStoryTime,
): string {
    if (entries.length === 0) return ''
    return [
        '[Active knowledge boundaries and secrets: enforce strictly. Characters listed as unaware, hidden from, mistaken, or only suspecting must not act on or reveal the truth unless a later event resolves it.]',
        ...entries.map((entry) => {
            const stamp = storyTimeStamp(eventTimes.get(entry.sequence), presentTime)
            const topicPart = entry.topic ? `${entry.topic} — ` : ''
            return `- ${entry.characterName} [${PROMPT_STANCE_LABEL[entry.stance]}, #${entry.sequence}${stamp ? `, ${stamp}` : ''}]: ${topicPart}${entry.detail}`
        }),
    ].join('\n')
}
