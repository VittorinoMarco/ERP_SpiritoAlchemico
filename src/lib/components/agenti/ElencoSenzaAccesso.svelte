<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { pb } from '$lib/pocketbase';
  import PageHeader from '$lib/components/layout/PageHeader.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Spinner from '$lib/components/ui/Spinner.svelte';

  export let tipo: 'esterno' | 'estero';

  type Agente = { id: string; nome?: string; citta?: string; paese?: string; note?: string; attivo?: boolean; tipo?: string };
  let agenti: Agente[] = [];
  let loading = true;
  let nome = '';
  let citta = '';
  let paese = '';
  let note = '';
  let saving = false;
  let error = '';

  $: estero = tipo === 'estero';
  $: titolo = estero ? 'Agenti esteri' : 'Agenti esterni';
  $: sottotitolo = estero
    ? 'Importatori all’estero. Nessuna email e nessuna password: la scheda la tenete voi. Quando spedite, la merce esce dal magazzino nostro.'
    : 'Chi in Italia non usa il gestionale. Nessuna email e nessuna password. Se rivende lui si segna qui; se manda l’ordine, si collega alla scheda.';

  async function load() {
    const filter = estero ? 'tipo = "estero"' : 'tipo != "estero"';
    agenti = (await pb.collection('agenti_esterni').getFullList({ sort: 'nome', filter })) as Agente[];
  }

  onMount(async () => {
    try {
      await load();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Non riesco a leggere le schede.';
    } finally {
      loading = false;
    }
  });

  async function createAgente() {
    if (!nome.trim() || saving) return;
    if (estero && !paese.trim()) return;
    saving = true;
    error = '';
    try {
      const row = await pb.collection('agenti_esterni').create({
        nome: nome.trim(),
        citta: citta.trim() || undefined,
        paese: paese.trim() || undefined,
        note: note.trim() || undefined,
        tipo,
        attivo: true
      });
      goto(`/agenti-esterni/${row.id}`);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Non sono riuscito a creare la scheda.';
      saving = false;
    }
  }
</script>

<svelte:head><title>{titolo} | ERP Spirito Alchemico</title></svelte:head>

<PageHeader {titolo} {sottotitolo} />

{#if loading}
  <div class="py-24 grid place-items-center"><Spinner /></div>
{:else}
  <div class="grid gap-6 xl:grid-cols-[320px_1fr]">
    <Card>
      <h2 class="text-lg font-semibold mb-1">Nuova scheda</h2>
      <p class="mb-3 text-sm text-[#3e4654]">Senza accesso. Non è un account e non sta sotto la mail aziendale.</p>
      <label class="block mb-3">
        <span class="mb-1 block text-sm font-medium">Nome</span>
        <input class="field w-full" bind:value={nome} placeholder={estero ? 'Es. Nordic Drinks' : 'Es. Marco Roma'} />
      </label>
      {#if estero}
        <label class="block mb-3">
          <span class="mb-1 block text-sm font-medium">Paese</span>
          <input class="field w-full" bind:value={paese} placeholder="Germania" />
        </label>
      {/if}
      <label class="block mb-3">
        <span class="mb-1 block text-sm font-medium">Città</span>
        <input class="field w-full" bind:value={citta} placeholder={estero ? 'Berlino' : 'Roma'} />
      </label>
      <label class="block mb-4">
        <span class="mb-1 block text-sm font-medium">Note</span>
        <textarea class="field w-full" rows="3" bind:value={note} placeholder={estero ? 'Importa e rivende nel suo mercato.' : 'A volte manda l’ordine, a volte rivende lui.'}></textarea>
      </label>
      {#if error}<p class="mb-3 text-sm text-rose-700">{error}</p>{/if}
      <Button disabled={saving || !nome.trim() || (estero && !paese.trim())} onclick={createAgente}>Crea scheda</Button>
    </Card>

    <Card className="!p-0 overflow-hidden">
      {#if agenti.length === 0}
        <p class="px-6 py-10 text-sm text-[#3e4654]">
          {estero ? 'Nessun importatore. Colella resta sulla sua pagina.' : 'Nessun agente esterno. Chi entra con la password sta in Agenti.'}
        </p>
      {:else}
        <ul class="divide-y divide-black/5">
          {#each agenti as agente (agente.id)}
            <li>
              <a class="flex items-center justify-between gap-3 px-6 py-4 hover:bg-[#FFFDF0]" href="/agenti-esterni/{agente.id}">
                <span>
                  <span class="block text-sm font-semibold">{agente.nome}</span>
                  <span class="block text-xs text-[#4e5968]">{[agente.paese, agente.citta].filter(Boolean).join(' · ') || 'Senza luogo'}</span>
                </span>
                <span class="text-xs {agente.attivo === false ? 'text-rose-700' : 'text-[#3e4654]'}">
                  {agente.attivo === false ? 'Fermo' : 'Attivo'}
                </span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </Card>
  </div>
{/if}
