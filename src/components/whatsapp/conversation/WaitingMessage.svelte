<script lang="ts">
  import { WAITING_MESSAGE_TEXT } from '../../../scripts/message-kinds';
  import Icon from '../../ui/Icon.svelte';
</script>

<div class="waiting-text flex min-w-0 items-center gap-gutter-sm px-gutter-xs font-body text-on-surface">
  <Icon name="schedule" class="h-4 w-4 shrink-0 text-on-surface-variant" />
  <span>{WAITING_MESSAGE_TEXT}</span>
</div>

<style>
  .waiting-text {
    font-size: calc(14px * var(--app-text-scale, 1));
    line-height: calc(20px * var(--app-text-scale, 1));
  }
</style>
