import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tick } from 'svelte'
import { createClassComponent } from 'svelte/legacy'
import AssetViewer from './AssetViewer.svelte'
import {
    assetViewerStore,
    closeAssetViewer,
    getAssetThumbnailSrc,
    hasImageAssets,
    isImageAsset,
    openAssetViewer,
    resolveAssetExt,
} from 'src/ts/assetViewer.svelte'

const mocks = vi.hoisted(() => ({
    getFileSrc: vi.fn(),
    getFileSrcSync: vi.fn(),
}))

vi.mock('src/ts/globalApi.svelte', () => ({
    getFileSrc: mocks.getFileSrc,
    getFileSrcSync: mocks.getFileSrcSync,
}))

let component: ReturnType<typeof createClassComponent> | undefined

async function settle() {
    for (let i = 0; i < 4; i++) {
        await Promise.resolve()
        await tick()
    }
}

beforeEach(() => {
    vi.resetAllMocks()
    closeAssetViewer()
    mocks.getFileSrcSync.mockReturnValue(null)
    mocks.getFileSrc.mockImplementation(async (path: string) => `/api/asset/${path}`)
})

afterEach(() => {
    component?.$destroy()
    component = undefined
    closeAssetViewer()
    document.body.replaceChildren()
})

describe('assetViewer extension detection', () => {
    it('recognizes image extensions from ext, filename, MIME, path, and name fallbacks', () => {
        expect(resolveAssetExt(['smile', 'assets/a.png', 'png'])).toBe('png')
        expect(resolveAssetExt(['smile', 'assets/a.webp', 'unknown'])).toBe('webp')
        expect(resolveAssetExt(['smile', 'assets/a.PNG', 'none'])).toBe('png')
        expect(resolveAssetExt(['smile', 'assets/a.png', 'smile.webp'])).toBe('webp')
        expect(resolveAssetExt(['smile', 'assets/a.png', '.AVIF'])).toBe('avif')
        expect(resolveAssetExt(['smile', 'assets/a.png', 'image/svg+xml'])).toBe('svg')
        expect(resolveAssetExt(['smile', 'assets/a.png', 'image/jpeg; charset=utf-8'])).toBe('jpeg')
        expect(resolveAssetExt(['smile', 'assets/a.webp?v=2', ''])).toBe('webp')
        expect(resolveAssetExt(['smile.gif', 'assets/noext', 'unknown'])).toBe('gif')

        expect(hasImageAssets([
            ['bg', 'assets/bg.webp', 'unknown'],
        ])).toBe(true)
        expect(hasImageAssets([
            ['portrait', 'assets/p.png', 'portrait.png'],
        ])).toBe(true)
    })

    it('excludes non-image assets even when stored under a .png path, and rejects missing paths or bare names', () => {
        expect(isImageAsset(['bgm', 'assets/module-hash.png', 'mp3'])).toBe(false)
        expect(isImageAsset(['clip', 'assets/module-hash.png', 'mp4'])).toBe(false)
        expect(isImageAsset(['style', 'assets/module-hash.png', 'css'])).toBe(false)
        expect(isImageAsset(['font', 'assets/module-hash.png', 'woff2'])).toBe(false)
        expect(isImageAsset(['audio', 'assets/module-hash.png', 'audio/mpeg'])).toBe(false)
        expect(isImageAsset(['png', 'assets/noext', ''])).toBe(false)
        expect(isImageAsset(['empty', '', 'png'])).toBe(false)

        expect(hasImageAssets([
            ['bgm', 'assets/module-hash.png', 'mp3'],
            ['style', 'assets/module-hash.png', 'css'],
        ])).toBe(false)

        expect(getAssetThumbnailSrc('/api/asset/abcd', 'png')).toBe('/api/asset/abcd?thumb=1')
        expect(getAssetThumbnailSrc('/api/asset/abcd', 'webp')).toBe('/api/asset/abcd?thumb=1')
        expect(getAssetThumbnailSrc('/api/asset/abcd', 'svg')).toBe('/api/asset/abcd')
        expect(getAssetThumbnailSrc('data:image/png;base64,xxx', 'png')).toBe('data:image/png;base64,xxx')
    })
})

describe('AssetViewer component', () => {
    it('renders normalized bot image assets in a grid and filters with search and clear', async () => {
        openAssetViewer('Test Bot', [
            ['hero_smile', 'assets/hero_smile.webp', 'unknown'],
            ['hero_angry', 'assets/hero_angry.png', 'hero_angry.png'],
            ['bgm_theme', 'assets/bgm.png', 'mp3'],
        ])

        component = createClassComponent({ component: AssetViewer, target: document.body })
        await settle()

        expect(assetViewerStore.items).toHaveLength(2)
        expect(document.querySelector('[data-asset-viewer-count]')?.textContent?.trim()).toBe('2')
        expect(document.querySelectorAll('img')).toHaveLength(2)

        const input = document.querySelector<HTMLInputElement>('input')
        expect(input).not.toBeNull()
        input!.value = 'angry'
        input!.dispatchEvent(new Event('input', { bubbles: true }))
        await settle()

        expect(document.querySelector('[data-asset-viewer-count]')?.textContent?.trim()).toBe('1 / 2')
        const visibleImgs = [...document.querySelectorAll('img')]
        expect(visibleImgs).toHaveLength(1)
        expect(visibleImgs[0].getAttribute('alt')).toBe('hero_angry')

        const clearButton = input!.parentElement?.querySelector('button')
        expect(clearButton).not.toBeNull()
        clearButton!.click()
        await settle()

        expect(input!.value).toBe('')
        expect(document.querySelector('[data-asset-viewer-count]')?.textContent?.trim()).toBe('2')
        expect(document.querySelectorAll('img')).toHaveLength(2)
    })

    it('applies initialSearch and initialPath when opened from the bot additional assets tab', async () => {
        openAssetViewer(
            'Test Bot',
            [
                ['forest_day', 'assets/forest_day.png', 'unknown'],
                ['forest_night', 'assets/forest_night.webp', 'unknown'],
                ['town_day', 'assets/town_day.png', 'png'],
            ],
            { initialSearch: 'forest', initialPath: 'assets/forest_night.webp' },
        )

        component = createClassComponent({ component: AssetViewer, target: document.body })
        await settle()

        const input = document.querySelector<HTMLInputElement>('input')
        expect(input?.value).toBe('forest')
        expect(document.querySelector('[data-asset-viewer-count]')?.textContent?.trim()).toBe('2 / 3')
        expect(document.querySelector('.asset-zoom-track')).not.toBeNull()

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await settle()
        expect(document.querySelector('.asset-zoom-track')).toBeNull()
        expect(assetViewerStore.open).toBe(true)

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await settle()
        expect(assetViewerStore.open).toBe(false)
    })

    it('lazily paginates large asset lists, resolves only visible items, and uses thumbnails in grid vs full images in zoom', async () => {
        const many: [string, string, string][] = Array.from({ length: 120 }, (_, i) => [
            `art_${String(i).padStart(3, '0')}`,
            `assets/art_${i}.webp`,
            'webp',
        ])
        openAssetViewer('Big Module', many)

        component = createClassComponent({ component: AssetViewer, target: document.body })
        await settle()

        const gridImages = [...document.querySelectorAll<HTMLImageElement>('.asset-viewer-tile img')]
        expect(gridImages).toHaveLength(48)
        expect(mocks.getFileSrc).toHaveBeenCalledTimes(48)
        expect(gridImages[0].getAttribute('src')).toBe('/api/asset/assets/art_0.webp?thumb=1')
        expect(gridImages[0].getAttribute('loading')).toBe('lazy')
        expect(gridImages[0].getAttribute('decoding')).toBe('async')

        const loadMore = document.querySelector<HTMLButtonElement>('[data-asset-viewer-load-more]')
        expect(loadMore).not.toBeNull()
        loadMore!.click()
        await settle()

        expect(document.querySelectorAll('.asset-viewer-tile img')).toHaveLength(96)
        expect(mocks.getFileSrc).toHaveBeenCalledTimes(96)

        // Clicking a tile opens full-resolution zoom without ?thumb=1.
        document.querySelector<HTMLButtonElement>('.asset-viewer-tile')!.click()
        await settle()
        const zoomImg = document.querySelector<HTMLImageElement>('.asset-zoom-track img')
        expect(zoomImg).not.toBeNull()
        expect(zoomImg!.getAttribute('src')).toBe('/api/asset/assets/art_0.webp')
    })
})

describe('CharConfig additional assets viewer entry point', () => {
    it('wires search, viewer button, thumbnail click, and original-index mutations in CharConfig', () => {
        const charConfig = readFileSync(
            resolve(process.cwd(), 'src/lib/SideBars/CharConfig.svelte'),
            'utf8',
        )
        expect(charConfig).toContain('data-additional-assets-toolbar')
        expect(charConfig).toContain('data-additional-assets-search')
        expect(charConfig).toContain('data-additional-assets-viewer')
        expect(charConfig).toContain('resolveAssetExt(asset)')
        expect(charConfig).toContain('ASSET_VIEWER_IMAGE_EXTS.includes(assetFileExtensions[assets[1]])')
        expect(charConfig).toContain('bind:value={DBState.db.characters[$selectedCharID].additionalAssets[origIndex][0]}')
        expect(charConfig).toContain('additionalAssets.splice(origIndex, 1)')
    })
})
