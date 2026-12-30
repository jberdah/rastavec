<script lang="ts">
  import { copySvg } from '../export'
  import type { Item } from '../engine/types'
  import { t } from '../i18n.svelte'

  let { item }: { item: Item } = $props()
  let status = $state<'idle' | 'copied' | 'failed'>('idle')
  let timer: ReturnType<typeof setTimeout> | undefined
  const id = $derived(item.id)

  // "Copied" is about one image: moving to another one starts afresh.
  $effect(() => {
    void id
    status = 'idle'
    return () => clearTimeout(timer)
  })

  async function copy() {
    clearTimeout(timer)
    const copiedId = id
    let next: 'copied' | 'failed' = 'copied'
    try {
      await copySvg(item)
    } catch {
      next = 'failed'
    }
    if (id !== copiedId) return
    status = next
    timer = setTimeout(() => (status = 'idle'), next === 'copied' ? 2000 : 5000)
  }
</script>

<button type="button" class="btn copy-svg" onclick={copy}>
  <span aria-live="polite">{status === 'copied' ? t('detail.copied') : status === 'failed' ? t('detail.copyFailed') : t('detail.copy')}</span>
</button>

<style>
  .copy-svg { justify-content: center; }
</style>
