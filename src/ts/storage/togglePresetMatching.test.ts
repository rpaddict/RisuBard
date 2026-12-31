import { describe, expect, test } from 'vitest'
import type { TogglePreset } from './database.svelte'
import {
    getCompatibleTogglePresets,
    matchTogglePreset,
    sortTogglePresetGroups,
    splitPromptPresetNameVersion,
} from './togglePresetMatching'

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

    test('splits prompt preset names into series prefix, version token, and suffix', () => {
        expect(splitPromptPresetNameVersion('바드 프롬프트 젬4 1.4.14')).toEqual({
            prefix: '바드 프롬프트 젬4',
            version: '1.4.14',
            suffix: '',
            parts: [1, 4, 14],
            seriesKey: '바드 프롬프트 젬4',
        })
        expect(splitPromptPresetNameVersion('바드 프롬프트 젬4 v1.4.10 (수정)')).toEqual({
            prefix: '바드 프롬프트 젬4',
            version: 'v1.4.10',
            suffix: ' (수정)',
            parts: [1, 4, 10],
            seriesKey: '바드 프롬프트 젬4',
        })
        expect(splitPromptPresetNameVersion('커스텀 프롬프트')).toEqual({
            prefix: '커스텀 프롬프트',
            version: '',
            suffix: '',
            parts: null,
            seriesKey: '커스텀 프롬프트',
        })
    })

    test('sorts newer prompt preset versions above older ones while keeping current first and nameless last', () => {
        const sorted = sortTogglePresetGroups([
            { label: '연결된 프롬프트 프리셋 없음', hasPromptName: false, current: false, compatible: true, lastIndex: 9 },
            { label: '바드 프롬프트 젬4 1.4.6', hasPromptName: true, current: false, compatible: true, lastIndex: 8 },
            { label: '바드 프롬프트 젬4 1.4.10', hasPromptName: true, current: false, compatible: true, lastIndex: 2 },
            { label: '바드 프롬프트 젬4 1.4.11', hasPromptName: true, current: false, compatible: true, lastIndex: 3 },
            { label: '바드 프롬프트 젬4 1.4.14', hasPromptName: true, current: false, compatible: true, lastIndex: 4 },
            { label: '옛날 시리즈 3.0', hasPromptName: true, current: false, compatible: true, lastIndex: 1 },
            { label: '바드 프롬프트 젬4 1.4.15', hasPromptName: true, current: true, compatible: true, lastIndex: 0 },
        ])

        expect(sorted.map((group) => group.label)).toEqual([
            '바드 프롬프트 젬4 1.4.15',
            '바드 프롬프트 젬4 1.4.14',
            '바드 프롬프트 젬4 1.4.11',
            '바드 프롬프트 젬4 1.4.10',
            '바드 프롬프트 젬4 1.4.6',
            '옛날 시리즈 3.0',
            '연결된 프롬프트 프리셋 없음',
        ])
    })

    test('orders key-compatible presets in quick list from newest prompt version to oldest while preserving intra-version order', () => {
        const sharedValues = {
            toggle_era_length: '1',
            toggle_era_speed: '1',
            toggle_era_pov: '1',
        }
        const presets: TogglePreset[] = [
            { name: 'sini-sfw', promptPresetName: '바드 프롬프트 젬4 1.4.6', values: sharedValues },
            { name: '2인칭 SFW', promptPresetName: '바드 프롬프트 젬4 1.4.10', values: sharedValues },
            { name: '3인칭-SFW', promptPresetName: '바드 프롬프트 젬4 1.4.10', values: sharedValues },
            { name: '성녀펀치nsfw', promptPresetName: '바드 프롬프트 젬4 1.4.11', values: sharedValues },
            { name: 'mha-nsfw-1', promptPresetName: '바드 프롬프트 젬4 1.4.14', values: sharedValues },
        ]

        const matched = getCompatibleTogglePresets(presets, {
            promptPresetId: 'latest-uuid',
            promptPresetName: '바드 프롬프트 젬4 1.4.15',
            promptToggleKeys: baseToggleKeys,
        })

        expect(matched.map((item) => item.preset.name)).toEqual([
            'mha-nsfw-1',
            '성녀펀치nsfw',
            '2인칭 SFW',
            '3인칭-SFW',
            'sini-sfw',
        ])
    })
})
