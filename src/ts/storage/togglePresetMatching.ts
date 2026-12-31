import type { TogglePreset } from './database.svelte'

export type TogglePresetMatchKind = 'id' | 'name' | 'keys' | 'none'

export interface TogglePresetMatchContext {
    promptPresetId?: string
    promptPresetName?: string
    promptToggleKeys?: Iterable<string>
}

export interface MatchedTogglePreset {
    preset: TogglePreset
    match: Exclude<TogglePresetMatchKind, 'none'>
}

export interface PromptPresetNameParts {
    prefix: string
    version: string
    suffix: string
    parts: number[] | null
    seriesKey: string
}

export interface SortableTogglePresetGroup {
    label: string
    hasPromptName: boolean
    current: boolean
    compatible: boolean
    lastIndex: number
}

const VERSION_TOKEN_RE = /(?:^|[\s\-_(/\[])([vV]?\d+\.\d+(?:\.\d+)*|[vV]\d+)(?=$|[\s\-_)/\].,;:])/g

export function splitPromptPresetNameVersion(name?: string): PromptPresetNameParts {
    const raw = (name ?? '').trim()
    if (!raw) {
        return { prefix: '', version: '', suffix: '', parts: null, seriesKey: '' }
    }

    let lastMatch: { start: number; token: string } | null = null
    VERSION_TOKEN_RE.lastIndex = 0
    for (const match of raw.matchAll(VERSION_TOKEN_RE)) {
        const token = match[1]
        if (!token || match.index === undefined) continue
        const start = match.index + (match[0].length - token.length)
        lastMatch = { start, token }
    }

    if (!lastMatch) {
        return {
            prefix: raw,
            version: '',
            suffix: '',
            parts: null,
            seriesKey: raw.toLocaleLowerCase().replace(/\s+/g, ' '),
        }
    }

    const prefix = raw.slice(0, lastMatch.start).trimEnd()
    const version = lastMatch.token
    const suffix = raw.slice(lastMatch.start + version.length)
    const parts = version
        .replace(/^[vV]/, '')
        .split('.')
        .map((segment) => Number.parseInt(segment, 10))
    const seriesKey = prefix
        .replace(/[\s\-_(/\[+]+$/, '')
        .trim()
        .toLocaleLowerCase()
        .replace(/\s+/g, ' ')

    return { prefix, version, suffix, parts, seriesKey }
}

function compareVersionPartsDesc(a: readonly number[], b: readonly number[]): number {
    const length = Math.max(a.length, b.length)
    for (let i = 0; i < length; i++) {
        const av = a[i] ?? 0
        const bv = b[i] ?? 0
        if (av !== bv) return bv - av
    }
    return b.length - a.length
}

/**
 * Sorts toggle preset groups so the current prompt preset stays first,
 * followed by compatible groups and then all others. Within each rank,
 * newer prompt versions appear above older versions of the same series,
 * and more recently saved series appear first.
 */
export function sortTogglePresetGroups<T extends SortableTogglePresetGroup>(groups: readonly T[]): T[] {
    const parsed = groups.map((group) => ({
        group,
        rank: group.current ? 2 : group.compatible ? 1 : 0,
        info: group.hasPromptName ? splitPromptPresetNameVersion(group.label) : null,
    }))

    // Compute per-(rank, seriesKey) recency so the comparator forms a strict weak order.
    const seriesRecency = new Map<string, number>()
    for (const item of parsed) {
        if (!item.info) continue
        const mapKey = `${item.rank}\u0000${item.info.seriesKey}`
        const prev = seriesRecency.get(mapKey) ?? -1
        if (item.group.lastIndex > prev) {
            seriesRecency.set(mapKey, item.group.lastIndex)
        }
    }

    return parsed
        .sort((a, b) => {
            if (a.rank !== b.rank) return b.rank - a.rank
            if (a.group.hasPromptName !== b.group.hasPromptName) {
                return a.group.hasPromptName ? -1 : 1
            }
            if (!a.info || !b.info) {
                return b.group.lastIndex - a.group.lastIndex
            }
            if (a.info.seriesKey !== b.info.seriesKey) {
                const aRecency = seriesRecency.get(`${a.rank}\u0000${a.info.seriesKey}`) ?? a.group.lastIndex
                const bRecency = seriesRecency.get(`${b.rank}\u0000${b.info.seriesKey}`) ?? b.group.lastIndex
                if (aRecency !== bRecency) return bRecency - aRecency
                return b.info.seriesKey.localeCompare(a.info.seriesKey, undefined, { numeric: true })
            }
            if (a.info.parts && b.info.parts) {
                const versionCmp = compareVersionPartsDesc(a.info.parts, b.info.parts)
                if (versionCmp !== 0) return versionCmp
            } else if (a.info.parts || b.info.parts) {
                return a.info.parts ? -1 : 1
            }
            if (a.group.lastIndex !== b.group.lastIndex) {
                return b.group.lastIndex - a.group.lastIndex
            }
            return b.group.label.localeCompare(a.group.label, undefined, { numeric: true })
        })
        .map((item) => item.group)
}

function toKeySet(keys?: Iterable<string>): Set<string> {
    if (!keys) return new Set()
    if (keys instanceof Set) return keys
    return new Set(keys)
}

function isToggleKeyCompatible(
    values: Record<string, string> | undefined,
    currentKeys: Set<string>,
): boolean {
    if (!values || currentKeys.size === 0) return false
    const presetKeys = Object.keys(values).filter((key) => key.startsWith('toggle_'))
    if (presetKeys.length === 0) return false

    let overlap = 0
    for (const key of presetKeys) {
        if (currentKeys.has(key)) overlap += 1
    }
    if (presetKeys.length <= 2) {
        return overlap === presetKeys.length
    }
    return overlap >= 3 && overlap / presetKeys.length >= 0.5
}

export function matchTogglePreset(
    preset: TogglePreset,
    context: TogglePresetMatchContext,
): TogglePresetMatchKind {
    if (preset.promptPresetId && context.promptPresetId && preset.promptPresetId === context.promptPresetId) {
        return 'id'
    }
    if (preset.promptPresetName && context.promptPresetName && preset.promptPresetName === context.promptPresetName) {
        return 'name'
    }
    const currentKeys = toKeySet(context.promptToggleKeys)
    if (isToggleKeyCompatible(preset.values, currentKeys)) {
        return 'keys'
    }
    return 'none'
}

export function isDirectPromptPresetMatch(match: TogglePresetMatchKind): boolean {
    return match === 'id' || match === 'name'
}

export function getCompatibleTogglePresets(
    presets: readonly TogglePreset[] | undefined,
    context: TogglePresetMatchContext,
): MatchedTogglePreset[] {
    if (!presets?.length) return []
    const keySet = toKeySet(context.promptToggleKeys)
    const resolvedContext: TogglePresetMatchContext = {
        promptPresetId: context.promptPresetId,
        promptPresetName: context.promptPresetName,
        promptToggleKeys: keySet,
    }
    const direct: MatchedTogglePreset[] = []
    const compatibleGroups = new Map<string, SortableTogglePresetGroup & { items: MatchedTogglePreset[] }>()
    presets.forEach((preset, index) => {
        const match = matchTogglePreset(preset, resolvedContext)
        if (match === 'id' || match === 'name') {
            direct.push({ preset, match })
        } else if (match === 'keys') {
            const hasPromptName = Boolean(preset.promptPresetName?.trim())
            const key = hasPromptName ? preset.promptPresetName!.trim() : '\u0000'
            let group = compatibleGroups.get(key)
            if (!group) {
                group = {
                    label: hasPromptName ? preset.promptPresetName!.trim() : '',
                    hasPromptName,
                    current: false,
                    compatible: true,
                    lastIndex: index,
                    items: [],
                }
                compatibleGroups.set(key, group)
            } else {
                group.lastIndex = index
            }
            group.items.push({ preset, match })
        }
    })
    const orderedCompatible = sortTogglePresetGroups([...compatibleGroups.values()])
        .flatMap((group) => group.items)
    return [...direct, ...orderedCompatible]
}
