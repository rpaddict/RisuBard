import { chunkWikiDocument, type WikiEmbeddingCatalog } from '../../src/ts/risubard/wikiEmbeddingChunks'
import * as nodeFs from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import { basename, isAbsolute, join, relative, resolve } from 'node:path'
import { resolveMemoryWorkspace } from './risubard-memory-workspace'
import { inquireMarkdownDocuments } from './risubard-markdown-inquiry'
import { matchesWikiSearch } from '../../src/ts/risubard/wikiSearch'
import { storySection } from '../../src/ts/risubard/storySoFar'
import { detectWikiWritingLanguage, isWikiHeadingLabel, localizeWikiHeadings, normalizeWikiWritingLanguage, wikiHeadingLabelsPattern, wikiWritingHeadings, wikiWritingLocales, type WikiWritingLanguage } from '../../src/ts/risubard/wikiWritingLanguage'
import {
    parseCanonicalTurnReceipt,
    type CanonicalTurnReceipt,
} from '../../src/ts/risubard/canonicalTurnReceipt'
import {
    normalizeMemoryRetrievalMetadata,
    type MemoryRetrievalMetadata,
    type MemoryStoryTime,
} from '../../packages/risubard-core/src/memoryMetadata'

import { normalizeWikiLinkKey } from '../../src/ts/risubard/wikiLink'

export { eventSequences, eventStoryOrders } from '../../packages/risubard-core/src/eventSequence'

export interface MarkdownWikiDocument {
    id: string
    type: MarkdownWikiDocumentType
    status: 'active' | 'superseded' | 'retracted'
    supersededBy?: string
    title: string
    aliases: string[]
    relativePath: string
    sourceMessageIds: string[]
    updated: string
    content: string
    links: string[]
    created?: string
    /** Story order of an event, assigned once when it is first saved. */
    sequence?: number
    /** Fractional chronological rank when a historical event is backfilled between existing events. */
    storyOrder?: number
    authoring?: 'automatic' | 'ai-assisted' | 'manual'
    contextMode: MarkdownWikiContextMode
    /** Optional importance score 0-9 (0-1 none, 2-3 D, 4-5 C, 6 B, 7 A, 8 S, 9 EX). */
    grade?: number
    gradeBy?: 'user' | 'ai'
    contentHash: string
    reviewStatus?: 'unreviewed' | 'reviewed'
    reviewBaseContent?: string
    retrievalMetadata?: MemoryRetrievalMetadata
}

export type MarkdownWikiContextMode = 'always' | 'auto' | 'never'

function isGradeScore(value: unknown): value is number {
    return typeof value === 'number' && Number.isInteger(value)
        && value >= 0 && value <= 9
}

export type MarkdownWikiDocumentType = 'event' | 'character' | 'location'
    | 'scene' | 'faction' | 'creature' | 'item' | 'concept' | 'other'
export type CanonicalMarkdownWikiDocumentType = Exclude<
    MarkdownWikiDocumentType,
    'event'
>

export interface MarkdownWikiView {
    mode: 'markdown'
    wikiPath: string
    documents: MarkdownWikiDocument[]
    health: MarkdownWikiHealth
}

export interface MarkdownWikiHealth {
    danglingLinks: Array<{ sourceId: string; target: string }>
    unlinkedDocumentIds: string[]
    duplicatePassages: Array<{ documentIds: [string, string] }>
}

interface RebootRecoveryManifest {
    version: 1
    created: string
    sourceMessageIds: string[]
    eventSourceGroups: string[][]
    documents: Array<{
        id: string
        type: CanonicalMarkdownWikiDocumentType
        relativePath: string
    }>
    receipt?: CanonicalTurnReceipt
}

export interface MarkdownWikiWorkspace {
    directory: string
    eventsDirectory: string
    charactersDirectory: string
    locationsDirectory: string
    historyDirectory: string
    trashDirectory: string
    snapshotsDirectory: string
    recoveryDirectory: string
    reviewDirectory: string
    sceneFile: string
    indexFile: string
}

type WikiFileSystem = Pick<
    typeof nodeFs,
    'lstat' | 'mkdir' | 'readFile' | 'readdir' | 'realpath' | 'rename'
    | 'rm' | 'writeFile'
>

function required(value: string, label: string): string {
    if (typeof value !== 'string' || value.trim().length === 0) {
        throw new Error(`${label} must not be empty`)
    }
    return value
}

function normalizeAliases(
    values: readonly string[] | undefined,
    title: string
): string[] {
    if (values === undefined) return []
    if (!Array.isArray(values) || values.length > 32) {
        throw new Error('Wiki aliases must contain at most 32 items')
    }
    const titleKey = title.normalize('NFKC').toLocaleLowerCase()
    const seen = new Set<string>()
    const aliases: string[] = []
    for (const value of values) {
        if (typeof value !== 'string') {
            throw new Error('Wiki alias must be a string')
        }
        const alias = value.trim()
        if (alias.length === 0 || alias.length > 160) {
            throw new Error('Wiki alias must contain 1-160 characters')
        }
        const key = alias.normalize('NFKC').toLocaleLowerCase()
        if (key === titleKey || seen.has(key)) continue
        seen.add(key)
        aliases.push(alias)
    }
    return aliases
}

function aliasesForSave(input: {
    aliases?: readonly string[]
    title: string
    existing?: Pick<MarkdownWikiDocument, 'title' | 'aliases'>
}): string[] {
    const values = input.aliases === undefined
        ? [...(input.existing?.aliases ?? [])]
        : [...input.aliases]
    if (input.existing
        && input.existing.title.normalize('NFKC').toLocaleLowerCase()
            !== input.title.normalize('NFKC').toLocaleLowerCase()) {
        values.push(input.existing.title)
    }
    return normalizeAliases(values, input.title)
}

function yamlString(value: string): string {
    return JSON.stringify(value)
}

function stableId(sourceMessageIds: readonly string[]): string {
    return createHash('sha256')
        .update(JSON.stringify(sourceMessageIds))
        .digest('base64url')
        .slice(0, 24)
}

function isLegacyFirstMessageCheckpoint(
    sourceMessageIds: readonly string[]
): boolean {
    return /^first-message:.+:-?\d+$/.test(sourceMessageIds[0] ?? '')
}

function matchesRebootSourceMessageIds(
    checkpoint: readonly string[],
    requested: readonly string[]
): boolean {
    if (JSON.stringify(checkpoint) === JSON.stringify(requested)) return true
    return checkpoint.length === requested.length + 1
        && isLegacyFirstMessageCheckpoint(checkpoint)
        && JSON.stringify(checkpoint.slice(1)) === JSON.stringify(requested)
}

function readableStem(value: string): string {
    return value.normalize('NFKC')
        .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
        .trim()
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .slice(0, 64) || 'entry'
}

function normalizeMarkdown(value: string): { title: string; content: string } {
    let content = required(value, 'Markdown').trim()
        .replace(/^<Thoughts>[\s\S]*?<\/Thoughts>\s*/i, '')
        .replace(/^---\s*\r?\n[\s\S]*?\r?\n---\s*/i, '')
        .trim()
    if (content.length === 0) {
        throw new Error('Markdown memory must not be empty')
    }
    if (/^#\s+\S+/m.test(content)) {
        content = content.replace(/^(#{1,5})(?=\s)/gm, '$1#')
    }
    const heading = content.match(/^##\s+(.+)$/m)
    const title = (heading?.[1] ?? '서사 기록').trim().slice(0, 160)
    if (!heading) content = `## ${title}\n\n${content}`
    return { title, content }
}

function linksFrom(content: string): string[] {
    return [...content.matchAll(/\[\[([^\]\r\n]{1,240})\]\]/g)]
        .map((match) => match[1])
        .filter((value, index, all) => all.indexOf(value) === index)
        .slice(0, 32)
}

function appendKnownDocumentLinks(
    content: string,
    documents: readonly MarkdownWikiDocument[],
    selfId: string,
    writingLanguage: WikiWritingLanguage = 'ko'
): string {
    const existingTargets = new Set(linksFrom(content).map((value) =>
        value.split('|')[0]?.split('#')[0]?.normalize('NFKC')
            .toLocaleLowerCase().trim()
    ))
    const searchable = content.normalize('NFKC').toLocaleLowerCase()
    const related = documents.filter((document) => {
        const title = document.title.normalize('NFKC').toLocaleLowerCase().trim()
        return document.id !== selfId
            && document.status === 'active'
            && title.length > 1
            && !/[\[\]\r\n]/.test(document.title)
            && !existingTargets.has(title)
            && searchable.includes(title)
    }).sort((left, right) =>
        right.title.length - left.title.length
        || left.id.localeCompare(right.id)
    ).slice(0, Math.max(0, 32 - existingTargets.size))
    if (related.length === 0) return content
    const bullets = related.map((document) => `- [[${document.title}]]`)
        .join('\n')
    const heading = `### ${wikiWritingHeadings[normalizeWikiWritingLanguage(writingLanguage)].related}`
    const relatedHeading = new RegExp(
        `^###\\s+(?:${wikiHeadingLabelsPattern('related')})\\s*$`,
        'mi'
    )
    if (relatedHeading.test(content)) {
        return content.replace(relatedHeading, () => `${heading}\n\n${bullets}`)
    }
    return `${content}\n\n${heading}\n\n${bullets}`
}

function parseRebootRecoveryManifest(value: unknown): RebootRecoveryManifest {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('invalid manifest object')
    }
    const record = value as Record<string, unknown>
    const hasReceipt = record.receipt !== undefined
    const expectedKeys = [
        'version', 'created', 'sourceMessageIds', 'eventSourceGroups',
        'documents', ...(hasReceipt ? ['receipt'] : []),
    ]
    const canonicalTypes: readonly string[] = [
        'character', 'location', 'scene', 'faction', 'creature', 'item',
        'concept', 'other',
    ]
    if (Object.keys(record).length !== expectedKeys.length
        || !expectedKeys.every((key) => Object.hasOwn(record, key))
        || record.version !== 1
        || typeof record.created !== 'string'
        || !Array.isArray(record.sourceMessageIds)
        || !record.sourceMessageIds.every((id) => typeof id === 'string')
        || !Array.isArray(record.eventSourceGroups)
        || !record.eventSourceGroups.every((group) => Array.isArray(group)
            && group.every((id) => typeof id === 'string'))
        || !Array.isArray(record.documents)) {
        throw new Error('invalid manifest fields')
    }
    const documents = record.documents.map((value) => {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
            throw new Error('invalid manifest document')
        }
        const document = value as Record<string, unknown>
        if (Object.keys(document).length !== 3
            || typeof document.id !== 'string'
            || !canonicalTypes.includes(String(document.type))
            || typeof document.relativePath !== 'string'
            || isAbsolute(document.relativePath)
            || document.relativePath.split(/[\\/]/).includes('..')) {
            throw new Error('invalid manifest document')
        }
        return document as unknown as RebootRecoveryManifest['documents'][number]
    })
    return {
        version: 1,
        created: record.created,
        sourceMessageIds: record.sourceMessageIds as string[],
        eventSourceGroups: record.eventSourceGroups as string[][],
        documents,
        ...(hasReceipt ? {
            receipt: parseCanonicalTurnReceipt(record.receipt),
        } : {}),
    }
}

function removeCharacterEventLinksFromRelatedDocuments(
    content: string,
    documents: readonly MarkdownWikiDocument[]
): string {
    const eventTitles = new Set(documents
        .filter((document) => document.type === 'event')
        .map((document) => document.title.normalize('NFKC')
            .toLocaleLowerCase().trim()))
    if (eventTitles.size === 0) return content
    const relatedHeadingPattern = new RegExp(
        `^###\\s+(?:${wikiHeadingLabelsPattern('related')})\\s*$`,
        'i'
    )
    let inRelatedDocuments = false
    const filtered = content.split(/\r?\n/).filter((line) => {
        const heading = line.match(/^(#{1,6})\s+(.+?)\s*$/)
        if (heading) {
            if (heading[1].length <= 3) {
                inRelatedDocuments = heading[1].length === 3
                    && isWikiHeadingLabel('related', heading[2])
            }
            return true
        }
        if (!inRelatedDocuments) return true
        const bullet = line.match(/^\s*[-*+]\s+\[\[([^\]|#]+)(?:[^\]]*)\]\]\s*$/)
        if (!bullet) return true
        return !eventTitles.has(bullet[1].normalize('NFKC')
            .toLocaleLowerCase().trim())
    })
    const relatedHeading = filtered.findIndex((line) =>
        relatedHeadingPattern.test(line))
    if (relatedHeading >= 0) {
        const nextSection = filtered.findIndex((line, index) =>
            index > relatedHeading && /^#{1,3}\s+\S/.test(line))
        const sectionEnd = nextSection >= 0 ? nextSection : filtered.length
        if (filtered.slice(relatedHeading + 1, sectionEnd)
            .every((line) => line.trim().length === 0)) {
            filtered.splice(relatedHeading, sectionEnd - relatedHeading)
        }
    }
    return filtered.join('\n').trim()
}

function hashDocumentBytes(contents: string): string {
    return createHash('sha256').update(contents).digest('base64url')
}

function prepareDocument(
    document: Omit<MarkdownWikiDocument, 'contentHash' | 'aliases'> & {
        aliases?: string[]
    }
): { document: MarkdownWikiDocument; contents: string } {
    const normalizedDocument: Omit<MarkdownWikiDocument, 'contentHash'> = {
        ...document,
        aliases: normalizeAliases(document.aliases, document.title),
    }
    const contents = serializeDocument(normalizedDocument)
    return {
        document: {
            ...normalizedDocument,
            contentHash: hashDocumentBytes(contents),
        },
        contents,
    }
}

function nextEventSequence(documents: readonly MarkdownWikiDocument[]): number {
    // Stored numbers sit above the legacy ranks; keep new ones above both.
    const legacy = documents.filter((document) => document.type === 'event'
        && document.status !== 'retracted' && document.sequence === undefined).length
    const stored = documents.reduce((maximum, document) =>
        document.type === 'event' && document.sequence !== undefined ? Math.max(maximum, document.sequence) : maximum, 0)
    return Math.max(stored, legacy) + 1
}

// A repeated event title would make [[links]] to both ambiguous; number the new one.
function distinctEventTitle(content: string, documents: readonly MarkdownWikiDocument[], id: string, sequence: number): string {
    const title = content.match(/^##\s+(.+)$/m)?.[1]?.trim()
    if (!title) return content
    const key = (value: string) => value.normalize('NFKC').toLocaleLowerCase().trim()
    const taken = documents.some((document) => document.id !== id && document.status !== 'retracted'
        && [document.title, ...document.aliases].some((name) => key(name) === key(title)))
    return taken ? content.replace(/^##\s+.+$/m, `## ${title} #${sequence}`) : content
}

function serializeDocument(
    document: Omit<MarkdownWikiDocument, 'contentHash'>
): string {
    return [
        '---',
        `id: ${yamlString(document.id)}`,
        `type: ${document.type}`,
        `status: ${document.status}`,
        ...(document.supersededBy
            ? [`superseded_by: ${yamlString(document.supersededBy)}`]
            : []),
        ...(document.created
            ? [`created: ${yamlString(document.created)}`]
            : []),
        ...(document.sequence !== undefined
            ? [`sequence: ${document.sequence}`]
            : []),
        ...(document.storyOrder !== undefined && Number.isFinite(document.storyOrder) && document.storyOrder > 0
            ? [`story_order: ${document.storyOrder}`]
            : []),
        `updated: ${yamlString(document.updated)}`,
        ...(document.authoring
            ? [`authoring: ${document.authoring}`]
            : []),
        ...(document.reviewStatus
            ? [`review_status: ${document.reviewStatus}`]
            : []),
        `context: ${document.contextMode}`,
        ...(document.grade !== undefined
            ? [`grade: ${document.grade}`]
            : []),
        ...(document.grade !== undefined && document.gradeBy
            ? [`grade_by: ${document.gradeBy}`]
            : []),
        'aliases:',
        ...document.aliases.map((alias) => `  - ${yamlString(alias)}`),
        'source_messages:',
        ...document.sourceMessageIds.map((id) => `  - ${yamlString(id)}`),
        'links:',
        ...document.links.map((link) => `  - ${yamlString(link)}`),
        ...(document.retrievalMetadata
            ? [`retrieval_metadata: ${JSON.stringify(document.retrievalMetadata)}`]
            : []),
        '---',
        '',
        document.content,
        '',
    ].join('\n')
}

function parseDocument(
    rawContents: string,
    relativePath: string
): MarkdownWikiDocument {
    const contents = rawContents.replace(/\r\n/g, '\n')
    const boundary = contents.indexOf('\n---\n', 4)
    if (!contents.startsWith('---\n') || boundary < 0) {
        throw new Error('Invalid Markdown wiki frontmatter')
    }
    const frontmatter = contents.slice(4, boundary)
    const storedContent = contents.slice(boundary + 5).trim()
    const scalar = (key: string): string => {
        const match = frontmatter.match(new RegExp(`^${key}: (.+)$`, 'm'))
        if (!match) throw new Error(`Missing Markdown wiki ${key}`)
        return JSON.parse(match[1])
    }
    const plainScalar = (key: string): string => {
        const match = frontmatter.match(new RegExp(`^${key}: (.+)$`, 'm'))
        if (!match) throw new Error(`Missing Markdown wiki ${key}`)
        return match[1].trim()
    }
    const list = (key: string): string[] => {
        const match = frontmatter.match(
            new RegExp(`^${key}:\\n((?:  - .+\\n?)*)`, 'm')
        )
        if (!match) return []
        return match[1].trim().length === 0
            ? []
            : match[1].trim().split('\n').map((line) =>
                JSON.parse(line.trim().replace(/^-\s+/, ''))
            )
    }
    const storedTitle = storedContent.match(/^#{1,2}\s+(.+)$/m)?.[1]?.trim()
    const normalized = normalizeMarkdown(storedContent)
    const type = plainScalar('type')
    if (![
        'event', 'character', 'location', 'scene', 'faction', 'creature',
        'item', 'concept', 'other',
    ].includes(type)) {
        throw new Error('Invalid Markdown wiki type')
    }
    const optionalScalar = (key: string): string | undefined => {
        const match = frontmatter.match(new RegExp(`^${key}: (.+)$`, 'm'))
        if (!match) return undefined
        try { return JSON.parse(match[1]) }
        catch { return match[1].trim() }
    }
    const updated = scalar('updated')
    const sequence = Number(optionalScalar('sequence'))
    const storyOrder = Number(optionalScalar('story_order'))
    const authoring = optionalScalar('authoring')
    const context = optionalScalar('context')
    const reviewStatus = optionalScalar('review_status')
    const gradeRaw = optionalScalar('grade')
    const gradeScore = typeof gradeRaw === 'number' ? gradeRaw : Number(gradeRaw)
    const grade = gradeRaw !== undefined && isGradeScore(gradeScore)
        ? gradeScore
        : undefined
    const gradeByRaw = optionalScalar('grade_by')
    const gradeBy = grade !== undefined && (gradeByRaw === 'user' || gradeByRaw === 'ai')
        ? gradeByRaw
        : undefined
    const retrievalMetadata = normalizeMemoryRetrievalMetadata(
        optionalScalar('retrieval_metadata')
    )
    if (reviewStatus !== undefined
        && reviewStatus !== 'unreviewed'
        && reviewStatus !== 'reviewed') {
        throw new Error('Invalid Markdown wiki review status')
    }
    const defaultContext: MarkdownWikiContextMode = type === 'scene'
        ? 'always'
        : 'auto'
    const status = plainScalar('status')
    if (status !== 'active'
        && status !== 'superseded'
        && status !== 'retracted') {
        throw new Error('Invalid Markdown wiki status')
    }
    return {
        id: scalar('id'),
        type: type as MarkdownWikiDocument['type'],
        status,
        ...(status === 'superseded'
            ? { supersededBy: required(
                optionalScalar('superseded_by') ?? '',
                'Markdown wiki supersededBy'
            ) }
            : {}),
        title: required(storedTitle ?? '', 'Markdown wiki title'),
        aliases: normalizeAliases(list('aliases'), storedTitle ?? ''),
        relativePath,
        sourceMessageIds: list('source_messages'),
        updated,
        content: normalized.content,
        links: list('links'),
        created: optionalScalar('created') ?? updated,
        ...(type === 'event' && Number.isSafeInteger(sequence) && sequence > 0 ? { sequence } : {}),
        ...(type === 'event' && Number.isFinite(storyOrder) && storyOrder > 0 ? { storyOrder } : {}),
        authoring: (['automatic', 'ai-assisted', 'manual'].includes(
            authoring ?? ''
        ) ? authoring : type === 'event' ? 'automatic' : 'ai-assisted') as
            MarkdownWikiDocument['authoring'],
        contextMode: (['always', 'auto', 'never'].includes(context ?? '')
            ? context
            : defaultContext) as MarkdownWikiContextMode,
        contentHash: hashDocumentBytes(contents),
        ...(reviewStatus ? {
            reviewStatus: reviewStatus as 'unreviewed' | 'reviewed',
        } : {}),
        ...(retrievalMetadata ? { retrievalMetadata } : {}),
        ...(grade !== undefined ? { grade } : {}),
        ...(gradeBy ? { gradeBy } : {}),
    }
}

const healthPassageCache = new WeakMap<MarkdownWikiDocument, Set<string>>()

export type MarkdownWikiCatalogDocument = Omit<MarkdownWikiDocument, 'content'>

export interface MarkdownWikiCatalog {
    mode: 'markdown'
    wikiPath: string
    documents: MarkdownWikiCatalogDocument[]
    health: MarkdownWikiHealth
}

const catalogEntries = new WeakMap<MarkdownWikiDocument, MarkdownWikiCatalogDocument>()

function catalogEntry(document: MarkdownWikiDocument): MarkdownWikiCatalogDocument {
    const cached = catalogEntries.get(document)
    if (cached) return cached
    const { content: _content, ...metadata } = document
    const entry = document.type === 'event'
        ? metadata
        : { ...metadata, sourceMessageIds: [] }
    catalogEntries.set(document, entry)
    return entry
}

function computeHealth(documents: MarkdownWikiDocument[]): MarkdownWikiHealth {
    const possibleTargets = new Map<string, MarkdownWikiDocument | null>()
    for (const document of documents) {
        const pathWithoutExtension = document.relativePath.replace(/\.md$/i, '')
        const fileName = basename(pathWithoutExtension)
        for (const value of [
            document.id,
            document.title,
            ...document.aliases,
            pathWithoutExtension,
            fileName,
        ]) {
            const key = value.normalize('NFKC').toLocaleLowerCase()
            const existing = possibleTargets.get(key)
            possibleTargets.set(
                key,
                existing && existing.id !== document.id ? null : document
            )
        }
    }
    const byTarget = new Map([...possibleTargets.entries()]
        .filter((entry): entry is [string, MarkdownWikiDocument] =>
            entry[1] !== null))
    const connected = new Set<string>()
    const danglingLinks: MarkdownWikiHealth['danglingLinks'] = []
    for (const document of documents) {
        for (const rawLink of document.links) {
            const target = rawLink.split('|')[0]?.split('#')[0]?.trim() ?? ''
            if (!target) continue
            const resolved = byTarget.get(
                target.normalize('NFKC').toLocaleLowerCase()
            )
            if (!resolved) {
                if (danglingLinks.length < 64) {
                    danglingLinks.push({ sourceId: document.id, target })
                }
                continue
            }
            if (resolved.id === document.id) continue
            connected.add(document.id)
            connected.add(resolved.id)
        }
    }
    const passageDocuments = new Map<string, Set<string>>()
    for (const document of documents) {
        if (document.status !== 'active' || document.type === 'scene') continue
        let passages = healthPassageCache.get(document)
        if (!passages) {
            passages = new Set(document.content.split(/\r?\n\s*\r?\n/)
                .map((passage) => passage.trim())
                .filter((passage) => passage.length > 0
                    && !/^#{1,6}\s/u.test(passage)
                    && passage.replace(/\[\[[^\]]+\]\]/g, '')
                        .replace(/[\s\-*•,;:|]+/gu, '').length > 0)
                .map((passage) => passage.normalize('NFKC').toLocaleLowerCase()
                    .replace(/\s+/gu, ' ').trim())
                .filter((passage) => Array.from(passage).length >= 80))
            healthPassageCache.set(document, passages)
        }
        for (const passage of passages) {
            const owners = passageDocuments.get(passage) ?? new Set<string>()
            owners.add(document.id)
            passageDocuments.set(passage, owners)
        }
    }
    const duplicatePairKeys = new Set<string>()
    const duplicatePassages: MarkdownWikiHealth['duplicatePassages'] = []
    for (const owners of passageDocuments.values()) {
        const ids = [...owners].sort()
        for (let left = 0; left < ids.length; left += 1) {
            for (let right = left + 1; right < ids.length; right += 1) {
                const documentIds: [string, string] = [ids[left], ids[right]]
                const key = documentIds.join('\n')
                if (duplicatePairKeys.has(key)) continue
                duplicatePairKeys.add(key)
                duplicatePassages.push({ documentIds })
            }
        }
    }
    duplicatePassages.sort((left, right) =>
        left.documentIds.join('\n').localeCompare(right.documentIds.join('\n'))
    )
    return {
        danglingLinks,
        duplicatePassages: duplicatePassages.slice(0, 64),
        unlinkedDocumentIds: documents
            .filter((document) => document.type !== 'event'
                && document.type !== 'scene'
                && !connected.has(document.id))
            .map((document) => document.id)
            .sort()
            .slice(0, 64),
    }
}

async function writeAtomically(
    fileSystem: WikiFileSystem,
    file: string,
    contents: string
): Promise<void> {
    const temporary = `${file}.tmp-${randomUUID()}`
    try {
        await fileSystem.writeFile(temporary, contents, {
            encoding: 'utf8',
            flag: 'wx',
            mode: 0o600,
        })
        await fileSystem.rename(temporary, file)
    }
    catch (error) {
        await fileSystem.rm(temporary, { force: true }).catch(() => undefined)
        throw error
    }
}

const INBOUND_WIKI_LINK = /\[\[([^\]|#\n]+)((?:#[^\]|\n]*)?)((?:\|[^\]\n]*)?)\]\]/gu

/**
 * Keeps other pages' links valid when a page is renamed (`to` is its new title) or removed
 * (`to` is null: each link becomes its plain wording). A wiki the AI rewrites must not leave
 * dead links behind. Returns the rewritten copies so a caller can rebuild once.
 */
export function rewriteInboundWikiLinks(
    documents: readonly MarkdownWikiDocument[],
    excludedId: string,
    from: readonly string[],
    to: string | null,
): Array<{ document: MarkdownWikiDocument; content: string }> {
    // A name another page still owns keeps resolving there; leave its links alone.
    const owned = new Set(documents.filter((document) => document.id !== excludedId && document.status !== 'retracted')
        .flatMap((document) => [document.title, ...document.aliases]).map(normalizeWikiLinkKey))
    const names = new Set(from.map(normalizeWikiLinkKey).filter((name) => name && !owned.has(name)))
    if (to !== null) names.delete(normalizeWikiLinkKey(to))
    if (names.size === 0 || (to !== null && (!to.trim() || /[\[\]|#\n]/u.test(to)))) return []
    return documents.flatMap((document) => {
        if (document.id === excludedId || document.status === 'retracted') return []
        const content = document.content.replace(INBOUND_WIKI_LINK,
            (match, target: string, section: string, label: string) => {
                if (!names.has(normalizeWikiLinkKey(target))) return match
                if (to !== null) return `[[${to.trim()}${section}${label}]]`
                return label ? label.slice(1) : target.trim()
            })
        return content === document.content ? [] : [{ document, content }]
    })
}

async function writeInboundLinkRewrites(
    fileSystem: WikiFileSystem,
    directory: string,
    rewrites: ReturnType<typeof rewriteInboundWikiLinks>,
    updated: string,
): Promise<void> {
    for (const { document, content } of rewrites) {
        const { contentHash: _hash, ...stored } = document
        await writeAtomically(fileSystem, join(directory, ...document.relativePath.split('/')),
            serializeDocument({ ...stored, content, links: linksFrom(content), updated }))
    }
}

export function resolveMarkdownWikiWorkspace(
    userDataDirectory: string,
    characterId: string,
    chatId: string
): MarkdownWikiWorkspace {
    if (!isAbsolute(required(userDataDirectory, 'userDataDirectory'))) {
        throw new Error('userDataDirectory must be absolute')
    }
    const memory = resolveMemoryWorkspace(
        userDataDirectory,
        characterId,
        chatId
    )
    const directory = resolve(memory.directory, 'wiki')
    return {
        directory,
        eventsDirectory: resolve(directory, 'events'),
        charactersDirectory: resolve(directory, 'characters'),
        locationsDirectory: resolve(directory, 'locations'),
        historyDirectory: resolve(directory, '.risubard-history'),
        trashDirectory: resolve(directory, '.risubard-trash'),
        snapshotsDirectory: resolve(directory, '.risubard-snapshots'),
        recoveryDirectory: resolve(directory, '.risubard-recovery'),
        reviewDirectory: resolve(directory, '.risubard-review'),
        sceneFile: resolve(directory, 'current-scene.md'),
        indexFile: resolve(directory, 'index.md'),
    }
}

export function createMarkdownNarrativeWiki(
    userDataDirectory: string,
    options: {
        fileSystem?: WikiFileSystem
        now?: () => Date
        /** Minimum gap between background checks for external edits. */
        externalEditSweepMs?: number
    } = {}
) {
    const fileSystem = options.fileSystem ?? nodeFs
    const now = options.now ?? (() => new Date())
    const workspaceFor = (characterId: string, chatId: string) =>
        resolveMarkdownWikiWorkspace(userDataDirectory, characterId, chatId)
    const documentCache = new Map<string, MarkdownWikiDocument[]>()
    // Concurrent readers share one full reread; a write discards it.
    const documentLoads = new Map<string, Promise<MarkdownWikiDocument[]>>()
    const documentGenerations = new Map<string, number>()
    const invalidateDocuments = (key: string) => {
        documentCache.delete(key)
        documentLoads.delete(key)
        writtenIndexes.delete(key)
        documentGenerations.set(key, (documentGenerations.get(key) ?? 0) + 1)
    }
    // Unchanged files keep their parsed document object, so a full reread
    // costs one stat per file and downstream per-document caches stay warm.
    type ParsedFile = { signature: string; document: MarkdownWikiDocument }
    const parsedFiles = new Map<string, Map<string, ParsedFile>>()
    const writtenIndexes = new Map<string, string>()
    const healthCache = new Map<string, { signature: string; health: MarkdownWikiHealth }>()
    const cachedHealth = (
        key: string,
        documents: MarkdownWikiDocument[]
    ): MarkdownWikiHealth => {
        const signature = documents.map((document) =>
            `${document.relativePath}\0${document.contentHash}`).join('\n')
        const cached = healthCache.get(key)
        if (cached?.signature === signature) return cached.health
        const health = computeHealth(documents)
        healthCache.set(key, { signature, health })
        return health
    }
    const embeddingCatalogCache = new WeakMap<MarkdownWikiDocument[], Omit<WikiEmbeddingCatalog, 'nextOffset'>>()
    type BardChatUndoFile = { relativePath: string; contents: string }
    type BardChatUndoSnapshot = {
        characterId: string
        chatId: string
        files: BardChatUndoFile[]
        signature: string
    }
    const bardChatUndoSnapshots = new Map<string, BardChatUndoSnapshot>()
    const pendingBardChatUndos = new Map<string, Omit<BardChatUndoSnapshot, 'signature'> & {
        beforeSignature: string
    }>()
    const cleanupLegacySnapshots = async (
        characterId: string,
        chatId: string
    ): Promise<void> => {
        const workspace = workspaceFor(characterId, chatId)
        const memory = resolveMemoryWorkspace(
            userDataDirectory,
            characterId,
            chatId
        )
        let memoryStatus: Awaited<ReturnType<WikiFileSystem['lstat']>>
        let wikiStatus: Awaited<ReturnType<WikiFileSystem['lstat']>>
        try {
            memoryStatus = await fileSystem.lstat(memory.directory)
            wikiStatus = await fileSystem.lstat(workspace.directory)
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
            throw error
        }
        if (memoryStatus.isSymbolicLink() || !memoryStatus.isDirectory()
            || wikiStatus.isSymbolicLink() || !wikiStatus.isDirectory()) {
            throw new Error('Wiki workspace is unsafe')
        }
        const [realMemory, realWiki] = await Promise.all([
            fileSystem.realpath(memory.directory),
            fileSystem.realpath(workspace.directory),
        ])
        const relation = relative(realMemory, realWiki)
        if (relation === '' || isAbsolute(relation) || relation === '..'
            || relation.startsWith(`..${process.platform === 'win32'
                ? '\\' : '/'}`)) {
            throw new Error('Wiki workspace escapes its memory workspace')
        }
        // Retired folders: whole-wiki snapshots, and per-document history that
        // nothing reads (save slots are the way back to an earlier wiki).
        for (const retired of [workspace.snapshotsDirectory, workspace.historyDirectory]) {
            let status: Awaited<ReturnType<WikiFileSystem['lstat']>>
            try {
                status = await fileSystem.lstat(retired)
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
                throw error
            }
            await fileSystem.rm(retired, {
                recursive: !status.isSymbolicLink() && status.isDirectory(),
                force: true,
            })
        }
    }

    const recoveryPaths = (workspace: MarkdownWikiWorkspace) => ({
        published: join(workspace.recoveryDirectory, 'reboot-batch'),
        creating: join(workspace.recoveryDirectory, 'reboot-batch.creating'),
    })

    const removeRecoveryArtifact = async (path: string): Promise<void> => {
        let status: Awaited<ReturnType<WikiFileSystem['lstat']>>
        try {
            status = await fileSystem.lstat(path)
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
            throw error
        }
        await fileSystem.rm(path, {
            recursive: status.isDirectory() && !status.isSymbolicLink(),
            force: true,
        })
    }

    const hasPublishedRecovery = async (
        workspace: MarkdownWikiWorkspace
    ): Promise<boolean> => {
        const { published } = recoveryPaths(workspace)
        try {
            const status = await fileSystem.lstat(published)
            if (status.isSymbolicLink() || !status.isDirectory()) {
                throw new Error('Wiki reboot recovery checkpoint is unsafe')
            }
            return true
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
            throw error
        }
    }

    const cleanupUnpublishedRecovery = async (
        workspace: MarkdownWikiWorkspace
    ): Promise<boolean> => {
        if (await hasPublishedRecovery(workspace)) return false
        await removeRecoveryArtifact(recoveryPaths(workspace).creating)
        return true
    }

    const readDocuments = async (
        characterId: string,
        chatId: string
    ): Promise<MarkdownWikiDocument[]> => {
        const workspace = workspaceFor(characterId, chatId)
        const documents: MarkdownWikiDocument[] = []
        const previousParsed = parsedFiles.get(workspace.directory)
        const parsed = new Map<string, ParsedFile>()
        const folders = [
            [workspace.charactersDirectory, 'characters'],
            [workspace.locationsDirectory, 'locations'],
            [resolve(workspace.directory, 'factions'), 'factions'],
            [resolve(workspace.directory, 'creatures'), 'creatures'],
            [resolve(workspace.directory, 'items'), 'items'],
            [resolve(workspace.directory, 'concepts'), 'concepts'],
            [resolve(workspace.directory, 'notes'), 'notes'],
            [workspace.eventsDirectory, 'events'],
        ] as const
        try {
            const status = await fileSystem.lstat(workspace.sceneFile)
            const signature = status.isSymbolicLink() ? null
                : `${status.mtimeMs}:${status.ctimeMs}:${status.size}:${status.ino}`
            const cached = previousParsed?.get(workspace.sceneFile)
            const document = signature && cached?.signature === signature
                ? cached.document
                : parseDocument(
                    await fileSystem.readFile(workspace.sceneFile, 'utf8'),
                    'current-scene.md'
                )
            if (signature) parsed.set(workspace.sceneFile, { signature, document })
            documents.push(document)
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        for (const [directory, prefix] of folders) {
            let files: string[]
            try {
                files = (await fileSystem.readdir(directory))
                    .filter((file) => file.endsWith('.md'))
                    .sort()
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
                throw error
            }
            const loaded = (await Promise.all(files.map(async (file) => {
                const path = join(directory, basename(file))
                const relativePath = `${prefix}/${file}`
                let status: Awaited<ReturnType<WikiFileSystem['lstat']>>
                try {
                    status = await fileSystem.lstat(path)
                }
                catch (error) {
                    // A concurrent write or trash may remove a listed file.
                    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
                    throw error
                }
                const signature = status.isSymbolicLink() ? null
                    : `${status.mtimeMs}:${status.ctimeMs}:${status.size}:${status.ino}`
                const cached = previousParsed?.get(path)
                if (signature && cached?.signature === signature
                    && cached.document.relativePath === relativePath) {
                    parsed.set(path, cached)
                    return { file: path, document: cached.document }
                }
                const document = parseDocument(
                    await fileSystem.readFile(path, 'utf8'),
                    relativePath
                )
                if (signature) parsed.set(path, { signature, document })
                return { file: path, document }
            }))).filter((item) => item !== null)
            for (const item of loaded) {
                if (item.document.type === 'event'
                    && item.document.status === 'retracted') {
                    await fileSystem.rm(item.file, { force: true })
                    continue
                }
                documents.push(item.document)
            }
        }
        parsedFiles.set(workspace.directory, parsed)
        return documents
    }

    const refreshDocuments = async (
        characterId: string,
        chatId: string
    ): Promise<MarkdownWikiDocument[]> => {
        const key = workspaceFor(characterId, chatId).directory
        const generation = documentGenerations.get(key) ?? 0
        await cleanupLegacySnapshots(characterId, chatId)
        const read = await readDocuments(characterId, chatId)
        // An unchanged reread keeps the previous array so array-keyed caches stay warm.
        const previous = documentCache.get(key)
        const documents = previous && previous.length === read.length
            && previous.every((document, index) => document === read[index])
            ? previous : read
        if ((documentGenerations.get(key) ?? 0) === generation) documentCache.set(key, documents)
        return documents
    }

    // At most one background stamp check per workspace every few seconds.
    const externalEditSweeps = new Map<string, { running: boolean; finishedAt: number }>()
    const sweepForExternalEdits = (characterId: string, chatId: string): void => {
        const key = workspaceFor(characterId, chatId).directory
        const state = externalEditSweeps.get(key) ?? { running: false, finishedAt: 0 }
        if (state.running || Date.now() - state.finishedAt < (options.externalEditSweepMs ?? 5_000)) return
        state.running = true
        externalEditSweeps.set(key, state)
        void refreshDocuments(characterId, chatId)
            .catch(() => undefined)
            .finally(() => {
                state.running = false
                state.finishedAt = Date.now()
            })
    }

    const documentFolderOrder = [
        'characters', 'locations', 'factions', 'creatures', 'items',
        'concepts', 'notes', 'events',
    ]
    // Same order as readDocuments: scene first, then folder order, then file name.
    const documentRank = (relativePath: string): [number, string] | null => {
        if (relativePath === 'current-scene.md') return [-1, '']
        const parts = relativePath.split('/')
        const folder = documentFolderOrder.indexOf(parts[0])
        return parts.length === 2 && folder >= 0 && parts[1].endsWith('.md')
            ? [folder, parts[1]] : null
    }

    // A write knows which pages it touched; update only those cached entries
    // instead of rereading the whole wiki.
    const refreshPaths = async (
        characterId: string,
        chatId: string,
        relativePaths: readonly string[]
    ): Promise<MarkdownWikiDocument[]> => {
        const workspace = workspaceFor(characterId, chatId)
        const key = workspace.directory
        const cached = documentCache.get(key)
        const parsed = parsedFiles.get(key)
        if (!cached || !parsed || relativePaths.some((path) => !documentRank(path))) {
            return refreshDocuments(characterId, chatId)
        }
        const changed = new Set(relativePaths)
        const documents = cached.filter((document) => !changed.has(document.relativePath))
        const nextParsed = new Map(parsed)
        for (const relativePath of changed) {
            const path = relativePath === 'current-scene.md'
                ? workspace.sceneFile
                : join(workspace.directory, ...relativePath.split('/'))
            nextParsed.delete(path)
            let status: Awaited<ReturnType<WikiFileSystem['lstat']>>
            try {
                status = await fileSystem.lstat(path)
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue
                throw error
            }
            const document = parseDocument(await fileSystem.readFile(path, 'utf8'), relativePath)
            if (document.type === 'event' && document.status === 'retracted') {
                await fileSystem.rm(path, { force: true })
                continue
            }
            if (!status.isSymbolicLink()) {
                nextParsed.set(path, {
                    signature: `${status.mtimeMs}:${status.ctimeMs}:${status.size}:${status.ino}`,
                    document,
                })
            }
            documents.push(document)
        }
        documents.sort((left, right) => {
            const [leftFolder, leftFile] = documentRank(left.relativePath) ?? [99, left.relativePath]
            const [rightFolder, rightFile] = documentRank(right.relativePath) ?? [99, right.relativePath]
            return leftFolder - rightFolder || (leftFile < rightFile ? -1 : leftFile > rightFile ? 1 : 0)
        })
        documentLoads.delete(key)
        documentGenerations.set(key, (documentGenerations.get(key) ?? 0) + 1)
        documentCache.set(key, documents)
        parsedFiles.set(key, nextParsed)
        return documents
    }

    const loadDocuments = async (
        characterId: string,
        chatId: string
    ): Promise<MarkdownWikiDocument[]> => {
        const workspace = workspaceFor(characterId, chatId)
        const key = workspace.directory
        const cached = documentCache.get(key) ?? documentLoads.get(key)
        if (cached) return cached
        const load = refreshDocuments(characterId, chatId).finally(() => {
            if (documentLoads.get(key) === load) documentLoads.delete(key)
        })
        documentLoads.set(key, load)
        return load
    }

    const snapshotSignature = (
        documents: readonly MarkdownWikiDocument[]
    ): string => createHash('sha256').update(JSON.stringify(
        [...documents]
            .sort((left, right) => left.relativePath.localeCompare(right.relativePath))
            .map((document) => [
                document.id, document.relativePath, document.contentHash,
            ])
    )).digest('base64url')

    const captureBardChatFiles = async (
        characterId: string,
        chatId: string
    ): Promise<{ files: BardChatUndoFile[]; signature: string }> => {
        const workspace = workspaceFor(characterId, chatId)
        const documents = await refreshDocuments(characterId, chatId)
        return {
            signature: snapshotSignature(documents),
            files: await Promise.all(documents.map(async (document) => ({
                relativePath: document.relativePath,
                contents: await fileSystem.readFile(join(
                    workspace.directory,
                    ...document.relativePath.split('/')
                ), 'utf8'),
            }))),
        }
    }

    const rebuildIndex = async (
        characterId: string,
        chatId: string,
        writingLanguage?: WikiWritingLanguage,
        changedPaths?: readonly string[]
    ): Promise<void> => {
        const workspace = workspaceFor(characterId, chatId)
        const documents = changedPaths
            ? await refreshPaths(characterId, chatId, changedPaths)
            : await refreshDocuments(characterId, chatId)
        const indexLanguage = normalizeWikiWritingLanguage(
            writingLanguage
            ?? documents.map((document) =>
                detectWikiWritingLanguage(document.content)).find(Boolean)
        )
        const index = [
            '---',
            'type: narrative_wiki_index',
            'status: active',
            '---',
            '',
            `## ${wikiWritingLocales[indexLanguage].indexTitle}`,
            '',
            ...documents.map((item) =>
                `- [[${item.relativePath.replace(/\.md$/, '')}|${item.title}]]`
            ),
            '',
        ].join('\n')
        if (writtenIndexes.get(workspace.directory) === index) return
        await writeAtomically(fileSystem, workspace.indexFile, index)
        writtenIndexes.set(workspace.directory, index)
    }

    const undoScopeKey = (characterId: string, chatId: string): string =>
        workspaceFor(characterId, chatId).directory

    return {
        invalidateCache(characterId: string, chatId: string): void {
            invalidateDocuments(workspaceFor(characterId, chatId).directory)
        },
        async beginBardChatUndo(input: {
            characterId: string
            chatId: string
        }): Promise<{ started: true }> {
            const characterId = required(input.characterId, 'Character ID')
            const chatId = required(input.chatId, 'Chat ID')
            const captured = await captureBardChatFiles(characterId, chatId)
            pendingBardChatUndos.set(undoScopeKey(characterId, chatId), {
                characterId,
                chatId,
                files: captured.files,
                beforeSignature: captured.signature,
            })
            return { started: true }
        },
        async finalizeBardChatUndo(input: {
            characterId: string
            chatId: string
        }): Promise<{ available: boolean }> {
            const characterId = required(input.characterId, 'Character ID')
            const chatId = required(input.chatId, 'Chat ID')
            const scopeKey = undoScopeKey(characterId, chatId)
            const pending = pendingBardChatUndos.get(scopeKey)
            if (!pending) {
                throw new Error('BARDCHAT undo snapshot was not started')
            }
            const current = await captureBardChatFiles(characterId, chatId)
            if (current.signature !== pending.beforeSignature) {
                bardChatUndoSnapshots.set(scopeKey, {
                    characterId,
                    chatId,
                    files: pending.files,
                    signature: current.signature,
                })
            }
            pendingBardChatUndos.delete(scopeKey)
            return {
                available: bardChatUndoSnapshots.has(scopeKey),
            }
        },
        async getBardChatUndoStatus(input: {
            characterId: string
            chatId: string
        }): Promise<{ available: boolean }> {
            const characterId = required(input.characterId, 'Character ID')
            const chatId = required(input.chatId, 'Chat ID')
            return {
                available: bardChatUndoSnapshots.has(undoScopeKey(characterId, chatId)),
            }
        },
        async restoreBardChatUndo(input: {
            characterId: string
            chatId: string
        }): Promise<{ restored: true }> {
            const characterId = required(input.characterId, 'Character ID')
            const chatId = required(input.chatId, 'Chat ID')
            const scopeKey = undoScopeKey(characterId, chatId)
            const snapshot = bardChatUndoSnapshots.get(scopeKey)
            if (!snapshot) {
                throw new Error('No BARDCHAT undo snapshot is available')
            }
            const workspace = workspaceFor(characterId, chatId)
            const current = await refreshDocuments(characterId, chatId)
            if (snapshotSignature(current) !== snapshot.signature) {
                throw new Error('Wiki changed after the BARDCHAT command')
            }
            const baselinePaths = new Set(snapshot.files.map((file) =>
                file.relativePath
            ))
            for (const file of snapshot.files) {
                const target = join(
                    workspace.directory,
                    ...file.relativePath.split('/')
                )
                await fileSystem.mkdir(resolve(target, '..'), { recursive: true })
                await writeAtomically(fileSystem, target, file.contents)
            }
            for (const document of current) {
                if (baselinePaths.has(document.relativePath)) continue
                await fileSystem.rm(join(
                    workspace.directory,
                    ...document.relativePath.split('/')
                ), { force: true })
            }
            await rebuildIndex(characterId, chatId)
            bardChatUndoSnapshots.delete(scopeKey)
            pendingBardChatUndos.delete(scopeKey)
            return { restored: true }
        },
        async recoverRebootBatch(input: {
            characterId: string
            chatId: string
            sourceMessageIds: string[]
            eventSourceGroups: string[][]
        }): Promise<CanonicalTurnReceipt | null> {
            const sourceMessageIds = input.sourceMessageIds.map((id) =>
                required(id, 'Source message ID')
            )
            if (sourceMessageIds.length < 1 || sourceMessageIds.length > 12
                || input.eventSourceGroups.length < 1
                || input.eventSourceGroups.length > 2) {
                throw new Error('Invalid reboot recovery sources')
            }
            const eventSourceGroups = input.eventSourceGroups.map((group) => {
                const normalized = group.map((id) =>
                    required(id, 'Event source message ID')
                )
                if (normalized.length < 1 || normalized.length > 2) {
                    throw new Error('Invalid reboot event source group')
                }
                return normalized
            })
            const workspace = workspaceFor(input.characterId, input.chatId)
            const recoveryDirectory = recoveryPaths(workspace).published
            const manifestFile = join(recoveryDirectory, 'manifest.json')
            let manifest: RebootRecoveryManifest
            try {
                manifest = parseRebootRecoveryManifest(JSON.parse(
                    await fileSystem.readFile(
                    manifestFile,
                    'utf8'
                )))
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT'
                    && await cleanupUnpublishedRecovery(workspace)) return null
                throw error
            }
            const sourceMatches = matchesRebootSourceMessageIds(
                manifest.sourceMessageIds,
                sourceMessageIds
            )
            const eventGroupsMatch = JSON.stringify(manifest.eventSourceGroups)
                === JSON.stringify(eventSourceGroups)
            if (manifest.receipt
                && isLegacyFirstMessageCheckpoint(manifest.sourceMessageIds)
                && (!sourceMatches || !eventGroupsMatch)) {
                await fileSystem.rm(recoveryDirectory, {
                    recursive: true,
                    force: true,
                })
                return null
            }
            if (manifest.version !== 1
                || !sourceMatches
                || !eventGroupsMatch
                || !Array.isArray(manifest.documents)) {
                throw new Error('Wiki reboot recovery checkpoint is invalid')
            }
            if (manifest.receipt) {
                return parseCanonicalTurnReceipt(manifest.receipt)
            }
            const current = await loadDocuments(
                input.characterId,
                input.chatId
            )
            const baselineCanonical = new Map(manifest.documents.map(
                (document) => [document.id, document]
            ))
            const exactEventSources = new Set(eventSourceGroups.map((group) =>
                JSON.stringify(group)
            ))
            for (const document of current) {
                const removeEvent = document.type === 'event'
                    && exactEventSources.has(JSON.stringify(
                        document.sourceMessageIds
                    ))
                const removeCreatedCanonical = document.type !== 'event'
                    && !baselineCanonical.has(document.id)
                const baseline = baselineCanonical.get(document.id)
                const removeMovedCanonical = Boolean(baseline
                    && baseline.relativePath !== document.relativePath)
                if (removeEvent || removeCreatedCanonical
                    || removeMovedCanonical) {
                    await fileSystem.rm(join(
                        workspace.directory,
                        ...document.relativePath.split('/')
                    ), { force: true })
                }
            }
            for (const document of baselineCanonical.values()) {
                const source = join(
                    recoveryDirectory,
                    ...document.relativePath.split('/')
                )
                const target = join(
                    workspace.directory,
                    ...document.relativePath.split('/')
                )
                await fileSystem.mkdir(resolve(target, '..'), {
                    recursive: true,
                })
                await writeAtomically(
                    fileSystem,
                    target,
                    await fileSystem.readFile(source, 'utf8')
                )
            }
            await rebuildIndex(input.characterId, input.chatId)
            await fileSystem.rm(recoveryDirectory, {
                recursive: true,
                force: true,
            })
            return null
        },
        async beginRebootBatch(input: {
            characterId: string
            chatId: string
            sourceMessageIds: string[]
            eventSourceGroups: string[][]
        }): Promise<{ canonicalCount: number }> {
            const sourceMessageIds = input.sourceMessageIds.map((id) =>
                required(id, 'Source message ID')
            )
            const eventSourceGroups = input.eventSourceGroups.map((group) =>
                group.map((id) => required(id, 'Event source message ID'))
            )
            if (sourceMessageIds.length < 1 || sourceMessageIds.length > 12
                || eventSourceGroups.length < 1
                || eventSourceGroups.length > 2
                || eventSourceGroups.some((group) =>
                    group.length < 1 || group.length > 2)) {
                throw new Error('Invalid reboot recovery sources')
            }
            const workspace = workspaceFor(input.characterId, input.chatId)
            const documents = await loadDocuments(input.characterId, input.chatId)
            const canonical = documents.filter((document) =>
                document.type !== 'event'
            )
            const {
                published: recoveryDirectory,
                creating: creatingDirectory,
            } = recoveryPaths(workspace)
            const manifestFile = join(recoveryDirectory, 'manifest.json')
            try {
                const existing = parseRebootRecoveryManifest(JSON.parse(
                    await fileSystem.readFile(manifestFile, 'utf8')
                ))
                try {
                    await Promise.all(existing.documents.map((document) =>
                        fileSystem.readFile(join(
                            recoveryDirectory,
                            ...document.relativePath.split('/')
                        ))
                    ))
                }
                catch (error) {
                    throw new Error(
                        'Wiki reboot recovery conflict: existing checkpoint is invalid',
                        { cause: error }
                    )
                }
                if (existing.receipt) {
                    throw new Error(
                        'Wiki reboot recovery conflict: completed batch awaits cleanup'
                    )
                }
                throw new Error(
                    'Wiki reboot recovery conflict: checkpoint already in flight'
                )
            }
            catch (error) {
                if (error instanceof Error
                    && error.message.startsWith(
                        'Wiki reboot recovery conflict:'
                    )) throw error
                if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
                    throw new Error(
                        'Wiki reboot recovery conflict: existing checkpoint is invalid',
                        { cause: error }
                    )
                }
                if (!await cleanupUnpublishedRecovery(workspace)) {
                    throw new Error(
                        'Wiki reboot recovery conflict: checkpoint manifest is missing'
                    )
                }
            }
            await fileSystem.mkdir(creatingDirectory, { recursive: true })
            try {
                for (const document of canonical) {
                    const target = join(
                        creatingDirectory,
                        ...document.relativePath.split('/')
                    )
                    await fileSystem.mkdir(resolve(target, '..'), {
                        recursive: true,
                    })
                    await writeAtomically(
                        fileSystem,
                        target,
                        await fileSystem.readFile(join(
                            workspace.directory,
                            ...document.relativePath.split('/')
                        ), 'utf8')
                    )
                }
                await writeAtomically(
                    fileSystem,
                    join(creatingDirectory, 'manifest.json'),
                    `${JSON.stringify({
                        version: 1,
                        created: now().toISOString(),
                        sourceMessageIds,
                        eventSourceGroups,
                        documents: canonical.map((document) => ({
                            id: document.id,
                            type: document.type,
                            relativePath: document.relativePath,
                        })),
                    }, null, 2)}\n`
                )
                await fileSystem.rename(creatingDirectory, recoveryDirectory)
            }
            catch (error) {
                await removeRecoveryArtifact(creatingDirectory)
                    .catch(() => undefined)
                throw error
            }
            return { canonicalCount: canonical.length }
        },

        async recordRebootBatchReceipt(input: {
            characterId: string
            chatId: string
            receipt: CanonicalTurnReceipt
        }): Promise<CanonicalTurnReceipt> {
            const receipt = parseCanonicalTurnReceipt(input.receipt)
            const workspace = workspaceFor(input.characterId, input.chatId)
            const manifestFile = join(
                workspace.recoveryDirectory,
                'reboot-batch',
                'manifest.json'
            )
            const manifest = parseRebootRecoveryManifest(JSON.parse(
                await fileSystem.readFile(manifestFile, 'utf8')
            ))
            if (manifest.version !== 1
                || JSON.stringify(manifest.sourceMessageIds)
                    !== JSON.stringify(receipt.sourceMessageIds)
                || !Array.isArray(manifest.documents)
                || !Array.isArray(manifest.eventSourceGroups)) {
                throw new Error('Wiki reboot recovery checkpoint is invalid')
            }
            manifest.receipt = receipt
            await writeAtomically(
                fileSystem,
                manifestFile,
                `${JSON.stringify(manifest, null, 2)}\n`
            )
            return receipt
        },

        async completeRebootBatch(input: {
            characterId: string
            chatId: string
            sourceMessageIds: string[]
        }): Promise<{ removed: boolean }> {
            const workspace = workspaceFor(input.characterId, input.chatId)
            const recoveryDirectory = join(
                workspace.recoveryDirectory,
                'reboot-batch'
            )
            const sourceMessageIds = input.sourceMessageIds.map((id) =>
                required(id, 'Source message ID')
            )
            let manifest: RebootRecoveryManifest
            try {
                manifest = parseRebootRecoveryManifest(JSON.parse(
                    await fileSystem.readFile(
                    join(recoveryDirectory, 'manifest.json'),
                    'utf8'
                )))
            }
            catch (error) {
                if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                    return { removed: false }
                }
                throw error
            }
            if (manifest.version !== 1
                || !matchesRebootSourceMessageIds(
                    manifest.sourceMessageIds,
                    sourceMessageIds
                )) {
                throw new Error('Wiki reboot recovery checkpoint does not match')
            }
            await fileSystem.rm(recoveryDirectory, {
                recursive: true,
                force: true,
            })
            return { removed: true }
        },

        async resolveDocumentFile(input: {
            characterId: string
            chatId: string
            documentId: string
        }): Promise<string> {
            const document = (await loadDocuments(
                input.characterId,
                input.chatId
            )).find((item) => item.id === input.documentId)
            if (!document) throw new Error('Wiki document does not exist')
            const workspace = workspaceFor(input.characterId, input.chatId)
            return join(
                workspace.directory,
                ...document.relativePath.split('/')
            )
        },

        async saveConfirmedTurn(input: {
            characterId: string
            chatId: string
            sourceMessageIds: string[]
            markdown: string
            append?: boolean
            writingLanguage?: WikiWritingLanguage
            retrievalMetadata?: MemoryRetrievalMetadata
            storyOrder?: number
        }): Promise<MarkdownWikiDocument> {
            const sourceMessageIds = input.sourceMessageIds.map((id) =>
                required(id, 'sourceMessageId')
            )
            if (sourceMessageIds.length === 0) {
                throw new Error('Markdown memory requires at least one source')
            }
            const workspace = workspaceFor(input.characterId, input.chatId)
            await fileSystem.mkdir(workspace.eventsDirectory, {
                recursive: true,
            })
            const knownDocuments = await loadDocuments(
                input.characterId,
                input.chatId
            )
            let normalized = normalizeMarkdown(input.markdown)
            const suffix = stableId(sourceMessageIds)
            const file = `turn-${suffix}.md`
            const operationTime = now().toISOString()
            const existingEvent = knownDocuments
                .find((document) => document.id === `event.${suffix}`)
            const retrievalMetadata = input.retrievalMetadata === undefined
                ? existingEvent?.retrievalMetadata
                : normalizeMemoryRetrievalMetadata(input.retrievalMetadata)
            const previousLanguage = existingEvent ? detectWikiWritingLanguage(existingEvent.content) : undefined
            const writingLanguage = normalizeWikiWritingLanguage(input.writingLanguage
                ?? previousLanguage ?? detectWikiWritingLanguage(normalized.content))
            normalized = normalizeMarkdown(localizeWikiHeadings(normalized.content, writingLanguage))
            if (input.append && existingEvent?.type === 'event') {
                if (previousLanguage && writingLanguage !== previousLanguage) {
                    throw new Error('Wiki writing language differs from the existing event; reboot the wiki to change its language.')
                }
                const addition = normalized.content.replace(
                    /^##\s+[^\r\n]+\r?\n*/,
                    ''
                ).trim()
                normalized = normalizeMarkdown([
                    existingEvent.content,
                    `### ${wikiWritingHeadings[writingLanguage].additional}`,
                    addition,
                ].filter(Boolean).join('\n\n'))
            }
            const sequence = existingEvent?.sequence ?? nextEventSequence(knownDocuments)
            const requestedStoryOrder = input.storyOrder !== undefined
                && Number.isFinite(input.storyOrder)
                && input.storyOrder > 0
                ? input.storyOrder
                : undefined
            const storyOrder = existingEvent?.storyOrder ?? requestedStoryOrder
            normalized = normalizeMarkdown(distinctEventTitle(
                normalized.content, knownDocuments, `event.${suffix}`, sequence))
            normalized = normalizeMarkdown(appendKnownDocumentLinks(
                normalized.content,
                knownDocuments,
                `event.${suffix}`,
                writingLanguage
            ))
            const prepared = prepareDocument({
                id: `event.${suffix}`,
                sequence,
                ...(storyOrder !== undefined ? { storyOrder } : {}),
                type: 'event',
                status: 'active',
                title: normalized.title,
                aliases: existingEvent?.aliases ?? [],
                relativePath: `events/${file}`,
                sourceMessageIds,
                updated: operationTime,
                content: normalized.content,
                links: linksFrom(normalized.content),
                created: existingEvent?.created ?? operationTime,
                authoring: 'automatic',
                contextMode: 'auto',
                retrievalMetadata,
                ...(existingEvent?.grade !== undefined ? { grade: existingEvent.grade } : {}),
                ...(existingEvent?.gradeBy ? { gradeBy: existingEvent.gradeBy } : {}),
            })
            await writeAtomically(
                fileSystem,
                join(workspace.eventsDirectory, file),
                prepared.contents
            )
            // Re-analysing a turn renames its event; pages that linked the old title follow it.
            const relinked = existingEvent && existingEvent.title !== prepared.document.title
                ? rewriteInboundWikiLinks(knownDocuments, existingEvent.id, [existingEvent.title], prepared.document.title)
                : []
            await writeInboundLinkRewrites(fileSystem, workspace.directory, relinked, operationTime)
            await rebuildIndex(input.characterId, input.chatId, writingLanguage,
                [`events/${file}`, ...relinked.map(({ document }) => document.relativePath)])
            return prepared.document
        },

        async saveCanonicalDocument(input: {
            characterId: string
            chatId: string
            documentId?: string
            type: CanonicalMarkdownWikiDocumentType
            title: string
            aliases?: string[]
            sourceMessageIds: string[]
            markdown: string
            expectedContentHash?: string
            reviewStatus?: 'unreviewed' | 'reviewed'
            writingLanguage?: WikiWritingLanguage
            retrievalMetadata?: MemoryRetrievalMetadata
        }): Promise<MarkdownWikiDocument> {
            const title = required(input.title, 'Title').trim().slice(0, 160)
            const incomingSources = input.sourceMessageIds.map((id) =>
                required(id, 'sourceMessageId')
            )
            if (incomingSources.length === 0) {
                throw new Error('Canonical wiki document requires at least one source')
            }
            const workspace = workspaceFor(input.characterId, input.chatId)
            const documents = await loadDocuments(
                input.characterId,
                input.chatId
            )
            const existing = input.documentId
                ? documents.find((document) =>
                    document.id === input.documentId)
                : undefined
            if (input.documentId && !existing) {
                throw new Error('Canonical wiki document does not exist')
            }
            if (existing && existing.type !== input.type) {
                throw new Error('Canonical wiki document type cannot change')
            }
            if (existing && input.expectedContentHash
                && existing.contentHash !== input.expectedContentHash) {
                throw new Error(
                    'Wiki document changed since the draft was created'
                )
            }
            const retrievalMetadata = input.retrievalMetadata === undefined
                ? existing?.retrievalMetadata
                : normalizeMemoryRetrievalMetadata(input.retrievalMetadata)
            const suffix = existing?.id.split('.').at(-1)
                ?? stableId([input.type, title.normalize('NFKC').toLocaleLowerCase()])
            const id = existing?.id ?? `${input.type}.${suffix}`
            const folder: Record<CanonicalMarkdownWikiDocumentType, string> = {
                character: 'characters',
                location: 'locations',
                scene: '',
                faction: 'factions',
                creature: 'creatures',
                item: 'items',
                concept: 'concepts',
                other: 'notes',
            }
            const relativePath = existing?.relativePath
                ?? (input.type === 'scene'
                    ? 'current-scene.md'
                    : `${folder[input.type]}/${readableStem(title)}-${suffix}.md`)
            const file = input.type === 'scene'
                ? workspace.sceneFile
                : join(workspace.directory, ...relativePath.split('/'))
            const operationTime = now().toISOString()
            await fileSystem.mkdir(resolve(file, '..'), { recursive: true })
            const reviewFile = join(
                workspace.reviewDirectory,
                `${stableId([id])}.md`
            )
            if (input.reviewStatus === 'unreviewed'
                && existing?.reviewStatus !== 'unreviewed') {
                await fileSystem.mkdir(workspace.reviewDirectory, {
                    recursive: true,
                })
                await writeAtomically(
                    fileSystem,
                    reviewFile,
                    existing ? await fileSystem.readFile(file, 'utf8') : ''
                )
            }
            let normalized = normalizeMarkdown(input.markdown)
            const writingLanguage = normalizeWikiWritingLanguage(input.writingLanguage
                ?? detectWikiWritingLanguage(normalized.content))
            normalized = normalizeMarkdown(localizeWikiHeadings(normalized.content, writingLanguage))
            if (input.type === 'character') {
                normalized = normalizeMarkdown(
                    removeCharacterEventLinksFromRelatedDocuments(
                        normalized.content,
                        documents
                    )
                )
            }
            normalized = normalizeMarkdown(appendKnownDocumentLinks(
                normalized.content,
                input.type === 'character'
                    ? documents.filter((document) => document.type !== 'event')
                    : documents,
                id,
                writingLanguage
            ))
            const prepared = prepareDocument({
                id,
                type: input.type,
                status: 'active',
                title: normalized.title,
                aliases: aliasesForSave({
                    aliases: input.aliases,
                    title: normalized.title,
                    existing,
                }),
                relativePath,
                sourceMessageIds: [...new Set([
                    ...(existing?.sourceMessageIds ?? []),
                    ...incomingSources,
                ])].slice(-96),
                updated: operationTime,
                content: normalized.content,
                links: linksFrom(normalized.content),
                created: existing?.created ?? operationTime,
                authoring: 'ai-assisted',
                reviewStatus: input.reviewStatus ?? 'reviewed',
                contextMode: input.type === 'scene'
                    ? 'always'
                    : existing?.contextMode ?? 'auto',
                retrievalMetadata,
                ...(existing?.grade !== undefined ? { grade: existing.grade } : {}),
                ...(existing?.gradeBy ? { gradeBy: existing.gradeBy } : {}),
            })
            await writeAtomically(fileSystem, file, prepared.contents)
            await rebuildIndex(input.characterId, input.chatId, writingLanguage, [relativePath])
            return prepared.document
        },

        async reviewCanonicalDocument(input: {
            characterId: string
            chatId: string
            documentId: string
            action: 'accept' | 'revert'
            expectedContentHash: string
        }): Promise<MarkdownWikiDocument | {
            id: string
            reverted: true
            deleted: true
        }> {
            const workspace = workspaceFor(input.characterId, input.chatId)
            const document = (await loadDocuments(
                input.characterId,
                input.chatId
            )).find((item) => item.id === required(
                input.documentId,
                'Document ID'
            ))
            if (!document || document.type === 'event'
                || document.status !== 'active') {
                throw new Error('Canonical wiki document does not exist')
            }
            if (document.reviewStatus !== 'unreviewed') {
                throw new Error('Canonical wiki document is not awaiting review')
            }
            if (document.contentHash !== input.expectedContentHash) {
                throw new Error('Wiki document changed since review opened')
            }
            const file = join(
                workspace.directory,
                ...document.relativePath.split('/')
            )
            const reviewFile = join(
                workspace.reviewDirectory,
                `${stableId([document.id])}.md`
            )
            if (input.action === 'revert') {
                const baseline = await fileSystem.readFile(reviewFile, 'utf8')
                if (baseline.length === 0) {
                    const trash = join(
                        workspace.trashDirectory,
                        document.id
                    )
                    await fileSystem.mkdir(trash, { recursive: true })
                    await writeAtomically(
                        fileSystem,
                        join(trash, `${now().toISOString().replace(/[:.]/g, '-')}-${basename(file)}`),
                        await fileSystem.readFile(file, 'utf8')
                    )
                    await fileSystem.rm(file)
                    await fileSystem.rm(reviewFile, { force: true })
                    await rebuildIndex(input.characterId, input.chatId)
                    return {
                        id: document.id,
                        reverted: true as const,
                        deleted: true as const,
                    }
                }
                await writeAtomically(fileSystem, file, baseline)
            }
            else {
                const { contentHash: _contentHash, reviewBaseContent: _base,
                    ...stored } = document
                const accepted = prepareDocument({
                    ...stored,
                    reviewStatus: 'reviewed',
                    updated: now().toISOString(),
                })
                await writeAtomically(fileSystem, file, accepted.contents)
            }
            await fileSystem.rm(reviewFile, { force: true })
            await rebuildIndex(input.characterId, input.chatId)
            const reviewed = (await loadDocuments(
                input.characterId,
                input.chatId
            )).find((item) => item.id === document.id)
            if (!reviewed) throw new Error('Reviewed wiki document disappeared')
            return reviewed.reviewStatus
                ? reviewed
                : { ...reviewed, reviewStatus: 'reviewed' }
        },

        async saveManualDocument(input: {
            characterId: string
            chatId: string
            documentId?: string
            type: MarkdownWikiDocumentType
            title: string
            aliases?: string[]
            markdown: string
            expectedContentHash?: string
            retrievalMetadata?: MemoryRetrievalMetadata
        }): Promise<MarkdownWikiDocument> {
            const title = required(input.title, 'Title').trim().slice(0, 160)
            const allowed: MarkdownWikiDocumentType[] = [
                'character', 'location', 'scene', 'faction', 'creature',
                'item', 'concept', 'other', 'event',
            ]
            if (!allowed.includes(input.type)) {
                throw new Error('Invalid manual wiki document type')
            }
            const workspace = workspaceFor(input.characterId, input.chatId)
            const documents = await loadDocuments(input.characterId, input.chatId)
            const existing = input.documentId
                ? documents.find((document) => document.id === input.documentId)
                : undefined
            if (input.documentId && !existing) {
                throw new Error('Canonical wiki document does not exist')
            }
            if (input.type === 'event' && existing?.type !== 'event') {
                throw new Error('Manual event creation is not allowed')
            }
            if (existing?.type === 'event' && input.type !== 'event') {
                throw new Error('Event documents must keep their type')
            }
            if (existing && input.expectedContentHash
                && existing.contentHash !== input.expectedContentHash) {
                throw new Error(
                    'Wiki document changed since the draft was created'
                )
            }
            const retrievalMetadata = input.retrievalMetadata === undefined
                ? existing?.retrievalMetadata
                : normalizeMemoryRetrievalMetadata(input.retrievalMetadata)
            const operationTime = now().toISOString()
            const suffix = existing?.id.split('.').at(-1)
                ?? stableId([input.type, title, randomUUID()])
            const id = existing?.id ?? `${input.type}.${suffix}`
            const folder: Record<CanonicalMarkdownWikiDocumentType, string> = {
                character: 'characters',
                location: 'locations',
                scene: '',
                faction: 'factions',
                creature: 'creatures',
                item: 'items',
                concept: 'concepts',
                other: 'notes',
            }
            const relativePath = input.type === 'event'
                ? existing!.relativePath
                : input.type === 'scene'
                ? 'current-scene.md'
                : `${folder[input.type]}/${readableStem(title)}-${suffix}.md`
            const file = join(workspace.directory, ...relativePath.split('/'))
            const oldFile = existing
                ? join(workspace.directory, ...existing.relativePath.split('/'))
                : undefined
            if (documents.some((item) =>
                item.relativePath === relativePath && item.id !== existing?.id
            )) {
                throw new Error('A wiki document already owns that path')
            }
            await fileSystem.mkdir(resolve(file, '..'), { recursive: true })
            const normalized = normalizeMarkdown(input.markdown)
            const content = normalized.content.replace(
                /^##\s+.+$/m,
                `## ${title}`
            )
            const prepared = prepareDocument({
                id,
                type: input.type,
                status: 'active',
                title,
                aliases: aliasesForSave({
                    aliases: input.aliases,
                    title,
                    existing,
                }),
                relativePath,
                sourceMessageIds: existing?.sourceMessageIds ?? [],
                created: existing?.created ?? operationTime,
                ...(existing?.sequence !== undefined ? { sequence: existing.sequence } : {}),
                ...(existing?.storyOrder !== undefined ? { storyOrder: existing.storyOrder } : {}),
                updated: operationTime,
                authoring: 'manual',
                content,
                links: linksFrom(content),
                contextMode: input.type === 'event'
                    ? 'auto'
                    : input.type === 'scene'
                    ? 'always'
                    : existing?.contextMode ?? 'auto',
                retrievalMetadata,
                ...(existing?.grade !== undefined ? { grade: existing.grade } : {}),
                ...(existing?.gradeBy ? { gradeBy: existing.gradeBy } : {}),
            })
            await writeAtomically(fileSystem, file, prepared.contents)
            if (oldFile && oldFile !== file) {
                await fileSystem.rm(oldFile)
            }
            // Every page, events included, follows a rename; events link the people they mention.
            if (existing && existing.title !== title) {
                await writeInboundLinkRewrites(fileSystem, workspace.directory,
                    rewriteInboundWikiLinks(documents, existing.id, [existing.title], title), operationTime)
            }
            await rebuildIndex(input.characterId, input.chatId)
            return prepared.document
        },

        async setDocumentContextMode(input: {
            characterId: string
            chatId: string
            documentId: string
            contextMode: MarkdownWikiContextMode
            expectedContentHash?: string
        }): Promise<MarkdownWikiDocument> {
            const workspace = workspaceFor(input.characterId, input.chatId)
            const document = (await loadDocuments(
                input.characterId,
                input.chatId
            )).find((item) => item.id === required(
                input.documentId,
                'Document ID'
            ))
            if (!document) {
                throw new Error('Canonical wiki document does not exist')
            }
            if (document.type === 'event' || document.type === 'scene') {
                throw new Error('This document has a fixed context mode')
            }
            if (!['always', 'auto', 'never'].includes(input.contextMode)) {
                throw new Error('Invalid wiki context mode')
            }
            if (input.expectedContentHash
                && document.contentHash !== input.expectedContentHash) {
                throw new Error(
                    'Wiki document changed since the draft was created'
                )
            }
            const file = join(
                workspace.directory,
                ...document.relativePath.split('/')
            )
            const operationTime = now().toISOString()
            const { contentHash: _contentHash, ...stored } = document
            const prepared = prepareDocument({
                ...stored,
                contextMode: input.contextMode,
                updated: operationTime,
            })
            await writeAtomically(fileSystem, file, prepared.contents)
            await rebuildIndex(input.characterId, input.chatId)
            return prepared.document
        },

        async setDocumentGrade(input: {
            characterId: string
            chatId: string
            documentId: string
            /** 0-9, or null to clear the grade. */
            grade: number | null
            gradeBy?: 'user' | 'ai'
            expectedContentHash?: string
        }): Promise<MarkdownWikiDocument> {
            const workspace = workspaceFor(input.characterId, input.chatId)
            const document = (await loadDocuments(
                input.characterId,
                input.chatId
            )).find((item) => item.id === required(
                input.documentId,
                'Document ID'
            ))
            if (!document) {
                throw new Error('Canonical wiki document does not exist')
            }
            if (input.grade !== null && !isGradeScore(input.grade)) {
                throw new Error('Invalid wiki grade')
            }
            if (input.gradeBy !== undefined
                && input.gradeBy !== 'user' && input.gradeBy !== 'ai') {
                throw new Error('Invalid wiki grade source')
            }
            if (input.expectedContentHash
                && document.contentHash !== input.expectedContentHash) {
                throw new Error(
                    'Wiki document changed since the draft was created'
                )
            }
            // A user-set grade is never overwritten by an AI grade.
            if (document.gradeBy === 'user' && input.gradeBy === 'ai') {
                throw new Error('Wiki grade was set by the user')
            }
            const gradeBy = input.gradeBy ?? 'ai'
            if (input.grade === null
                ? document.grade === undefined
                : document.grade === input.grade && document.gradeBy === gradeBy) {
                return document
            }
            // Grading is metadata: no history snapshot and no `updated` bump.
            const file = join(
                workspace.directory,
                ...document.relativePath.split('/')
            )
            const {
                contentHash: _contentHash,
                grade: _grade,
                gradeBy: _gradeBy,
                ...stored
            } = document
            const prepared = prepareDocument({
                ...stored,
                ...(input.grade === null ? {} : { grade: input.grade, gradeBy }),
            })
            await writeAtomically(fileSystem, file, prepared.contents)
            await rebuildIndex(input.characterId, input.chatId)
            return prepared.document
        },

        /**
         * Writes story times onto events without touching their text. Like grading this is
         * metadata, so `updated` stays; an event changed since the caller read it is skipped.
         */
        async setEventStoryTimes(input: {
            characterId: string
            chatId: string
            updates: ReadonlyArray<{
                documentId: string
                expectedContentHash: string
                storyTime: MemoryStoryTime
            }>
        }): Promise<{ updated: string[]; skipped: string[] }> {
            if (!Array.isArray(input.updates) || input.updates.length > 512) {
                throw new Error('Invalid story time updates')
            }
            const workspace = workspaceFor(input.characterId, input.chatId)
            const documents = new Map((await loadDocuments(input.characterId, input.chatId))
                .map((document) => [document.id, document]))
            const updated: string[] = []
            const skipped: string[] = []
            for (const update of input.updates) {
                const document = documents.get(required(update.documentId, 'Document ID'))
                if (!document || document.type !== 'event' || document.status === 'retracted'
                    || document.contentHash !== update.expectedContentHash) {
                    skipped.push(update.documentId)
                    continue
                }
                const retrievalMetadata = normalizeMemoryRetrievalMetadata({
                    keywords: document.retrievalMetadata?.keywords ?? [],
                    storyTime: update.storyTime,
                })
                const { contentHash: _contentHash, ...stored } = document
                const prepared = prepareDocument({ ...stored, retrievalMetadata })
                await writeAtomically(
                    fileSystem,
                    join(workspace.directory, ...document.relativePath.split('/')),
                    prepared.contents
                )
                updated.push(document.id)
            }
            if (updated.length > 0) await rebuildIndex(input.characterId, input.chatId)
            return { updated, skipped }
        },

        async trashDocument(input: {
            characterId: string
            chatId: string
            documentId: string
        }): Promise<{ id: string; trashed: true }> {
            const workspace = workspaceFor(input.characterId, input.chatId)
            const document = (await loadDocuments(input.characterId, input.chatId))
                .find((item) => item.id === required(input.documentId, 'Document ID'))
            if (!document) throw new Error('Canonical wiki document does not exist')
            if (document.type === 'event') {
                throw new Error('Event documents are read-only')
            }
            const file = join(workspace.directory, ...document.relativePath.split('/'))
            const trash = join(workspace.trashDirectory, document.id)
            await fileSystem.mkdir(trash, { recursive: true })
            const stamp = now().toISOString().replace(/[:.]/g, '-')
            await writeAtomically(
                fileSystem,
                join(trash, `${stamp}-${basename(file)}`),
                await fileSystem.readFile(file, 'utf8')
            )
            await fileSystem.rm(file)
            await rebuildIndex(input.characterId, input.chatId)
            return { id: document.id, trashed: true as const }
        },

        async retractEvent(input: {
            characterId: string
            chatId: string
            documentId: string
            expectedContentHash: string
        }): Promise<MarkdownWikiDocument> {
            const workspace = workspaceFor(input.characterId, input.chatId)
            const documents = await loadDocuments(input.characterId, input.chatId)
            const document = documents.find((item) => item.id === required(
                input.documentId,
                'Document ID'
            ))
            if (!document || document.type !== 'event') {
                throw new Error('Event document does not exist')
            }
            if (document.status !== 'active') {
                throw new Error('Only an active event can be retracted')
            }
            if (document.contentHash !== required(
                input.expectedContentHash,
                'Content hash'
            )) {
                throw new Error('Wiki event changed since it was opened')
            }
            const file = join(
                workspace.directory,
                ...document.relativePath.split('/')
            )
            const { contentHash: _contentHash, ...stored } = document
            const prepared = prepareDocument({
                ...stored,
                status: 'retracted',
                updated: now().toISOString(),
            })
            await fileSystem.rm(file, { force: true })
            await writeInboundLinkRewrites(fileSystem, workspace.directory, rewriteInboundWikiLinks(
                documents.filter((item) => item.id !== document.id), '',
                [document.title, ...document.aliases], null), prepared.document.updated)
            try {
                await rebuildIndex(input.characterId, input.chatId)
            } catch {
                invalidateDocuments(workspace.directory)
            }
            return prepared.document
        },

        async retractEventsBySourceMessages(input: {
            characterId: string
            chatId: string
            sourceMessageIds: string[]
        }): Promise<{ retractedIds: string[] }> {
            const sources = new Set(input.sourceMessageIds.map((id) =>
                required(id, 'Source message ID')
            ))
            if (sources.size === 0) {
                throw new Error('Event retraction requires at least one source message')
            }
            const workspace = workspaceFor(input.characterId, input.chatId)
            const documents = await loadDocuments(input.characterId, input.chatId)
            const matches = documents.filter((document) =>
                document.type === 'event'
                && document.status === 'active'
                && document.sourceMessageIds.some((id) => sources.has(id))
            )
            for (const document of matches) {
                await fileSystem.rm(
                    join(
                        workspace.directory,
                        ...document.relativePath.split('/')
                    ),
                    { force: true }
                )
            }
            // Links to a deleted message's events become plain wording instead of dead links.
            const removed = new Set(matches.map((document) => document.id))
            await writeInboundLinkRewrites(fileSystem, workspace.directory, rewriteInboundWikiLinks(
                documents.filter((document) => !removed.has(document.id)), '',
                matches.flatMap((document) => [document.title, ...document.aliases]), null), now().toISOString())
            if (matches.length > 0) {
                await rebuildIndex(input.characterId, input.chatId)
            }
            return { retractedIds: matches.map((document) => document.id) }
        },

        async detachInheritedSources(characterId: string, chatId: string, sourceChatId: string): Promise<void> {
            const workspace = workspaceFor(characterId, chatId)
            const documents = await loadDocuments(characterId, chatId)
            const origin = stableId([sourceChatId])
            for (const document of documents) {
                if (document.sourceMessageIds.length === 0) continue
                const prepared = prepareDocument({
                    ...document,
                    sourceMessageIds: document.sourceMessageIds.map(id =>
                        id.startsWith('inherited:') ? id : `inherited:${origin}:${id}`),
                })
                await writeAtomically(fileSystem, join(workspace.directory, ...document.relativePath.split('/')), prepared.contents)
            }
            await rebuildIndex(characterId, chatId)
        },

        /**
         * Table of contents for the wiki dock: metadata without page bodies.
         * Non-event pages omit source IDs; the dock reads them with the body.
         */
        async loadCatalog(
            characterId: string,
            chatId: string,
            options: { useCache?: boolean; includeHealth?: boolean } = {},
        ): Promise<MarkdownWikiCatalog> {
            const workspace = workspaceFor(characterId, chatId)
            const documents = options.useCache
                ? await loadDocuments(characterId, chatId)
                : await refreshDocuments(characterId, chatId)
            return {
                mode: 'markdown' as const,
                wikiPath: workspace.directory,
                documents: documents.map(catalogEntry),
                health: options.includeHealth === false
                    ? { danglingLinks: [], unlinkedDocumentIds: [], duplicatePassages: [] }
                    : cachedHealth(workspace.directory, documents),
            }
        },
        /** Full pages for the given IDs; unknown IDs are omitted. */
        async readDocumentBodies(
            characterId: string,
            chatId: string,
            documentIds: readonly string[]
        ): Promise<MarkdownWikiDocument[]> {
            const wanted = new Set(documentIds)
            return (await loadDocuments(characterId, chatId))
                .filter((document) => wanted.has(document.id))
        },
        /** IDs of pages whose title, aliases, path or body contain the query. */
        async searchDocumentIds(
            characterId: string,
            chatId: string,
            query: string
        ): Promise<string[]> {
            return (await loadDocuments(characterId, chatId))
                .filter((document) => matchesWikiSearch(document, query))
                .map((document) => document.id)
        },
        /** Story-summary bullets of active events for the story view. */
        async storySummaries(
            characterId: string,
            chatId: string
        ): Promise<Array<{ id: string; contentHash: string; summary: string[] }>> {
            return (await loadDocuments(characterId, chatId))
                .filter((document) => document.type === 'event' && document.status === 'active')
                .map((document) => ({
                    id: document.id,
                    contentHash: document.contentHash,
                    summary: storySection(document.content),
                }))
                .filter((entry) => entry.summary.length > 0)
        },
        /** Parses the wiki into the cache ahead of the first dock open. */
        async warm(characterId: string, chatId: string): Promise<number> {
            return (await loadDocuments(characterId, chatId)).length
        },
        /** Newest active event from the cached catalog, for save previews. */
        async latestActiveEvent(
            characterId: string,
            chatId: string
        ): Promise<MarkdownWikiDocument | undefined> {
            let latest: MarkdownWikiDocument | undefined
            for (const document of await loadDocuments(characterId, chatId)) {
                if (document.type !== 'event' || document.status !== 'active') continue
                if (!latest
                    || ((document.created || '').localeCompare(latest.created || '')
                        || document.id.localeCompare(latest.id)) > 0) latest = document
            }
            return latest
        },
        async loadView(
            characterId: string,
            chatId: string
        ): Promise<MarkdownWikiView> {
            const workspace = workspaceFor(characterId, chatId)
            const documents = await refreshDocuments(characterId, chatId)
            const withReviewBases = await Promise.all(documents.map(
                async (document) => {
                    if (document.reviewStatus !== 'unreviewed') return document
                    try {
                        const baseline = await fileSystem.readFile(join(
                            workspace.reviewDirectory,
                            `${stableId([document.id])}.md`
                        ), 'utf8')
                        return {
                            ...document,
                            reviewBaseContent: baseline.length > 0
                                ? parseDocument(
                                    baseline,
                                    document.relativePath
                                ).content
                                : '',
                        }
                    }
                    catch (error) {
                        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
                            return document
                        }
                        throw error
                    }
                }
            ))
            return {
                mode: 'markdown' as const,
                wikiPath: workspaceFor(characterId, chatId).directory,
                documents: withReviewBases,
                health: cachedHealth(workspace.directory, documents),
            }
        },

        async replaceAllText(input: {
            characterId: string
            chatId: string
            find: string
            replacement: string
        }): Promise<{ matches: number; documents: number }> {
            if (typeof input.find !== 'string'
                || input.find.length === 0
                || input.find.length > 256) {
                throw new Error('Find text must contain 1-256 characters')
            }
            const find = input.find
            if (typeof input.replacement !== 'string'
                || input.replacement.length > 256) {
                throw new Error('Replacement text is too long')
            }
            if (find === input.replacement) {
                return { matches: 0, documents: 0 }
            }
            const workspace = workspaceFor(input.characterId, input.chatId)
            const documents = await loadDocuments(
                input.characterId,
                input.chatId
            )
            const operationTime = now().toISOString()
            const staged = documents.flatMap((document) => {
                const contentMatches = document.content.split(find).length - 1
                if (contentMatches === 0) return []
                const { contentHash: _contentHash, ...stored } = document
                const content = stored.content.replaceAll(
                    find,
                    input.replacement
                )
                const prepared = prepareDocument({
                    ...stored,
                    title: stored.title.replaceAll(find, input.replacement),
                    content,
                    links: linksFrom(content),
                    updated: operationTime,
                })
                return [{
                    document,
                    matches: contentMatches,
                    file: join(
                        workspace.directory,
                        ...document.relativePath.split('/')
                    ),
                    prepared,
                }]
            })
            if (staged.length === 0) {
                return { matches: 0, documents: 0 }
            }
            const originals = await Promise.all(staged.map(async (item) => ({
                ...item,
                contents: await fileSystem.readFile(item.file, 'utf8'),
            })))
            const written: typeof originals = []
            try {
                for (const item of originals) {
                    await writeAtomically(
                        fileSystem,
                        item.file,
                        item.prepared.contents
                    )
                    written.push(item)
                }
            }
            catch (error) {
                await Promise.allSettled(written.map((item) =>
                    writeAtomically(fileSystem, item.file, item.contents)
                ))
                await refreshDocuments(input.characterId, input.chatId)
                throw error
            }
            await rebuildIndex(input.characterId, input.chatId)
            return {
                matches: staged.reduce(
                    (total, item) => total + item.matches,
                    0
                ),
                documents: staged.length,
            }
        },

        async embeddingCatalog(input: {
            characterId: string; chatId: string; offset?: number; revision?: string
        }): Promise<WikiEmbeddingCatalog> {
            const snapshot = await loadDocuments(input.characterId, input.chatId)
            let catalog = embeddingCatalogCache.get(snapshot)
            if (!catalog) {
                const documents = snapshot
                    .filter(document => document.status === 'active'
                        && document.contextMode !== 'never' && document.type !== 'scene')
                    .sort((a, b) => a.id.localeCompare(b.id))
                const revision = createHash('sha256').update(JSON.stringify(documents.map(
                    document => [document.id, document.contentHash, document.contextMode],
                ))).digest('base64url')
                catalog = { revision, chunks: documents.flatMap(chunkWikiDocument) }
                embeddingCatalogCache.set(snapshot, catalog)
            }
            const { revision, chunks } = catalog
            if (input.revision !== undefined && input.revision !== revision) {
                throw new Error('Embedding catalog revision changed')
            }
            const offset = input.offset ?? 0
            if (!Number.isSafeInteger(offset) || offset < 0 || (offset > 0 && !input.revision)) {
                throw new Error('Invalid embedding catalog offset')
            }
            return { revision, chunks: chunks.slice(offset, offset + 64),
                nextOffset: offset + 64 < chunks.length ? offset + 64 : null }
        },

        async inquire(input: {
            contextSelection?: 'required' | 'auto'
            characterId: string
            chatId: string
            currentInput: string
            fallbackInput?: string
            retrievalLimits?: { candidates: number; directSeeds: number }
            entityHints?: readonly { kind: 'character'; names: readonly string[] }[]
            semanticMatches?: readonly {
                documentId: string
                score: number
                contentHash?: string
                start?: number
                end?: number
            }[]
            sourceMatches?: readonly {
                retrieval?: 'semantic'
                messageId: string
                role: 'user' | 'assistant'
                content: string
                score: number
                occurredAt: number
            }[]
            sourceLimit?: number
            rankedSourceIds?: readonly string[]
            rankedDocumentIds?: readonly string[]
            preferredOpenThread?: string
            perspectiveCharacterIds?: readonly string[]
            perspectiveMode?: 'tag' | 'strict'
            timeline?: { messages: readonly { chatId: string; role: 'user' | 'char' }[] }
            tokenBudget?: {
                target: number
                events?: number
                perSource?: number
                maximum: number
            }
        }) {
            // Recall answers from the catalog at once. Writes no longer rescan
            // the folder, so a background stamp check afterwards picks up pages
            // edited outside the app for the next recall.
            const documents = await loadDocuments(input.characterId, input.chatId)
            setTimeout(() => sweepForExternalEdits(input.characterId, input.chatId), 0)
            return inquireMarkdownDocuments({
                contextSelection: input.contextSelection,
                documents,
                currentInput: input.currentInput,
                ...(input.retrievalLimits ? { retrievalLimits: input.retrievalLimits } : {}),
                ...(input.entityHints ? { entityHints: input.entityHints } : {}),
                ...(input.fallbackInput
                    ? { fallbackInput: input.fallbackInput }
                    : {}),
                ...(input.semanticMatches
                    ? { semanticMatches: input.semanticMatches }
                    : {}),
                ...(input.sourceMatches
                    ? { sourceMatches: input.sourceMatches }
                    : {}),
                ...(input.sourceLimit === undefined
                    ? {}
                    : { sourceLimit: input.sourceLimit }),
                ...(input.rankedSourceIds ? { rankedSourceIds: input.rankedSourceIds } : {}),
                ...(input.rankedDocumentIds ? { rankedDocumentIds: input.rankedDocumentIds } : {}),
                ...(input.preferredOpenThread ? { preferredOpenThread: input.preferredOpenThread } : {}),
                ...(input.perspectiveCharacterIds ? { perspectiveCharacterIds: input.perspectiveCharacterIds } : {}),
                ...(input.perspectiveMode ? { perspectiveMode: input.perspectiveMode } : {}),
                ...(input.tokenBudget
                    ? { tokenBudget: input.tokenBudget }
                    : {}),
                ...(input.timeline ? { timeline: input.timeline } : {}),
            })
        },
    }
}
