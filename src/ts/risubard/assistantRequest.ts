import { requestChatData } from '../process/request/request'
import type { OpenAIChat } from '../process/index.svelte'
import type { RequestPurpose } from '../requestPurpose'
import type { character } from '../storage/database.svelte'
import type { PromptAssistantModel } from './promptAssistant'

export interface AssistantStreamRequestInput {
    formated: OpenAIChat[]
    model: PromptAssistantModel
    signal: AbortSignal
    logPurpose: RequestPurpose
    streaming?: boolean
    currentChar?: character
    onText?: (text: string) => void
}

export async function requestAssistantStreamText(input: AssistantStreamRequestInput): Promise<string> {
    const streaming = input.streaming ?? true
    const response = await requestChatData({
        formated: input.formated,
        bias: {},
        currentChar: input.currentChar,
        useStreaming: streaming,
        noMultiGen: true,
        tools: [],
        disablePromptCache: true,
        logSource: 'other',
        logPurpose: input.logPurpose,
    }, input.model, input.signal)
    if (response.type === 'multiline') throw new Error('지원하지 않는 응답 형식입니다.')
    if (response.type !== 'streaming') {
        if (response.type === 'fail') throw new Error(response.result || '응답을 받지 못했습니다.')
        if (streaming) input.onText?.(response.result)
        return response.result
    }
    const reader = response.result.getReader()
    let text = ''
    try {
        while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (value && typeof value['0'] === 'string') {
                text = value['0']
                if (streaming) input.onText?.(text)
            }
        }
    } finally {
        reader.releaseLock()
    }
    return text
}
