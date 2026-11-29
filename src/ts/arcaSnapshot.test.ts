// @vitest-environment happy-dom

import { describe, expect, it } from 'vitest';
import { vi } from 'vitest';
import { collectLocalFontFaceCSS, encodeArcaSnapshot, loadLazyImages, measureCollapsedTopMargin } from './arcaSnapshot';

describe('encodeArcaSnapshot', () => {
    it('encodes snapshots as quality 85 WebP so transparency survives', () => {
        const toDataURL = vi.fn(() => 'data:image/webp;base64,AAAA');
        const canvas = { toDataURL } as unknown as HTMLCanvasElement;

        expect(encodeArcaSnapshot(canvas)).toBe('data:image/webp;base64,AAAA');
        expect(toDataURL).toHaveBeenCalledWith('image/webp', 0.85);
    });
});

describe('loadLazyImages', () => {
    it('switches lazy sprites to eager loading before the snapshot', async () => {
        const block = document.createElement('div');
        block.innerHTML = '<span><img loading="lazy" alt="sprite"></span><img alt="eager">';
        // happy-dom never finishes loading images; a real browser fires load or error.
        for (const image of Array.from(block.querySelectorAll('img'))) {
            Object.defineProperty(image, 'complete', { value: true });
        }

        await loadLazyImages(block);

        expect(Array.from(block.querySelectorAll('img')).map(image => image.loading)).toEqual(['eager', 'auto']);
    });
});

describe('collectLocalFontFaceCSS', () => {
    it('keeps local-only font faces the block uses and leaves url fonts to html-to-image', () => {
        const style = document.createElement('style');
        style.textContent = [
            '@font-face{font-family:"Bot Heavy";src:local("Impact")}',
            '@font-face{font-family:"Unused Heavy";src:local("Impact")}',
            '@font-face{font-family:"Web Font";src:url("/font.woff2")}',
        ].join('\n');
        document.head.appendChild(style);
        const block = document.createElement('div');
        block.innerHTML = '<span style="font-family: \'Bot Heavy\', \'Web Font\', sans-serif">6</span>';
        document.body.appendChild(block);

        const css = collectLocalFontFaceCSS(block, [style.sheet as CSSStyleSheet]);

        expect(css).toContain('Bot Heavy');
        expect(css).not.toContain('Unused Heavy');
        expect(css).not.toContain('Web Font');
        style.remove();
        block.remove();
    });
});

describe('measureCollapsedTopMargin', () => {
    it('detects a first in-flow child margin-top that collapses out of a plain block wrapper', () => {
        const wrapper = document.createElement('div');
        wrapper.style.display = 'block';
        const hud = document.createElement('div');
        hud.style.display = 'flex';
        hud.style.marginTop = '22.4px';
        const minimap = document.createElement('label');
        minimap.style.position = 'absolute';
        wrapper.append(hud, minimap);

        expect(measureCollapsedTopMargin(wrapper, el => (el as HTMLElement).style)).toBeCloseTo(22.4);
    });

    it('returns 0 when the wrapper creates a BFC or has top padding', () => {
        const wrapper = document.createElement('div');
        wrapper.style.display = 'block';
        wrapper.style.overflow = 'hidden';
        const hud = document.createElement('div');
        hud.style.marginTop = '22.4px';
        wrapper.append(hud);

        expect(measureCollapsedTopMargin(wrapper, el => (el as HTMLElement).style)).toBe(0);
    });
});
