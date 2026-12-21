<script lang="ts">
  interface Props {
    avatar: string | null;
  }

  let { avatar }: Props = $props();
  let failedSrc = $state<string | null>(null);
</script>

{#if avatar && failedSrc !== avatar}
  <img
    src={avatar}
    alt=""
    class="h-full w-full object-cover"
    onerror={() => {
      failedSrc = avatar;
    }}
  />
{:else}
  <span aria-hidden="true">YO</span>
{/if}
