<script lang="ts">
  import { ICONS, type IconName } from '../../lib/icons';

  interface Props {
    name: IconName;
    class?: string;
    label?: string;
  }
  let { name, class: className = 'h-4 w-4', label }: Props = $props();
</script>

<span
  class="inline-flex shrink-0 items-center justify-center [&>svg]:h-full [&>svg]:w-full {className}"
  role={label ? 'img' : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : 'true'}
>{@html ICONS[name]}</span>
