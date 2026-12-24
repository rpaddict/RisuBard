export function findSingleProtonLink(description: string): string | null {
    const links = new Set<string>()
    for (const candidate of description.match(/https:\/\/[^\s<>"'`]+/gi) ?? []) {
        try {
            const url = new URL(candidate.replace(/[)\]},.;!?]+$/, ''))
            if (url.protocol !== 'https:' || !['drive.proton.me', 'drive.proton.ch'].includes(url.hostname)
                || url.port || url.username || url.password || !/^\/urls\/[a-z0-9]+\/?$/i.test(url.pathname)
                || !/^#[a-z0-9_-]+$/i.test(url.hash)) continue
            // Tracking parameters and a trailing slash do not identify a different share.
            url.search = ''
            url.pathname = url.pathname.replace(/\/$/, '')
            links.add(url.href)
        } catch { /* Not a usable public share URL. */ }
    }
    return links.size === 1 ? [...links][0] : null
}

export function isSupportedProtonModuleName(name: string): boolean {
    const lower = name.toLowerCase()
    if (lower.endsWith('.risum')) return true
    if (lower.endsWith('.charx')) {
        return lower.endsWith('.module.charx') || /module|모듈/i.test(lower)
    }
    return false
}

export type ProtonModuleEntry = { uid: string, name: string, type: 'file' | 'folder', supported: boolean }
export type ProtonModuleFolder = { kind: 'folder', uid: string, name: string, entries: ProtonModuleEntry[] }
export type ProtonModuleResult = { kind: 'external', reason: 'password' | 'unsupported' }
    | ProtonModuleFolder
    | { kind: 'file', name: string, data: Uint8Array }

export async function downloadProtonModule(url: string, options: {
    signal?: AbortSignal,
    nodeUid?: string,
    onProgress?: (downloaded: number, total?: number) => void,
} = {}): Promise<ProtonModuleResult> {
    if (findSingleProtonLink(url) !== url) throw new Error('Invalid Proton share URL')
    const { createProtonDriveClient } = await import('./protonDriveClient')
    options.signal?.throwIfAborted()
    const client = createProtonDriveClient(options.signal)
    const info = await client.experimental.getURLAccessInfo(url)
    if (info.isCustomPasswordProtected) return { kind: 'external', reason: 'password' }
    if (info.isLegacy) return { kind: 'external', reason: 'unsupported' }
    const share = await client.experimental.authURLAccess(url, undefined, true)
    const root = options.nodeUid ? await share.getNode(options.nodeUid) : await share.getRootNode()
    options.signal?.throwIfAborted()
    if (root.type === 'folder' && root.name.ok) {
        const entries: ProtonModuleEntry[] = []
        for await (const node of share.iterateFolderChildren(root.uid, undefined, options.signal)) {
            options.signal?.throwIfAborted()
            if (!node.name.ok) throw new Error('Could not read a shared file name')
            const type = node.type === 'folder' ? 'folder' : 'file'
            entries.push({ uid: node.uid, name: node.name.value, type,
                supported: type === 'folder' || (node.type === 'file' && isSupportedProtonModuleName(node.name.value)) })
        }
        options.signal?.throwIfAborted()
        entries.sort((a, b) => Number(b.type === 'folder') - Number(a.type === 'folder') || a.name.localeCompare(b.name))
        return { kind: 'folder', uid: root.uid, name: root.name.value, entries }
    }
    if (root.type !== 'file' || !root.name.ok || !isSupportedProtonModuleName(root.name.value)) {
        return { kind: 'external', reason: 'unsupported' }
    }
    const downloader = await share.getFileDownloader(root.uid, options.signal)
    const total = downloader.getClaimedSizeInBytes()
    const chunks: Uint8Array[] = []
    let bytes = 0
    options.onProgress?.(0, total)
    const controller = downloader.downloadToStream(new WritableStream<Uint8Array>({
        write(chunk) {
            options.signal?.throwIfAborted()
            chunks.push(chunk)
            bytes += chunk.byteLength
            options.onProgress?.(bytes, total)
        },
    }))
    // Never pass unverified or incomplete data to the module importer.
    await controller.completion()
    options.signal?.throwIfAborted()
    const data = new Uint8Array(bytes)
    let offset = 0
    for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength }
    return { kind: 'file', name: root.name.value, data }
}
