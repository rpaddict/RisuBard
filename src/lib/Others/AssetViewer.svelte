<script lang="ts">
  import { untrack } from 'svelte'
  import { ChevronLeft, ChevronRight, X, Search as SearchIcon } from '@lucide/svelte'
  import { language } from 'src/lang'
  import { getFileSrc, getFileSrcSync } from 'src/ts/globalApi.svelte'
  import { assetViewerStore, closeAssetViewer, getAssetThumbnailSrc } from 'src/ts/assetViewer.svelte'

  const PAGE_SIZE = 48

  let search = $state('')
  let visibleCount = $state(PAGE_SIZE)
  let zoomIndex = $state(-1) // index into the filtered list; -1 means grid view
  let resolvedUrls = $state<Record<string, string>>({}) // async-resolved URLs for non-Node environments
  let gridScroll = $state<HTMLDivElement | null>(null)
  let loadMoreSentinel = $state<HTMLDivElement | null>(null)
  let track = $state<HTMLDivElement | null>(null) // the horizontal scroll-snap container
  let scrollRaf = 0 // rAF guard so the scroll handler runs at most once per frame
  const loadingPaths = new Set<string>()
  let sourceGeneration = 0

  function getFullSrc(path: string): string {
    const syncUrl = typeof getFileSrcSync === 'function' ? getFileSrcSync(path) : null
    return syncUrl ?? resolvedUrls[path] ?? ''
  }

  // Initialize search/zoom state whenever the viewer's source items change.
  $effect(() => {
    const items = assetViewerStore.items
    const initialSearch = assetViewerStore.initialSearch
    const initialPath = assetViewerStore.initialPath
    sourceGeneration += 1
    loadingPaths.clear()
    resolvedUrls = {}
    search = initialSearch
    visibleCount = PAGE_SIZE
    const query = initialSearch.trim().toLowerCase()
    const visibleItems = query
      ? items.filter((item) => item.name.toLowerCase().includes(query))
      : items
    zoomIndex = initialPath ? visibleItems.findIndex((item) => item.path === initialPath) : -1
  })

  const filtered = $derived.by(() => {
    const query = search.trim().toLowerCase()
    const indexed = assetViewerStore.items.map((item, i) => ({ ...item, origIndex: i }))
    return query ? indexed.filter((item) => item.name.toLowerCase().includes(query)) : indexed
  })

  const visibleItems = $derived(filtered.slice(0, visibleCount))
  const hasMore = $derived(visibleCount < filtered.length)

  // Reset pagination when the search query changes so new results render immediately from the top.
  $effect(() => {
    search
    untrack(() => {
      visibleCount = PAGE_SIZE
      if (gridScroll) gridScroll.scrollTop = 0
    })
  })

  // Resolve async URLs only for currently visible grid tiles and the active zoom ±1 window.
  // On NodeOnly, getFileSrcSync returns /api/asset/<hex> synchronously so this skips all async work.
  $effect(() => {
    const targets: string[] = []
    for (const item of visibleItems) {
      targets.push(item.path)
    }
    if (zoomIndex >= 0) {
      for (let offset = -1; offset <= 1; offset++) {
        const slide = filtered[zoomIndex + offset]
        if (slide) targets.push(slide.path)
      }
    }
    const pending: string[] = []
    for (const path of targets) {
      if (!path) continue
      const syncUrl = typeof getFileSrcSync === 'function' ? getFileSrcSync(path) : null
      if (syncUrl !== null || resolvedUrls[path] || loadingPaths.has(path)) continue
      loadingPaths.add(path)
      pending.push(path)
    }
    if (pending.length === 0) return

    const generation = sourceGeneration
    void Promise.all(
      pending.map(async (path) => {
        try {
          const url = await getFileSrc(path)
          return [path, url] as const
        } catch {
          return [path, ''] as const
        } finally {
          loadingPaths.delete(path)
        }
      }),
    ).then((entries) => {
      if (generation !== sourceGeneration) return
      const updates: Record<string, string> = {}
      let count = 0
      for (const [path, url] of entries) {
        if (url && !resolvedUrls[path]) {
          updates[path] = url
          count += 1
        }
      }
      if (count > 0) {
        resolvedUrls = { ...resolvedUrls, ...updates }
      }
    })
  })

  // Incrementally mount more grid tiles as the user scrolls near the bottom.
  $effect(() => {
    const sentinel = loadMoreSentinel
    const root = gridScroll
    if (!sentinel || !root || !hasMore || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          visibleCount = Math.min(filtered.length, visibleCount + PAGE_SIZE)
        }
      },
      { root, rootMargin: '600px' },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  })

  $effect(() => {
    if (zoomIndex >= filtered.length) zoomIndex = -1
  })

  const current = $derived(zoomIndex >= 0 ? (filtered[zoomIndex] ?? null) : null)
  const canPrev = $derived(zoomIndex > 0)
  const canNext = $derived(zoomIndex >= 0 && zoomIndex < filtered.length - 1)

  // Navigation drives the scroll position; the scroll handler is the single
  // source of truth for zoomIndex. Buttons/keys scroll, swipes scroll — both
  // converge through onTrackScroll, so there is no index⇄scroll feedback loop.
  function go(offset: -1 | 1) {
    scrollToIndex(zoomIndex + offset)
  }

  function scrollToIndex(i: number) {
    if (!track || i < 0 || i >= filtered.length) return
    track.scrollLeft = i * track.clientWidth // instant jump — buttons/keys switch immediately
  }

  function onTrackScroll() {
    if (scrollRaf) return
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0
      if (!track || !track.clientWidth) return
      const i = Math.round(track.scrollLeft / track.clientWidth)
      if (i >= 0 && i < filtered.length && i !== zoomIndex) zoomIndex = i
    })
  }

  // When the zoom view opens, jump to the tapped image without animation.
  // untrack keeps zoomIndex out of the dependency set, so the user's own swipes
  // (which update zoomIndex via onTrackScroll) never trigger a re-scroll fight.
  $effect(() => {
    const el = track
    if (!el) return
    untrack(() => { el.scrollLeft = zoomIndex * el.clientWidth })
  })

  // Arrows navigate the zoom view; Escape closes the zoom, then the whole viewer.
  $effect(() => {
    if (!assetViewerStore.open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (zoomIndex >= 0) zoomIndex = -1
        else closeAssetViewer()
      } else if (zoomIndex >= 0 && e.key === 'ArrowLeft' && canPrev) go(-1)
      else if (zoomIndex >= 0 && e.key === 'ArrowRight' && canNext) go(1)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })
</script>

<div class="fixed inset-0 z-50 flex flex-col" style="background: var(--color-media-bg);">
  <!-- Header: title + search + close -->
  <div class="shrink-0 flex items-center gap-3 px-4 py-3 border-b border-media-text/10">
    <div class="flex items-center gap-2 min-w-0">
      <span class="text-media-text text-sm font-semibold truncate">{assetViewerStore.title}</span>
      <span class="text-media-text/50 text-xs shrink-0" data-asset-viewer-count>
        {#if search.trim()}
          {filtered.length} / {assetViewerStore.items.length}
        {:else}
          {assetViewerStore.items.length}
        {/if}
      </span>
    </div>
    <div class="flex items-center gap-2 ml-auto">
      <div class="relative">
        <SearchIcon size={14} class="absolute left-2 top-1/2 -translate-y-1/2 text-media-text/40 pointer-events-none" />
        <input
          class="w-40 sm:w-56 pl-7 pr-7 py-1.5 rounded bg-media-text/5 border border-media-text/15 text-media-text text-sm placeholder:text-media-text/30 focus:outline-none focus:border-media-text/40"
          placeholder={language.search}
          aria-label={language.search}
          bind:value={search}
        />
        {#if search}
          <button
            type="button"
            class="absolute right-1.5 top-1/2 -translate-y-1/2 text-media-text/50 hover:text-media-text p-0.5"
            onclick={() => { search = '' }}
            aria-label={language.close}
          >
            <X size={13} />
          </button>
        {/if}
      </div>
      <button
        type="button"
        class="w-9 h-9 rounded-full border border-media-text/20 bg-media-bg/50 hover:bg-media-bg/70 flex items-center justify-center text-media-text transition-colors"
        onclick={closeAssetViewer}
        title={language.goback}
      >
        <X size={16} />
      </button>
    </div>
  </div>

  <!-- Thumbnail grid -->
  <div bind:this={gridScroll} class="flex-1 min-h-0 overflow-y-auto p-4">
    {#if filtered.length === 0}
      <div class="h-full flex items-center justify-center text-textcolor2 text-sm">{language.noData}</div>
    {:else}
      <div class="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8 gap-3">
        {#each visibleItems as item, i (item.origIndex)}
          {@const src = getFullSrc(item.path)}
          <button
            type="button"
            class="asset-viewer-tile relative group aspect-square rounded-lg overflow-hidden bg-darkbg border border-darkborderc hover:border-borderc/70 transition-colors"
            onclick={() => (zoomIndex = i)}
          >
            {#if src}
              <img
                alt={item.name}
                class="w-full h-full object-cover"
                src={getAssetThumbnailSrc(src, item.ext)}
                loading="lazy"
                decoding="async"
              />
            {/if}
            <div class="absolute inset-x-0 bottom-0 pt-6 pb-1.5 px-2 bg-gradient-to-t from-media-bg/80 to-transparent opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity duration-150">
              <p class="text-media-text text-[11px] truncate leading-tight">{item.name}</p>
            </div>
          </button>
        {/each}
      </div>
      {#if hasMore}
        <div bind:this={loadMoreSentinel} class="flex justify-center pt-4 pb-2">
          <button
            type="button"
            data-asset-viewer-load-more
            class="px-4 py-2 rounded-md border border-media-text/20 bg-media-text/5 hover:bg-media-text/10 text-media-text text-xs transition-colors"
            onclick={() => { visibleCount = Math.min(filtered.length, visibleCount + PAGE_SIZE) }}
          >
            {language.loadMore} ({visibleItems.length} / {filtered.length})
          </button>
        </div>
      {/if}
    {/if}
  </div>
</div>

<!-- Fullscreen zoom -->
{#if zoomIndex >= 0}
  <div class="fixed inset-0 z-[60]" style="background: var(--color-media-bg);">
    <!-- Toolbar -->
    <div class="absolute top-0 inset-x-0 z-10 flex items-center gap-3 px-4 py-3 bg-gradient-to-b from-media-bg/70 to-transparent pointer-events-none">
      <div class="flex-1 min-w-0">
        <p class="text-media-text text-sm font-semibold truncate">{current?.name}</p>
        <p class="text-media-text/40 text-xs">{zoomIndex + 1} / {filtered.length}</p>
      </div>
      <button
        type="button"
        class="w-9 h-9 rounded-full border border-media-text/20 bg-media-bg/50 hover:bg-media-bg/70 flex items-center justify-center text-media-text transition-colors shrink-0 pointer-events-auto"
        onclick={() => (zoomIndex = -1)}
        title={language.goback}
      >
        <X size={16} />
      </button>
    </div>

    {#if canPrev}
      <button
        type="button"
        class="absolute left-3 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full border border-media-text/20 bg-media-bg/50 hover:bg-media-bg/70 flex items-center justify-center text-media-text transition-colors"
        onclick={() => go(-1)}
      >
        <ChevronLeft size={22} />
      </button>
    {/if}

    <!-- Swipe track: every image is a full-width snap slide, so the browser drives
         the swipe physics (follow-finger, momentum, snap) natively. Only images
         within ±1 of the current slide are mounted to bound memory. -->
    <div
      bind:this={track}
      onscroll={onTrackScroll}
      class="asset-zoom-track w-full h-full flex overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain"
    >
      {#each filtered as item, i (item.origIndex)}
        {@const zoomSrc = Math.abs(i - zoomIndex) <= 1 ? getFullSrc(item.path) : ''}
        <!-- snap-always (scroll-snap-stop: always) forbids the scroll from passing
             a snap point, so even a fast flick advances exactly one slide. -->
        <div class="snap-center snap-always shrink-0 w-full h-full flex items-center justify-center px-0 py-2 sm:px-16 sm:py-14">
          {#if zoomSrc}
            <img
              alt={item.name}
              class="max-w-full max-h-full object-contain shadow-2xl sm:rounded select-none"
              src={zoomSrc}
              decoding="async"
              draggable="false"
            />
          {/if}
        </div>
      {/each}
    </div>

    {#if canNext}
      <button
        type="button"
        class="absolute right-3 top-1/2 -translate-y-1/2 z-10 w-11 h-11 rounded-full border border-media-text/20 bg-media-bg/50 hover:bg-media-bg/70 flex items-center justify-center text-media-text transition-colors"
        onclick={() => go(1)}
      >
        <ChevronRight size={22} />
      </button>
    {/if}
  </div>
{/if}

<style>
  /* Hide the horizontal scrollbar of the swipe track (it only exists to drive
     scroll-snap navigation). Matches the SettingTabs scrollbar-hiding pattern. */
  .asset-zoom-track {
    scrollbar-width: none;
    -ms-overflow-style: none;
  }
  .asset-zoom-track::-webkit-scrollbar {
    display: none;
  }
  .asset-viewer-tile {
    content-visibility: auto;
    contain-intrinsic-size: auto 160px;
  }
</style>
