/**
 * Shared view for the desktop slot and single-file snapshots. All selectors
 * and events are scoped to one mount. Only the desktop adapter can call DSH.
 */
function mountRecap(host, payload, desktop) {
  'use strict'
  const symbols = {
    overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
    analysis: 'M4 20V10m8 10V4m8 16v-7',
    replay: 'M20 14a4 4 0 0 1-4 4H9l-5 3v-5a4 4 0 0 1-2-3V7a4 4 0 0 1 4-4h11a4 4 0 0 1 4 4v7z M7 8.5h9 M7 12.5h6',
    moon: 'M20.8 14A9 9 0 0 1 10 3.2 9 9 0 1 0 20.8 14Z',
    sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5 M16.5 12a4.5 4.5 0 1 1-9 0 4.5 4.5 0 1 1 9 0',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    down: 'm6 9 6 6 6-6',
    right: 'm9 6 6 6-6 6',
    left: 'm15 6-6 6 6 6',
    go: 'M4 12h16m-6-6 6 6-6 6',
    upRight: 'M6 18 18 6 M6 6h12v12',
    back: 'M20 12H4m6-6-6 6 6 6',
    calendar: 'M4 5h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM7 3v4m10-4v4M3 10h18',
    ok: 'M20.5 11a8.6 8.6 0 1 1-6.6-7.4M8 11l3 3 9-9',
    tick: 'm5 12 4 4L19 6',
    flag: 'M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0',
    clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6.5V12l4 2.5',
    tool: 'm10 5 9 9-4 4L6 9 4 8l-1-4 1-1 4 1z M14 7l4-4 3 3-4 4M9 14l-6 6 1 1 6-6',
    doc: 'M6 3h8l5 5v13H5V3h1m8 0v6h5M8 13h8M8 17h6',
    token: 'm12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
    alert: 'M12 3 2 20h20ZM12 9v4m0 3v.4',
    info: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.3',
    spark: 'M2 13h5l3-9 4 15 3-10 2 4h3',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6',
    close: 'M6 6l12 12M6 18 18 6',
    code: 'm7 7-5 5 5 5m10-10 5 5-5 5M14 3l-4 18',
    copy: 'M9 9h12v12H9z M15 6V3H3v12h3',
    person: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 7 0 1 1 16 0',
    folder: 'M3 5h6l2 3h10v12H3Z',
    sort: 'm3 8 4-4 4 4M7 4v16m14-4-4 4-4-4m4 4V4',
    list: 'M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1',
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  /** Inline tokens → HTML. Everything non-markup is escaped here. */
  function inlineToHtml(tokens) {
    return (tokens ?? [])
      .map((token) => {
        switch (token.type) {
          case 'strong':
            return `<strong>${escapeHtml(token.value)}</strong>`
          case 'em':
            return `<em>${escapeHtml(token.value)}</em>`
          case 'code':
            return `<code>${escapeHtml(token.value)}</code>`
          case 'link': {
            // Only http(s) is turned into a link: a session log can contain any
            // scheme, and `javascript:` in a shared page is not a message.
            if (!/^https?:\/\//i.test(token.href ?? '')) return escapeHtml(token.value)
            return `<a href="${escapeHtml(token.href)}" rel="noreferrer noopener" target="_blank">${escapeHtml(
              token.value,
            )}</a>`
          }
          default:
            return escapeHtml(token.value)
        }
      })
      .join('')
  }

  /** Render a dedicated Mermaid chart block container. */
  function renderMermaidBlock(block, labels) {
    const l = labels
    const isEn = payload.lang === 'en'
    const codeLabel = l.mermaidCode || (isEn ? 'View source' : '查看源码')
    const chartLabel = l.mermaidChart || (isEn ? 'View chart' : '查看图表')
    const zoomLabel = l.mermaidZoom || (isEn ? 'Zoom' : '放大')
    const downloadLabel = l.mermaidDownload || (isEn ? 'Download image' : '下载图片')
    return [
      '<div class="mermaid-block" data-view="chart" data-rendered="false">',
      '  <div class="mermaid-toolbar">',
      '    <span class="mermaid-tag">Mermaid</span>',
      '    <div class="mermaid-actions">',
      `      <button type="button" class="mermaid-btn mermaid-zoom-btn" style="display:none;" title="${escapeHtml(
        zoomLabel,
      )}">${escapeHtml(zoomLabel)}</button>`,
      `      <button type="button" class="mermaid-btn mermaid-download-btn" style="display:none;" title="${escapeHtml(
        downloadLabel,
      )}">${escapeHtml(downloadLabel)}</button>`,
      `      <button type="button" class="mermaid-btn mermaid-toggle-btn" style="display:none;" data-label-code="${escapeHtml(
        codeLabel,
      )}" data-label-chart="${escapeHtml(chartLabel)}" title="${escapeHtml(codeLabel)}">`,
      `        <span class="mermaid-btn-text">${escapeHtml(codeLabel)}</span>`,
      '      </button>',
      '    </div>',
      '  </div>',
      '  <div class="mermaid-chart" style="display:none;"></div>',
      `  <pre class="mermaid-code"><code class="lang-mermaid">${escapeHtml(block.value)}</code></pre>`,
      '</div>',
    ].join('\n')
  }

  /** Block tokens → HTML. */
  function blocksToHtml(blocks, labels) {
    const parts = []
    for (const block of blocks ?? []) {
      switch (block.type) {
        case 'h':
          parts.push(`<h${block.level + 1}>${inlineToHtml(block.inline)}</h${block.level + 1}>`)
          break
        case 'code': {
          const isMermaid = block.isMermaid
          if (isMermaid) {
            parts.push(renderMermaidBlock(block, labels))
          } else {
            parts.push(
              `<pre><code${block.lang ? ` class="lang-${escapeHtml(block.lang)}"` : ''}>${escapeHtml(
                block.value,
              )}</code></pre>`,
            )
          }
          break
        }
        case 'quote':
          parts.push(`<blockquote>${inlineToHtml(block.inline)}</blockquote>`)
          break
        case 'hr':
          parts.push('<hr>')
          break
        case 'ul':
          parts.push(`<ul>${block.items.map((item) => `<li>${inlineToHtml(item)}</li>`).join('')}</ul>`)
          break
        case 'ol':
          parts.push(`<ol>${block.items.map((item) => `<li>${inlineToHtml(item)}</li>`).join('')}</ol>`)
          break
        case 'table':
          parts.push(
            `<div class="tw"><table><thead><tr>${block.head
              .map((cell) => `<th>${inlineToHtml(cell)}</th>`)
              .join('')}</tr></thead><tbody>${block.rows
              .map((row) => `<tr>${row.map((cell) => `<td>${inlineToHtml(cell)}</td>`).join('')}</tr>`)
              .join('')}</tbody></table></div>`,
          )
          break
        default:
          parts.push(`<p>${inlineToHtml(block.inline)}</p>`)
          break
      }
    }
    return parts.join('\n')
  }

  /**
   * A one-line preview of a folded message.
   *
   * The first line of a relayed message is its envelope — "Team message from
   * legal-audit:" or "Background subagent … finished" — which says who sent it and
   * nothing about what it says. Skipping those lines is the difference between a
   * folded row that invites a click and one that reads as pure noise.
   */
  const ENVELOPE = /^(Team message from .+?:|Background subagent \S+ finished.*|Its closing message:|【.*】$)/i

  function previewText(blocks) {
    const lines = blocksToText(blocks)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    for (const line of lines) {
      const bare = line.replace(/<[^>]+>/g, '').trim()
      if (!bare || ENVELOPE.test(bare)) continue
      return bare
    }
    return lines[0] ?? ''
  }

  /** Block tokens → plain text, for a one-line preview of a folded message. */
  function blocksToText(blocks) {
    const parts = []
    for (const block of blocks ?? []) {
      if (block.type === 'code') parts.push(block.value)
      else if (block.type === 'table') {
        for (const row of block.rows ?? [])
          parts.push(row.map((cells) => cells.map((t) => t.value).join('')).join(' '))
      } else if (block.items) {
        for (const item of block.items) parts.push(item.map((token) => token.value ?? '').join(''))
      } else if (block.inline) {
        parts.push(block.inline.map((token) => token.value ?? '').join(''))
      }
    }
    return parts.join('\n').trim()
  }

  async function getMermaid() {
    if (window.mermaid) return window.mermaid
    const CDNS = [
      'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs',
      'https://unpkg.com/mermaid@11/dist/mermaid.esm.min.mjs',
    ]
    for (const url of CDNS) {
      try {
        const mod = await Promise.race([
          import(/* webpackIgnore: true */ url),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000)),
        ])
        const m = mod && mod.default ? mod.default : mod
        if (m && typeof m.render === 'function') return m
      } catch (e) {}
    }
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 5000)
      const s = document.createElement('script')
      s.src = 'https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.min.js'
      s.onload = () => {
        clearTimeout(timer)
        if (window.mermaid) resolve(window.mermaid)
        else reject(new Error('Mermaid not found'))
      }
      s.onerror = () => {
        clearTimeout(timer)
        reject(new Error('Failed to load Mermaid'))
      }
      document.head.appendChild(s)
    })
  }

  let modalState = {
    active: false,
    scale: 1,
    fitScale: 1,
    x: 0,
    y: 0,
    origWidth: 0,
    origHeight: 0,
    isDragging: false,
    dragStartX: 0,
    dragStartY: 0,
    startPosX: 0,
    startPosY: 0,
    canvasEl: null,
    bodyEl: null,
    scaleEl: null,
  }

  function updateTransform() {
    if (!modalState.canvasEl) return
    modalState.canvasEl.style.transform =
      'translate3d(' + modalState.x + 'px, ' + modalState.y + 'px, 0) scale(' + modalState.scale + ')'
    if (modalState.scaleEl) modalState.scaleEl.textContent = Math.round(modalState.scale * 100) + '%'
  }

  function zoomTo(newScale, anchorX, anchorY) {
    if (!modalState.bodyEl) return
    newScale = Math.min(5.0, Math.max(0.2, newScale))
    if (Math.abs(newScale - modalState.scale) < 0.0001) return
    const vw = modalState.bodyEl.clientWidth || window.innerWidth * 0.96
    const vh = modalState.bodyEl.clientHeight || window.innerHeight * 0.94
    const ax = anchorX !== undefined ? anchorX : vw / 2
    const ay = anchorY !== undefined ? anchorY : vh / 2
    const ratio = newScale / modalState.scale
    modalState.x = ax - (ax - modalState.x) * ratio
    modalState.y = ay - (ay - modalState.y) * ratio
    modalState.scale = newScale
    updateTransform()
  }

  function resetZoom(fitOnly) {
    if (!modalState.bodyEl || !modalState.origWidth || !modalState.origHeight) return
    const vw = modalState.bodyEl.clientWidth || window.innerWidth * 0.96
    const vh = modalState.bodyEl.clientHeight || window.innerHeight * 0.94
    const fitW = Math.max(10, vw - 48)
    const fitH = Math.max(10, vh - 48)
    let fitScale = Math.min(fitW / modalState.origWidth, fitH / modalState.origHeight)
    if (!Number.isFinite(fitScale) || fitScale <= 0) fitScale = 1
    modalState.fitScale = Math.min(3.0, Math.max(0.2, fitScale))
    const targetScale = fitOnly
      ? modalState.fitScale
      : modalState.fitScale < 0.55
        ? Math.min(1.0, Math.max(modalState.fitScale, 0.7))
        : modalState.fitScale
    modalState.scale = targetScale
    modalState.x = (vw - modalState.origWidth * targetScale) / 2
    modalState.y = Math.max(20, (vh - modalState.origHeight * targetScale) / 2)
    updateTransform()
  }

  function setActualSize() {
    if (!modalState.bodyEl || !modalState.origWidth || !modalState.origHeight) return
    const vw = modalState.bodyEl.clientWidth || window.innerWidth * 0.96
    const vh = modalState.bodyEl.clientHeight || window.innerHeight * 0.94
    modalState.scale = 1.0
    modalState.x = (vw - modalState.origWidth) / 2
    modalState.y = Math.max(20, (vh - modalState.origHeight) / 2)
    updateTransform()
  }

  function initModal() {
    const modalEl = $('#mermaid-modal')
    if (!modalEl || modalEl._hasModalListener) return modalEl
    modalEl._hasModalListener = true
    const bodyEl = modalEl.querySelector('.mermaid-modal-body')

    modalEl.addEventListener('click', (e) => {
      if (e.target.closest('.mermaid-modal-close, [data-action="close"]') || e.target === modalEl) {
        closeModal()
        return
      }
      const actionBtn = e.target.closest('.mermaid-modal-btn[data-action]')
      if (!actionBtn) return
      const action = actionBtn.getAttribute('data-action')
      if (action === 'zoom-in') zoomTo(modalState.scale * 1.25)
      else if (action === 'zoom-out') zoomTo(modalState.scale / 1.25)
      else if (action === 'zoom-actual') setActualSize()
      else if (action === 'zoom-reset') resetZoom(true)
    })

    if (bodyEl) {
      bodyEl.addEventListener(
        'wheel',
        (e) => {
          e.preventDefault()
          const rect = bodyEl.getBoundingClientRect()
          zoomTo(modalState.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX - rect.left, e.clientY - rect.top)
        },
        { passive: false },
      )
      bodyEl.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return
        modalState.isDragging = true
        modalState.dragStartX = e.clientX
        modalState.dragStartY = e.clientY
        modalState.startPosX = modalState.x
        modalState.startPosY = modalState.y
        bodyEl.classList.add('panning')
        e.preventDefault()
      })
      bodyEl.addEventListener('dblclick', (e) => {
        const rect = bodyEl.getBoundingClientRect()
        const mx = e.clientX - rect.left
        const my = e.clientY - rect.top
        zoomTo(
          modalState.scale > modalState.fitScale * 1.3 ? modalState.fitScale : Math.max(1.0, modalState.fitScale * 2),
          mx,
          my,
        )
      })
    }

    listen(window, 'mousemove', (e) => {
      if (!modalState.isDragging) return
      modalState.x = modalState.startPosX + (e.clientX - modalState.dragStartX)
      modalState.y = modalState.startPosY + (e.clientY - modalState.dragStartY)
      updateTransform()
    })
    listen(window, 'mouseup', () => {
      if (!modalState.isDragging) return
      modalState.isDragging = false
      if (modalState.bodyEl) modalState.bodyEl.classList.remove('panning')
    })
    listen(document, 'keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'Esc') closeModal()
    })
    return modalEl
  }

  function openModal(svg) {
    if (!svg) return
    const modal = initModal()
    if (!modal) return
    const body = modal.querySelector('.mermaid-modal-body')
    const scaleEl = modal.querySelector('.mermaid-modal-scale')
    if (!body) return
    body.innerHTML = ''

    const canvasEl = document.createElement('div')
    canvasEl.className = 'mermaid-modal-canvas'
    const clone = svg.cloneNode(true)
    clone.removeAttribute('id')
    if (clone.style) {
      clone.style.removeProperty('max-width')
      clone.style.removeProperty('max-height')
      clone.style.removeProperty('width')
      clone.style.removeProperty('height')
    }

    let origWidth = 0
    let origHeight = 0
    if (clone.viewBox && clone.viewBox.baseVal && clone.viewBox.baseVal.width > 0) {
      origWidth = clone.viewBox.baseVal.width
      origHeight = clone.viewBox.baseVal.height
    } else {
      const vbAttr = clone.getAttribute('viewBox')
      if (vbAttr) {
        const parts = vbAttr
          .trim()
          .split(/[\s,]+/)
          .map(Number)
        if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
          origWidth = parts[2]
          origHeight = parts[3]
        }
      }
    }
    if (!origWidth || !origHeight) {
      try {
        const bbox = svg.getBBox ? svg.getBBox() : null
        if (bbox && bbox.width > 0 && bbox.height > 0) {
          origWidth = bbox.width
          origHeight = bbox.height
        }
      } catch (e) {}
    }
    if (!origWidth || !origHeight) {
      const rect = svg.getBoundingClientRect()
      origWidth = rect.width || 800
      origHeight = rect.height || 600
    }

    clone.setAttribute('width', String(origWidth))
    clone.setAttribute('height', String(origHeight))
    clone.style.width = origWidth + 'px'
    clone.style.height = origHeight + 'px'
    canvasEl.appendChild(clone)
    body.appendChild(canvasEl)

    modalState.canvasEl = canvasEl
    modalState.bodyEl = body
    modalState.scaleEl = scaleEl
    modalState.origWidth = origWidth
    modalState.origHeight = origHeight
    modalState.active = true

    modal.classList.add('active')
    modal.style.display = 'flex'
    modal.setAttribute('aria-hidden', 'false')
    requestAnimationFrame(() => resetZoom(false))
  }

  function closeModal() {
    const modal = $('#mermaid-modal')
    if (!modal) return
    modal.classList.remove('active')
    modal.style.display = 'none'
    modal.setAttribute('aria-hidden', 'true')
    const body = modal.querySelector('.mermaid-modal-body')
    if (body) {
      body.innerHTML = ''
      body.classList.remove('panning')
    }
    modalState.active = false
    modalState.isDragging = false
    modalState.canvasEl = null
  }

  function downloadSvg(chartEl) {
    const svg = chartEl ? chartEl.querySelector('svg') : null
    if (!svg) return
    let svgSource = svg.outerHTML
    if (!svgSource && typeof XMLSerializer !== 'undefined') {
      svgSource = new XMLSerializer().serializeToString(svg)
    }
    if (!svgSource) return
    if (!svgSource.match(/^<svg[^>]+xmlns="http:\/\/www\.w3\.org\/2000\/svg"/)) {
      svgSource = svgSource.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"')
    }
    if (!svgSource.match(/^<svg[^>]+"http:\/\/www\.w3\.org\/1999\/xlink"/)) {
      svgSource = svgSource.replace(/^<svg/, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"')
    }
    const blob = new Blob(['<?xml version="1.0" standalone="no"?>\r\n', svgSource], {
      type: 'image/svg+xml;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'mermaid-diagram-' + Date.now() + '.svg'
    document.body.appendChild(a)
    a.click()
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a)
      URL.revokeObjectURL(url)
    }, 100)
  }

  let renderSeq = 0
  async function renderDiagram(block, mermaid) {
    const codeEl = block.querySelector('.mermaid-code code')
    if (!codeEl) return
    if (!block._mermaidCode) block._mermaidCode = codeEl.textContent
    const rawCode = block._mermaidCode
    const chartEl = block.querySelector('.mermaid-chart')
    const toggleBtn = block.querySelector('.mermaid-toggle-btn')
    const zoomBtn = block.querySelector('.mermaid-zoom-btn')
    const downloadBtn = block.querySelector('.mermaid-download-btn')
    const btnText = toggleBtn ? toggleBtn.querySelector('.mermaid-btn-text') : null

    if (toggleBtn && !toggleBtn._hasToggleListener) {
      toggleBtn._hasToggleListener = true
      toggleBtn.addEventListener('click', () => {
        const isChart = block.getAttribute('data-view') !== 'code'
        block.setAttribute('data-view', isChart ? 'code' : 'chart')
        chartEl.style.display = isChart ? 'none' : ''
        codeEl.parentElement.style.display = isChart ? '' : 'none'
        if (zoomBtn) zoomBtn.style.display = isChart ? 'none' : ''
        if (downloadBtn) downloadBtn.style.display = isChart ? 'none' : ''
        if (btnText)
          btnText.textContent = isChart
            ? toggleBtn.getAttribute('data-label-chart') || chartLabels.chart
            : toggleBtn.getAttribute('data-label-code') || chartLabels.code
      })
    }
    if (zoomBtn && !zoomBtn._hasZoomListener) {
      zoomBtn._hasZoomListener = true
      zoomBtn.addEventListener('click', () => {
        const svg = chartEl.querySelector('svg')
        if (svg) openModal(svg)
      })
    }
    if (downloadBtn && !downloadBtn._hasDownloadListener) {
      downloadBtn._hasDownloadListener = true
      downloadBtn.addEventListener('click', () => downloadSvg(chartEl))
    }

    const id = 'dsh-mermaid-' + ++renderSeq + '-' + Math.random().toString(36).slice(2, 7)
    try {
      const { svg } = await mermaid.render(id, rawCode)
      chartEl.innerHTML = svg
      block.setAttribute('data-rendered', 'true')
      const prevErr = block.querySelector('.mermaid-error')
      if (prevErr) prevErr.remove()
      const currentView = block.getAttribute('data-view') || 'chart'
      const showChart = currentView === 'chart'
      chartEl.style.display = showChart ? '' : 'none'
      codeEl.parentElement.style.display = showChart ? 'none' : ''
      if (btnText && toggleBtn)
        btnText.textContent = showChart
          ? toggleBtn.getAttribute('data-label-code') || chartLabels.code
          : toggleBtn.getAttribute('data-label-chart') || chartLabels.chart
      if (zoomBtn) zoomBtn.style.display = showChart ? '' : 'none'
      if (downloadBtn) downloadBtn.style.display = showChart ? '' : 'none'
      if (toggleBtn) toggleBtn.style.display = ''
    } catch (err) {
      const tmp = document.getElementById('d' + id)
      if (tmp) tmp.remove()
      block.setAttribute('data-rendered', 'error')
      chartEl.style.display = 'none'
      codeEl.parentElement.style.display = ''
      if (toggleBtn) toggleBtn.style.display = 'none'
      if (zoomBtn) zoomBtn.style.display = 'none'
      if (downloadBtn) downloadBtn.style.display = 'none'
      if (!block.querySelector('.mermaid-error')) {
        const errBox = document.createElement('div')
        errBox.className = 'mermaid-error'
        errBox.textContent = chartLabels.error + (err && err.message ? ': ' + err.message : '')
        block.insertBefore(errBox, codeEl.parentElement)
      }
    }
  }

  function initMermaid(mermaid, dark) {
    mermaid.initialize({
      startOnLoad: false,
      theme: dark ? 'dark' : 'default',
      securityLevel: 'strict',
      fontFamily:
        '-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif',
    })
  }

  function listen(target, event, handler) {
    target.addEventListener(event, handler, { signal: cleanup.signal })
  }
  let diagrams
  async function renderCharts() {
    const blocks = root.querySelectorAll('.mermaid-block')
    if (!blocks.length) return
    try {
      diagrams ??= getMermaid()
      const lib = await diagrams
      if (cleanup.signal.aborted) return
      initModal()
      initMermaid(lib, root.dataset.tone === 'dark')
      for (const block of blocks) if (block.isConnected) await renderDiagram(block, lib)
    } catch {
      /* Offline readers keep the original fenced source. */
    }
  }

  const { analysis: a, messages: labels } = payload,
    s = a.session,
    cap = a.capabilities,
    calls = cap.calls,
    counts = cap.counts
  const t = (zh, en) => (payload.lang === 'en' ? en : zh)
  const chartLabels = {
    ZoomOut: t('缩小', 'Zoom out'),
    ZoomIn: t('放大', 'Zoom in'),
    ZoomActual: t('原图大小', 'Actual size'),
    ZoomReset: t('自适应', 'Fit'),
    Close: t('关闭', 'Close'),
    error: t('图表渲染失败', 'Chart unavailable'),
    code: t('查看源码', 'Source'),
    chart: t('查看图表', 'Chart'),
  }
  const original = desktop ? null : '<!DOCTYPE html>\n' + document.documentElement.outerHTML
  const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' })
  const root = document.createElement('div')
  root.className = 'local'
  const styles = document.createElement('style')
  styles.textContent = String.raw`.local{
  --paper:var(--background,#f4f6f8);--sheet:var(--card,#fff);--soft:var(--secondary,#f2f5f7);--ink:var(--foreground,#15242e);--mid:var(--muted-foreground,#566774);--line:var(--border,#dfe6e9);--hair:color-mix(in srgb,var(--line) 74%,transparent);
  --jade:#007b70;--teal:#0d9a88;--steel:#587ec9;--orange:#95540d;--red:#b73f40;--violet:#8d70c4;--amber:#d79539;--slate:#6b9fac;--pale:color-mix(in srgb,var(--teal) 8%,var(--sheet));--warn:color-mix(in srgb,var(--amber) 12%,var(--sheet));--err:color-mix(in srgb,var(--red) 8%,var(--sheet));--highlight:color-mix(in srgb,var(--line) 38%,var(--sheet));
  --sans:var(--font-sans,Inter,"Segoe UI","PingFang SC","Microsoft YaHei UI","Microsoft YaHei",sans-serif);--mono:var(--font-mono,"Cascadia Mono",Consolas,"Liberation Mono",monospace);
  --curve:var(--radius,15px);--cap:1184px;--space:20px;--stick:72px;--shadow:0 1px 2px #14243405,0 4px 12px #14243403;
}
.local[data-tone=dark]{color-scheme:dark;--paper:#0d1014;--sheet:#161b21;--soft:#202830;--ink:#edf2f6;--mid:#a4b3c0;--line:#2e3942;--jade:#59dbc6;--teal:#31c6ac;--steel:#7199e6;--orange:#f4b45f;--red:#ff8882;--violet:#ad8ae7;--slate:#73adba;--amber:#e3aa50;--shadow:none}
.local[data-tone=light]{color-scheme:light;--paper:#f3f6f8;--sheet:#fff;--soft:#f0f4f6;--ink:#172630;--mid:#526574;--line:#dbe3e8}
*{box-sizing:border-box}
.local{margin:0;font:14px/1.6 var(--sans);color:var(--ink);-webkit-font-smoothing:antialiased;font-variant-numeric:tabular-nums}

button,select,input{color:inherit;font:inherit}button,select{cursor:pointer}button{display:inline-flex;justify-content:center;align-items:center;gap:7px;border:0;padding:0;background:none;text-align:inherit;line-height:1.5;transition:color .14s,background-color .14s,border-color .14s}
button:disabled{opacity:.4;cursor:default}
button:focus-visible,select:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid var(--teal);outline-offset:3px}
button:not(:disabled):hover{color:var(--jade)}
button:active:not(:disabled){transform:translateY(1px)}
button svg, .ic{width:17px;height:17px;flex:none;vertical-align:-3px;stroke-width:1.7;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;fill:none}
h1,h2,h3,p,ul,ol,pre,figure{margin:0;padding:0}h1,h2,h3{line-height:1.4;font-weight:650;letter-spacing:-.018em}h1{font-size:clamp(23px,2.3cqw,31px)}h2{font-size:17px}h3{font-size:15px}small,.minor{color:var(--mid);font-size:12px}b,strong{font-weight:650}
[hidden]{display:none!important}.wrap{width:min(var(--cap),100%);margin-inline:auto;min-width:0}.local .wrap{width:min(var(--cap),calc(100% - 72px))}
header{position:sticky;top:0;z-index:20;background:var(--sheet);border-bottom:1px solid var(--line)}
.bar,.flex,.line,.tools,.brand,.nav,.meta,.tabs,.hgroup,.badge,.link,.label,.pagination,.foot,.trail{display:flex;align-items:center}.line,.bar,.foot,.pagination{justify-content:space-between;gap:12px}.tools,.hgroup,.meta{gap:10px}.bar{min-height:62px;display:grid;grid-template-columns:1fr auto 1fr;gap:18px}
.brand{font-weight:640;font-size:16px;gap:9px;white-space:nowrap}.brand strong{font:700 17px/1.2 var(--sans);letter-spacing:-.04em}.brand .slash{color:var(--mid);font-weight:400;opacity:.5;margin-inline:1px}
.mark{display:grid;place-items:center;width:30px;height:30px;border-radius:9px;background:#0b756c;color:white}
.mark svg{width:22px;height:22px;fill:none;stroke:currentColor;stroke-linecap:round;stroke-linejoin:round;stroke-width:2}
.nav{align-self:stretch;gap:28px}.nav button{position:relative;min-height:47px;height:100%;padding:0 7px;color:var(--mid);font-weight:550;font-size:14px;white-space:nowrap}.nav button.active{color:var(--jade);font-weight:680}.nav button.active:after{position:absolute;bottom:-1px;left:5px;right:5px;height:3px;background:var(--teal);border-radius:3px 3px 0 0;content:""}
.tools{justify-self:end;gap:10px;position:relative}.icon,.btn,.primary{border-radius:9px;font-weight:560;min-height:36px;padding:7px 13px;font-size:13px;white-space:nowrap}
.icon{width:36px;padding:0;color:var(--mid)}.icon:hover,.btn:hover,.tag:hover,.switch button:hover{background:var(--soft)}.icon svg{width:19px;height:19px}.btn{border:1px solid var(--line);background:var(--sheet)}.primary{background:var(--jade);color:var(--sheet)}.primary:not(:disabled):hover{background:color-mix(in srgb,var(--jade) 88%,var(--ink));color:var(--sheet)}
.link{display:inline-flex;color:var(--jade);font-size:13px;font-weight:560;gap:4px;white-space:nowrap}.link:hover{text-decoration:underline;text-underline-offset:4px}.link svg,.tag svg,.tiny svg{width:14px;height:14px}
.popover{position:absolute;right:0;top:calc(100% + 9px);background:var(--sheet);border:1px solid var(--line);padding:6px;width:215px;z-index:23;box-shadow:0 10px 36px #0002;border-radius:13px}.popover button{padding:10px 12px;border-radius:7px;width:100%;justify-content:flex-start;gap:10px}.popover button:hover{background:var(--soft)}
#app{padding-block:26px 12px}
.heading{margin-bottom:21px}.heading .hgroup{gap:13px;flex-wrap:wrap}.meta{margin-top:7px;flex-wrap:wrap;color:var(--mid);font-size:13px;gap:6px 12px}.meta span{display:inline-flex;align-items:center;gap:6px}.meta svg{width:15px;height:15px}.sep{width:1px;background:var(--line);height:13px}.badge,.tag{display:inline-flex;font-size:12px;font-weight:550;white-space:nowrap;line-height:1.5}.badge{gap:6px;border-radius:7px;padding:4px 9px;background:var(--warn);color:var(--orange)}.badge:before,.dot{display:inline-block;content:"";background:currentColor;width:6px;height:6px;border-radius:50%;flex:none}
.note{color:var(--mid);font-size:12px}.note svg{width:15px;height:15px}
.box{min-width:0;background:var(--sheet);border-radius:var(--curve);border:1px solid var(--line);box-shadow:var(--shadow)}
.pad{padding:21px 24px}.row2{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:16px;margin-top:16px}.row2>*{min-width:0}
.both{display:grid;grid-template-columns:minmax(0,1.48fr) minmax(0,1fr);padding:22px 26px 21px;gap:30px}
.both>section+section{border-left:1px solid var(--line);padding-left:30px}.both h2,.label{display:flex;align-items:center;gap:9px}.label{font-size:14px;font-weight:620}.both h2 .ic,.jade{color:var(--jade)}.both h2 .ic{width:20px;height:20px}.both h2.follow .ic,.orange{color:var(--orange)}.muted{color:var(--mid)}.red{color:var(--red)}.amt{font:550 13px/1.5 var(--mono);background:var(--soft);border-radius:6px;padding:0 6px;color:var(--mid)}
.results{display:grid;gap:11px;margin-top:15px}.result{width:100%;justify-content:flex-start;gap:10px;align-items:baseline;text-align:left}.result .ic{width:16px;height:16px;position:relative;top:3px;color:var(--jade)}.result .tag{margin-left:auto}.tag{gap:3px;padding:2px 6px;color:var(--mid);border-radius:5px;font-family:var(--mono)}.tag svg{color:inherit!important;width:12px!important;height:12px!important;top:0!important}.result:hover .tag{color:var(--jade);background:var(--pale)}
.todo{display:grid;gap:10px;margin-top:15px}.task{display:grid;grid-template-columns:auto 1fr auto;gap:10px;align-items:baseline;text-align:left}.task span:first-child{font-size:12px;line-height:1.65;color:var(--orange);background:var(--warn);padding:1px 7px;border-radius:5px;white-space:nowrap}.task svg{width:15px;height:15px;color:var(--mid);align-self:center}
.stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-top:1px solid var(--line);padding:19px 0 20px}.stat{padding:0 23px;display:flex;flex-direction:column;align-items:flex-start;gap:5px;position:relative;text-align:left;white-space:nowrap}
.stat+.stat{border-left:1px solid var(--line)}.stat .eyebrow{display:flex;align-items:center;gap:7px;font-size:13px;color:var(--mid)}.stat b{font-family:var(--sans);font-size:28px;line-height:1.16;letter-spacing:-.04em;font-weight:650}.stat b em{font-size:16px;font-style:normal;font-weight:550;margin-left:3px;letter-spacing:0}.stat small{line-height:1.5}.stat .ic{width:16px;height:16px}.stat .hintArrow{display:inline-flex;margin-left:1px;color:var(--mid)}.stat .hintArrow svg{width:13px;height:13px;opacity:.86}.stat:hover .hintArrow{color:var(--jade)}.stat:hover .eyebrow,.stat:hover small{color:var(--jade)}
.switch{display:inline-flex;gap:2px;border-radius:8px;padding:3px;background:var(--soft);font-size:12px}.switch button{padding:4px 11px;border-radius:6px;line-height:1.55;color:var(--mid);font-weight:540;white-space:nowrap}.switch button.active{background:var(--sheet);color:var(--jade);box-shadow:0 1px 4px #14243412;font-weight:650}
.chartHead{min-height:34px;margin-bottom:14px}.roundChart{display:grid;gap:2px}.bars{display:grid;width:100%;grid-template-columns:39px 110px 1fr 74px 56px;align-items:center;text-align:left;gap:11px;min-height:32px;color:var(--ink);padding:1px 4px;font-size:13px;border-radius:6px}
.bars .id,.id{font:600 12px/1.55 var(--mono);color:var(--mid);white-space:nowrap}.bars .value,.bars .num{justify-self:end;font-variant-numeric:tabular-nums}.bars .value{font-weight:570}.bars .num{font-size:12px}.bars .track,.barline,.gauge{height:12px;background:var(--soft);position:relative;border-radius:3px;display:block;overflow:hidden}.bars .track i,.barline i,.gauge i{display:block;height:100%;min-width:3px;background:var(--teal);border-radius:inherit}.bars .track i{background:color-mix(in srgb,var(--teal) 76%,var(--sheet));background-image:repeating-linear-gradient(to right,transparent 0 6px,var(--sheet) 6px 8px)}.bars.top .track i{background-color:var(--teal)}.bars.top .id{color:var(--jade)}
.bars:hover,.legend button:hover,.serverRow:hover,.toolRow:hover{background:var(--soft)}
.insight,.subfoot{border-top:1px solid var(--hair);padding-top:13px;margin-top:14px;width:100%;gap:8px;font-size:13px}.insight{display:flex;align-items:center;justify-content:flex-start;text-align:left}.insight .ic:first-child{color:var(--jade)}.insight .ic:last-child{margin-left:auto}.insight strong{color:var(--jade)}.subfoot{gap:7px;flex-wrap:wrap}
.split{display:flex;align-items:center;gap:27px;justify-content:space-between;min-height:202px}.donut{position:relative;flex:0 0 43%;max-width:180px;aspect-ratio:1}.donut svg{width:100%;display:block;transform:rotate(-90deg)}.donut circle{cursor:pointer;transition:stroke-width .15s}.donut circle:hover{stroke-width:17}.middle{position:absolute;inset:0;display:grid;align-content:center;text-align:center;pointer-events:none;gap:2px}.middle b{font-size:26px;line-height:1.25;letter-spacing:-.04em}
.legend{flex:1;display:grid;gap:3px;min-width:0}.legend button{display:grid;grid-template-columns:9px 1fr auto 16px;align-items:center;gap:9px;text-align:left;height:34px;border-radius:7px;padding:0 5px;font-size:13px}.legend .dot{width:9px;height:9px;border-radius:3px}.legend button svg{width:14px;color:var(--mid)}.legend b{font-size:14px;font-variant-numeric:tabular-nums}.skill{display:inline-flex;padding:2px 7px;color:var(--jade);background:var(--pale);font:500 12px/1.5 var(--mono);border-radius:5px}.skill:hover{text-decoration:underline}
.foot{padding:10px 0 22px;color:var(--mid);font-size:12px}.foot button{display:flex;gap:5px}.foot svg{width:14px;height:14px}

#log,#breakdown,#rounds,#records,#cost,#changes{scroll-margin-top:var(--stick)}
.sectionTitle{margin-bottom:16px}.sectionTitle .minor{display:block;margin-top:4px}.serviceGrid{display:grid;gap:3px}
.serverRow{width:100%;display:grid;grid-template-columns:minmax(118px,1fr) minmax(50px,1fr) 42px 48px 58px 16px;align-items:center;gap:12px;padding:9px 4px;text-align:right;font-variant-numeric:tabular-nums;border-radius:6px;font-size:13px}
.serverRow .mono{text-align:left;line-height:1.4;font-weight:550}.serverRow .barline{height:8px}.serverRow svg{width:15px;color:var(--mid)}.colHead{font-size:12px;color:var(--mid);padding-block:2px}.colHead:hover{background:none}.mono{font-family:var(--mono);overflow-wrap:anywhere}
.serverFoot{border-top:1px solid var(--hair);padding-top:13px;margin-top:12px;display:flex;gap:9px;align-items:center;flex-wrap:wrap}
.costTop{display:flex;gap:12px;align-items:baseline;justify-content:space-between}.bigNum{font-size:28px;letter-spacing:-.035em;font-weight:680}.gauge{height:12px;border-radius:4px;display:flex;gap:2px;margin-top:10px}.gauge i{min-width:2px;border-radius:0}.keyRow{font-size:13px;margin-top:10px;gap:11px;display:grid;align-items:center;grid-template-columns:9px 1fr auto auto}.keyRow .dot{width:9px;height:9px}.keyRow small{min-width:52px;text-align:right}
.tokenPlot{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:9px;margin-top:14px}.tokenPlot button{flex-direction:column;align-items:stretch;justify-content:flex-end;height:99px;gap:4px;font-size:12px;color:var(--mid);text-align:center}.tokenPlot i{background:var(--steel);border-radius:4px 4px 0 0;min-height:3px;margin-inline:10%;opacity:.74}.tokenPlot button:hover i,.tokenPlot button:first-child i{opacity:1}.tokenPlot button:hover i{background:var(--teal)}
.alertLine{display:flex;align-items:center;gap:15px;padding:4px 4px;margin-top:15px;flex-wrap:wrap}.alertLine .label{margin-right:auto}.alertLine button{gap:6px;font-size:13px;line-height:1.5}.alertLine button b{font-size:16px}.alertLine button+button{border-left:1px solid var(--line);padding-left:15px}.alertLine .ic{width:16px;height:16px}.subtools{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding-bottom:12px}.subtools button{border-radius:6px;background:var(--soft);font:12px/1.55 var(--mono);padding:4px 8px;overflow-wrap:anywhere}.subtools button.active{color:var(--jade);background:var(--pale)}.subtools .link{background:none;font-family:var(--sans)}.subtools button small{font-family:var(--sans)}.tokenFacts{margin-top:8px;color:var(--mid);font-size:12px}.tokenFacts summary{width:fit-content;cursor:pointer}.tokenFacts p{margin-top:5px}
#log{margin-top:16px;overflow:hidden}.logTop{padding:21px 24px 0}.filters{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-top:15px}
.tabs{gap:5px;flex-wrap:wrap}.tabs button{color:var(--mid);font-size:13px;padding:6px 10px;border-radius:7px;gap:6px;white-space:nowrap}.tabs button b{font-size:12px;font-weight:520}.tabs button.active{background:var(--pale);color:var(--jade);font-weight:650}.tabs button:hover,.reset:hover{background:var(--soft)}.reset{font-size:13px;color:var(--jade);padding:4px 7px;border-radius:6px}.control{border:1px solid var(--line);border-radius:8px;background:var(--sheet);min-height:36px;padding:6px 9px;min-width:0;font-size:13px;line-height:1.45}.search{display:flex;align-items:center;gap:7px;min-width:180px;max-width:300px;flex:1}.search input{width:100%;min-width:0;border:0;outline:none;background:transparent;padding:0}.search:focus-within{border-color:var(--jade)}.search .ic{color:var(--mid);width:16px}.search input::placeholder{color:var(--mid)}.filter2{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:10px 0 15px}.filter2 select{max-width:100%}.filter2 select.set{color:var(--jade);border-color:color-mix(in srgb,var(--teal),var(--line))}.scope{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.scope .tag{font-family:var(--sans);color:var(--jade);background:var(--pale);min-height:24px}
.details{display:grid;grid-template-columns:76px 55px minmax(104px,1fr) minmax(140px,1.75fr) minmax(88px,1fr) 78px 88px;gap:13px;align-items:center;text-align:left;width:100%;padding:12px 24px;border-top:1px solid var(--hair);font-size:13px}
.details.hdr{background:var(--soft);color:var(--mid);font-size:12px;padding-block:8px}.details .id{font-size:13px;font-weight:550;text-align:left}.details .mono{font-size:12.5px}.details>span{min-width:0}.details .toRight{text-align:right}.details .link{justify-self:end}.toolRow{color:var(--ink);cursor:pointer}.method>span{overflow-wrap:anywhere;min-width:0}.method svg{color:var(--mid);width:14px;height:14px}.method[aria-expanded=true] svg{transform:rotate(180deg)}.traceStatus{display:flex;align-items:center;flex-wrap:wrap;gap:5px 13px;margin-top:5px;font-size:13px}.traceStatus .status{font-size:13px}.toolRow:has(+.callExtra),.toolRow.current{background:var(--pale)}.toolRow .time{font-family:var(--mono);font-size:12px;color:var(--mid)}.status{font-size:12px;display:inline-flex;align-items:center;gap:6px;white-space:nowrap}.status .dot{width:6px;height:6px}.callExtra{padding:16px 24px 17px;background:var(--pale);border-top:1px dashed var(--line);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:13px}.callExtra p{color:var(--mid);font-size:13px;margin-top:3px;max-width:700px;overflow-wrap:anywhere}.callExtra .flex{gap:10px;flex-wrap:wrap}.callExtra .mono{color:var(--jade);font-size:13px}
.pagination{padding:16px 24px;border-top:1px solid var(--line);font-size:13px;flex-wrap:wrap}.pagination .flex{gap:13px}.pagination .icon{border:1px solid var(--line);width:32px;min-height:32px}.empty{padding:52px 22px;text-align:center;color:var(--mid);display:grid;justify-items:center;gap:10px}.empty .ic{width:24px;height:24px}
.trail{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px}.trail .link{gap:5px}.replay{display:grid;grid-template-columns:265px minmax(0,1fr);gap:18px;align-items:start}.rail{padding:10px;position:sticky;top:var(--stick)}.rail button{padding:14px;align-items:flex-start;flex-direction:column;width:100%;border-radius:10px;gap:5px}.rail .active{background:var(--pale);color:var(--jade)}.rail .active .id{color:inherit}.rail button:hover:not(.active){background:var(--soft)}.rail button span{width:100%}.rail button .id{width:auto;margin-right:9px}.rail small{display:flex;justify-content:space-between;align-items:center;width:100%}
.story{padding:22px 26px}.story h2{font-size:20px}.story .intro{display:flex;gap:12px;align-items:flex-start;justify-content:space-between}.story .intro .id{font-size:14px;color:var(--jade);margin-right:10px}.story .intro .meta{gap:6px 12px;font-size:12px;margin-top:5px}
.chapterHead{display:flex;align-items:center;gap:8px;margin:22px 0 10px;color:var(--mid);font-size:13px}.chapterHead b{color:var(--ink);font-size:14px}.avatar{display:grid;place-items:center;background:var(--soft);color:var(--mid);width:26px;height:26px;border-radius:8px}.avatar.ai{background:var(--pale);color:var(--jade)}.quote{padding:12px 16px;background:var(--soft);border-radius:10px;line-height:1.8}.storyBody{line-height:1.9;margin-top:10px;overflow-wrap:anywhere}.storyBody ul{margin:10px 0 0 20px}.storyBody li{margin:5px 0}.storyBody li::marker{color:var(--teal)}.proof{border-left:3px solid var(--teal);background:var(--pale);margin-top:16px;padding:12px 15px;border-radius:0 8px 8px 0;line-height:1.75;font-size:13px}.proof b{display:block;color:var(--jade);margin-bottom:3px}.proof .mono{font-size:12px}.stepStats{display:flex;align-items:center;gap:9px;flex-wrap:wrap;margin:21px 0 5px}.stepStats .btn{font-size:13px;background:var(--soft);border:none}.stepStats .btn:hover{background:var(--pale)}.storyNav{padding-top:15px;margin-top:18px;border-top:1px solid var(--line)}.storyNav .btn{font-weight:550;border:none;color:var(--jade)}.storyNav .btn:disabled{color:var(--mid)}.storyNav .btn svg{width:14px}
dialog{border:1px solid var(--line);border-radius:16px;background:var(--sheet);color:var(--ink);padding:0;max-width:calc(100% - 28px);width:660px;max-height:86%;box-shadow:0 22px 80px #0003}dialog::backdrop{background:#09131e66;backdrop-filter:blur(3px)}
.dHead{position:sticky;top:0;background:var(--sheet);z-index:2;padding:14px 20px;border-bottom:1px solid var(--line)}.dBody{padding:20px}.dBody p+p{margin-top:12px}.dBody h3{margin-bottom:5px}.dBody p{font-size:14px;color:var(--mid);line-height:1.8}.dBody p+h3{margin-top:21px}.dBody pre{white-space:pre-wrap;font:13px/1.75 var(--mono);overflow-wrap:anywhere}.dBody .btn{margin:0 6px 6px 0}.dBody .fileList{margin-top:15px}.fileLine{display:grid;grid-template-columns:1fr 80px 80px 16px;align-items:center;padding:10px 2px;width:100%;gap:14px;font-size:13px;border-bottom:1px solid var(--hair);text-align:right}.fileLine .mono{text-align:left}.fileLine svg{width:14px}.toast{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);padding:10px 18px;border-radius:9px;z-index:60;background:var(--ink);color:var(--sheet);font-size:14px;box-shadow:var(--shadow);width:max-content;max-width:calc(100% - 28px)}
@media(prefers-reduced-motion:no-preference){.show.moving{animation:appear .15s ease-out}.switching .track i{transform-origin:left;animation:grow .25s ease-out both}dialog[open]{animation:appear .16s ease-out}@keyframes appear{from{opacity:.5;transform:translateY(3px)}to{opacity:1;transform:none}}@keyframes grow{from{transform:scaleX(.2)}to{transform:scaleX(1)}}}
@container(max-width:1090px){
  .local .wrap{width:calc(100% - 44px)}.both{gap:21px;padding:20px}.both>section+section{padding-left:21px}.stat{padding:0 17px}.pad{padding:19px 20px}.row2{grid-template-columns:minmax(0,1.38fr) minmax(0,1fr)}.split{gap:15px}.bars{grid-template-columns:34px 94px 1fr 66px 54px;gap:8px}.legend button{gap:6px;padding-inline:2px}.nav{gap:17px}.serverRow{gap:8px;grid-template-columns:minmax(112px,1fr) minmax(36px,1fr) 32px 36px 50px 14px}.details{padding-inline:18px;gap:10px;grid-template-columns:64px 38px minmax(100px,1fr) minmax(140px,1.55fr) minmax(82px,1fr) 65px 72px}
}
@container(max-width:900px){
  .row2{grid-template-columns:1fr}.split{justify-content:center;gap:38px;min-height:175px}.donut{max-width:164px}.legend{max-width:310px}.chartHead{margin-bottom:10px}.bars{grid-template-columns:38px 108px 1fr 72px 55px;gap:12px}.stats{grid-template-columns:repeat(5,1fr)}.stat{padding-inline:12px}.stat b{font-size:24px}.stat small{font-size:12px;white-space:normal}.stat .eyebrow{gap:5px}.stat .eyebrow>svg{display:none}.both{grid-template-columns:1.35fr 1fr;gap:18px}.both>section+section{padding-left:17px}.both .result{gap:7px}.both .result>span:nth-child(2){font-size:13px}.task{font-size:13px;gap:7px}.both h2{font-size:16px}.brand{font-size:15px}.brand .slash,.brand strong{display:none}.nav{gap:13px}.nav button{padding-inline:3px;font-size:14px}.bar{min-height:56px;gap:11px}.tools{gap:5px}.tools .primary{padding:7px 10px}.meta{font-size:12px}.heading .hgroup{gap:10px}.heading{margin-bottom:16px}#app{padding-top:20px}.details{gap:9px;padding-inline:16px;grid-template-columns:62px 34px minmax(95px,1fr) minmax(129px,1.6fr) minmax(66px,.96fr) 60px 62px}.details .link{font-size:12px}.details .link svg{display:none}.rail{padding:7px}.rail button{padding:11px}.replay{grid-template-columns:196px 1fr;gap:12px}.story{padding:19px}.story .intro{flex-wrap:wrap}.replay .line{gap:7px}.alertLine{gap:11px;font-size:12px}.alertLine button{font-size:12px}.alertLine button+button{padding-left:9px}.alertLine .label{font-size:13px}.stat:nth-child(4) b{font-size:23px}.result .tag{padding:1px 2px}
}
@container(max-width:690px){
  .local{--stick:113px;--curve:12px}.local .wrap{width:calc(100% - 28px)}.bar{grid-template-columns:1fr auto;grid-template-rows:51px 41px;gap:0}.brand .slash,.brand strong{display:inline}.brand{gap:7px;font-size:15px}.mark{width:27px;height:27px;border-radius:8px}.nav{grid-row:2;grid-column:1/-1;justify-content:space-between;gap:0}.nav button{flex:1;min-height:40px;gap:6px;font-weight:600}.nav button.active:after{left:17%;right:17%;height:2px}.nav button .ic{width:16px;height:16px}.primary{min-height:33px}.heading{align-items:start;flex-wrap:wrap;gap:10px}.heading h1{font-size:22px;letter-spacing:-.025em}.heading .hgroup{gap:6px 9px}.heading .note{display:none}.heading .meta{gap:4px 9px}.heading .link{font-size:12px}.meta .sep{height:11px}.meta .ic{width:13px;height:13px}.both{display:block;padding:17px}.both>section+section{border:0;border-top:1px solid var(--line);padding:15px 0 0;margin-top:16px}.result{align-items:start}.result .ic{top:2px}.result .tag{align-self:start;margin-top:1px}.result>span:nth-child(2){flex:1}.task{align-items:center}.results,.todo{gap:10px;margin-top:11px}.stat{padding:12px 14px}.stats{padding:0;grid-template-columns:repeat(6,1fr)}.stat:nth-child(-n+3){grid-column:span 2}.stat:nth-child(n+4){grid-column:span 3;border-top:1px solid var(--line)}.stat:nth-child(4){border-left:none}.stat b,.stat:nth-child(4) b{font-size:22px}.stat b em{font-size:13px}.stat .eyebrow{font-size:12px}.stat small{display:none}.row2{gap:12px;margin-top:12px}.pad{padding:17px}.bars{grid-template-columns:30px 84px minmax(18px,1fr) 56px 44px;font-size:12px;padding:2px 0;gap:5px}.bars .id{font-size:12px}.bars .track{height:10px}.bars .track i{background-image:none}.switch button{padding:4px 9px}.split{gap:18px;justify-content:space-between;min-height:174px}.donut{flex-basis:42%;max-width:153px}.middle b{font-size:21px}.legend{min-width:0}.legend button{font-size:13px;gap:7px;grid-template-columns:8px 1fr auto 12px;min-width:0}.insight{font-size:12px;line-height:1.6}.subfoot{gap:6px}.skill{font-size:12px}.foot{align-items:flex-start;flex-wrap:wrap;gap:8px;padding-block:4px 16px}.foot button{padding:4px 0}.foot .minor{width:100%}h2{font-size:16px}.chartHead{min-height:31px;margin-bottom:8px}.serverRow{grid-template-columns:minmax(98px,1fr) minmax(22px,1fr) 27px 27px 46px 12px;gap:5px;font-size:12px;padding-inline:0}.serverRow .mono{font-size:12px;letter-spacing:-.05em}.serverRow svg{width:12px}.costTop{gap:7px}.bigNum{font-size:24px}.tokenPlot{gap:6px}.tokenPlot button{height:88px;font-size:12px;letter-spacing:-.045em}.alertLine{gap:8px 14px;padding:3px 2px}.alertLine .label{width:100%}.alertLine button{min-height:30px}.alertLine button+button{padding-left:0;border:0}.alertLine button:last-child{padding:0}.logTop{padding:16px 15px 0}.filters{gap:8px}.tabs{gap:3px}.tabs button{font-size:12px;padding:5px 7px;gap:4px}.control{font-size:13px}.search{min-width:100%;max-width:none}.search input{font-size:16px}.filter2{gap:6px}.filter2 select{flex:1 1 calc(50% - 6px);max-width:100%;padding-inline:6px;font-size:16px;min-width:94px}.filter2 select[data-filter=server]{min-width:122px}.filter2 .reset{padding-inline:4px}
  .details.hdr{display:none}.details{grid-template-columns:auto 1fr auto;grid-template-areas:"time round go" "method method method" "source status duration";gap:5px 10px;padding:12px 15px}.details .time{grid-area:time}.details .id{grid-area:round}.details .source{grid-area:source}.details .method{grid-area:method;font-weight:620;font-size:14px}.details .link{grid-area:go}.details .status{grid-area:status}.details .elapsed{grid-area:duration;font-size:12px}.callExtra{padding:14px 15px}.pagination{padding:13px 15px;gap:10px}.pagination .flex{gap:6px}.pagination small{font-size:12px}.replay{display:block}.rail{position:static;margin:0 0 12px;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:2px;padding:5px}.rail button{min-width:0;white-space:nowrap;padding:9px 1px;font-size:13px;text-align:center}.rail button small,.rail .chapterName{display:none}.rail button span .id{margin:0;font-size:13px}.rail button.active{background:var(--jade);color:var(--sheet)}.story{padding:16px}.story h2{font-size:18px}.stepStats .btn,.storyNav .btn{padding:6px 9px;font-size:12px}.storyNav .btn{gap:4px}.dBody{padding:16px}.fileLine{grid-template-columns:1fr 55px 55px 14px;gap:7px;font-size:12px}.fileLine .mono{font-size:12px}.note{white-space:normal}
}
@container(max-width:370px){.brand .slash,.brand strong{display:none}.stat{padding-inline:10px}.heading h1{font-size:20px}.bars{grid-template-columns:27px 75px 1fr 53px 40px;gap:4px}.bars .value{font-size:12px}.bars .num{font-size:12px}.pad{padding:14px}.serverRow{grid-template-columns:1fr 28px 28px 43px 12px}.serverRow .barline,.serverRow.colHead span:nth-child(2){display:none}.split{gap:11px}.legend button{gap:4px}.switch button{padding-inline:6px}.heading .meta{gap:4px 7px}.nav button .ic{display:none}.task{grid-template-columns:auto 1fr}.task svg{display:none}}
/* Mermaid Blocks & Zoom Modal */
.mermaid-block{margin:14px 0;border:1px solid var(--line);border-radius:10px;background:var(--sheet);overflow:hidden}
.mermaid-toolbar{display:flex;align-items:center;justify-content:space-between;padding:6px 12px;background:var(--soft);border-bottom:1px solid var(--line);font-size:12px}
.mermaid-tag{font:11.5px/1 var(--mono);font-weight:700;color:var(--jade);letter-spacing:.04em;text-transform:uppercase}
.mermaid-actions{display:flex;align-items:center;gap:8px}
.mermaid-btn{background:var(--sheet);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:3px 10px;font-size:12px;cursor:pointer;line-height:1.4}
.mermaid-btn:hover{border-color:var(--jade);color:var(--jade)}
.mermaid-chart{padding:16px;overflow-x:auto;display:flex;justify-content:center;align-items:center;min-height:80px;background:var(--sheet)}
.mermaid-chart svg{max-width:100%;height:auto;display:block;margin:0 auto}
.mermaid-block pre.mermaid-code{margin:0;border-radius:0;border:0;background:var(--soft)}
.mermaid-error{padding:8px 12px;margin:8px 12px;font-size:12px;color:var(--red);background:var(--err);border-radius:6px}
.mermaid-modal{position:fixed;inset:0;z-index:9999;display:none;align-items:center;justify-content:center;padding:12px;background:rgba(0,0,0,.72);backdrop-filter:blur(8px);box-sizing:border-box}
.mermaid-modal.active{display:flex}
.mermaid-modal-container{position:relative;width:96vw;height:94vh;background:var(--sheet);border:1px solid var(--line);border-radius:14px;box-shadow:0 24px 60px rgba(0,0,0,.5);display:flex;flex-direction:column;overflow:hidden}
.mermaid-modal-toolbar{position:absolute;top:14px;left:50%;transform:translateX(-50%);z-index:20;display:flex;align-items:center;gap:4px;background:var(--sheet);border:1px solid var(--line);border-radius:24px;padding:4px 8px;box-shadow:0 4px 18px rgba(0,0,0,.22);user-select:none}
.mermaid-modal-btn{background:transparent;border:1px solid transparent;color:var(--ink);border-radius:16px;padding:3px 9px;font-size:12px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;line-height:1.4}
.mermaid-modal-btn:hover{background:var(--soft);border-color:var(--jade);color:var(--jade)}
.mermaid-modal-btn-close:hover{background:var(--err);border-color:var(--red);color:var(--red)}
.mermaid-modal-scale{font:12px/1 var(--mono);font-weight:700;color:var(--mid);min-width:44px;text-align:center;padding:0 4px}
.mermaid-modal-divider{width:1px;height:14px;background:var(--line);margin:0 2px}
.mermaid-modal-close{position:absolute;top:12px;right:14px;width:32px;height:32px;border-radius:50%;border:1px solid var(--line);background:var(--sheet);color:var(--ink);font-size:20px;line-height:1;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:20}
.mermaid-modal-close:hover{background:var(--err);color:var(--red);border-color:var(--red)}
.mermaid-modal-body{position:relative;flex:1 1 auto;width:100%;height:100%;overflow:hidden;cursor:grab;user-select:none;display:block;touch-action:none}
.mermaid-modal-body.panning{cursor:grabbing}
.mermaid-modal-canvas{position:absolute;top:0;left:0;transform-origin:0 0;will-change:transform}
.mermaid-modal-body svg{max-width:none !important;max-height:none !important;height:auto;display:block;margin:0;pointer-events:none}

:host{display:block;container-type:inline-size;isolation:isolate;min-width:0}
.local{height:100%;overflow:auto;overscroll-behavior:contain;background:var(--paper);text-align:left;overflow-wrap:anywhere}
.local .heading>div,.both section,.result,.result>span,.task,.story,.story .intro>div,.hgroup,.filter2,.scope,.callExtra>div,.rail button,.fileLine>span{min-width:0}
.heading .note,.story .intro>.link,.result .tag,.task .tag,.foot button{flex:none}
.heading h1,.clamp{display:-webkit-box;-webkit-box-orient:vertical;overflow:hidden;-webkit-line-clamp:2}
.clamp{-webkit-line-clamp:3;white-space:pre-line}
.both .result:only-child .clamp{-webkit-line-clamp:4}
.ellipsis,.chapterName{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rail button>span{display:flex;align-items:center}
.rail button small>span{width:auto}
.rail button small b{white-space:nowrap;font-weight:500}
.rail{max-height:calc(100dvh - 165px);overflow:auto}
.roundChart{max-height:330px;overflow:auto;scrollbar-width:thin}
.tokenPlot{display:flex;overflow:auto;padding-bottom:4px;scrollbar-width:thin}
.tokenPlot button{flex:1 0 42px;max-width:78px}
.tokenPlot .id{text-align:center}
.stat small{white-space:normal;text-align:left}
.stat .eyebrow{white-space:normal}
.stat b{max-width:100%}
#log .method{min-width:0;justify-content:flex-start;overflow-wrap:anywhere}
.filter2 select[data-filter=r]{max-width:min(100%,220px)}
.status{white-space:normal}
.scope .tag,.skill,.subtools button{white-space:normal;overflow-wrap:anywhere;max-width:100%;min-width:0}
.storyBody p+p,.storyBody p+ul,.storyBody p+ol,.storyBody .tw,.storyBody h2,.storyBody h3,.storyBody h4,.storyBody h5,.storyBody h6{margin-top:12px}
.storyBody ul,.storyBody ol{padding-left:20px;margin:8px 0}
.storyBody code,#shareSettings code{font:13px/1.65 var(--mono);background:var(--soft);border-radius:5px;padding:2px 5px}
.storyBody pre{overflow:auto;padding:14px;background:var(--soft);border-radius:8px;margin:12px 0;line-height:1.65}
.storyBody pre code{padding:0}
.storyBody a{color:var(--jade)}
.storyBody blockquote{border-left:3px solid var(--teal);padding:6px 14px;color:var(--mid);margin:12px 0}
.storyBody .tw{overflow:auto}
.storyBody table{border-collapse:collapse;font-size:13px;width:100%}
.storyBody :is(th,td){border:1px solid var(--line);padding:7px 10px;text-align:left;min-width:78px}
.storyBody th{background:var(--soft)}
.fold{margin-top:13px;color:var(--ink)}
.fold summary{padding:8px 0;color:var(--mid);cursor:pointer;font-size:13px}
.fold[open]{border-left:2px solid var(--line);padding-left:12px}
.fold .chapterHead{margin-top:8px}
.dBody .result{padding-block:9px;border-bottom:1px solid var(--line)}
#copyable{width:100%;height:50vh;font:13px var(--mono)}
.dBody .fileLine{grid-template-columns:minmax(0,1fr) 50px 50px 56px 16px;gap:10px}
.fileLine small{display:block;font-family:var(--sans)}
.live:before{content:"";display:block;width:7px;height:7px;border-radius:100%;background:currentColor}
.popover{max-height:calc(100dvh - 70px);overflow:auto}
.popover hr{border:0;border-top:1px solid var(--hair);margin:5px 0}
.popover button[data-do=lan]{color:var(--jade)}
.dBody .primary,.dBody select{margin-right:8px}
#shareMessage{min-height:16px}
@container(max-width:900px){
 .replay{grid-template-columns:196px minmax(0,1fr)}
 .stat b{font-size:clamp(18px,2.7cqw,24px)}
 .stat:nth-child(4) b{font-size:clamp(17px,2.65cqw,23px)}
 .details{grid-template-columns:59px 31px minmax(76px,1fr) minmax(102px,1.6fr) minmax(72px,1fr) 56px 55px}
 .bar{grid-template-columns:minmax(0,1fr) auto minmax(0,1fr)}
}
@container(max-width:690px){
 .bar{grid-template-columns:1fr auto}
 .rail{display:flex;overflow:auto;max-height:none;position:sticky;top:94px;z-index:5}
 .rail button{flex:1 0 42px;align-items:center}
 .rail button>span{justify-content:center}
 .details{grid-template-columns:auto 1fr auto}
 .storyNav{flex-wrap:wrap}
 .story .intro h2{font-size:16px}
 .stat b,.stat:nth-child(4) b{font-size:clamp(17px,5.15cqw,23px)}
 .stat:nth-child(1) b{font-size:clamp(16px,4.7cqw,21px)}
 .stat b em{font-size:12px}
 .bars .value{white-space:nowrap}
 .chartHead,.sectionTitle{flex-wrap:wrap;gap:6px}
 .dBody .fileLine{grid-template-columns:minmax(0,1fr) 30px 30px 42px 12px;gap:5px}
 .filter2 select[data-filter=r]{max-width:100%}
 .nav button{font-size:13px}
 .foot{padding-bottom:18px}
 .task,.btn,.result,.status,.scope,.tag{overflow-wrap:anywhere}
 .status{justify-self:start}
 .tokenPlot button{flex-basis:38px}
 .dHead{padding:12px 15px}
}
@container(max-width:370px){
 .bar .tools .primary{padding-inline:7px}
 .brand{font-size:14px}
 .nav button{font-size:12px}
 .bars .value,.bars .num{font-size:11px}
 .stat .eyebrow{font-size:11px}
 .stat .hintArrow{display:none}
 .fileLine .mono,.dBody .fileLine{font-size:11px}
 .task .tag{display:none}
}

`
  shadow.replaceChildren(styles, root)
  root.innerHTML = `<header><div class="wrap bar">
  <div class="brand"><span class="mark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 13h4l3-8 4 14 3-9 2 3h2"/></svg></span><strong>DSH</strong><span class="slash">/</span>${t(
    '会话复盘',
    'Recap',
  )}</div>
  <nav class="nav" aria-label="${t('复盘视图', 'Views')}" id="nav"></nav>
  <div class="tools"><button id="theme" class="icon" data-do="theme"></button><button class="primary" id="export" data-do="menu" aria-controls="menu" aria-expanded="false"></button><div class="popover" id="menu" hidden></div></div>
</div></header>
<main id="app" class="wrap"></main>
<footer class="foot wrap"><span class="minor"></span><button class="note" data-do="about">${t(
    '数据说明',
    'Definitions',
  )}</button></footer>
<dialog id="dialog" aria-labelledby="dTitle"><div class="line dHead"><h2 id="dTitle"></h2><button class="icon" data-do="close" aria-label="${t(
    '关闭',
    'Close',
  )}"></button></div><div id="dBody" class="dBody"></div></dialog>
<div class="toast" hidden role="status"></div>
<div id="mermaid-modal" class="mermaid-modal" style="display:none;" aria-hidden="true">
  <div class="mermaid-modal-container">
    <div class="mermaid-modal-toolbar">
      <button type="button" class="mermaid-modal-btn" data-action="zoom-out" title="${chartLabels.ZoomOut}">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"></line></svg>
      </button>
      <span class="mermaid-modal-scale">100%</span>
      <button type="button" class="mermaid-modal-btn" data-action="zoom-in" title="${chartLabels.ZoomIn}">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
      </button>
      <span class="mermaid-modal-divider"></span>
      <button type="button" class="mermaid-modal-btn" data-action="zoom-actual" title="${
        chartLabels.ZoomActual
      }">1:1</button>
      <button type="button" class="mermaid-modal-btn" data-action="zoom-reset" title="${
        chartLabels.ZoomReset
      }">Fit</button>
      <span class="mermaid-modal-divider"></span>
      <button type="button" class="mermaid-modal-btn mermaid-modal-btn-close" data-action="close" title="${
        chartLabels.Close
      }">&times;</button>
    </div>
    <button type="button" class="mermaid-modal-close" title="${chartLabels.Close}" aria-label="${
      chartLabels.Close
    }">&times;</button>
    <div class="mermaid-modal-body"></div>
  </div>
</div>
`
  const $ = (sel) => root.querySelector(sel),
    app = $('#app'),
    dialog = $('#dialog')
  const cleanup = new AbortController()
  const ic = (name) =>
    '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="' + symbols[name] + '"/></svg>'
  const esc = escapeHtml
  const btn = (action, text, cls = '', attr = '') =>
    `<button type="button" class="${cls}" data-do="${esc(action)}" ${attr}>${text}</button>`
  const link = (action, text) => btn(action, text + ic('go'), 'link')
  const pad = (n) => String(n).padStart(2, '0'),
    R = (n) => (n ? 'R' + pad(n) : '—'),
    num = (n) => n.toLocaleString('en-US')
  const M = (n, p = 2) =>
    n >= 1e6 ? Number((n / 1e6).toFixed(p)) + 'M' : n >= 1e3 ? Number((n / 1e3).toFixed(1)) + 'K' : num(n)
  const span = (ms) => {
    if (ms < 1000) return ms ? ms + 'ms' : '0s'
    const sec = Math.round(ms / 1000),
      m = Math.floor(sec / 60)
    if (sec < 60) return sec + 's'
    if (m < 60) return m + 'm' + (m < 5 && sec % 60 ? ' ' + (sec % 60) + 's' : '')
    const rounded = Math.round(sec / 60)
    return Math.floor(rounded / 60) + 'h ' + pad(rounded % 60) + 'm'
  }
  const elapsed = (c) =>
    c.status === 'pending'
      ? '—'
      : c.durationMs < 60000 && c.durationMs >= 1000
        ? (c.durationMs / 1000).toFixed(1) + ' s'
        : span(c.durationMs)
  const time = (stamp, sec = false) => {
    if (!stamp) return '—'
    const d = new Date(stamp)
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + (sec ? ':' + pad(d.getSeconds()) : '')
  }
  const date = (stamp) =>
    new Date(stamp).toLocaleDateString(t('zh-CN', 'en-CA'), { year: 'numeric', month: '2-digit', day: '2-digit' })
  const range = (start, end) =>
    date(start) + ' ' + time(start) + ' — ' + (date(start) === date(end) ? '' : date(end) + ' ') + time(end)
  const pct = (v, total, p = 1) => (total ? Number(((100 * v) / total).toFixed(p)) + '%' : '—')
  const groups = {
    mcp: 'MCP',
    builtin: t('内置工具', 'Built-in'),
    command: t('命令', 'Commands'),
    agent: t('协作操作', 'Agent ops'),
    skill: t('技能', 'Skills'),
  }
  const colors = {
    mcp: 'var(--teal)',
    builtin: 'var(--steel)',
    command: 'var(--amber)',
    agent: 'var(--violet)',
    skill: 'var(--slate)',
  }
  const pageNames = {
    overview: t('概览', 'Overview'),
    analysis: t('执行分析', 'Analysis'),
    replay: t('对话回放', 'Replay'),
  }
  const fresh = () => ({
    cat: 'all',
    r: 0,
    server: '',
    method: '',
    status: 'all',
    q: '',
    sort: 'order',
    file: 0,
    scope: '',
    allMethods: false,
    page: 1,
    detail: 0,
  })
  const failures = calls.filter((c) => c.status === 'error'),
    recovered = failures.filter((c) => c.retrySeq)
  const fileById = new Map(a.files.map((file) => [file.id, file]))
  const fileName = (id) => 'F' + pad(id) + ' · ' + fileById.get(id).path
  const failedWrites = a.files.reduce((n, x) => n + x.failedWrites, 0)
  const pendingWrites = a.files.reduce((n, x) => n + x.pendingWrites, 0)
  const source = (c) => c.server || groups[c.category],
    tool = (c) => c.displayName || c.name
  const cause = (c) =>
    [c.errorCode, c.errorReason || labels.errors[c.errorKind]].filter(Boolean).join(' · ') ||
    t('未记录可展示的原因', 'No shareable reason recorded')
  const stateLabel = (c) =>
    c.status === 'pending'
      ? t('未收到结果', 'No result')
      : c.status === 'ok'
        ? t('成功', 'Success')
        : c.retrySeq
          ? t('失败后重试成功', 'Retried OK')
          : t('失败', 'Failed')
  const messagesByTurn = new Map()
  const rounds = a.timeline.map((r) => ({ ...r, name: r.prompt || t('自主续跑', 'Auto continuation') }))
  const turnById = new Map(rounds.map((r) => [r.turn, r]))
  const chapterId = (id) => (turnById.has(id) ? id : -1)
  for (const entry of a.transcript) {
    const id = chapterId(entry.turn)
    if (!messagesByTurn.has(id)) messagesByTurn.set(id, [])
    messagesByTurn.get(id).push(entry)
  }
  const chapters = [...rounds]
  if (messagesByTurn.has(-1) || calls.some((c) => chapterId(c.turn) === -1)) {
    const unassigned = calls.filter((c) => chapterId(c.turn) === -1)
    chapters.unshift({
      turn: -1,
      name: t('未分轮记录', 'Outside turns'),
      toolCalls: unassigned.length,
      errors: unassigned.filter((c) => c.status === 'error').length,
      mcp: unassigned.filter((c) => c.category === 'mcp').length,
    })
  }
  const label = (n) => (n === -1 ? t('其他', 'Other') : R(n))
  let page = 'overview',
    metric = 'durationMs',
    round = chapters[0]?.turn,
    focus = 0,
    back = null,
    f = fresh(),
    mode = 'digest',
    timer
  const nav = () => {
    $('#nav').innerHTML = Object.entries(pageNames)
      .map(([k, v]) =>
        btn('view:' + k, ic(k) + v, k === page ? 'active' : '', k === page ? 'aria-current="page"' : ''),
      )
      .join('')
  }
  const ticket = (n) => `<span class="tag">${label(chapterId(n))}${ic('upRight')}</span>`
  const skillButtons = () =>
    cap.skills
      .map((x, i) => btn('skill:' + i, esc(x.name) + (x.count > 1 ? ' × ' + x.count : ''), 'skill'))
      .join('') || '<span class="minor">' + t('未调用', 'None') + '</span>'
  const count = (n) => num(n) + t(' 次', '')
  const statItems = [
    [
      'time',
      'clock',
      t('执行用时', 'Execution'),
      s.turns ? span(s.activeDurationMs).replace(/(ms|[hms])/g, (u) => '<em>' + u + '</em>') : '—',
      t('首尾跨度 ', 'Span ') + span(s.durationMs),
    ],
    [
      'all',
      'spark',
      t('工具调用', 'Tool calls'),
      num(calls.length),
      Object.values(counts).filter(Boolean).length +
        t(' 类工具 · ', ' categories · ') +
        s.turns +
        t(' 轮执行', ' turns'),
    ],
    [
      'files',
      'doc',
      t('成功写入', 'Writes'),
      num(s.successfulWrites) + t('<em>次</em>', ''),
      s.writeFileCount + t(' 个文件', ' files') + ' · ' + failedWrites + t(' 次失败', ' failed'),
    ],
    [
      'tokens',
      'token',
      t('Token 总量', 'Tokens'),
      s.totalTokens ? M(s.totalTokens).replace(/[KM]/g, (u) => '<em>' + u + '</em>') : '—',
      s.totalTokens
        ? t('缓存读取 ', 'Cache ') + pct(s.cacheReadTokens, s.totalTokens)
        : t('未记录用量', 'Usage unavailable'),
    ],
    [
      'failed',
      'alert',
      t('失败调用', 'Failures'),
      num(failures.length) + t('<em>次</em>', ''),
      recovered.length + t(' 次同参重试成功', ' retried successfully'),
    ],
  ]
  const measures = { durationMs: t('耗时', 'Time'), toolCalls: t('调用', 'Calls'), totalTokens: 'Token' }
  function barsChart() {
    const head = `<div class="line chartHead"><h2>${t(
      '每轮工作量',
      'Work by turn',
    )}</h2><div class="switch">${Object.entries(measures)
      .map(([m, v]) => btn('metric:' + m, v, m === metric ? 'active' : '', `aria-pressed="${m === metric}"`))
      .join('')}</div></div>`
    if (!rounds.length)
      return head + '<div class="empty">' + t('未记录轮次', 'No turn boundaries recorded') + '</div>'
    const top = rounds.reduce((a, b) => (a[metric] >= b[metric] ? a : b)),
      max = top[metric],
      amount = rounds.reduce((n, r) => n + r[metric], 0)
    const value = (r) =>
      metric === 'durationMs' ? span(r.durationMs) : metric === 'toolCalls' ? count(r.toolCalls) : M(r.totalTokens, 1)
    const bars = rounds
      .map((r) =>
        btn(
          'replay:' + r.turn,
          `<span class="id">${R(r.turn)}</span><span class="ellipsis">${esc(r.name)}</span><span class="track">${
            r[metric] ? `<i style="width:${(100 * r[metric]) / max}%"></i>` : ''
          }</span><span class="value">${value(r)}</span><span class="num ${r.errors ? 'red' : 'muted'}">${
            r.errors ? r.errors + t(' 失败', ' failed') : t('无失败', 'OK')
          }</span>`,
          'bars ' + (r === top && max ? 'top' : ''),
          `title="${R(r.turn)} · ${esc(r.name)}"`,
        ),
      )
      .join('')
    const insight = amount
      ? btn(
          (top.errors ? 'errors:' : 'replay:') + top.turn,
          ic('spark') +
            `<span>${R(top.turn)} ${t('占各轮', 'accounts for ')}${t(measures[metric] + '总量的 ', '')}<strong>${pct(
              max,
              amount,
              0,
            )}</strong>${t('', ' of ' + measures[metric].toLowerCase())} · <b class="${top.errors ? 'red' : ''}">${
              top.errors
            }</b>${t(' 次调用失败', ' failed calls')}</span>` +
            ic('go'),
          'insight',
        )
      : ''
    return head + '<div class="roundChart">' + bars + '</div>' + insight
  }
  function donut() {
    let offset = 0
    const rings = Object.keys(groups)
      .filter((k) => counts[k])
      .map((k) => {
        const n = (counts[k] * 100) / calls.length,
          gap = Math.min(0.5, n * 0.22)
        const part = `<circle cx="90" cy="90" r="77" pathLength="100" fill="none" stroke="${
          colors[k]
        }" stroke-width="15" stroke-dasharray="${n - gap} ${
          100 - n + gap
        }" stroke-dashoffset="${-offset}" data-do="cat:${k}" data-ring="${k}"><title>${groups[k]} · ${count(
          counts[k],
        )}</title></circle>`
        offset += n
        return part
      })
      .join('')
    return `<div class="line chartHead"><h2>${t('调用分布', 'Call mix')}</h2>${link(
      'cat:all',
      t('查看明细', 'View calls'),
    )}</div><div class="split"><div class="donut"><svg viewBox="0 0 180 180" aria-hidden="true"><circle cx="90" cy="90" r="77" fill="none" stroke="var(--soft)" stroke-width="15"/>${rings}</svg><div class="middle"><b id="ringNum">${num(
      calls.length,
    )}</b><small id="ringLabel">${t('总调用次数', 'Total calls')}</small></div></div>
 <div class="legend">${Object.keys(groups)
   .map((k) =>
     btn(
       'cat:' + k,
       `<span class="dot" style="background:${colors[k]}"></span><span>${
         k === 'mcp' ? t('MCP 调用', 'MCP') : groups[k]
       }</span><b>${counts[k]}</b>${ic('right')}`,
       '',
       `data-ring="${k}" title="${groups[k]} · ${pct(counts[k], calls.length)}"`,
     ),
   )
   .join('')}</div></div>
 <div class="flex subfoot"><span class="minor">${t('使用技能', 'Skills')}</span>${skillButtons()}</div>`
  }
  function overview() {
    const done = a.todos.filter((x) => x.status === 'completed'),
      pending = a.todos.filter((x) => ['pending', 'in_progress'].includes(x.status)),
      cancelled = a.todos.filter((x) => x.status === 'cancelled')
    const last = rounds.at(-1)
    const badge =
      last && !last.ended
        ? t('未记录结束', 'No end recorded')
        : last && last.reason && last.reason !== 'completed'
          ? labels.reason[last.reason]
          : pending.length
            ? t('待跟进', 'Follow-up')
            : ''
    const latest = a.transcript.findLast((x) => x.role === 'human')
    const statement = (txt, n, icon = 'spark') =>
      btn('replay:' + chapterId(n), ic(icon) + '<span class="clamp">' + esc(txt) + '</span>' + ticket(n), 'result')
    const brief = blocksToText(a.conclusionBlocks) || a.conclusion
    const summary = done.length
      ? done
          .slice(0, 3)
          .map((x) => statement(x.content, x.turn, 'tick'))
          .join('')
      : brief
        ? statement(brief, a.lastReplyTurn)
        : '<span class="muted">' + t('尚无助手正文', 'No assistant reply recorded') + '</span>'
    const tasks = pending
      .slice(0, 3)
      .map((x) =>
        btn(
          'replay:' + chapterId(x.turn),
          `<span>${esc(labels.status[x.status])}</span><span class="clamp">${esc(x.content)}</span>${ic('right')}`,
          'task',
        ),
      )
      .join('')
    const follow = pending.length || a.todos.length ? t('待跟进', 'Follow-up') : t('用户要求', 'Latest request')
    const list = a.todos.length
      ? tasks || '<span class="muted">' + t('清单中没有待处理事项', 'No open checklist items') + '</span>'
      : latest
        ? statement(blocksToText(latest.blocks) || latest.text, latest.turn, 'person')
        : '<span class="muted">' + t('未记录用户提问', 'No user messages recorded') + '</span>'
    return `<div class="line heading"><div><div class="hgroup"><h1>${esc(s.topic || payload.labels)}</h1>${
      badge ? '<span class="badge">' + esc(badge) + '</span>' : ''
    }</div><div class="meta"><span>${ic('calendar')}${range(s.createdAt, s.endedAt)}</span><i class="sep"></i><span>${
      s.turns
    }${t(' 轮执行', ' turns')} · ${s.humanMessages}${t(' 条提问', ' prompts')} · ${s.assistantMessages}${t(
      ' 条回复',
      ' replies',
    )}</span></div></div>${btn('about', ic('info') + t('数据说明', 'How to read'), 'note')}</div>
 <div class="box"><div class="both"><section><h2>${ic(done.length ? 'ok' : 'replay')}${
   done.length ? t('已完成事项', 'Completed tasks') : t('最后回复', 'Last reply')
 }${done.length ? '<span class="amt">' + done.length + '</span>' : ''}</h2><div class="results">${summary}
 ${done.length > 3 ? link('todos', t('查看全部事项', 'All items')) : ''}${
   done.length && brief ? link('replay:' + chapterId(a.lastReplyTurn), t('查看最后回复', 'View last reply')) : ''
 }</div></section>
 <section><h2 class="follow">${ic('flag')}${follow}${
   a.todos.length ? '<span class="amt">' + pending.length + '</span>' : ''
 }</h2><div class="todo">${list}
 ${
   pending.length > 3 || cancelled.length
     ? link(
         'todos',
         t('查看清单', 'All items') +
           (cancelled.length ? ' · ' + cancelled.length + t(' 项已取消', ' cancelled') : ''),
       )
     : ''
 }</div></section></div>
 <div class="stats">${statItems
   .map(([key, icon, k, v, sub]) =>
     btn(
       'stat:' + key,
       `<span class="eyebrow">${ic(icon)}${k}<span class="hintArrow">${ic('upRight')}</span></span><b class="${
         key === 'failed' && failures.length ? 'red' : ''
       }">${v}</b><small>${sub}</small>`,
       'stat',
     ),
   )
   .join('')}</div></div>
 <div class="row2"><section class="box pad" id="rounds">${barsChart()}</section><section class="box pad">${donut()}</section></div>`
  }

  function analysis() {
    const split = [
      [t('缓存读取', 'Cache reads'), s.cacheReadTokens, 'var(--steel)'],
      [t('输入（不含缓存）', 'Input (uncached)'), s.inputTokens, 'var(--teal)'],
      [t('输出', 'Output'), s.outputTokens, 'var(--amber)'],
    ]
    const peak = rounds.reduce((max, r) => Math.max(max, r.totalTokens), 0)
    const servers = cap.mcps
    const grid = servers.length
      ? `<div class="serverRow colHead"><span style="text-align:left">${t(
          '服务名称',
          'Server',
        )}</span><span></span><span>${t('调用', 'Calls')}</span><span>${t('失败', 'Fail')}</span><span>${t(
          '成功率',
          'OK %',
        )}</span><span></span></div>
 ${servers
   .map((x, i) =>
     btn(
       'server:' + i,
       `<span class="mono">${esc(x.server)}</span><span class="barline"><i style="width:${
         (100 * x.count) / servers[0].count
       }%"></i></span><b>${x.count}</b><span class="${x.errors ? 'red' : 'muted'}">${x.errors}</span><span>${pct(
         x.count - x.pending - x.errors,
         x.count,
       )}</span>${ic('right')}`,
       'serverRow',
       `title="${esc(x.server)} · ${x.tools.length}${t(' 种工具', ' tools')} · ${x.pending}${t(
         ' 次未收到结果',
         ' pending',
       )}"`,
     ),
   )
   .join('')}`
      : '<div class="empty">' + t('未调用 MCP 服务', 'No MCP calls') + '</div>'
    return `<div class="line heading"><div><h1>${pageNames.analysis}</h1><div class="meta"><span>${num(
      calls.length,
    )}${t(' 次调用', ' calls')}</span><i class="sep"></i><span>${span(s.activeDurationMs)} ${t(
      '轮内用时',
      'active',
    )}</span><i class="sep"></i><span>${span(s.idleDurationMs)} ${t(
      '轮间间隔',
      'between turns',
    )}</span></div></div>${link('jump:log', t('查看调用明细', 'View calls'))}</div>
 <div class="row2" id="breakdown"><section class="box pad"><div class="line sectionTitle"><h2>${t(
   'MCP 服务',
   'MCP servers',
 )}</h2><span class="minor">${servers.length}${t(' 个服务', ' servers')} · ${servers.reduce(
   (n, x) => n + x.tools.length,
   0,
 )}${t(' 种工具', ' tools')} · ${counts.mcp}${t(' 次调用', ' calls')}</span></div>
 <div class="serviceGrid">${grid}</div>
 <div class="serverFoot"><span class="minor">${t(
   '本次技能',
   'Skills',
 )}</span>${skillButtons()}<span style="margin-left:auto">${link(
   'files',
   t('文件操作', 'Files'),
 )}</span></div></section>
 <section class="box pad" id="cost"><div class="line costTop"><h2>${t(
   'Token 用量',
   'Token usage',
 )}</h2><b class="bigNum" title="${num(s.totalTokens)}">${s.totalTokens ? M(s.totalTokens) : '—'}</b></div>
 ${
   s.totalTokens
     ? `<div class="gauge">${split
         .filter(([, n]) => n)
         .map(
           ([v, n, color]) =>
             `<i title="${v} ${num(n)}" style="width:${(n / s.totalTokens) * 100}%;background:${color}"></i>`,
         )
         .join('')}</div>
 ${split
   .map(
     ([v, n, color]) =>
       `<div class="keyRow"><span style="background:${color}" class="dot"></span><span>${v}</span><b>${num(
         n,
       )}</b><small>${pct(n, s.totalTokens)}</small></div>`,
   )
   .join('')}
 <div class="tokenPlot">${rounds
   .map((r) =>
     btn(
       'replay:' + r.turn,
       `<span>${M(r.totalTokens, 1)}</span><i style="height:${peak ? (r.totalTokens / peak) * 55 : 0}px;min-height:${
         r.totalTokens ? 3 : 0
       }px"></i><span class="id">${R(r.turn)}</span>`,
       '',
       `title="${R(r.turn)} · ${num(r.totalTokens)} Tokens"`,
     ),
   )
   .join('')}</div>`
     : `<div class="empty">${t('未记录 Token 用量', 'No usage recorded')}</div>`
 }</section></div>
 <section class="alertLine"><span class="label">${ic('alert')}${t('失败追踪', 'Failure tracking')}</span>
 ${btn('errors:0', t('全部失败', 'All failures') + ' <b class="red">' + failures.length + '</b>' + ic('right'))}
 ${btn(
   'status:retry',
   t('同参重试成功', 'Successful retry') + ' <b class="jade">' + recovered.length + '</b>' + ic('right'),
 )}
 ${btn(
   'status:unseen',
   t('未见同参成功重试', 'No successful retry') +
     ' <b>' +
     (failures.length - recovered.length) +
     '</b>' +
     ic('right'),
 )}
 ${btn('about', ic('info') + t('判定说明', 'Definitions'), 'note')}</section>
 <section class="box" id="log"></section>`
  }
  const matchStatus = (c) =>
    f.status === 'all' ||
    (f.status === 'retry'
      ? !!c.retrySeq
      : f.status === 'unseen'
        ? c.status === 'error' && !c.retrySeq
        : c.status === f.status)
  const matchTurn = (c) => !f.r || chapterId(c.turn) === f.r
  function filtered() {
    const q = f.q.trim().toLowerCase()
    const list = calls.filter(
      (c) =>
        (f.cat === 'all' || c.category === f.cat) &&
        matchTurn(c) &&
        matchStatus(c) &&
        (!f.server || f.server === c.server) &&
        (!f.method || tool(c) === f.method) &&
        (!f.file || c.fileId === f.file) &&
        (!f.scope || c.fileOp === 'write') &&
        (!q ||
          (/^#\d+$/.test(q)
            ? c.seq === Number(q.slice(1))
            : [
                tool(c),
                c.name,
                source(c),
                groups[c.category],
                R(c.turn),
                c.fileId ? fileName(c.fileId) : '',
                c.detail,
                '#' + c.seq,
              ]
                .join(' ')
                .toLowerCase()
                .includes(q))),
    )
    if (f.sort === 'latest') list.reverse()
    if (f.sort === 'slow') list.sort((a, b) => b.durationMs - a.durationMs)
    return list
  }
  const per = 10
  function select(key, title, items) {
    return `<select aria-label="${title}" class="control ${
      f[key] !== items[0][0] ? 'set' : ''
    }" data-filter="${key}">${items
      .map(([x, v]) => `<option value="${esc(x)}" ${f[key] === x ? 'selected' : ''}>${esc(v)}</option>`)
      .join('')}</select>`
  }
  function methodFilters() {
    if (!f.server) return ''
    const methods = new Map()
    for (const c of calls)
      if (c.server === f.server && matchTurn(c) && matchStatus(c))
        methods.set(tool(c), (methods.get(tool(c)) || 0) + 1)
    if (f.method && !methods.has(f.method)) methods.set(f.method, 0)
    const ranked = [...methods].sort((a, b) => b[1] - a[1])
    return (
      '<div class="subtools"><span class="minor">' +
      t('工具排行', 'Top tools') +
      '</span>' +
      ranked
        .filter(([name], i) => i < 3 || f.allMethods || name === f.method)
        .map(([name, n]) =>
          btn('method:' + name, esc(name) + ' <small>' + n + '</small>', f.method === name ? 'active' : ''),
        )
        .join('') +
      (ranked.length > 3
        ? btn('moretools', f.allMethods ? t('收起', 'Less') : t('全部 ', 'All ') + ranked.length, 'link')
        : '') +
      '</div>'
    )
  }
  function filterBar() {
    const list = calls.filter((c) => matchTurn(c) && matchStatus(c))
    const tabs = {
      all: t('全部', 'All'),
      skill: groups.skill,
      mcp: 'MCP',
      agent: t('协作', 'Agents'),
      command: groups.command,
      builtin: groups.builtin,
    }
    return `<div class="logTop"><div class="line"><div class="hgroup"><h2>${t(
      '调用明细',
      'Call details',
    )}</h2><span class="minor" id="currentTotal"></span></div>${btn('reset', t('清除筛选', 'Reset'), 'reset')}</div>
 <div class="filters"><div class="tabs">${Object.entries(tabs)
   .map(([k, v]) =>
     btn(
       'filter:' + k,
       v + ' <b>' + num(k === 'all' ? list.length : list.filter((c) => c.category === k).length) + '</b>',
       k === f.cat ? 'active' : '',
       `aria-pressed="${k === f.cat}"`,
     ),
   )
   .join('')}</div>
 ${
   f.file || f.scope || (f.method && !f.server)
     ? `<div class="scope">${btn(
         'clearfile',
         esc(f.file ? fileName(f.file) : f.method || t('全部写入', 'All writes')) + ic('close'),
         'tag',
       )}</div>`
     : ''
 }</div>
 <div class="filter2"><label class="control search">${ic('search')}<input type="search" id="q" placeholder="${t(
   '搜索工具名、服务或编号',
   'Tool, server or #',
 )}" aria-label="${t('搜索调用', 'Search calls')}" value="${esc(f.q)}"></label>
 ${select('r', t('选择轮次', 'Turn'), [
   [0, t('所有轮次', 'All turns')],
   ...chapters.map((r) => [r.turn, label(r.turn) + ' ' + r.name.slice(0, 20)]),
 ])}
 ${
   f.cat === 'mcp' || f.server
     ? select('server', t('MCP 服务', 'MCP server'), [
         ['', t('全部服务', 'All servers')],
         ...cap.mcps.map((s) => [s.server, s.server]),
       ])
     : ''
 }
 ${select('status', t('调用状态', 'Status'), [
   ['all', t('全部状态', 'All statuses')],
   ['error', t('仅看失败', 'Failed')],
   ['retry', t('同参重试成功', 'Successful retry')],
   ['unseen', t('未见同参成功重试', 'No successful retry')],
   ['ok', t('仅看成功', 'Succeeded')],
   ['pending', t('未收到结果', 'No result')],
 ])}
 ${select('sort', t('排序', 'Sort'), [
   ['order', t('时间正序', 'Oldest first')],
   ['latest', t('时间倒序', 'Latest first')],
   ['slow', t('耗时最长', 'Slowest first')],
 ])}
 </div>${methodFilters()}</div><div id="records"></div>`
  }
  const statusView = (c) =>
    `<span class="status ${
      c.retrySeq || c.status === 'pending' ? 'orange' : c.status === 'error' ? 'red' : 'jade'
    }"><i class="dot"></i>${stateLabel(c)}</span>`
  function extra(c) {
    const next = c.retrySeq ? calls[c.retrySeq - 1] : null
    const statement = next
      ? time(next.time, true) + t(' 用相同参数重试成功', ' succeeded with identical arguments')
      : c.status === 'error'
        ? t(
            '本轮未见同参成功重试，无法据此判断任务是否解决。',
            'No successful identical retry recorded in this turn.',
          )
        : stateLabel(c)
    return `<div class="callExtra"><div><b class="mono">#${c.seq} · ${esc(source(c))} / ${esc(tool(c))}</b>${
      c.fileId ? ' · ' + esc(fileName(c.fileId)) : ''
    }
 <p>${c.time ? date(c.time) + ' ' + time(c.time, true) : '—'} · ${elapsed(c)}${
   c.detail ? ' · ' + esc(c.detail) : ''
 }</p>
 <p>${c.status === 'error' ? esc(cause(c)) + ' · ' : ''}${statement}</p></div>
 <div class="flex">${next ? btn('find:' + next.seq, t('定位重试 #', 'Go to retry #') + next.seq, 'btn') : ''}${link(
   'locate:' + c.seq,
   t('查看对话', 'Replay'),
 )}</div></div>`
  }
  function fillRows() {
    const list = filtered(),
      pages = Math.max(1, Math.ceil(list.length / per))
    f.page = Math.max(1, Math.min(pages, f.page))
    const offset = (f.page - 1) * per
    $('#currentTotal').textContent = num(list.length) + ' / ' + num(calls.length) + t(' 次', ' calls')
    $('#records').innerHTML = !list.length
      ? `<div class="empty">${ic('search')}<span>${
          calls.length ? t('没有符合条件的调用', 'No matching calls') : t('未记录工具调用', 'No tool calls')
        }</span>${calls.length ? btn('reset', t('清除筛选', 'Reset'), 'link') : ''}</div>`
      : `<div class="details hdr"><span>${t('时间', 'Time')}</span><span>${t('轮次', 'Turn')}</span><span>${t(
          '来源',
          'Source',
        )}</span><span>${t('工具 / 操作', 'Tool / action')}</span><span>${t(
          '状态',
          'Status',
        )}</span><span class="toRight">${t('耗时', 'Duration')}</span><span></span></div>
 ${list
   .slice(offset, offset + per)
   .map(
     (c) => `<div class="details toolRow ${f.detail === c.seq ? 'current' : ''}" data-row="${c.seq}">
 <span class="time" title="${c.time ? date(c.time) : ''}">${time(c.time, true)}</span>${btn(
   'locate:' + c.seq,
   label(chapterId(c.turn)),
   'id',
 )}
 <span class="source mono">${esc(source(c))}</span>${btn(
   'detail:' + c.seq,
   `<span>${esc(tool(c))}${c.fileId ? ' · ' + esc(fileName(c.fileId)) : ''}</span>${ic('down')}`,
   'method mono',
   `aria-expanded="${f.detail === c.seq}" title="${t('查看调用 #', 'View call #')}${c.seq}"`,
 )}
 ${statusView(c)}<span class="toRight elapsed">${elapsed(c)}</span>${btn(
   'locate:' + c.seq,
   t('看对话', 'Replay') + ic('upRight'),
   'link',
 )}</div>${f.detail === c.seq ? extra(c) : ''}`,
   )
   .join('')}
 <div class="pagination"><small>${offset + 1}–${Math.min(offset + per, list.length)} / ${num(list.length)}${t(
   ' 条',
   ' calls',
 )}</small><div class="flex">
 ${btn('p:1', t('首页', 'First'), 'reset', f.page === 1 ? 'disabled' : '')}${btn(
   'p:' + (f.page - 1),
   ic('left'),
   'icon',
   `aria-label="${t('上一页', 'Previous')}" ${f.page === 1 ? 'disabled' : ''}`,
 )}
 <span>${f.page} / ${pages}</span>${btn(
   'p:' + (f.page + 1),
   ic('right'),
   'icon',
   `aria-label="${t('下一页', 'Next')}" ${f.page === pages ? 'disabled' : ''}`,
 )}
 ${btn('p:' + pages, t('末页', 'Last'), 'reset', f.page === pages ? 'disabled' : '')}</div></div>`
  }
  function fillLog() {
    $('#log').innerHTML = filterBar()
    fillRows()
  }

  function message(entry, final) {
    const human = entry.role === 'human',
      ai = entry.role === 'assistant'
    const role = labels.role[entry.role]
    const title = `<div class="chapterHead"><span class="avatar ${ai ? 'ai' : ''}">${ic(
      human ? 'person' : ai ? 'spark' : 'doc',
    )}</span><b>${esc(role)}</b><small>${time(entry.time, true)}</small>${
      final ? '<span class="tag">' + t('本轮最后回复', 'Last reply') + '</span>' : ''
    }${entry.truncated ? '<span class="orange">' + esc(labels.truncated) + '</span>' : ''}</div>`
    const content = `<div class="storyBody ${human ? 'quote' : ''}">${blocksToHtml(entry.blocks, labels)}</div>`
    if (mode === 'digest' && !final && !human && !ai)
      return `<details class="fold"><summary>${esc(role)} · ${esc(
        previewText(entry.blocks).slice(0, 68),
      )}</summary>${title}${content}</details>`
    if (mode === 'digest' && entry.text.length > 1600 && !final)
      return (
        title +
        `<details class="fold"><summary>${esc(previewText(entry.blocks).slice(0, 90))}… · ${t(
          '展开全文',
          'Read more',
        )}</summary>${content}</details>`
      )
    return title + content
  }
  function replay() {
    const idx = chapters.findIndex((r) => r.turn === round),
      r = chapters[idx],
      c = focus ? calls[focus - 1] : null
    const modes = { digest: t('精读', 'Digest'), full: t('全量', 'Full'), qa: t('只看问答', 'Q&A') }
    const head = `<div class="line heading"><div><h1>${pageNames.replay}</h1><div class="meta">${s.turns}${t(
      ' 轮执行',
      ' turns',
    )} · ${s.humanMessages}${t(' 条提问', ' prompts')} · ${s.assistantMessages}${t(' 条回复', ' replies')}</div></div>
 <div class="switch">${Object.entries(modes)
   .map(([key, v]) => btn('mode:' + key, v, mode === key ? 'active' : '', `aria-pressed="${mode === key}"`))
   .join('')}</div></div>
 ${back ? `<div class="trail">${btn('back', ic('back') + back.text, 'link')}</div>` : ''}`
    if (!r) return head + '<div class="box empty">' + t('没有可回放的消息', 'No messages to replay') + '</div>'
    const rail = chapters
      .map((x) =>
        btn(
          'round:' + x.turn,
          `<span><b class="id">${label(x.turn)}</b><span class="chapterName">${esc(
            x.name,
          )}</span></span><small><span>${x.durationMs == null ? '—' : span(x.durationMs)} · ${x.toolCalls}${t(
            ' 次调用',
            ' calls',
          )}</span>${x.errors ? '<b class="red">' + x.errors + t(' 失败', ' failed') + '</b>' : ''}</small>`,
          x === r ? 'active' : '',
          `title="${esc(x.name)}" ${x === r ? 'aria-current="step"' : ''}`,
        ),
      )
      .join('')
    const entries = messagesByTurn.get(round) || []
    const final = entries.findLast((x) => x.role === 'assistant')
    const body = []
    let progress = []
    function flush() {
      if (progress.length)
        body.push(
          `<details class="fold"><summary>${t('过程消息 ', 'Progress ')}${progress.length} · ${esc(
            previewText(progress[0].blocks).slice(0, 55),
          )}</summary>${progress.map((x) => message(x, false)).join('')}</details>`,
        )
      progress = []
    }
    for (const item of entries) {
      if (mode === 'qa' && item.role !== 'human' && item !== final) continue
      if (mode === 'digest' && item.role === 'assistant' && item !== final) {
        progress.push(item)
        continue
      }
      flush()
      body.push(message(item, item === final))
    }
    flush()
    const proof =
      c && chapterId(c.turn) === round
        ? `<div class="proof"><b>${t('已定位到本轮调用 #', 'Located call #')}${c.seq}</b><span class="mono">${time(
            c.time,
            true,
          )} · ${esc(source(c))} / ${esc(tool(c))} · ${elapsed(c)}</span>${
            c.detail ? '<p>' + esc(c.detail) + '</p>' : ''
          }<div class="traceStatus">${statusView(c)}${c.status === 'error' ? esc(cause(c)) : ''}</div></div>`
        : ''
    const endLabel = r.ended
      ? labels.reason[r.reason] || r.reason || t('已结束', 'Ended')
      : t('未记录结束', 'No end recorded')
    return (
      head +
      `<div class="replay"><nav class="rail box" aria-label="${t(
        '选择轮次',
        'Select turn',
      )}">${rail}</nav><article class="story box">
 <div class="intro"><div><h2><span class="id">${label(r.turn)}</span>${esc(r.name)}</h2>${
   round === -1
     ? ''
     : `<div class="meta">${range(r.startedAt, r.endedAt)} · ${span(r.durationMs)} · ${esc(endLabel)}${
         r.totalTokens ? ' · ' + M(r.totalTokens) + ' Token' : ''
       }</div>`
 }</div>${link('byround:' + round, r.toolCalls + t(' 次调用', ' calls'))}</div>
 ${proof}${body.join('') || `<div class="empty">${t('当前视图没有可显示的消息', 'No messages in this view')}</div>`}
 ${
   a.transcriptDropped
     ? `<p class="orange">${t('正文达到上限，末尾省略 ', 'Transcript limit reached. Omitted ')}${
         a.transcriptDropped
       }${t(' 条消息', ' messages')}</p>`
     : ''
 }
 <div class="stepStats">${r.mcp ? btn('roundmcp:' + round, 'MCP ' + count(r.mcp), 'btn') : ''}${
   r.successfulWrites ? btn('roundwrites:' + round, t('成功写入 ', 'Writes ') + count(r.successfulWrites), 'btn') : ''
 }${r.errors ? btn('errors:' + round, t('调用失败 ', 'Failures ') + count(r.errors), 'btn red') : ''}</div>
 <div class="line storyNav">${btn(
   'round:' + chapters[idx - 1]?.turn,
   ic('left') + t('上一轮', 'Previous'),
   'btn',
   idx === 0 ? 'disabled' : '',
 )}${btn('top', t('回到顶部', 'Top'), 'link')}${btn(
   'round:' + chapters[idx + 1]?.turn,
   t('下一轮', 'Next') + ic('right'),
   'btn',
   idx === chapters.length - 1 ? 'disabled' : '',
 )}</div></article></div>`
    )
  }
  function scrollToPart(id) {
    const target = $('#' + id)
    if (target)
      root.scrollTop +=
        target.getBoundingClientRect().top - root.getBoundingClientRect().top - $('header').offsetHeight - 12
  }
  function view(name, y = 0) {
    page = name
    nav()
    app.innerHTML = page === 'overview' ? overview() : page === 'analysis' ? analysis() : replay()
    if (page === 'analysis') fillLog()
    if (page === 'replay') {
      const rail = $('.rail'),
        b = $('.rail .active')
      if (b) {
        rail.scrollLeft = b.offsetLeft - rail.offsetLeft - 10
        rail.scrollTop = b.offsetTop - rail.offsetTop - 10
      }
      void renderCharts()
    }
    root.scrollTop = y
  }
  function showCalls(options = {}) {
    f = { ...fresh(), ...options }
    back = null
    if (page !== 'analysis') view('analysis')
    else fillLog()
    scrollToPart('log')
  }
  function jumpRound(n, call = 0) {
    if (page !== 'replay')
      back = {
        from: page,
        y: root.scrollTop,
        text:
          page === 'overview'
            ? t('返回概览', 'Back to overview')
            : call
              ? t('返回调用明细', 'Back to calls')
              : t('返回执行分析', 'Back to analysis'),
        row: call,
        chart: $('#rounds .roundChart')?.scrollTop,
        plot: $('.tokenPlot')?.scrollLeft,
      }
    focus = call
    round = n
    view('replay')
  }
  function theme(value) {
    root.dataset.tone = value
    $('#theme').innerHTML = ic(value === 'dark' ? 'sun' : 'moon')
    $('#theme').title =
      value === 'dark' ? t('切换到浅色主题', 'Use light theme') : t('切换到深色主题', 'Use dark theme')
    $('#theme').setAttribute('aria-label', $('#theme').title)
    if (page === 'replay') void renderCharts()
  }
  function notice(s) {
    const box = $('.toast')
    box.hidden = false
    box.textContent = s
    clearTimeout(timer)
    timer = setTimeout(() => {
      box.hidden = true
    }, 2400)
  }
  function openDialog(title, body) {
    $('#dTitle').textContent = title
    $('#dBody').innerHTML = body
    if (!dialog.open) dialog.showModal()
    dialog.scrollTop = 0
  }
  function about() {
    openDialog(
      t('数据说明', 'How to read this report'),
      `<h3>${t('会话与待办', 'Conversation and tasks')}</h3>
 <p>${t(
   '最后回复取自助手正文。已完成、待跟进、已取消来自最后一次写入成功的待办清单，轮次指同一事项最近一次状态变化。清单状态不代表人工验收结果。',
   'The last reply is assistant prose. The latest acknowledged checklist supplies task states. Turn numbers identify the latest state change. Completion does not establish acceptance.',
 )}</p>
 <h3>${t('时间和 Token', 'Time and tokens')}</h3><p>${t(
   '执行用时合并了重叠的轮次区间，包含工具执行和等待。跨度从首轮开始到末轮结束。未结束的轮次按已记录的时间计算。Token 优先使用每步记录的总量，缺失时合计输入、输出和缓存读取。',
   'Execution combines overlapping turn intervals, including waits. Span runs from the first start to the last end or latest event. Token totals use logged totals, falling back to input, output and cache reads.',
 )}</p>
 <h3>${t('写入与协作', 'Writes and collaboration')}</h3><p>${t(
   '只有收到成功回执的写入或编辑才计入成功写入。文件按原始路径区分，页面只展示缩短路径和编号。协作包含委派、检查、通信等操作。',
   'Writes require a successful result. Files are grouped by original path and displayed with shortened paths and IDs. Agent operations include delegation, checks and messages.',
 )}</p>
 <h3>${t('失败与重试', 'Errors and retries')}</h3><p>${t(
   '成功率为成功回执数除以全部调用数。失败回执之后，同一轮用相同工具和原始参数再次调用并成功，才标记为同参重试成功。其余失败不能直接推断任务未解决。',
   'Success rate is acknowledged successes divided by all calls. A retry must start after the failure with the same turn, tool and arguments. Other failures do not establish the task outcome.',
 )}</p>
 <h3>${t('快照信息', 'Snapshot')}</h3><p class="mono">${esc(s.id)} · ${date(a.generatedAt)} ${time(
   a.generatedAt,
   true,
 )}${s.cwd ? ' · ' + esc(s.cwd) : ''}</p>
 ${btn('copyid', t('复制会话 ID', 'Copy session ID'), 'btn')}`,
    )
  }
  function files() {
    openDialog(
      t('文件操作', 'File operations'),
      `<p>${s.writeFileCount}${t(' 个文件写入成功', ' files written')} · ${s.successfulWrites}${t(
        ' 次成功',
        ' successful',
      )} · ${failedWrites}${t(' 次失败', ' failed')} · ${pendingWrites}${t(' 次待确认', ' pending')}</p>
 <div class="line" style="margin-top:13px">${link('writes', t('查看全部写入操作', 'All write attempts'))}</div>
 <div class="fileList"><div class="fileLine muted"><span style="text-align:left">${t(
   '文件与读取次数',
   'File and reads',
 )}</span><span>${t('成功', 'OK')}</span><span>${t('失败', 'Fail')}</span><span>${t('待确认', 'Pending')}</span></div>
 ${
   a.files
     .map((x) =>
       btn(
         'file:' + x.id,
         `<span class="mono">${esc(fileName(x.id))}<small>${t('读取 ', 'Read ')}${x.reads} · ${t(
           '检索 ',
           'Search ',
         )}${x.searches}</small></span><b>${x.writes}</b><span class="${x.failedWrites ? 'red' : 'muted'}">${
           x.failedWrites
         }</span><span>${x.pendingWrites}</span>${ic('right')}`,
         'fileLine',
       ),
     )
     .join('') || '<div class="empty">' + t('没有文件记录', 'No file operations') + '</div>'
 }</div>`,
    )
  }
  function save(ext) {
    if (desktop) return desktop.download(ext)
    const url = URL.createObjectURL(
      new Blob([ext === 'html' ? original : payload.markdown], {
        type: (ext === 'html' ? 'text/html' : 'text/markdown') + ';charset=utf-8',
      }),
    )
    const a = document.createElement('a')
    a.href = url
    a.download = payload.fileNames[ext]
    document.body.append(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 60000)
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text)
      notice(t('已复制', 'Copied'))
    } catch {
      openDialog(t('选择文本后复制', 'Select and copy'), `<textarea id="copyable" readonly>${esc(text)}</textarea>`)
      $('#copyable').select()
    }
  }
  function showMenu(open) {
    $('#menu').hidden = !open
    $('#export').setAttribute('aria-expanded', String(open))
  }

  function doAction(action) {
    const [cmd, ...rest] = action.split(':'),
      arg = rest.join(':'),
      n = Number(arg)
    if (cmd !== 'menu') showMenu(false)
    if (dialog.open && cmd !== 'close' && !cmd.startsWith('lan')) dialog.close()
    switch (cmd) {
      case 'view':
        if (page !== arg) {
          back = null
          focus = 0
        }
        view(arg)
        break
      case 'theme':
        manual = true
        theme(root.dataset.tone === 'dark' ? 'light' : 'dark')
        break
      case 'menu':
        showMenu($('#menu').hidden)
        break
      case 'close':
        dialog.close()
        break
      case 'about':
        about()
        break
      case 'save':
        save(arg)
        break
      case 'copy':
        void copy(payload.markdown)
        break
      case 'copyid':
        void copy(s.id)
        break
      case 'preview':
        openDialog(
          t('Markdown 预览', 'Markdown preview'),
          btn('save:md', ic('download') + t('下载 Markdown', 'Download Markdown'), 'btn') +
            btn('copy', ic('copy') + t('复制', 'Copy'), 'btn') +
            '<pre>' +
            esc(payload.markdown) +
            '</pre>',
        )
        break
      case 'metric':
        metric = arg
        $('#rounds').classList.add('switching')
        $('#rounds').innerHTML = barsChart()
        break
      case 'stat':
        if (arg === 'time') {
          metric = 'durationMs'
          $('#rounds').innerHTML = barsChart()
          scrollToPart('rounds')
        } else if (arg === 'files') files()
        else if (arg === 'tokens') {
          view('analysis')
          scrollToPart('cost')
        } else showCalls({ status: arg === 'failed' ? 'error' : 'all' })
        break
      case 'todos':
        openDialog(
          t('待办记录', 'Checklist'),
          a.todos
            .map((x) =>
              btn(
                'replay:' + chapterId(x.turn),
                '<span>' +
                  esc(labels.status[x.status]) +
                  '</span><span>' +
                  esc(x.content) +
                  '</span>' +
                  ticket(x.turn),
                'result',
              ),
            )
            .join(''),
        )
        break
      case 'files':
        files()
        break
      case 'writes':
        showCalls({ scope: 'write', cat: 'builtin' })
        break
      case 'file':
        showCalls({ file: n, cat: 'builtin' })
        break
      case 'cat':
        showCalls({ cat: arg })
        break
      case 'server':
        showCalls({ cat: 'mcp', server: cap.mcps[n].server })
        break
      case 'method':
        f.method = f.method === arg ? '' : arg
        f.page = 1
        f.detail = 0
        fillLog()
        break
      case 'moretools':
        f.allMethods = !f.allMethods
        fillLog()
        break
      case 'skill':
        showCalls({ cat: 'skill', method: cap.skills[n].name })
        break
      case 'errors':
        showCalls({ r: n, status: 'error' })
        break
      case 'status':
        showCalls({ status: arg })
        break
      case 'jump':
        scrollToPart(arg)
        break
      case 'top':
        root.scrollTop = 0
        break
      case 'replay':
        jumpRound(n)
        break
      case 'round':
        round = n
        focus = 0
        view('replay')
        break
      case 'mode':
        mode = arg
        view('replay')
        break
      case 'byround':
        showCalls({ r: n })
        break
      case 'roundmcp':
        showCalls({ r: n, cat: 'mcp' })
        break
      case 'roundwrites':
        showCalls({ r: n, cat: 'builtin', scope: 'write', status: 'ok' })
        break
      case 'locate':
        jumpRound(chapterId(calls[n - 1].turn), n)
        break
      case 'back':
        if (back) {
          const prev = back
          back = null
          focus = 0
          view(prev.from, prev.y)
          if (prev.row) $('[data-row="' + prev.row + '"]')?.classList.add('current')
          if (prev.chart) $('.roundChart').scrollTop = prev.chart
          if (prev.plot) $('.tokenPlot').scrollLeft = prev.plot
        }
        break
      case 'filter':
        Object.assign(f, { cat: arg, server: '', method: '', page: 1, detail: 0, file: 0, scope: '' })
        fillLog()
        break
      case 'reset':
        f = fresh()
        fillLog()
        break
      case 'clearfile':
        Object.assign(f, { file: 0, scope: '', method: '', page: 1, detail: 0 })
        fillLog()
        break
      case 'p':
        f.page = n
        f.detail = 0
        fillRows()
        scrollToPart('log')
        break
      case 'detail':
        f.detail = f.detail === n ? 0 : n
        fillRows()
        if (f.detail) $('.callExtra')?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
        break
      case 'find':
        showCalls({ q: '#' + n, detail: n })
        break
      default:
        desktop?.action(cmd)
    }
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-do]'),
      row = e.target.closest('[data-row]')
    if (b) {
      doAction(b.dataset.do)
      return
    }
    if (row) {
      doAction('detail:' + row.dataset.row)
      return
    }
    if (!e.target.closest('#menu')) showMenu(false)
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect()
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dialog.close()
    }
  })
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('#menu').hidden) {
      showMenu(false)
      $('#export').focus()
    }
  })
  root.addEventListener('input', (e) => {
    if (e.target.id === 'q') {
      f.q = e.target.value
      f.page = 1
      f.detail = 0
      fillRows()
    }
  })
  root.addEventListener('change', (e) => {
    const k = e.target.dataset.filter
    if (!k) return
    if (k === 'server') {
      f.method = ''
      f.allMethods = false
    }
    f[k] = k === 'r' ? Number(e.target.value) : e.target.value
    f.page = 1
    f.detail = 0
    fillLog()
  })
  function center(k) {
    if (!$('#ringNum')) return
    $('#ringNum').textContent = k ? num(counts[k]) : num(calls.length)
    $('#ringLabel').textContent = k
      ? groups[k] + ' · ' + pct(counts[k], calls.length)
      : t('总调用次数', 'Total calls')
  }
  app.addEventListener('pointerover', (e) => {
    const ring = e.target.closest('[data-ring]')
    if (ring) center(ring.dataset.ring)
  })
  app.addEventListener('pointerout', (e) => {
    if (e.target.closest('[data-ring]')) center()
  })
  $('#export').innerHTML = ic('download') + t('导出', 'Export') + ic('down')
  $('#menu').innerHTML =
    btn('save:html', ic('code') + t('下载 HTML', 'Download HTML')) +
    btn('preview', ic('doc') + t('预览 Markdown', 'Preview Markdown')) +
    btn('save:md', ic('download') + t('下载 Markdown', 'Download Markdown')) +
    btn('copy', ic('copy') + t('复制 Markdown', 'Copy Markdown'))
  $('.dHead button').innerHTML = ic('close')
  $('.foot .minor').textContent =
    t('DSH 会话复盘 · 生成于 ', 'DSH recap · Generated ') + date(a.generatedAt) + ' ' + time(a.generatedAt, true)
  let manual = false
  const system = matchMedia('(prefers-color-scheme: dark)')
  function syncTheme() {
    if (!manual)
      theme((desktop ? document.body.hasAttribute('data-ds-dark-theme') : system.matches) ? 'dark' : 'light')
  }
  const observer = new MutationObserver(syncTheme)
  if (desktop) observer.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
  else system.addEventListener('change', syncTheme, { signal: cleanup.signal })
  syncTheme()
  view('overview')
  desktop?.init({ $, openDialog, dialog, notice, btn, ic, copy, esc, t, signal: cleanup.signal })
  return () => {
    cleanup.abort()
    observer.disconnect()
    clearTimeout(timer)
    shadow.replaceChildren()
  }
}

// DSH desktop entry
window.__ModuleLoader__.load({
  id: '@local/dsh-share',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const NS = 'dsh-share'
    /** The Conversation View this plugin occupies. */
    const VIEW_ID = 'share'
    /** After the shipped views (chat 0, trajectory 10, context 20, fleet 30). */
    const VIEW_ORDER = 40

    // DSH keeps the chat editor mounted beside the active view. Hide only
    // its fallback, so approvals and questions can still occupy that seat.
    const sessionOutlet = '[data-conversation-scroll] > [data-slot="conversation.session"]'
    // DSH list slots wrap the active view in a display:contents data-slot-item.
    const shareView = '[data-slot="conversation.view"] [data-dsh-share-layout]'
    const shareLayout = `
      ${sessionOutlet} > :has(> ${shareView}) {
        flex: 1 1 0;
        min-height: 0;
        overflow: hidden;
      }
      ${sessionOutlet}:has(> * > ${shareView}) ~ [data-composer-seat]
        [data-chain-overlay-fallback="conversation.composer"] {
        display: none !important;
      }
    `

    const zh = {
      'view.tab': '分享会话',
      'action.retry': '重试',
      'state.loading': '正在读取这次对话的日志…',
      'state.error': '读取失败',
      'state.noSession': '当前没有选中的会话。',
    }
    const en = {
      'view.tab': 'Share',
      'action.retry': 'Retry',
      'state.loading': 'Reading this conversation\u2019s log\u2026',
      'state.error': 'Could not read it',
      'state.noSession': 'No Session is selected.',
    }

    /** Resolve a Host route against the directory the page is served from. */
    function api(pathname) {
      const relative = String(pathname ?? '').replace(/^\/+/, '')
      if (typeof document === 'undefined') return `/${relative}`
      try {
        const url = new URL(relative, document.baseURI)
        return `${url.pathname}${url.search}`
      } catch {
        return `/${relative}`
      }
    }

    /** The absolute address of one Session's read-only page on THIS machine. */
    function localPageUrl(sessionId, lang) {
      const path = `dsh-share/page?sessionId=${encodeURIComponent(sessionId)}&lang=${encodeURIComponent(lang)}`
      if (typeof document === 'undefined') return `/${path}`
      try {
        return new URL(path, document.baseURI).href
      } catch {
        return `/${path}`
      }
    }

    /** A route on this machine's Host, resolved against the app's own base. */
    function hostUrl(pathname) {
      const relative = String(pathname ?? '').replace(/^\/+/, '')
      if (typeof document === 'undefined') return `/${relative}`
      try {
        return new URL(relative, document.baseURI).href
      } catch {
        return `/${relative}`
      }
    }

    async function getAnalysis(sessionId, lang) {
      const query = `?sessionId=${encodeURIComponent(sessionId)}&lang=${encodeURIComponent(lang)}`
      const response = await fetch(api(`dsh-share/api/analysis${query}`), { cache: 'no-store' })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      if (!body.analysis || typeof body.analysis !== 'object') {
        throw new Error('the Host returned no analysis')
      }
      return body
    }

    /** Ask the Host to publish one frozen snapshot on the LAN. */
    async function startLanShare(sessionId, lang, minutes) {
      const response = await fetch(api('dsh-share/api/lan/start'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, lang, minutes }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      return body
    }

    async function stopLanShare(token) {
      const response = await fetch(api('dsh-share/api/lan/stop'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token }),
      })
      const body = await response.json().catch(() => null)
      if (!response.ok || body?.ok !== true) throw new Error(body?.error ?? `HTTP ${response.status}`)
      return body
    }

    async function readLanStatus() {
      try {
        const response = await fetch(api('dsh-share/api/lan/status'), { cache: 'no-store' })
        const body = await response.json().catch(() => null)
        return body?.ok === true ? body : null
      } catch {
        return null
      }
    }

    function useLocaleTick(locale) {
      const [, setTick] = useState(0)
      useEffect(() => {
        if (!locale || typeof locale.subscribe !== 'function') return undefined
        return locale.subscribe(() => setTick((value) => value + 1))
      }, [locale])
    }

    function createDesktop(sessionId, lang, refresh) {
      let ui,
        lan = null,
        busy = false,
        expires,
        revision = 0,
        minutes = 30
      const preview = localPageUrl(sessionId, lang)
      function updateLink(next) {
        if (ui.signal.aborted) return
        const { $, t } = ui
        clearTimeout(expires)
        lan = next
        $('[data-do="lan"]').textContent = lan
          ? t('管理局域网链接', 'Manage LAN link')
          : t('局域网分享', 'Share on LAN')
        $('#export').classList.toggle('live', !!lan)
        if (lan)
          expires = setTimeout(
            () => {
              updateLink(null)
              if (ui.dialog.open && $('#shareSettings')) showLan()
              ui.notice(t('链接已到期', 'Link expired'))
            },
            Math.max(0, lan.expiresAt - Date.now()),
          )
      }
      function showLan(error = '') {
        if (ui.signal.aborted) return
        const { openDialog, btn, esc, t } = ui
        const disabled = busy ? 'disabled' : ''
        const contents = lan
          ? `<p>${t('只读快照 · 到期时间 ', 'Read-only snapshot · Expires ')}${new Date(
              lan.expiresAt,
            ).toLocaleString()}</p>
   <p><code>${esc(lan.url)}</code></p>
   <p>${btn('lancopy', t('复制链接', 'Copy link'), 'primary', disabled)} ${btn(
     'lanstop',
     t('停止分享', 'Stop sharing'),
     'btn',
     disabled,
   )}</p>
   ${lan.urls?.length > 1 ? '<p>' + esc(lan.urls.slice(1).join(' · ')) + '</p>' : ''}`
          : `<p>${t(
              '生成后，同一网络中拿到链接的人可查看这份快照，包括对话、系统上下文和调用摘要。到期或停止分享后链接失效。',
              'Anyone on your network with the link can read this snapshot, including messages, system context and call summaries, until expiry or revocation.',
            )}</p>
   <p><select class="control" id="minutes" aria-label="${t('有效期', 'Expires in')}" ${disabled}>${[10, 30, 60, 180]
     .map((v) => `<option value="${v}" ${minutes === v ? 'selected' : ''}>${v}${t(' 分钟', ' min')}</option>`)
     .join('')}</select>
   ${btn(
     'lanstart',
     busy ? t('正在开启…', 'Starting…') : t('生成局域网链接', 'Create LAN link'),
     'primary',
     disabled,
   )}</p>`
        openDialog(
          t('局域网分享', 'Share on LAN'),
          '<div id="shareSettings">' +
            contents +
            '<p role="status" id="shareMessage" class="red">' +
            esc(error) +
            '</p></div>',
        )
      }
      return {
        init(api) {
          ui = api
          const { $, btn, t, ic, signal } = api
          $('#menu').insertAdjacentHTML(
            'beforeend',
            '<hr>' +
              btn('open', ic('upRight') + t('本机预览', 'Local preview')) +
              btn('refresh', ic('spark') + t('刷新数据', 'Refresh')) +
              btn('copyid', ic('copy') + t('复制会话 ID', 'Copy session ID')) +
              btn('lan', t('局域网分享', 'Share on LAN')),
          )
          signal.addEventListener('abort', () => clearTimeout(expires))
          void readLanStatus().then((status) => {
            if (signal.aborted || revision || !status?.listening) return
            const own = status.shares?.find(
              (item) => item.sessionId === sessionId && item.urls?.length && item.expiresAt > Date.now(),
            )
            if (own) {
              updateLink({ ...own, url: own.urls[0] })
              if (ui.dialog.open && $('#shareSettings')) showLan()
            }
          })
        },
        download(kind) {
          const route = kind === 'md' ? 'md' : 'page'
          const anchor = document.createElement('a')
          anchor.href = hostUrl(
            `dsh-share/${route}?sessionId=${encodeURIComponent(sessionId)}&lang=${encodeURIComponent(
              lang,
            )}&download=1`,
          )
          anchor.rel = 'noopener'
          document.body.appendChild(anchor)
          try {
            anchor.click()
          } finally {
            anchor.remove()
          }
        },
        async action(cmd) {
          const { $, dialog, t, signal } = ui
          if (cmd === 'open') {
            window.open(preview, '_blank', 'noopener')
            return
          }
          if (cmd === 'refresh') {
            refresh()
            return
          }
          if (cmd === 'lan') {
            showLan()
            return
          }
          if (cmd === 'lancopy' && lan) {
            try {
              await navigator.clipboard.writeText(lan.url)
              $('#shareMessage').textContent = t('已复制', 'Copied')
            } catch {
              const value = $('#shareSettings code')
              if (value) window.getSelection()?.selectAllChildren(value)
            }
            return
          }
          if (busy || !['lanstart', 'lanstop'].includes(cmd)) return
          revision += 1
          busy = true
          minutes = Number($('#minutes')?.value) || minutes
          showLan()
          let error = ''
          try {
            if (cmd === 'lanstart') {
              const next = await startLanShare(sessionId, lang, minutes)
              if (!next.url) throw Error(t('没有可用的局域网地址', 'No LAN address available'))
              updateLink(next)
            } else if (lan) {
              await stopLanShare(lan.token)
              updateLink(null)
            }
          } catch (e) {
            error = e?.message || String(e)
          } finally {
            busy = false
            if (!signal.aborted) {
              if (dialog.open && $('#shareSettings')) showLan(error)
              else
                ui.notice(
                  error || (lan ? t('局域网链接已开启', 'LAN link created') : t('已停止分享', 'Sharing stopped')),
                )
            }
          }
        },
      }
    }
    function ShareView(props) {
      useLocaleTick(props.locale)
      const { t } = props,
        lang = String(props.lang() || 'zh'),
        sessionId = String(props.sessionId || '')
      const [version, refresh] = React.useReducer((x) => x + 1, 0)
      const [result, setResult] = useState(null)
      const ref = useRef(null)
      const key = JSON.stringify([sessionId, lang, version])
      const current = result?.key === key ? result : null
      useEffect(() => {
        if (!sessionId) return
        let active = true
        getAnalysis(sessionId, lang).then(
          (data) => {
            if (active) setResult({ key, data })
          },
          (failure) => {
            if (active) setResult({ key, error: failure?.message || String(failure) })
          },
        )
        return () => {
          active = false
        }
      }, [sessionId, lang, key])
      useEffect(() => {
        if (!current?.data || !ref.current) return
        return mountRecap(ref.current, current.data, createDesktop(sessionId, lang, refresh))
      }, [current, sessionId, lang])
      if (current?.data)
        return h('div', {
          ref,
          style: { height: '100%', minHeight: 0, minWidth: 0, flex: '1 1 auto', width: '100%' },
        })
      return h(
        'div',
        {
          role: 'status',
          style: { padding: '32px 24px', fontSize: 14, color: 'var(--dsw-alias-label-primary, inherit)' },
        },
        !sessionId
          ? t('state.noSession')
          : current?.error
            ? h(
                React.Fragment,
                null,
                t('state.error') + ' · ' + current.error + ' ',
                h('button', { type: 'button', onClick: refresh }, t('action.retry')),
              )
            : t('state.loading'),
      )
    }

    // Module
    // -----------------------------------------------------------------------

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-share: dictionaries')
        const t = ctx.locale.bind(NS)

        /** The locale the artifact should be written in, read at render time. */
        const lang = () => {
          try {
            const snapshot = ctx.locale.getLocale?.() ?? ctx.locale.getSnapshot?.()
            return String(snapshot?.active ?? 'zh')
          } catch {
            return 'zh'
          }
        }

        // The tab sits after the shipped Views. Its owner hands us the Session
        // through the standard props, which is where `sessionId` comes from.
        ctx.slots.inject('conversation.view', () =>
          ctx.slots.register(
            {
              name: 'conversation.view',
              id: VIEW_ID,
              order: VIEW_ORDER,
              locale: NS,
              label: () => t('view.tab'),
              inject: () => ({ t, lang }),
            },
            (slotProps) =>
              h(
                React.Fragment,
                null,
                h('style', { 'data-dsh-share-layout': '' }, shareLayout),
                h(ShareView, {
                  t: slotProps?.t ?? t,
                  lang: slotProps?.lang ?? lang,
                  locale: ctx.locale,
                  sessionId: slotProps?.sessionId,
                }),
              ),
          ),
        )
      },
    }
  },
})
