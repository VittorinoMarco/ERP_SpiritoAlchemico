<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import Input from '$lib/components/ui/Input.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import type { Client, ClientTipo } from '$lib/types/client';
  import { pb } from '$lib/pocketbase';
  import { currentUser } from '$lib/stores/auth';
  import { unknownFieldNames } from '$lib/utils/crm';

  export let open = false;
  export let client: Client | null = null;
  export let agents: { id: string; name?: string; email?: string }[] = [];
  export let isAdmin = false;

  const dispatch = createEventDispatcher<{ close: void; saved: Client }>();

  let ragione_sociale = '';
  let tipo: ClientTipo = 'horeca';
  let partita_iva = '';
  let codice_fiscale = '';
  let codice_sdi = '';
  let pec = '';
  let referente = '';
  let indirizzo = '';
  let citta = '';
  let provincia = '';
  let cap = '';
  let telefono = '';
  let email = '';
  let agente = '';
  let note = '';
  let errors: Record<string, string> = {};
  let saving = false;
  let esistenti: Client[] = [];
  let caricati = false;

  // Prima di creare un doppione lo diciamo: stesso nome, telefono, email o partita IVA.
  $: if (open && !client && !caricati) {
    caricati = true;
    pb.collection('clients')
      .getFullList<Client>({ fields: 'id,ragione_sociale,citta,telefono,email,partita_iva' })
      .then((r) => (esistenti = r))
      .catch(() => (esistenti = []));
  }
  $: if (!open) caricati = false;

  const chiave = (v?: string) => (v ?? '').toLowerCase().replace(/\b(srl|srls|snc|sas|spa|bar|ristorante)\b/g, '').replace(/[^a-z0-9]/g, '');
  const cifre = (v?: string) => (v ?? '').replace(/\D/g, '').slice(-9);
  $: simili = client
    ? []
    : esistenti
        .filter(
          (c) =>
            (chiave(ragione_sociale).length > 3 && chiave(c.ragione_sociale) === chiave(ragione_sociale)) ||
            (cifre(telefono).length > 6 && cifre(c.telefono) === cifre(telefono)) ||
            (email.trim() && c.email?.toLowerCase() === email.trim().toLowerCase()) ||
            (cifre(partita_iva).length > 6 && cifre(c.partita_iva) === cifre(partita_iva))
        )
        .slice(0, 3);

  $: if (open && client) {
    ragione_sociale = client.ragione_sociale ?? '';
    tipo = (client.tipo as ClientTipo) ?? 'horeca';
    partita_iva = client.partita_iva ?? '';
    codice_fiscale = client.codice_fiscale ?? '';
    codice_sdi = client.codice_sdi ?? '';
    pec = client.pec ?? '';
    referente = client.referente ?? '';
    indirizzo = client.indirizzo ?? '';
    citta = client.citta ?? '';
    provincia = client.provincia ?? '';
    cap = client.cap ?? '';
    telefono = client.telefono ?? '';
    email = client.email ?? '';
    agente = client.agente ?? '';
    note = client.note ?? '';
    errors = {};
  } else if (open && !client) {
    ragione_sociale = partita_iva = codice_fiscale = codice_sdi = pec = referente = indirizzo = citta = provincia = cap = telefono = email = note = '';
    tipo = 'horeca';
    agente = '';
    errors = {};
  }

  function validate(): boolean {
    errors = {};
    if (!ragione_sociale.trim()) errors.ragione_sociale = 'Scrivi il nome';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Email non valida';
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (!validate() || saving) return;
    saving = true;

    try {
      const data: Record<string, unknown> = {
        ragione_sociale: ragione_sociale.trim(),
        tipo,
        partita_iva: partita_iva.trim() || undefined,
        codice_fiscale: codice_fiscale.trim() || undefined,
        codice_sdi: codice_sdi.trim() || undefined,
        pec: pec.trim() || undefined,
        referente: referente.trim() || undefined,
        indirizzo: indirizzo.trim() || undefined,
        citta: citta.trim() || undefined,
        provincia: provincia.trim() || undefined,
        cap: cap.trim() || undefined,
        telefono: telefono.trim() || undefined,
        email: email.trim() || undefined,
        note: note.trim() || undefined
      };
      if (isAdmin) {
        data.agente = agente || undefined;
      } else if (!client?.id && $currentUser?.id) {
        // Un agente che crea un cliente ne diventa l'agente: altrimenti non lo vedrebbe più (regole API)
        data.agente = $currentUser.id;
      }

      const write = (payload: Record<string, unknown>) =>
        client?.id
          ? pb.collection('clients').update(client.id, payload)
          : pb.collection('clients').create(payload);

      let saved: Client;
      try {
        saved = (await write(data)) as Client;
      } catch (err) {
        const unknown = unknownFieldNames(err).filter((key) => data[key] !== undefined);
        if (!unknown.length) throw err;
        const retry = { ...data };
        for (const key of unknown) delete retry[key];
        saved = (await write(retry)) as Client;
        errors.submit =
          'Anagrafica salvata. Codice fiscale e referente saranno disponibili dopo la sincronizzazione dello schema.';
        dispatch('saved', saved);
        return;
      }
      dispatch('saved', saved);
      dispatch('close');
    } catch (err: unknown) {
      const msg = err && typeof err === 'object' && 'message' in err ? String((err as any).message) : 'Errore salvataggio';
      errors.submit = msg;
    } finally {
      saving = false;
    }
  }
</script>

<Modal open={open} title={client ? 'Modifica cliente' : 'Nuovo cliente'} on:close={() => dispatch('close')}>
  <form onsubmit={handleSubmit} class="space-y-4">
    <Input id="ragione_sociale" label="Nome del locale o ragione sociale" bind:value={ragione_sociale} placeholder="Es. Bar Roma" required error={errors.ragione_sociale} />

    <div>
      <span class="mb-1.5 block text-sm font-medium">Tipo</span>
      <div class="segmented" role="group" aria-label="Tipo di cliente">
        {#each [['horeca', 'Locale'], ['ecommerce', 'Privato'], ['distributore', 'Distributore']] as [v, label]}
          <button type="button" class="segment {tipo === v ? 'segment-active' : ''}" aria-pressed={tipo === v} onclick={() => (tipo = v as ClientTipo)}>{label}</button>
        {/each}
      </div>
    </div>

    <div class="grid gap-4 sm:grid-cols-2">
      <Input id="citta" label="Città" bind:value={citta} placeholder="Scalea" />
      <Input id="telefono" label="Telefono" bind:value={telefono} placeholder="333 1234567" />
    </div>
    <Input id="email" label="Email" type="email" bind:value={email} placeholder="info@barroma.it" error={errors.email} />

    {#if simili.length}
      <div class="rounded-[20px] bg-accent-soft p-3 text-sm" role="alert">
        <p class="font-medium">Forse c’è già</p>
        {#each simili as c (c.id)}
          <a href="/clienti/{c.id}" class="mt-1 block text-accent-strong underline" onclick={() => dispatch('close')}>{c.ragione_sociale}{c.citta ? `, ${c.citta}` : ''}</a>
        {/each}
      </div>
    {/if}

    {#if isAdmin}
      <div>
        <label for="agente" class="mb-1.5 block text-sm font-medium">Chi lo segue</label>
        <select id="agente" bind:value={agente} class="field">
          <option value="">Nessun agente (diretto)</option>
          {#each agents as a}
            <option value={a.id}>{a.name || a.email || a.id}</option>
          {/each}
        </select>
        <p class="mt-1.5 text-xs text-subtle">Solo agenti con accesso: sono loro a vedere il cliente e a maturare provvigioni.</p>
      </div>
    {/if}

    <details class="rounded-[20px] bg-wash px-4 py-3" open={Boolean(client?.partita_iva || client?.indirizzo)}>
      <summary class="text-sm font-medium">Dati per la fattura e note</summary>
      <div class="mt-3 space-y-4">
        <div class="grid gap-4 sm:grid-cols-2">
          <Input id="partita_iva" label="Partita IVA" bind:value={partita_iva} placeholder="IT12345678901" />
          <Input id="codice_fiscale" label="Codice fiscale" bind:value={codice_fiscale} />
          <Input id="codice_sdi" label="Codice SDI" bind:value={codice_sdi} placeholder="XXXXXXX" />
          <Input id="pec" label="PEC" type="email" bind:value={pec} />
          <Input id="referente" label="Referente" bind:value={referente} placeholder="Nome e cognome" />
          <Input id="indirizzo" label="Indirizzo" bind:value={indirizzo} placeholder="Via e numero" />
          <Input id="provincia" label="Provincia" bind:value={provincia} placeholder="CS" />
          <Input id="cap" label="CAP" bind:value={cap} placeholder="87029" />
        </div>
        <div>
          <label for="note" class="mb-1.5 block text-sm font-medium">Note</label>
          <textarea id="note" bind:value={note} rows="3" class="field"></textarea>
        </div>
      </div>
    </details>

    {#if errors.submit}
      <p class="text-xs text-accent-strong" role="alert">{errors.submit}</p>
    {/if}

    <div class="flex justify-end gap-2 pt-1">
      <Button type="button" variant="ghost" onclick={() => dispatch('close')}>Annulla</Button>
      <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Salvo…' : client ? 'Salva' : 'Crea cliente'}</Button>
    </div>
  </form>
</Modal>
