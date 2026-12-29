<script lang="ts">
  interface Props {
    text: string | null;
  }
  let { text }: Props = $props();
</script>

<div class="flex w-full justify-center px-gutter-md py-gutter-xs">
  <p
    data-private
    role="note"
    class="max-w-[85%] text-center font-body text-body-sm text-on-surface-variant"
  >{text ?? ''}</p>
</div>
