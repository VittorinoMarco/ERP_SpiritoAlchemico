<script lang="ts">
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { ShoppingBag, UserPlus, PackagePlus, Wallet, Package, UserRound, Contact, PackageMinus, Store, ArrowUpRight } from 'lucide-svelte';
  import { quickOpen } from '$lib/stores/ui';
  import { currentRole } from '$lib/stores/auth';
  import Sheet from './Sheet.svelte';

  const ACTIONS = {
    admin: [
      { label: 'Nuovo ordine', hint: 'Cliente, bottiglie, chi vende', href: '/ordini/nuovo', icon: ShoppingBag, main: true },
      { label: 'Carica merce', hint: 'Bottiglie arrivate o fattura fornitore', href: '/magazzino?azione=carico', icon: PackagePlus },
      { label: 'Nuovo cliente', hint: 'Chi compra', href: '/clienti?azione=nuovo', icon: UserPlus },
      { label: 'Nuovo agente esterno', hint: 'Senza accesso al gestionale', href: '/agenti-esterni?azione=nuovo', icon: UserRound },
      { label: 'Registra spesa', hint: 'Con o senza fattura', href: '/uscite?azione=nuovo', icon: Wallet },
      { label: 'Nuovo prodotto', hint: 'Nome e prezzi', href: '/prodotti?azione=nuovo', icon: Package }
    ],
    agente: [
      { label: 'Nuovo ordine', hint: 'Cliente e bottiglie', href: '/ordini/nuovo', icon: ShoppingBag, main: true },
      { label: 'Nuovo cliente', hint: 'Sarà assegnato a te', href: '/clienti?azione=nuovo', icon: UserPlus },
      { label: 'Nuovo contatto', hint: 'Da acquisire', href: '/crm?azione=nuovo', icon: Contact }
    ],
    magazziniere: [
      { label: 'Carica merce', hint: 'Bottiglie arrivate', href: '/magazzino?azione=carico', icon: PackagePlus, main: true },
      { label: 'Scarica merce', hint: 'Rotture, omaggi, campioni', href: '/magazzino?azione=scarico', icon: PackageMinus },
      { label: 'Deposito Colella', hint: 'Spedizioni e vendite', href: '/colella', icon: Store }
    ]
  };

  $: actions = $currentRole ? ACTIONS[$currentRole] : [];
  $: if ($page.url.href) quickOpen.set(false);

  async function go(href: string) {
    quickOpen.set(false);
    await goto(href);
  }
</script>

<Sheet open={$quickOpen} title="Cosa vuoi fare?" onclose={() => quickOpen.set(false)}>
  <div class="grid gap-2.5">
    {#each actions as a (a.href)}
      {@const main = 'main' in a && a.main}
      <button type="button" class="flex min-h-[4.5rem] items-center gap-3 p-3 text-left {main ? 'hero-mesh !rounded-[28px]' : 'card'}" onclick={() => go(a.href)}>
        <span class={main ? 'glass-dot !h-12 !w-12' : 'icon-circle !h-12 !w-12'}><svelte:component this={a.icon} class="h-5 w-5" /></span>
        <span class="min-w-0 flex-1">
          <span class="block font-medium">{a.label}</span>
          <span class="block text-xs {main ? 'text-white/80' : 'text-subtle'}">{a.hint}</span>
        </span>
        <span class="grid h-10 w-10 shrink-0 place-items-center rounded-full {main ? 'bg-white text-ink' : 'bg-navy text-white'}"><ArrowUpRight class="h-4 w-4" /></span>
      </button>
    {/each}
  </div>
</Sheet>
