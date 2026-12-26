<script lang="ts">
  type Variant = 'default' | 'accent' | 'dark' | 'yellow' | 'orange' | 'blue' | 'muted';

  export let variant: Variant = 'default';
  export let className = '';
  /** Alias di className (molte pagine usano `class=`). */
  let klass = '';
  export { klass as class };

  // Le pagine passano spesso `p-0` / `!p-0` per le tabelle a filo: qui lo rispettiamo davvero.
  $: flush = /(^|\s)!?p-0(\s|$)/.test(`${className} ${klass}`);

  const variants: Record<Variant, string> = {
    default: 'card',
    accent: 'card !bg-gradient-to-br !from-white !to-accent-soft',
    yellow: 'card !bg-gradient-to-br !from-white !to-accent-soft',
    orange: 'card !bg-gradient-to-br !from-white !to-accent-soft',
    blue: 'hero-mesh',
    dark: 'hero-mesh',
    muted: 'card !bg-white/55'
  };
</script>

<div class={`rounded-[var(--radius-card)] ${flush ? '' : 'p-4 sm:p-5'} ${variants[variant]} ${className} ${klass}`}>
  <slot />
</div>
