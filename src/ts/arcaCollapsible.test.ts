// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest'
import {
    resolveArcaCollapsibleSeamGapPx,
    splitArcaResponsePreview,
} from './arcaCollapsible'

describe('resolveArcaCollapsibleSeamGapPx', () => {
    it('scales with font size and paragraph spacing with a 12px floor', () => {
        expect(resolveArcaCollapsibleSeamGapPx(18, 100)).toBe(18)
        expect(resolveArcaCollapsibleSeamGapPx(20, 150)).toBe(30)
        expect(resolveArcaCollapsibleSeamGapPx(18, 0)).toBe(12)
    })
})

describe('splitArcaResponsePreview', () => {
    it('splits multi-paragraph prose wrapped in a line-height container and strips trailing preview margin', () => {
        const bodyHtml = '<div style="line-height: 1.43;">'
            + '<p style="line-height: 1.43; margin-bottom: 1em;">첫 번째 문단입니다. 아침 햇살이 창문을 넘어 방 안으로 길게 들어왔습니다.</p>'
            + '<p style="line-height: 1.43; margin-bottom: 1em;">두 번째 문단입니다. 탁자 위 찻잔에서는 여전히 옅은 김이 피어오르고 있었습니다.</p>'
            + '<p style="line-height: 1.43;">세 번째 문단은 접힌 영역으로 내려가야 합니다.</p>'
            + '</div>'

        const split = splitArcaResponsePreview(bodyHtml, 18)

        expect(split.collapsible).toBe(true)
        expect(split.hasDecoratedWrapper).toBe(false)
        expect(split.previewHtml).toContain('첫 번째 문단입니다.')
        expect(split.previewHtml).toContain('두 번째 문단입니다.')
        expect(split.previewHtml).not.toContain('세 번째 문단은')
        expect(split.remainderHtml).toContain('세 번째 문단은')
        expect(split.remainderHtml).not.toContain('첫 번째 문단입니다.')
        expect(split.previewHtml).toContain('line-height: 1.43')
        expect(split.remainderHtml).toContain('line-height: 1.43')

        const previewBox = document.createElement('div')
        previewBox.innerHTML = split.previewHtml
        const previewParagraphs = previewBox.querySelectorAll('p')
        expect(previewParagraphs).toHaveLength(2)
        expect(previewParagraphs[0].style.marginBottom).toBe('1em')
        expect(previewParagraphs[1].style.marginBottom).toMatch(/^0(?:px)?$/)

        const remainderBox = document.createElement('div')
        remainderBox.innerHTML = split.remainderHtml
        const firstRemainder = remainderBox.querySelector('p')!
        expect(firstRemainder.style.marginTop).toMatch(/^0(?:px)?$/)
    })

    it('keeps a single leading visual block in preview and folds following content', () => {
        const bodyHtml = '<div style="line-height: 1.43;">'
            + '<p style="text-align: center; margin-bottom: 1em;"><img src="data:image/webp;base64,HUD" alt=""></p>'
            + '<p style="margin-bottom: 1em;">첫 번째 서술 문단입니다.</p>'
            + '<p><img src="data:image/webp;base64,SECOND" alt=""></p>'
            + '</div>'

        const split = splitArcaResponsePreview(bodyHtml, 18)

        expect(split.collapsible).toBe(true)
        expect(split.previewHtml).toContain('data:image/webp;base64,HUD')
        expect(split.previewHtml).not.toContain('첫 번째 서술 문단입니다.')
        expect(split.remainderHtml).toContain('첫 번째 서술 문단입니다.')
        expect(split.remainderHtml).toContain('data:image/webp;base64,SECOND')
    })

    it('stops before a second-block image once enough opening text is already shown', () => {
        const bodyHtml = '<p style="margin-bottom: 1em;">'
            + '이미 꽤 긴 도입 문단이 위에 있어서 그림까지 펼치지 않아도 응답의 시작 내용을 충분히 파악할 수 있습니다.'
            + '</p>'
            + '<p style="margin-bottom: 1em;"><img src="data:image/png;base64,PIC" alt=""></p>'
            + '<p>마지막 문단입니다.</p>'

        const split = splitArcaResponsePreview(bodyHtml, 18)

        expect(split.collapsible).toBe(true)
        expect(split.previewHtml).toContain('이미 꽤 긴 도입 문단이')
        expect(split.previewHtml).not.toContain('data:image/png;base64,PIC')
        expect(split.remainderHtml).toContain('data:image/png;base64,PIC')
        expect(split.remainderHtml).toContain('마지막 문단입니다.')
    })

    it('leaves a single short paragraph uncollapsed', () => {
        const bodyHtml = '<div style="line-height: 1.43;"><p>짧은 한 줄 응답입니다.</p></div>'
        const split = splitArcaResponsePreview(bodyHtml, 18)

        expect(split.collapsible).toBe(false)
        expect(split.remainderHtml).toBe('')
    })

    it('splits a long single paragraph separated by multiple line breaks', () => {
        const bodyHtml = '<p style="line-height: 1.5;">'
            + '첫 번째 줄은 장면의 도입을 길게 설명하는 문장입니다. 바람이 불어오고 있습니다.<br>'
            + '두 번째 줄에서도 서사가 이어지며 인물의 표정과 주변 풍경을 자세히 묘사합니다.<br>'
            + '세 번째 줄부터는 접힌 본문 안으로 들어가서 펼쳤을 때 보이게 됩니다.'
            + '</p>'

        const split = splitArcaResponsePreview(bodyHtml, 18)

        expect(split.collapsible).toBe(true)
        expect(split.previewHtml).toContain('첫 번째 줄은')
        expect(split.remainderHtml).toContain('세 번째 줄부터는')
    })

    it('splits decorated container wrappers seamlessly across top and bottom halves', () => {
        const bodyHtml = '<div style="background: #181a24; border: 1px solid #333; border-radius: 10px; padding: 16px;">'
            + '<p style="margin-bottom: 1em;">박스 안 첫 번째 문단입니다. 충분히 긴 내용으로 구성합니다.</p>'
            + '<p>박스 안 두 번째 문단입니다.</p>'
            + '</div>'

        const split = splitArcaResponsePreview(bodyHtml, 18)

        expect(split.collapsible).toBe(true)
        expect(split.hasDecoratedWrapper).toBe(true)

        const topHost = document.createElement('div')
        topHost.innerHTML = split.previewHtml
        const topBox = topHost.firstElementChild as HTMLElement
        expect(topBox.style.borderBottom).toMatch(/^0(?:px)?$/)
        expect(topBox.style.paddingBottom).toBe('18px')

        const bottomHost = document.createElement('div')
        bottomHost.innerHTML = split.remainderHtml
        const bottomBox = bottomHost.firstElementChild as HTMLElement
        expect(bottomBox.style.borderTop).toMatch(/^0(?:px)?$/)
        expect(bottomBox.style.paddingTop).toMatch(/^0(?:px)?$/)
    })

    it('never places a leading nested details block inside the preview summary', () => {
        const bodyHtml = '<details><summary>상태창</summary><p>HP 100</p></details><p>본문입니다.</p>'
        const split = splitArcaResponsePreview(bodyHtml, 18)

        expect(split.collapsible).toBe(true)
        expect(split.previewHtml).toBe('')
        expect(split.remainderHtml).toContain('<details><summary>상태창</summary>')
        expect(split.remainderHtml).toContain('본문입니다.')
    })
})
