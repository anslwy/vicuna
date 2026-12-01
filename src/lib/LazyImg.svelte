<script lang="ts">
  import { isImageRef, resolveImage } from "$lib/lazyImages";
  let { chatId, src, alt = "" }: { chatId: string | null | undefined; src: string; alt?: string } = $props();
  let shown = $state<string | null>(null);
  let failed = $state(false);
  $effect(() => {
    const s = src;
    failed = false;
    if (!isImageRef(s)) {
      shown = s;
      return;
    }
    shown = null;
    let live = true;
    resolveImage(chatId, s).then((d) => { if (live) shown = d; }).catch(() => { if (live) failed = true; });
    return () => { live = false; };
  });
</script>

{#if shown}
  <img src={shown} {alt} />
{:else}
  <span class="lazy-img" class:failed data-testid="lazy-image" aria-label={failed ? "Picture couldn't be loaded" : "Loading picture"}>{failed ? "!" : ""}</span>
{/if}

<style>
  .lazy-img { display: inline-flex; align-items: center; justify-content: center; width: 96px; height: 72px; border-radius: 8px; background: var(--hover-2, rgba(127,127,127,0.15)); color: var(--text-3, #888); font-size: 13px; }
  .lazy-img:not(.failed) { animation: lazy-pulse 1.2s ease-in-out infinite; }
  @keyframes lazy-pulse { 50% { opacity: 0.55; } }
  @media (prefers-reduced-motion: reduce) { .lazy-img:not(.failed) { animation: none; } }
</style>
