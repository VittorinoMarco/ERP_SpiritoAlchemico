<script lang="ts">
  import { page } from '$app/stores';
  import { LayoutGrid, Plus } from 'lucide-svelte';
  import { TAB_IDS, itemsForRole, activeNavId, type NavItem } from '$lib/config/nav';
  import { mobileMenuOpen, quickOpen } from '$lib/stores/ui';
  import { sottoScortaCount } from '$lib/stores/magazzino';
  import { currentRole } from '$lib/stores/auth';

  $: all = itemsForRole($currentRole);
  $: ids = $currentRole ? TAB_IDS[$currentRole] : [];
  $: tabs = ids.map((id) => all.find((i) => i.id === id)).filter((i): i is NavItem => !!i);
  $: activeId = activeNavId($page.url.pathname, ids);
  $: left = tabs.slice(0, 2);
  $: right = tabs.slice(2);
  $: menuActive = !ids.includes(activeId);
</script>

{#snippet tab(item: NavItem)}
  {@const on = activeId === item.id}
  <a href={item.href} aria-current={on ? 'page' : undefined} aria-label={item.label} class="press relative grid h-[58px] w-[58px] place-items-center rounded-full {on ? 'tab-on' : 'text-ink/70'}">
    <svelte:component this={item.icon} class="h-[22px] w-[22px]" />
    {#if on}<span class="absolute bottom-[9px] h-[5px] w-[5px] rounded-full bg-amber"></span>{/if}
    {#if item.id === 'magazzino' && $sottoScortaCount > 0}
      <span class="absolute right-3.5 top-3.5 h-2 w-2 rounded-full bg-coral ring-2 ring-white"></span>
    {/if}
  </a>
{/snippet}

<nav
  class="liquid fixed inset-x-4 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto flex h-[var(--bottomnav-h)] max-w-[420px] items-center justify-between rounded-full px-1.5 lg:hidden"
  aria-label="Navigazione principale"
>
  {#each left as item (item.id)}{@render tab(item)}{/each}

  <button type="button" class="grid h-[54px] w-[54px] place-items-center rounded-full bg-navy text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_12px_22px_-10px_rgba(0,0,0,0.6)]" aria-label="Aggiungi" onclick={() => quickOpen.set(true)}>
    <Plus class="h-6 w-6" />
  </button>

  {#each right as item (item.id)}{@render tab(item)}{/each}

  <button type="button" class="relative grid h-[58px] w-[58px] place-items-center rounded-full {menuActive ? 'tab-on' : 'text-ink/70'}" aria-label="Menu" onclick={() => mobileMenuOpen.set(true)}>
    <LayoutGrid class="h-[22px] w-[22px]" />
    {#if menuActive}<span class="absolute bottom-[9px] h-[5px] w-[5px] rounded-full bg-amber"></span>{/if}
  </button>
</nav>

<style>
  :global(.tab-on) {
    background: #fff;
    color: var(--color-ink);
    box-shadow:
      0 8px 18px -10px rgba(30, 30, 50, 0.45),
      inset 0 1px 0 #fff;
  }
  :global(.tab-on) :global(svg) {
    margin-bottom: 6px;
  }
</style>
