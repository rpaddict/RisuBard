import type { MarkdownWikiDocument } from './risubard-markdown-wiki'

/**
 * ReverieMem-inspired perspective-bounded visibility helper.
 * Derives per-event witness visibility sets solely from active Markdown wiki
 * documents (wikilinks and character name mentions) with zero persisted state.
 */
export interface CharacterIdentity {
    id: string
    title: string
    exactNames: string[]
    bodyMatchNames: string[]
}

const MAX_LISTED_NAMES = 6

function normalized(value: string): string {
    return value.normalize('NFKC').toLocaleLowerCase().trim()
}

function normalizedLinkTarget(rawLink: string): string {
    return normalized(rawLink.split('|')[0]?.split('#')[0] ?? '')
}

export function buildCharacterIdentities(
    documents: readonly MarkdownWikiDocument[],
): CharacterIdentity[] {
    return documents
        .filter((document) => document.type === 'character' && document.status === 'active')
        .map((document) => {
            const exactNames = [...new Set([document.title, ...(document.aliases ?? [])]
                .map(normalized)
                .filter((name) => name.length >= 1))]
            return {
                id: document.id,
                title: document.title,
                exactNames,
                bodyMatchNames: exactNames.filter((name) => name.length >= 2),
            }
        })
}

/**
 * Returns the IDs of characters who appear as witnesses/participants in an
 * event document via its wikilinks or body text.
 */
export function eventWitnessCharacterIds(
    event: MarkdownWikiDocument,
    characters: readonly CharacterIdentity[],
): Set<string> {
    if (event.type !== 'event' || characters.length === 0) return new Set()
    const linkTargets = new Set(event.links.map(normalizedLinkTarget))
    const body = normalized(event.content)
    const witnesses = new Set<string>()
    for (const character of characters) {
        const matched = character.exactNames.some((name) => linkTargets.has(name))
            || character.bodyMatchNames.some((name) => body.includes(name))
        if (matched) witnesses.add(character.id)
    }
    return witnesses
}

/**
 * Checks whether an event is visible to at least one character in the requested
 * strict perspective set. Events with no identified character witnesses are
 * treated as shared/ambient narrative context and remain visible.
 */
export function isEventVisibleToPerspective(
    event: MarkdownWikiDocument,
    characters: readonly CharacterIdentity[],
    perspectiveCharacterIds: ReadonlySet<string>,
): boolean {
    if (event.type !== 'event' || perspectiveCharacterIds.size === 0) return true
    const witnesses = eventWitnessCharacterIds(event, characters)
    if (witnesses.size === 0) return true
    for (const id of perspectiveCharacterIds) {
        if (witnesses.has(id)) return true
    }
    return false
}

/**
 * Produces a concise `[Perspective boundary: ...]` label for an event when
 * there are identified witnesses AND at least one active/queried character who
 * was absent from the event. Returns `undefined` when all active characters
 * witnessed the event or when witness boundaries cannot be determined.
 */
export function formatEventPerspectiveBoundary(
    event: MarkdownWikiDocument,
    characters: readonly CharacterIdentity[],
    activeCharacterIds: ReadonlySet<string>,
): string | undefined {
    if (event.type !== 'event' || characters.length < 2 || activeCharacterIds.size === 0) {
        return undefined
    }
    const witnesses = eventWitnessCharacterIds(event, characters)
    if (witnesses.size === 0) return undefined
    const byId = new Map(characters.map((character) => [character.id, character.title]))
    const absentNames: string[] = []
    for (const id of activeCharacterIds) {
        if (!witnesses.has(id)) {
            const title = byId.get(id)
            if (title) absentNames.push(title)
        }
    }
    if (absentNames.length === 0) return undefined
    const witnessNames = [...witnesses]
        .map((id) => byId.get(id))
        .filter((title): title is string => Boolean(title))
        .slice(0, MAX_LISTED_NAMES)
    if (witnessNames.length === 0) return undefined
    const absentListed = absentNames.slice(0, MAX_LISTED_NAMES)
    return `[Perspective boundary: witnessed by ${witnessNames.join(', ')}; absent (${absentListed.join(', ')}) do not know these details unless told later]`
}
