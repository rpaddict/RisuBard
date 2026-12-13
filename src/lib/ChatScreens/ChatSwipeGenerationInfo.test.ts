import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import {
    compactSwipeScriptstateCheckpoints,
    getSwipeScriptstateCheckpoints,
    restoreScriptstateBeforeReroll,
    restoreSelectedSwipeScriptstate,
    snapshotChatScriptstate,
} from '../../ts/chatScriptstateCheckpoint'
import {
    cloneGenerationInfo,
    getSwipeGenerationInfos,
    restoreSelectedSwipeGenerationInfo,
} from '../../ts/chatSwipeGenerationInfo'
import type { Message } from '../../ts/storage/database.svelte'

function createSwipeHarness(initialMessages: Message[], nextGenerations: Array<Message | null>) {
    const source = readFileSync('src/lib/ChatScreens/DefaultChatScreen.svelte', 'utf8')
    const script = source.slice(source.indexOf('>') + 1, source.indexOf('</script>'))
    const parsed = ts.createSourceFile('screen.ts', script, ts.ScriptTarget.Latest, true)
    const targetNames = ['getLastCharMsg', 'reroll', 'unReroll', 'nextSwipe', 'deleteSwipe']
    const functions = parsed.statements.filter(
        (node) => ts.isFunctionDeclaration(node) && targetNames.includes(node.name?.text ?? ''),
    )
    const code = ts.transpileModule(functions.map((node) => node.getText(parsed)).join('\n'), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText

    const chat = { id: 'chat-1', message: structuredClone(initialMessages), scriptstate: undefined as Record<string, string | number | boolean> | undefined }
    const character = { chaId: 'char-1', chatPage: 0, chats: [chat], reloadKeys: 0 }
    let genIndex = 0

    const dependencies = {
        $selectedCharID: 0,
        $doingChat: false,
        preparingInput: false,
        sendingChat: false,
        currentChatGenerating: false,
        inputAssistBusy: false,
        wikiRebootBlocksGeneration: false,
        openMenu: false,
        language: { risuBardInputAssistant: { sendBlocked: '' }, risuBardWikiRebootChatLocked: '' },
        notifyInfo: () => {},
        alertError: () => {},
        DBState: { db: { characters: [character] } },
        safeStructuredClone: <T>(value: T): T => structuredClone(value),
        getSwipeScriptstateCheckpoints,
        compactSwipeScriptstateCheckpoints,
        restoreScriptstateBeforeReroll,
        restoreSelectedSwipeScriptstate,
        snapshotChatScriptstate,
        cloneGenerationInfo,
        getSwipeGenerationInfos,
        restoreSelectedSwipeGenerationInfo,
        sendChatMain: async () => {
            const generated = nextGenerations[genIndex++] ?? null
            if (!generated) return false
            chat.message.push(structuredClone(generated))
            return true
        },
    }

    const factory = new Function(...Object.keys(dependencies), `${code}\nreturn { getLastCharMsg, reroll, unReroll, nextSwipe, deleteSwipe }`)
    const handlers = factory(...Object.values(dependencies)) as {
        getLastCharMsg: () => Message | null
        reroll: () => Promise<void>
        unReroll: () => Promise<void>
        nextSwipe: () => void
        deleteSwipe: () => void
    }

    return { chat, character, ...handlers }
}

describe('DefaultChatScreen swipe generationInfo tracking', () => {
    it('shows each swipe own model when rerolling across different models and swiping between them', async () => {
        const geminiInfo = { model: 'gemini-2.5-pro', generationId: 'gen-gemini', inputTokens: 120, outputTokens: 45 }
        const glmInfo = { model: '[PM] OR-glm-5.4 (OpenRouter 2)', generationId: 'gen-glm', inputTokens: 130, outputTokens: 60 }
        const claudeInfo = { model: 'claude-sonnet-4', generationId: 'gen-claude', inputTokens: 140, outputTokens: 70 }

        const harness = createSwipeHarness(
            [
                { role: 'user', data: '안녕' },
                { role: 'char', data: '제미나이 응답', saying: 'char-1', generationInfo: geminiInfo },
            ],
            [
                { role: 'char', data: 'GLM 응답', saying: 'char-1', generationInfo: glmInfo },
                { role: 'char', data: '클로드 응답', saying: 'char-1', generationInfo: claudeInfo },
            ],
        )

        // First reroll with GLM
        await harness.reroll()
        let msg = harness.getLastCharMsg()!
        expect(msg.swipes).toEqual(['제미나이 응답', 'GLM 응답'])
        expect(msg.swipeId).toBe(1)
        expect(msg.data).toBe('GLM 응답')
        expect(msg.generationInfo).toEqual(glmInfo)

        // Swipe back to 1/2 -> must show Gemini, not GLM
        await harness.unReroll()
        msg = harness.getLastCharMsg()!
        expect(msg.swipeId).toBe(0)
        expect(msg.data).toBe('제미나이 응답')
        expect(msg.generationInfo).toEqual(geminiInfo)

        // Swipe forward to 2/2 -> must show GLM
        harness.nextSwipe()
        msg = harness.getLastCharMsg()!
        expect(msg.swipeId).toBe(1)
        expect(msg.data).toBe('GLM 응답')
        expect(msg.generationInfo).toEqual(glmInfo)

        // Reroll a third time with Claude while viewing 1/2
        await harness.unReroll()
        await harness.reroll()
        msg = harness.getLastCharMsg()!
        expect(msg.swipes).toEqual(['제미나이 응답', 'GLM 응답', '클로드 응답'])
        expect(msg.swipeId).toBe(2)
        expect(msg.generationInfo).toEqual(claudeInfo)

        // Verify all 3 swipes preserve their exact models
        await harness.unReroll()
        expect(harness.getLastCharMsg()!.generationInfo).toEqual(glmInfo)
        await harness.unReroll()
        expect(harness.getLastCharMsg()!.generationInfo).toEqual(geminiInfo)

        // Delete middle swipe (GLM) and verify remaining two
        harness.nextSwipe()
        harness.deleteSwipe()
        msg = harness.getLastCharMsg()!
        expect(msg.swipes).toEqual(['제미나이 응답', '클로드 응답'])
        expect(msg.swipeId).toBe(1)
        expect(msg.data).toBe('클로드 응답')
        expect(msg.generationInfo).toEqual(claudeInfo)

        // Delete Claude swipe -> collapses to single Gemini message
        harness.deleteSwipe()
        msg = harness.getLastCharMsg()!
        expect(msg.swipes).toBeUndefined()
        expect(msg.swipeId).toBeUndefined()
        expect(msg.swipeGenerationInfos).toBeUndefined()
        expect(msg.data).toBe('제미나이 응답')
        expect(msg.generationInfo).toEqual(geminiInfo)
    })

    it('restores original swipeGenerationInfos when reroll generation fails', async () => {
        const geminiInfo = { model: 'gemini-2.5-pro', generationId: 'gen-1' }
        const glmInfo = { model: 'glm-5.4', generationId: 'gen-2' }

        const harness = createSwipeHarness(
            [
                { role: 'user', data: '질문' },
                {
                    role: 'char',
                    data: '제미나이 응답',
                    saying: 'char-1',
                    swipes: ['제미나이 응답', 'GLM 응답'],
                    swipeId: 0,
                    generationInfo: geminiInfo,
                    swipeGenerationInfos: [geminiInfo, glmInfo],
                },
            ],
            [null],
        )

        await harness.reroll()
        const msg = harness.getLastCharMsg()!
        expect(msg.swipes).toEqual(['제미나이 응답', 'GLM 응답'])
        expect(msg.swipeId).toBe(0)
        expect(msg.generationInfo).toEqual(geminiInfo)
        expect(msg.swipeGenerationInfos).toEqual([geminiInfo, glmInfo])
    })

    it('does not misattribute the new model to legacy swipes when rerolling a pre-existing multi-swipe message', async () => {
        const legacyGlm = { model: 'glm-5.4', generationId: 'gen-legacy' }
        const claudeInfo = { model: 'claude-sonnet-4', generationId: 'gen-new' }

        const harness = createSwipeHarness(
            [
                { role: 'user', data: '질문' },
                {
                    role: 'char',
                    data: '기존 2번',
                    saying: 'char-1',
                    swipes: ['기존 1번', '기존 2번'],
                    swipeId: 1,
                    generationInfo: legacyGlm,
                },
            ],
            [{ role: 'char', data: '신규 클로드', saying: 'char-1', generationInfo: claudeInfo }],
        )

        await harness.reroll()
        let msg = harness.getLastCharMsg()!
        expect(msg.swipeId).toBe(2)
        expect(msg.generationInfo).toEqual(claudeInfo)

        await harness.unReroll()
        msg = harness.getLastCharMsg()!
        expect(msg.swipeId).toBe(1)
        expect(msg.generationInfo).toBeUndefined()

        await harness.unReroll()
        msg = harness.getLastCharMsg()!
        expect(msg.swipeId).toBe(0)
        expect(msg.generationInfo).toBeUndefined()
    })
})
