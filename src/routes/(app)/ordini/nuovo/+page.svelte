<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import { pb } from '$lib/pocketbase';
  import { currentRole, currentUser, displayName } from '$lib/stores/auth';
  import Spinner from '$lib/components/ui/Spinner.svelte';
  import PageHeader from '$lib/components/layout/PageHeader.svelte';
  import { Plus, Search, Minus, TriangleAlert, Check, UserPlus } from 'lucide-svelte';
  import { TIPO_LABELS, type Client, type ClientTipo } from '$lib/types/client';
  import type { Product } from '$lib/types/product';
  import type { OrderCanale } from '$lib/types/order';
  import { formatEuro } from '$lib/utils/format';
  import {
    createOrderWithItems,
    findShortages,
    getStockMap,
    lineTotal,
    newOrderNumber,
    roundMoney
  } from '$lib/utils/orders';
  import { eseguiScaricoMagazzino, ripristinaGiacenzaDaOrdine } from '$lib/utils/inventoryCarico';

  type LineItem = {
    prodotto: string;
    quantita: number;
    prezzo_unitario: number;
    sconto_percentuale: number;
    totale_riga: number;
  };
  type Venditore = 'diretto' | 'agente' | 'esterno';

  const LISTINI: { id: OrderCanale; label: string }[] = [
    { id: 'horeca', label: 'Bar e locali' },
    { id: 'ecommerce', label: 'Online' },
    { id: 'diretto', label: 'Listino' }
  ];

  let clients: Client[] = [];
  let products: Product[] = [];
  let stock = new Map<string, number>();
  let agents: { id: string; name: string }[] = [];
  let esterni: { id: string; nome: string; tipo?: string; paese?: string; citta?: string }[] = [];
  let loading = true;
  let loadError = '';

  let clientSearch = '';
  let selectedClient: Client | null = null;
  let newClient: { ragione_sociale: string; tipo: ClientTipo; telefono: string; citta: string; email: string; partita_iva: string } | null = null;
  let clientError = '';
  let creatingClient = false;

  let productSearch = '';
  let lineItems: LineItem[] = [];
  let canale: OrderCanale = 'horeca';
  let conFattura = true;
  let venditore: Venditore = 'diretto';
  let venditoreTouched = false;
  let agenteId = '';
  let esternoId = '';
  let assegnaCliente = true;
  let note = '';
  let ivaPercentuale = 22;
  let saving = false;
  let error = '';

  $: isAdmin = $currentRole === 'admin';
  $: isAgente = $currentRole === 'agente';

  $: q = clientSearch.trim().toLowerCase();
  $: filteredClients = clients
    .filter((c) => !q || [c.ragione_sociale, c.email, c.citta, c.telefono].some((v) => v?.toLowerCase().includes(q)))
    .slice(0, q ? 8 : 5);

  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '');
  $: duplicato = newClient?.ragione_sociale.trim()
    ? clients.find(
        (c) =>
          norm(c.ragione_sociale) === norm(newClient!.ragione_sociale) ||
          (!!newClient!.email.trim() && c.email?.toLowerCase() === newClient!.email.trim().toLowerCase())
      )
    : undefined;

  $: productQ = productSearch.trim().toLowerCase();
  $: visibleProducts = products.filter((p) => !productQ || `${p.nome} ${p.sku}`.toLowerCase().includes(productQ));
  $: lineByProduct = new Map(lineItems.map((l) => [l.prodotto, l]));

  $: bottiglie = lineItems.reduce((s, l) => s + l.quantita, 0);
  $: totaleImponibile = roundMoney(lineItems.reduce((s, r) => s + r.totale_riga, 0));
  $: iva = roundMoney(totaleImponibile * (ivaPercentuale / 100));
  $: totaleOrdine = roundMoney(totaleImponibile + iva);
  $: shortLines = lineItems.filter((l) => l.quantita > (stock.get(l.prodotto) ?? 0));

  function productById(id: string) {
    return products.find((p) => p.id === id);
  }

  function priceFor(p: Product, c: OrderCanale): number {
    if (c === 'horeca') return p.prezzo_horeca || p.prezzo_listino || 0;
    if (c === 'ecommerce') return p.prezzo_ecommerce || p.prezzo_listino || 0;
    return p.prezzo_listino ?? 0;
  }

  function recalc(l: LineItem): LineItem {
    return { ...l, totale_riga: lineTotal(l.quantita, l.prezzo_unitario, l.sconto_percentuale) };
  }

  function setQty(p: Product, qty: number) {
    const n = Math.max(0, Math.floor(Number.isFinite(qty) ? qty : 0));
    const current = lineItems.find((l) => l.prodotto === p.id);
    if (n === 0) {
      lineItems = lineItems.filter((l) => l.prodotto !== p.id);
    } else if (current) {
      lineItems = lineItems.map((l) => (l.prodotto === p.id ? recalc({ ...l, quantita: n }) : l));
    } else {
      const price = priceFor(p, canale);
      lineItems = [...lineItems, recalc({ prodotto: p.id, quantita: n, prezzo_unitario: price, sconto_percentuale: 0, totale_riga: price })];
    }
    error = '';
  }

  function setNum(id: string, field: 'prezzo_unitario' | 'sconto_percentuale', raw: string) {
    let n = Number(String(raw).replace(',', '.'));
    if (!Number.isFinite(n) || n < 0) n = 0;
    if (field === 'sconto_percentuale') n = Math.min(100, n);
    lineItems = lineItems.map((l) => (l.prodotto === id ? recalc({ ...l, [field]: n }) : l));
  }

  function setCanale(c: OrderCanale) {
    canale = c;
    lineItems = lineItems.map((l) => {
      const p = productById(l.prodotto);
      return p ? recalc({ ...l, prezzo_unitario: priceFor(p, c) }) : l;
    });
  }

  function pickClient(c: Client) {
    selectedClient = c;
    newClient = null;
    clientSearch = '';
    error = '';
    if (isAdmin && !venditoreTouched) {
      agenteId = c.agente ?? '';
      venditore = c.agente ? 'agente' : 'diretto';
    }
    setCanale(c.tipo === 'ecommerce' ? 'ecommerce' : c.tipo === 'distributore' ? 'diretto' : 'horeca');
  }

  function startNewClient() {
    clientError = '';
    newClient = { ragione_sociale: clientSearch.trim(), tipo: 'horeca', telefono: '', citta: '', email: '', partita_iva: '' };
  }

  async function createClient() {
    if (!newClient || creatingClient) return;
    clientError = '';
    const nome = newClient.ragione_sociale.trim();
    const email = newClient.email.trim();
    if (!nome) {
      clientError = 'Scrivi il nome del cliente.';
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      clientError = 'L’email non è scritta bene.';
      return;
    }
    creatingClient = true;
    try {
      const created = (await pb.collection('clients').create({
        ragione_sociale: nome,
        tipo: newClient.tipo,
        telefono: newClient.telefono.trim() || undefined,
        citta: newClient.citta.trim() || undefined,
        email: email || undefined,
        partita_iva: newClient.partita_iva.trim() || undefined,
        // Un agente può creare solo clienti suoi.
        agente: isAgente ? $currentUser?.id : undefined
      })) as unknown as Client;
      clients = [...clients, created].sort((a, b) => a.ragione_sociale.localeCompare(b.ragione_sociale));
      pickClient(created);
    } catch (e: any) {
      clientError = e?.message ?? 'Cliente non salvato.';
    } finally {
      creatingClient = false;
    }
  }

  onMount(async () => {
    try {
      const [cl, pr, st] = await Promise.all([
        pb.collection('clients').getFullList({ sort: 'ragione_sociale' }),
        pb.collection('products').getFullList({ filter: 'attivo = true', sort: 'nome' }),
        pb
          .collection('inventory')
          .getFullList()
          .catch(() => [])
      ]);
      clients = cl as unknown as Client[];
      products = pr as unknown as Product[];
      const m = new Map<string, number>();
      for (const r of st as unknown as { prodotto: string; giacenza?: number }[]) {
        m.set(r.prodotto, (m.get(r.prodotto) ?? 0) + (Number(r.giacenza) || 0));
      }
      stock = m;
      if (isAdmin) {
        const [usersList, esterniList] = await Promise.all([
          pb.collection('users').getFullList({ filter: 'ruolo = "agente"' }),
          pb.collection('agenti_esterni').getFullList({ sort: 'nome' }).catch(() => [])
        ]);
        agents = usersList.map((u: any) => ({
          id: u.id,
          name: u.nome ? [u.nome, u.cognome].filter(Boolean).join(' ') : u.email
        }));
        esterni = (esterniList as any[]).filter((e) => e.attivo !== false);
      }
      const preId = $page.url.searchParams.get('cliente');
      const pre = preId ? clients.find((c) => c.id === preId) : undefined;
      if (pre) pickClient(pre);
    } catch (e: any) {
      loadError = e?.message ?? 'Impossibile caricare clienti e prodotti.';
    } finally {
      loading = false;
    }
  });

  function validate(): boolean {
    if (!selectedClient) {
      error = newClient ? 'Salva prima il nuovo cliente.' : 'Scegli chi compra (passo 1).';
      return false;
    }
    if (lineItems.length === 0) {
      error = 'Aggiungi almeno una bottiglia (passo 2).';
      return false;
    }
    if (isAdmin && venditore === 'agente' && !agenteId) {
      error = 'Scegli quale agente ha venduto (passo 3).';
      return false;
    }
    if (isAdmin && venditore === 'esterno' && !esternoId) {
      error = 'Scegli l’agente esterno o l’importatore (passo 3).';
      return false;
    }
    return true;
  }

  async function logActivity(recordId: string, azione: string, dettagli: string) {
    try {
      await pb.collection('activity_log').create({
        utente: $currentUser?.id,
        azione,
        collection_rif: 'orders',
        record_rif: recordId,
        dettagli: JSON.stringify({ messaggio: dettagli })
      });
    } catch {
      /* il log non deve bloccare il flusso */
    }
  }

  async function save(conferma: boolean) {
    if (saving) return;
    error = '';
    if (!validate() || !selectedClient) return;

    if (conferma) {
      try {
        const shortages = await findShortages(pb, lineItems);
        if (shortages.length > 0) {
          const righe = shortages
            .map((s) => {
              const p = productById(s.prodottoId);
              return `• ${p?.nome ?? s.prodottoId}: richiesti ${s.richiesti}, disponibili ${s.disponibili}`;
            })
            .join('\n');
          if (!confirm(`Giacenza insufficiente:\n${righe}\n\nConfermare comunque? La giacenza andrà sotto zero (vendita in eccedenza).`)) return;
        }
      } catch {
        /* controllo non bloccante */
      }
    }

    saving = true;
    let createdId = '';
    try {
      const created = await createOrderWithItems(
        pb,
        {
          numero_ordine: newOrderNumber(),
          cliente: selectedClient.id,
          agente: (isAgente ? $currentUser?.id : venditore === 'agente' ? agenteId : '') || undefined,
          agente_esterno: isAdmin && venditore === 'esterno' ? esternoId : undefined,
          stato: 'bozza',
          canale,
          totale: totaleOrdine,
          totale_imponibile: totaleImponibile,
          iva,
          iva_percentuale: ivaPercentuale,
          note: note.trim() || undefined,
          con_fattura: conFattura
        },
        lineItems.map((l) => ({
          prodotto: l.prodotto,
          quantita: l.quantita,
          prezzo_unitario: l.prezzo_unitario,
          sconto_percentuale: l.sconto_percentuale,
          totale_riga: l.totale_riga
        }))
      );
      createdId = created.id;

      if (isAdmin && venditore === 'agente' && agenteId && !selectedClient.agente && assegnaCliente) {
        await pb.collection('clients').update(selectedClient.id, { agente: agenteId }).catch(() => {});
      }

      if (conferma) {
        try {
          for (const l of lineItems) {
            await eseguiScaricoMagazzino(pb, {
              prodottoId: l.prodotto,
              quantita: l.quantita,
              causale: `Ordine ${created.numero_ordine}`,
              ordineRif: created.id,
              utenteId: $currentUser?.id
            });
          }
          await pb.collection('orders').update(created.id, { stato: 'confermato' });
        } catch (e) {
          // Annulla lo scarico parziale: l'ordine resta in bozza, nulla viene perso né duplicato.
          await ripristinaGiacenzaDaOrdine(pb, created.id, {
            utenteId: $currentUser?.id,
            causalePrefix: 'Rollback conferma ordine'
          }).catch(() => {});
          await logActivity(created.id, 'creato', 'Bozza creata (conferma non riuscita)');
          error = `Ordine salvato come bozza ma non confermato: ${
            (e as any)?.message ?? 'errore magazzino'
          }. Puoi confermarlo dal dettaglio.`;
          saving = false;
          setTimeout(() => goto(`/ordini/${createdId}`), 2500);
          return;
        }
      }

      await logActivity(created.id, conferma ? 'confermato' : 'creato', conferma ? 'Ordine confermato' : 'Bozza creata');
      goto(`/ordini/${created.id}`);
    } catch (e: any) {
      error = e?.message ?? 'Errore durante il salvataggio dell’ordine.';
      saving = false;
    }
  }
</script>

<svelte:head><title>Nuovo ordine · Spirito Alchemico</title></svelte:head>

<PageHeader
  titolo="Nuovo ordine"
  sottotitolo={isAgente ? 'Invia l’ordine: l’ufficio lo conferma e prepara la merce.' : 'Chi compra, cosa, chi ha venduto. Poi conferma.'}
/>

{#if loading}
  <Spinner label="Carico clienti e bottiglie…" />
{:else if loadError}
  <p class="card p-4 text-sm font-semibold text-accent-strong">{loadError}</p>
{:else}
  <div class="mx-auto max-w-3xl space-y-4 pb-32 lg:pb-28">
    <!-- 1. Cliente -->
    <section class="card p-4 sm:p-5">
      <h2 class="mb-3 flex items-center gap-2"><span class="grid h-7 w-7 place-items-center rounded-full bg-navy text-sm text-white">1</span> Chi compra</h2>

      {#if selectedClient}
        <div class="flex items-center gap-3 rounded-[18px] bg-navy-soft p-3">
          <span class="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-navy font-medium text-white">
            {selectedClient.ragione_sociale.slice(0, 2).toUpperCase()}
          </span>
          <div class="min-w-0 flex-1">
            <p class="truncate font-medium">{selectedClient.ragione_sociale}</p>
            <p class="truncate text-[13px] font-semibold text-muted">
              {[TIPO_LABELS[selectedClient.tipo], selectedClient.citta].filter(Boolean).join(' · ')}
            </p>
          </div>
          <button type="button" class="min-h-10 rounded-full border border-line bg-white px-4 text-sm font-medium" onclick={() => (selectedClient = null)}>Cambia</button>
        </div>
      {:else if newClient}
        <div class="space-y-3">
          <p class="text-sm font-semibold text-subtle">Bastano nome e tipo. Il resto si può aggiungere dopo.</p>
          <label class="block">
            <span class="mb-1 block text-[13px] font-medium">Nome del locale o ragione sociale</span>
            <input class="field" bind:value={newClient.ragione_sociale} placeholder="Es. Bar Centrale" />
          </label>
          <div class="segmented" role="group" aria-label="Tipo di cliente">
            {#each [['horeca', 'Locale'], ['ecommerce', 'Privato'], ['distributore', 'Distributore']] as [id, label]}
              <button type="button" class="segment {newClient.tipo === id ? 'segment-active' : ''}" onclick={() => newClient && (newClient.tipo = id as ClientTipo)}>{label}</button>
            {/each}
          </div>
          <div class="grid gap-3 sm:grid-cols-2">
            <input class="field" type="tel" bind:value={newClient.telefono} placeholder="Telefono" aria-label="Telefono" />
            <input class="field" bind:value={newClient.citta} placeholder="Città" aria-label="Città" />
            <input class="field" type="email" bind:value={newClient.email} placeholder="Email" aria-label="Email" />
            <input class="field" bind:value={newClient.partita_iva} placeholder="Partita IVA" aria-label="Partita IVA" />
          </div>
          {#if duplicato}
            <div class="rounded-2xl border border-peach bg-accent-soft p-3 text-sm font-semibold">
              Esiste già «{duplicato.ragione_sociale}».
              <button type="button" class="ml-1 font-medium underline" onclick={() => duplicato && pickClient(duplicato)}>Usa questo</button>
            </div>
          {/if}
          {#if clientError}<p class="text-sm font-medium text-accent-strong" role="alert">{clientError}</p>{/if}
          <div class="flex gap-2">
            <button type="button" class="min-h-12 flex-1 rounded-full bg-navy px-5 text-sm font-medium text-white disabled:opacity-60" onclick={createClient} disabled={creatingClient}>
              {creatingClient ? 'Salvo…' : 'Salva cliente'}
            </button>
            <button type="button" class="min-h-12 rounded-full border border-line bg-white px-5 text-sm font-medium" onclick={() => (newClient = null)}>Annulla</button>
          </div>
        </div>
      {:else}
        <div class="relative">
          <Search class="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
          <input type="search" class="field !pl-11" placeholder="Cerca per nome, città o telefono" bind:value={clientSearch} autocomplete="off" />
        </div>
        <ul class="mt-2 divide-y divide-line">
          {#each filteredClients as c (c.id)}
            <li>
              <button type="button" class="flex min-h-14 w-full items-center gap-3 py-2 text-left" onclick={() => pickClient(c)}>
                <span class="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-wash text-sm font-medium text-navy">{c.ragione_sociale.slice(0, 2).toUpperCase()}</span>
                <span class="min-w-0 flex-1">
                  <span class="block truncate font-medium">{c.ragione_sociale}</span>
                  <span class="block truncate text-[13px] font-semibold text-subtle">{[TIPO_LABELS[c.tipo], c.citta].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            </li>
          {:else}
            <li class="py-3 text-sm font-semibold text-subtle">Nessun cliente con questo nome.</li>
          {/each}
        </ul>
        <button type="button" class="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-full border-2 border-dashed border-line-strong text-sm font-medium text-navy" onclick={startNewClient}>
          <UserPlus class="h-4 w-4" /> {clientSearch.trim() ? `Crea «${clientSearch.trim()}»` : 'Nuovo cliente'}
        </button>
      {/if}
    </section>

    <!-- 2. Bottiglie -->
    <section class="card p-4 sm:p-5">
      <h2 class="mb-3 flex items-center gap-2"><span class="grid h-7 w-7 place-items-center rounded-full bg-navy text-sm text-white">2</span> Cosa compra</h2>
      <p class="mb-2 text-[13px] font-medium text-subtle">Prezzi applicati (IVA esclusa)</p>
      <div class="segmented mb-3" role="group" aria-label="Listino">
        {#each LISTINI as l}
          <button type="button" class="segment {canale === l.id ? 'segment-active' : ''}" onclick={() => setCanale(l.id)}>{l.label}</button>
        {/each}
      </div>
      {#if products.length > 8}
        <input type="search" class="field mb-2" placeholder="Cerca bottiglia" bind:value={productSearch} />
      {/if}

      <ul class="space-y-2">
        {#each visibleProducts as p (p.id)}
          {@const line = lineByProduct.get(p.id)}
          {@const avail = stock.get(p.id) ?? 0}
          <li class="rounded-[18px] border p-3 {line ? 'border-navy bg-navy-soft/50' : 'border-line'}">
            <div class="flex items-center gap-3">
              <div class="min-w-0 flex-1">
                <p class="truncate font-medium">{p.nome}</p>
                <p class="text-[13px] font-semibold text-subtle">
                  {formatEuro(line ? line.prezzo_unitario : priceFor(p, canale))} ·
                  <span class={line && line.quantita > avail ? 'text-accent-strong' : ''}>{avail} disponibili</span>
                </p>
              </div>
              {#if line}
                <div class="flex shrink-0 items-center gap-1">
                  <button type="button" class="grid h-11 w-11 place-items-center rounded-full border border-line bg-white" aria-label="Togli una bottiglia di {p.nome}" onclick={() => setQty(p, line.quantita - 1)}>
                    <Minus class="h-4 w-4" />
                  </button>
                  <input
                    class="h-11 w-12 rounded-xl border border-line bg-white text-center text-base font-medium"
                    type="number"
                    inputmode="numeric"
                    min="0"
                    value={line.quantita}
                    aria-label="Quantità di {p.nome}"
                    onchange={(e) => setQty(p, e.currentTarget.valueAsNumber)}
                  />
                  <button type="button" class="grid h-11 w-11 place-items-center rounded-full bg-navy text-white" aria-label="Aggiungi una bottiglia di {p.nome}" onclick={() => setQty(p, line.quantita + 1)}>
                    <Plus class="h-4 w-4" />
                  </button>
                </div>
              {:else}
                <button type="button" class="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-wash px-4 text-sm font-medium" aria-label="Aggiungi {p.nome}" onclick={() => setQty(p, 1)}>
                  <Plus class="h-4 w-4" /> Aggiungi
                </button>
              {/if}
            </div>
            {#if line}
              <details class="mt-2">
                <summary class="cursor-pointer text-[13px] font-medium text-accent-strong">
                  Cambia prezzo o sconto{line.sconto_percentuale ? ` · sconto ${line.sconto_percentuale}%` : ''}
                </summary>
                <div class="mt-2 grid grid-cols-2 gap-2">
                  <label class="block">
                    <span class="mb-1 block text-xs font-medium text-subtle">Prezzo a bottiglia €</span>
                    <input class="field" type="number" inputmode="decimal" step="0.01" min="0" value={line.prezzo_unitario} onchange={(e) => setNum(p.id, 'prezzo_unitario', e.currentTarget.value)} />
                  </label>
                  <label class="block">
                    <span class="mb-1 block text-xs font-medium text-subtle">Sconto %</span>
                    <input class="field" type="number" inputmode="decimal" step="0.5" min="0" max="100" value={line.sconto_percentuale} onchange={(e) => setNum(p.id, 'sconto_percentuale', e.currentTarget.value)} />
                  </label>
                </div>
              </details>
            {/if}
          </li>
        {:else}
          <li class="text-sm font-semibold text-subtle">Nessuna bottiglia trovata.</li>
        {/each}
      </ul>
    </section>

    <!-- 3. Chi vende -->
    <section class="card p-4 sm:p-5">
      <h2 class="mb-3 flex items-center gap-2"><span class="grid h-7 w-7 place-items-center rounded-full bg-navy text-sm text-white">3</span> Chi ha venduto</h2>
      {#if isAdmin}
        <div class="grid gap-2 sm:grid-cols-3" role="group" aria-label="Chi ha venduto">
          <button type="button" class="option {venditore === 'diretto' ? 'option-active' : ''}" aria-pressed={venditore === 'diretto'} onclick={() => { venditore = 'diretto'; venditoreTouched = true; }}>
            Nessun agente<small>Vendita nostra, niente provvigione</small>
          </button>
          <button type="button" class="option {venditore === 'agente' ? 'option-active' : ''}" aria-pressed={venditore === 'agente'} onclick={() => { venditore = 'agente'; venditoreTouched = true; }}>
            Agente con accesso<small>Matura la provvigione</small>
          </button>
          <button type="button" class="option {venditore === 'esterno' ? 'option-active' : ''}" aria-pressed={venditore === 'esterno'} onclick={() => { venditore = 'esterno'; venditoreTouched = true; }}>
            Esterno o importatore<small>Senza accesso, niente provvigione automatica</small>
          </button>
        </div>
        {#if venditore === 'agente'}
          <select class="field mt-3" bind:value={agenteId} aria-label="Agente">
            <option value="">Scegli l’agente…</option>
            {#each agents as a}<option value={a.id}>{a.name}</option>{/each}
          </select>
          {#if selectedClient && agenteId && !selectedClient.agente}
            <label class="mt-3 flex items-start gap-2 text-sm font-semibold">
              <input type="checkbox" class="mt-0.5 h-5 w-5" bind:checked={assegnaCliente} />
              Da ora «{selectedClient.ragione_sociale}» è un suo cliente (potrà vederlo e ordinare per lui).
            </label>
          {/if}
        {:else if venditore === 'esterno'}
          <select class="field mt-3" bind:value={esternoId} aria-label="Agente esterno o importatore">
            <option value="">Scegli chi…</option>
            {#each esterni as e}
              <option value={e.id}>{e.nome} · {e.tipo === 'estero' ? `importatore ${e.paese ?? ''}` : `esterno ${e.citta ?? ''}`}</option>
            {/each}
          </select>
          <p class="mt-2 text-[13px] font-semibold text-subtle">
            Le bottiglie escono dal nostro magazzino. Se invece le vende dalla merce che ha già, registra la vendita nella
            <a class="font-medium underline" href={esternoId ? `/agenti-esterni/${esternoId}` : '/agenti-esterni'}>sua scheda</a>.
          </p>
        {/if}
      {:else}
        <p class="rounded-[18px] bg-navy-soft p-3 text-sm font-medium">{displayName($currentUser)} <span class="font-semibold text-muted">· la provvigione è tua</span></p>
      {/if}
    </section>

    <!-- 4. Documento e note -->
    <section class="card p-4 sm:p-5">
      <h2 class="mb-3 flex items-center gap-2"><span class="grid h-7 w-7 place-items-center rounded-full bg-navy text-sm text-white">4</span> Fattura e note</h2>
      <div class="grid grid-cols-2 gap-2" role="group" aria-label="Fattura">
        <button type="button" class="option {conFattura ? 'option-active' : ''}" aria-pressed={conFattura} onclick={() => (conFattura = true)}>
          Con fattura<small>Proforma ora, PDF allegato dopo</small>
        </button>
        <button type="button" class="option {!conFattura ? 'option-active' : ''}" aria-pressed={!conFattura} onclick={() => (conFattura = false)}>
          Senza fattura<small>Provvigione alla consegna</small>
        </button>
      </div>
      <textarea class="field mt-3" rows="2" bind:value={note} placeholder="Note: consegna, accordi…" aria-label="Note"></textarea>
      <label class="mt-3 flex items-center gap-2 text-sm font-semibold text-muted">
        IVA %
        <input class="field !w-24" type="number" inputmode="decimal" min="0" max="100" bind:value={ivaPercentuale} />
      </label>
    </section>
  </div>

  <!-- Barra fissa: totale e azione sempre a portata di pollice -->
  <div class="fixed inset-x-3 bottom-[calc(var(--bottomnav-h)+max(0.6rem,env(safe-area-inset-bottom))+0.6rem)] z-30 mx-auto max-w-3xl lg:bottom-4 lg:left-[calc(var(--rail-w)+1.5rem)]">
    {#if error}
      <p class="mb-2 rounded-2xl border border-peach bg-accent-soft px-4 py-2.5 text-sm font-medium text-accent-strong shadow-lg" role="alert">{error}</p>
    {:else if shortLines.length > 0}
      <p class="mb-2 flex items-center gap-2 rounded-2xl border border-peach bg-accent-soft px-4 py-2 text-[13px] font-medium text-accent-strong">
        <TriangleAlert class="h-4 w-4 shrink-0" /> Stai ordinando più bottiglie di quelle disponibili.
      </p>
    {/if}
    <div class="liquid flex items-center gap-2 rounded-full p-2 pl-5">
      <div class="min-w-0 flex-1">
        <p class="truncate text-xl font-medium leading-tight">{formatEuro(totaleOrdine)}</p>
        <p class="truncate text-xs text-muted">{bottiglie} bott. · IVA incl.</p>
      </div>
      {#if isAgente}
        <button type="button" class="inline-flex min-h-12 items-center gap-2 rounded-full bg-navy px-5 text-sm font-medium text-white disabled:opacity-60" onclick={() => save(false)} disabled={saving}>
          <Check class="h-4 w-4" /> {saving ? 'Invio…' : 'Invia ordine'}
        </button>
      {:else}
        <button type="button" class="min-h-12 rounded-full bg-white px-4 text-sm font-medium disabled:opacity-60" onclick={() => save(false)} disabled={saving}>Bozza</button>
        <button type="button" class="inline-flex min-h-12 items-center gap-2 rounded-full bg-navy px-5 text-sm font-medium text-white disabled:opacity-60" onclick={() => save(true)} disabled={saving}>
          <Check class="h-4 w-4" /> {saving ? 'Salvo…' : 'Conferma'}
        </button>
      {/if}
    </div>
  </div>
{/if}
