<script lang="ts">
  import { createEventDispatcher } from 'svelte';
  import Modal from '$lib/components/ui/Modal.svelte';
  import Input from '$lib/components/ui/Input.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import type { Product, ProductCategory } from '$lib/types/product';
  import { CATEGORY_OPTIONS } from '$lib/types/product';
  import { pb } from '$lib/pocketbase';
  import { logAudit } from '$lib/utils/audit';
  import { eseguiCaricoMagazzino } from '$lib/utils/inventoryCarico';
  import { Upload, X } from 'lucide-svelte';

  export let open = false;
  export let product: Product | null = null;

  const dispatch = createEventDispatcher<{ close: void; saved: Product }>();

  let nome = '';
  let sku = '';
  let descrizione = '';
  let categoria: ProductCategory = 'amaro';
  let prezzo_listino = '';
  let prezzo_horeca = '';
  let prezzo_ecommerce = '';
  let volume_ml = '';
  let gradazione = '';
  let attivo = true;
  let imageFile: File | null = null;
  let imagePreview = '';
  let errors: Record<string, string> = {};
  let saving = false;
  let dragOver = false;
  let bottiglie = '';

  /** Sigla automatica: prime tre lettere del nome e formato, es. «Cristina» 500 ml → CRI-050. */
  const sigla = (n: string, ml: string) => {
    const lettere = n.normalize('NFD').replace(/[^a-zA-Z]/g, '').slice(0, 3).toUpperCase();
    const formato = String(Math.round((parseFloat(ml) || 700) / 10)).padStart(3, '0');
    return lettere ? `${lettere}-${formato}` : '';
  };

  $: if (open && product) {
    nome = product.nome ?? '';
    sku = product.sku ?? '';
    descrizione = product.descrizione ?? '';
    categoria = (product.categoria as ProductCategory) ?? 'amaro';
    prezzo_listino = String(product.prezzo_listino ?? '');
    prezzo_horeca = String(product.prezzo_horeca ?? '');
    prezzo_ecommerce = String(product.prezzo_ecommerce ?? '');
    volume_ml = String(product.volume_ml ?? '');
    gradazione = String(product.gradazione ?? '');
    attivo = product.attivo ?? true;
    imageFile = null;
    imagePreview = product.immagine
      ? pb.files.getUrl(product as any, product.immagine)
      : '';
    errors = {};
  } else if (open && !product) {
    nome = sku = descrizione = '';
    categoria = 'amaro';
    prezzo_listino = prezzo_horeca = prezzo_ecommerce = volume_ml = gradazione = '';
    attivo = true;
    imageFile = null;
    imagePreview = '';
    bottiglie = '';
    errors = {};
  }

  function validate(): boolean {
    errors = {};
    if (!nome.trim()) errors.nome = 'Nome obbligatorio';
    const prezzoHoreca = parseFloat(prezzo_horeca);
    const prezzoEcommerce = parseFloat(prezzo_ecommerce);
    // Il listino, se vuoto, è uguale al prezzo online.
    if (!String(prezzo_listino).trim()) prezzo_listino = String(prezzo_ecommerce);
    const prezzoListino = parseFloat(prezzo_listino);
    if (isNaN(prezzoListino) || prezzoListino < 0) errors.prezzo_listino = 'Prezzo non valido';
    if (isNaN(prezzoHoreca) || prezzoHoreca < 0) errors.prezzo_horeca = 'Prezzo non valido';
    if (isNaN(prezzoEcommerce) || prezzoEcommerce < 0) errors.prezzo_ecommerce = 'Prezzo non valido';
    if (volume_ml && (isNaN(parseFloat(volume_ml)) || parseFloat(volume_ml) < 0))
      errors.volume_ml = 'Valore non valido';
    if (gradazione && (isNaN(parseFloat(gradazione)) || parseFloat(gradazione) < 0))
      errors.gradazione = 'Valore non valido';
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (!validate() || saving) return;
    saving = true;

    try {
      const data: Record<string, unknown> = {
        nome: nome.trim(),
        sku: sku.trim() || sigla(nome, volume_ml),
        descrizione: descrizione.trim() || undefined,
        categoria,
        prezzo_listino: parseFloat(prezzo_listino),
        prezzo_horeca: parseFloat(prezzo_horeca),
        prezzo_ecommerce: parseFloat(prezzo_ecommerce),
        volume_ml: volume_ml ? parseFloat(volume_ml) : undefined,
        gradazione: gradazione ? parseFloat(gradazione) : undefined,
        attivo
      };

      if (imageFile) {
        data.immagine = imageFile;
      }

      let saved: Product;
      if (product?.id) {
        const prima = {
          prezzo_listino: product.prezzo_listino,
          prezzo_horeca: product.prezzo_horeca,
          prezzo_ecommerce: product.prezzo_ecommerce
        };
        saved = await pb.collection('products').update(product.id, data) as Product;
        const dopo = {
          prezzo_listino: data.prezzo_listino,
          prezzo_horeca: data.prezzo_horeca,
          prezzo_ecommerce: data.prezzo_ecommerce
        };
        if (JSON.stringify(prima) !== JSON.stringify(dopo)) {
          await logAudit(pb, {
            azione: 'prezzi_prodotto_modificati',
            collection: 'products',
            recordId: product.id,
            messaggio: `Prezzi di ${nome.trim()} modificati (non altera gli ordini già registrati)`,
            prima,
            dopo
          });
        }
      } else {
        saved = await pb.collection('products').create(data) as Product;
        const pezzi = Math.floor(Number(bottiglie));
        if (pezzi > 0) {
          await eseguiCaricoMagazzino(pb, {
            prodottoId: saved.id,
            quantita: pezzi,
            causale: 'Giacenza iniziale',
            utenteId: pb.authStore.model?.id
          });
        }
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

  function handleFileSelect(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file && file.type.startsWith('image/')) {
      imageFile = file;
      imagePreview = URL.createObjectURL(file);
    }
    input.value = '';
  }

  function handleDrop(e: DragEvent) {
    dragOver = false;
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type.startsWith('image/')) {
      imageFile = file;
      imagePreview = URL.createObjectURL(file);
    }
  }

  function handleDragOver(e: DragEvent) {
    e.preventDefault();
    dragOver = true;
  }

  function handleDragLeave() {
    dragOver = false;
  }

  function removeImage() {
    imageFile = null;
    imagePreview = '';
  }
</script>

<Modal open={open} title={product ? 'Modifica prodotto' : 'Nuovo prodotto'} on:close={() => dispatch('close')}>
  <form onsubmit={handleSubmit} class="space-y-4">
    <Input id="nome" label="Nome" bind:value={nome} placeholder="Es. Don Orsino" required error={errors.nome} />

    <div class="grid grid-cols-2 gap-3">
      <div class="space-y-1.5">
        <label for="categoria" class="block text-sm font-medium">Categoria</label>
        <select id="categoria" bind:value={categoria} class="field">
          {#each CATEGORY_OPTIONS as opt}
            <option value={opt.value}>{opt.label}</option>
          {/each}
        </select>
      </div>
      <Input id="volume_ml" label="Formato (ml)" type="number" min="0" bind:value={volume_ml} placeholder="700" error={errors.volume_ml} />
      <Input id="prezzo_horeca" label="Prezzo bar e locali (€)" type="number" step="0.01" min="0" bind:value={prezzo_horeca} required error={errors.prezzo_horeca} />
      <Input id="prezzo_ecommerce" label="Prezzo online (€)" type="number" step="0.01" min="0" bind:value={prezzo_ecommerce} required error={errors.prezzo_ecommerce} />
    </div>
    <p class="text-xs text-subtle">I prezzi sono IVA esclusa.</p>

    {#if !product}
      <Input id="bottiglie" label="Bottiglie che hai già in magazzino" type="number" min="0" bind:value={bottiglie} placeholder="0" />
    {/if}

    <label class="flex min-h-11 items-center gap-2">
      <input type="checkbox" bind:checked={attivo} />
      <span class="text-sm">In vendita</span>
    </label>

    <details class="rounded-[20px] bg-wash px-4 py-3">
      <summary class="text-sm font-medium">Foto, descrizione e altri dati</summary>
      <div class="mt-3 space-y-4">
        <div class="grid grid-cols-2 gap-3">
          <Input id="prezzo_listino" label="Listino (€)" type="number" step="0.01" min="0" bind:value={prezzo_listino} placeholder="come online" error={errors.prezzo_listino} />
          <Input id="gradazione" label="Gradi" type="number" step="0.1" min="0" bind:value={gradazione} placeholder="30" error={errors.gradazione} />
        </div>
        <Input id="sku" label="Codice (SKU)" bind:value={sku} placeholder={sigla(nome, volume_ml) || 'automatico'} />
        <div>
          <label for="descrizione" class="mb-1.5 block text-sm font-medium">Descrizione</label>
          <textarea id="descrizione" bind:value={descrizione} rows="3" class="field"></textarea>
        </div>
    <div>
      <span class="block text-sm font-medium text-ink mb-1.5">Immagine</span>
      <div
        role="button"
        tabindex="0"
        class="relative rounded-2xl border-2 border-dashed transition-colors {dragOver
          ? 'border-accent bg-wash'
          : 'border-black/10 bg-white/50'}"
        ondrop={handleDrop}
        ondragover={handleDragOver}
        ondragleave={handleDragLeave}
      >
        <input
          type="file"
          accept="image/*"
          class="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
          onchange={handleFileSelect}
        />
        {#if imagePreview}
          <div class="flex items-center gap-4 p-4">
            <img src={imagePreview} alt="Anteprima" class="h-20 w-20 rounded-xl object-cover" />
            <div class="flex-1">
              <p class="text-sm text-ink">Immagine selezionata</p>
              <button
                type="button"
                class="mt-1 text-xs text-accent-strong hover:underline"
                onclick={(e) => { e.preventDefault(); removeImage(); }}
              >
                Rimuovi
              </button>
            </div>
          </div>
        {:else}
          <div class="flex flex-col items-center justify-center py-8 text-center">
            <Upload class="h-10 w-10 text-subtle mb-2" />
            <p class="text-sm text-muted">Trascina un'immagine qui o clicca per selezionare</p>
          </div>
        {/if}
      </div>
    </div>

      </div>
    </details>

    {#if errors.submit}
      <p class="text-xs text-accent-strong" role="alert">{errors.submit}</p>
    {/if}

    <div class="flex justify-end gap-2 pt-1">
      <Button type="button" variant="ghost" onclick={() => dispatch('close')}>Annulla</Button>
      <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Salvo…' : product ? 'Salva' : 'Crea prodotto'}</Button>
    </div>
  </form>
</Modal>
