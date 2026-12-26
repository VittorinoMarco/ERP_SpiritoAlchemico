<script lang="ts">
  import EmptyState from '$lib/components/ui/EmptyState.svelte';
  import Spinner from '$lib/components/ui/Spinner.svelte';
  import PageHeader from '$lib/components/layout/PageHeader.svelte';
  import { ymdLocal } from '$lib/utils/format';
  import { onMount } from 'svelte';
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { pb } from '$lib/pocketbase';
  import Card from '$lib/components/ui/Card.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import KpiCard from '$lib/components/layout/KpiCard.svelte';
  import { formatEuro } from '$lib/utils/format';
  import BarChart from '$lib/components/charts/BarChart.svelte';
  import {
    Plus,
    AlertTriangle,
    Package,
    ArrowDownToLine,
    ArrowUpFromLine,
    RotateCcw,
    ImageOff,
    Search,
    ArrowLeftRight
  } from 'lucide-svelte';
  import MagazzinoSupplierPanel from '$lib/components/magazzino/MagazzinoSupplierPanel.svelte';
  import type { Inventory, InventoryMovement, MovementTipo } from '$lib/types/inventory';
  import { MOVIMENTO_LABELS, MOVIMENTO_COLORS } from '$lib/types/inventory';
  import type { Product } from '$lib/types/product';
  import { sottoScortaCount } from '$lib/stores/magazzino';
  import { isSottoScortaGiacenza } from '$lib/constants/inventory';
  import { getQtyReservedByDraftOrders } from '$lib/utils/inventoryDraftReservations';
  import { eseguiCaricoMagazzino, eseguiScaricoMagazzino } from '$lib/utils/inventoryCarico';

  type TabId = 'giacenze' | 'movimenti' | 'report';

  let activeTab: TabId = 'giacenze';
  let loading = true;
  let inventory: (Inventory & { expand?: { prodotto?: Product } })[] = [];
  let movements: (InventoryMovement & {
    expand?: { prodotto?: Product; utente?: { nome?: string; cognome?: string; email?: string } };
  })[] = [];
  let products: Product[] = [];
  let modalOpen = false;
  let movimentoTipo: MovementTipo = 'carico';
  let movimentoProdotto = '';
  let movimentoQuantita = '';
  let movimentoCausale = '';
  let movimentoLottoDogana = '';
  let movimentoPrezzo = '';
  let movimentoFornitore = '';
  let movimentoDocumento = '';
  type Lotto = {
    id: string;
    lotto_interno?: string;
    lotto_dogana?: string;
    quantita?: number;
    prezzo_unitario?: number;
    numero_documento?: string;
    fornitore?: string;
    expand?: { prodotto?: { nome?: string } };
  };
  let lotti: Lotto[] = [];
  let movimentoNote = '';
  let movimentoSaving = false;
  let movimentoErrore = '';
  let filterProdotto = '';
  let filterUbicazione = '';
  let soloSottoScorta = false;
  let filterMovTipo: MovementTipo | '' = '';
  let filterMovProdotto = '';
  let filterMovFrom = '';
  let filterMovTo = '';
  let reportPeriod = '7'; // giorni
  /** Qtà impegnate da ordini in bozza (per prodotto). */
  let draftReservations = new Map<string, number>();

  $: valoreTotale = inventory.reduce((s, inv) => {
    const p = inv.expand?.prodotto;
    const prezzo = p?.prezzo_listino ?? 0;
    return s + (inv.giacenza ?? 0) * prezzo;
  }, 0);

  $: sottoScortaList = inventory.filter((inv) => isSottoScortaGiacenza(inv.giacenza));
  $: sottoScortaNum = sottoScortaList.length;

  $: today = ymdLocal(new Date());
  $: movimentiOggi = movements.filter(
    (m) => m.data_movimento?.startsWith(today)
  ).length;

  $: ubicazioni = [...new Set(inventory.map((i) => i.ubicazione).filter(Boolean))].sort() as string[];

  $: filteredGiacenze = inventory.filter((inv) => {
    const matchProdotto =
      !filterProdotto ||
      inv.expand?.prodotto?.nome?.toLowerCase().includes(filterProdotto.toLowerCase()) ||
      inv.expand?.prodotto?.sku?.toLowerCase().includes(filterProdotto.toLowerCase());
    const matchUbicazione = !filterUbicazione || inv.ubicazione === filterUbicazione;
    const matchSottoScorta = !soloSottoScorta || isSottoScortaGiacenza(inv.giacenza);
    return matchProdotto && matchUbicazione && matchSottoScorta;
  });

  $: filteredMovimenti = movements.filter((m) => {
    const matchTipo = !filterMovTipo || m.tipo === filterMovTipo;
    const matchProdotto =
      !filterMovProdotto || m.prodotto === filterMovProdotto;
    let matchPeriod = true;
    if (filterMovFrom || filterMovTo) {
      const d = m.data_movimento ? new Date(m.data_movimento).getTime() : 0;
      if (filterMovFrom && d < new Date(filterMovFrom).getTime()) matchPeriod = false;
      if (filterMovTo && d > new Date(filterMovTo + 'T23:59:59').getTime()) matchPeriod = false;
    }
    return matchTipo && matchProdotto && matchPeriod;
  });

  $: reportMovimentiData = (() => {
    const days = parseInt(reportPeriod, 10) || 7;
    const byDay: Record<string, number> = {};
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = ymdLocal(d);
      byDay[key] = 0;
    }
    for (const m of movements) {
      if (m.data_movimento) {
        const key = m.data_movimento.split('T')[0];
        if (key in byDay) byDay[key] = (byDay[key] ?? 0) + 1;
      }
    }
    const keys = Object.keys(byDay).sort();
    return {
      labels: keys.map((k) => {
        const d = new Date(k);
        return d.toLocaleDateString('it-IT', { day: '2-digit', month: 'short' });
      }),
      values: keys.map((k) => byDay[k] ?? 0)
    };
  })();

  $: reportValorePerProdotto = inventory
    .map((inv) => {
      const p = inv.expand?.prodotto;
      return {
        nome: p?.nome ?? '—',
        valore: (inv.giacenza ?? 0) * (p?.prezzo_listino ?? 0)
      };
    })
    .filter((x) => x.valore > 0)
    .sort((a, b) => b.valore - a.valore)
    .slice(0, 10);

  $: barChartConfig = {
    data: {
      labels: reportMovimentiData.labels,
      datasets: [
        {
          label: 'Movimenti',
          data: reportMovimentiData.values,
          backgroundColor: '#f2542d',
          borderRadius: 6
        }
      ]
    },
    options: {
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { display: false } },
        y: { grid: { color: '#e4e8f1' }, beginAtZero: true }
      }
    }
  };

  $: horizontalBarConfig = {
    data: {
      labels: reportValorePerProdotto.map((x) => x.nome),
      datasets: [
        {
          label: 'Valore',
          data: reportValorePerProdotto.map((x) => x.valore),
          backgroundColor: '#f2542d',
          borderRadius: 6
        }
      ]
    },
    options: {
      indexAxis: 'y' as const,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { color: '#e4e8f1' }, beginAtZero: true },
        y: { grid: { display: false } }
      }
    }
  };

  onMount(loadData);

  function apriMovimento(tipo: MovementTipo, prodottoId = '') {
    movimentoTipo = tipo;
    movimentoProdotto = prodottoId;
    movimentoQuantita = '';
    movimentoCausale = '';
    movimentoLottoDogana = '';
    movimentoPrezzo = '';
    movimentoFornitore = '';
    movimentoDocumento = '';
    movimentoErrore = '';
    modalOpen = true;
  }

  $: azione = $page.url.searchParams.get('azione');
  $: if (azione === 'carico' || azione === 'scarico') {
    apriMovimento(azione);
    goto('/magazzino', { replaceState: true, noScroll: true, keepFocus: true });
  }

  $: giacenzaScelta = inventory.find((i) => i.prodotto === movimentoProdotto)?.giacenza ?? 0;

  async function loadData() {
    try {
      /** Ogni fetch isolato: se fallisce ordini/bozze, i prodotti restano comunque caricati (select fattura fornitore). */
      const [invList, movList, prodList, resMap, lotList] = await Promise.all([
        pb.collection('inventory').getFullList({ expand: 'prodotto' }).catch(() => []),
        pb.collection('inventory_movements')
          .getFullList({
            expand: 'prodotto,utente',
            sort: '-data_movimento'
          })
          .catch(() => []),
        pb.collection('products').getFullList<Product>().catch(() => []),
        getQtyReservedByDraftOrders(pb).catch(() => new Map<string, number>()),
        pb.collection('inventory_lots').getFullList({ expand: 'prodotto', sort: '-created' }).catch(() => [])
      ]);
      inventory = invList as typeof inventory;
      movements = movList as typeof movements;
      products = prodList;
      draftReservations = resMap;
      lotti = lotList as Lotto[];
    } catch {
      inventory = [];
      movements = [];
      products = [];
      draftReservations = new Map();
    } finally {
      loading = false;
      sottoScortaCount.set(inventory.filter((i) => isSottoScortaGiacenza(i.giacenza)).length);
    }
  }

  async function saveMovimento() {
    const qty = parseInt(movimentoQuantita, 10);
    if (!movimentoProdotto || isNaN(qty)) return;
    if (movimentoTipo === 'rettifica' ? qty < 0 : qty <= 0) return;
    movimentoSaving = true;
    movimentoErrore = '';
    try {
      const uid = (pb.authStore.model as { id?: string } | null)?.id;
      let mov: { id: string };
      if (movimentoTipo === 'scarico') {
        const r = await eseguiScaricoMagazzino(pb, {
          prodottoId: movimentoProdotto,
          quantita: qty,
          causale: movimentoCausale.trim() || undefined,
          utenteId: uid
        });
        mov = { id: r.movementId };
      } else if (movimentoTipo === 'carico') {
        const r = await eseguiCaricoMagazzino(pb, {
          prodottoId: movimentoProdotto,
          quantita: qty,
          causale: movimentoCausale.trim() || undefined,
          utenteId: uid,
          lottoDogana: movimentoLottoDogana.trim() || undefined,
          prezzoUnitario: Number(String(movimentoPrezzo).replace(',', '.')) || undefined,
          fornitore: movimentoFornitore.trim() || undefined,
          numeroDocumento: movimentoDocumento.trim() || undefined
        });
        mov = { id: r.movementId };
      } else {
        // RETTIFICA = inventario fisico: la quantità inserita è la GIACENZA CONTATA (non un incremento).
        // Prima la rettifica poteva solo aumentare la giacenza; ora corregge anche in diminuzione.
        const fresh = await pb.collection('inventory').getFullList({ filter: `prodotto = "${movimentoProdotto}"` });
        const inv = fresh[0] as { id: string; giacenza?: number } | undefined;
        const prima = inv?.giacenza ?? 0;
        const contata = qty;
        const diff = contata - prima;
        if (diff === 0) {
          alert('La giacenza contata coincide con quella a sistema: nessuna rettifica necessaria.');
          movimentoSaving = false;
          return;
        }
        const m = await pb.collection('inventory_movements').create({
          prodotto: movimentoProdotto,
          tipo: 'rettifica',
          quantita: Math.abs(diff),
          causale: `Rettifica inventario: da ${prima} a ${contata}${movimentoCausale.trim() ? ` · ${movimentoCausale.trim()}` : ''}`,
          utente: uid
        });
        mov = { id: (m as { id: string }).id };
        if (inv) {
          await pb.collection('inventory').update(inv.id, { giacenza: contata });
        } else {
          await pb.collection('inventory').create({
            prodotto: movimentoProdotto,
            giacenza: contata,
            giacenza_minima: 0
          });
        }
      }
      const [newInv, newMov, resMap, newLots] = await Promise.all([
        pb.collection('inventory').getFullList({ expand: 'prodotto' }),
        pb.collection('inventory_movements').getFullList({
          expand: 'prodotto,utente',
          sort: '-data_movimento'
        }),
        getQtyReservedByDraftOrders(pb),
        pb.collection('inventory_lots').getFullList({ expand: 'prodotto', sort: '-created' }).catch(() => [])
      ]);
      inventory = newInv as typeof inventory;
      lotti = newLots as Lotto[];
      movements = newMov as typeof movements;
      draftReservations = resMap;
      sottoScortaCount.set(inventory.filter((i) => isSottoScortaGiacenza(i.giacenza)).length);
      const prod = products.find((p) => p.id === movimentoProdotto);
      const prodName = prod?.nome ?? prod?.sku ?? movimentoProdotto;
      try {
        await pb.collection('activity_log').create({
          utente: (pb.authStore.model as any)?.id,
          azione: 'movimento_magazzino',
          collection_rif: 'inventory_movements',
          record_rif: mov.id,
          dettagli: JSON.stringify({
            messaggio: `${movimentoTipo === 'carico' ? 'Carico' : movimentoTipo === 'scarico' ? 'Scarico' : 'Rettifica'} ${prodName}: ${Math.abs(qty)}`
          })
        });
      } catch {
        // ignore
      }
      modalOpen = false;
      movimentoTipo = 'carico';
      movimentoProdotto = '';
      movimentoQuantita = '';
      movimentoCausale = '';
      movimentoLottoDogana = '';
      movimentoNote = '';
    } catch (e: any) {
      console.error(e);
      movimentoErrore = e?.message ?? 'Movimento non salvato. Riprova.';
    } finally {
      movimentoSaving = false;
    }
  }

  function getImageUrl(p: Product): string {
    if (p?.immagine) return pb.files.getUrl(p as any, p.immagine, { thumb: '48x48' });
    return '';
  }

  function formatDate(s: string | null | undefined): string {
    if (!s) return '—';
    try {
      return new Date(s).toLocaleDateString('it-IT', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch {
      return '—';
    }
  }


  function userLabel(u: { nome?: string; cognome?: string; email?: string } | undefined): string {
    if (!u) return '—';
    if (u.nome) return [u.nome, u.cognome].filter(Boolean).join(' ');
    return u.email ?? '—';
  }

  function MovimentoIcon({ tipo }: { tipo: MovementTipo }) {
    if (tipo === 'carico') return ArrowDownToLine;
    if (tipo === 'scarico') return ArrowUpFromLine;
    return RotateCcw;
  }
</script>

<svelte:head>
  <title>Magazzino | ERP Spirito Alchemico</title>
</svelte:head>

<div class="space-y-4">
  <PageHeader titolo="Magazzino" sottotitolo="Le bottiglie disponibili. Gli ordini confermati le scalano da soli.">
    <Button variant="secondary" onclick={() => apriMovimento('carico')}>
      <ArrowDownToLine class="h-4 w-4" /> Carica merce
    </Button>
    <Button variant="ghost" onclick={() => apriMovimento('scarico')}>
      <ArrowUpFromLine class="h-4 w-4" /> Scarica
    </Button>
    <MagazzinoSupplierPanel {products} onApplied={loadData} />
  </PageHeader>

  {#if loading}
    <Spinner />
  {:else}
    <section class="page-grid !grid-cols-2 lg:!grid-cols-3">
      <KpiCard label="Valore a listino" valore={formatEuro(valoreTotale)} icon={Package} />
      <KpiCard tone="orange" label="Sotto scorta" valore={String(sottoScortaNum)} trendLabel="6 pezzi o meno" icon={AlertTriangle} />
      <div class="col-span-2 lg:col-span-1">
        <KpiCard label="Movimenti di oggi" valore={String(movimentiOggi)} icon={ArrowLeftRight} />
      </div>
    </section>

    <div class="segmented">
      {#each [['giacenze', 'Scorte'], ['movimenti', 'Movimenti'], ['report', 'Grafici']] as [tabId, label]}
        <button type="button" class="segment {activeTab === tabId ? 'segment-active' : ''}" onclick={() => (activeTab = tabId as TabId)}>{label}</button>
      {/each}
    </div>

    <!-- Tab Giacenze -->
    {#if activeTab === 'giacenze'}
      <div class="flex flex-wrap items-center gap-2">
        <div class="relative min-w-0 flex-1 sm:max-w-xs">
          <Search class="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
          <input type="search" bind:value={filterProdotto} placeholder="Cerca bottiglia" class="field !pl-11" />
        </div>
        {#if ubicazioni.length > 1}
          <select bind:value={filterUbicazione} class="field !w-auto" aria-label="Ubicazione">
            <option value="">Ovunque</option>
            {#each ubicazioni as u}<option value={u}>{u}</option>{/each}
          </select>
        {/if}
        <button type="button" class="chip {soloSottoScorta ? 'chip-active' : ''}" aria-pressed={soloSottoScorta} onclick={() => (soloSottoScorta = !soloSottoScorta)}>Da riordinare</button>
      </div>

      <ul class="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {#each filteredGiacenze as inv (inv.id)}
          {@const riserva = draftReservations.get(inv.prodotto) ?? 0}
          {@const sottoScorta = isSottoScortaGiacenza(inv.giacenza)}
          <li class="card p-4">
            <div class="flex items-center gap-3">
              {#if inv.expand?.prodotto && getImageUrl(inv.expand.prodotto)}
                <img src={getImageUrl(inv.expand.prodotto)} alt="" class="h-14 w-14 shrink-0 rounded-2xl object-cover" />
              {:else}
                <span class="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-wash"><Package class="h-6 w-6 text-navy" /></span>
              {/if}
              <div class="min-w-0 flex-1">
                <p class="truncate font-medium">{inv.expand?.prodotto?.nome ?? '—'}</p>
                <p class="truncate text-[13px] font-semibold text-subtle">
                  {inv.expand?.prodotto?.sku ?? '—'}{#if inv.ubicazione} · {inv.ubicazione}{/if}{#if inv.lotto} · lotto {inv.lotto}{/if}{#if inv.data_scadenza} · scad. {formatDate(inv.data_scadenza)}{/if}
                </p>
              </div>
              <p class="shrink-0 text-3xl font-normal leading-none {sottoScorta ? 'text-accent-strong' : ''}">{inv.giacenza ?? 0}</p>
            </div>
            {#if sottoScorta || riserva > 0}
              <p class="mt-2 flex flex-wrap gap-1.5 text-xs font-medium">
                {#if sottoScorta}<span class="rounded-full bg-accent-soft px-2 py-0.5 text-accent-strong">Da riordinare</span>{/if}
                {#if riserva > 0}<span class="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">{riserva} in ordini non ancora confermati</span>{/if}
              </p>
            {/if}
            <div class="mt-3 grid grid-cols-3 gap-2">
              <button type="button" class="min-h-11 rounded-full bg-navy text-sm font-medium text-white" onclick={() => apriMovimento('carico', inv.prodotto)}>Carica</button>
              <button type="button" class="min-h-11 rounded-full bg-wash text-sm font-medium" onclick={() => apriMovimento('scarico', inv.prodotto)}>Scarica</button>
              <button type="button" class="min-h-11 rounded-full bg-wash text-sm font-medium" onclick={() => apriMovimento('rettifica', inv.prodotto)}>Conta</button>
            </div>
          </li>
        {/each}
      </ul>
      {#if filteredGiacenze.length === 0}
        <Card>
          <EmptyState icon={Package} titolo="Nessuna bottiglia" testo="Carica la merce arrivata con il tasto «Carica merce»." />
        </Card>
      {/if}
      <Card className="!p-0 overflow-hidden">
        <div class="px-5 pt-5 lg:px-6">
          <h2 class="text-lg font-semibold">Prezzo per lotto</h2>
          <p class="mt-1 mb-4 text-sm text-muted">Ogni carico tiene il costo di quella fattura. I pezzi escono dai lotti più vecchi.</p>
        </div>
        {#if lotti.length === 0}
          <p class="px-6 pb-8 text-sm text-muted">Nessun lotto con prezzo. I carichi precedenti restano solo come giacenza.</p>
        {:else}
          <div class="table-scroll">
            <table class="w-full text-sm">
              <thead>
                <tr class="text-left">
                  <th class="px-6 py-2">Lotto</th>
                  <th class="px-3 py-2">Prodotto</th>
                  <th class="px-3 py-2 text-right">Rimasti</th>
                  <th class="px-3 py-2 text-right">Prezzo</th>
                  <th class="px-6 py-2">Fattura</th>
                </tr>
              </thead>
              <tbody>
                {#each lotti as lotto (lotto.id)}
                  <tr class="border-t border-black/5">
                    <td class="px-6 py-3 font-medium">{lotto.lotto_interno || '—'}</td>
                    <td class="px-3 py-3">{lotto.expand?.prodotto?.nome ?? '—'}</td>
                    <td class="px-3 py-3 text-right tabular-nums">{lotto.quantita ?? 0}</td>
                    <td class="px-3 py-3 text-right tabular-nums">{Number(lotto.prezzo_unitario) ? formatEuro(Number(lotto.prezzo_unitario)) : '—'}</td>
                    <td class="px-6 py-3">{[lotto.numero_documento, lotto.fornitore].filter(Boolean).join(' · ') || '—'}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      </Card>
    {/if}

    <!-- Tab Movimenti -->
    {#if activeTab === 'movimenti'}
      <Card>
        <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-4">
          <div class="grid w-full grid-cols-2 gap-2 lg:flex lg:flex-wrap">
            <select
              bind:value={filterMovTipo}
              class="field w-auto"
            >
              <option value="">Tutti i tipi</option>
              <option value="carico">Carico</option>
              <option value="scarico">Scarico</option>
              <option value="rettifica">Rettifica</option>
            </select>
            <select
              bind:value={filterMovProdotto}
              class="field w-auto"
            >
              <option value="">Tutti i prodotti</option>
              {#each products as p}
                <option value={p.id}>{p.nome} ({p.sku})</option>
              {/each}
            </select>
            <input type="date" bind:value={filterMovFrom} class="field w-auto" />
            <input type="date" bind:value={filterMovTo} class="field w-auto" />
          </div>
        </div>
        <div class="space-y-1">
          {#each filteredMovimenti.slice(0, 50) as m (m.id)}
            <div
              class="flex items-center gap-4 p-3 rounded-2xl hover:bg-wash transition-colors {MOVIMENTO_COLORS[
                m.tipo as MovementTipo
              ]} bg-opacity-30"
            >
              <div class="h-9 w-9 rounded-full flex items-center justify-center flex-shrink-0 {m.tipo === 'carico'
                ? 'bg-green-100 text-green-700'
                : m.tipo === 'scarico'
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-amber-100 text-amber-700'}"
              >
                <svelte:component this={MovimentoIcon({ tipo: m.tipo as MovementTipo })} class="h-4 w-4" />
              </div>
              <div class="flex-1 min-w-0">
                <p class="text-sm font-medium text-ink">
                  {MOVIMENTO_LABELS[m.tipo as MovementTipo]} · {m.expand?.prodotto?.nome ?? '—'} · {m.quantita} pz
                </p>
                <p class="text-xs text-muted">
                  {m.causale ?? '—'}
                  {#if m.lotto_interno} · {m.lotto_interno}{/if}
                  {#if m.lotto_dogana} · dogana {m.lotto_dogana}{/if}
                  · {userLabel(m.expand?.utente)}
                </p>
              </div>
              <span class="text-xs text-muted flex-shrink-0">{formatDate(m.data_movimento)}</span>
            </div>
          {/each}
        </div>
        {#if filteredMovimenti.length === 0}
          <EmptyState icon={ArrowLeftRight} titolo="Nessun movimento" testo="Non ci sono movimenti con questi filtri." />
        {/if}
      </Card>
    {/if}

    <!-- Tab Report -->
    {#if activeTab === 'report'}
      <div class="page-grid">
        <Card>
          <h2 class="text-sm font-medium text-ink mb-4">Prodotti in esaurimento (giacenza ≤ 6)</h2>
          <div class="space-y-2">
            {#each sottoScortaList.slice(0, 10) as inv}
              <div class="flex justify-between items-center py-2 border-b border-black/5 last:border-0">
                <span class="text-sm font-medium text-ink">{inv.expand?.prodotto?.nome ?? '—'}</span>
                <span class="text-sm text-accent-strong font-medium">
                  {inv.giacenza ?? 0} pz
                  <span class="text-xs font-normal text-muted ml-1">(min. anagrafica {inv.giacenza_minima ?? 0})</span>
                </span>
              </div>
            {/each}
          </div>
          {#if sottoScortaList.length === 0}
            <p class="py-8 text-center text-sm text-muted">Nessun prodotto con giacenza ≤ 6</p>
          {/if}
        </Card>
        <Card className="lg:col-span-2">
          <div class="flex items-center justify-between mb-4">
            <h2 class="text-sm font-medium text-ink">Movimenti del periodo</h2>
            <select
              bind:value={reportPeriod}
              class="field w-auto"
            >
              <option value="7">Ultimi 7 giorni</option>
              <option value="14">Ultimi 14 giorni</option>
              <option value="30">Ultimi 30 giorni</option>
            </select>
          </div>
          <div class="h-56">
            <BarChart config={barChartConfig} />
          </div>
        </Card>
        <Card className="lg:col-span-3">
          <h2 class="text-sm font-medium text-ink mb-4">Valore magazzino per prodotto (top 10)</h2>
          <div class="h-64">
            <BarChart config={horizontalBarConfig} />
          </div>
        </Card>
      </div>
    {/if}
  {/if}
</div>

<!-- Carico, scarico, conta -->
<Modal
  open={modalOpen}
  title={movimentoTipo === 'carico' ? 'Carica merce' : movimentoTipo === 'scarico' ? 'Scarica merce' : 'Conta le bottiglie'}
  size="lg"
  on:close={() => (modalOpen = false)}
>
  <form onsubmit={(e) => { e.preventDefault(); saveMovimento(); }} class="space-y-4">
    <div class="segmented" role="group" aria-label="Tipo di movimento">
      {#each [['carico', 'Arrivata'], ['scarico', 'Uscita'], ['rettifica', 'Conta']] as [id, label]}
        <button type="button" class="segment {movimentoTipo === id ? 'segment-active' : ''}" onclick={() => (movimentoTipo = id as MovementTipo)}>{label}</button>
      {/each}
    </div>
    <label class="block">
      <span class="mb-1 block text-[13px] font-medium">Quale bottiglia</span>
      <select bind:value={movimentoProdotto} required class="field">
        <option value="">Scegli…</option>
        {#each products.filter((p) => p.attivo) as p}
          <option value={p.id}>{p.nome} ({p.sku})</option>
        {/each}
      </select>
    </label>
    <label class="block">
      <span class="mb-1 block text-[13px] font-medium">
        {movimentoTipo === 'rettifica' ? 'Quante ne hai contate' : movimentoTipo === 'carico' ? 'Quante ne sono arrivate' : 'Quante ne escono'}
      </span>
      <input type="number" inputmode="numeric" min={movimentoTipo === 'rettifica' ? 0 : 1} bind:value={movimentoQuantita} required class="field !text-2xl !font-medium" />
      {#if movimentoProdotto}
        <span class="mt-1 block text-[13px] font-semibold text-subtle">Ora in magazzino: {giacenzaScelta}</span>
      {/if}
    </label>
    <label class="block">
      <span class="mb-1 block text-[13px] font-medium">Motivo <span class="font-semibold text-subtle">(facoltativo)</span></span>
      <input type="text" bind:value={movimentoCausale} placeholder={movimentoTipo === 'scarico' ? 'Es. omaggio, rottura, campioni' : 'Es. produzione di dicembre'} class="field" />
    </label>
    {#if movimentoTipo === 'carico'}
      <details class="rounded-[18px] border border-line bg-wash p-3">
        <summary class="cursor-pointer text-sm font-medium">Costo, fattura e lotto dogana (facoltativi)</summary>
        <div class="mt-3 grid gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="mb-1 block text-xs font-medium text-subtle">Costo a bottiglia €</span>
            <input inputmode="decimal" bind:value={movimentoPrezzo} placeholder="es. 4,80" class="field" />
          </label>
          <label class="block">
            <span class="mb-1 block text-xs font-medium text-subtle">Fornitore</span>
            <input bind:value={movimentoFornitore} class="field" />
          </label>
          <label class="block">
            <span class="mb-1 block text-xs font-medium text-subtle">Numero fattura</span>
            <input bind:value={movimentoDocumento} class="field" />
          </label>
          <label class="block">
            <span class="mb-1 block text-xs font-medium text-subtle">Lotto dogana</span>
            <input bind:value={movimentoLottoDogana} class="field" />
          </label>
        </div>
        <p class="mt-2 text-xs font-semibold text-subtle">Il lotto interno (L001, L002…) si assegna da solo.</p>
      </details>
    {/if}
    {#if movimentoErrore}<p class="text-sm font-medium text-accent-strong" role="alert">{movimentoErrore}</p>{/if}
    <div class="grid grid-cols-2 gap-2">
      <Button type="button" variant="ghost" onclick={() => (modalOpen = false)}>Annulla</Button>
      <Button type="submit" variant="primary" disabled={movimentoSaving}>{movimentoSaving ? 'Salvo…' : 'Salva'}</Button>
    </div>
  </form>
</Modal>
