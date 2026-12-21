import fc from 'fast-check'
import { NodeStorage } from 'src/ts/storage/nodeStorage'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { InlayAsset } from '../inlays'
import {
    createInlayImage,
    getInlayAsset,
    getInlayAssetBlob,
    getCharacterChatIndex,
    listInlayAssets,
    listInlayExplorerItems,
    parseInlayImageInput,
    postInlayAsset,
    removeInlayAsset,
    setInlayAsset,
    writeInlayImage,
    __resetInlayStorageForTest,
    scanInlayReferences,
} from '../inlays'

//#region module mocks

// happy-dom canvas getContext returns null
const fakeCtx = {
    drawImage: vi.fn(),
}
const canvasToBlobCalls: Array<{ type?: string; quality?: number }> = []
const origCreateElement = document.createElement.bind(document)
vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: any) => {
    const el = origCreateElement(tag, options)
    if (tag === 'canvas') {
        ;(el as HTMLCanvasElement).getContext = (() => fakeCtx) as any
        ;(el as HTMLCanvasElement).toBlob = ((cb: BlobCallback, type?: string, quality?: number) => {
            canvasToBlobCalls.push({ type, quality })
            cb(new Blob(['fake-image'], { type: type || 'image/png' }))
        }) as any
    }
    return el
})

const { nodeStorageMap, inlayMetaMap } = vi.hoisted(() => ({
    nodeStorageMap: new Map<string, Uint8Array>(),
    inlayMetaMap: new Map<string, any>(),
}))

vi.mock('src/ts/storage/nodeStorage', () => {
    class MockNodeStorage {
        authChecked = true
        async setItem(key: string, value: Uint8Array) {
            nodeStorageMap.set(key, value)
        }
        async getItem(key: string) {
            return nodeStorageMap.get(key) ?? null
        }
        async removeItem(key: string) {
            nodeStorageMap.delete(key)
        }
        async keys(prefix = '') {
            const ks = [...nodeStorageMap.keys()]
            return prefix ? ks.filter(k => k.startsWith(prefix)) : ks
        }
        async getItems(keys: string[]) {
            return keys
                .filter((key) => nodeStorageMap.has(key))
                .map((key) => ({ key, value: Buffer.from(nodeStorageMap.get(key)!) }))
        }
        async setItems(entries: {key: string, value: Uint8Array}[]) {
            for (const entry of entries) {
                nodeStorageMap.set(entry.key, entry.value)
            }
        }
        listItem = this.keys
    }
    return { NodeStorage: MockNodeStorage }
})

vi.mock('src/ts/process/files/inlayMeta', () => ({
    getInlayMeta: vi.fn(async (id: string) => inlayMetaMap.get(id) ?? null),
    getInlayMetasBatch: vi.fn(async (ids: string[]) => Object.fromEntries(
        ids
            .filter((id) => inlayMetaMap.has(id))
            .map((id) => [id, inlayMetaMap.get(id)])
    )),
    setInlayMeta: vi.fn(async (id: string, meta: any) => { inlayMetaMap.set(id, meta) }),
    removeInlayMeta: vi.fn(async (id: string) => { inlayMetaMap.delete(id) }),
    buildInlayMeta: vi.fn((existing: any) => ({
        createdAt: existing?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
    })),
    listInlayMetaEntries: vi.fn(async () => [...inlayMetaMap.entries()]),
}))

vi.mock('uuid', () => ({
    v4: vi.fn(() => 'test-uuid-1234'),
}))

const { getDatabaseMock } = vi.hoisted(() => ({
    getDatabaseMock: vi.fn<() => any>(() => ({ characters: [] })),
}))

vi.mock(import('src/ts/storage/database.svelte'), () => ({
    getDatabase: getDatabaseMock,
    getCurrentCharacter: vi.fn(() => null),
    getCurrentChat: vi.fn(() => null),
}))

vi.mock(
    import('src/ts/util'),
    () =>
        ({
            asBuffer: (arr: Uint8Array) => arr,
            // modules.ts (pulled in via the stores $effect) imports this from util
            checkPersonaBinded: () => null,
        }) as typeof import('src/ts/util'),
)

//#endregion

test('pins an asynchronously generated asset to its requested owner', async () => {
    await setInlayAsset('painter-owner', { name: 'picture.webp', ext: 'webp', type: 'image', data: new Blob(['webp'], { type: 'image/webp' }) }, { charId: 'original-bot', chatId: 'original-chat' })
    expect(inlayMetaMap.get('painter-owner')).toMatchObject({ charId: 'original-bot', chatId: 'original-chat' })
})

test('counts uninserted painter results as owned images', () => {
    getDatabaseMock.mockReturnValueOnce({ characters: [{ chats: [{ message: [], bardPainter: { results: [{ assetId: 'candidate' }] } }] }] })
    expect(scanInlayReferences().refCounts.candidate).toBe(1)
})

const supportedAudioExts = ['wav', 'mp3', 'ogg', 'flac'] as const
const supportedVideoExts = ['webm', 'mp4', 'mkv'] as const
const supportedImageExts = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif'] as const
const allSupportedExts = [...supportedAudioExts, ...supportedVideoExts, ...supportedImageExts]

function makeImage(w: number, h: number): HTMLImageElement {
    const img = new Image()
    Object.defineProperty(img, 'width', { get: () => w })
    Object.defineProperty(img, 'height', { get: () => h })
    Object.defineProperty(img, 'onload', {
        set(fn: () => void) {
            fn?.()
        },
        get() {
            return null
        },
    })
    return img
}

beforeEach(() => {
    vi.clearAllMocks()
    canvasToBlobCalls.length = 0
    nodeStorageMap.clear()
    inlayMetaMap.clear()
    getDatabaseMock.mockReturnValue({ characters: [] })
    __resetInlayStorageForTest()
})

describe('setInlayAsset', () => {
    test('stores an asset in the storage', async () => {
        const asset: InlayAsset = {
            data: new Blob(['hello'], { type: 'text/plain' }),
            ext: 'png',
            height: 100,
            width: 100,
            name: 'test.png',
            type: 'image',
        }

        await setInlayAsset('asset-1', asset)

        const stored = await getInlayAsset('asset-1')
        expect(stored).toMatchObject({ ext: 'png', name: 'test.png', type: 'image', height: 100, width: 100 })
        expect(typeof stored!.data).toBe('string')
    })

    test('overwrites an existing asset with the same id', async () => {
        const first: InlayAsset = {
            data: new Blob(['a']),
            ext: 'png',
            height: 10,
            name: 'first.png',
            type: 'image',
            width: 10,
        }
        const second: InlayAsset = {
            data: new Blob(['b']),
            ext: 'png',
            height: 20,
            name: 'second.png',
            type: 'image',
            width: 20,
        }

        await setInlayAsset('id-1', first)
        await setInlayAsset('id-1', second)

        const stored = await getInlayAsset('id-1')
        expect(stored).toMatchObject({
            height: 20,
            name: 'second.png',
            type: 'image',
            width: 20,
        })
    })
})

describe('getInlayAsset', () => {
    test('returns null for a non-existent id', async () => {
        const result = await getInlayAsset('does-not-exist')
        expect(result).toBeNull()
    })

    test('returns asset with base64 data URI when stored as Blob', async () => {
        const blob = new Blob(['test-data'], { type: 'text/plain' })
        const asset: InlayAsset = {
            data: blob,
            ext: 'png',
            height: 50,
            width: 50,
            name: 'blob-asset.png',
            type: 'image',
        }
        await setInlayAsset('blob-id', asset)

        const result = await getInlayAsset('blob-id')

        expect(result!.data).toMatch(/^data:/)
        expect(result!.name).toBe('blob-asset.png')
    })

    test('returns asset with string data as-is when stored as string', async () => {
        const b64 = 'data:image/png;base64,aGVsbG8='
        const asset: InlayAsset = {
            data: b64,
            ext: 'png',
            height: 50,
            width: 50,
            name: 'string-asset.png',
            type: 'image',
        }
        await setInlayAsset('str-id', asset)

        const result = await getInlayAsset('str-id')
        expect(result!.data).toBe(b64)
    })
})

describe('getInlayAssetBlob', () => {
    test('returns null for a non-existent id', async () => {
        const result = await getInlayAssetBlob('does-not-exist')
        expect(result).toBeNull()
    })

    test('returns Blob data when stored as Blob', async () => {
        const blob = new Blob(['binary-data'], { type: 'image/png' })
        const asset: InlayAsset = {
            data: blob,
            ext: 'png',
            height: 64,
            width: 64,
            name: 'blob.png',
            type: 'image',
        }
        await setInlayAsset('blob-id', asset)

        const result = await getInlayAssetBlob('blob-id')
        expect(result!.data).toBeInstanceOf(Blob)
    })

    test('migrates string data to Blob', async () => {
        const b64 = 'data:image/png;base64,aGVsbG8='
        const asset: InlayAsset = {
            data: b64,
            ext: 'png',
            height: 32,
            width: 32,
            name: 'legacy.png',
            type: 'image',
        }
        await setInlayAsset('legacy-id', asset)

        const result = await getInlayAssetBlob('legacy-id')
        expect(result!.data).toBeInstanceOf(Blob)

        // After migration, subsequent blob fetch also returns Blob
        const result2 = await getInlayAssetBlob('legacy-id')
        expect(result2!.data).toBeInstanceOf(Blob)
    })
})

describe('listInlayAssets', () => {
    test('returns empty array when no assets exist', async () => {
        const result = await listInlayAssets()
        expect(result).toEqual([])
    })

    test('returns all stored assets as [id, asset] tuples', async () => {
        const asset1: InlayAsset = {
            data: new Blob(['a']),
            ext: 'png',
            height: 10,
            width: 10,
            name: 'a.png',
            type: 'image',
        }
        const asset2: InlayAsset = {
            data: new Blob(['b']),
            ext: 'mp3',
            height: 0,
            width: 0,
            name: 'b.mp3',
            type: 'audio',
        }
        await setInlayAsset('id-a', asset1)
        await setInlayAsset('id-b', asset2)

        const result = await listInlayAssets()
        expect(result).toMatchObject([
            ['id-a', { name: 'a.png' }],
            ['id-b', { name: 'b.mp3' }],
        ])
    })
})

describe('getCharacterChatIndex', () => {
    test('returns lightweight character/chat index with valid ids only', () => {
        getDatabaseMock.mockReturnValue({
            characters: [
                {
                    chaId: 'char-1',
                    chats: [
                        { id: 'chat-1', name: 'First Chat' },
                        { id: 'chat-2', name: '' },
                        { name: 'Missing Id Chat' },
                    ],
                    name: 'Alice',
                },
                {
                    chaId: 'char-2',
                    chats: [{ id: 'chat-3', name: 'Third Chat' }],
                    name: '',
                },
                {
                    chats: [{ id: 'chat-4', name: 'Should Skip' }],
                    name: 'No Id',
                },
            ],
        })

        expect(getCharacterChatIndex()).toEqual([
            {
                chaId: 'char-1',
                chats: [
                    { id: 'chat-1', name: 'First Chat' },
                    { id: 'chat-2', name: 'chat-2' },
                ],
                name: 'Alice',
            },
            {
                chaId: 'char-2',
                chats: [{ id: 'chat-3', name: 'Third Chat' }],
                name: 'char-2',
            },
        ])
    })
})

describe('listInlayExplorerItems', () => {
    test('returns lightweight explorer items without loading full asset body', async () => {
        inlayMetaMap.set('img-1', {
            charId: 'char-1',
            chatId: 'chat-1',
            createdAt: 10,
            updatedAt: 20,
        })

        await setInlayAsset('img-1', {
            data: new Blob(['img-data'], { type: 'image/png' }),
            ext: 'png',
            height: 128,
            name: 'thumb-image.png',
            type: 'image',
            width: 256,
        })

        const infoOnlyValue = new TextEncoder().encode(JSON.stringify({
            ext: 'mp3',
            name: 'audio-file.mp3',
            type: 'audio',
        }))
        nodeStorageMap.set('inlay/audio-1', new TextEncoder().encode(JSON.stringify({
            data: 'data:audio/mp3;base64,YQ==',
            ext: 'mp3',
            name: 'audio-file.mp3',
            type: 'audio',
        })))
        nodeStorageMap.set('inlay_info/audio-1', infoOnlyValue)

        const result = await listInlayExplorerItems()
        const byId = Object.fromEntries(result.map((item) => [item.id, item]))

        expect(byId['img-1']).toMatchObject({
            ext: 'png',
            hasMeta: true,
            name: 'thumb-image.png',
            type: 'image',
        })

        expect(byId['audio-1']).toMatchObject({
            ext: 'mp3',
            hasMeta: false,
            name: 'audio-file.mp3',
            type: 'audio',
        })
    })
})

describe('removeInlayAsset', () => {
    test('does not throw when removing a non-existent id', async () => {
        await expect(removeInlayAsset('nope')).resolves.not.toThrow()
    })
    test('removes independent painter generation metadata with the image', async () => {
        nodeStorageMap.set('inlay_generation/example', new TextEncoder().encode('{}'))
        await removeInlayAsset('example')
        expect(nodeStorageMap.has('inlay_generation/example')).toBe(false)
    })
    test('reports failed image deletion instead of hiding a retained asset', async () => {
        const failure = vi.spyOn(NodeStorage.prototype, 'removeItem').mockRejectedValueOnce(new Error('storage failed'))
        await expect(removeInlayAsset('example')).rejects.toThrow('storage failed')
        failure.mockRestore()
    })
})

describe('postInlayAsset', () => {
    test('stores audio asset and returns id', async () => {
        const data = new Uint8Array([0xff, 0xfb, 0x90, 0x00])
        const result = await postInlayAsset({
            name: 'clip.mp3',
            data,
        })
        expect(result).toBe('test-uuid-1234')

        const stored = await getInlayAssetBlob('test-uuid-1234')
        expect(stored).toMatchObject({
            data: expect.any(Blob),
            ext: 'mp3',
            name: 'clip.mp3',
            type: 'audio',
        })
    })

    test('stores video asset and returns id', async () => {
        const data = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])
        const result = await postInlayAsset({
            name: 'video.webm',
            data,
        })
        expect(result).toBe('test-uuid-1234')

        const stored = await getInlayAssetBlob('test-uuid-1234')
        expect(stored).toMatchObject({
            data: expect.any(Blob),
            ext: 'webm',
            name: 'video.webm',
            type: 'video',
        })
    })

    test('returns null for any unsupported extension', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.string({ minLength: 1, maxLength: 10 }).filter((ext) => !allSupportedExts.includes(ext as any)),
                async (ext) => {
                    nodeStorageMap.clear()
                    inlayMetaMap.clear()
                    __resetInlayStorageForTest()
                    const result = await postInlayAsset({
                        name: `file.${ext}`,
                        data: new Uint8Array([0x00]),
                    })
                    expect(result).toBeNull()
                },
            ),
        )
    })

    test('routes audio extensions to audio type', async () => {
        await fc.assert(
            fc.asyncProperty(fc.constantFrom(...supportedAudioExts), async (ext) => {
                nodeStorageMap.clear()
                inlayMetaMap.clear()
                __resetInlayStorageForTest()
                const result = await postInlayAsset({
                    name: `sound.${ext}`,
                    data: new Uint8Array([0x00]),
                })
                expect(result).not.toBeNull()
                const stored = await getInlayAssetBlob(result!)
                expect(stored!.type).toBe('audio')
                expect(stored!.ext).toBe(ext)
            }),
        )
    })

    test('routes video extensions to video type', async () => {
        await fc.assert(
            fc.asyncProperty(fc.constantFrom(...supportedVideoExts), async (ext) => {
                nodeStorageMap.clear()
                inlayMetaMap.clear()
                __resetInlayStorageForTest()
                const result = await postInlayAsset({
                    name: `clip.${ext}`,
                    data: new Uint8Array([0x00]),
                })
                expect(result).not.toBeNull()
                const stored = await getInlayAssetBlob(result!)
                expect(stored!.type).toBe('video')
                expect(stored!.ext).toBe(ext)
            }),
        )
    })
})

describe('writeInlayImage', () => {
    test('stores image asset with correct metadata and returns id', async () => {
        const imgObj = makeImage(200, 100)

        const result = await writeInlayImage(imgObj, {
            name: 'photo.jpg',
            ext: 'jpg',
            id: 'custom-id',
        })

        expect(result).toBe('custom-id')

        const stored = await getInlayAssetBlob('custom-id')
        expect(stored).toMatchObject({
            data: expect.any(Blob),
            ext: 'webp',
            height: 100,
            name: 'photo.jpg',
            type: 'image',
            width: 200,
        })
    })

    test('stores image as lossless PNG when inlayImageLossless is true', async () => {
        getDatabaseMock.mockReturnValue({ characters: [], inlayImageLossless: true })
        const imgObj = makeImage(200, 100)

        const result = await writeInlayImage(imgObj, {
            name: 'photo.jpg',
            ext: 'jpg',
            id: 'lossless-id',
        })

        expect(result).toBe('lossless-id')

        const stored = await getInlayAssetBlob('lossless-id')
        expect(stored).toMatchObject({
            data: expect.any(Blob),
            ext: 'png',
            height: 100,
            name: 'photo.jpg',
            type: 'image',
            width: 200,
        })
    })

    test('generates uuid when no id is provided', async () => {
        const imgObj = makeImage(50, 50)

        const result = await writeInlayImage(imgObj)
        expect(result).toBe('test-uuid-1234')

        const stored = await getInlayAssetBlob('test-uuid-1234')
        expect(stored!.name).toBe('test-uuid-1234')
    })

    test('output pixels never exceed 1024 * 1024', async () => {
        await fc.assert(
            fc.asyncProperty(fc.integer({ min: 1, max: 10000 }), fc.integer({ min: 1, max: 10000 }), async (w, h) => {
                nodeStorageMap.clear()
                inlayMetaMap.clear()
                __resetInlayStorageForTest()
                const img = makeImage(w, h)
                await writeInlayImage(img, { id: 'prop-img' })
                const stored = await getInlayAssetBlob('prop-img')

                expect(stored!.width! * stored!.height!).toBeLessThanOrEqual(1024 * 1024)
                expect(stored!.width!).toBeGreaterThan(0)
                expect(stored!.height!).toBeGreaterThan(0)
            }),
        )
    })

    test('preserves aspect ratio when downscaling', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.integer({ min: 1025, max: 10000 }),
                fc.integer({ min: 1025, max: 10000 }),
                async (w, h) => {
                    nodeStorageMap.clear()
                    inlayMetaMap.clear()
                    __resetInlayStorageForTest()
                    const img = makeImage(w, h)
                    await writeInlayImage(img, { id: 'ratio-img' })
                    const stored = await getInlayAssetBlob('ratio-img')

                    const originalRatio = w / h
                    const storedRatio = stored!.width! / stored!.height!
                    expect(Math.abs(originalRatio - storedRatio) / originalRatio).toBeLessThan(0.01)
                },
            ),
        )
    })

    test('does not resize images within pixel budget', async () => {
        await fc.assert(
            fc.asyncProperty(fc.integer({ min: 1, max: 1024 }), fc.integer({ min: 1, max: 1024 }), async (w, h) => {
                nodeStorageMap.clear()
                inlayMetaMap.clear()
                __resetInlayStorageForTest()
                const img = makeImage(w, h)
                await writeInlayImage(img, { id: 'small-img' })

                const stored = await getInlayAssetBlob('small-img')
                expect(stored).toMatchObject({
                    height: h,
                    width: w,
                })
            }),
        )
    })
})

describe('set -> get round-trip', () => {
    test('preserves metadata through setInlayAsset -> getInlayAsset', async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.string({ minLength: 1, maxLength: 20 }),
                fc.string({ minLength: 1, maxLength: 30 }),
                fc.string({ minLength: 1, maxLength: 5 }),
                fc.nat({ max: 5000 }),
                fc.nat({ max: 5000 }),
                async (id, name, ext, width, height) => {
                    nodeStorageMap.clear()
                    inlayMetaMap.clear()
                    __resetInlayStorageForTest()
                    const blob = new Blob(['data'], { type: 'application/octet-stream' })
                    const asset: InlayAsset = {
                        data: blob,
                        ext,
                        height,
                        width,
                        name,
                        type: 'image',
                    }

                    await setInlayAsset(id, asset)

                    const result = await getInlayAsset(id)
                    expect(result).toMatchObject({
                        data: expect.any(String),
                        ext,
                        height,
                        width,
                        name,
                        type: 'image',
                    })
                },
            ),
        )
    }, 15_000)
})

describe('set -> remove -> get', () => {
    test('asset is always null after removal', async () => {
        await fc.assert(
            fc.asyncProperty(fc.string({ minLength: 1, maxLength: 20 }), async (id) => {
                nodeStorageMap.clear()
                inlayMetaMap.clear()
                __resetInlayStorageForTest()
                const asset: InlayAsset = {
                    data: new Blob(['x']),
                    ext: 'png',
                    height: 1,
                    width: 1,
                    name: 'tmp.png',
                    type: 'image',
                }

                await setInlayAsset(id, asset)
                expect(await getInlayAsset(id)).not.toBeNull()

                await removeInlayAsset(id)
                expect(await getInlayAsset(id)).toBeNull()
            }),
        )
    }, 15_000)
})

function makePngHeaderBytes(width: number, height: number): Uint8Array {
    // 8-byte PNG signature + 4-byte IHDR length + 'IHDR' + width + height + trailing marker bytes
    const bytes = new Uint8Array(32)
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
    bytes.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8)
    bytes[16] = (width >>> 24) & 0xff
    bytes[17] = (width >>> 16) & 0xff
    bytes[18] = (width >>> 8) & 0xff
    bytes[19] = width & 0xff
    bytes[20] = (height >>> 24) & 0xff
    bytes[21] = (height >>> 16) & 0xff
    bytes[22] = (height >>> 8) & 0xff
    bytes[23] = height & 0xff
    bytes.set([0x45, 0x58, 0x49, 0x46, 0xde, 0xad, 0xbe, 0xef], 24)
    return bytes
}

describe('parseInlayImageInput and createInlayImage', () => {
    test('rejects invalid input types with upstream-compatible error for feature probes', () => {
        expect(() => parseInlayImageInput(null)).toThrow('data must be a Uint8Array or an image data URI string')
        expect(() => parseInlayImageInput(undefined)).toThrow('data must be a Uint8Array or an image data URI string')
        expect(() => parseInlayImageInput('https://example.com/image.png')).toThrow('data must be a Uint8Array or an image data URI string')
        expect(() => parseInlayImageInput('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=')).toThrow('Unsupported image format')
        expect(() => parseInlayImageInput(new Uint8Array())).toThrow('Inlay image data must not be empty')
    })

    test('parses Uint8Array and base64 image data URI inputs', () => {
        const pngBytes = makePngHeaderBytes(640, 480)
        const parsedBytes = parseInlayImageInput(pngBytes, { name: 'argon_1.png', ext: 'png' })
        expect(parsedBytes).toMatchObject({ ext: 'png', mimeType: 'image/png', name: 'argon_1.png' })
        expect(parsedBytes.bytes).toBe(pngBytes)

        const b64 = Buffer.from(pngBytes).toString('base64')
        const parsedUri = parseInlayImageInput(`data:image/png;base64,${b64}`, { name: 'from-uri.png' })
        expect(parsedUri).toMatchObject({ ext: 'png', mimeType: 'image/png', name: 'from-uri.png' })
        expect(Array.from(parsedUri.bytes)).toEqual(Array.from(pngBytes))
    })

    test('preserves raw bytes and dimensions without canvas recompression when inlayImageLossless is true', async () => {
        getDatabaseMock.mockReturnValue({ characters: [], inlayImageLossless: true })
        const pngBytes = makePngHeaderBytes(832, 1216)
        const parsed = parseInlayImageInput(pngBytes, { name: 'argon_1_42.png', ext: 'png' })

        const id = await createInlayImage(parsed, { charId: 'char-a', chatId: 'chat-a' })

        expect(id).toBe('test-uuid-1234')
        expect(fakeCtx.drawImage).not.toHaveBeenCalled()
        expect(inlayMetaMap.get(id)).toMatchObject({ charId: 'char-a', chatId: 'chat-a' })

        const stored = await getInlayAssetBlob(id)
        expect(stored).toMatchObject({
            ext: 'png',
            name: 'argon_1_42.png',
            type: 'image',
            width: 832,
            height: 1216,
        })
        const storedBytes = new Uint8Array(await (stored!.data as Blob).arrayBuffer())
        expect(Array.from(storedBytes)).toEqual(Array.from(pngBytes))
    })

    test('recompresses to WebP 0.85 within 1MP by default when inlayImageLossless is false', async () => {
        getDatabaseMock.mockReturnValue({ characters: [], inlayImageLossless: false })
        const originalImage = globalThis.Image
        class MockDecodedImage {
            width = 2048
            height = 2048
            onload: (() => void) | null = null
            onerror: (() => void) | null = null
            set src(_value: string) {
                queueMicrotask(() => this.onload?.())
            }
        }
        ;(globalThis as any).Image = MockDecodedImage

        try {
            const pngBytes = makePngHeaderBytes(2048, 2048)
            const parsed = parseInlayImageInput(pngBytes, { name: 'omni_shot.png' })
            const id = await createInlayImage(parsed, { charId: 'char-b', chatId: 'chat-b' })

            expect(id).toBe('test-uuid-1234')
            expect(fakeCtx.drawImage).toHaveBeenCalled()
            expect(canvasToBlobCalls).toEqual([{ type: 'image/webp', quality: 0.85 }])
            expect(inlayMetaMap.get(id)).toMatchObject({ charId: 'char-b', chatId: 'chat-b' })

            const stored = await getInlayAssetBlob(id)
            expect(stored).toMatchObject({
                ext: 'webp',
                name: 'omni_shot.png',
                type: 'image',
                width: 1024,
                height: 1024,
            })
        } finally {
            ;(globalThis as any).Image = originalImage
        }
    })
})
