import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    notifyBardWikiModelFallback,
    resetBardWikiModelFallbackNoticeHistory,
    resolveBardWikiModelSelection,
} from './wikiModelSelection'

describe('resolveBardWikiModelSelection', () => {
    beforeEach(() => {
        resetBardWikiModelFallbackNoticeHistory()
    })

    it('routes memory and model modes without overrides', () => {
        expect(resolveBardWikiModelSelection({ risuBardModelMode: 'memory' }, {}, () => true)).toEqual({
            mode: 'memory',
        })
        expect(resolveBardWikiModelSelection({ risuBardModelMode: 'model' }, {}, () => true)).toEqual({
            mode: 'model',
        })
    })

    it('returns a preset override when the selected preset exists', () => {
        const result = resolveBardWikiModelSelection(
            { risuBardModelMode: 'preset', risuBardModelPresetId: 'preset-wiki' },
            { modelPresets: [{ id: 'preset-wiki', name: 'Wiki Pro' }] },
            () => false,
        )
        expect(result).toEqual({
            mode: 'memory',
            modelOverride: { kind: 'preset', presetId: 'preset-wiki' },
        })
    })

    it('falls back to sub model with a warning when a preset is unset or deleted', () => {
        const unset = resolveBardWikiModelSelection(
            { risuBardModelMode: 'preset', risuBardModelPresetId: '' },
            { modelPresets: [] },
            () => false,
        )
        expect(unset.mode).toBe('memory')
        expect(unset.modelOverride).toBeUndefined()
        expect(unset.fallbackReason).toBe('preset-unset')
        expect(unset.fallbackMessage).toBeTruthy()

        const missing = resolveBardWikiModelSelection(
            { risuBardModelMode: 'preset', risuBardModelPresetId: 'deleted-preset' },
            { modelPresets: [{ id: 'other', name: 'Other' }] },
            () => false,
        )
        expect(missing.mode).toBe('memory')
        expect(missing.modelOverride).toBeUndefined()
        expect(missing.fallbackReason).toBe('preset-missing')
        expect(missing.fallbackMessage).toBeTruthy()
    })

    it('returns a legacy override when the selected legacy model is available', () => {
        const result = resolveBardWikiModelSelection(
            { risuBardModelMode: 'legacy', risuBardLegacyModelId: 'pluginmodel:::umi-flash' },
            {},
            (id) => id === 'pluginmodel:::umi-flash',
        )
        expect(result).toEqual({
            mode: 'memory',
            modelOverride: { kind: 'legacy', modelId: 'pluginmodel:::umi-flash' },
        })
    })

    it('falls back to sub model with a warning when a legacy model is unset or unavailable', () => {
        const unset = resolveBardWikiModelSelection(
            { risuBardModelMode: 'legacy', risuBardLegacyModelId: '' },
            {},
            () => true,
        )
        expect(unset.mode).toBe('memory')
        expect(unset.fallbackReason).toBe('legacy-unset')
        expect(unset.fallbackMessage).toBeTruthy()

        const missing = resolveBardWikiModelSelection(
            { risuBardModelMode: 'legacy', risuBardLegacyModelId: 'pluginmodel:::disabled-umi' },
            {},
            () => false,
        )
        expect(missing.mode).toBe('memory')
        expect(missing.fallbackReason).toBe('legacy-missing')
        expect(missing.fallbackMessage).toBeTruthy()
    })

    it('deduplicates repeated fallback warnings within the cooldown window', () => {
        const warn = vi.fn()
        const missing = resolveBardWikiModelSelection(
            { risuBardModelMode: 'preset', risuBardModelPresetId: 'gone' },
            { modelPresets: [] },
            () => false,
        )

        notifyBardWikiModelFallback(missing, warn, 'chat-1:preset-missing', 1_000)
        notifyBardWikiModelFallback(missing, warn, 'chat-1:preset-missing', 5_000)
        notifyBardWikiModelFallback(missing, warn, 'chat-1:preset-missing', 20_000)

        expect(warn).toHaveBeenCalledTimes(2)
        expect(warn).toHaveBeenCalledWith(missing.fallbackMessage)
    })
})
