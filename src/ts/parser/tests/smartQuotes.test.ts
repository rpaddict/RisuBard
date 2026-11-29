import markdownit from 'markdown-it'
import { describe, expect, test } from 'vitest'
import { applyRisuSmartQuotes } from '../smartQuotes'

function createParser() {
    const md = markdownit({
        html: true,
        breaks: true,
        linkify: false,
        typographer: true,
        quotes: '\u{E9b0}\u{E9b1}\u{E9b2}\u{E9b3}',
    })
    md.disable(['code'])
    applyRisuSmartQuotes(md)
    return md
}

function renderWithMarks(input: string): string {
    const md = createParser()
    return md
        .render(input.replace(/“|”/g, '"').replace(/‘|’/g, "'"))
        .replace(/\uE9b0/gu, '<mark risu-mark="quote2">“')
        .replace(/\uE9b1/gu, '”</mark>')
        .replace(/\uE9b2/gu, '<mark risu-mark="quote1">‘')
        .replace(/\uE9b3/gu, '’</mark>')
}

describe('risuSmartQuotes', () => {
    test('parses single and double quotes followed directly by Korean particles', () => {
        const html = renderWithMarks(
            "플라스틱 번호판에는 검은 매직으로 '204'라는 숫자가 또렷이 적혀 있었다.\n\n203호 문패에 적힌 '니시즈미'라는 글자와 반대편 205호의 '아키야마' 문패를 눈으로 훑었다."
        )

        expect(html).toContain('<mark risu-mark="quote1">‘204’</mark>라는')
        expect(html).toContain('<mark risu-mark="quote1">‘니시즈미’</mark>라는')
        expect(html).toContain('<mark risu-mark="quote1">‘아키야마’</mark>')
    })

    test('parses quotes ending with punctuation followed by Korean particles', () => {
        const html = renderWithMarks('"정말?"이라고 물으며 "어머!"하며 웃었다.')

        expect(html).toContain('<mark risu-mark="quote2">“정말?”</mark>이라고')
        expect(html).toContain('<mark risu-mark="quote2">“어머!”</mark>하며')
    })

    test('parses dialogue quotes right below an HTML block without a blank line while keeping HTML attributes intact', () => {
        const input = [
            '<div class="portrait-box" style="background-image: url(\'test.png\')"><span>코야마 유즈</span></div>',
            '"어머, 미안해라. 내가 아까 209호라고 했지? 방 배정표를 잘못 봤나 봐. 네 방은 2층 204호야."',
        ].join('\n')

        const html = renderWithMarks(input)

        expect(html).toContain('class="portrait-box"')
        expect(html).toContain("url('test.png')")
        expect(html).toContain(
            '<mark risu-mark="quote2">“어머, 미안해라. 내가 아까 209호라고 했지? 방 배정표를 잘못 봤나 봐. 네 방은 2층 204호야.”</mark>'
        )
    })

    test('does not touch quotes inside style, script, or code blocks and preserves English apostrophes', () => {
        const input = [
            '<style>.box::before { content: "keep"; font-family: \'Noto Sans\'; }</style>',
            'Don\'t touch it\'s apostrophe, "hello world".',
        ].join('\n\n')

        const html = renderWithMarks(input)

        expect(html).toContain('content: "keep"')
        expect(html).toContain("font-family: 'Noto Sans'")
        expect(html).toContain('Don’t touch it’s apostrophe, <mark risu-mark="quote2">“hello world”</mark>.')
    })
})
