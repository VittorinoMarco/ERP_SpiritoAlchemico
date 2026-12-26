<script lang="ts">
  type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
  type Size = 'sm' | 'md';

  export let variant: Variant = 'primary';
  export let size: Size = 'md';
  export let type: 'button' | 'submit' | 'reset' = 'button';
  export let disabled = false;
  export let className = '';
  /** Alias di className (molte pagine usano `class=`). */
  let klass = '';
  export { klass as class };
  /** @type {((e: MouseEvent) => void) | undefined} */
  export let onclick: ((e: MouseEvent) => void) | undefined = undefined;

  const sizeClasses: Record<Size, string> = {
    sm: 'min-h-[42px] px-4 py-2 text-sm',
    md: 'min-h-[48px] px-6 py-2.5 text-sm'
  };

  const variantClasses: Record<Variant, string> = {
    primary: 'bg-navy text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_10px_20px_-12px_rgba(20,18,45,0.7)]',
    secondary: 'bg-white text-ink shadow-[inset_0_0_0_1px_var(--hairline),0_8px_18px_-14px_rgba(30,30,50,0.45)]',
    ghost: 'bg-white/45 text-ink shadow-[inset_0_0_0_1px_var(--hairline)]',
    danger: 'bg-rose-600 text-white hover:bg-rose-700 shadow-sm'
  };
</script>

<button
  {...$$restProps}
  {type}
  {onclick}
  {disabled}
  class={`inline-flex items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap select-none transition-[transform,background-color,color,box-shadow] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.98] ${sizeClasses[size]} ${variantClasses[variant]} ${
    disabled ? 'opacity-50 pointer-events-none' : ''
  } ${className} ${klass}`}
>
  <slot />
</button>
