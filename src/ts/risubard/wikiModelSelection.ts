import { language } from 'src/lang'
import type { ModelPreset } from 'src/ts/preset/types'
import {
    normalizeRisuBardModelId,
    normalizeRisuBardModelMode,
    type RisuBardChatSettings,
} from './risuBardSettings'

export type BardWikiModelOverride =
    | { kind: 'preset'; presetId: string }
    | { kind: 'legacy'; modelId: string }

export type BardWikiModelFallbackReason =
    | 'preset-unset'
    | 'preset-missing'
    | 'legacy-unset'
    | 'legacy-missing'

export type BardWikiModelResolution =
    | {
        mode: 'model' | 'memory'
        modelOverride?: BardWikiModelOverride
        fallbackReason?: undefined
        fallbackMessage?: undefined
    }
    | {
        mode: 'memory'
        modelOverride?: undefined
        fallbackReason: BardWikiModelFallbackReason
        fallbackMessage: string
    }

export interface BardWikiModelLookup {
    modelPresets?: readonly Pick<ModelPreset, 'id' | 'name'>[]
}

export function formatBardWikiModelFallbackMessage(
    reason: BardWikiModelFallbackReason,
): string {
    switch (reason) {
        case 'preset-unset':
            return language.risuBardWikiModelPresetUnsetFallback
        case 'preset-missing':
            return language.risuBardWikiModelPresetMissingFallback
        case 'legacy-unset':
            return language.risuBardWikiModelLegacyUnsetFallback
        case 'legacy-missing':
            return language.risuBardWikiModelLegacyMissingFallback
    }
}

export function resolveBardWikiModelSelection(
    settings: Pick<
        RisuBardChatSettings,
        'risuBardModelMode' | 'risuBardModelPresetId' | 'risuBardLegacyModelId'
    >,
    lookup: BardWikiModelLookup,
    isLegacyAvailable: (id: string) => boolean,
): BardWikiModelResolution {
    const mode = normalizeRisuBardModelMode(settings.risuBardModelMode)
    if (mode === 'model') return { mode: 'model' }
    if (mode === 'memory') return { mode: 'memory' }

    if (mode === 'preset') {
        const presetId = normalizeRisuBardModelId(settings.risuBardModelPresetId)
        if (!presetId) {
            return {
                mode: 'memory',
                fallbackReason: 'preset-unset',
                fallbackMessage: formatBardWikiModelFallbackMessage('preset-unset'),
            }
        }
        const exists = (lookup.modelPresets ?? []).some((preset) => preset.id === presetId)
        if (!exists) {
            return {
                mode: 'memory',
                fallbackReason: 'preset-missing',
                fallbackMessage: formatBardWikiModelFallbackMessage('preset-missing'),
            }
        }
        return {
            mode: 'memory',
            modelOverride: { kind: 'preset', presetId },
        }
    }

    const modelId = normalizeRisuBardModelId(settings.risuBardLegacyModelId)
    if (!modelId) {
        return {
            mode: 'memory',
            fallbackReason: 'legacy-unset',
            fallbackMessage: formatBardWikiModelFallbackMessage('legacy-unset'),
        }
    }
    if (!isLegacyAvailable(modelId)) {
        return {
            mode: 'memory',
            fallbackReason: 'legacy-missing',
            fallbackMessage: formatBardWikiModelFallbackMessage('legacy-missing'),
        }
    }
    return {
        mode: 'memory',
        modelOverride: { kind: 'legacy', modelId },
    }
}

const FALLBACK_NOTICE_COOLDOWN_MS = 15_000
const lastFallbackNoticeAt = new Map<string, number>()

export function resetBardWikiModelFallbackNoticeHistory(): void {
    lastFallbackNoticeAt.clear()
}

export function notifyBardWikiModelFallback(
    resolution: BardWikiModelResolution,
    warn: (message: string) => void,
    key = resolution.fallbackReason ?? '',
    now = Date.now(),
): void {
    if (!resolution.fallbackReason || !resolution.fallbackMessage) return
    const previous = lastFallbackNoticeAt.get(key)
    if (previous !== undefined && now - previous < FALLBACK_NOTICE_COOLDOWN_MS) {
        return
    }
    lastFallbackNoticeAt.set(key, now)
    warn(resolution.fallbackMessage)
}
