import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { writable } from 'svelte/store'

vi.mock(import('./storage/database.svelte'), () => ({
    appVer: '1234.5.67',
    getCurrentCharacter: () => ({}),
    getDatabase: () => ({}),
}) as typeof import('./storage/database.svelte'))

vi.mock(import('./globalApi.svelte'), () => ({
    aiWatermarkingLawApplies: () => false,
    getFileSrc: () => Promise.resolve(''),
}))

vi.mock(import('./stores.svelte'), () => ({
    DBState: { db: { globalChatVariables: {} } },
    selIdState: { selId: 0 },
    selectedCharID: writable(0),
}) as typeof import('./stores.svelte'))

import {
    convertSillyTavernPreset,
    convertStMacrosToCbs,
    convertStRegexScripts,
    isSillyTavernPreset,
    selectSillyTavernPromptOrder,
    type SillyTavernPresetData,
} from './stPresetImport'
import { parsePromptV2Text, parsePromptV2ToggleTree } from './promptV2'
import type { botPreset } from './storage/database.svelte'

function makeBasePreset(): botPreset {
    return {
        name: 'Base',
        mainPrompt: '',
        jailbreak: '',
        globalNote: '',
        temperature: 80,
        maxContext: 4000,
        maxResponse: 300,
        frequencyPenalty: 70,
        PresensePenalty: 70,
        formatingOrder: [],
        promptPreprocess: false,
        bias: [],
        ooba: {} as botPreset['ooba'],
        ainconfig: {} as botPreset['ainconfig'],
        promptTemplate: [],
    }
}

describe('SillyTavern preset import converter', () => {
    it('detects SillyTavern presets and selects character_id 100001 order over 100000', () => {
        const raw: SillyTavernPresetData = {
            prompts: [
                { identifier: 'main', name: 'Main', role: 'system', content: 'Main body' },
                { identifier: 'extra', name: 'Extra', role: 'system', content: 'Extra body' },
            ],
            prompt_order: [
                { character_id: 100000, order: [{ identifier: 'main', enabled: true }] },
                {
                    character_id: 100001,
                    order: [
                        { identifier: 'main', enabled: true },
                        { identifier: 'extra', enabled: false },
                    ],
                },
            ],
        }

        expect(isSillyTavernPreset(raw)).toBe(true)
        expect(isSillyTavernPreset({ name: 'Not ST' })).toBe(false)
        expect(selectSillyTavernPromptOrder(raw.prompt_order)).toHaveLength(2)
    })

    it('converts ST macros to RisuBard CBS while preserving comments and multiline else', () => {
        const input = [
            '{{// keep {{.notAVar}} and {{trim}} inside comments}}{{trim}}',
            '{{.player-instructions =\nHello\n}}',
            '{{roll:1d20}}',
            '{{#if .ariaThinkOpen}}A',
            'B{{else}}C',
            'D{{/if}}',
            '{{#if !.flag}}OFF{{else}}ON{{/if}}',
            'Value: {{.player-instructions}}',
        ].join('\n')

        const converted = convertStMacrosToCbs(input)
        expect(converted).toContain('{{// keep {{.notAVar}} and {{trim}} inside comments}}')
        expect(converted).not.toContain('{{trim}}\n')
        expect(converted).toContain('{{setvar::player-instructions::Hello}}')
        expect(converted).toContain('{{roll::1d20}}')
        expect(converted).toContain('{{getvar::player-instructions}}')
        expect(converted).toContain('\n{{:else}}\nC\nD{{/when}}')
        expect(converted).toContain('OFF{{:else}}ON{{/when}}')
    })

    it('converts blocks into Prompt V2 toggle-gated items, splits chat by injection depth, and maps regex scripts', () => {
        const raw: SillyTavernPresetData = {
            temperature: 0.7,
            frequency_penalty: 0.1,
            presence_penalty: 0.2,
            top_p: 0.85,
            top_k: 40,
            min_p: 0.05,
            top_a: 0.1,
            repetition_penalty: 1.05,
            openai_max_context: '131072',
            openai_max_tokens: 8192,
            assistant_prefill: 'Ready:',
            prompts: [
                { identifier: 'readme', name: 'README', role: 'system', content: '{{// Welcome guide}}{{trim}}' },
                { identifier: 'main', name: 'Main Prompt', role: 'system', content: 'You are GM.' },
                { identifier: 'opt', name: 'Adult = Context', role: 'system', content: 'Mature rules.' },
                { identifier: 'personaDescription', name: 'Persona', marker: true },
                { identifier: 'charDescription', name: 'Char Desc', marker: true },
                { identifier: 'worldInfoBefore', name: 'World Info (before)', marker: true },
                { identifier: 'worldInfoAfter', name: 'World Info (after)', marker: true },
                { identifier: 'chatHistory', name: 'Chat History', marker: true },
                { identifier: 'd4', name: 'Depth 4 Note', role: 'system', content: 'At depth 4', injection_position: 1, injection_depth: 4, injection_order: 100 },
                { identifier: 'd0', name: 'Logic Core', role: 'assistant', content: 'Plan first', injection_position: 1, injection_depth: 0, injection_order: 100 },
            ],
            prompt_order: [{
                character_id: 100001,
                order: [
                    { identifier: 'readme', enabled: false },
                    { identifier: 'main', enabled: true },
                    { identifier: 'opt', enabled: false },
                    { identifier: 'personaDescription', enabled: true },
                    { identifier: 'charDescription', enabled: true },
                    { identifier: 'worldInfoBefore', enabled: true },
                    { identifier: 'worldInfoAfter', enabled: true },
                    { identifier: 'chatHistory', enabled: true },
                    { identifier: 'd4', enabled: true },
                    { identifier: 'd0', enabled: true },
                ],
            }],
            extensions: {
                regex_scripts: [
                    { scriptName: 'Disabled one', findRegex: '/foo/g', replaceString: 'bar', placement: [2], disabled: true, promptOnly: true },
                    { scriptName: 'Fold Thoughts', findRegex: '/<think>(.*?)<\\/think>/gi', replaceString: '<details>$1</details>', placement: [2], disabled: false, markdownOnly: true },
                    { scriptName: 'Strip Prompt', findRegex: '/<think>[\\s\\S]*?<\\/think>/g', replaceString: '', placement: [2], disabled: false, promptOnly: true },
                    { scriptName: 'Clean Input', findRegex: '/^\\s+/g', replaceString: '{{match}}', placement: [1], disabled: false },
                ],
            },
        }

        const result = convertSillyTavernPreset(raw, {
            baseTemplate: makeBasePreset(),
            fileName: 'My Cool Preset.json',
            id: 'preset-st-1',
            toggleGroupLabel: 'ST 프롬프트',
        })

        expect(result.preset.id).toBe('preset-st-1')
        expect(result.preset.name).toBe('My Cool Preset')
        expect(result.preset.description).toContain('[README]\nWelcome guide')
        expect(result.preset.temperature).toBe(70)
        expect(result.preset.frequencyPenalty).toBe(10)
        expect(result.preset.PresensePenalty).toBe(20)
        expect(result.preset.top_p).toBe(0.85)
        expect(result.preset.top_k).toBe(40)
        expect(result.preset.min_p).toBe(0.05)
        expect(result.preset.top_a).toBe(0.1)
        expect(result.preset.repetition_penalty).toBe(1.05)
        expect(result.preset.maxContext).toBe(131072)
        expect(result.preset.maxResponse).toBe(8192)

        // Toggle tree parses cleanly and matches initial ON/OFF defaults
        const tree = parsePromptV2ToggleTree(result.preset.customPromptTemplateToggle ?? '')
        expect(tree.definitions).toHaveLength(4)
        expect(tree.definitions.map((d) => d.label)).toEqual([
            'Main Prompt',
            'Adult - Context',
            'Depth 4 Note',
            'Logic Core',
        ])
        expect(result.initialToggleValues[tree.definitions[0].key]).toBe('1')
        expect(result.initialToggleValues[tree.definitions[1].key]).toBe('0')

        // Prompt template order: main, opt, persona, description, lorebook (once), chat(0..-4), d4, chat(-4..end), d0(bot), postEverything, prefill
        const types = (result.preset.promptTemplate ?? []).map((item) => item.type)
        expect(types).toEqual([
            'plain',
            'plain',
            'persona',
            'description',
            'lorebook',
            'chat',
            'plain',
            'chat',
            'plain',
            'postEverything',
            'plain',
        ])

        const mainBlock = result.preset.promptTemplate![0]
        expect(mainBlock.type === 'plain' && parsePromptV2Text(mainBlock.text).format).toBe('v2')
        const d0Block = result.preset.promptTemplate![8]
        expect(d0Block.type === 'plain' && d0Block.role).toBe('bot')

        // Regex conversion
        expect(result.stats.skippedDisabledRegexCount).toBe(1)
        expect(result.preset.regex).toEqual([
            {
                comment: 'Fold Thoughts',
                in: '<think>(.*?)<\\/think>',
                out: '<details>$1</details>',
                type: 'editdisplay',
                flag: 'gi',
                ableFlag: true,
            },
            {
                comment: 'Strip Prompt',
                in: '<think>[\\s\\S]*?<\\/think>',
                out: '',
                type: 'editprocess',
                flag: 'g',
                ableFlag: true,
            },
            {
                comment: 'Clean Input',
                in: '^\\s+',
                out: '$&',
                type: 'editinput',
                flag: 'g',
                ableFlag: true,
            },
        ])
    })

    it('handles empty regex list safely', () => {
        expect(convertStRegexScripts(undefined)).toEqual({ regex: [], skippedDisabled: 0 })
    })

    it('converts the local ARIA sample preset when present on disk', () => {
        const samplePath = "E:/hepari/downloads/Aria's Realistic Intelligence Assistance 1.0 CC Kimi-Qwen Alternative Reasoning (NanoGPT Method).json"
        if (!existsSync(samplePath)) return

        const raw = JSON.parse(readFileSync(samplePath, 'utf8')) as SillyTavernPresetData
        const result = convertSillyTavernPreset(raw, {
            baseTemplate: makeBasePreset(),
            fileName: "Aria's Realistic Intelligence Assistance 1.0 CC Kimi-Qwen Alternative Reasoning (NanoGPT Method).json",
            id: 'aria-test',
        })

        expect(result.stats.descriptionDocsCount).toBe(2)
        expect(result.stats.toggleCount).toBe(37)
        expect(result.stats.regexCount).toBe(30)
        expect(result.stats.skippedDisabledRegexCount).toBe(1)
        expect(result.preset.maxContext).toBe(1048576)
        expect(result.preset.maxResponse).toBe(64000)

        const tree = parsePromptV2ToggleTree(result.preset.customPromptTemplateToggle ?? '')
        expect(tree.definitions).toHaveLength(37)

        for (const item of result.preset.promptTemplate ?? []) {
            if (item.type === 'plain') {
                expect(parsePromptV2Text(item.text).format).toBe('v2')
                expect(item.text).not.toContain('{{else}}')
                expect(item.text).not.toContain('{{/if}}')
            }
        }
    })
})
