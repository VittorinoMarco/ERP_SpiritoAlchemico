<script lang="ts">
  import { page } from '$app/stores';
  import { LogOut } from 'lucide-svelte';
  import { SETTINGS_ITEM, INVITE_ITEM, itemsForRole, matchNavItem } from '$lib/config/nav';
  import { mobileMenuOpen } from '$lib/stores/ui';
  import { sottoScortaCount } from '$lib/stores/magazzino';
  import { currentUser, currentRole, displayName, initialsOf, ROLE_LABELS } from '$lib/stores/auth';
  import Sheet from './Sheet.svelte';

  export let onlogout: () => void = () => {};

  // Le pagine a schede (CRM, agenti esterni…) si raggiungono dalla voce madre.
  $: items = [
    ...itemsForRole($currentRole).filter((i) => !i.parent || ($currentRole === 'magazziniere' && i.id === 'colella')),
    ...($currentRole === 'admin' ? [INVITE_ITEM] : []),
    SETTINGS_ITEM
  ];
  $: activeId = matchNavItem($page.url.pathname)?.id;
  $: if ($page.url.pathname) mobileMenuOpen.set(false);
</script>

<Sheet open={$mobileMenuOpen} title="Menu" onclose={() => mobileMenuOpen.set(false)}>
  <div class="card mb-3 flex items-center gap-3 p-3">
    <span class="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-gradient-to-br from-amber to-coral font-medium text-white">{initialsOf($currentUser)}</span>
    <div class="min-w-0 flex-1">
      <p class="truncate font-medium">{displayName($currentUser)}</p>
      <p class="truncate text-xs text-subtle">{$currentRole ? ROLE_LABELS[$currentRole] : ''}</p>
    </div>
    <button type="button" class="pill" onclick={onlogout}><LogOut class="h-4 w-4" /> Esci</button>
  </div>
  <div class="grid grid-cols-3 gap-2.5">
    {#each items as item (item.id)}
      {@const on = activeId === item.id}
      <a
        href={item.href}
        onclick={() => mobileMenuOpen.set(false)}
        class="press card relative flex flex-col items-center gap-2 px-2 py-3.5 text-center {on ? '!bg-white !shadow-[inset_0_0_0_1.5px_var(--color-ink)]' : ''}"
      >
        <span class="icon-circle"><svelte:component this={item.icon} class="h-5 w-5" /></span>
        <span class="text-xs font-medium leading-tight">{item.label}</span>
        {#if item.id === 'magazzino' && $sottoScortaCount > 0}
          <span class="absolute right-2.5 top-2.5 rounded-full bg-coral px-1.5 py-0.5 text-[10px] leading-none text-white">{$sottoScortaCount}</span>
        {/if}
      </a>
    {/each}
  </div>
</Sheet>
