<script lang="ts">
  export let titolo: string;
  export let sottotitolo: string | undefined = undefined;
</script>

<section class="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
  <div class="min-w-0">
    <h1 class="hidden lg:block">{titolo}</h1>
    {#if sottotitolo}
      <p class="hidden max-w-2xl px-1 text-center text-xs text-muted lg:mt-1 lg:px-0 lg:block lg:text-left lg:text-[0.9375rem]">{sottotitolo}</p>
    {/if}
  </div>
  <div class="flex flex-wrap items-center justify-center gap-2 empty:hidden lg:justify-end">
    <slot />
  </div>
</section>
