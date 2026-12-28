import { describe, expect, test, vi } from 'vitest'

const vars = new Map<string, string>()

vi.mock('./parser/chatVar.svelte', () => ({
    getChatVar: (key: string) => vars.get(key) ?? 'null',
    setChatVar: (key: string, value: string) => {
        vars.set(key, value)
        return true
    },
}))

import {
    applyOnboardingAnswers,
    createOnboarding,
    createOnboardingQuestion,
    getActiveOnboarding,
    getOptionValue,
    isOnboardingPending,
    isQuestionAnswered,
    normalizeOnboarding,
    parseMultipleValue,
    readFormAnswers,
    readOnboardingVar,
    stringifyMultipleValue,
    toggleMultipleValue,
} from './onboarding'
import type { character, Chat } from './storage/database.svelte'

describe('onboarding', () => {
    test('normalizeOnboarding returns undefined when a card has no onboarding', () => {
        expect(normalizeOnboarding(undefined)).toBeUndefined()
        expect(normalizeOnboarding('form')).toBeUndefined()
    })

    test('normalizeOnboarding keeps full v2026.12.240 onboarding fields', () => {
        const onboarding = {
            enabled: true,
            mode: 'html' as const,
            title: 'Start',
            description: 'Pick a path',
            html: '<div risu-change-var-name="path" risu-change-var-value="a">A</div>',
            fullCustomHTML: true,
            floatingButton: true,
            floatingButtonHTML: '<button>Menu</button>',
            questions: [{
                id: 'q1',
                title: 'Difficulty',
                description: 'How tough?',
                type: 'single' as const,
                varName: 'difficulty',
                required: true,
                placeholder: '',
                options: [{ label: 'Normal', value: 'normal' }],
            }],
        }
        expect(normalizeOnboarding(onboarding)).toEqual(onboarding)
    })

    test('normalizeOnboarding coerces malformed fields safely', () => {
        const normalized = normalizeOnboarding({
            enabled: true,
            mode: 'invalid' as any,
            fullCustomHTML: 'yes' as any,
            floatingButtonHTML: 123 as any,
            questions: [{ type: 'unknown' as any, varName: 'v', options: [{ label: 'A' } as any] } as any],
        })
        expect(normalized).toMatchObject({
            enabled: true,
            mode: 'form',
            fullCustomHTML: false,
            floatingButton: false,
            floatingButtonHTML: '',
        })
        expect(normalized?.questions[0]).toMatchObject({
            type: 'single',
            varName: 'v',
            options: [{ label: 'A', value: '' }],
        })
        expect(normalized?.questions[0].id).toBeTruthy()
    })

    test('getActiveOnboarding and isOnboardingPending check mode, content, group, placeholder, and done flag', () => {
        const formOnboarding = createOnboarding()
        formOnboarding.questions.push(createOnboardingQuestion())
        const char = { type: 'character', onboarding: formOnboarding } as unknown as character
        const chat = { message: [] } as unknown as Chat

        expect(getActiveOnboarding(char)).toBe(formOnboarding)
        expect(isOnboardingPending(char, chat)).toBe(true)
        expect(isOnboardingPending(char, { ...chat, _placeholder: true })).toBe(false)
        expect(isOnboardingPending(char, { ...chat, onboardingDone: true })).toBe(false)
        expect(getActiveOnboarding(undefined)).toBeNull()

        const emptyHtml = { ...createOnboarding(), mode: 'html' as const, html: '   ' }
        expect(getActiveOnboarding({ type: 'character', onboarding: emptyHtml } as unknown as character)).toBeNull()
        const validHtml = { ...createOnboarding(), mode: 'html' as const, html: '<div>Hi</div>' }
        expect(getActiveOnboarding({ type: 'character', onboarding: validHtml } as unknown as character)).toBe(validHtml)
    })

    test('multiple choice helpers toggle and serialize JSON arrays', () => {
        let val = toggleMultipleValue(undefined, 'a')
        expect(val).toBe(stringifyMultipleValue(['a']))
        val = toggleMultipleValue(val, 'b')
        expect(parseMultipleValue(val)).toEqual(['a', 'b'])
        val = toggleMultipleValue(val, 'a')
        expect(parseMultipleValue(val)).toEqual(['b'])
    })

    test('applyOnboardingAnswers writes vars and marks chat done', () => {
        vars.clear()
        const chat = { message: [] } as unknown as Chat
        applyOnboardingAnswers(chat, { route: 'forest', emptyKey: 'ok' })
        expect(chat.onboardingDone).toBe(true)
        expect(readOnboardingVar('route')).toBe('forest')
        expect(readOnboardingVar('unset')).toBeUndefined()

        const q = { ...createOnboardingQuestion(), varName: 'route', required: true }
        expect(readFormAnswers([q])).toEqual({ route: 'forest' })
        expect(isQuestionAnswered(q, { route: 'forest' })).toBe(true)
        expect(isQuestionAnswered(q, { route: '   ' })).toBe(false)
        expect(getOptionValue({ label: 'Forest', value: '' })).toBe('Forest')
        expect(getOptionValue({ label: 'Forest', value: 'forest' })).toBe('forest')
    })
})
