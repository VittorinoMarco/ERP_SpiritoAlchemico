<script lang="ts">
  import type { SvelteComponent } from 'svelte';
  import { ChevronRight } from 'lucide-svelte';
  import Micro from './Micro.svelte';

  export let label: string;
  export let valore: string;
  export let unit = '';
  export let trend: 'up' | 'down' | 'flat' | null = null;
  export let trendLabel: string | null = null;
  export let icon: typeof SvelteComponent<any> | null = null;
  export let tone: 'default' | 'yellow' | 'orange' | 'dark' | 'blue' = 'default';
  export let href: string | undefined = undefined;
  export let micro: 'bars' | 'spark' | 'dots' | 'arches' | null = null;
  export let data: number[] = [];

  $: warm = tone === 'orange' || tone === 'yellow';
</script>

<svelte:element this={href ? 'a' : 'div'} {href} class="card flex min-w-0 flex-col justify-between gap-4 p-3.5 sm:p-4 {href ? 'press' : ''}">
  <span class="flex items-center gap-2">
    {#if icon}
      <span class="icon-circle !h-10 !w-10 lg:!h-9 lg:!w-9 {warm ? '!text-accent' : ''}">
        <svelte:component this={icon} class="h-[18px] w-[18px]" />
      </span>
    {/if}
    <span class="min-w-0 flex-1 text-[0.8125rem] font-medium leading-tight lg:text-[0.9375rem]">{label}</span>
    {#if href}<ChevronRight class="-mr-1 h-3.5 w-3.5 shrink-0 text-ink/50 lg:hidden" />{/if}
  </span>
  <span class="flex items-end justify-between gap-2">
    <span class="min-w-0">
      <span class="block whitespace-nowrap text-[1.625rem] font-normal leading-none tracking-tight lg:text-[2rem]">
        {valore}{#if unit}<span class="ml-1 text-xs text-subtle">{unit}</span>{/if}
      </span>
      {#if trendLabel}
        <span class="mt-2 block text-[0.6875rem] leading-snug lg:text-xs {trend === 'up' ? 'text-emerald-700' : trend === 'down' ? 'text-accent-strong' : 'text-subtle'}">{trendLabel}</span>
      {/if}
    </span>
    {#if micro}<Micro type={micro} {data} />{/if}
  </span>
</svelte:element>
