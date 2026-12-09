<script lang="ts">
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';
  import { pb } from '$lib/pocketbase';
  import PageHeader from '$lib/components/layout/PageHeader.svelte';
  import Card from '$lib/components/ui/Card.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import Spinner from '$lib/components/ui/Spinner.svelte';

  type Agente = { id: string; nome?: string; citta?: string; note?: string; attivo?: boolean };
  let agenti: Agente[] = [];
  let loading = true;
  let nome = '';
  let citta = '';
  let note = '';
  let saving = false;
  let error = '';

  async function load() {
    agenti = (await pb.collection('agenti_esterni').getFullList({ sort: 'nome' })) as Agente[];
  }

  onMount(async () => {
    try {
      await load();
    } catch (err) {
      error = err instanceof Error ? err.message : 'Non riesco a leggere gli agenti.';
    } finally {
      loading = false;
    }
  });

  async function createAgente() {
    if (!nome.trim() || saving) return;
    saving = true;
    error = '';
    try {
      const row = await pb.collection('agenti_esterni').create({
        nome: nome.trim(),
        citta: citta.trim() || undefined,
        note: note.trim() || undefined,
        attivo: true
      });
      goto(`/agenti-esterni/${row.id}`);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Non sono riuscito a creare l’agente.';
      saving = false;
    }
  }
</script>

<svelte:head><title>Agenti esterni | ERP Spirito Alchemico</title></svelte:head>

<PageHeader
  titolo="Agenti esterni"
  sottotitolo="Schede gestite da voi, senza email e senza password. Possono avere merce propria e, quando capita, un ordine vero."
/>

{#if loading}
  <div class="py-24 grid place-items-center"><Spinner /></div>
{:else}
  <div class="grid gap-6 xl:grid-cols-[320px_1fr]">
    <Card>
      <h2 class="text-lg font-semibold mb-3">Nuovo</h2>
      <label class="block mb-3">
        <span class="mb-1 block text-sm font-medium">Nome</span>
        <input class="field w-full" bind:value={nome} placeholder="Es. Marco Roma" />
      </label>
      <label class="block mb-3">
        <span class="mb-1 block text-sm font-medium">Città</span>
        <input class="field w-full" bind:value={citta} placeholder="Roma" />
      </label>
      <label class="block mb-4">
        <span class="mb-1 block text-sm font-medium">Note</span>
        <textarea class="field w-full" rows="3" bind:value={note} placeholder="A volte manda l’ordine, a volte rivende lui."></textarea>
      </label>
      {#if error}<p class="mb-3 text-sm text-rose-700">{error}</p>{/if}
      <Button disabled={saving || !nome.trim()} onclick={createAgente}>Crea scheda</Button>
    </Card>

    <Card className="!p-0 overflow-hidden">
      {#if agenti.length === 0}
        <p class="px-6 py-10 text-sm text-[#3e4654]">Nessun agente esterno. Colella resta sulla sua pagina.</p>
      {:else}
        <ul class="divide-y divide-black/5">
          {#each agenti as agente (agente.id)}
            <li>
              <a class="flex items-center justify-between gap-3 px-6 py-4 hover:bg-[#FFFDF0]" href="/agenti-esterni/{agente.id}">
                <span>
                  <span class="block text-sm font-semibold">{agente.nome}</span>
                  <span class="block text-xs text-[#4e5968]">{agente.citta || 'Senza città'}</span>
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
