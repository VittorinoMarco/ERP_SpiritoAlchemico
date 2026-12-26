<script lang="ts">
  import { page } from '$app/stores';
  import { sectionFor } from '$lib/config/nav';
  import { currentRole } from '$lib/stores/auth';

  $: tabs = sectionFor($page.url.pathname, $currentRole);
  $: active = tabs.find((t) => t.href === $page.url.pathname);
</script>

{#if tabs.length > 1}
  <div class="mb-4 lg:max-w-xl">
    <nav class="segmented" aria-label="Sezione">
      {#each tabs as t (t.id)}
        <a href={t.href} class="segment {t === active ? 'segment-active' : ''}" aria-current={t === active ? 'page' : undefined}>{t.label}</a>
      {/each}
    </nav>
    {#if active}
      <p class="mt-2.5 px-2 text-xs text-muted lg:text-sm">{active.hint}</p>
    {/if}
  </div>
{/if}
