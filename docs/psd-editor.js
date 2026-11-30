(() => {
  "use strict";

  const MAX_FILE = 48 * 1024 * 1024;
  const MAX_PIXELS = 16_000_000;
  const NUDGE_KEYS = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]
  };
  const BLEND = new Set([
    "multiply", "screen", "overlay", "darken", "lighten", "color-dodge", "color-burn",
    "hard-light", "soft-light", "difference", "exclusion", "hue", "saturation", "color", "luminosity"
  ]);
  let editor;

  function makeCanvas(width, height) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function walk(layers, callback, parent = null) {
    for (const layer of layers || []) {
      callback(layer, parent);
      if (layer.children) walk(layer.children, callback, layer);
    }
  }

  function preflight(buffer) {
    if (buffer.byteLength > MAX_FILE) throw new Error("PSD 文件最大支持 48 MB。");
    const header = new DataView(buffer);
    if (header.byteLength < 26 || header.getUint32(0) !== 0x38425053 || header.getUint16(4) !== 1) {
      throw new Error("请选择标准 .psd 文件。");
    }
    const height = header.getUint32(14);
    const width = header.getUint32(18);
    if (width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > MAX_PIXELS) {
      throw new Error("画布最大支持 8192 像素边长和 1600 万像素。");
    }
    if (header.getUint16(22) !== 8 || header.getUint16(24) !== 3) {
      throw new Error("此编辑器支持 8 位 RGB PSD。");
    }
  }

  function compatibility(psd) {
    let simple = true;
    walk(psd.children, layer => {
      const blend = layer.blendMode || "normal";
      if (layer.mask || layer.realMask || layer.vectorMask || layer.effects || layer.adjustment ||
          layer.placedLayer || layer.clipping || layer.filterMask || layer.artboard ||
          (layer.children && (layer.opacity ?? 1) !== 1) ||
          (layer.children && !["pass through", "normal"].includes(blend)) ||
          (!layer.children && !["pass through", "normal"].includes(blend) && !BLEND.has(blend.replaceAll(" ", "-")))) {
        simple = false;
      }
    });
    return simple;
  }

  function textStyle(layer) {
    return layer.text.style || layer.text.styleRuns?.[0]?.style || {};
  }

  function simpleText(layer) {
    if (!layer.text) return false;
    const matrix = layer.text.transform || [1, 0, 0, 1];
    return layer.text.shapeType !== "box" && !layer.text.textOnPath &&
      layer.text.orientation !== "vertical" &&
      (!layer.text.warp?.style || layer.text.warp.style === "none") &&
      (layer.text.styleRuns?.length || 0) < 2 &&
      matrix.slice(0, 4).every((value, index) => Math.abs(value - [1, 0, 0, 1][index]) < 0.001);
  }

  function cssFont(style, size) {
    const name = style.font?.name || "SegoeUI";
    let family = name.replace(/(?:-?(?:Regular|Semilight|Bold|Italic|Light|Semibold|MT|PS))+$/gi, "");
    if (/segoeui/i.test(name)) family = "Segoe UI";
    else if (/arial/i.test(name)) family = "Arial";
    else family = family.replace(/([a-z])([A-Z])/g, "$1 $2");
    family = family.replace(/[^\p{L}\p{N} -]/gu, "") || "Segoe UI";
    const weight = style.fauxBold || /bold/i.test(name) ? (/semibold/i.test(name) ? 600 : 700) :
      /light/i.test(name) ? 300 : 400;
    return `${style.fauxItalic || /italic/i.test(name) ? "italic " : ""}${weight} ${size}px "${family}", sans-serif`;
  }

  function placeText(layer, value) {
    const data = layer.text;
    const style = textStyle(layer);
    const size = Math.min(512, Math.max(4, style.fontSize || 32));
    const lineHeight = style.autoLeading === false && style.leading > 0 ? style.leading : size * 1.22;
    const rows = value.split(/\r\n|[\r\n]/);
    const font = cssFont(style, size);
    const align = data.paragraphStyle?.justification;
    const canvas = makeCanvas(1, 1);
    let ctx = canvas.getContext("2d");
    const setFont = () => {
      ctx.font = font;
      ctx.textAlign = align === "right" || align === "center" ? align : "left";
      ctx.textBaseline = "alphabetic";
    };
    setFont();
    let left = 0, right = 0, top = -size, bottom = size * 0.4;
    rows.forEach((line, i) => {
      const metrics = ctx.measureText(line);
      left = Math.min(left, -metrics.actualBoundingBoxLeft);
      right = Math.max(right, metrics.actualBoundingBoxRight);
      top = Math.min(top, i * lineHeight - metrics.actualBoundingBoxAscent);
      bottom = Math.max(bottom, i * lineHeight + metrics.actualBoundingBoxDescent);
    });
    left = Math.floor(left) - 2;
    top = Math.floor(top) - 2;
    const width = Math.max(1, Math.ceil(right) - left + 2);
    const height = Math.max(1, Math.ceil(bottom) - top + 2);
    if (width > 8192 || height > 8192 || width * height > 8_000_000) {
      throw new Error("文字内容超出编辑范围，请缩短文字。");
    }
    canvas.width = width;
    canvas.height = height;
    ctx = canvas.getContext("2d");
    setFont();
    const fill = style.fillColor;
    ctx.fillStyle = fill && Number.isFinite(fill.r) ? `rgb(${fill.r} ${fill.g} ${fill.b})` : "#242128";
    rows.forEach((line, i) => ctx.fillText(line, -left, i * lineHeight - top));
    const transform = [...(data.transform || [1, 0, 0, 1, layer.left || 0, (layer.top || 0) + size])];
    layer.text = {
      ...data, text: value, transform, style,
      styleRuns: undefined, paragraphStyleRuns: undefined,
      left, top, right: left + width, bottom: top + height
    };
    layer.left = Math.round(transform[4] + left);
    layer.top = Math.round(transform[5] + top);
    layer.right = layer.left + width;
    layer.bottom = layer.top + height;
    layer.imageData = ctx.getImageData(0, 0, width, height);
  }

  function createEditor(root) {
    root.innerHTML = `
      <section class="psd-shell" aria-label="PSD 图层编辑器">
        <div class="psd-toolbar">
          <div class="psd-file-info">
            <strong data-psd="filename">打开分层 PSD</strong>
            <span data-psd="dimensions">在本机编辑图层</span>
          </div>
          <div class="psd-tools">
            <input type="file" accept=".psd,image/vnd.adobe.photoshop" data-psd="file" hidden>
            <button type="button" data-psd="open">打开 PSD</button>
            <button type="button" data-psd="undo" title="Ctrl+Z" disabled>撤销</button>
            <button type="button" data-psd="redo" title="Ctrl+Shift+Z" disabled>重做</button>
            <label class="psd-zoom"><span class="psd-sr">画布缩放</span><select data-psd="zoom" disabled>
              <option value="fit">适合画布</option>
              <option value="0.25">25%</option><option value="0.5">50%</option>
              <option value="0.75">75%</option><option value="1">100%</option>
            </select></label>
            <button type="button" class="psd-primary" data-psd="export" disabled>导出 PSD</button>
          </div>
        </div>
        <div class="psd-workspace">
          <div class="psd-stage" data-psd="stage">
            <div class="psd-empty" data-psd="empty">
              <span class="psd-empty-symbol" aria-hidden="true"><i></i><i></i><i></i></span>
              <strong>选择一份分层 PSD</strong>
              <p>从素材库打开，或选择本机文件。</p>
              <button type="button" class="psd-primary" data-psd="pick">选择文件</button>
            </div>
            <div class="psd-paint" data-psd="paint" hidden>
              <div class="psd-canvas-wrap">
                <canvas data-psd="canvas" tabindex="0" aria-label="可拖动图层的 PSD 画布"></canvas>
                <div class="psd-selection" data-psd="selection" aria-hidden="true" hidden></div>
              </div>
            </div>
          </div>
          <aside class="psd-sidebar">
            <div class="psd-sidebar-head"><strong>图层</strong><span data-psd="count"></span></div>
            <div class="psd-layer-list" data-psd="layers">
              <p class="psd-muted">打开 PSD 后显示图层。</p>
            </div>
            <div class="psd-inspector" data-psd="inspector">
              <h3>图层属性</h3>
              <p class="psd-muted">选择图层后编辑位置和文字。</p>
            </div>
          </aside>
        </div>
        <div class="psd-foot" data-psd="status" role="status" aria-live="polite">本地 PSD 文件在此浏览器中处理。</div>
      </section>`;

    const find = key => root.querySelector(`[data-psd="${key}"]`);
    const stage = find("stage");
    const canvas = find("canvas");
    const ctx = canvas.getContext("2d");
    const outline = find("selection");
    const layersNode = find("layers");
    const inspector = find("inspector");
    const zoom = find("zoom");
    const fileInput = find("file");
    const cache = new WeakMap();
    const folded = new WeakSet();
    let layerButtons = new WeakMap();
    let psd = null, selection = null, filename = "", editable = true;
    let history = [], redo = [], drag = null, animation = 0, request = 0;
    let textChanged = false;

    function status(text, tone = "") {
      const el = find("status");
      el.textContent = text;
      el.dataset.tone = tone;
    }

    function bitmap(layer) {
      const image = layer.imageData;
      if (!image) return layer.canvas || null;
      if (!cache.has(image)) {
        const copy = makeCanvas(image.width, image.height);
        const bytes = new Uint8ClampedArray(image.data);
        copy.getContext("2d").putImageData(new ImageData(bytes, image.width, image.height), 0, 0);
        cache.set(image, copy);
      }
      return cache.get(image);
    }

    function drawStack(layers) {
      for (const layer of layers || []) {
        if (layer.hidden) continue;
        if (layer.children) {
          drawStack(layer.children);
          continue;
        }
        const image = bitmap(layer);
        if (!image) continue;
        ctx.globalAlpha = layer.opacity ?? 1;
        const blend = layer.blendMode?.replaceAll(" ", "-");
        ctx.globalCompositeOperation = BLEND.has(blend) ? blend : "source-over";
        ctx.drawImage(image, layer.left || 0, layer.top || 0);
      }
    }

    function paint() {
      animation = 0;
      if (!psd) return;
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
      drawSelection();
      ctx.clearRect(0, 0, psd.width, psd.height);
      if (!editable && psd.imageData) ctx.drawImage(bitmap(psd), 0, 0);
      else drawStack(psd.children);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-over";
    }

    function queuePaint() {
      if (!animation) animation = requestAnimationFrame(paint);
    }

    function updateZoom() {
      if (!psd) return;
      const roomWidth = stage.clientWidth - 38;
      const roomHeight = stage.clientHeight - 38;
      if (roomWidth < 1 || roomHeight < 1) return;
      const scale = zoom.value === "fit" ?
        Math.min(roomWidth / psd.width, roomHeight / psd.height, 1) : Number(zoom.value);
      canvas.style.width = `${Math.max(1, Math.round(psd.width * scale))}px`;
      canvas.style.height = `${Math.max(1, Math.round(psd.height * scale))}px`;
      drawSelection();
    }

    function updateControls() {
      find("undo").disabled = !editable || history.length === 0;
      find("redo").disabled = !editable || redo.length === 0;
      find("export").disabled = !psd || !editable;
      zoom.disabled = !psd;
    }

    function positionTargets(layer) {
      if (!layer) return [];
      if (!layer.children) return layer.imageData || layer.canvas ? [layer] : [];
      const leaves = [];
      walk(layer.children, child => {
        if (!child.children && (child.imageData || child.canvas)) leaves.push(child);
      });
      return leaves;
    }

    function drawSelection() {
      const targets = selection?.hidden ? [] : positionTargets(selection);
      if (!editable || !targets.length) {
        outline.hidden = true;
        return;
      }
      const left = Math.min(...targets.map(layer => layer.left || 0));
      const top = Math.min(...targets.map(layer => layer.top || 0));
      const right = Math.max(...targets.map(layer => layer.right || 0));
      const bottom = Math.max(...targets.map(layer => layer.bottom || 0));
      const scaleX = canvas.clientWidth / psd.width;
      const scaleY = canvas.clientHeight / psd.height;
      outline.hidden = left >= right || top >= bottom ||
        (left === 0 && top === 0 && right === psd.width && bottom === psd.height);
      outline.style.left = `${left * scaleX}px`;
      outline.style.top = `${top * scaleY}px`;
      outline.style.width = `${(right - left) * scaleX}px`;
      outline.style.height = `${(bottom - top) * scaleY}px`;
    }

    function movable(layer) {
      const targets = positionTargets(layer);
      return editable && targets.length && !targets.some(item => item.protected?.position || item.protected?.composite);
    }

    function anchor(layer) {
      const targets = positionTargets(layer);
      return [Math.min(...targets.map(item => item.left || 0)), Math.min(...targets.map(item => item.top || 0))];
    }

    function snapshot(targets) {
      return targets.map(layer => ({
        layer, left: layer.left, top: layer.top, right: layer.right, bottom: layer.bottom,
        hidden: layer.hidden, text: layer.text, imageData: layer.imageData
      }));
    }

    function apply(rows) {
      for (const { layer, ...state } of rows) Object.assign(layer, state);
      updateViews();
    }

    function remember(before, targets) {
      history.push({ before, after: snapshot(targets) });
      if (history.length > 35) history.shift();
      redo = [];
      updateControls();
    }

    function moveFrom(before, dx, dy) {
      for (const entry of before) {
        const { layer } = entry;
        const x = entry.left || 0, y = entry.top || 0;
        layer.left = x + dx;
        layer.top = y + dy;
        layer.right = (entry.right ?? x + (entry.imageData?.width || 0)) + dx;
        layer.bottom = (entry.bottom ?? y + (entry.imageData?.height || 0)) + dy;
        if (entry.text?.transform) {
          const transform = [...entry.text.transform];
          transform[4] += dx;
          transform[5] += dy;
          layer.text = { ...entry.text, transform };
        }
      }
    }

    function move(layer, dx, dy) {
      if (!movable(layer) || (!dx && !dy)) return;
      const targets = positionTargets(layer);
      const before = snapshot(targets);
      moveFrom(before, dx, dy);
      remember(before, targets);
      renderInspector();
      queuePaint();
    }

    function undoAction(isRedo = false) {
      const from = isRedo ? redo : history;
      const to = isRedo ? history : redo;
      const change = from.pop();
      if (!change) return;
      to.push(change);
      apply(isRedo ? change.after : change.before);
      status(isRedo ? "已重做。" : "已撤销。");
    }

    function select(layer) {
      const previous = layerButtons.get(selection);
      previous?.setAttribute("aria-pressed", "false");
      previous?.parentElement.classList.remove("psd-layer-current");
      selection = layer;
      const current = layerButtons.get(selection);
      current?.setAttribute("aria-pressed", "true");
      current?.parentElement.classList.add("psd-layer-current");
      renderInspector();
      drawSelection();
    }

    function renderLayers() {
      if (!psd) return;
      layersNode.replaceChildren();
      layerButtons = new WeakMap();
      function render(rows, depth) {
        for (const layer of [...(rows || [])].reverse()) {
          const row = document.createElement("div");
          row.className = "psd-layer-row";
          row.style.setProperty("--psd-depth", depth);
          row.classList.toggle("psd-layer-current", selection === layer);
          row.classList.toggle("psd-layer-hidden", !!layer.hidden);
          const expand = document.createElement("button");
          expand.type = "button";
          expand.className = "psd-layer-expand";
          expand.textContent = layer.children ? folded.has(layer) ? "›" : "⌄" : "";
          expand.disabled = !layer.children;
          if (layer.children) {
            expand.setAttribute("aria-expanded", String(!folded.has(layer)));
            expand.setAttribute("aria-label", `展开或收起 ${layer.name || "图层组"}`);
            expand.onclick = () => {
              if (folded.has(layer)) folded.delete(layer);
              else folded.add(layer);
              renderLayers();
            };
          }
          const label = document.createElement("button");
          label.type = "button";
          label.className = "psd-layer-select";
          label.setAttribute("aria-pressed", String(selection === layer));
          layerButtons.set(layer, label);
          const symbol = document.createElement("span");
          symbol.className = "psd-layer-type";
          symbol.textContent = layer.children ? "组" : layer.text ? "T" : "▧";
          symbol.setAttribute("aria-hidden", "true");
          const name = document.createElement("span");
          name.textContent = layer.name || "未命名图层";
          label.append(symbol, name);
          label.onclick = () => select(layer);
          const eye = document.createElement("button");
          eye.type = "button";
          eye.className = "psd-layer-eye";
          eye.innerHTML = layer.hidden ?
            '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3l14 14M8 5.3a10 10 0 0 1 1.9-.2c4.7 0 7.6 4.9 7.6 4.9a11 11 0 0 1-2.1 2.7M5.6 6.3A12 12 0 0 0 2.3 10s3 4.9 7.6 4.9c1.1 0 2.1-.2 3-.6"/></svg>' :
            '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M2.3 10s3-4.9 7.7-4.9 7.7 4.9 7.7 4.9S14.7 15 10 15 2.3 10 2.3 10Z"/><circle cx="10" cy="10" r="2.2"/></svg>';
          eye.setAttribute("aria-label", `${layer.hidden ? "显示" : "隐藏"} ${name.textContent}`);
          eye.disabled = !editable;
          eye.onclick = () => {
            const before = snapshot([layer]);
            layer.hidden = !layer.hidden;
            remember(before,[layer]);
            updateViews();
          };
          row.append(expand, label, eye);
          layersNode.append(row);
          if (layer.children && !folded.has(layer)) render(layer.children, depth + 1);
        }
      }
      render(psd.children, 0);
      if (!layersNode.childElementCount) {
        const empty = document.createElement("p");
        empty.className = "psd-muted";
        empty.textContent = "这份文件没有可编辑图层。";
        layersNode.append(empty);
      }
    }

    function renderInspector() {
      const h = document.createElement("h3");
      h.textContent = "图层属性";
      inspector.replaceChildren(h);
      if (!selection) {
        const p = document.createElement("p");
        p.className = "psd-muted";
        p.textContent = "选择图层后编辑位置和文字。";
        inspector.append(p);
        return;
      }
      const layer = selection;
      const label = document.createElement("strong");
      label.className = "psd-inspector-name";
      label.textContent = layer.name || "未命名图层";
      inspector.append(label);
      if (movable(layer)) {
        const coordinates = document.createElement("div");
        coordinates.className = "psd-coordinate-row";
        anchor(layer).forEach((value, index) => {
          const field = document.createElement("label");
          const axis = document.createElement("span");
          axis.textContent = index ? "Y" : "X";
          const input = document.createElement("input");
          input.type = "number";
          input.min = "-8192";
          input.max = "16384";
          input.value = value;
          input.setAttribute("aria-label", index ? "图层 Y 坐标" : "图层 X 坐标");
          input.onchange = () => {
            const raw = Number(input.value);
            if (!input.value || !Number.isFinite(raw)) {
              renderInspector();
              return;
            }
            const change = Math.min(16384, Math.max(-8192, Math.round(raw))) - anchor(layer)[index];
            move(layer, index ? 0 : change, index ? change : 0);
          };
          field.append(axis, input);
          coordinates.append(field);
        });
        inspector.append(coordinates);
      }
      if (layer.text && editable && simpleText(layer)) {
        const label = document.createElement("label");
        label.className = "psd-text-field";
        label.textContent = "文字内容";
        const input = document.createElement("textarea");
        input.rows = 3;
        input.maxLength = 600;
        input.value = layer.text.text;
        label.append(input);
        const button = document.createElement("button");
        button.type = "button";
        button.className = "psd-apply-text";
        button.textContent = "应用文字";
        button.onclick = () => {
          if (input.value === layer.text.text) return;
          if (!input.value.trim()) {
            status("请输入文字。", "error");
            return;
          }
          const before = snapshot([layer]);
          try {
            placeText(layer, input.value);
            textChanged = true;
            remember(before,[layer]);
            updateViews();
            status("文字已更新。");
          } catch (error) {
            status(error.message, "error");
          }
        };
        inspector.append(label,button);
      } else if (layer.text && editable) {
        const note = document.createElement("p");
        note.className = "psd-muted";
        note.textContent = "该文字层可移动。复杂排版内容请在 Photoshop 中修改。";
        inspector.append(note);
      }
    }

    function updateViews() {
      renderLayers();
      renderInspector();
      updateControls();
      queuePaint();
    }

    function read(buffer, name) {
      preflight(buffer);
      if (!window.agPsd) throw new Error("PSD 组件加载失败，请刷新页面。");
      window.agPsd.initializeCanvas(makeCanvas, (width, height) => new ImageData(width, height));
      const parsed = window.agPsd.readPsd(buffer, {
        useImageData: true, skipThumbnail: true, totalMemoryLimit: 160 * 1024 * 1024
      });
      psd = parsed;
      filename = name || "分层主图.psd";
      let layerCount = 0, firstDrawable = null;
      walk(psd.children, layer => {
        if (!layer.children) {
          layerCount++;
          if (!layer.hidden && layer.imageData) firstDrawable = layer;
        }
      });
      editable = layerCount > 0 && compatibility(psd);
      history = [];
      redo = [];
      textChanged = false;
      selection = firstDrawable;
      canvas.width = psd.width;
      canvas.height = psd.height;
      zoom.value = "fit";
      find("filename").textContent = filename;
      find("dimensions").textContent = `${psd.width} × ${psd.height} px`;
      find("count").textContent = `${layerCount} 层`;
      find("empty").hidden = true;
      find("paint").hidden = false;
      updateZoom();
      updateViews();
      status(editable ? "点击图层或画布选择，拖动图层。方向键微调，Shift + 方向键移动 10 px。" :
        layerCount ? "此 PSD 含复杂效果，当前以原始合成图预览。" : "这份 PSD 没有可编辑图层。",
        editable ? "" : "notice");
    }

    async function open(url, name) {
      const revision = ++request;
      status("正在打开 PSD…");
      try {
        const source = new URL(url, location.href);
        if (source.origin !== location.origin) throw new Error("请选择工作台内的文件。");
        const response = await fetch(source);
        if (!response.ok) throw new Error("无法读取工作台中的 PSD 文件。");
        if (Number(response.headers.get("Content-Length")) > MAX_FILE) throw new Error("PSD 文件最大支持 48 MB。");
        const data = await response.arrayBuffer();
        if (revision === request) read(data, name || decodeURIComponent(source.pathname.split("/").pop()));
      } catch (error) {
        if (revision === request) status(error.message || "打开 PSD 失败。", "error");
        return false;
      }
      return revision === request;
    }

    function exportFile() {
      if (!editable || !psd) return;
      try {
        paint();
        psd.imageData = ctx.getImageData(0, 0, psd.width, psd.height);
        const bytes = window.agPsd.writePsd(psd, { noBackground: true, invalidateTextLayers: textChanged });
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([bytes], { type: "image/vnd.adobe.photoshop" }));
        const name = filename.replace(/\.psd$/i, "").replace(/[\\/:*?"<>|]/g, "_");
        link.download = `${name || "分层主图"}_编辑版.psd`;
        document.body.append(link);
        link.click();
        link.remove();
        const href = link.href;
        setTimeout(() => URL.revokeObjectURL(href), 10_000);
        status("已导出分层 PSD。", "success");
      } catch (error) {
        status(`导出失败：${error.message}`, "error");
      }
    }

    function hit(rows, x, y) {
      for (const layer of [...(rows || [])].reverse()) {
        if (layer.hidden) continue;
        if (layer.children) {
          const child = hit(layer.children, x, y);
          if (child) return child;
          continue;
        }
        const image = layer.imageData;
        const xx = Math.floor(x - (layer.left || 0)), yy = Math.floor(y - (layer.top || 0));
        if (image && xx >= 0 && yy >= 0 && xx < image.width && yy < image.height &&
            image.data[(yy * image.width + xx) * 4 + 3] > 24) return layer;
      }
      return null;
    }

    function point(event) {
      const bounds = canvas.getBoundingClientRect();
      return [(event.clientX - bounds.left) * canvas.width / bounds.width,
        (event.clientY - bounds.top) * canvas.height / bounds.height];
    }

    canvas.onpointerdown = event => {
      if (!psd || !editable || event.button !== 0) return;
      const [x, y] = point(event);
      const layer = hit(psd.children, x, y);
      if (!layer) return;
      const groupSelected = selection?.children && positionTargets(selection).includes(layer);
      if (!groupSelected) select(layer);
      canvas.focus();
      if (!movable(selection)) return;
      const targets = positionTargets(selection);
      drag = { id:event.pointerId, x, y, targets, before:snapshot(targets), moved:false };
      canvas.setPointerCapture(event.pointerId);
      canvas.classList.add("psd-canvas-dragging");
      event.preventDefault();
    };
    canvas.onpointermove = event => {
      if (drag?.id !== event.pointerId) return;
      const [x, y] = point(event);
      const dx = Math.round(x - drag.x), dy = Math.round(y - drag.y);
      drag.moved = !!(dx || dy);
      moveFrom(drag.before, dx, dy);
      queuePaint();
    };
    function stopDrag(event) {
      if (drag?.id !== event.pointerId) return;
      if (event.type === "pointercancel") apply(drag.before);
      else if (drag.moved) remember(drag.before, drag.targets);
      drag = null;
      canvas.classList.remove("psd-canvas-dragging");
      renderInspector();
    }
    canvas.onpointerup = stopDrag;
    canvas.onpointercancel = stopDrag;
    root.addEventListener("keydown", event => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLSelectElement) return;
      if ((event.ctrlKey || event.metaKey) && ["z", "y"].includes(event.key.toLowerCase())) {
        event.preventDefault();
        undoAction(event.shiftKey || event.key.toLowerCase() === "y");
        return;
      }
      if (NUDGE_KEYS[event.key] && movable(selection)) {
        event.preventDefault();
        const [x, y] = NUDGE_KEYS[event.key];
        const step = event.shiftKey ? 10 : 1;
        move(selection, x * step, y * step);
      }
    });
    find("open").onclick = find("pick").onclick = () => fileInput.click();
    fileInput.onchange = async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      const revision = ++request;
      status("正在打开 PSD…");
      try {
        if (!file.name.toLowerCase().endsWith(".psd")) throw new Error("请选择 .psd 文件。");
        if (file.size > MAX_FILE) throw new Error("PSD 文件最大支持 48 MB。");
        const data = await file.arrayBuffer();
        if (revision === request) read(data, file.name);
      } catch (error) {
        if (revision === request) status(error.message || "打开 PSD 失败。", "error");
      }
    };
    find("undo").onclick = () => undoAction();
    find("redo").onclick = () => undoAction(true);
    find("export").onclick = exportFile;
    zoom.onchange = updateZoom;
    new ResizeObserver(updateZoom).observe(stage);
    return { open };
  }

  const init = () => {
    const root = document.getElementById("psd-editor");
    if (root && !editor) editor = createEditor(root);
    return editor;
  };
  window.ozonPsdEditor = {
    async open(url, name) {
      return !!(init() && await editor.open(url, name));
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, { once: true });
  else init();
})();
