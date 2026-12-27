import {
    parseSingleJsonObject,
    parseSingleJsonObjectMatching,
} from '../../../../packages/risubard-core/src/modelOutput'
import englishContract from '../skills/bardwiki-memory-writer/references/english-contract.md?raw'
import { normalizeWikiWritingLanguage, wikiWritingHeadings, type WikiWritingLanguage } from '../wikiWritingLanguage'
import { normalizeCanonicalSectionHeading } from './markdownSectionPatch'
import {
    normalizeMemoryRetrievalKeywords,
    STORY_TIME_UNITS,
    type CharacterKnowledgeStance,
    type SemanticTemporalHint,
    type StoryTimeUnit,
} from '../../../../packages/risubard-core/src/memoryMetadata'

const itemString = { type: 'string', minLength: 1, maxLength: 500 }
const canonicalTypes = [
    'character',
    'location',
    'scene',
    'faction',
    'creature',
    'item',
    'concept',
    'other',
] as const

export const memoryWriterDraftSchema = JSON.stringify({
    type: 'object',
    additionalProperties: false,
    required: [
        'title',
        'establishedEvents',
        'stateChanges',
        'characterKnowledge',
        'persistentFacts',
        'openContinuity',
        'canonicalUpdateCandidates',
        'keywords',
        'temporalHint',
    ],
    properties: {
        title: { type: 'string', minLength: 1, maxLength: 160 },
        keywords: { type: 'array', maxItems: 24, items: { type: 'string', minLength: 1, maxLength: 80 } },
        temporalHint: {
            type: 'object', additionalProperties: false,
            required: ['elapsedDays', 'evidence', 'timeline', 'flashbackAmount', 'flashbackUnit', 'calendar'],
            properties: {
                elapsedDays: { type: ['integer', 'null'], minimum: 0 },
                evidence: { type: 'string', maxLength: 240 },
                timeline: { type: 'string', enum: ['present', 'flashback'] },
                flashbackAmount: { type: ['integer', 'null'], minimum: 0 },
                flashbackUnit: { type: 'string', enum: ['day', 'month', 'year'] },
                calendar: { type: 'string', maxLength: 120 },
            },
        },
        establishedEvents: {
            type: 'array',
            maxItems: 12,
            items: itemString,
        },
        stateChanges: {
            type: 'array',
            maxItems: 12,
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['subject', 'attribute', 'before', 'after'],
                properties: {
                    subject: itemString,
                    attribute: { type: 'string', minLength: 1, maxLength: 80 },
                    before: { ...itemString, type: ['string', 'null'] },
                    after: itemString,
                },
            },
        },
        characterKnowledge: {
            type: 'array',
            maxItems: 12,
            items: {
                type: 'object',
                additionalProperties: false,
                required: ['character', 'topic', 'fact', 'stance', 'gap'],
                properties: {
                    character: itemString,
                    topic: { type: ['string', 'null'], minLength: 1, maxLength: 80 },
                    fact: itemString,
                    stance: {
                        type: 'string', enum: ['knows', 'believes', 'suspects', 'unaware', 'hidden_from'],
                    },
                    gap: { ...itemString, type: ['string', 'null'] },
                },
            },
        },
        persistentFacts: {
            type: 'array',
            maxItems: 12,
            items: itemString,
        },
        openContinuity: {
            type: 'array',
            maxItems: 12,
            items: itemString,
        },
        canonicalUpdateCandidates: {
            type: 'array',
            items: {
                type: 'object',
                additionalProperties: false,
                required: [
                    'type', 'title', 'reason', 'action',
                    'targetDocumentId', 'confidence', 'keywords',
                ],
                properties: {
                    type: { type: 'string', enum: canonicalTypes },
                    title: itemString,
                    aliases: {
                        type: 'array',
                        maxItems: 32,
                        items: { type: 'string', minLength: 1, maxLength: 160 },
                    },
                    keywords: { type: 'array', maxItems: 24, items: { type: 'string', minLength: 1, maxLength: 80 } },
                    reason: itemString,
                    action: {
                        type: 'string', enum: ['create', 'update'],
                    },
                    targetDocumentId: {
                        oneOf: [itemString, { type: 'null' }],
                    },
                    confidence: {
                        type: 'number', minimum: 0, maximum: 1,
                    },
                },
            },
        },
    },
})

const memoryWriterProperties = JSON.parse(memoryWriterDraftSchema).properties

/** Turns one analysis call may cover; a reboot batch stays at two. */
export const MEMORY_BATCH_MAX_TURNS = 4

export function buildRebootBatchDraftSchema(turnCount?: number): string {
    return JSON.stringify({
        type: 'object',
        additionalProperties: false,
        required: [
            'turns', 'stateChanges', 'characterKnowledge',
            'persistentFacts', 'openContinuity', 'canonicalUpdateCandidates',
        ],
        properties: {
            turns: {
                type: 'array',
                minItems: turnCount ?? 1,
                maxItems: turnCount ?? 2,
                items: {
                    type: 'object', additionalProperties: false,
                    required: [
                        'title', 'establishedEvents', 'keywords',
                        'temporalHint',
                    ],
                    properties: {
                        title: { type: 'string', minLength: 1, maxLength: 160 },
                        establishedEvents:
                            memoryWriterProperties.establishedEvents,
                        keywords: memoryWriterProperties.keywords,
                        temporalHint: memoryWriterProperties.temporalHint,
                    },
                },
            },
            stateChanges: memoryWriterProperties.stateChanges,
            characterKnowledge: memoryWriterProperties.characterKnowledge,
            persistentFacts: memoryWriterProperties.persistentFacts,
            openContinuity: memoryWriterProperties.openContinuity,
            canonicalUpdateCandidates:
                memoryWriterProperties.canonicalUpdateCandidates,
        },
    })
}

export const rebootBatchDraftSchema = buildRebootBatchDraftSchema()

export const CANONICAL_EDIT_MAX_ITEMS = 128

export function buildCanonicalBatchSchema(candidateCount?: number): string {
    if (candidateCount !== undefined
        && (!Number.isSafeInteger(candidateCount) || candidateCount < 1)) {
        throw new Error('Canonical batch schema candidate count is invalid')
    }
    return JSON.stringify({
        type: 'object',
        additionalProperties: false,
        required: ['documents'],
        properties: {
            documents: {
                type: 'array',
                ...(candidateCount === undefined ? {} : {
                    minItems: candidateCount,
                    maxItems: candidateCount,
                }),
                items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['candidateIndex', 'sections'],
                    properties: {
                        candidateIndex: {
                            type: 'integer',
                            minimum: 0,
                            ...(candidateCount === undefined ? {} : {
                                maximum: candidateCount - 1,
                            }),
                        },
                        sections: {
                            type: 'array', minItems: 0, maxItems: 24,
                            items: {
                                type: 'object',
                                additionalProperties: false,
                                required: ['heading', 'operation', 'content', 'add', 'replace', 'remove'],
                                properties: {
                                    heading: {
                                        type: 'string', maxLength: 160,
                                    },
                                    operation: {
                                        type: 'string', enum: ['upsert', 'delete', 'edit'],
                                    },
                                    content: { type: 'string' },
                                    add: {
                                        type: 'array', maxItems: CANONICAL_EDIT_MAX_ITEMS,
                                        items: { type: 'string', minLength: 1 },
                                    },
                                    replace: {
                                        type: 'array', maxItems: CANONICAL_EDIT_MAX_ITEMS,
                                        items: {
                                            type: 'object', additionalProperties: false,
                                            required: ['index', 'text'],
                                            properties: {
                                                index: { type: 'integer', minimum: 0 },
                                                text: { type: 'string', minLength: 1 },
                                            },
                                        },
                                    },
                                    remove: {
                                        type: 'array', maxItems: CANONICAL_EDIT_MAX_ITEMS,
                                        items: {
                                            type: 'object', additionalProperties: false,
                                            required: ['index', 'reason', 'mergedInto'],
                                            properties: {
                                                index: { type: 'integer', minimum: 0 },
                                                reason: { type: 'string', enum: ['superseded', 'merged', 'corrected', 'covered'] },
                                                mergedInto: { type: ['integer', 'null'], minimum: 0 },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
    })
}

export const canonicalBatchSchema = buildCanonicalBatchSchema()

export function buildCanonicalSingleSchema(): string {
    const batch = JSON.parse(buildCanonicalBatchSchema(1)) as {
        properties: {
            documents: { items: { properties: { sections: unknown } } }
        }
    }
    return JSON.stringify({
        type: 'object',
        additionalProperties: false,
        required: ['sections'],
        properties: {
            sections: batch.properties.documents.items.properties.sections,
        },
    })
}

export const canonicalSingleSchema = buildCanonicalSingleSchema()

export const memoryWriterSystemPrompt = englishContract.trim()

export function buildMemoryWriterSystemPrompt(_language: WikiWritingLanguage): string {
    return memoryWriterSystemPrompt
}

export type { CharacterKnowledgeStance }

const KNOWLEDGE_STANCES = new Set<CharacterKnowledgeStance>([
    'knows',
    'believes',
    'suspects',
    'unaware',
    'hidden_from',
])

export interface MemoryWriterDraft {
    schemaVersion: 1
    title: string
    keywords?: string[]
    temporalHint?: SemanticTemporalHint
    establishedEvents: string[]
    stateChanges: Array<{
        subject: string
        /** What changed: a condition, a location, one named possession. Older drafts lack it. */
        attribute?: string
        before: string | null
        after: string
    }>
    characterKnowledge: Array<{
        character: string
        /** Short stable topic label reused when a secret or belief changes later. Older drafts lack it. */
        topic?: string | null
        fact: string
        stance: CharacterKnowledgeStance
        /** Who lacks this or why the belief may be wrong; null when nobody relevant lacks it. Older drafts lack it. */
        gap?: string | null
    }>
    persistentFacts: string[]
    openContinuity: string[]
    canonicalUpdateCandidates: Array<{
        type: typeof canonicalTypes[number]
        title: string
        aliases: string[]
        keywords?: string[]
        reason: string
        action: 'create' | 'update'
        targetDocumentId: string | null
        confidence: number
    }>
}

/**
 * Unit edits address the numbered units of an existing section. Units that
 * are not mentioned stay as they are; removing one needs a reason.
 */
export interface CanonicalUnitEdits {
    add: string[]
    replace: Array<{ index: number; text: string }>
    remove: Array<{ index: number; reason: 'superseded' | 'merged' | 'corrected' | 'covered'; mergedInto: number | null }>
}

export interface CanonicalSectionPatch {
    heading: string
    operation: 'upsert' | 'delete' | 'edit'
    content: string
    edits?: CanonicalUnitEdits
}

export interface CanonicalBatch {
    schemaVersion: 1
    documents: Array<{
        candidateIndex: number
        sections: CanonicalSectionPatch[]
    }>
}

export interface RebootBatchDraft extends Omit<
    MemoryWriterDraft,
    'title' | 'establishedEvents'
> {
    turns: Array<{
        assistantMessageId: string
        title: string
        establishedEvents: string[]
        keywords?: string[]
        temporalHint?: SemanticTemporalHint
    }>
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function withoutModelSchemaVersion(
    value: Record<string, unknown>
): Record<string, unknown> {
    const { schemaVersion: _schemaVersion, ...modelFields } = value
    return modelFields
}

function exactKeys(
    value: Record<string, unknown>,
    keys: readonly string[],
    label: string
): void {
    const expected = new Set(keys)
    for (const key of Object.keys(value)) {
        if (!expected.has(key)) throw new Error(`Unexpected ${label} field: ${key}`)
    }
    for (const key of keys) {
        if (!Object.prototype.hasOwnProperty.call(value, key)) {
            throw new Error(`Missing ${label} field: ${key}`)
        }
    }
}

function text(value: unknown, label: string, maximum = 500): string {
    if (typeof value !== 'string') throw new Error(`${label} must be a string`)
    const normalized = value.trim()
        .replace(/[\r\n\u0000]+/g, ' ')
        .replace(/\s{2,}/g, ' ')
    if (normalized.length < 1 || normalized.length > maximum) {
        throw new Error(`${label} must contain 1-${maximum} characters`)
    }
    return normalized
}

function boundedArray(
    value: unknown,
    label: string,
    maximum = Number.MAX_SAFE_INTEGER
): unknown[] {
    if (!Array.isArray(value) || value.length > maximum) {
        throw new Error(`${label} must be an array of at most ${maximum} items`)
    }
    return value
}

/**
 * The time hint is best-effort metadata, so a bad value degrades to "unknown time"
 * instead of failing the whole turn. A continuing scene often has no quotable time
 * cue, and the provider schema cannot require evidence only when elapsedDays is set.
 */
export function parseTemporalHint(value: unknown): SemanticTemporalHint | undefined {
    if (!isRecord(value)) return undefined
    const nonNegative = (amount: unknown) =>
        Number.isSafeInteger(amount) && (amount as number) >= 0 ? amount as number : null
    const evidence = typeof value.evidence === 'string'
        ? value.evidence.trim().slice(0, 240) : ''
    const elapsedDays = evidence ? nonNegative(value.elapsedDays) : null
    // Drafts saved before flashbacks and in-story dates carry only the first two fields.
    const extended = ['timeline', 'flashbackAmount', 'flashbackUnit', 'calendar']
    if (!extended.some((key) => Object.hasOwn(value, key))) return { elapsedDays, evidence }
    return {
        elapsedDays,
        evidence,
        timeline: value.timeline === 'flashback' ? 'flashback' : 'present',
        flashbackAmount: nonNegative(value.flashbackAmount),
        flashbackUnit: STORY_TIME_UNITS.includes(value.flashbackUnit as StoryTimeUnit)
            ? value.flashbackUnit as StoryTimeUnit : 'day',
        calendar: typeof value.calendar === 'string' ? value.calendar.trim().slice(0, 120) : '',
    }
}

export function parseMemoryWriterDraftObject(raw: unknown): MemoryWriterDraft {
    if (!isRecord(raw)) throw new Error('Memory draft must be an object')
    const parsed: Record<string, unknown> = {
        keywords: undefined,
        temporalHint: undefined,
        ...withoutModelSchemaVersion(raw),
    }
    exactKeys(parsed, [
        'title',
        'establishedEvents',
        'stateChanges',
        'characterKnowledge',
        'persistentFacts',
        'openContinuity',
        'canonicalUpdateCandidates',
        'keywords',
        'temporalHint',
    ], 'memory draft')
    const keywords = parsed.keywords === undefined ? undefined : normalizeMemoryRetrievalKeywords(parsed.keywords)
    const temporalHint = parseTemporalHint(parsed.temporalHint)
    const strings = (value: unknown, label: string) => boundedArray(
        value,
        label,
        12
    ).map((item, index) => text(item, `${label}[${index}]`))
    const establishedEvents = strings(
        parsed.establishedEvents,
        'establishedEvents'
    )
    const stateChanges = boundedArray(parsed.stateChanges, 'stateChanges', 12)
        .map((item, index) => {
            if (!isRecord(item)) throw new Error(`stateChanges[${index}] must be an object`)
            // attribute arrived later; drafts without it stay valid.
            exactKeys(item, Object.prototype.hasOwnProperty.call(item, 'attribute')
                ? ['subject', 'attribute', 'before', 'after']
                : ['subject', 'before', 'after'], `stateChanges[${index}]`)
            const attribute = typeof item.attribute === 'string'
                ? item.attribute.replace(/\s+/gu, ' ').trim().slice(0, 80)
                : ''
            return {
                subject: text(item.subject, `stateChanges[${index}].subject`),
                ...(attribute ? { attribute } : {}),
                before: item.before === null
                    ? null
                    : text(item.before, `stateChanges[${index}].before`),
                after: text(item.after, `stateChanges[${index}].after`),
            }
        })
    const characterKnowledge = boundedArray(
        parsed.characterKnowledge,
        'characterKnowledge',
        12
    ).map((item, index) => {
        if (!isRecord(item)) throw new Error(`characterKnowledge[${index}] must be an object`)
        // gap and topic arrived later; drafts without them stay valid.
        const hasGap = Object.prototype.hasOwnProperty.call(item, 'gap')
        const hasTopic = Object.prototype.hasOwnProperty.call(item, 'topic')
        const allowedKeys = [
            'character',
            ...(hasTopic ? ['topic'] : []),
            'fact',
            'stance',
            ...(hasGap ? ['gap'] : []),
        ]
        exactKeys(item, allowedKeys, `characterKnowledge[${index}]`)
        if (typeof item.stance !== 'string' || !KNOWLEDGE_STANCES.has(item.stance as CharacterKnowledgeStance)) {
            throw new Error(`characterKnowledge[${index}].stance is invalid`)
        }
        const topic = typeof item.topic === 'string'
            ? item.topic.replace(/\s+/gu, ' ').trim().slice(0, 80)
            : null
        const gap = typeof item.gap === 'string' ? item.gap.trim().slice(0, 500) : null
        return {
            character: text(item.character, `characterKnowledge[${index}].character`),
            ...(hasTopic ? { topic: topic || null } : {}),
            fact: text(item.fact, `characterKnowledge[${index}].fact`),
            stance: item.stance as CharacterKnowledgeStance,
            ...(hasGap ? { gap: gap || null } : {}),
        }
    })
    const persistentFacts = strings(parsed.persistentFacts, 'persistentFacts')
    const openContinuity = strings(parsed.openContinuity, 'openContinuity')
    const canonicalUpdateCandidates = boundedArray(
        parsed.canonicalUpdateCandidates,
        'canonicalUpdateCandidates'
    ).map((item, index) => {
        if (!isRecord(item)) throw new Error(`canonicalUpdateCandidates[${index}] must be an object`)
        const candidateWithAction = !Object.prototype.hasOwnProperty.call(item, 'action')
            && Object.prototype.hasOwnProperty.call(item, 'operation')
            ? { ...item, action: item.operation }
            : item
        if (candidateWithAction !== item) delete candidateWithAction.operation
        const candidate = Object.prototype.hasOwnProperty.call(
            candidateWithAction, 'aliases'
        ) ? candidateWithAction : { ...candidateWithAction, aliases: [] }
        exactKeys({ keywords: undefined, ...candidate }, [
            'type', 'title', 'aliases', 'reason', 'action',
            'targetDocumentId', 'confidence', 'keywords',
        ], `canonicalUpdateCandidates[${index}]`)
        if (!canonicalTypes.includes(candidate.type as typeof canonicalTypes[number])) {
            throw new Error(`canonicalUpdateCandidates[${index}].type is invalid`)
        }
        if (candidate.action !== 'create' && candidate.action !== 'update') {
            throw new Error(`canonicalUpdateCandidates[${index}].action is invalid`)
        }
        const targetDocumentId = candidate.targetDocumentId === null
            ? null
            : text(
                candidate.targetDocumentId,
                `canonicalUpdateCandidates[${index}].targetDocumentId`
            )
        if ((candidate.action === 'create' && targetDocumentId !== null)
            || (candidate.action === 'update' && targetDocumentId === null)) {
            throw new Error(
                `canonicalUpdateCandidates[${index}].targetDocumentId does not match action`
            )
        }
        if (typeof candidate.confidence !== 'number'
            || !Number.isFinite(candidate.confidence)
            || candidate.confidence < 0
            || candidate.confidence > 1) {
            throw new Error(`canonicalUpdateCandidates[${index}].confidence is invalid`)
        }
        const aliases: string[] = []
        const aliasKeys = new Set<string>()
        for (const [aliasIndex, alias] of boundedArray(
            candidate.aliases,
            `canonicalUpdateCandidates[${index}].aliases`,
            32
        ).entries()) {
            const normalized = text(
                alias,
                `canonicalUpdateCandidates[${index}].aliases[${aliasIndex}]`,
                160
            )
            const key = normalized.normalize('NFKC').toLocaleLowerCase()
            if (!aliasKeys.has(key)) {
                aliasKeys.add(key)
                aliases.push(normalized)
            }
        }
        return {
            type: candidate.type as typeof canonicalTypes[number],
            title: text(candidate.title, `canonicalUpdateCandidates[${index}].title`),
            aliases,
            reason: text(candidate.reason, `canonicalUpdateCandidates[${index}].reason`),
            action: candidate.action as 'create' | 'update',
            targetDocumentId,
            confidence: candidate.confidence,
            ...(candidate.keywords === undefined ? {} : {
                keywords: normalizeMemoryRetrievalKeywords(candidate.keywords),
            }),
        }
    })
    return {
        schemaVersion: 1,
        title: text(parsed.title, 'title', 160),
        establishedEvents,
        stateChanges,
        characterKnowledge,
        persistentFacts,
        openContinuity,
        canonicalUpdateCandidates,
        ...(keywords ? { keywords } : {}),
        ...(temporalHint ? { temporalHint } : {}),
    }
}

export function parseMemoryWriterDraft(output: string): MemoryWriterDraft {
    return parseMemoryWriterDraftObject(parseSingleJsonObject(output))
}

export function parseRebootBatchDraft(
    output: string,
    expectedAssistantMessageIds: readonly string[]
): RebootBatchDraft {
    const raw = parseSingleJsonObject(output)
    if (!isRecord(raw)) throw new Error('Reboot batch draft must be an object')
    const parsed = withoutModelSchemaVersion(raw)
    exactKeys(parsed, [
        'turns', 'stateChanges', 'characterKnowledge',
        'persistentFacts', 'openContinuity', 'canonicalUpdateCandidates',
    ], 'reboot batch draft')
    if (expectedAssistantMessageIds.length < 1
        || expectedAssistantMessageIds.length > MEMORY_BATCH_MAX_TURNS) {
        throw new Error(`Reboot batch requires one to ${MEMORY_BATCH_MAX_TURNS} assistant IDs`)
    }
    const rawTurns = boundedArray(parsed.turns, 'reboot batch turns', MEMORY_BATCH_MAX_TURNS)
    if (rawTurns.length !== expectedAssistantMessageIds.length) {
        throw new Error('Reboot batch turn count does not match assistant IDs')
    }
    const legacyAssistantMessageIds: Array<string | undefined> = []
    const turns = rawTurns.map((item, index) => {
        if (!isRecord(item)) {
            throw new Error(`reboot batch turns[${index}] must be an object`)
        }
        const hasLegacyAssistantMessageId = Object.prototype.hasOwnProperty.call(
            item,
            'assistantMessageId'
        )
        const turn: Record<string, unknown> = { keywords: undefined, temporalHint: undefined, ...item }
        exactKeys(turn, [
            ...(hasLegacyAssistantMessageId ? ['assistantMessageId'] : []),
            'title',
            'establishedEvents',
            'keywords',
            'temporalHint',
        ], `reboot batch turns[${index}]`)
        legacyAssistantMessageIds[index] = undefined
        if (hasLegacyAssistantMessageId) {
            legacyAssistantMessageIds[index] = text(
                item.assistantMessageId,
                `reboot batch turns[${index}].assistantMessageId`,
                1_024
            )
        }
        const turnTemporalHint = parseTemporalHint(turn.temporalHint)
        return {
            assistantMessageId: expectedAssistantMessageIds[index],
            title: text(turn.title, `reboot batch turns[${index}].title`, 160),
            establishedEvents: boundedArray(
                turn.establishedEvents,
                `reboot batch turns[${index}].establishedEvents`,
            12
            ).map((event, eventIndex) => text(
                event,
                `reboot batch turns[${index}].establishedEvents[${eventIndex}]`
            )),
            ...(turn.keywords === undefined ? {} : {
                keywords: normalizeMemoryRetrievalKeywords(turn.keywords),
            }),
            ...(turnTemporalHint ? {
                temporalHint: turnTemporalHint,
            } : {}),
        }
    })
    const expectedIdSet = new Set(expectedAssistantMessageIds)
    const legacyIdsAreTrusted = legacyAssistantMessageIds.length
        === expectedAssistantMessageIds.length
        && legacyAssistantMessageIds.every((id) =>
            id !== undefined && expectedIdSet.has(id)
        )
    if (legacyIdsAreTrusted && legacyAssistantMessageIds.some(
        (id, index) => id !== expectedAssistantMessageIds[index]
    )) {
        throw new Error('Reboot batch assistant order does not match input')
    }
    const aggregate = parseMemoryWriterDraftObject({
        title: turns.map((turn) => turn.title).join(' · ').slice(0, 160),
        establishedEvents: turns.flatMap((turn) => turn.establishedEvents)
            .slice(0, 12),
        stateChanges: parsed.stateChanges,
        characterKnowledge: parsed.characterKnowledge,
        persistentFacts: parsed.persistentFacts,
        openContinuity: parsed.openContinuity,
        canonicalUpdateCandidates: parsed.canonicalUpdateCandidates,
    })
    const { title: _title, establishedEvents: _events, ...shared } = aggregate
    return { ...shared, turns }
}

export function rebootBatchToMemoryDraft(
    draft: RebootBatchDraft
): MemoryWriterDraft {
    const { turns, ...shared } = draft
    return {
        ...shared,
        title: turns.map((turn) => turn.title).join(' · ').slice(0, 160),
        establishedEvents: turns.flatMap((turn) =>
            turn.establishedEvents
        ).slice(0, 12),
    }
}

function parseCanonicalUnitEdits(section: Record<string, unknown>, label: string): CanonicalUnitEdits {
    const add = boundedArray(section.add ?? [], `${label}.add`, CANONICAL_EDIT_MAX_ITEMS).map((text, index) => {
        if (typeof text !== 'string' || !text.trim()) throw new Error(`${label}.add[${index}] is invalid`)
        return text.trim()
    })
    const replace = boundedArray(section.replace ?? [], `${label}.replace`, CANONICAL_EDIT_MAX_ITEMS).map((item, index) => {
        if (!isRecord(item)) throw new Error(`${label}.replace[${index}] must be an object`)
        exactKeys(item, ['index', 'text'], `${label}.replace[${index}]`)
        if (!Number.isSafeInteger(item.index) || (item.index as number) < 0
            || typeof item.text !== 'string' || !item.text.trim()) {
            throw new Error(`${label}.replace[${index}] is invalid`)
        }
        return { index: item.index as number, text: item.text.trim() }
    })
    const remove = boundedArray(section.remove ?? [], `${label}.remove`, CANONICAL_EDIT_MAX_ITEMS).map((item, index) => {
        if (!isRecord(item)) throw new Error(`${label}.remove[${index}] must be an object`)
        exactKeys(item, ['index', 'reason', 'mergedInto'], `${label}.remove[${index}]`)
        if (!Number.isSafeInteger(item.index) || (item.index as number) < 0
            || !['superseded', 'merged', 'corrected', 'covered'].includes(item.reason as string)
            || (item.mergedInto !== null && (!Number.isSafeInteger(item.mergedInto) || (item.mergedInto as number) < 0))) {
            throw new Error(`${label}.remove[${index}] is invalid`)
        }
        return {
            index: item.index as number,
            reason: item.reason as CanonicalUnitEdits['remove'][number]['reason'],
            mergedInto: item.mergedInto as number | null,
        }
    })
    return { add, replace, remove }
}

export function parseCanonicalBatchObject(
    raw: unknown,
    candidateCount: number
): CanonicalBatch {
    if (!isRecord(raw)) throw new Error('Canonical batch must be an object')
    const parsed = withoutModelSchemaVersion(raw)
    exactKeys(parsed, ['documents'], 'canonical batch')
    if (!Number.isSafeInteger(candidateCount)
        || candidateCount < 0) {
        throw new Error('Canonical batch candidate count is invalid')
    }
    const used = new Set<number>()
    const documents = boundedArray(
        parsed.documents,
        'canonical batch documents',
        candidateCount
    ).map((item, index) => {
        if (!isRecord(item)) {
            throw new Error(`canonical batch documents[${index}] must be an object`)
        }
        exactKeys(
            item,
            ['candidateIndex', 'sections'],
            `canonical batch documents[${index}]`
        )
        if (!Number.isSafeInteger(item.candidateIndex)
            || (item.candidateIndex as number) < 0
            || (item.candidateIndex as number) >= candidateCount
            || used.has(item.candidateIndex as number)) {
            throw new Error(
                `canonical batch documents[${index}].candidateIndex is invalid`
            )
        }
        const headings = new Set<string>()
        const sections = boundedArray(
            item.sections,
            `canonical batch documents[${index}].sections`,
            24
        ).map<CanonicalSectionPatch>((section, sectionIndex) => {
            if (!isRecord(section)) {
                throw new Error(
                    `canonical batch documents[${index}].sections[${sectionIndex}] must be an object`
                )
            }
            const label = `canonical batch documents[${index}].sections[${sectionIndex}]`
            // Older providers and prompts return only heading, operation and content.
            exactKeys(
                section,
                Object.hasOwn(section, 'add') || Object.hasOwn(section, 'replace') || Object.hasOwn(section, 'remove')
                    ? ['heading', 'operation', 'content', 'add', 'replace', 'remove']
                    : ['heading', 'operation', 'content'],
                label
            )
            if (typeof section.heading !== 'string'
                || section.heading.length > 160
                || /[\r\n]/u.test(section.heading)) {
                throw new Error(
                    `canonical batch documents[${index}].sections[${sectionIndex}].heading is invalid`
                )
            }
            const heading = section.heading.trim()
            const headingKey = normalizeCanonicalSectionHeading(heading)
            if (headings.has(headingKey)) {
                throw new Error(
                    `canonical batch documents[${index}].sections[${sectionIndex}].heading is duplicated`
                )
            }
            headings.add(headingKey)
            const operation = section.operation
            if (operation !== 'upsert'
                && operation !== 'delete'
                && operation !== 'edit') {
                throw new Error(
                    `canonical batch documents[${index}].sections[${sectionIndex}].operation is invalid`
                )
            }
            if (typeof section.content !== 'string') {
                throw new Error(
                    `canonical batch documents[${index}].sections[${sectionIndex}].content is invalid`
                )
            }
            const content = section.content.trim()
            if ((operation === 'upsert' && content.length === 0)
                || (operation === 'delete' && content.length > 0)
                || (operation === 'edit' && heading.length === 0)) {
                throw new Error(
                    `canonical batch documents[${index}].sections[${sectionIndex}].content does not match operation`
                )
            }
            if (operation !== 'edit') return { heading, operation, content }
            const edits = parseCanonicalUnitEdits(section, label)
            // An edit that carries only a body is a whole-section rewrite; the
            // program's preservation check still applies to it.
            if (content && edits.add.length + edits.replace.length + edits.remove.length === 0) {
                return { heading, operation: 'upsert', content }
            }
            return { heading, operation, content: '', edits }
        })
        used.add(item.candidateIndex as number)
        return {
            candidateIndex: item.candidateIndex as number,
            sections,
        }
    })
    return { schemaVersion: 1, documents }
}

export function parseCanonicalBatch(
    output: string,
    candidateCount: number
): CanonicalBatch {
    const raw = parseSingleJsonObjectMatching(output, (candidate) =>
        Array.isArray(candidate.documents)
    )
    return parseCanonicalBatchObject(raw, candidateCount)
}

// Only isolate content failures after the entire envelope has unambiguous routing.
// Each surviving entry still goes through the same strict parser as a full batch.
export function parseCanonicalBatchIsolatedObject(
    value: unknown,
    candidateCount: number
): CanonicalBatch & {
    failures: Array<{ candidateIndex: number; error: Error }>
} {
    if (!isRecord(value)) throw new Error('Canonical batch must be an object')
    const raw = withoutModelSchemaVersion(value)
    exactKeys(raw, ['documents'], 'canonical batch')
    const items = boundedArray(raw.documents, 'canonical batch documents', candidateCount)
    parseCanonicalBatchObject({ documents: items.map((item) => ({
        candidateIndex: isRecord(item) ? item.candidateIndex : undefined,
        sections: [],
    })) }, candidateCount)
    const documents: CanonicalBatch['documents'] = []
    const failures: Array<{ candidateIndex: number; error: Error }> = []
    const seen = new Set<number>()
    for (const item of items) {
        const candidateIndex = (item as { candidateIndex: number }).candidateIndex
        seen.add(candidateIndex)
        try {
            documents.push(parseCanonicalBatchObject({ documents: [item] }, candidateCount).documents[0])
        }
        catch (error) {
            failures.push({ candidateIndex, error: error instanceof Error ? error : new Error('Invalid canonical document') })
        }
    }
    for (let candidateIndex = 0; candidateIndex < candidateCount; candidateIndex++) {
        if (!seen.has(candidateIndex)) failures.push({ candidateIndex, error: new Error('Missing canonical target; return its complete changed sections.') })
    }
    return { schemaVersion: 1, documents, failures }
}

export function parseCanonicalBatchIsolated(output: string, candidateCount: number): CanonicalBatch & {
    failures: Array<{ candidateIndex: number; error: Error }>
} {
    const value = parseSingleJsonObjectMatching(output, (candidate) => Array.isArray(candidate.documents))
    return parseCanonicalBatchIsolatedObject(value, candidateCount)
}

export function parseCanonicalSingle(output: string): CanonicalBatch['documents'][number] {
    const parsed = parseSingleJsonObjectMatching(output, (candidate) =>
        Array.isArray(candidate.sections)
    )
    if (!isRecord(parsed)) throw new Error('Canonical single result must be an object')
    exactKeys(parsed, ['sections'], 'canonical single result')
    return parseCanonicalBatchObject({
        documents: [{ candidateIndex: 0, sections: parsed.sections }],
    }, 1).documents[0]
}

/**
 * Knowledge that canon may record: what someone lacks or gets wrong. A fact a character merely
 * witnessed is already in the event document, and copying it into canon grew a diary every turn.
 */
export function knowledgeGaps(draft: Pick<MemoryWriterDraft, 'characterKnowledge'>): MemoryWriterDraft['characterKnowledge'] {
    return draft.characterKnowledge.filter((item) =>
        item.stance === 'hidden_from'
        || item.stance === 'unaware'
        || item.stance === 'suspects'
        || (typeof item.gap === 'string' && item.gap.length > 0))
}

export function hasMemoryWriterContent(draft: MemoryWriterDraft): boolean {
    return draft.establishedEvents.length + draft.stateChanges.length
        + draft.characterKnowledge.length + draft.persistentFacts.length
        + draft.openContinuity.length > 0
}

export function serializeMemoryWriterDraft(draft: MemoryWriterDraft, language: WikiWritingLanguage = 'ko'): string {
    const normalizedLanguage = normalizeWikiWritingLanguage(language)
    const headings = wikiWritingHeadings[normalizedLanguage]
    const lines = [`## ${draft.title}`]
    if (draft.establishedEvents.length > 0) {
        lines.push('', `### ${headings.summary}`, '')
        lines.push(...draft.establishedEvents.map((item) =>
            item.startsWith('- ') ? item : `- ${item}`
        ))
    }
    // The change ledger reads these lines back per character at recall time.
    const changes = draft.stateChanges.map(formatStateChangeLine)
        .filter((line): line is string => line !== undefined)
    if (changes.length > 0 && draft.establishedEvents.length > 0) {
        lines.push('', `### ${headings.changes}`, '', ...changes)
    }
    // The epistemic ledger folds only asymmetric boundaries, secrets, beliefs,
    // suspicions, or explicit topic revelations back at recall time.
    const boundaries = draft.characterKnowledge
        .map((entry) => formatKnowledgeBoundaryLine(entry, normalizedLanguage))
        .filter((line): line is string => line !== undefined)
    if (boundaries.length > 0 && draft.establishedEvents.length > 0) {
        lines.push('', `### ${headings.knowledge}`, '', ...boundaries)
    }
    return lines.join('\n')
}

function ledgerText(value: string): string {
    return value.replace(/\s+/gu, ' ').trim()
}

const KNOWLEDGE_STANCE_LABELS: Record<WikiWritingLanguage, Record<CharacterKnowledgeStance, string>> = {
    ko: { hidden_from: '은폐', unaware: '모름', suspects: '추측', believes: '오해', knows: '인지' },
    en: { hidden_from: 'hidden', unaware: 'unaware', suspects: 'suspects', believes: 'believes', knows: 'knows' },
    ja: { hidden_from: '隠蔽', unaware: '不知', suspects: '推測', believes: '誤認', knows: '認知' },
    'zh-Hans': { hidden_from: '隐瞒', unaware: '不知', suspects: '怀疑', believes: '误信', knows: '知晓' },
    'zh-Hant': { hidden_from: '隱瞞', unaware: '不知', suspects: '懷疑', believes: '誤信', knows: '知曉' },
}

/**
 * `- character / topic [stance]: detail` or `- character [stance]: detail`.
 * Plain `knows` entries with neither topic nor gap are omitted so routine
 * events stay uncluttered.
 */
export function formatKnowledgeBoundaryLine(
    entry: MemoryWriterDraft['characterKnowledge'][number],
    language: WikiWritingLanguage = 'ko',
): string | undefined {
    const hasTopic = typeof entry.topic === 'string' && ledgerText(entry.topic).length > 0
    const hasGap = typeof entry.gap === 'string' && ledgerText(entry.gap).length > 0
    if ((entry.stance === 'knows' || entry.stance === 'believes') && !hasTopic && !hasGap) return undefined
    const character = ledgerText(entry.character).replace(/[/:[\]]/gu, ' ').replace(/\s+/gu, ' ').trim()
    const fact = ledgerText(entry.fact)
    if (!character || !fact) return undefined
    const topic = hasTopic
        ? ledgerText(entry.topic!).replace(/[:[\]]/gu, ' ').replace(/\s+/gu, ' ').trim()
        : ''
    const gap = hasGap ? ledgerText(entry.gap!) : ''
    const detail = gap && !fact.includes(gap) ? `${fact} (${gap})` : fact
    const label = KNOWLEDGE_STANCE_LABELS[normalizeWikiWritingLanguage(language)][entry.stance]
    return topic
        ? `- ${character} / ${topic} [${label}]: ${detail}`
        : `- ${character} [${label}]: ${detail}`
}

/** `- subject / attribute: after`, or `- subject: after` without an attribute. */
export function formatStateChangeLine(change: MemoryWriterDraft['stateChanges'][number]): string | undefined {
    const subject = ledgerText(change.subject).replace(/[/:]/gu, ' ').replace(/\s+/gu, ' ').trim()
    const after = ledgerText(change.after)
    if (!subject || !after) return undefined
    const attribute = change.attribute
        ? ledgerText(change.attribute).replace(/:/gu, ' ').replace(/\s+/gu, ' ').trim()
        : ''
    return attribute ? `- ${subject} / ${attribute}: ${after}` : `- ${subject}: ${after}`
}
