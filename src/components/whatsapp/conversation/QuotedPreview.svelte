<script lang="ts">
  interface Props {
    senderName: string;
    preview: string;
  }
  let { senderName, preview }: Props = $props();
</script>

<div
  class="flex items-stretch gap-gutter-sm rounded-md border border-glass-specular/70
    glass-tint [--glass-tint-o:55%] px-gutter-sm py-gutter-xs"
>
  <span class="w-1 shrink-0 rounded-full bg-primary"></span>
  <div class="flex min-w-0 flex-col">
    <span class="font-label text-label-sm text-primary">{senderName}</span>
    <span class="truncate font-body text-body-sm text-on-surface-variant">{preview}</span>
  </div>
</div>
