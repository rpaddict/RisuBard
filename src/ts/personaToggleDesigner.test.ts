import { describe, expect, test } from 'vitest'
import {
    buildPersonaToggleBranchesSnippet,
    buildPersonaToggleEditorMeta,
    findDuplicatePersonaToggleKeys,
    parsePersonaToggleItems,
    parsePersonaToggleTree,
    sanitizeToggleKey,
    serializePersonaToggleItems,
    suggestPersonaToggleKey,
} from './personaToggleDesigner'
import { getEffectivePersonaToggleTemplate } from './personaScopes'

describe('personaToggleDesigner', () => {
    test('round-trips switch, select, text, textarea, group, divider, and caption items', () => {
        const template = [
            '=스티브 설정=group',
            'steve_age=연령=select=소년,어른',
            'steve_glasses=안경 착용',
            'steve_title=칭호=text',
            'steve_memo=추가 배경=textarea',
            '=구분선=divider',
            '=연령에 따라 외형과 말투가 달라집니다=caption',
            '==groupEnd',
        ].join('\n')

        const items = parsePersonaToggleItems(template)
        expect(items.map((item) => item.kind)).toEqual([
            'group',
            'select',
            'switch',
            'text',
            'textarea',
            'divider',
            'caption',
            'groupEnd',
        ])
        expect(items[1]).toMatchObject({
            key: 'steve_age',
            label: '연령',
            options: ['소년', '어른'],
        })

        const serialized = serializePersonaToggleItems(items)
        expect(serialized).toBe(template)
        const tree = parsePersonaToggleTree(serialized)
        expect(tree.items).toHaveLength(1)
        expect(tree.definitions).toHaveLength(4)
    })

    test('sanitizes toggle keys and suggests non-colliding keys', () => {
        expect(sanitizeToggleKey(' toggle_steve age=1 ')).toBe('steve_age1')
        expect(suggestPersonaToggleKey(['mode', 'mode_2'], 'mode')).toBe('mode_3')
    })

    test('detects duplicate keys across value toggles', () => {
        const items = parsePersonaToggleItems([
            'steve_age=연령=select=소년,어른',
            'steve_age=중복 키',
            'other=다른 항목',
        ].join('\n'))
        expect([...findDuplicatePersonaToggleKeys(items)]).toEqual(['steve_age'])
    })

    test('builds branch snippets for select, switch, and text toggles', () => {
        const [selectItem, switchItem, textItem] = parsePersonaToggleItems([
            'steve_age=연령=select=소년,어른',
            'steve_scar=흉터',
            'steve_nick=별명=text',
        ].join('\n'))

        expect(buildPersonaToggleBranchesSnippet(selectItem)).toBe(
            '{{#if {{equal::{{getglobalvar::toggle_steve_age}}::0}}}}\n소년\n{{/if}}\n'
            + '{{#if {{equal::{{getglobalvar::toggle_steve_age}}::1}}}}\n어른\n{{/if}}',
        )
        expect(buildPersonaToggleBranchesSnippet(switchItem)).toBe(
            '{{#if {{equal::{{getglobalvar::toggle_steve_scar}}::1}}}}\n\n{{/if}}',
        )
        expect(buildPersonaToggleBranchesSnippet(textItem)).toBe('{{getglobalvar::toggle_steve_nick}}')
    })

    test('builds visual CBS metadata including select option labels', () => {
        const meta = buildPersonaToggleEditorMeta([
            '=스티브=group',
            'steve_age=연령=select=소년,어른',
            'steve_glasses=안경',
            '==groupEnd',
        ].join('\n'))

        expect(meta.variableLabels).toEqual({
            toggle_steve_age: '스티브 / 연령',
            toggle_steve_glasses: '스티브 / 안경',
        })
        expect(meta.switchVariables).toEqual(['toggle_steve_glasses'])
        expect(meta.selectOptionLabels).toEqual({
            toggle_steve_age: ['소년', '어른'],
        })
    })

    test('resolves active persona toggle template with chat binding taking precedence over global selection', () => {
        const db = {
            personas: [
                { id: 'global-steve', name: '스티브', icon: '', personaPrompt: '', customModuleToggle: 'steve_age=연령=select=소년,어른' },
                { id: 'global-other', name: '다른 사람', icon: '', personaPrompt: '' },
            ],
            selectedPersona: 1,
        }
        const character = {
            personas: [
                { id: 'char-steve', name: '스티브(전용)', icon: '', personaPrompt: '', customModuleToggle: 'char_age=버전=select=초기,후기' },
            ],
        } as any

        expect(getEffectivePersonaToggleTemplate(db, character, { bindedPersona: '' })).toBe('')
        expect(getEffectivePersonaToggleTemplate({ ...db, selectedPersona: 0 }, character, { bindedPersona: '' }))
            .toBe('steve_age=연령=select=소년,어른')
        expect(getEffectivePersonaToggleTemplate(db, character, { bindedPersona: 'char-steve' }))
            .toBe('char_age=버전=select=초기,후기')
        expect(getEffectivePersonaToggleTemplate(db, character, { bindedPersona: 'global-steve' }))
            .toBe('steve_age=연령=select=소년,어른')
    })
})
