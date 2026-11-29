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
    const compatible: MatchedTogglePreset[] = []
    for (const preset of presets) {
        const match = matchTogglePreset(preset, resolvedContext)
        if (match === 'id' || match === 'name') {
            direct.push({ preset, match })
        } else if (match === 'keys') {
            compatible.push({ preset, match })
        }
    }
    return [...direct, ...compatible]
}
