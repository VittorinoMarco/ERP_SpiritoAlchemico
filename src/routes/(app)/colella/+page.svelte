<script lang="ts">
  import { onMount } from 'svelte';
  import { pb } from '$lib/pocketbase';
  import { currentUser } from '$lib/stores/auth';
  import PageHeader from '$lib/components/layout/PageHeader.svelte';
  import KpiCard from '$lib/components/layout/KpiCard.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Spinner from '$lib/components/ui/Spinner.svelte';
  import { formatEuro, ymdLocal } from '$lib/utils/format';
  import { recordColellaSale, setColellaPrice, shipToColella } from '$lib/utils/colella';
  import { Boxes, Plus, Trash2, Wallet } from 'lucide-svelte';

  type Product = { id: string; nome: string; sku?: string };
  type Stock = { id: string; prodotto: string; quantita: number; prezzo: number };
  type Move = {
    id: string;
    tipo?: string;
    quantita?: number;
    prezzo?: number;
    importo?: number;
    con_fattura?: boolean;
    data?: string;
    note?: string;
    created?: string;
    expand?: { prodotto?: { nome?: string } };
  };
  type SaleLine = { key: number; prodotto: string; quantita: string; prezzo: string };

  let loading = true;
  let loadError = '';
  let notice = '';
  let noticeKind: 'ok' | 'error' = 'ok';
  let busy = false;

  let products: Product[] = [];
  let ours = new Map<string, number>();
  let stock: Stock[] = [];
  let moves: Move[] = [];
  let prices: Record<string, string> = {};

  let shipProduct = '';
  let shipQty = '1';
  let shipNote = '';

  let saleDate = ymdLocal(new Date());
  let saleNote = '';
  let saleInvoice = false;
  let lineKey = 1;
  let saleLines: SaleLine[] = [{ key: 1, prodotto: '', quantita: '1', prezzo: '' }];

  function stockOf(id: string): Stock | undefined {
    return stock.find((row) => row.prodotto === id);
  }

  function nameOf(id: string): string {
    return products.find((p) => p.id === id)?.nome ?? 'Prodotto';
  }

  $: pieces = stock.reduce((sum, row) => sum + (Number(row.quantita) || 0), 0);
  $: value = stock.reduce((sum, row) => sum + (Number(row.quantita) || 0) * (Number(row.prezzo) || 0), 0);
  $: weekStart = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const thisMonth = ymdLocal(new Date()).slice(0, 7);
  $: sales = moves.filter((m) => m.tipo === 'vendita');
  $: weekSales = sales.filter((m) => {
    const t = new Date(m.data || m.created || 0).getTime();
    return t >= weekStart;
  });
  $: monthSales = sales.filter((m) => (m.data || '').slice(0, 7) === thisMonth);
  $: weekMoney = weekSales.reduce((sum, m) => sum + (Number(m.importo) || 0), 0);
  $: monthPlain = monthSales
    .filter((m) => m.con_fattura !== true)
    .reduce((sum, m) => sum + (Number(m.importo) || 0), 0);

  function flash(message: string, kind: 'ok' | 'error' = 'ok') {
    notice = message;
    noticeKind = kind;
  }

  async function load() {
    const [productRows, inventory, giacenze, movimenti] = await Promise.all([
      pb.collection('products').getFullList({ sort: 'nome', fields: 'id,nome,sku' }),
      pb.collection('inventory').getFullList({ fields: 'id,prodotto,giacenza' }),
      pb.collection('colella_giacenze').getFullList(),
      pb.collection('colella_movimenti').getList(1, 20, { sort: '-data,-created', expand: 'prodotto' })
    ]);
    products = productRows as Product[];
    ours = new Map(inventory.map((row) => [String(row.prodotto), Number(row.giacenza) || 0]));
    stock = (giacenze as Stock[]).map((row) => ({
      id: row.id,
      prodotto: row.prodotto,
      quantita: Number(row.quantita) || 0,
      prezzo: Number(row.prezzo) || 0
    }));
    moves = movimenti.items as Move[];
    const next: Record<string, string> = {};
    for (const row of stock) {
      if (row.prezzo) next[row.prodotto] = String(row.prezzo);
    }
    prices = { ...next, ...prices };
  }

  onMount(async () => {
    try {
      await load();
    } catch (err) {
      loadError = err instanceof Error ? err.message : 'Non riesco a leggere il deposito di Colella.';
    } finally {
      loading = false;
    }
  });

  async function savePrice(prodottoId: string) {
    const prezzo = Number(String(prices[prodottoId] ?? '').replace(',', '.'));
    busy = true;
    notice = '';
    try {
      await setColellaPrice(pb, prodottoId, prezzo);
      await load();
      flash(`Prezzo di ${nameOf(prodottoId)} aggiornato.`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Prezzo non salvato.', 'error');
    } finally {
      busy = false;
    }
  }

  async function ship() {
    const quantita = Number(shipQty);
    busy = true;
    notice = '';
    try {
      await shipToColella(pb, {
        prodottoId: shipProduct,
        quantita,
        note: shipNote,
        utenteId: $currentUser?.id
      });
      shipQty = '1';
      shipNote = '';
      await load();
      flash('Spedito: scalato dal nostro magazzino e caricato da Colella.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Spedizione non registrata.', 'error');
    } finally {
      busy = false;
    }
  }

  function addLine() {
    lineKey += 1;
    saleLines = [...saleLines, { key: lineKey, prodotto: '', quantita: '1', prezzo: '' }];
  }

  function removeLine(key: number) {
    saleLines = saleLines.filter((line) => line.key !== key);
    if (saleLines.length === 0) addLine();
  }

  function pickSaleProduct(key: number, prodotto: string) {
    const known = stockOf(prodotto)?.prezzo;
    saleLines = saleLines.map((line) =>
      line.key === key
        ? { ...line, prodotto, prezzo: known ? String(known) : line.prezzo }
        : line
    );
  }

  async function saveSales() {
    const lines = saleLines.filter((line) => line.prodotto);
    if (!lines.length) {
      flash('Aggiungi almeno un prodotto venduto.', 'error');
      return;
    }
    busy = true;
    notice = '';
    try {
      let total = 0;
      for (const line of lines) {
        const result = await recordColellaSale(pb, {
          prodottoId: line.prodotto,
          quantita: Number(line.quantita),
          prezzo: Number(String(line.prezzo).replace(',', '.')),
          data: saleDate,
          note: saleNote,
          conFattura: saleInvoice
        });
        total += result.importo;
      }
      saleLines = [{ key: ++lineKey, prodotto: '', quantita: '1', prezzo: '' }];
      saleNote = '';
      saleInvoice = false;
      await load();
      flash(`Vendita registrata: ${formatEuro(total)}. Nessuna provvigione.`);
    } catch (err) {
      await load();
      flash(err instanceof Error ? err.message : 'Vendita non registrata.', 'error');
    } finally {
      busy = false;
    }
  }

  const tipoLabel: Record<string, string> = {
    spedizione: 'Spedizione',
    vendita: 'Vendita',
    rettifica: 'Rettifica'
  };
</script>

<svelte:head>
  <title>Colella | ERP Spirito Alchemico</title>
</svelte:head>

<PageHeader
  titolo="Colella"
  sottotitolo="La sua giacenza, separata dalla nostra. Quando spediamo, scaliamo il magazzino e carichiamo lui. Le vendite arrivano circa una volta a settimana, quasi tutte senza fattura e senza provvigione."
/>

{#if loading}
  <div class="py-24 grid place-items-center"><Spinner /></div>
{:else if loadError}
  <Card><p class="text-sm text-rose-700">{loadError}</p></Card>
{:else}
  <div class="space-y-8 fade-in">
    {#if notice}
      <p class="rounded-2xl px-4 py-3 text-sm {noticeKind === 'error' ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50 text-emerald-800'}" role="status">
        {notice}
      </p>
    {/if}

    <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <KpiCard tone="yellow" label="Pezzi da Colella" valore={String(pieces)} trend="flat" trendLabel="Non sono nel nostro magazzino" icon={Boxes} />
      <KpiCard label="Valore al suo prezzo" valore={formatEuro(value, 0)} trend="flat" trendLabel="Prezzi segnati a mano" icon={Wallet} />
      <KpiCard label="Venduto in 7 giorni" valore={formatEuro(weekMoney, 0)} trend="flat" trendLabel="Soldi che manda lui" icon={Wallet} />
      <KpiCard label="Senza fattura, mese" valore={formatEuro(monthPlain, 0)} trend="flat" trendLabel={thisMonth} icon={Wallet} />
    </div>

    <div class="grid gap-6 xl:grid-cols-2">
      <Card>
        <h2 class="text-lg font-semibold mb-1">Spedisci dal nostro magazzino</h2>
        <p class="text-sm text-[#3e4654] mb-4">Esce dalla nostra giacenza ed entra nella sua. I clienti restano i suoi.</p>
        <div class="grid gap-3 sm:grid-cols-[1fr_6rem]">
          <label class="block">
            <span class="mb-1 block text-sm font-medium">Prodotto</span>
            <select class="field w-full" bind:value={shipProduct}>
              <option value="">Scegli</option>
              {#each products as product (product.id)}
                <option value={product.id}>{product.nome} · nostri {ours.get(product.id) ?? 0}</option>
              {/each}
            </select>
          </label>
          <label class="block">
            <span class="mb-1 block text-sm font-medium">Pezzi</span>
            <input class="field w-full" inputmode="numeric" bind:value={shipQty} />
          </label>
        </div>
        <label class="mt-3 block">
          <span class="mb-1 block text-sm font-medium">Nota</span>
          <input class="field w-full" bind:value={shipNote} placeholder="Es. cartone del 12 marzo" />
        </label>
        <div class="mt-4">
          <Button disabled={busy || !shipProduct} onclick={ship}>Registra spedizione</Button>
        </div>
      </Card>

      <Card>
        <h2 class="text-lg font-semibold mb-1">Quello che ha venduto</h2>
        <p class="text-sm text-[#3e4654] mb-4">Scala solo la sua giacenza. Il prezzo è il suo, e puoi cambiarlo sulla riga.</p>
        <div class="mb-3 grid gap-3 sm:grid-cols-2">
          <label class="block">
            <span class="mb-1 block text-sm font-medium">Data</span>
            <input class="field w-full" type="date" bind:value={saleDate} />
          </label>
          <label class="flex items-end gap-2 pb-3 text-sm">
            <input type="checkbox" bind:checked={saleInvoice} class="rounded border-black/20" />
            Questa volta c’è fattura
          </label>
        </div>
        <ul class="space-y-3">
          {#each saleLines as line (line.key)}
            <li class="grid gap-2 sm:grid-cols-[1fr_5rem_6rem_auto] sm:items-end">
              <label class="block">
                <span class="mb-1 block text-xs font-medium text-[#3e4654]">Prodotto</span>
                <select class="field w-full" value={line.prodotto} onchange={(e) => pickSaleProduct(line.key, e.currentTarget.value)}>
                  <option value="">Scegli</option>
                  {#each products as product (product.id)}
                    <option value={product.id}>{product.nome} · suoi {stockOf(product.id)?.quantita ?? 0}</option>
                  {/each}
                </select>
              </label>
              <label class="block">
                <span class="mb-1 block text-xs font-medium text-[#3e4654]">Pezzi</span>
                <input class="field w-full" inputmode="numeric" bind:value={line.quantita} />
              </label>
              <label class="block">
                <span class="mb-1 block text-xs font-medium text-[#3e4654]">Prezzo</span>
                <input class="field w-full" inputmode="decimal" bind:value={line.prezzo} />
              </label>
              <button type="button" class="mb-1 grid h-11 w-11 place-items-center rounded-2xl text-rose-700 hover:bg-rose-50" aria-label="Togli riga" onclick={() => removeLine(line.key)}>
                <Trash2 class="h-4 w-4" />
              </button>
            </li>
          {/each}
        </ul>
        <div class="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" onclick={addLine}><Plus class="h-4 w-4" /> Altra riga</Button>
          <Button disabled={busy} onclick={saveSales}>Registra vendita</Button>
        </div>
        <label class="mt-3 block">
          <span class="mb-1 block text-sm font-medium">Nota</span>
          <input class="field w-full" bind:value={saleNote} placeholder="Es. settimana del 18" />
        </label>
      </Card>
    </div>

    <Card className="!p-0 overflow-hidden">
      <div class="px-5 pt-5 lg:px-6 lg:pt-6">
        <h2 class="text-lg font-semibold">I suoi prezzi</h2>
        <p class="mt-1 mb-4 text-sm text-[#3e4654]">Si impostano una volta e si correggono quando cambia il prezzo a cui vende lui.</p>
      </div>
      <div class="table-scroll">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left">
              <th class="px-6 py-2">Prodotto</th>
              <th class="px-3 py-2 text-right">Nostri</th>
              <th class="px-3 py-2 text-right">Suoi</th>
              <th class="px-3 py-2 text-right">Prezzo suo</th>
              <th class="px-6 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {#each products as product (product.id)}
              <tr class="border-t border-black/5">
                <td class="px-6 py-3 font-medium">
                  {product.nome}
                  <span class="ml-1 text-xs font-normal text-[#4e5968]">{product.sku ?? ''}</span>
                </td>
                <td class="px-3 py-3 text-right tabular-nums">{ours.get(product.id) ?? 0}</td>
                <td class="px-3 py-3 text-right tabular-nums">{stockOf(product.id)?.quantita ?? 0}</td>
                <td class="px-3 py-3 text-right">
                  <input class="field ml-auto w-28 text-right" inputmode="decimal" bind:value={prices[product.id]} aria-label={`Prezzo di ${product.nome}`} />
                </td>
                <td class="px-6 py-3 text-right">
                  <Button size="sm" variant="secondary" disabled={busy} onclick={() => savePrice(product.id)}>Salva</Button>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </Card>

    <Card className="!p-0 overflow-hidden">
      <h2 class="px-5 pt-5 text-lg font-semibold lg:px-6 lg:pt-6">Ultimi movimenti</h2>
      {#if moves.length === 0}
        <p class="px-6 py-8 text-sm text-[#3e4654]">Ancora nessuna spedizione e nessuna vendita.</p>
      {:else}
        <div class="table-scroll mt-3">
          <table class="w-full text-sm">
            <thead>
              <tr class="text-left">
                <th class="px-6 py-2">Data</th>
                <th class="px-3 py-2">Tipo</th>
                <th class="px-3 py-2">Prodotto</th>
                <th class="px-3 py-2 text-right">Pezzi</th>
                <th class="px-6 py-2 text-right">Importo</th>
              </tr>
            </thead>
            <tbody>
              {#each moves as move (move.id)}
                <tr class="border-t border-black/5">
                  <td class="px-6 py-3 tabular-nums">{move.data || '—'}</td>
                  <td class="px-3 py-3">{tipoLabel[move.tipo || ''] ?? move.tipo}</td>
                  <td class="px-3 py-3">{move.expand?.prodotto?.nome ?? '—'}</td>
                  <td class="px-3 py-3 text-right tabular-nums">{move.quantita ?? 0}</td>
                  <td class="px-6 py-3 text-right tabular-nums">
                    {move.tipo === 'vendita' ? formatEuro(move.importo) : '—'}
                    {#if move.tipo === 'vendita' && move.con_fattura !== true}
                      <span class="ml-1 text-xs text-[#4e5968]">senza fattura</span>
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </Card>
  </div>
{/if}
