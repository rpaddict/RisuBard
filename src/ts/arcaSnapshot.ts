import { planArcaComplexSnapshots, shouldIncludeArcaRasterNode } from './arcaExport';

function normalizeFontFamily(family: string): string {
    return family.trim().replace(/["']/g, '');
}

function collectUsedFontFamilies(element: HTMLElement): Set<string> {
    const families = new Set<string>();
    for (const node of [element, ...Array.from(element.querySelectorAll<HTMLElement>('*'))]) {
        for (const family of getComputedStyle(node).fontFamily.split(',')) {
            families.add(normalizeFontFamily(family));
        }
    }
    return families;
}

// html-to-image only embeds @font-face rules that load a url(). Bot fonts such as
// `src: local("Impact")` are dropped, so they are copied here as-is; local() still
// resolves inside the rendered SVG image.
export function collectLocalFontFaceCSS(
    element: HTMLElement,
    styleSheets: Iterable<CSSStyleSheet> = Array.from(element.ownerDocument.styleSheets),
): string {
    const usedFamilies = collectUsedFontFamilies(element);
    const rules: string[] = [];
    for (const sheet of styleSheets) {
        let sheetRules: CSSRuleList;
        try {
            sheetRules = sheet.cssRules;
        }
        catch {
            continue;
        }
        for (const rule of Array.from(sheetRules)) {
            if (!(rule instanceof CSSFontFaceRule)) continue;
            const source = rule.style.getPropertyValue('src');
            if (!source || /url\s*\(/i.test(source)) continue;
            if (usedFamilies.has(normalizeFontFamily(rule.style.getPropertyValue('font-family')))) {
                rules.push(rule.cssText);
            }
        }
    }
    return rules.join('\n');
}

// Off-screen `loading="lazy"` images (bot sprites, every message staged by the chat log)
// have not loaded yet, so their computed size is 0 and html-to-image copies that size
// into the snapshot. Load them first so the sprite keeps its real size.
export async function loadLazyImages(element: HTMLElement): Promise<void> {
    const images = element instanceof HTMLImageElement
        ? [element]
        : Array.from(element.querySelectorAll('img'));
    await Promise.all(images.map(async (image) => {
        if (image.loading === 'lazy') image.loading = 'eager';
        if (!image.complete) {
            await new Promise<void>((resolve) => {
                image.addEventListener('load', () => resolve(), { once: true });
                image.addEventListener('error', () => resolve(), { once: true });
            });
        }
        await image.decode?.().catch(() => undefined);
    }));
}

export const ARCA_SNAPSHOT_PIXEL_RATIO = 2;
export const ARCA_SNAPSHOT_WEBP_QUALITY = 0.85;

function parsePx(value: string): number {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
}

// When a block wrapper (e.g. a status HUD + minimap wrapper) has no top padding/border
// and normal overflow, its first in-flow child's positive margin-top collapses outside
// the wrapper in the live DOM so it is excluded from the wrapper's clientHeight.
// Inside html-to-image's SVG <foreignObject> (a new BFC), that child margin-top stays
// inside and shifts the content down, clipping the bottom by that exact amount.
export function measureCollapsedTopMargin(
    element: HTMLElement,
    readStyle: (el: Element) => CSSStyleDeclaration = el => getComputedStyle(el),
): number {
    let current: HTMLElement | null = element;
    let maxMargin = 0;

    while (current) {
        const style = readStyle(current);
        const display = style.getPropertyValue('display').trim();
        if (display !== 'block' && display !== 'list-item') break;
        const overflowY = style.getPropertyValue('overflow-y').trim() || style.getPropertyValue('overflow').trim();
        if (overflowY && overflowY !== 'visible') break;
        if (parsePx(style.getPropertyValue('padding-top')) > 0) break;
        if (parsePx(style.getPropertyValue('border-top-width')) > 0) break;

        let firstFlowChild: HTMLElement | null = null;
        for (const node of Array.from(current.childNodes)) {
            if (node.nodeType === Node.TEXT_NODE) {
                if (node.textContent?.trim()) return maxMargin;
                continue;
            }
            if (!(node instanceof HTMLElement)) continue;
            const childStyle = readStyle(node);
            if (childStyle.getPropertyValue('display').trim() === 'none') continue;
            const pos = childStyle.getPropertyValue('position').trim();
            if (pos === 'absolute' || pos === 'fixed') continue;
            const floatVal = childStyle.getPropertyValue('float').trim();
            if (floatVal && floatVal !== 'none') continue;
            firstFlowChild = node;
            break;
        }

        if (!firstFlowChild) break;
        const childMarginTop = parsePx(readStyle(firstFlowChild).getPropertyValue('margin-top'));
        if (childMarginTop > maxMargin) {
            maxMargin = childMarginTop;
        }
        current = firstFlowChild;
    }

    return maxMargin;
}

// WebP keeps the alpha channel a sprite needs where it sticks out of its background.
// Browsers without a WebP encoder return PNG from toDataURL, which is used as is.
export function encodeArcaSnapshot(canvas: HTMLCanvasElement): string {
    return canvas.toDataURL('image/webp', ARCA_SNAPSHOT_WEBP_QUALITY);
}

// Arca's sanitizer strips flex, grid and position, so layout-dependent blocks
// are rasterized from the rendered DOM instead of being rebuilt as HTML.
export async function renderArcaComplexBlock(element: HTMLElement): Promise<readonly string[]> {
    const { getFontEmbedCSS, toCanvas } = await import('html-to-image');
    await loadLazyImages(element);
    const snapshotPlan = planArcaComplexSnapshots(element);
    // Without the block's own @font-face rules the snapshot falls back to wider fonts,
    // so fixed-width labels clip or wrap. Only families the block uses are embedded.
    let fontEmbedCSS: string | undefined;
    try {
        const embedded = await getFontEmbedCSS(element, { cacheBust: false });
        fontEmbedCSS = [embedded, collectLocalFontFaceCSS(element)].filter(Boolean).join('\n');
    }
    catch (cause) {
        console.warn('Arca snapshot fonts skipped:', cause);
    }
    // Arca shows pasted images at the column width, so a 1x snapshot from a 100% scale
    // monitor looks blurry. A fixed 2x WebP keeps detail and transparency at a modest size.
    const pixelRatio = ARCA_SNAPSHOT_PIXEL_RATIO;
    const images: string[] = [];
    const failures: unknown[] = [];

    for (const target of snapshotPlan) {
        const rect = target.element.getBoundingClientRect();
        const collapsedTopMargin = target.kind === 'main' ? measureCollapsedTopMargin(target.element) : 0;
        const mainWidth = rect.width >= 2 ? Math.ceil(rect.width) : undefined;
        const mainHeight = rect.height >= 2 ? Math.ceil(rect.height) : undefined;
        try {
            const canvas = await toCanvas(target.element, {
                cacheBust: false,
                pixelRatio,
                ...(fontEmbedCSS === undefined ? { skipFonts: true } : { fontEmbedCSS }),
                width: target.kind === 'panel' ? Math.min(760, Math.max(220, rect.width)) : mainWidth,
                ...(target.kind === 'main' && mainHeight ? { height: mainHeight } : {}),
                filter: node => shouldIncludeArcaRasterNode(node, target.excludeElements),
                // The clone keeps computed margins such as `margin: 0 auto` resolved to
                // pixels, which would shift the content inside a canvas sized to the border box.
                // A negative marginTop cancels any collapsed child margin-top that would otherwise
                // push content downward inside the SVG foreignObject BFC and clip the bottom.
                style: target.kind === 'panel' ? {
                    margin: '0',
                    position: 'relative',
                    inset: 'auto',
                    top: 'auto',
                    right: 'auto',
                    bottom: 'auto',
                    left: 'auto',
                    transform: 'none',
                    opacity: '1',
                    visibility: 'visible',
                    pointerEvents: 'auto',
                } : {
                    margin: '0',
                    ...(collapsedTopMargin > 0 ? { marginTop: `${-collapsedTopMargin}px` } : {}),
                },
            });
            images.push(encodeArcaSnapshot(canvas));
        }
        catch (cause) {
            failures.push(cause);
        }
    }
    if (images.length === 0 && failures.length > 0) throw failures[0];
    return images;
}
