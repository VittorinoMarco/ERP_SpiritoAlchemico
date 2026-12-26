<script lang="ts">
  import Logo from '$lib/components/layout/Logo.svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/stores';
  import { onMount } from 'svelte';
  import { Eye, EyeOff, Loader2, AlertCircle } from 'lucide-svelte';
  import { pb } from '$lib/pocketbase';
  import { roleOf } from '$lib/stores/auth';

  let email = '';
  let password = '';
  let error = '';
  let loading = false;
  let showPassword = false;
  let ready = false;

  /** Destinazione post-login: accettiamo solo percorsi interni (evita open redirect). */
  function safeNext(): string {
    const n = $page.url.searchParams.get('next') ?? '';
    return n.startsWith('/') && !n.startsWith('//') && !n.startsWith('/login') ? n : '/';
  }

  onMount(() => {
    if (pb.authStore.isValid && roleOf(pb.authStore.model as { role?: string; ruolo?: string })) {
      goto(safeNext(), { replaceState: true });
      return;
    }
    if ($page.url.searchParams.get('error') === 'ruolo') {
      error = 'Il tuo account non ha un ruolo assegnato. Contatta un amministratore.';
    }
    ready = true;
  });

  async function handleSubmit(e: Event) {
    e.preventDefault();
    if (loading) return;
    error = '';
    loading = true;

    try {
      const auth = await pb.collection('users').authWithPassword(email.trim(), password);
      if (!roleOf(auth.record as { role?: string; ruolo?: string })) {
        pb.authStore.clear();
        error = 'Il tuo account non ha un ruolo assegnato. Contatta un amministratore.';
        return;
      }
      // Registro attività: non deve mai bloccare l'accesso
      pb.collection('activity_log')
        .create({
          utente: auth.record?.id,
          azione: 'login',
          collection_rif: 'users',
          record_rif: auth.record?.id ?? '',
          dettagli: JSON.stringify({ messaggio: 'Accesso effettuato' })
        })
        .catch(() => {});
      await goto(safeNext(), { replaceState: true });
    } catch (err) {
      const status = (err as { status?: number })?.status;
      error =
        status === 0
          ? 'Impossibile contattare il server. Controlla la connessione.'
          : 'Email o password non corrette.';
    } finally {
      loading = false;
    }
  }
</script>

<svelte:head>
  <title>Accedi · SpiritoAlchemico ERP</title>
</svelte:head>

<main class="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-3 px-4 py-6">
  <section class="hero-mesh flex min-h-[15rem] flex-col justify-between p-6">
    <span class="glass-dot"><Logo size="h-11 w-11" /></span>
    <div>
      <h1 class="!text-[2rem]">Spirito Alchemico</h1>
      <p class="mt-1 text-sm text-white/85">Ordini, clienti e magazzino.</p>
    </div>
  </section>

    <div class="card p-6 {ready ? '' : 'opacity-0'}">
      <h2 class="text-lg">Accedi</h2>

      <form onsubmit={handleSubmit} class="mt-4 space-y-4" novalidate={false}>
        <div class="space-y-1.5">
          <label for="email" class="block text-sm font-medium text-ink">Email</label>
          <input
            id="email"
            type="email"
            class="field"
            placeholder="nome@azienda.it"
            autocomplete="username"
            inputmode="email"
            autocapitalize="none"
            bind:value={email}
            required
          />
        </div>

        <div class="space-y-1.5">
          <label for="password" class="block text-sm font-medium text-ink">Password</label>
          <div class="relative">
            <input
              id="password"
              type={showPassword ? 'text' : 'password'}
              class="field !pr-12"
              placeholder="••••••••"
              autocomplete="current-password"
              bind:value={password}
              required
            />
            <button
              type="button"
              class="absolute right-1.5 top-1/2 -translate-y-1/2 h-9 w-9 inline-flex items-center justify-center rounded-full text-subtle hover:text-ink hover:bg-black/5"
              onclick={() => (showPassword = !showPassword)}
              aria-label={showPassword ? 'Nascondi password' : 'Mostra password'}
            >
              {#if showPassword}<EyeOff class="h-[18px] w-[18px]" />{:else}<Eye class="h-[18px] w-[18px]" />{/if}
            </button>
          </div>
        </div>

        {#if error}
          <div class="flex items-start gap-2 rounded-2xl bg-accent-soft px-4 py-3 text-sm text-accent-strong" role="alert">
            <AlertCircle class="h-4 w-4 mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        {/if}

        <button
          type="submit"
          class="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-full bg-navy text-white text-[15px] font-medium disabled:opacity-50"
          disabled={loading || !email || !password}
        >
          {#if loading}<Loader2 class="h-4 w-4 animate-spin" /> Accesso in corso…{:else}Accedi{/if}
        </button>
      </form>

      <p class="mt-5 text-xs text-subtle">
        Password dimenticata? Te la reimposta un amministratore.
      </p>
    </div>
</main>
