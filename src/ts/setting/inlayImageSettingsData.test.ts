import { describe, expect, test } from 'vitest'
import { inlayImageSettingsItems } from './inlayImageSettingsData'
import { languageEnglish } from 'src/lang/en'
import { languageKorean } from 'src/lang/ko'

describe('inlayImageSettingsItems', () => {
    const saveModeItem = inlayImageSettingsItems.find((item) => item.id === 'inlay.lossless')

    test('exposes WebP 0.85 default and uncompressed lossless radio choices backed by inlayImageLossless', () => {
        expect(saveModeItem).toBeDefined()
        expect(saveModeItem?.type).toBe('radio')

        const values = saveModeItem?.options?.selectOptions?.map((opt) => opt.value)
        expect(values).toEqual(['webp', 'lossless'])

        const db = { inlayImageLossless: false } as any
        expect(saveModeItem?.getValue?.(db)).toBe('webp')

        saveModeItem?.setValue?.(db, 'lossless')
        expect(db.inlayImageLossless).toBe(true)
        expect(saveModeItem?.getValue?.(db)).toBe('lossless')

        saveModeItem?.setValue?.(db, 'webp')
        expect(db.inlayImageLossless).toBe(false)
        expect(saveModeItem?.getValue?.(db)).toBe('webp')
    })

    test('defines all radio labels and descriptions in both English and Korean dictionaries', () => {
        expect(saveModeItem?.labelKey).toBe('inlayImageSaveMode')
        expect((languageEnglish as any)[saveModeItem!.labelKey!]).toBeTruthy()
        expect((languageKorean as any)[saveModeItem!.labelKey!]).toBeTruthy()

        for (const opt of saveModeItem?.options?.selectOptions ?? []) {
            expect((languageEnglish as any)[opt.labelKey!]).toBeTruthy()
            expect((languageKorean as any)[opt.labelKey!]).toBeTruthy()
            expect((languageEnglish as any)[opt.descriptionKey!]).toBeTruthy()
            expect((languageKorean as any)[opt.descriptionKey!]).toBeTruthy()
        }
    })
})
