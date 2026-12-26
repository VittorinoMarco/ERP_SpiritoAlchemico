<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import { pb } from '$lib/pocketbase';
  import PageHeader from '$lib/components/layout/PageHeader.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Spinner from '$lib/components/ui/Spinner.svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import { ChevronRight, Plus } from 'lucide-svelte';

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
  let aperta = false;

  $: if ($page.url.searchParams.get('azione') === 'nuovo') {
    aperta = true;
    goto($page.url.pathname, { replaceState: true, noScroll: true, keepFocus: true });
  }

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

<PageHeader {titolo} {sottotitolo}>
  <Button size="sm" onclick={() => (aperta = true)}><Plus class="h-4 w-4" /> {estero ? 'Nuovo importatore' : 'Nuovo agente esterno'}</Button>
</PageHeader>

{#if loading}
  <div class="grid place-items-center py-24"><Spinner /></div>
{:else if agenti.length === 0}
  <Card>
    <p class="py-6 text-center text-sm text-muted">
      {estero ? 'Nessun importatore. Colella resta sulla sua pagina.' : 'Nessun agente esterno. Chi entra con la password sta in «Con accesso».'}
    </p>
  </Card>
{:else}
  <ul class="page-grid">
    {#each agenti as agente (agente.id)}
      <li>
        <a class="press card flex items-center gap-3 p-3" href="/agenti-esterni/{agente.id}">
          <span class="icon-circle !h-12 !w-12 text-xs font-medium">{(agente.nome ?? '?').slice(0, 2).toUpperCase()}</span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium">{agente.nome}</span>
            <span class="block truncate text-xs text-subtle">{[agente.paese, agente.citta].filter(Boolean).join(', ') || 'Senza luogo'}{agente.attivo === false ? ', fermo' : ''}</span>
          </span>
          <ChevronRight class="h-4 w-4 shrink-0 text-subtle" />
        </a>
      </li>
    {/each}
  </ul>
{/if}

<Modal open={aperta} title={estero ? 'Nuovo importatore' : 'Nuovo agente esterno'} on:close={() => (aperta = false)}>
  <p class="mb-4 text-sm text-muted">Non è un account: nessuna email e nessuna password.</p>
  <label class="mb-3 block">
    <span class="mb-1 block text-sm font-medium">Nome</span>
    <input class="field" bind:value={nome} placeholder={estero ? 'Es. Nordic Drinks' : 'Es. Marco Roma'} />
  </label>
  {#if estero}
    <label class="mb-3 block">
      <span class="mb-1 block text-sm font-medium">Paese</span>
      <input class="field" bind:value={paese} placeholder="Germania" />
    </label>
  {/if}
  <label class="mb-3 block">
    <span class="mb-1 block text-sm font-medium">Città</span>
    <input class="field" bind:value={citta} placeholder={estero ? 'Berlino' : 'Roma'} />
  </label>
  <label class="mb-4 block">
    <span class="mb-1 block text-sm font-medium">Note</span>
    <textarea class="field" rows="3" bind:value={note}></textarea>
  </label>
  {#if error}<p class="mb-3 text-sm text-accent-strong" role="alert">{error}</p>{/if}
  <Button className="w-full" disabled={saving || !nome.trim() || (estero && !paese.trim())} onclick={createAgente}>Crea scheda</Button>
</Modal>
