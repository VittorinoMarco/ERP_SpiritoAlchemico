<script lang="ts">
  import { page } from '$app/stores';
  import { Ellipsis, Settings } from 'lucide-svelte';
  import { RAIL_IDS, itemsForRole, activeNavId, type NavItem } from '$lib/config/nav';
  import { mobileMenuOpen } from '$lib/stores/ui';
  import { sottoScortaCount } from '$lib/stores/magazzino';
  import { currentRole } from '$lib/stores/auth';
  import Logo from './Logo.svelte';

  $: items = itemsForRole($currentRole);
  $: ids = $currentRole ? RAIL_IDS[$currentRole] : [];
  $: rail = ids.map((id) => items.find((i) => i.id === id)).filter((i): i is NavItem => !!i);
  $: activeId = activeNavId($page.url.pathname, ids);
</script>

<aside class="fixed inset-y-0 left-0 z-40 hidden w-[var(--rail-w)] flex-col items-center gap-5 py-5 lg:flex" aria-label="Navigazione principale">
  <a href="/" aria-label="Spirito Alchemico, home"><Logo /></a>

  <nav class="flex flex-1 flex-col items-center gap-2" aria-label="Menu principale">
    {#each rail as item (item.id)}
      {@const on = activeId === item.id}
      <a
        href={item.href}
        aria-current={on ? 'page' : undefined}
        aria-label={item.label}
        class="rail-link press relative grid h-12 w-12 place-items-center rounded-full {on ? 'bg-white text-ink shadow-[0_10px_22px_-12px_rgba(30,30,60,0.45)]' : 'text-muted hover:bg-white/60 hover:text-ink'}"
      >
        <svelte:component this={item.icon} class="h-5 w-5" />
        {#if item.id === 'magazzino' && $sottoScortaCount > 0}
          <span class="absolute right-2.5 top-2.5 h-2 w-2 rounded-full bg-coral ring-2 ring-white"></span>
        {/if}
        <span class="rail-tip">{item.label}</span>
      </a>
    {/each}
  </nav>

  <button type="button" class="rail-link relative grid h-12 w-12 place-items-center rounded-full text-muted hover:bg-white/60" aria-label="Altre sezioni" onclick={() => mobileMenuOpen.set(true)}>
    <Ellipsis class="h-5 w-5" /><span class="rail-tip">Tutto il resto</span>
  </button>
  <a href="/impostazioni" class="rail-link relative grid h-12 w-12 place-items-center rounded-full text-muted hover:bg-white/60" aria-label="Impostazioni">
    <Settings class="h-5 w-5" /><span class="rail-tip">Impostazioni</span>
  </a>
</aside>

<style>
  .rail-tip {
    position: absolute;
    left: calc(100% + 10px);
    top: 50%;
    transform: translate(-4px, -50%);
    padding: 0.3rem 0.7rem;
    border-radius: 9999px;
    background: var(--color-navy);
    color: #fff;
    font-size: 0.8125rem;
    white-space: nowrap;
    opacity: 0;
    pointer-events: none;
    transition:
      opacity 125ms ease-out,
      transform 125ms ease-out;
    z-index: 60;
  }
  @media (hover: hover) and (pointer: fine) {
    .rail-link:hover .rail-tip {
      opacity: 1;
      transform: translate(0, -50%);
    }
  }
  .rail-link:focus-visible .rail-tip {
    opacity: 1;
    transform: translate(0, -50%);
  }
</style>
