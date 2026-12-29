<script lang="ts">
  import type { DocumentKind } from './document-card';

  interface Props {
    kind: DocumentKind;
    initials: string;
    label: string;
    size?: 'sm' | 'md';
  }
  let { kind, initials, label, size = 'md' }: Props = $props();

  const TONE: Record<DocumentKind, string> = {
    pdf: 'tone-pdf',
    word: 'tone-word',
    excel: 'tone-excel',
    powerpoint: 'tone-powerpoint',
    text: 'tone-text',
    compressed: 'tone-compressed',
    other: 'tone-other',
  };
</script>

<span
  class="document-badge relative inline-flex shrink-0 items-center justify-center
    {size === 'sm' ? 'h-10 w-8' : 'h-12 w-10'} {TONE[kind]}"
  role="img"
  aria-label={`Documento ${label}`}
>
  <svg viewBox="0 0 40 48" class="h-full w-full" aria-hidden="true" focusable="false">
    <path
      d="M6 2h19l9 9v33a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"
      fill="currentColor"
      fill-opacity="0.14"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linejoin="round"
    />
    <path d="M25 2v9h9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
    <path d="M10 36h20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"
      stroke-opacity="0.45" />
  </svg>
  <span
    class="siglas pointer-events-none absolute inset-0 flex items-center justify-center pt-2 font-label
      font-bold leading-none"
    aria-hidden="true"
  >{initials}</span>
</span>

<style>
  .document-badge {
    font-variant-numeric: tabular-nums;
  }

  .siglas {
    font-size: clamp(8px, calc(10px * var(--app-text-scale, 1)), 11px);
    letter-spacing: -0.02em;
  }

  .tone-pdf {
    color: var(--color-error);
  }

  .tone-word {
    color: var(--color-read);
  }

  .tone-excel {
    color: var(--color-primary);
  }

  .tone-powerpoint {
    color: var(--color-tertiary);
  }

  .tone-text {
    color: var(--color-on-surface-variant);
  }

  .tone-compressed {
    color: var(--color-secondary);
  }

  .tone-other {
    color: var(--color-on-surface-variant);
  }
</style>
