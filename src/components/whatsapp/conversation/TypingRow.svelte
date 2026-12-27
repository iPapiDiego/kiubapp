<script lang="ts">
  interface Props {
    text: string;
    leaving?: boolean;
  }
  let { text, leaving = false }: Props = $props();
</script>

<div class="flex justify-start {leaving ? 'typing-leaving' : ''}">
  <div class="glass-chip inline-flex items-center gap-gutter-sm rounded-full px-gutter-md py-gutter-xs">
    <span class="flex items-center gap-1" aria-hidden="true">
      <span class="typing-dot h-1.5 w-1.5 rounded-full bg-primary"></span>
      <span class="typing-dot h-1.5 w-1.5 rounded-full bg-primary/70"></span>
      <span class="typing-dot h-1.5 w-1.5 rounded-full bg-primary/40"></span>
    </span>
    <span data-private class="font-body text-body-sm text-on-surface-variant">
      {text}
    </span>
  </div>
</div>
