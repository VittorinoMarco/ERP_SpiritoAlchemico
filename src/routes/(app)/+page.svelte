<script lang="ts">
  import { onMount } from 'svelte';
  import { ShoppingBag, Truck, Wallet, ClipboardList, Package, BadgeEuro, ArrowUpRight, TriangleAlert, Rocket, CircleCheck, BarChart3 } from 'lucide-svelte';
  import { pb } from '$lib/pocketbase';
  import { currentRole, currentUser } from '$lib/stores/auth';
  import { formatEuro, formatData, dayOf, ymdLocal } from '$lib/utils/format';
  import { SOGLIA_SOTTO_SCORTA, isSottoScortaGiacenza } from '$lib/constants/inventory';
  import { getQtyReservedByDraftOrders } from '$lib/utils/inventoryDraftReservations';
  import { STATO_LABELS, pagamentoOf, type OrderStato } from '$lib/types/order';
  import { isVenditaAttiva, sumTotale } from '$lib/utils/revenue';
  import KpiCard from '$lib/components/layout/KpiCard.svelte';
  import Spinner from '$lib/components/ui/Spinner.svelte';

  type Row = Record<string, any>;

  let loading = true;
  let loadError = '';
  let orders: Row[] = [];
  let inventory: Row[] = [];
  let commissions: Row[] = [];
  let riserve = new Map<string, number>();
  let selected = 11;

  const now = new Date();
  const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const months = Array.from({ length: 12 }, (_, i) => new Date(now.getFullYear(), now.getMonth() - (11 - i), 1));
  const since = ymdLocal(months[0]);

  $: nome = ($currentUser?.nome as string | undefined) || '';
  $: isAdmin = $currentRole === 'admin';
  $: isAgente = $currentRole === 'agente';
  $: isMagazziniere = $currentRole === 'magazziniere';

  // Venduto = ordini confermati, spediti o consegnati. Le bozze sono ancora proposte.
  $: vendite = orders.filter((o) => isVenditaAttiva(o));
  $: perMese = months.map((m) => {
    const rows = vendite.filter((o) => dayOf(o.data_ordine)?.startsWith(monthKey(m)));
    const senza = sumTotale(rows.filter((o) => o.con_fattura === false));
    const totale = sumTotale(rows);
    return {
      breve: m.toLocaleDateString('it-IT', { month: 'short' }).replace('.', ''),
      lungo: m.toLocaleDateString('it-IT', { month: 'long' }),
      totale,
      fattura: totale - senza,
      senza,
      ordini: rows.length
    };
  });
  $: maxMese = Math.max(1, ...perMese.map((m) => m.totale));
  $: mese = perMese[selected];
  $: corrente = perMese[11];
  $: precedente = perMese[10];
  $: variazione = precedente?.totale ? Math.round(((corrente.totale - precedente.totale) / precedente.totale) * 100) : null;
  $: trend = variazione === null ? null : variazione >= 0 ? ('up' as const) : ('down' as const);

  $: bozze = orders.filter((o) => o.stato === 'bozza');
  $: daSpedire = orders.filter((o) => o.stato === 'confermato');
  $: inViaggio = orders.filter((o) => o.stato === 'spedito');
  $: nonPagati = vendite.filter((o) => pagamentoOf(o.stato_pagamento) !== 'pagato');
  $: provvigioni = commissions.reduce((s, c) => s + (Number(c.importo) || 0), 0);

  // Ultime 8 settimane: quanti ordini sono entrati.
  $: perSettimana = Array.from({ length: 8 }, (_, i) => {
    const fine = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (7 - i) * 7);
    const inizio = new Date(fine.getFullYear(), fine.getMonth(), fine.getDate() - 6);
    const a = ymdLocal(inizio);
    const b = ymdLocal(fine);
    return orders.filter((o) => (dayOf(o.data_ordine) ?? '') >= a && (dayOf(o.data_ordine) ?? '') <= b).length;
  });
  $: ultimiMesi = perMese.slice(-6).map((m) => m.totale);

  const byRecent = (a: Row, b: Row) =>
    (dayOf(b.data_ordine) ?? '').localeCompare(dayOf(a.data_ordine) ?? '') || String(b.created).localeCompare(String(a.created));
  $: ultimi = [...orders].sort(byRecent).slice(0, 5);
  $: coda = [...daSpedire].sort(byRecent).slice(0, 3);

  $: scorte = [...inventory].filter((i) => i.expand?.prodotto).sort((a, b) => (Number(a.giacenza) || 0) - (Number(b.giacenza) || 0));
  $: pezzi = scorte.reduce((s, i) => s + (Number(i.giacenza) || 0), 0);
  $: impegnate = [...riserve.values()].reduce((s, v) => s + v, 0);
  $: sotto = scorte.filter((s) => isSottoScortaGiacenza(s.giacenza));
  const TICKS = 44;
  $: tickImpegnati = pezzi ? Math.min(TICKS, impegnate ? Math.max(1, Math.round((impegnate / pezzi) * TICKS)) : 0) : 0;

  // La prima cosa da fare, in ordine di urgenza.
  $: avviso = isMagazziniere
    ? daSpedire.length
      ? { titolo: `${daSpedire.length} ${daSpedire.length === 1 ? 'ordine da spedire' : 'ordini da spedire'}`, testo: 'La merce è già scalata dal magazzino: va solo preparata.', azione: 'Vedi le scorte', href: '/magazzino' }
      : null
    : isAdmin && bozze.length
      ? { titolo: `${bozze.length} ${bozze.length === 1 ? 'ordine aspetta conferma' : 'ordini aspettano conferma'}`, testo: 'Finché restano in bozza il magazzino non viene scalato.', azione: 'Controlla', href: '/ordini?stato=bozza' }
      : isAdmin && daSpedire.length
        ? { titolo: `${daSpedire.length} ${daSpedire.length === 1 ? 'ordine da spedire' : 'ordini da spedire'}`, testo: 'Quando parte il pacco, segnalo come spedito.', azione: 'Apri gli ordini', href: '/ordini?stato=confermato' }
        : isAgente
          ? { titolo: 'Nuovo ordine in un minuto', testo: 'Scegli il cliente, tocca le bottiglie e invia. Lo conferma l’ufficio.', azione: 'Comincia', href: '/ordini/nuovo' }
          : null;

  const safe = <T,>(p: Promise<T>, fallback: T): Promise<T> =>
    p.catch((e) => {
      loadError = 'Alcuni dati non sono stati caricati. Ricarica la pagina.';
      console.warn('[home]', e);
      return fallback;
    });

  onMount(async () => {
    const uid = pb.authStore.model?.id;
    const aperti = `data_ordine >= "${since}" || stato = "bozza" || stato = "confermato" || stato = "spedito" || stato_pagamento != "pagato"`;
    try {
      const [ord, inv, com, ris] = await Promise.all([
        safe(pb.collection('orders').getFullList({ filter: isAgente ? `agente = "${uid}" && (${aperti})` : aperti, expand: 'cliente' }), []),
        isAgente ? Promise.resolve([]) : safe(pb.collection('inventory').getFullList({ expand: 'prodotto' }), []),
        isMagazziniere ? Promise.resolve([]) : safe(pb.collection('agent_commissions').getFullList({ filter: isAgente ? `agente = "${uid}" && stato = "maturata"` : 'stato = "maturata"' }), []),
        isAgente ? Promise.resolve(new Map<string, number>()) : getQtyReservedByDraftOrders(pb).catch(() => new Map<string, number>())
      ]);
      orders = ord;
      inventory = inv;
      commissions = com;
      riserve = ris;
    } finally {
      loading = false;
    }
  });

  const iniziali = (o: Row) => (o.expand?.cliente?.ragione_sociale ?? '?').slice(0, 2).toUpperCase();
  const nomeCliente = (o: Row) => o.expand?.cliente?.ragione_sociale ?? 'Cliente';
  const PUNTO: Record<string, string> = { bozza: 'bg-amber', confermato: 'bg-coral', spedito: 'bg-petrol', consegnato: 'bg-emerald-600', annullato: 'bg-line-strong' };
  const oggi = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long' }).format(now);
</script>

<svelte:head><title>Home · Spirito Alchemico</title></svelte:head>

{#if loading}
  <Spinner label="Carico i numeri…" />
{:else}
  {#if loadError}
    <p class="card mb-3 px-4 py-3 text-sm text-accent-strong" role="alert">{loadError}</p>
  {/if}

  <!-- ====================== Telefono e tablet ====================== -->
  <div class="mx-auto max-w-2xl space-y-3 lg:hidden">
    <h1 class="sr-only">Home</h1>

    <section class="hero-mesh p-5">
      <div class="flex items-start justify-between">
        <span class="glass-dot"><svelte:component this={isMagazziniere ? Package : BadgeEuro} class="h-5 w-5" /></span>
        <a href={isMagazziniere ? '/magazzino' : '/ordini'} class="press grid h-[52px] w-[52px] place-items-center rounded-full bg-white text-ink" aria-label={isMagazziniere ? 'Apri il magazzino' : 'Apri gli ordini'}>
          <ArrowUpRight class="h-5 w-5" />
        </a>
      </div>
      <p class="mt-6 text-[1.0625rem] font-medium first-letter:uppercase">
        {isMagazziniere ? 'Bottiglie in magazzino' : `Venduto a ${corrente.lungo}`}
      </p>
      <div class="mt-1 flex items-end justify-between gap-3">
        <p class="text-[3.25rem] font-light leading-none tracking-tight">
          {#if isMagazziniere}{pezzi}{:else}{formatEuro(corrente.totale, 0).replace(/\s?€/, '')}<span class="ml-1 text-xl font-normal">€</span>{/if}
        </p>
        {#if !isMagazziniere}
          <span class="mb-2 flex items-center" aria-hidden="true">
            {#each perMese.slice(-5) as m, i}
              {#if i}<span class="h-px w-2.5 bg-white/55"></span>{/if}
              <span class="rounded-full {i === 4 ? 'bg-white' : 'bg-white/75'}" style="width:{7 + (m.totale / maxMese) * 19}px;height:{7 + (m.totale / maxMese) * 19}px"></span>
            {/each}
          </span>
        {/if}
      </div>
      <p class="mt-2 text-xs text-white/80">
        {#if isMagazziniere}{impegnate} già richieste da ordini in bozza{:else if variazione !== null}{variazione >= 0 ? '+' : ''}{variazione}% rispetto a {precedente.lungo}{:else}{corrente.ordini} {corrente.ordini === 1 ? 'ordine' : 'ordini'} questo mese{/if}
      </p>
    </section>

    <section class="grid grid-cols-2 gap-3" aria-label="Numeri">
      {#if isMagazziniere}
        <KpiCard label="Da spedire" valore={String(daSpedire.length)} icon={Truck} micro="dots" data={[daSpedire.length]} />
        <KpiCard label="In viaggio" valore={String(inViaggio.length)} icon={ShoppingBag} micro="bars" data={perSettimana} />
        <KpiCard label="Da riordinare" valore={String(sotto.length)} icon={TriangleAlert} micro="arches" data={scorte.slice(0, 4).map((s) => Number(s.giacenza) || 0)} href="/magazzino" />
        <KpiCard label="Prodotti" valore={String(scorte.length)} icon={Package} micro="dots" data={[scorte.length]} href="/magazzino" />
      {:else}
        <KpiCard label={isAgente ? 'In attesa' : 'Da confermare'} valore={String(bozze.length)} icon={ClipboardList} micro="bars" data={perSettimana} href="/ordini?stato=bozza" />
        <KpiCard label="Da spedire" valore={String(daSpedire.length)} icon={Truck} micro="dots" data={[daSpedire.length]} href="/ordini?stato=confermato" />
        <KpiCard label="Da incassare" valore={formatEuro(sumTotale(nonPagati), 0).replace(/\s?€/, '')} unit="€" icon={BadgeEuro} micro="spark" data={ultimiMesi} href="/ordini" />
        {#if isAgente}
          <KpiCard label="Provvigioni" valore={formatEuro(provvigioni, 0).replace(/\s?€/, '')} unit="€" icon={Wallet} micro="bars" data={commissions.map((c) => Number(c.importo) || 0)} />
        {:else}
          <KpiCard label="Bottiglie" valore={String(pezzi)} icon={Package} micro="arches" data={scorte.map((s) => Number(s.giacenza) || 0)} href="/magazzino" />
        {/if}
      {/if}
    </section>

    {#if avviso}
      <a href={avviso.href} class="press card flex items-center gap-3 p-3">
        <span class="icon-circle !h-12 !w-12"><Rocket class="h-5 w-5" /></span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium leading-snug">{avviso.titolo}</span>
          <span class="mt-0.5 block text-xs text-subtle">{avviso.testo}</span>
        </span>
        <span class="arrow-btn"><ArrowUpRight class="h-[18px] w-[18px]" /></span>
      </a>
    {/if}

    {#if !isAgente}
      <a href="/magazzino" class="press card flex items-center gap-3 p-3">
        <span class="icon-circle !h-12 !w-12"><svelte:component this={sotto.length ? TriangleAlert : CircleCheck} class="h-5 w-5" /></span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-medium">Scorte</span>
          <span class="mt-0.5 block truncate text-xs text-subtle">
            {#if sotto.length}{sotto.map((s) => `${s.expand.prodotto.nome}: ${s.giacenza ?? 0}`).join(', ')}{:else}Tutte sopra {SOGLIA_SOTTO_SCORTA} bottiglie{/if}
          </span>
        </span>
        <span class="arrow-btn"><ArrowUpRight class="h-[18px] w-[18px]" /></span>
      </a>
    {/if}

    {#if !isMagazziniere}
      <section class="card p-2" aria-label="Ultimi ordini">
        <div class="flex items-center justify-between px-3 py-2">
          <h2>Ultimi ordini</h2>
          <a href="/ordini" class="text-xs font-medium text-muted">Vedi tutti</a>
        </div>
        <ul>
          {#each ultimi as o (o.id)}
            <li>
              <a href="/ordini/{o.id}" class="press flex items-center gap-3 rounded-[22px] p-2">
                <span class="icon-circle text-xs font-medium">{iniziali(o)}</span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate text-sm font-medium">{nomeCliente(o)}</span>
                  <span class="mt-0.5 flex items-center gap-1.5 text-xs text-subtle">
                    <span class="h-1.5 w-1.5 rounded-full {PUNTO[o.stato]}"></span>{STATO_LABELS[o.stato as OrderStato]} · {formatData(o.data_ordine)}
                  </span>
                </span>
                <span class="shrink-0 text-sm font-medium">{formatEuro(o.totale)}</span>
              </a>
            </li>
          {:else}
            <li class="px-3 pb-4 text-sm text-subtle">Ancora nessun ordine. Tocca «+» per il primo.</li>
          {/each}
        </ul>
      </section>
    {/if}
  </div>

  <!-- ====================== Computer ====================== -->
  <div class="hidden lg:block">
    <div class="mb-5 flex items-end justify-between gap-4">
      <div>
        <h1>Ciao{nome ? `, ${nome}` : ''}. {isMagazziniere ? 'Cosa spediamo oggi?' : 'Pronti a gestire gli ordini?'}</h1>
        <p class="mt-1 text-sm text-subtle first-letter:uppercase">{oggi}</p>
      </div>
    </div>

    <div class="grid grid-cols-[minmax(0,1fr)_300px] items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
      <div class="min-w-0 space-y-4">
        <section class="grid grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Numeri">
          {#if isMagazziniere}
            <KpiCard label="Da spedire" valore={String(daSpedire.length)} trendLabel="Confermati" icon={Truck} />
            <KpiCard label="In viaggio" valore={String(inViaggio.length)} trendLabel="Spediti" icon={ShoppingBag} />
            <KpiCard label="Bottiglie" valore={String(pezzi)} trendLabel="In magazzino" icon={Package} />
            <KpiCard label="Da riordinare" valore={String(sotto.length)} trendLabel="{SOGLIA_SOTTO_SCORTA} pezzi o meno" icon={TriangleAlert} />
          {:else}
            <KpiCard label={isAgente ? 'In attesa' : 'Da confermare'} valore={String(bozze.length)} trendLabel="Ordini in bozza" icon={ClipboardList} href="/ordini?stato=bozza" />
            <KpiCard label="Da spedire" valore={String(daSpedire.length)} trendLabel="{inViaggio.length} in viaggio" icon={Truck} href="/ordini?stato=confermato" />
            <KpiCard label="Da incassare" valore={formatEuro(sumTotale(nonPagati), 0)} trendLabel="{nonPagati.length} {nonPagati.length === 1 ? 'ordine' : 'ordini'}" icon={BadgeEuro} href="/ordini" />
            <KpiCard label="Provvigioni" valore={formatEuro(provvigioni, 0)} trendLabel={isAgente ? 'Maturate per te' : 'Maturate, da pagare'} icon={Wallet} />
          {/if}
        </section>

        {#if !isMagazziniere}
          <section class="card p-5" aria-label="Venduto">
            <div class="flex items-start justify-between gap-4">
              <div>
                <p class="text-[0.9375rem] text-muted">Venduto a {mese.lungo}</p>
                <p class="mt-2 text-[2.75rem] font-normal leading-none tracking-tight">{formatEuro(mese.totale)}</p>
                <p class="mt-2 text-xs {selected === 11 && trend === 'up' ? 'text-emerald-700' : 'text-subtle'}">
                  {#if selected === 11 && variazione !== null}{variazione >= 0 ? '+' : ''}{variazione}% sul mese prima{:else}{mese.ordini} {mese.ordini === 1 ? 'ordine' : 'ordini'}{/if}
                </p>
              </div>
              <div class="flex items-center gap-4 text-xs text-muted">
                <span class="flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-coral"></span>Con fattura</span>
                <span class="flex items-center gap-1.5"><span class="h-2 w-2 rounded-full bg-line-strong"></span>Senza fattura</span>
                {#if isAdmin}<a href="/analytics" class="pill !min-h-9 !px-4 !text-xs"><BarChart3 class="h-3.5 w-3.5" /> Tutti i numeri</a>{/if}
              </div>
            </div>
            <div class="mt-6 flex h-56 gap-2 xl:gap-4">
              {#each perMese as m, i}
                {@const on = selected === i}
                <button type="button" class="group relative flex h-full min-w-0 flex-1 flex-col items-center gap-2" onclick={() => (selected = i)} onmouseenter={() => (selected = i)} aria-pressed={on} aria-label="{m.lungo}: {formatEuro(m.totale)}">
                  <span class="flex w-full max-w-9 flex-1 flex-col justify-end gap-[3px]">
                    {#if m.totale}
                      {#if m.senza}<span class="w-full rounded-lg bg-line-strong/70" style="height:{(m.senza / maxMese) * 100}%"></span>{/if}
                      <span class="w-full rounded-lg {on ? 'bg-gradient-to-t from-coral to-[#ff7a45]' : 'bg-peach'}" style="height:{Math.max(4, (m.fattura / maxMese) * 100)}%"></span>
                    {:else}
                      <span class="h-4 w-full rounded-lg bg-wash shadow-[inset_0_0_0_1px_var(--hairline)]"></span>
                    {/if}
                  </span>
                  <span class="text-xs {on ? 'font-medium text-ink' : 'text-subtle'}">{m.breve}</span>
                </button>
              {/each}
            </div>
          </section>
        {/if}

        {#if coda.length}
          <section aria-label="Da spedire">
            <h2 class="mb-2 flex items-center gap-2 px-1">Da spedire <span class="grid h-5 min-w-5 place-items-center rounded-full bg-emerald-500 px-1 text-[0.6875rem] text-white">{daSpedire.length}</span></h2>
            <div class="grid grid-cols-2 gap-3 xl:grid-cols-3">
              {#each coda as o (o.id)}
                <a href="/ordini/{o.id}" class="press card p-3">
                  <span class="flex items-center gap-3">
                    <span class="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-[#2aa0d2] to-petrol text-sm font-medium text-white">{iniziali(o)}</span>
                    <span class="min-w-0">
                      <span class="block truncate font-medium">{nomeCliente(o)}</span>
                      <span class="block truncate text-xs text-subtle">{o.expand?.cliente?.citta || o.numero_ordine}</span>
                    </span>
                  </span>
                  <span class="mt-3 flex items-center justify-between gap-2 rounded-full bg-wash py-1.5 pl-4 pr-1.5">
                    <span class="truncate text-xs text-muted">{formatData(o.data_ordine)} · <span class="text-ink">{formatEuro(o.totale)}</span></span>
                    <span class="arrow-btn !h-8 !w-8 !bg-white !text-ink"><ArrowUpRight class="h-4 w-4" /></span>
                  </span>
                </a>
              {/each}
            </div>
          </section>
        {/if}
      </div>

      <div class="space-y-4">
        <section class="card relative overflow-hidden p-5" aria-label="Da fare">
          <div class="pointer-events-none absolute inset-0 bg-[radial-gradient(90%_75%_at_95%_100%,rgba(255,140,110,0.42),transparent_70%),radial-gradient(60%_60%_at_60%_110%,rgba(255,190,150,0.45),transparent_70%)]"></div>
          <div class="relative">
            <span class="grid h-12 w-12 place-items-center rounded-full bg-gradient-to-br from-[#ff6a3d] to-[#e23a12] text-white shadow-[0_10px_18px_-8px_rgba(226,58,18,0.8)]">
              <svelte:component this={avviso ? Rocket : CircleCheck} class="h-5 w-5" />
            </span>
            <p class="mt-4 text-[1.375rem] font-medium leading-tight tracking-tight text-balance">{avviso ? avviso.titolo : 'Tutto in pari'}</p>
            <p class="mt-2 text-sm text-muted">{avviso ? avviso.testo : 'Nessun ordine aspetta qualcosa da te.'}</p>
            <a href={avviso ? avviso.href : '/ordini/nuovo'} class="pill pill-dark mt-4">{avviso ? avviso.azione : 'Nuovo ordine'}</a>
          </div>
        </section>

        {#if !isAgente}
          <section class="card p-5" aria-label="Bottiglie disponibili">
            <p class="text-[0.9375rem] text-muted">Bottiglie disponibili</p>
            <p class="mt-2 text-[2.25rem] font-normal leading-none">{Math.max(0, pezzi - impegnate)}</p>
            <div class="mt-4 flex h-9 gap-[3px]" aria-hidden="true">
              {#each Array(TICKS) as _, t}
                <span class="flex-1 rounded-full {!pezzi ? 'bg-line' : t >= TICKS - tickImpegnati ? 'bg-amber' : 'bg-coral'}"></span>
              {/each}
            </div>
            <div class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
              <span class="flex items-center gap-1.5"><span class="h-2.5 w-1 rounded-full bg-coral"></span>{Math.max(0, pezzi - impegnate)} libere</span>
              <span class="flex items-center gap-1.5"><span class="h-2.5 w-1 rounded-full bg-amber"></span>{impegnate} in bozze</span>
            </div>
            <ul class="mt-4 divide-y divide-[var(--hairline)] text-sm">
              {#each scorte as s (s.id)}
                <li class="flex items-center justify-between gap-2 py-2">
                  <span class="truncate">{s.expand.prodotto.nome}</span>
                  <span class={isSottoScortaGiacenza(s.giacenza) ? 'text-accent-strong' : ''}>{s.giacenza ?? 0}{isSottoScortaGiacenza(s.giacenza) ? ' · da riordinare' : ''}</span>
                </li>
              {/each}
            </ul>
          </section>
        {/if}

        {#if !isMagazziniere}
          <section class="card p-3" aria-label="Ultimi ordini">
            <div class="flex items-center justify-between px-2 pb-1">
              <h2>Ultimi ordini</h2>
              <a href="/ordini" class="text-xs font-medium text-muted hover:text-ink">Vedi tutti</a>
            </div>
            <ul class="space-y-1.5">
              {#each ultimi as o (o.id)}
                <li>
                  <a href="/ordini/{o.id}" class="press flex items-center gap-3 rounded-2xl bg-white p-2.5 shadow-[inset_0_0_0_1px_var(--hairline)]">
                    <span class="icon-circle !h-9 !w-9 text-[0.6875rem]">{iniziali(o)}</span>
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-medium">{nomeCliente(o)}</span>
                      <span class="block text-xs text-subtle">{formatData(o.data_ordine)}</span>
                    </span>
                    <span class="shrink-0 text-right">
                      <span class="block text-sm font-medium">{formatEuro(o.totale)}</span>
                      <span class="flex items-center justify-end gap-1 text-[0.6875rem] text-subtle"><span class="h-1.5 w-1.5 rounded-full {PUNTO[o.stato]}"></span>{STATO_LABELS[o.stato as OrderStato]}</span>
                    </span>
                  </a>
                </li>
              {/each}
            </ul>
          </section>
        {/if}
      </div>
    </div>
  </div>
{/if}
