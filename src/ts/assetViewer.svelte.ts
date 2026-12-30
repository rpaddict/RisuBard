// Asset Viewer — a lightweight popup to browse, zoom and search the image assets
// of a single character or module. Opened from the character/module editor tabs.
// Scoped to one source at a time so it stays light even for users with many characters.

export const ASSET_VIEWER_IMAGE_EXTS = ['png', 'webp', 'jpeg', 'jpg', 'gif', 'avif', 'svg']

const PLACEHOLDER_EXTS = new Set(['', 'unknown', 'none', 'null', 'undefined'])

const IMAGE_MIME_TO_EXT: Record<string, string> = {
    'image/png': 'png',
    'image/webp': 'webp',
    'image/jpeg': 'jpeg',
    'image/jpg': 'jpg',
    'image/gif': 'gif',
    'image/avif': 'avif',
    'image/svg+xml': 'svg',
}

export interface AssetViewerItem {
    name: string
    path: string
    ext: string
}

export interface OpenAssetViewerOptions {
    initialSearch?: string
    initialPath?: string
}

export const assetViewerStore = $state<{
    open: boolean
    title: string
    items: AssetViewerItem[]
    initialSearch: string
    initialPath: string
}>({
    open: false,
    title: '',
    items: [],
    initialSearch: '',
    initialPath: '',
})

function extractExt(raw: string | undefined, allowBareExt: boolean): string {
    if (typeof raw !== 'string') return ''
    const trimmed = raw.trim().toLowerCase()
    if (!trimmed || PLACEHOLDER_EXTS.has(trimmed)) return ''

    const mime = trimmed.split(';')[0].trim()
    if (mime in IMAGE_MIME_TO_EXT) return IMAGE_MIME_TO_EXT[mime]
    if (mime.includes('/') && !mime.includes('.') && !mime.includes('\\')) {
        return allowBareExt ? mime : ''
    }

    const clean = trimmed.split(/[?#]/)[0]
    const lastSegment = clean.split(/[\\/]/).pop() ?? ''
    if (!lastSegment) return ''
    if (lastSegment.includes('.')) {
        const dotPart = lastSegment.split('.').pop() ?? ''
        return PLACEHOLDER_EXTS.has(dotPart) ? '' : dotPart
    }
    if (allowBareExt && clean === lastSegment) {
        return PLACEHOLDER_EXTS.has(lastSegment) ? '' : lastSegment
    }
    return ''
}

// Asset tuples are [name, path, ext]; ext may be missing, "unknown", a filename, or a MIME type.
export function resolveAssetExt(asset: readonly string[] | undefined): string {
    if (!Array.isArray(asset)) return ''
    return (
        extractExt(asset[2], true) ||
        extractExt(asset[1], false) ||
        extractExt(asset[0], false)
    )
}

export function isImageAsset(asset: readonly string[] | undefined): boolean {
    if (!Array.isArray(asset) || typeof asset[1] !== 'string' || !asset[1].trim()) return false
    return ASSET_VIEWER_IMAGE_EXTS.includes(resolveAssetExt(asset))
}

export function hasImageAssets(assets: readonly (readonly string[])[] | undefined): boolean {
    return !!assets && assets.some(isImageAsset)
}

export function getAssetThumbnailSrc(url: string, ext?: string): string {
    if (!url) return ''
    if (url.startsWith('/api/asset/') && ext?.toLowerCase() !== 'svg') {
        return url.includes('?') ? `${url}&thumb=1` : `${url}?thumb=1`
    }
    return url
}

export function openAssetViewer(
    title: string,
    assets: readonly (readonly string[])[] | undefined,
    options?: OpenAssetViewerOptions,
) {
    assetViewerStore.items = (assets ?? []).filter(isImageAsset).map((asset) => ({
        name: asset[0] ?? '',
        path: asset[1],
        ext: resolveAssetExt(asset),
    }))
    assetViewerStore.title = title
    assetViewerStore.initialSearch = options?.initialSearch ?? ''
    assetViewerStore.initialPath = options?.initialPath ?? ''
    assetViewerStore.open = true
}

export function closeAssetViewer() {
    assetViewerStore.open = false
    assetViewerStore.items = []
    assetViewerStore.title = ''
    assetViewerStore.initialSearch = ''
    assetViewerStore.initialPath = ''
}
