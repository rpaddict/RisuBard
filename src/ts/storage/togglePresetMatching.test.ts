import { describe, expect, test } from 'vitest'
import type { TogglePreset } from './database.svelte'
import { getCompatibleTogglePresets, matchTogglePreset } from './togglePresetMatching'

describe('togglePresetMatching', () => {
    const baseToggleKeys = [
        'toggle_era_length',
        'toggle_era_speed',
        'toggle_era_input',
        'toggle_era_pov',
        'toggle_custom_genre',
        'toggle_negative_genre',
    ]

    test('matches by stable promptPresetId even after the prompt preset is renamed', () => {
        const preset: TogglePreset = {
            name: '3인칭',
            promptPresetId: 'preset-uuid-1',
            promptPresetName: '바드 프롬프트 젬 0.4.7',
            values: { toggle_era_pov: '2' },
        }

        expect(matchTogglePreset(preset, {
            promptPresetId: 'preset-uuid-1',
            promptPresetName: '바드 프롬프트 젬 0.5',
            promptToggleKeys: baseToggleKeys,
        })).toBe('id')
    })

    test('matches older version presets by toggle key compatibility when re-imported with a new id and version name', () => {
        const olderVersionPreset: TogglePreset = {
            name: '2인칭',
            promptPresetId: 'old-uuid',
            promptPresetName: '바드 프롬프트 젬 0.4.3',
            values: {
                toggle_era_length: '1',
                toggle_era_speed: '2',
                toggle_era_input: '0',
                toggle_era_pov: '1',
                toggle_removed_in_v5: '1',
            },
        }
        const unrelatedPreset: TogglePreset = {
            name: '다른 프리셋',
            promptPresetId: 'other-uuid',
            promptPresetName: '완전 다른 프롬프트',
            values: {
                toggle_other_a: '1',
                toggle_other_b: '1',
                toggle_other_c: '1',
                toggle_other_d: '1',
            },
        }

        const matched = getCompatibleTogglePresets([olderVersionPreset, unrelatedPreset], {
            promptPresetId: 'new-uuid',
            promptPresetName: '바드 프롬프트 젬 0.5',
            promptToggleKeys: baseToggleKeys,
        })

        expect(matched).toEqual([{ preset: olderVersionPreset, match: 'keys' }])
    })

    test('orders direct id/name matches before key-compatible matches', () => {
        const compatible: TogglePreset = {
            name: '구버전 2인칭',
            promptPresetName: '바드 프롬프트 젬 0.4.7',
            values: {
                toggle_era_length: '1',
                toggle_era_speed: '1',
                toggle_era_pov: '1',
            },
        }
        const current: TogglePreset = {
            name: '신버전 3인칭',
            promptPresetId: 'new-uuid',
            promptPresetName: '바드 프롬프트 젬 0.5',
            values: { toggle_era_pov: '2' },
        }

        const matched = getCompatibleTogglePresets([compatible, current], {
            promptPresetId: 'new-uuid',
            promptPresetName: '바드 프롬프트 젬 0.5',
            promptToggleKeys: baseToggleKeys,
        })

        expect(matched.map((item) => item.preset.name)).toEqual(['신버전 3인칭', '구버전 2인칭'])
        expect(matched.map((item) => item.match)).toEqual(['id', 'keys'])
    })
})
