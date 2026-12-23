<div
  role="status"
  aria-label="Cargando mensajes"
  class="flex flex-col gap-gutter-md py-gutter-sm"
>
  {#each ['w-44', 'w-56', 'w-36', 'w-52', 'w-48'] as width, i (i)}
    <div class="flex {i % 2 === 0 ? 'justify-start' : 'justify-end'}">
      <div
        class="flex {width} max-w-[72%] flex-col gap-gutter-xs rounded-xl border
          border-glass-specular/70 glass-tint [--glass-tint-o:55%] p-gutter-md shadow-sm
          motion-safe:animate-pulse"
      >
        <span class="h-3 w-full rounded-full bg-surface-container-high"></span>
        <span class="h-3 w-2/3 rounded-full glass-tint [--glass-tint-o:70%] [--glass-tint-color:var(--color-surface-container-high)]"></span>
        <span class="mt-1 h-2 w-12 self-end rounded-full glass-tint [--glass-tint-o:60%] [--glass-tint-color:var(--color-surface-container-high)]"></span>
      </div>
    </div>
  {/each}
</div>
