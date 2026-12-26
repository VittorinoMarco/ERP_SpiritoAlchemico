<script lang="ts">
  /** Grafichini da tile: sempre su dati veri, mai decorativi a caso. */
  export let type: 'bars' | 'spark' | 'dots' | 'arches' = 'bars';
  export let data: number[] = [];

  $: max = Math.max(1, ...data);
  const W = 62;
  const H = 30;
  $: points = data.map((v, i) => [data.length > 1 ? (i / (data.length - 1)) * (W - 6) + 3 : W / 2, H - 4 - (v / max) * (H - 9)]);
  $: path = points.reduce((d, [x, y], i) => {
    if (!i) return `M${x},${y}`;
    const [px, py] = points[i - 1];
    const mx = (px + x) / 2;
    return `${d} C${mx},${py} ${mx},${y} ${x},${y}`;
  }, '');
  $: dots = Array.from({ length: 12 }, (_, i) => i < (data[0] ?? 0));
  $: peak = data.indexOf(Math.max(...data));
</script>

{#if type === 'bars'}
  <svg viewBox="0 0 {W} {H}" class="h-[30px] w-[62px] shrink-0" aria-hidden="true">
    {#each data.slice(-7) as v, i}
      {@const h = v ? Math.max(5, (v / max) * (H - 4)) : 4}
      <rect x={W - data.slice(-7).length * 8.6 + i * 8.6} y={H - h - 2} width="4.5" height={h} rx="2.25" fill="currentColor" opacity={v ? 1 : 0.22} />
    {/each}
  </svg>
{:else if type === 'spark'}
  <svg viewBox="0 0 {W} {H}" class="h-[30px] w-[62px] shrink-0 overflow-visible" aria-hidden="true">
    <path d={path} fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" opacity="0.5" />
    {#if points[peak]}<circle cx={points[peak][0]} cy={points[peak][1]} r="2.8" fill="currentColor" />{/if}
    {#if points.length}<circle cx={points[points.length - 1][0]} cy={points[points.length - 1][1]} r="2.8" fill="currentColor" />{/if}
  </svg>
{:else if type === 'dots'}
  <svg viewBox="0 0 {W} {H}" class="h-[30px] w-[62px] shrink-0" aria-hidden="true">
    {#each dots as on, i}
      <circle cx={6 + (i % 6) * 10.5} cy={i < 6 ? 11 : 23} r="3" fill="currentColor" opacity={on ? 1 : 0.18} />
    {/each}
  </svg>
{:else}
  <svg viewBox="0 0 {W} {H}" class="h-[30px] w-[62px] shrink-0" aria-hidden="true">
    {#each data.slice(0, 4) as v, i}
      {@const x = W - data.slice(0, 4).length * 15.5 + i * 15.5}
      {@const f = v / max}
      <clipPath id="arch-{i}"><path d="M{x},{H} V9 a6,6 0 0 1 12,0 V{H} z" /></clipPath>
      <rect x={x} y={H - f * (H - 2)} width="12" height={f * (H - 2)} fill="currentColor" clip-path="url(#arch-{i})" />
      <path d="M{x},{H} V9 a6,6 0 0 1 12,0 V{H}" fill="none" stroke="currentColor" stroke-width="1.2" opacity="0.35" />
    {/each}
  </svg>
{/if}
