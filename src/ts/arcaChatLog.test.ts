// @vitest-environment happy-dom

import { describe, expect, test } from 'vitest'
import {
    buildArcaLogClipboardHtml,
    buildArcaLogPlainText,
    getArcaLogTurnCount,
    hasVisibleArcaLogContent,
    selectArcaLogMessages,
    summarizeArcaLogMessages,
    type ArcaLogRenderedMessage,
} from './arcaChatLog'

describe('Arca chat log message selection', () => {
    const messages = [
        { data: 'greeting', role: 'char' as const },
        { data: 'hello', role: 'user' as const },
        { data: 'hidden', role: 'char' as const, disabled: true },
        { data: 'note', role: 'char' as const, isComment: true },
        { data: 'answer', role: 'char' as const },
        { data: 'follow-up', role: 'user' as const },
    ]

    test('whole-chat mode keeps only active conversation messages', () => {
        const selected = selectArcaLogMessages(messages, { mode: 'all' })

        expect(selected.map(item => [item.number, item.message.data])).toEqual([
            [1, 'greeting'],
            [2, 'hello'],
            [3, 'answer'],
            [4, 'follow-up'],
        ])
    })

    test('page range uses source indices and keeps the greeting on page one only', () => {
        const paged = [
            { data: 'greeting', role: 'char' as const, sourceIndex: -1 },
            { data: 'u1', role: 'user' as const, sourceIndex: 0 },
            { data: 'c1', role: 'char' as const, sourceIndex: 1 },
            { data: 'u2', role: 'user' as const, sourceIndex: 2 },
            { data: 'c2', role: 'char' as const, sourceIndex: 3 },
        ]
        const first = selectArcaLogMessages(paged, { mode: 'page', start: 1, end: 1, pageSize: 2 })
        const second = selectArcaLogMessages(paged, { mode: 'page', start: 2, end: 2, pageSize: 2 })

        expect(first.map(item => item.message.data)).toEqual(['greeting', 'u1', 'c1'])
        expect(second.map(item => item.message.data)).toEqual(['u2', 'c2'])
    })

    test('turn range groups each user message with following character responses', () => {
        const selected = selectArcaLogMessages(messages, { mode: 'turn', start: 2, end: 2 })

        expect(selected.map(item => item.message.data)).toEqual([
            'hello',
            'answer',
        ])
        expect(getArcaLogTurnCount(messages)).toBe(3)
    })

    test('can exclude user messages without changing whole-chat numbering', () => {
        const selected = selectArcaLogMessages(
            messages,
            { mode: 'all' },
            { includeUserMessages: false },
        )

        expect(selected.map(item => [item.number, item.message.data])).toEqual([
            [1, 'greeting'],
            [3, 'answer'],
        ])
    })

    test('messages that render as blank placeholders are not exported', () => {
        const selected = selectArcaLogMessages([
            { data: '{{none}}', role: 'char' as const },
            { data: '   ', role: 'user' as const },
            { data: '{{blank}}', role: 'char' as const },
            { data: 'visible', role: 'char' as const },
        ], { mode: 'all' })

        expect(selected.map(item => item.message.data)).toEqual(['visible'])
    })
})

describe('Arca chat log selection summary', () => {
    test('counts visible characters and HTML or Markdown images', () => {
        expect(summarizeArcaLogMessages([
            { data: '가나다' },
            { data: '![사진](a.png)라마' },
            { data: '<img src="b.png" alt="">바' },
        ])).toEqual({ characters: 6, images: 2 })
    })
})

describe('Arca chat log render readiness', () => {
    test('ignores invisible AI metadata until visible text or visual content exists', () => {
        const body = document.createElement('div')
        body.textContent = '\u200B\u200C\u200D\uFEFF\u2060\u180E'
        expect(hasVisibleArcaLogContent(body)).toBe(false)

        body.innerHTML = '<p>실제 메시지</p>'
        expect(hasVisibleArcaLogContent(body)).toBe(true)

        body.innerHTML = '<img src="data:image/png;base64,AAA" alt="">'
        expect(hasVisibleArcaLogContent(body)).toBe(true)

        body.innerHTML = '<div style="height:48px"><div style="animation:spin 1s linear infinite"></div></div>'
        expect(hasVisibleArcaLogContent(body)).toBe(false)
    })
})

describe('Arca chat log clipboard composition', () => {
    const rendered: ArcaLogRenderedMessage[] = [
        {
            number: 1,
            role: 'char',
            displayName: 'Alice <Admin>',
            badge: 'Model & One',
            iconDataUrl: 'data:image/png;base64,AAA',
            bodyHtml: '<p>First <strong>reply</strong></p>',
            plainText: 'First reply',
        },
        {
            number: 2,
            role: 'user',
            displayName: 'User',
            iconDataUrl: 'data:image/png;base64,BBB',
            bodyHtml: '<p>Second message</p>',
            plainText: 'Second message',
        },
    ]

    test('builds one polished document with escaped labels and one footer', () => {
        const html = buildArcaLogClipboardHtml({
            title: 'Chat <One>',
            messages: rendered,
            showTitleImage: true,
        })

        expect(html).toContain('Chat &lt;One&gt;')
        expect(html).toContain('Alice &lt;Admin&gt;')
        expect(html).toContain('Model &amp; One')
        expect(html).toContain('<p>First <strong>reply</strong></p>')
        expect(html.match(/From RisuBard/g)).toHaveLength(1)
        expect(html.match(/data:image\/png;base64,/g)).toHaveLength(2)
        expect(html.startsWith('<p><br></p>\n<div')).toBe(true)
        expect(html.endsWith('<p><br></p>')).toBe(true)
    })

    test('omits profile images when the shared setting is disabled', () => {
        const html = buildArcaLogClipboardHtml({
            title: 'Chat',
            messages: rendered,
            showTitleImage: false,
        })

        expect(html).not.toContain('data:image/png;base64,')
    })

    test('builds readable plain text in message order', () => {
        expect(buildArcaLogPlainText('Chat One', rendered)).toBe(
            'Chat One\n\n1. Alice <Admin> · Model & One\nFirst reply\n\n2. User\nSecond message',
        )
    })

    test('wraps multi-block messages in collapsible details while keeping title and top preview visible', () => {
        const html = buildArcaLogClipboardHtml({
            title: 'Chat One',
            messages: [
                {
                    number: 1,
                    role: 'char',
                    displayName: 'Alice',
                    badge: 'Gemini',
                    bodyHtml: '<div style="line-height: 1.5;"><p style="margin-bottom: 1em;">첫 번째 문단입니다.</p><p>두 번째 문단은 접혀야 합니다.</p></div>',
                    plainText: '첫 번째 문단입니다.\n두 번째 문단은 접혀야 합니다.',
                },
                {
                    number: 2,
                    role: 'user',
                    displayName: 'User',
                    bodyHtml: '<p>짧은 한 줄</p>',
                    plainText: '짧은 한 줄',
                },
            ],
            collapsibleResponses: true,
            collapseToggleLabel: '펼치기 / 접기',
            paragraphSpacingPercent: 100,
            fontSizePx: 18,
        })

        const host = document.createElement('div')
        host.innerHTML = html
        const detailsList = host.querySelectorAll('details')
        expect(detailsList).toHaveLength(1)

        const summary = detailsList[0].querySelector('summary')!
        expect(summary.textContent).toContain('Alice')
        expect(summary.textContent).toContain('Gemini')
        expect(summary.textContent).toContain('펼치기 / 접기')
        expect(summary.textContent).toContain('첫 번째 문단입니다.')
        expect(summary.textContent).not.toContain('두 번째 문단은 접혀야 합니다.')

        const remainder = detailsList[0].lastElementChild as HTMLElement
        expect(remainder.textContent).toContain('두 번째 문단은 접혀야 합니다.')
        expect(host.textContent).toContain('짧은 한 줄')
    })

    test('keeps responses expanded without details tags when collapsibleResponses is off', () => {
        const html = buildArcaLogClipboardHtml({
            title: 'Chat One',
            messages: [
                {
                    number: 1,
                    role: 'char',
                    displayName: 'Alice',
                    bodyHtml: '<p>First</p><p>Second</p>',
                    plainText: 'First\nSecond',
                },
            ],
            collapsibleResponses: false,
        })

        expect(html).not.toContain('<details')
    })
})
