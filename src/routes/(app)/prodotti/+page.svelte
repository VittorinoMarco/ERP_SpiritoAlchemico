<script lang="ts">
  import PageHeader from '$lib/components/layout/PageHeader.svelte';
  import Spinner from '$lib/components/ui/Spinner.svelte';
  import { formatEuro } from '$lib/utils/format';
  import { onMount } from 'svelte';
  import { page as route } from '$app/stores';
  import { goto } from '$app/navigation';
  import { pb } from '$lib/pocketbase';
  import Card from '$lib/components/ui/Card.svelte';
  import Button from '$lib/components/ui/Button.svelte';
  import ProductModal from '$lib/components/products/ProductModal.svelte';
  import {
    Search,
    Plus,
    Download,
    ChevronLeft,
    ChevronRight,
    ImageOff
  } from 'lucide-svelte';
  import type { Product, ProductCategory } from '$lib/types/product';
  import { CATEGORY_LABELS, CATEGORY_BADGE_COLORS, CATEGORY_OPTIONS } from '$lib/types/product';

  const CATEGORY_FILTERS: { value: ProductCategory | 'tutti'; label: string }[] = [
    { value: 'tutti', label: 'Tutti' },
    ...CATEGORY_OPTIONS
  ];

  const ITEMS_PER_PAGE = 10;

  let products: Product[] = [];
  let loading = true;
  let search = '';
  let categoryFilter: ProductCategory | 'tutti' = 'tutti';
  let selectedIds = new Set<string>();
  let modalOpen = false;
  let editingProduct: Product | null = null;
  let page = 1;

  $: filteredProducts = products.filter((p) => {
    const matchSearch =
      !search ||
      p.nome?.toLowerCase().includes(search.toLowerCase()) ||
      p.sku?.toLowerCase().includes(search.toLowerCase());
    const matchCategory =
      categoryFilter === 'tutti' || p.categoria === categoryFilter;
    return matchSearch && matchCategory;
  });

  $: totalPages = Math.max(1, Math.ceil(filteredProducts.length / ITEMS_PER_PAGE));
  $: paginatedProducts = filteredProducts.slice(
    (page - 1) * ITEMS_PER_PAGE,
    page * ITEMS_PER_PAGE
  );

  onMount(async () => {
    try {
      const list = await pb.collection('products').getFullList<Product>();
      products = list;
    } catch {
      products = [];
    } finally {
      loading = false;
    }
  });

  $: if (page > totalPages && totalPages > 0) {
    page = totalPages;
  }

  function toggleSelect(id: string) {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selectedIds = next;
  }

  function toggleSelectAll() {
    if (selectedIds.size === paginatedProducts.length) {
      selectedIds = new Set();
    } else {
      selectedIds = new Set(paginatedProducts.map((p) => p.id));
    }
  }

  function openNewModal() {
    editingProduct = null;
    modalOpen = true;
  }

  function openEditModal(p: Product) {
    editingProduct = p;
    modalOpen = true;
  }

  function handleSaved() {
    pb.collection('products')
      .getFullList<Product>()
      .then((list) => {
        products = list;
      });
  }

  function getImageUrl(p: Product): string {
    if (p.immagine) {
      return pb.files.getUrl(p as any, p.immagine, { thumb: '48x48' });
    }
    return '';
  }

  function exportCsv() {
    const headers = [
      'Nome',
      'SKU',
      'Categoria',
      'Prezzo Listino',
      'Prezzo HORECA',
      'Prezzo E-commerce',
      'Volume (ml)',
      'Gradazione',
      'Stato'
    ];
    const rows = filteredProducts.map((p) => [
      p.nome,
      p.sku,
      CATEGORY_LABELS[p.categoria as ProductCategory] ?? p.categoria,
      p.prezzo_listino,
      p.prezzo_horeca,
      p.prezzo_ecommerce,
      p.volume_ml ?? '',
      p.gradazione ?? '',
      p.attivo ? 'Attivo' : 'Disattivo'
    ]);
    const csv = [headers.join(';'), ...rows.map((r) => r.join(';'))].join('\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prodotti_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  // Dal pulsante «+»: apre subito la scheda nuova.
  $: if ($route.url.searchParams.get('azione') === 'nuovo') {
    openNewModal();
    goto('/prodotti', { replaceState: true, noScroll: true, keepFocus: true });
  }
</script>

<div class="space-y-5">
  <PageHeader titolo="Prodotti" sottotitolo="Catalogo, listini per canale e stato di vendita.">
    <Button variant="ghost" size="sm" onclick={exportCsv}>
      <Download class="h-4 w-4" />
      <span class="hidden sm:inline">Export CSV</span>
    </Button>
    <Button size="sm" onclick={openNewModal}>
      <Plus class="h-4 w-4" />
      Nuovo prodotto
    </Button>
  </PageHeader>

  <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
    <div class="chip-row">
      {#each CATEGORY_FILTERS as f}
        <button
          type="button"
          class="chip {f.value === categoryFilter ? 'chip-active' : ''}"
          onclick={() => {
            categoryFilter = f.value as ProductCategory | 'tutti';
            page = 1;
          }}
        >
          {f.label}
        </button>
      {/each}
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <div class="relative flex-1 min-w-[200px] sm:min-w-0 sm:flex-initial">
        <Search
          class="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle"
        />
        <input
          type="text"
          bind:value={search}
          placeholder="Cerca per nome o SKU..."
          class="field w-full"
        />
      </div>
    </div>
  </div>

  <Card className="p-0 md:overflow-hidden max-md:!bg-transparent max-md:!shadow-none">
    {#if loading}
      <Spinner />
    {:else}
      <!-- Desktop table -->
      <div class="table-scroll hidden md:block">
        <table class="w-full">
          <thead>
            <tr class="border-b border-black/5">
              <th class="px-4 py-3 text-left">
                <input
                  type="checkbox"
                  checked={selectedIds.size === paginatedProducts.length && paginatedProducts.length > 0}
                  indeterminate={selectedIds.size > 0 && selectedIds.size < paginatedProducts.length}
                  onchange={toggleSelectAll}
                  class="rounded border-black/20 text-accent-strong focus:ring-accent"
                />
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                Immagine
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                Nome
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                SKU
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                Categoria
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                Prezzo Listino
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                Prezzo HORECA
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                Prezzo E-commerce
              </th>
              <th class="px-4 py-3 text-left text-xs font-medium text-muted">
                Stato
              </th>
            </tr>
          </thead>
          <tbody>
            {#each paginatedProducts as p (p.id)}
              <tr
                class="transition-colors cursor-pointer {selectedIds.has(p.id)
                  ? 'bg-accent-soft'
                  : 'hover:bg-wash'}"
                onclick={() => goto(`/prodotti/${p.id}`)}
                onkeydown={(e) => e.key === 'Enter' && goto(`/prodotti/${p.id}`)}
                role="button"
                tabindex="0"
              >
                <td class="px-4 py-3" onclick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selectedIds.has(p.id)}
                    onchange={() => toggleSelect(p.id)}
                    onclick={(e) => e.stopPropagation()}
                    class="rounded border-black/20 text-accent-strong focus:ring-accent"
                  />
                </td>
                <td class="px-4 py-3">
                  {#if getImageUrl(p)}
                    <img
                      src={getImageUrl(p)}
                      alt=""
                      class="h-12 w-12 rounded-xl object-cover"
                    />
                  {:else}
                    <div
                      class="h-12 w-12 rounded-xl bg-line flex items-center justify-center"
                    >
                      <ImageOff class="h-5 w-5 text-subtle" />
                    </div>
                  {/if}
                </td>
                <td class="px-4 py-3 text-sm font-medium text-ink">
                  {p.nome}
                </td>
                <td class="px-4 py-3 text-sm text-muted">{p.sku}</td>
                <td class="px-4 py-3">
                  <span
                    class="inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium {CATEGORY_BADGE_COLORS[
                      p.categoria as ProductCategory
                    ] ?? 'bg-gray-100 text-gray-800'}"
                  >
                    {CATEGORY_LABELS[p.categoria as ProductCategory] ?? p.categoria}
                  </span>
                </td>
                <td class="px-4 py-3 text-sm text-ink">
                  {formatEuro(p.prezzo_listino)}
                </td>
                <td class="px-4 py-3 text-sm text-ink">
                  {formatEuro(p.prezzo_horeca)}
                </td>
                <td class="px-4 py-3 text-sm text-ink">
                  {formatEuro(p.prezzo_ecommerce)}
                </td>
                <td class="px-4 py-3">
                  <span
                    class="inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium {p.attivo
                      ? 'bg-green-100 text-green-800'
                      : 'bg-gray-100 text-gray-600'}"
                  >
                    {p.attivo ? 'Attivo' : 'Disattivo'}
                  </span>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>

      <!-- Telefono: una scheda per prodotto -->
      <ul class="space-y-2.5 md:hidden">
        {#each paginatedProducts as p (p.id)}
          <li>
            <a href="/prodotti/{p.id}" class="press card flex items-center gap-3 p-3">
              {#if getImageUrl(p)}
                <img src={getImageUrl(p)} alt="" class="h-14 w-14 shrink-0 rounded-[18px] object-cover" />
              {:else}
                <span class="icon-circle !h-14 !w-14 !rounded-[18px]"><ImageOff class="h-5 w-5 text-subtle" /></span>
              {/if}
              <span class="min-w-0 flex-1">
                <span class="block truncate text-sm font-medium">{p.nome}</span>
                <span class="mt-0.5 block truncate text-xs text-subtle">{CATEGORY_LABELS[p.categoria as ProductCategory] ?? p.categoria}{p.attivo ? '' : ', non in vendita'}</span>
                <span class="mt-1 block truncate text-xs text-muted">Bar {formatEuro(p.prezzo_horeca)}, online {formatEuro(p.prezzo_ecommerce)}</span>
              </span>
              <ChevronRight class="h-4 w-4 shrink-0 text-subtle" />
            </a>
          </li>
        {/each}
      </ul>

      {#if filteredProducts.length === 0}
        <div class="py-16 text-center">
          <p class="text-sm text-muted">Nessun prodotto trovato</p>
        </div>
      {:else}
        <div
          class="flex items-center justify-between px-4 py-3 border-t border-black/5"
        >
          <p class="text-sm text-muted">
            {filteredProducts.length} prodotti
          </p>
          <div class="flex items-center gap-2">
            <button
              type="button"
              class="round-btn !h-11 !w-11 text-muted disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              disabled={page <= 1}
              onclick={() => (page = Math.max(1, page - 1))}
            >
              <ChevronLeft class="h-5 w-5" />
            </button>
            <span class="text-sm text-ink">
              Pagina {page} di {totalPages}
            </span>
            <button
              type="button"
              class="round-btn !h-11 !w-11 text-muted disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              disabled={page >= totalPages}
              onclick={() => (page = Math.min(totalPages, page + 1))}
            >
              <ChevronRight class="h-5 w-5" />
            </button>
          </div>
        </div>
      {/if}
    {/if}
  </Card>
</div>

<ProductModal
  open={modalOpen}
  product={editingProduct}
  on:close={() => (modalOpen = false)}
  on:saved={handleSaved}
/>
