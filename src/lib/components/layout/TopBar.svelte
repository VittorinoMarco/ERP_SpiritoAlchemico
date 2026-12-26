<script lang="ts">
  import { page } from '$app/stores';
  import { Search, Bell, ChevronLeft, Plus } from 'lucide-svelte';
  import { matchNavItem } from '$lib/config/nav';
  import { searchOpen, notificationsOpen, mobileMenuOpen, quickOpen } from '$lib/stores/ui';
  import { unreadCount } from '$lib/stores/notifications';
  import { currentUser, displayName, initialsOf } from '$lib/stores/auth';
  import NotificationPanel from '$lib/components/notifications/NotificationPanel.svelte';

  $: current = matchNavItem($page.url.pathname);
  $: segments = $page.url.pathname.split('/').filter(Boolean);
  // Dentro una scheda o un modulo c'è la freccia indietro, come in un'app.
  $: isDetail = segments.length > 1;
  $: nome = ($currentUser?.nome as string | undefined) || '';
  $: titolo =
    $page.url.pathname === '/ordini/nuovo'
      ? 'Nuovo ordine'
      : current?.id === 'dashboard'
        ? `Ciao${nome ? `, ${nome}` : ''}`
        : (current?.label ?? 'Spirito Alchemico');
</script>

<header
  class="topbar sticky top-0 z-30 flex items-center gap-3 px-4 pb-2 pt-[calc(env(safe-area-inset-top)+0.625rem)] lg:static lg:px-6 lg:pb-0 lg:pt-5"
>
  {#if isDetail}
    <a href={'/' + segments[0]} class="round-btn lg:hidden" aria-label="Indietro"><ChevronLeft class="h-5 w-5" /></a>
  {:else}
    <button type="button" class="round-btn lg:hidden" aria-label="Cerca" onclick={() => searchOpen.set(true)}>
      <Search class="h-[19px] w-[19px]" />
    </button>
  {/if}

  <p class="min-w-0 flex-1 truncate text-center text-[1.0625rem] font-medium lg:hidden">{titolo}</p>

  <button
    type="button"
    class="hidden h-11 w-full max-w-[22rem] items-center gap-3 rounded-full bg-white/70 px-4 text-[0.9375rem] text-subtle shadow-[inset_0_0_0_1px_var(--hairline)] lg:flex"
    onclick={() => searchOpen.set(true)}
  >
    <Search class="h-4 w-4" />
    <span class="flex-1 text-left">Cerca clienti, ordini, bottiglie</span>
    <kbd class="rounded-md bg-wash px-1.5 py-0.5 font-sans text-[0.6875rem]">⌘K</kbd>
  </button>

  <div class="flex shrink-0 items-center gap-2 lg:ml-auto">
    <div class="relative">
      <button type="button" class="round-btn relative" aria-label="Notifiche" aria-expanded={$notificationsOpen} onclick={() => notificationsOpen.update((v) => !v)}>
        <Bell class="h-[19px] w-[19px]" />
        {#if $unreadCount > 0}
          <span class="absolute right-[11px] top-[11px] h-2 w-2 rounded-full bg-coral ring-2 ring-white"></span>
          <span class="sr-only">{$unreadCount} da leggere</span>
        {/if}
      </button>
      <NotificationPanel open={$notificationsOpen} onclose={() => notificationsOpen.set(false)} />
    </div>
    <button
      type="button"
      class="hidden h-[46px] w-[46px] place-items-center rounded-full bg-gradient-to-br from-amber to-coral text-sm font-medium text-white ring-2 ring-white lg:grid"
      aria-label="Il mio account, {displayName($currentUser)}"
      title={displayName($currentUser)}
      onclick={() => mobileMenuOpen.set(true)}
    >
      {initialsOf($currentUser)}
    </button>
    <button type="button" class="pill hidden lg:inline-flex" onclick={() => quickOpen.set(true)}>
      <Plus class="h-4 w-4" /> Aggiungi
    </button>
  </div>
</header>
