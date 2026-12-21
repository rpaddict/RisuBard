import type { SettingItem } from './types';

export const inlayImageSettingsItems: SettingItem[] = [
    {
        id: 'inlay.lossless',
        type: 'radio',
        labelKey: 'inlayImageSaveMode',
        helpKey: 'inlayImageLossless',
        getValue: (db) => db.inlayImageLossless ? 'lossless' : 'webp',
        setValue: (db, val) => { db.inlayImageLossless = val === 'lossless'; },
        keywords: ['inlay', 'lossless', 'webp', 'compression', '인레이', '무압축', '재압축'],
        options: {
            selectOptions: [
                { value: 'webp', labelKey: 'inlayImageSaveModeWebp', descriptionKey: 'inlayImageSaveModeWebpDesc' },
                { value: 'lossless', labelKey: 'inlayImageSaveModeLossless', descriptionKey: 'inlayImageSaveModeLosslessDesc' },
            ],
        },
    },
    { id: 'inlay.priority', type: 'check', labelKey: 'inlayImagePriority', bindKey: 'inlayImagePriority', helpKey: 'inlayImagePriority', classes: 'mt-4' },
    { id: 'inlay.compress', type: 'custom', componentId: 'InlayCompressButton' },
];
