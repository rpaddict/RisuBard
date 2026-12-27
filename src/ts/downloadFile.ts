export const DOWNLOAD_ANCHOR_CLEANUP_MS = 1000
export const DOWNLOAD_OBJECT_URL_REVOKE_MS = 60000

export async function downloadFile(name: string, dat: Uint8Array | ArrayBuffer | string) {
    if (typeof dat === 'string') {
        // The browser Buffer polyfill collects UTF-8 bytes in a JS array, which
        // throws "Invalid array length" past ~100 MB (large chat exports on phones).
        dat = new TextEncoder().encode(dat)
    }
    const data = new Uint8Array(dat)
    const blob = new Blob([data], { type: 'application/octet-stream' })
    const url = URL.createObjectURL(blob)

    const a = document.createElement('a')
    a.href = url
    a.download = name
    a.rel = 'noopener'
    a.style.display = 'none'
    a.style.pointerEvents = 'auto'
    // Keep the synthetic anchor click from bubbling to modal dismiss listeners
    // (e.g. bits-ui DismissibleLayer touch click handler while a dialog is open).
    a.addEventListener('click', (event) => {
        event.stopPropagation()
    }, { once: true })
    document.body.appendChild(a)
    a.click()

    // Mobile browsers (especially iOS Safari / Android Chrome) can drop repeated
    // downloads if the anchor is detached synchronously or the blob URL is revoked
    // before the download sheet finishes reading it.
    setTimeout(() => {
        a.remove()
    }, DOWNLOAD_ANCHOR_CLEANUP_MS)
    setTimeout(() => {
        URL.revokeObjectURL(url)
    }, DOWNLOAD_OBJECT_URL_REVOKE_MS)
}
