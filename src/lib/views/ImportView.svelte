<script lang="ts">
  import { app, go } from '../store.svelte'
  import { PRESETS, presetById } from '../engine/presets'
  import { addFiles, addGridSheet, addPasted, addSheet, clearItems, filesFromDrop, processAll } from '../pipeline'
  import type { ImageKind } from '../engine/analyze'
  import { kbUnit, kindLabel, num, pct, presetDesc, presetName, size, t } from '../i18n.svelte'
  import { publicAsset } from '../assets'
  import { decodeFile, previewUrlFor } from '../engine/browser-backend'
  import { isTiffBlob } from '../engine/tiff.js'
  import { takesText } from '../clipboard.js'

  let dragging = $state(false)
  let fileInput: HTMLInputElement
  let folderInput: HTMLInputElement
  let sheetInput: HTMLInputElement
  let gridSheetInput: HTMLInputElement
  let sheetInfo = $state<string | null>(null)
  let slicing = $state(false)
  let pasteInfo = $state<string | null>(null)
  let pasteError = $state<string | null>(null)
  const pasteKey = /mac|iphone|ipad/i.test(navigator.platform) ? '⌘' : 'Ctrl'
  // Opened on load only when a budget is already set; afterwards the user folds it, so
  // dragging the slider back to "no size limit" does not collapse it mid-gesture.
  let budgetOpen = $state(app.auto.maxKB > 0)
  let gridFile = $state<File | null>(null)
  let gridPreviewUrl = $state('')
  let gridSize = $state<{ width: number; height: number } | null>(null)
  let gridCellWidth = $state(80)
  let gridCellHeight = $state(110)
  let gridMarginX = $state(0)
  let gridMarginY = $state(0)
  let gridSpacingX = $state(0)
  let gridSpacingY = $state(0)

  const gridColumns = $derived.by(() => {
    if (!gridSize || gridCellWidth < 1 || gridMarginX < 0 || gridSpacingX < 0 || gridMarginX + gridCellWidth > gridSize.width) return 0
    return Math.max(0, Math.floor((gridSize.width - gridMarginX + gridSpacingX) / (gridCellWidth + gridSpacingX)))
  })
  const gridRows = $derived.by(() => {
    if (!gridSize || gridCellHeight < 1 || gridMarginY < 0 || gridSpacingY < 0 || gridMarginY + gridCellHeight > gridSize.height) return 0
    return Math.max(0, Math.floor((gridSize.height - gridMarginY + gridSpacingY) / (gridCellHeight + gridSpacingY)))
  })
  const gridCellCount = $derived(gridColumns * gridRows)
  const gridCells = $derived(Array.from({ length: Math.min(1000, gridCellCount) }, (_, index) => index))

  async function onSheet(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    app.landingHandoffFailed = false
    slicing = true
    sheetInfo = null
    try {
      const r = await addSheet(file)
      sheetInfo = t('sheet.result', r.name, r.count, r.background !== 'transparent' ? r.background : null, r.dropped)
    } catch (err) {
      sheetInfo = t('sheet.error', err instanceof Error ? err.message : String(err))
    } finally {
      slicing = false
    }
  }

  async function onGridSheet(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    app.landingHandoffFailed = false
    if (gridPreviewUrl) URL.revokeObjectURL(gridPreviewUrl)
    gridFile = file
    gridPreviewUrl = URL.createObjectURL(file)
    gridSize = null
    sheetInfo = null
    try {
      if (await isTiffBlob(file)) {
        // Most browsers cannot draw TIFF: decode it and preview a PNG rendering instead.
        const decoded = await decodeFile(file)
        const preview = await previewUrlFor(file, decoded)
        if (gridFile !== file) { if (preview) URL.revokeObjectURL(preview); return }
        if (preview) { URL.revokeObjectURL(gridPreviewUrl); gridPreviewUrl = preview }
        gridSize = { width: decoded.width, height: decoded.height }
      } else {
        const bitmap = await createImageBitmap(file)
        gridSize = { width: bitmap.width, height: bitmap.height }
        bitmap.close()
      }
    } catch (err) {
      sheetInfo = t('sheet.error', err instanceof Error ? err.message : String(err))
      closeGridSheet()
    }
  }

  function closeGridSheet() {
    if (gridPreviewUrl) URL.revokeObjectURL(gridPreviewUrl)
    gridFile = null
    gridPreviewUrl = ''
    gridSize = null
  }

  async function importGridSheet() {
    if (!gridFile || !gridSize || !gridCellCount || gridCellCount > 1000) return
    slicing = true
    try {
      const result = await addGridSheet(gridFile, {
        cellWidth: gridCellWidth, cellHeight: gridCellHeight, marginX: gridMarginX, marginY: gridMarginY,
        spacingX: gridSpacingX, spacingY: gridSpacingY,
      })
      sheetInfo = t('sheet.grid.result', result.name, result.count, result.columns, result.rows, result.empty)
      closeGridSheet()
    } catch (err) {
      sheetInfo = t('sheet.error', err instanceof Error ? err.message : String(err))
    } finally {
      slicing = false
    }
  }

  function pickPreset(id: string) {
    app.presetId = id
    if (id !== 'custom') app.params = { ...presetById(id).params }
  }
  const markCustom = () => (app.presetId = 'custom')

  function clearPasteMessages() {
    pasteInfo = null
    pasteError = null
  }
  async function onPaste(e: ClipboardEvent) {
    if (takesText(e.target) || !e.clipboardData) return
    e.preventDefault()
    clearPasteMessages()
    if (app.running || slicing) { pasteError = t('paste.busy'); return }
    const hadFiles = e.clipboardData.files.length > 0
    app.landingHandoffFailed = false
    try {
      const names = await addPasted(e.clipboardData, t('paste.name'))
      if (names.length) pasteInfo = t('paste.added', names)
      else pasteError = t(hadFiles ? 'paste.unsupported' : 'paste.empty')
    } catch {
      pasteError = t('paste.empty')
    }
  }
  async function onDrop(e: DragEvent) {
    e.preventDefault()
    dragging = false
    clearPasteMessages()
    if (!app.running && !slicing && e.dataTransfer) {
      app.landingHandoffFailed = false
      addFiles(await filesFromDrop(e.dataTransfer))
    }
  }
  function onPick(e: Event) {
    const input = e.currentTarget as HTMLInputElement
    if (input.files) {
      app.landingHandoffFailed = false
      clearPasteMessages()
      addFiles(input.files)
    }
    input.value = ''
  }
  function start() {
    go('lot')
    processAll()
  }
  const total = $derived(app.items.reduce((s, i) => s + i.srcBytes, 0))
  const analysed = $derived(app.items.filter((i) => i.analysis))
  const analysisErrors = $derived(app.items.filter((i) => i.error && !i.analysis))
  const analysisFinished = $derived(analysed.length + analysisErrors.length)
  const kinds = $derived.by(() => {
    const m = new Map<ImageKind, number>()
    for (const i of analysed) m.set(i.analysis!.kind, (m.get(i.analysis!.kind) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  })
  const softCount = $derived(analysed.filter((i) => i.analysis!.alpha === 'soft').length)
  const photoCount = $derived(analysed.filter((i) => i.analysis!.kind === 'photo').length)
</script>

<svelte:window onpaste={onPaste} />

<div class="layout">
  <section class="main">
    <div class="hero-row">
    <div class="hero">
      <span class="mono eyebrow">{t('import.eyebrow')}</span>
      <h1>{t('import.title1')}<br />{t('import.title2')}</h1>
      <p class="muted lead">{t('import.lead')}</p>
    </div>
    <img class="hero-mascot" src={publicAsset('brand/mascot-welcome.webp')} alt="" width="254" height="400" />
    </div>

    {#if app.landingHandoffFailed}
      <div class="handoff-error" role="alert">
        <span>{t('handoff.failure')}</span>
        <button type="button" class="btn" onclick={() => (app.landingHandoffFailed = false)}>{t('handoff.dismiss')}</button>
      </div>
    {/if}

    {#if pasteError}
      <div class="handoff-error" role="alert">
        <span>{pasteError}</span>
        <button type="button" class="btn" onclick={() => (pasteError = null)}>{t('handoff.dismiss')}</button>
      </div>
    {/if}

    <div
      class="drop"
      class:dragging
      role="region"
      aria-label={t('drop.region')}
      ondragover={(e) => { e.preventDefault(); dragging = true }}
      ondragleave={() => (dragging = false)}
      ondrop={onDrop}
    >
      <div class="drop-inner">
        <div class="stack" style="flex: 1 1 320px">
          <h2>{t('drop.title')}</h2>
          <p class="muted">{t('drop.text')}</p>
          <p class="paste-hint">{t('paste.hint')} <kbd>{pasteKey}</kbd> <kbd>V</kbd></p>
          {#if pasteInfo}<span class="small" style="color: var(--accent-text)" role="status">{pasteInfo}</span>{/if}
          <div class="row" style="flex-wrap: wrap">
            <button type="button" class="btn btn-primary" onclick={() => fileInput.click()} disabled={app.running || slicing}>{t('drop.files')}</button>
            <button type="button" class="btn" onclick={() => folderInput.click()} disabled={app.running || slicing}>{t('drop.folder')}</button>
            <button type="button" class="btn" onclick={() => sheetInput.click()} disabled={slicing || app.running} title={t('drop.sheetHint')}>
              {#if slicing}<span class="spinner"></span>{/if}
              {t('drop.sheet')}
            </button>
            <button type="button" class="btn" onclick={() => gridSheetInput.click()} disabled={slicing || app.running} title={t('drop.gridHint')}>
              {t('drop.grid')}
            </button>
            {#if app.items.length}
              <button type="button" class="btn" onclick={() => { clearPasteMessages(); clearItems() }} disabled={app.running || slicing}>{t('drop.clear')}</button>
            {/if}
          </div>
          <input bind:this={fileInput} class="sr-only" type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff" onchange={onPick} tabindex="-1" aria-hidden="true" />
          <input bind:this={folderInput} class="sr-only" type="file" multiple {...{ webkitdirectory: true }} onchange={onPick} tabindex="-1" aria-hidden="true" />
          <input bind:this={sheetInput} class="sr-only" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff" onchange={onSheet} tabindex="-1" aria-hidden="true" />
          <input bind:this={gridSheetInput} class="sr-only" type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/tiff,.png,.jpg,.jpeg,.webp,.gif,.bmp,.tif,.tiff" onchange={onGridSheet} tabindex="-1" aria-hidden="true" />
          {#if sheetInfo}<span class="small" style="color: var(--accent-text)" role="status">{sheetInfo}</span>{/if}
        </div>
        {#if app.items.length}
          <div class="picked">
            <div class="thumbs">
              {#each app.items.slice(0, 12) as it (it.id)}
                <img src={it.srcUrl} alt={it.name} class="checker" />
              {/each}
            </div>
            <span class="mono muted small">{t('drop.count', app.items.length, size(total))}</span>
            {#if analysisFinished < app.items.length}
              <span class="row muted small"><span class="spinner"></span>{t('drop.analysing', analysisFinished, app.items.length)}</span>
            {:else}
              <div class="row" style="flex-wrap: wrap; gap: 6px">
                {#each kinds as [k, n] (k)}<span class="chip chip-ok">{n} × {kindLabel(k)}</span>{/each}
                {#if softCount}<span class="chip chip-warn">{t('drop.soft', softCount)}</span>{/if}
                {#if photoCount}<span class="chip chip-warn">{t('drop.photos', photoCount)}</span>{/if}
              </div>
            {/if}
            {#if analysisErrors.length}
              <div role="alert" class="small">
                <span class="chip chip-warn">{t('drop.analysisErrors', analysisErrors.length)}</span>
                <ul>{#each analysisErrors as it (it.id)}<li>{it.name}: {it.error}</li>{/each}</ul>
              </div>
            {/if}
          </div>
        {/if}
        {#if app.items.length}
          <button type="button" class="btn btn-primary cta" disabled={app.running || slicing} onclick={start}>
            {app.running ? t('cta.running') : t('cta.run', app.items.length)}
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14" /><path d="m13 6 6 6-6 6" /></svg>
          </button>
        {/if}
      </div>
    </div>

    {#if gridFile && gridSize}
      <section class="grid-sheet-panel" aria-labelledby="grid-sheet-title">
        <div class="between">
          <div class="stack" style="gap: 6px">
            <h2 id="grid-sheet-title">{t('sheet.grid.title')}</h2>
            <p class="muted small">{t('sheet.grid.instructions')}</p>
          </div>
          <button type="button" class="btn" onclick={closeGridSheet} disabled={slicing}>{t('sheet.grid.cancel')}</button>
        </div>
        <div class="grid-sheet-layout">
          <div class="grid-preview" style={`aspect-ratio: ${gridSize.width} / ${gridSize.height}`}>
            <img src={gridPreviewUrl} alt={gridFile.name} />
            <svg viewBox={`0 0 ${gridSize.width} ${gridSize.height}`} preserveAspectRatio="none" aria-hidden="true">
              {#each gridCells as index (index)}
                {@const column = index % Math.max(1, gridColumns)}
                {@const row = Math.floor(index / Math.max(1, gridColumns))}
                <rect x={gridMarginX + column * (gridCellWidth + gridSpacingX)} y={gridMarginY + row * (gridCellHeight + gridSpacingY)} width={gridCellWidth} height={gridCellHeight} />
              {/each}
            </svg>
          </div>
          <div class="grid-controls">
            <label><span>{t('sheet.grid.cellWidth')}</span><input type="number" min="1" max={gridSize.width} step="1" bind:value={gridCellWidth} /></label>
            <label><span>{t('sheet.grid.cellHeight')}</span><input type="number" min="1" max={gridSize.height} step="1" bind:value={gridCellHeight} /></label>
            <label><span>{t('sheet.grid.marginX')}</span><input type="number" min="0" max={gridSize.width} step="1" bind:value={gridMarginX} /></label>
            <label><span>{t('sheet.grid.marginY')}</span><input type="number" min="0" max={gridSize.height} step="1" bind:value={gridMarginY} /></label>
            <label><span>{t('sheet.grid.spacingX')}</span><input type="number" min="0" max={gridSize.width} step="1" bind:value={gridSpacingX} /></label>
            <label><span>{t('sheet.grid.spacingY')}</span><input type="number" min="0" max={gridSize.height} step="1" bind:value={gridSpacingY} /></label>
          </div>
        </div>
        <div class="between grid-sheet-footer">
          <span class="mono muted small">{t('sheet.grid.preview', gridColumns, gridRows, gridCellCount)}</span>
          <button type="button" class="btn btn-primary" onclick={importGridSheet} disabled={slicing || !gridCellCount || gridCellCount > 1000}>
            {slicing ? t('cta.running') : t('sheet.grid.apply')}
          </button>
        </div>
      </section>
    {/if}

    <div class="stack">
      <div class="between">
        <h2>{t('presets.title')}</h2>
        <span class="muted small">{t('presets.hint')}</span>
      </div>
      <div class="presets">
        {#each PRESETS as p (p.id)}
          <button type="button" class="preset" aria-pressed={app.presetId === p.id} onclick={() => pickPreset(p.id)}>
            <span class="between" style="width: 100%">
              <span class="row" style="gap: 4px">
                {#each p.swatches as c}<span class="dot" style:background={c}></span>{/each}
              </span>
              {#if p.recommended}<span class="chip chip-accent">{t('presets.validated')}</span>{/if}
            </span>
            <span class="pname">{presetName(p.id)}</span>
            <span class="muted small">{presetDesc(p.id)}</span>
          </button>
        {/each}
      </div>
    </div>
  </section>

  <aside class="side">
    <div class="card field">
      <label class="row" for="experimental-gradients">
        <span>{t('traceEngine.gradientsLabel')}</span>
        <input
          id="experimental-gradients"
          type="checkbox"
          checked={app.traceEngine === 'next-gradients'}
          disabled={app.running || (app.presetId !== 'auto' && app.params.colormode === 'binary')}
          aria-describedby="experimental-gradients-hint"
          onchange={(event) => { app.traceEngine = event.currentTarget.checked ? 'next-gradients' : 'next' }}
        />
      </label>
      <span id="experimental-gradients-hint" class="muted small">{t('traceEngine.gradientsHint')}</span>
    </div>
    <div class="card stack">
      <div class="between" style="flex-wrap: nowrap">
        <div class="stack" style="gap: 4px">
          <h2 class="h3">{t('auto.title')}</h2>
          <span class="muted small">{t('auto.desc')}</span>
        </div>
        <button type="button" class="toggle" aria-label={t('auto.toggle')} aria-pressed={app.auto.enabled} onclick={() => (app.auto.enabled = !app.auto.enabled)}><span></span></button>
      </div>
      <div class="field">
        <label for="thr"><span>{t('auto.threshold')}</span><span class="value accent">{pct(app.auto.threshold, 1)}</span></label>
        <input id="thr" type="range" min="0.5" max="10" step="0.5" bind:value={app.auto.threshold} />
      </div>
      <!-- Optional and off by default: folded unless a budget is set. -->
      <details class="fold budget" bind:open={budgetOpen}>
        <summary><span>{t('auto.maxSize')}</span><span class="value accent">{app.auto.maxKB > 0 ? `${num(app.auto.maxKB)} ${kbUnit()}` : t('auto.noBudget')}</span></summary>
        <div class="fold-body">
          <input id="kb" type="range" min="0" max="3000" step="50" bind:value={app.auto.maxKB} aria-label={t('auto.maxSize')} />
          <span class="mono faint small">{t('auto.score')}</span>
        </div>
      </details>
    </div>

    <!-- Auto recomputes these for each image, so they stay folded until asked for. -->
    <details class="card fold params" open={app.presetId !== 'auto'}>
      <summary>
        <h2 class="h3">{t('params.title')}</h2>
        <span class="mono muted small">{app.presetId === 'auto' ? t('params.autoSummary') : 'VTracer-Next'}</span>
      </summary>
      <div class="stack fold-body">
      {#if app.presetId === 'auto'}
        <span class="small" style="color: var(--accent-text)">{t('params.autoNote')}</span>
      {/if}
      <div class="seg" role="group" aria-label={t('params.colorGroup')}>
        <button type="button" aria-pressed={app.params.colormode === 'color'} onclick={() => { app.params.colormode = 'color'; markCustom() }}>{t('params.color')}</button>
        <button type="button" aria-pressed={app.params.colormode === 'binary'} onclick={() => { app.params.colormode = 'binary'; markCustom() }}>{t('params.binary')}</button>
      </div>
      <div class="field">
        <span class="label">{t('params.clusteringGroup')}</span>
        <div class="seg" role="group" aria-label={t('params.clusteringGroup')}>
          <button type="button" aria-pressed={(app.params.clustering ?? 'color-cluster') === 'color-cluster'} onclick={() => { app.params.clustering = 'color-cluster'; markCustom() }} disabled={app.params.colormode === 'binary'}>{t('params.colorCluster')}</button>
          <button type="button" aria-pressed={app.params.clustering === 'watershed'} onclick={() => { app.params.clustering = 'watershed'; markCustom() }} disabled={app.params.colormode === 'binary'}>{t('params.watershed')}</button>
        </div>
      </div>
      {#if app.params.colormode === 'color' && app.params.clustering === 'watershed'}
        <div class="field">
          <label for="wd"><span>{t('params.watershedDetail')}</span><span class="value">{app.params.watershedDetail ?? 128}</span></label>
          <input id="wd" type="range" min="0" max="255" step="1" value={app.params.watershedDetail ?? 128} oninput={(e) => { app.params.watershedDetail = Number((e.currentTarget as HTMLInputElement).value); markCustom() }} />
          <span class="muted small">{t('params.watershedHint')}</span>
        </div>
      {/if}
      <div class="seg" role="group" aria-label={t('params.curveGroup')}>
        <button type="button" aria-pressed={app.params.mode === 'spline'} onclick={() => { app.params.mode = 'spline'; markCustom() }}>{t('params.spline')}</button>
        <button type="button" aria-pressed={app.params.mode === 'polygon'} onclick={() => { app.params.mode = 'polygon'; markCustom() }}>{t('params.polygon')}</button>
      </div>
      <div class="field">
        <label for="ld"><span>{t('params.layerDifference')}</span><span class="value">{app.params.layerDifference}</span></label>
        <input id="ld" type="range" min="1" max="64" bind:value={app.params.layerDifference} oninput={markCustom} disabled={app.params.colormode === 'binary'} />
      </div>
      <div class="field">
        <label for="cp"><span>{t('params.colorPrecision')}</span><span class="value">{app.params.colorPrecision} / 8</span></label>
        <input id="cp" type="range" min="1" max="8" bind:value={app.params.colorPrecision} oninput={markCustom} disabled={app.params.colormode === 'binary'} />
      </div>
      <div class="field">
        <label for="sp"><span>{t('params.speckle')}</span><span class="value">{app.params.speckle} px</span></label>
        <input id="sp" type="range" min="0" max="32" bind:value={app.params.speckle} oninput={markCustom} />
      </div>
      {#if app.params.colormode === 'binary'}
        <div class="field">
          <label for="af"><span>{t('params.alphaFloor')}</span><span class="value">α &lt; {app.params.alphaFloor}</span></label>
          <input id="af" type="range" min="0" max="64" bind:value={app.params.alphaFloor} oninput={markCustom} />
        </div>
      {/if}
      </div>
    </details>

  </aside>
</div>

<style>
  .handoff-error { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border: 1px solid var(--warn-line); border-radius: 12px; background: var(--warn-bg); color: var(--warn-text); }
  .layout { display: flex; flex-wrap: wrap; gap: 32px; align-items: flex-start; }
  .main { flex: 999 1 620px; min-width: 0; display: flex; flex-direction: column; gap: 32px; }
  .side { flex: 1 1 340px; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
  .hero-row { display: flex; align-items: center; gap: 24px; }
  .hero { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 14px; }
  .hero-mascot { flex: none; width: 200px; height: auto; filter: drop-shadow(0 18px 40px rgba(0, 0, 0, 0.45)); }
  @media (max-width: 760px) { .hero-mascot { display: none; } }
  .eyebrow { font-size: 13px; color: var(--accent-text); letter-spacing: 0.08em; }
  h1 { font-size: clamp(34px, 5vw, 60px); line-height: 1.03; letter-spacing: -0.035em; }
  .lead { max-width: 620px; font-size: 18px; line-height: 1.5; }
  .small { font-size: 13px; }
  .h3 { font-size: 17px; }
  .drop { border-radius: 24px; padding: 2px; background: linear-gradient(135deg, var(--accent) 0%, var(--line-2) 40%, var(--line-2) 70%, var(--brand-gold) 100%); transition: transform 0.15s; }
  .drop.dragging { transform: scale(1.01); background: var(--accent); }
  .drop-inner { border-radius: 22px; background: var(--sunken); padding: 32px; display: flex; flex-wrap: wrap; gap: 28px; align-items: center; }
  .paste-hint { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; font-size: 15px; }
  .paste-hint kbd { padding: 3px 8px; border: 1px solid var(--line-3); border-bottom-width: 2px; border-radius: 6px; background: var(--surface-2); font: 500 12px 'Geist Mono', monospace; }
  /* No keyboard to paste with on a phone or a tablet. */
  @media (hover: none) and (pointer: coarse) { .paste-hint { display: none; } }
  .picked { flex: 1 1 260px; display: flex; flex-direction: column; gap: 10px; }
  .thumbs { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 6px; }
  .thumbs img { width: 100%; aspect-ratio: 1; object-fit: contain; border-radius: 8px; border: 1px solid var(--line-2); }
  .grid-sheet-panel { display: flex; flex-direction: column; gap: 18px; border: 1px solid var(--accent); border-radius: 18px; background: var(--surface); padding: 20px; }
  .grid-sheet-layout { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(260px, 1fr); gap: 20px; align-items: start; }
  .grid-preview { position: relative; width: 100%; overflow: hidden; border-radius: 10px; background: var(--sunken); }
  .grid-preview img, .grid-preview svg { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
  .grid-preview img { object-fit: fill; }
  .grid-preview svg { pointer-events: none; }
  .grid-preview rect { fill: rgba(60, 194, 115, 0.13); stroke: #3cc273; stroke-width: 2; vector-effect: non-scaling-stroke; }
  .grid-controls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .grid-controls label { display: flex; flex-direction: column; gap: 6px; color: var(--muted); font-size: 12px; }
  .grid-controls input { width: 100%; min-height: 40px; padding: 0 9px; color: var(--text); background: var(--surface-2); border: 1px solid var(--line-2); border-radius: 8px; }
  .grid-sheet-footer { gap: 12px; flex-wrap: wrap; }
  @media (max-width: 760px) { .grid-sheet-layout { grid-template-columns: 1fr; } }
  .presets { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
  .preset { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; text-align: left; padding: 18px; min-height: 150px; border-radius: 16px; background: var(--surface); border: 1.5px solid var(--line); }
  .preset[aria-pressed='true'] { background: var(--accent-bg); border-color: var(--accent); box-shadow: 0 0 0 4px var(--accent-glow); }
  .pname { font-size: 16px; font-weight: 600; }
  .dot { width: 14px; height: 14px; border-radius: 50%; border: 1px solid rgba(255, 255, 255, 0.15); }
  .toggle { position: relative; flex: none; width: 52px; height: 30px; border-radius: 999px; border: 0; background: var(--line-3); }
  .toggle span { position: absolute; top: 3px; left: 3px; width: 24px; height: 24px; border-radius: 50%; background: var(--bg); transition: left 0.15s; }
  .toggle[aria-pressed='true'] { background: var(--accent); }
  .toggle[aria-pressed='true'] span { left: 25px; }
  .cta { flex: 1 1 100%; min-height: 56px; border-radius: 16px; font-size: 16px; justify-content: center; }
  .fold > summary { display: flex; align-items: center; justify-content: space-between; gap: 12px; cursor: pointer; list-style: none; }
  .fold > summary::-webkit-details-marker { display: none; }
  .fold > summary::after { content: ''; flex: none; width: 8px; height: 8px; margin-left: 4px; border-right: 2px solid var(--muted); border-bottom: 2px solid var(--muted); transform: rotate(45deg); transition: transform 0.15s; }
  .fold[open] > summary::after { transform: rotate(-135deg); }
  .fold > summary > :first-child { margin-right: auto; }
  .fold-body { display: flex; flex-direction: column; gap: 14px; padding-top: 14px; }
  .budget > summary { font-size: 13px; color: var(--muted); }
  .budget > summary .value { font-family: 'Geist Mono', monospace; }
  .fold > summary > :first-child { white-space: nowrap; }
  /* The current value wraps in a narrow column instead of pushing the arrow out of the card. */
  .fold > summary > :last-child { min-width: 0; text-align: right; text-wrap: balance; }
</style>
