<script lang="ts">
  import { onDestroy } from 'svelte';
  import { browser } from '$app/environment';
  import { X } from 'lucide-svelte';

  /** Foglio dal basso sul telefono, finestra centrata sul computer. */
  export let open = false;
  export let title = '';
  export let onclose: () => void = () => {};

  let locked = false;
  $: if (browser) {
    if (open && !locked) {
      document.body.style.overflow = 'hidden';
      locked = true;
    } else if (!open && locked) {
      document.body.style.overflow = '';
      locked = false;
    }
  }
  onDestroy(() => {
    if (browser && locked) document.body.style.overflow = '';
  });
</script>

<svelte:window onkeydown={(e) => open && e.key === 'Escape' && onclose()} />

{#if open}
  <div class="scrim fixed inset-0 z-[60] flex items-end justify-center sm:items-center sm:p-4" onclick={(e) => e.target === e.currentTarget && onclose()} role="presentation">
    <div class="sheet-up liquid flex max-h-[88dvh] w-full flex-col rounded-t-[36px] !bg-[rgba(248,247,246,0.86)] sm:max-w-lg sm:rounded-[30px]" role="dialog" aria-modal="true" aria-label={title}>
      <div class="mx-auto mt-2.5 h-1 w-10 rounded-full bg-black/15 sm:hidden"></div>
      <div class="flex items-center justify-between gap-3 px-5 pb-3 pt-3">
        <h2 class="truncate">{title}</h2>
        <button type="button" class="round-btn !h-10 !w-10" onclick={onclose} aria-label="Chiudi"><X class="h-4 w-4" /></button>
      </div>
      <div class="flex-1 overflow-y-auto overscroll-contain px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <slot />
      </div>
    </div>
  </div>
{/if}
