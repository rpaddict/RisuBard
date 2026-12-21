// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInlineBodyEditor } from './inlineBodyEdit'

function setSelectionRange(startNode: Node, startOffset: number, endNode: Node, endOffset: number, backward = false) {
    const sel = window.getSelection()!
    sel.removeAllRanges()
    if (backward) {
        sel.setBaseAndExtent(endNode, endOffset, startNode, startOffset)
    } else {
        sel.setBaseAndExtent(startNode, startOffset, endNode, endOffset)
    }
    return sel
}

afterEach(() => {
    window.getSelection()?.removeAllRanges()
    document.body.replaceChildren()
})

describe('createInlineBodyEditor drag selection around adjacent elements', () => {
    it('opens paragraphs between an illustration and a status bar when drag ends at offset 0 of the status bar', () => {
        const source = [
            '<img="mirko.hero.smile">',
            '"관할 경찰이랑 공공 히어로 쪽에는 내가 대충 연락 넣어 뒀어."',
            '',
            '미르코가 리쿠의 어깨에서 손을 떼고 일어섰다.',
            '',
            '말을 마친 미르코는 팔짱을 꼈다.',
            '[MEMORY|미르코|야적장에서 지킴]',
        ].join('\n')

        let currentSource = source
        const root = document.createElement('span')
        root.innerHTML = [
            '<span data-painter-body style="display: contents">',
            '<div class="mha-pic"><img src="/mirko.png"></div>',
            '\n<mark risu-mark="quote2">“관할 경찰이랑 공공 히어로 쪽에는 내가 대충 연락 넣어 뒀어.”</mark>\n',
            '<p>미르코가 리쿠의 어깨에서 손을 떼고 일어섰다.</p>',
            '<p>말을 마친 미르코는 팔짱을 꼈다.</p>',
            '<div class="memory"><span class="tag">추억</span> 미르코: 야적장에서 지킴</div>',
            '</span>',
        ].join('')
        document.body.appendChild(root)

        const onCommit = vi.fn((next: string) => { currentSource = next })
        const onRejected = vi.fn()
        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit,
            onRejected,
        })

        const quoteText = root.querySelector('mark')!.firstChild as Text
        const memoryTagText = root.querySelector('.memory .tag')!.firstChild as Text
        // Browser drag past the last paragraph often puts focus at offset 0 of the next element.
        setSelectionRange(quoteText, 0, memoryTagText, 0)

        const painterBody = root.querySelector('[data-painter-body]') as HTMLElement
        const handled = editor.handleClick(new MouseEvent('click', { bubbles: true }))
        expect(handled).toBe(false) // event.target is null on synthetic MouseEvent until dispatched

        let clickHandled = false
        root.addEventListener('click', (e) => { clickHandled = editor.handleClick(e) })
        painterBody.dispatchEvent(new MouseEvent('click', { bubbles: true }))

        expect(clickHandled).toBe(true)
        expect(editor.isEditing()).toBe(true)

        const editing = root.querySelector('[data-inline-editing]') as HTMLElement
        expect(editing).not.toBeNull()
        expect(editing.textContent).toContain('관할 경찰')
        expect(editing.textContent).toContain('팔짱을 꼈다.')
        expect(editing.querySelector('.memory')).toBeNull()

        // Edit the third paragraph inside the multi-paragraph session and commit.
        const paragraphs = editing.querySelectorAll('p')
        paragraphs[1].textContent = '말을 마친 미르코는 팔짱을 풀었다.'
        editor.destroy()

        expect(onRejected).not.toHaveBeenCalled()
        expect(onCommit).toHaveBeenCalledOnce()
        expect(currentSource).toContain('말을 마친 미르코는 팔짱을 풀었다.')
        expect(currentSource).toContain('[MEMORY|미르코|야적장에서 지킴]')
    })

    it('trims grazed non-editable status text at the edge of a drag selection', () => {
        const source = [
            '첫 문단입니다.',
            '',
            '둘째 문단입니다.',
            '[MEMORY|미르코|야적장에서 지킴]',
        ].join('\n')

        let currentSource = source
        const root = document.createElement('span')
        root.innerHTML = [
            '<span data-painter-body style="display: contents">',
            '<div class="mha-pic"><img src="/mirko.png"></div>',
            '<p>첫 문단입니다.</p>',
            '<p>둘째 문단입니다.</p>',
            '<div class="memory">추억 미르코: 야적장에서 지킴</div>',
            '</span>',
        ].join('')
        document.body.appendChild(root)

        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit: (next) => { currentSource = next },
            onRejected: vi.fn(),
        })
        let clickHandled = false
        root.addEventListener('click', (e) => { clickHandled = editor.handleClick(e) })

        const p1Text = root.querySelectorAll('p')[0].firstChild as Text
        const memText = root.querySelector('.memory')!.firstChild as Text
        // Drag slightly into the non-editable memory bar.
        setSelectionRange(p1Text, 0, memText, 2)
        root.querySelector('[data-painter-body]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))

        expect(clickHandled).toBe(true)
        expect(editor.isEditing()).toBe(true)
        const editing = root.querySelector('[data-inline-editing]') as HTMLElement
        expect(editing.querySelector('.memory')).toBeNull()
        const sel = window.getSelection()!
        expect(editing.contains(sel.anchorNode)).toBe(true)
        expect(editing.contains(sel.focusNode)).toBe(true)
        editor.destroy()
    })

    it('edits a single paragraph attached to an inline or flex status span inside the same <p>', () => {
        const source = [
            '윗 문단입니다.',
            '',
            '말을 마친 미르코는 팔짱을 꼈다.',
            '[MEMORY|미르코|야적장에서 지킴]',
        ].join('\n')

        let currentSource = source
        const root = document.createElement('span')
        root.innerHTML = [
            '<span data-painter-body style="display: contents">',
            '<p>윗 문단입니다.</p>',
            '<p>말을 마친 미르코는 팔짱을 꼈다.<br><span class="mem" style="display: flex">추억 미르코: 야적장에서 지킴</span></p>',
            '</span>',
        ].join('')
        document.body.appendChild(root)

        const onCommit = vi.fn((next: string) => { currentSource = next })
        const onRejected = vi.fn()
        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit,
            onRejected,
        })
        let clickHandled = false
        root.addEventListener('click', (e) => { clickHandled = editor.handleClick(e) })

        const targetP = root.querySelectorAll('p')[1]
        const textNode = targetP.firstChild as Text
        // Drag over the prose part of the paragraph with attached status span.
        setSelectionRange(textNode, 0, textNode, textNode.data.length)
        targetP.dispatchEvent(new MouseEvent('click', { bubbles: true }))

        expect(clickHandled).toBe(true)
        expect(editor.isEditing()).toBe(true)
        expect(targetP.getAttribute('contenteditable')).toBe('true')
        expect(targetP.querySelector('.mem')!.getAttribute('contenteditable')).toBe('false')

        textNode.data = '말을 마친 미르코는 웃었다.'
        editor.destroy()

        expect(onRejected).not.toHaveBeenCalled()
        expect(onCommit).toHaveBeenCalledOnce()
        expect(currentSource).toBe('윗 문단입니다.\n\n말을 마친 미르코는 웃었다.\n[MEMORY|미르코|야적장에서 지킴]')
    })

    it('preserves drag selection inside a bare text run directly after an illustration div', () => {
        const source = '<img="mirko.hero.smile">\n"관할 경찰에 연락해 뒀어."\n\n다음 문단입니다.'
        let currentSource = source
        const root = document.createElement('span')
        root.innerHTML = [
            '<span data-painter-body style="display: contents">',
            '<div class="mha-pic"><img src="/mirko.png"></div>',
            '\n<mark risu-mark="quote2">“관할 경찰에 연락해 뒀어.”</mark>\n',
            '<p>다음 문단입니다.</p>',
            '</span>',
        ].join('')
        document.body.appendChild(root)

        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit: (next) => { currentSource = next },
            onRejected: vi.fn(),
        })
        let clickHandled = false
        root.addEventListener('click', (e) => { clickHandled = editor.handleClick(e) })

        const quoteText = root.querySelector('mark')!.firstChild as Text
        setSelectionRange(quoteText, 1, quoteText, 6)
        root.querySelector('mark')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))

        expect(clickHandled).toBe(true)
        expect(editor.isEditing()).toBe(true)
        const sel = window.getSelection()!
        expect(sel.isCollapsed).toBe(false)
        expect(sel.toString()).toBe('관할 경찰')
        editor.destroy()
    })

    it('opens selection via handleSelectionClick when a drag starts or ends in card padding outside bodyRoot', () => {
        const source = '첫 문단입니다.\n\n둘째 문단입니다.'
        let currentSource = source
        const card = document.createElement('div')
        const root = document.createElement('span')
        root.innerHTML = '<p>첫 문단입니다.</p><p>둘째 문단입니다.</p>'
        const otherMsg = document.createElement('span')
        otherMsg.innerHTML = '<p>다른 메시지</p>'
        card.append(root)
        document.body.append(card, otherMsg)

        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit: (next) => { currentSource = next },
            onRejected: vi.fn(),
        })

        // Selection inside this message only (even if click fires on outer card).
        const p1 = root.querySelectorAll('p')[0].firstChild as Text
        const p2 = root.querySelectorAll('p')[1].firstChild as Text
        setSelectionRange(p1, 0, p2, p2.data.length)
        expect(editor.handleSelectionClick()).toBe(true)
        expect(editor.isEditing()).toBe(true)
        editor.destroy()

        // Selection spanning into another message must not be hijacked.
        const otherText = otherMsg.querySelector('p')!.firstChild as Text
        setSelectionRange(p1, 0, otherText, otherText.data.length)
        expect(editor.handleSelectionClick()).toBe(false)
        expect(editor.isEditing()).toBe(false)
    })

    it('keeps a locked illustration intact when dragging across paragraphs separated by a bracket directive', () => {
        const source = '윗 문단입니다.\n\n[MHA_IMG|mirko|hero|smile]\n\n아랫 문단입니다.'
        let currentSource = source
        const root = document.createElement('span')
        root.innerHTML = [
            '<span data-painter-body style="display: contents">',
            '<p>윗 문단입니다.</p>',
            '<div class="mha-pic"><img src="/mirko.png"></div>',
            '<p>아랫 문단입니다.</p>',
            '</span>',
        ].join('')
        document.body.appendChild(root)

        const onCommit = vi.fn((next: string) => { currentSource = next })
        const onRejected = vi.fn()
        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit,
            onRejected,
        })
        let clickHandled = false
        root.addEventListener('click', (e) => { clickHandled = editor.handleClick(e) })

        const p1 = root.querySelectorAll('p')[0].firstChild as Text
        const p2 = root.querySelectorAll('p')[1].firstChild as Text
        setSelectionRange(p1, 0, p2, p2.data.length)
        root.querySelector('[data-painter-body]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))

        expect(clickHandled).toBe(true)
        expect(editor.isEditing()).toBe(true)
        const editing = root.querySelector('[data-inline-editing]') as HTMLElement
        expect(editing.querySelector('.mha-pic')!.getAttribute('contenteditable')).toBe('false')

        p2.data = '아랫 문단을 고쳤습니다.'
        editor.destroy()
        expect(onRejected).not.toHaveBeenCalled()
        expect(currentSource).toBe('윗 문단입니다.\n\n[MHA_IMG|mirko|hero|smile]\n\n아랫 문단을 고쳤습니다.')
    })

    it('handles single-paragraph drag ending at offset 0 of the following status div and backward drags', () => {
        const source = '첫 문단입니다.\n\n마지막 문단입니다.\n[MEMORY|미르코|야적장]'
        let currentSource = source
        const root = document.createElement('span')
        root.innerHTML = [
            '<span data-painter-body style="display: contents">',
            '<div class="mha-pic"><img src="/mirko.png"></div>',
            '<p>첫 문단입니다.</p>',
            '<p>마지막 문단입니다.</p>',
            '<div class="memory">추억 미르코: 야적장</div>',
            '</span>',
        ].join('')
        document.body.appendChild(root)

        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit: (next) => { currentSource = next },
            onRejected: vi.fn(),
        })
        let clickHandled = false
        root.addEventListener('click', (e) => { clickHandled = editor.handleClick(e) })

        // Single-paragraph drag ending at offset 0 of .memory (common on triple-click or dragging past last line).
        const p2 = root.querySelectorAll('p')[1]
        const mem = root.querySelector('.memory')!
        setSelectionRange(p2.firstChild!, 0, mem.firstChild!, 0)
        root.querySelector('[data-painter-body]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        expect(clickHandled).toBe(true)
        expect(editor.isEditing()).toBe(true)
        expect(root.querySelector('[data-inline-editing]')).toBe(p2)
        editor.destroy()

        // Backward drag from p2 up to p1.
        const p1 = root.querySelectorAll('p')[0]
        setSelectionRange(p1.firstChild!, 0, p2.firstChild!, (p2.firstChild as Text).data.length, true)
        clickHandled = false
        root.querySelector('[data-painter-body]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        expect(clickHandled).toBe(true)
        expect(editor.isEditing()).toBe(true)
        const editing = root.querySelector('[data-inline-editing]') as HTMLElement
        expect(editing.textContent).toContain('첫 문단입니다.')
        expect(editing.textContent).toContain('마지막 문단입니다.')
        editor.destroy()
    })

    it('locks an inline-displayed widget span inside <p> via fallback and clamps selection away from it', () => {
        const source = '윗 문단입니다.\n\n말을 마친 미르코는 팔짱을 꼈다.\n[MHA_PTS|A-1|+10|사유]'
        let currentSource = source
        const root = document.createElement('span')
        root.innerHTML = [
            '<span data-painter-body style="display: contents">',
            '<p>윗 문단입니다.</p>',
            '<p>말을 마친 미르코는 팔짱을 꼈다.<br><span class="mha-pts" style="display: inline"><b>A-1</b> +10점 <small>사유</small></span></p>',
            '</span>',
        ].join('')
        document.body.appendChild(root)

        const onCommit = vi.fn((next: string) => { currentSource = next })
        const onRejected = vi.fn()
        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit,
            onRejected,
        })
        let clickHandled = false
        root.addEventListener('click', (e) => { clickHandled = editor.handleClick(e) })

        const p1 = root.querySelectorAll('p')[0]
        const ptsText = root.querySelector('.mha-pts b')!.firstChild as Text
        // Drag from p1 into the inline widget span inside p2.
        setSelectionRange(p1.firstChild!, 0, ptsText, 2)
        root.querySelector('[data-painter-body]')!.dispatchEvent(new MouseEvent('click', { bubbles: true }))

        expect(clickHandled).toBe(true)
        expect(editor.isEditing()).toBe(true)
        const editing = root.querySelector('[data-inline-editing]') as HTMLElement
        const lockedSpan = editing.querySelector('.mha-pts') as HTMLElement
        expect(lockedSpan.getAttribute('contenteditable')).toBe('false')
        // Selection end must be clamped out of the locked span.
        const sel = window.getSelection()!
        expect(lockedSpan.contains(sel.focusNode)).toBe(false)

        ;(editing.querySelectorAll('p')[1].firstChild as Text).data = '말을 마친 미르코는 고개를 끄덕였다.'
        editor.destroy()
        expect(onRejected).not.toHaveBeenCalled()
        expect(onCommit).toHaveBeenCalledOnce()
        expect(currentSource).toBe('윗 문단입니다.\n\n말을 마친 미르코는 고개를 끄덕였다.\n[MHA_PTS|A-1|+10|사유]')
    })

    it('opens a drag that started inside bodyRoot and ended outside bodyRoot via handleMouseDown', async () => {
        const source = '첫 문단입니다.\n\n둘째 문단입니다.'
        let currentSource = source
        const root = document.createElement('span')
        root.innerHTML = '<p>첫 문단입니다.</p><p>둘째 문단입니다.</p>'
        const outside = document.createElement('div')
        document.body.append(root, outside)

        const editor = createInlineBodyEditor({
            root,
            getSource: () => currentSource,
            onCommit: (next) => { currentSource = next },
            onRejected: vi.fn(),
        })
        root.addEventListener('mousedown', (e) => editor.handleMouseDown(e))

        const p1 = root.querySelectorAll('p')[0].firstChild as Text
        const p2 = root.querySelectorAll('p')[1].firstChild as Text
        p1.parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }))
        setSelectionRange(p1, 0, p2, p2.data.length)
        outside.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0 }))
        await Promise.resolve()

        expect(editor.isEditing()).toBe(true)
        editor.destroy()
    })
})
