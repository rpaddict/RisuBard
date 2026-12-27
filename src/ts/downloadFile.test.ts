// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    DOWNLOAD_ANCHOR_CLEANUP_MS,
    DOWNLOAD_OBJECT_URL_REVOKE_MS,
    downloadFile,
} from './downloadFile'

describe('downloadFile', () => {
    let urlCounter = 0
    let createObjectURL: ReturnType<typeof vi.fn<typeof URL.createObjectURL>>
    let revokeObjectURL: ReturnType<typeof vi.fn<typeof URL.revokeObjectURL>>
    let originalCreateObjectURL: typeof URL.createObjectURL
    let originalRevokeObjectURL: typeof URL.revokeObjectURL

    beforeEach(() => {
        vi.useFakeTimers()
        urlCounter = 0
        originalCreateObjectURL = URL.createObjectURL
        originalRevokeObjectURL = URL.revokeObjectURL
        createObjectURL = vi.fn<typeof URL.createObjectURL>(() => `blob:test-${++urlCounter}`)
        revokeObjectURL = vi.fn<typeof URL.revokeObjectURL>()
        URL.createObjectURL = createObjectURL
        URL.revokeObjectURL = revokeObjectURL
        document.body.innerHTML = ''
    })

    afterEach(() => {
        URL.createObjectURL = originalCreateObjectURL
        URL.revokeObjectURL = originalRevokeObjectURL
        vi.useRealTimers()
    })

    it('supports repeated downloads without bubbling click to document or prematurely detaching the anchor', async () => {
        const documentClick = vi.fn()
        document.addEventListener('click', documentClick)
        const clicked: Array<{ href: string; download: string }> = []
        const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            clicked.push({ href: this.href, download: this.download })
            this.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        })

        try {
            await downloadFile('lorebook_1.json', '{"data":[1]}')
            await downloadFile('lorebook_2.json', new TextEncoder().encode('{"data":[2]}'))

            expect(clicked).toEqual([
                { href: 'blob:test-1', download: 'lorebook_1.json' },
                { href: 'blob:test-2', download: 'lorebook_2.json' },
            ])
            expect(documentClick).not.toHaveBeenCalled()
            // Anchors stay connected briefly so mobile browsers can start both downloads
            expect(document.body.querySelectorAll('a[download]')).toHaveLength(2)
            expect(revokeObjectURL).not.toHaveBeenCalled()

            vi.advanceTimersByTime(DOWNLOAD_ANCHOR_CLEANUP_MS)
            expect(document.body.querySelectorAll('a[download]')).toHaveLength(0)
            expect(revokeObjectURL).not.toHaveBeenCalled()

            vi.advanceTimersByTime(DOWNLOAD_OBJECT_URL_REVOKE_MS - DOWNLOAD_ANCHOR_CLEANUP_MS)
            expect(revokeObjectURL).toHaveBeenCalledTimes(2)
            expect(revokeObjectURL).toHaveBeenNthCalledWith(1, 'blob:test-1')
            expect(revokeObjectURL).toHaveBeenNthCalledWith(2, 'blob:test-2')
        } finally {
            clickSpy.mockRestore()
            document.removeEventListener('click', documentClick)
        }
    })
})
