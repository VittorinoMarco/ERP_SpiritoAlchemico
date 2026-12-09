<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/stores';
  import { goto } from '$app/navigation';
  import { pb } from '$lib/pocketbase';
  import { currentUser } from '$lib/stores/auth';
  import PageHeader from '$lib/components/layout/PageHeader.svelte';
  import KpiCard from '$lib/components/layout/KpiCard.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Spinner from '$lib/components/ui/Spinner.svelte';
  import { formatEuro, ymdLocal } from '$lib/utils/format';
  import { recordVenditaAgente, setPrezzoAgente, shipToAgente } from '$lib/utils/depositoAgente';
  import { Boxes, Wallet } from 'lucide-svelte';

  const agenteId = $page.params.id as string;
  type Product = { id: string; nome: string };
  type Stock = { id: string; prodotto: string; quantita: number; prezzo: number };
  type Move = {
    id: string;
    tipo?: string;
    quantita?: number;
    importo?: number;
    con_fattura?: boolean;
    data?: string;
    expand?: { prodotto?: { nome?: string } };
  };

  let loading = true;
  let error = '';
  let notice = '';
  let busy = false;
  let nome = '';
  let tipo: 'esterno' | 'estero' = 'esterno';
  let citta = '';
  let paese = '';
  let note = '';
  let products: Product[] = [];
  let ours = new Map<string, number>();
  let stock: Stock[] = [];
  let moves: Move[] = [];
  let prices: Record<string, string> = {};
  let shipProduct = '';
  let shipQty = '1';
  let saleProduct = '';
  let saleQty = '1';
  let salePrice = '';
  let saleDate = ymdLocal(new Date());
  let saleInvoice = false;

  function stockOf(id: string) {
    return stock.find((row) => row.prodotto === id);
  }

  $: pieces = stock.reduce((sum, row) => sum + (Number(row.quantita) || 0), 0);
  $: value = stock.reduce((sum, row) => sum + (Number(row.quantita) || 0) * (Number(row.prezzo) || 0), 0);
  $: sold = moves
    .filter((move) => move.tipo === 'vendita')
    .reduce((sum, move) => sum + (Number(move.importo) || 0), 0);

  async function load() {
    const [agente, productRows, inventory, giacenze, movimenti] = await Promise.all([
      pb.collection('agenti_esterni').getOne(agenteId),
      pb.collection('products').getFullList({ sort: 'nome', fields: 'id,nome' }),
      pb.collection('inventory').getFullList({ fields: 'id,prodotto,giacenza' }),
      pb.collection('deposito_giacenze').getFullList({ filter: `agente = "${agenteId}"` }),
      pb.collection('deposito_movimenti').getList(1, 15, {
        filter: `agente = "${agenteId}"`,
        sort: '-data,-created',
        expand: 'prodotto'
      })
    ]);
    nome = String(agente.nome || 'Agente');
    tipo = agente.tipo === 'estero' ? 'estero' : 'esterno';
    citta = String(agente.citta || '');
    paese = String(agente.paese || '');
    note = String(agente.note || '');
    products = productRows as Product[];
    ours = new Map(inventory.map((row) => [String(row.prodotto), Number(row.giacenza) || 0]));
    stock = (giacenze as Stock[]).map((row) => ({
      id: row.id,
      prodotto: String(row.prodotto),
      quantita: Number(row.quantita) || 0,
      prezzo: Number(row.prezzo) || 0
    }));
    moves = movimenti.items as Move[];
    const next: Record<string, string> = {};
    for (const row of stock) if (row.prezzo) next[row.prodotto] = String(row.prezzo);
    prices = { ...next, ...prices };
  }

  onMount(async () => {
    try {
      await load();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Scheda non trovata.';
    } finally {
      loading = false;
    }
  });

  async function ship() {
    busy = true;
    notice = '';
    try {
      await shipToAgente(pb, {
        agenteId,
        prodottoId: shipProduct,
        quantita: Number(shipQty),
        utenteId: $currentUser?.id
      });
      await load();
      notice = 'Spedito: esce dal nostro magazzino ed entra nel suo.';
    } catch (err) {
      notice = err instanceof Error ? err.message : 'Spedizione non registrata.';
    } finally {
      busy = false;
    }
  }

  async function sell() {
    busy = true;
    notice = '';
    try {
      await recordVenditaAgente(pb, {
        agenteId,
        prodottoId: saleProduct,
        quantita: Number(saleQty),
        prezzo: Number(String(salePrice).replace(',', '.')),
        data: saleDate,
        conFattura: saleInvoice
      });
      await load();
      notice = 'Vendita registrata sulla sua giacenza. Nessuna provvigione.';
    } catch (err) {
      notice = err instanceof Error ? err.message : 'Vendita non registrata.';
    } finally {
      busy = false;
    }
  }

  function pickSale(id: string) {
    saleProduct = id;
    const known = stockOf(id)?.prezzo;
    if (known) salePrice = String(known);
  }

  async function saveDati() {
    busy = true;
    notice = '';
    try {
      await pb.collection('agenti_esterni').update(agenteId, {
        citta: citta.trim(),
        paese: paese.trim(),
        note: note.trim()
      });
      notice = 'Scheda aggiornata.';
    } catch (err) {
      notice = err instanceof Error ? err.message : 'Scheda non aggiornata.';
    } finally {
      busy = false;
    }
  }

  async function removeScheda() {
    if (!confirm(`Eliminare la scheda di ${nome}? Non è un account: sparisce solo da qui.`)) return;
    busy = true;
    try {
      await pb.collection('agenti_esterni').delete(agenteId);
      goto(tipo === 'estero' ? '/agenti-esteri' : '/agenti-esterni');
    } catch (err) {
      notice = err instanceof Error ? err.message : 'Scheda non eliminata.';
      busy = false;
    }
  }

  async function savePrice(prodottoId: string) {
    busy = true;
    try {
      await setPrezzoAgente(pb, agenteId, prodottoId, Number(String(prices[prodottoId] ?? '').replace(',', '.')));
      await load();
    } catch (err) {
      notice = err instanceof Error ? err.message : 'Prezzo non salvato.';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head><title>{nome || 'Agente'} | ERP Spirito Alchemico</title></svelte:head>

<div class="mb-4">
  <button type="button" class="text-sm text-[#3e4654] underline" onclick={() => goto(tipo === 'estero' ? '/agenti-esteri' : '/agenti-esterni')}>
    {tipo === 'estero' ? 'Tutti gli agenti esteri' : 'Tutti gli agenti esterni'}
  </button>
</div>

{#if loading}
  <div class="py-24 grid place-items-center"><Spinner /></div>
{:else if error}
  <Card><p class="text-sm text-rose-700">{error}</p></Card>
{:else}
  <PageHeader
    titolo={nome}
    sottotitolo={tipo === 'estero'
      ? 'Importatore estero, senza accesso. La merce che spediamo esce dal magazzino nostro.'
      : 'Senza accesso. La merce che gli spediamo esce dal magazzino nostro. Quello che rivende lui, se non manda l’ordine, si segna qui.'}
  />
  <div class="space-y-8">
    {#if notice}<p class="rounded-2xl bg-[#FFF3CD] px-4 py-3 text-sm">{notice}</p>{/if}
    <Card>
      <div class="grid gap-3 sm:grid-cols-2">
        {#if tipo === 'estero'}
          <label class="block">
            <span class="mb-1 block text-sm font-medium">Paese</span>
            <input class="field w-full" bind:value={paese} />
          </label>
        {/if}
        <label class="block">
          <span class="mb-1 block text-sm font-medium">Città</span>
          <input class="field w-full" bind:value={citta} />
        </label>
        <label class="block sm:col-span-2">
          <span class="mb-1 block text-sm font-medium">Note</span>
          <textarea class="field w-full" rows="2" bind:value={note}></textarea>
        </label>
      </div>
      <div class="mt-3 flex flex-wrap gap-2">
        <Button disabled={busy} onclick={saveDati}>Salva scheda</Button>
        <Button variant="danger" disabled={busy} onclick={removeScheda}>Elimina scheda</Button>
      </div>
    </Card>
    <div class="grid gap-4 sm:grid-cols-3">
      <KpiCard tone="yellow" label="Pezzi suoi" valore={String(pieces)} trend="flat" trendLabel="Non sono nel nostro magazzino" icon={Boxes} />
      <KpiCard label="Valore al suo prezzo" valore={formatEuro(value, 0)} trend="flat" trendLabel="Prezzo a cui rivende" icon={Wallet} />
      <KpiCard label="Venduto segnato" valore={formatEuro(sold, 0)} trend="flat" trendLabel="Senza provvigione" icon={Wallet} />
    </div>

    <div class="grid gap-6 xl:grid-cols-2">
      <Card>
        <h2 class="text-lg font-semibold mb-3">Spedisci dal nostro magazzino</h2>
        <div class="grid gap-3 sm:grid-cols-[1fr_6rem]">
          <select class="field w-full" bind:value={shipProduct}>
            <option value="">Prodotto</option>
            {#each products as product (product.id)}
              <option value={product.id}>{product.nome} · nostri {ours.get(product.id) ?? 0}</option>
            {/each}
          </select>
          <input class="field w-full" inputmode="numeric" bind:value={shipQty} aria-label="Pezzi" />
        </div>
        <div class="mt-3"><Button disabled={busy || !shipProduct} onclick={ship}>Registra spedizione</Button></div>
      </Card>
      <Card>
        <h2 class="text-lg font-semibold mb-1">Quello che ha venduto lui</h2>
        <p class="mb-3 text-sm text-[#3e4654]">Usalo quando non arriva un ordine. Se l’ordine c’è, registralo negli ordini e collegagli questa scheda.</p>
        <div class="grid gap-3 sm:grid-cols-2">
          <select class="field w-full" value={saleProduct} onchange={(e) => pickSale(e.currentTarget.value)}>
            <option value="">Prodotto</option>
            {#each products as product (product.id)}
              <option value={product.id}>{product.nome} · suoi {stockOf(product.id)?.quantita ?? 0}</option>
            {/each}
          </select>
          <input class="field w-full" type="date" bind:value={saleDate} aria-label="Data" />
          <input class="field w-full" inputmode="numeric" bind:value={saleQty} aria-label="Pezzi" />
          <input class="field w-full" inputmode="decimal" bind:value={salePrice} placeholder="Prezzo" aria-label="Prezzo" />
        </div>
        <label class="mt-3 flex items-center gap-2 text-sm">
          <input type="checkbox" bind:checked={saleInvoice} />
          Questa volta c’è fattura
        </label>
        <div class="mt-3"><Button disabled={busy || !saleProduct} onclick={sell}>Registra vendita</Button></div>
      </Card>
    </div>

    <Card className="!p-0 overflow-hidden">
      <h2 class="px-5 pt-5 text-lg font-semibold lg:px-6">I suoi prezzi</h2>
      <div class="table-scroll mt-3">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left">
              <th class="px-6 py-2">Prodotto</th>
              <th class="px-3 py-2 text-right">Suoi</th>
              <th class="px-3 py-2 text-right">Prezzo</th>
              <th class="px-6 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {#each products as product (product.id)}
              <tr class="border-t border-black/5">
                <td class="px-6 py-3">{product.nome}</td>
                <td class="px-3 py-3 text-right tabular-nums">{stockOf(product.id)?.quantita ?? 0}</td>
                <td class="px-3 py-3 text-right">
                  <input class="field ml-auto w-28 text-right" bind:value={prices[product.id]} aria-label={`Prezzo di ${product.nome}`} />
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
  </div>
{/if}
