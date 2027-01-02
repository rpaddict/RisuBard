// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { mount, tick, unmount } from 'svelte'
import { unzipSync, zipSync } from 'fflate'

const { mockDownloadFile, mockGlobalFetch, mockGetAutoSave, mockSaveAutoSave } = vi.hoisted(() => ({
    mockDownloadFile: vi.fn(async (_name: string, _data: Uint8Array) => {}),
    mockGlobalFetch: vi.fn(),
    mockGetAutoSave: vi.fn(async () => ({ enabled: true, folderPath: 'D:\\Portraits' })),
    mockSaveAutoSave: vi.fn(),
}))

vi.mock('src/ts/globalApi.svelte', () => ({
    downloadFile: mockDownloadFile,
    globalFetch: mockGlobalFetch,
    requestImmediateSave: vi.fn(async () => {}),
}))

vi.mock('src/ts/process/request/request', () => ({
    requestChatData: vi.fn(),
}))

vi.mock('src/ts/storage/database.svelte', () => ({
    getCurrentCharacter: vi.fn(() => null),
}))

vi.mock('src/ts/alert', () => ({
    alertConfirm: vi.fn(async () => true),
}))

vi.mock('src/ts/bardPainter/portraitAutoSaveApi', () => ({
    getPortraitAutoSaveConfig: mockGetAutoSave,
    savePortraitToAutoSaveFolder: mockSaveAutoSave,
    portraitAutoSaveAvailable: () => true,
}))

vi.mock('src/ts/stores.svelte', async () => {
    const { writable } = await import('svelte/store')
    return {
        DBState: {
            db: {
                NAIApiKey: 'test-nai-key',
                NAIImgUrl: 'https://image.novelai.net/ai/generate-image',
                bardPainterStyles: [],
                bardPainterDefaultStyleId: '',
                bardPainterSettings: undefined,
                bardPainterLibrary: undefined,
            },
        },
        SizeStore: writable({ w: 1440, h: 900 }),
    }
})

import PersonaPortraitDialog from './PersonaPortraitDialog.svelte'

function makeNovelAiZip(marker: number): Uint8Array {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, marker])
    return zipSync({ 'image_0.png': [png, { level: 0 }] })
}

let mounted: ReturnType<typeof mount> | undefined
const createdUrls: string[] = []

beforeEach(() => {
    vi.clearAllMocks()
    createdUrls.length = 0
    URL.createObjectURL = vi.fn(() => {
        const u = `blob:portrait-${createdUrls.length + 1}`
        createdUrls.push(u)
        return u
    })
    URL.revokeObjectURL = vi.fn()
    mockGetAutoSave.mockResolvedValue({ enabled: true, folderPath: 'D:\\Portraits' })
    let seq = 0
    mockSaveAutoSave.mockImplementation(async (name: string) => {
        seq += 1
        return {
            saved: true,
            filename: `${name}-portrait-${String(seq).padStart(3, '0')}.png`,
            path: `D:\\Portraits\\${name}-portrait-${String(seq).padStart(3, '0')}.png`,
            number: seq,
        }
    })
})

afterEach(async () => {
    if (mounted) await unmount(mounted)
    mounted = undefined
    document.body.replaceChildren()
})

describe('PersonaPortraitDialog bulk download and folder auto-save', () => {
    test('auto-saves each drawn portrait with numbering and downloads all generated portraits as a numbered zip', async () => {
        mockGlobalFetch
            .mockResolvedValueOnce({ ok: true, status: 200, data: makeNovelAiZip(11) })
            .mockResolvedValueOnce({ ok: true, status: 200, data: makeNovelAiZip(22) })

        const state = $state({ open: true })
        mounted = mount(PersonaPortraitDialog, {
            target: document.body,
            props: {
                get open() { return state.open },
                set open(v: boolean) { state.open = v },
                persona: {
                    id: 'p1',
                    name: 'New Persona',
                    personaPrompt: 'Dark coat, calm gaze',
                    icon: '',
                    portraitPrompt: {
                        composition: '1boy, solo, upper body',
                        appearance: 'male, neat black hair',
                        clothing: 'black coat',
                        expression: 'calm',
                    },
                },
                onAssign: vi.fn(async () => {}),
            },
        })
        await tick()
        await new Promise((r) => setTimeout(r, 15))

        // Auto-save active hint is visible when configured
        expect(document.querySelector('[data-persona-portrait-autosave-hint]')?.textContent).toContain('D:\\Portraits')

        const drawBtn = document.querySelector<HTMLButtonElement>('[data-persona-portrait-draw]')!
        const downloadBtn = document.querySelector<HTMLButtonElement>('[data-persona-portrait-download]')!
        const downloadAllBtn = document.querySelector<HTMLButtonElement>('[data-persona-portrait-download-all]')!

        expect(downloadBtn.disabled).toBe(true)
        expect(downloadAllBtn.disabled).toBe(true)

        // Draw first portrait
        drawBtn.click()
        await tick()
        await new Promise((r) => setTimeout(r, 20))
        expect(mockSaveAutoSave).toHaveBeenCalledTimes(1)
        expect(mockSaveAutoSave.mock.calls[0][0]).toBe('New Persona')

        // Draw second portrait
        drawBtn.click()
        await tick()
        await new Promise((r) => setTimeout(r, 20))
        expect(mockSaveAutoSave).toHaveBeenCalledTimes(2)
        expect(downloadAllBtn.disabled).toBe(false)
        expect(downloadAllBtn.textContent).toContain('(2)')

        // Single download uses the active candidate's sequential number (002)
        downloadBtn.click()
        await tick()
        expect(mockDownloadFile).toHaveBeenCalledTimes(1)
        expect(mockDownloadFile.mock.calls[0][0]).toBe('New Persona-portrait-002.png')

        // Download all bundles both candidates in ascending numbered order
        downloadAllBtn.click()
        await tick()
        expect(mockDownloadFile).toHaveBeenCalledTimes(2)
        expect(mockDownloadFile.mock.calls[1][0]).toBe('New Persona-portraits-2.zip')
        const zipEntries = unzipSync(mockDownloadFile.mock.calls[1][1] as Uint8Array)
        expect(Object.keys(zipEntries)).toEqual([
            'New Persona-portrait-001.png',
            'New Persona-portrait-002.png',
        ])
        expect(zipEntries['New Persona-portrait-001.png'][8]).toBe(11)
        expect(zipEntries['New Persona-portrait-002.png'][8]).toBe(22)
    })
})
