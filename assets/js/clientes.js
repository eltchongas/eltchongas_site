// Área de clientes Eltchongas — galeria tipo Alboom Proof.
// Dois modos:
//  - Supabase: se assets/js/supabase-config.js estiver preenchido,
//    usa REST (PostgREST) + Storage direto do navegador com a anon key.
//  - Demonstração: sem config, tudo fica no localStorage deste navegador
//    (fotos em base64 reduzido). Nada é salvo no servidor nesse modo.
//
// Proteção das imagens (máxima viável num site):
//  - previews em canvas, resolução reduzida (máx. ~900px), com marca
//    d'água ELTCHONGAS repetida em grade diagonal EMBUTIDA nos pixels
//    (não é overlay removível) e sem <img> com URL direta no DOM;
//  - menu de contexto, arrastar, seleção e atalhos de salvar bloqueados
//    na galeria. Download em alta só depois do pagamento confirmado.
//  - HONESTO: screenshot/foto da tela é IMPOSSÍVEL de impedir em
//    qualquer site ou app. A proteção real é marca d'água embutida +
//    baixa resolução: quem printar leva uma cópia pequena e marcada.
(() => {
  const cfg = window.ELTCHONGAS_SUPABASE || {};
  const SUPABASE_ON = /^https:\/\/.+\.supabase\.co$/.test(cfg.SUPABASE_URL || "") &&
    cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.startsWith("COLE_AQUI");
  const $ = (s) => document.querySelector(s);
  const BRL = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(36).slice(2));
  const genCode = () => Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join("");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  if (!SUPABASE_ON) $("#demo-aviso").hidden = false;

  // ---------- Camada de dados ----------
  const DEMO_KEY = "eltchongas-clientes-demo-v1";
  const demoLoad = () => { try { return JSON.parse(localStorage.getItem(DEMO_KEY)) || { settings: {}, galleries: [] }; } catch (_) { return { settings: {}, galleries: [] }; } };
  const demoSave = (d) => localStorage.setItem(DEMO_KEY, JSON.stringify(d));

  async function sb(path, opts = {}) {
    const res = await fetch(cfg.SUPABASE_URL + path, {
      ...opts,
      headers: { apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + cfg.SUPABASE_ANON_KEY, "Content-Type": "application/json", Prefer: "return=representation", ...(opts.headers || {}) }
    });
    if (!res.ok) throw new Error("Supabase " + res.status + ": " + (await res.text()).slice(0, 200));
    const t = await res.text();
    return t ? JSON.parse(t) : null;
  }
  const publicUrl = (path) => cfg.SUPABASE_URL + "/storage/v1/object/public/galerias/" + path;
  // Coluna nova ainda não criada (schema.sql antigo): tenta sem os campos novos.
  const isMissingColumn = (err) => /column|schema cache|PGRST204/i.test(err.message || "");

  const db = {
    async getSettings() {
      if (!SUPABASE_ON) return demoLoad().settings || {};
      const rows = await sb("/rest/v1/studio_settings?id=eq.1&select=*");
      return rows[0] || {};
    },
    async saveSettings(s) {
      if (!SUPABASE_ON) { const d = demoLoad(); d.settings = s; demoSave(d); return { ok: true }; }
      try {
        await sb("/rest/v1/studio_settings", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify({ id: 1, ...s }) });
        return { ok: true };
      } catch (err) {
        if (!isMissingColumn(err)) throw err;
        const { pix_receiver_name, pix_city, ...legacy } = s;
        await sb("/rest/v1/studio_settings", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify({ id: 1, ...legacy }) });
        return { ok: true, schemaAntigo: true };
      }
    },
    async galleryByCode(code) {
      if (!SUPABASE_ON) return demoLoad().galleries.find(g => g.code === code) || null;
      const rows = await sb("/rest/v1/galleries?code=eq." + encodeURIComponent(code) + "&select=*");
      if (!rows[0]) return null;
      const g = rows[0];
      g.photos = await sb("/rest/v1/photos?gallery_id=eq." + g.id + "&select=*&order=created_at");
      g.photos.forEach(p => { p.url = publicUrl(p.storage_path); });
      g.orders = await sb("/rest/v1/orders?gallery_id=eq." + g.id + "&select=*&order=created_at.desc");
      return g;
    },
    async listGalleries() {
      if (!SUPABASE_ON) return demoLoad().galleries;
      const galleries = await sb("/rest/v1/galleries?select=*&order=created_at.desc");
      for (const g of galleries) {
        g.photos = await sb("/rest/v1/photos?gallery_id=eq." + g.id + "&select=id");
        g.orders = await sb("/rest/v1/orders?gallery_id=eq." + g.id + "&select=*&order=created_at.desc");
      }
      return galleries;
    },
    async createGallery(g, files) {
      if (!SUPABASE_ON) {
        const photos = [];
        for (const f of files) photos.push({ id: uid(), name: f.name, url: await shrinkToDataUrl(f) });
        const gallery = { id: uid(), ...g, photos, orders: [] };
        const d = demoLoad(); d.galleries.unshift(gallery); demoSave(d);
        return gallery;
      }
      const [gallery] = await sb("/rest/v1/galleries", { method: "POST", body: JSON.stringify(g) });
      for (const f of files) {
        const path = gallery.id + "/" + Date.now() + "-" + f.name.replace(/[^\w.\-]+/g, "_");
        const up = await fetch(cfg.SUPABASE_URL + "/storage/v1/object/galerias/" + path, {
          method: "POST",
          headers: { apikey: cfg.SUPABASE_ANON_KEY, Authorization: "Bearer " + cfg.SUPABASE_ANON_KEY, "Content-Type": f.type || "image/jpeg" },
          body: f
        });
        if (!up.ok) throw new Error("Upload falhou (" + up.status + ") em " + f.name);
        await sb("/rest/v1/photos", { method: "POST", body: JSON.stringify({ gallery_id: gallery.id, name: f.name, storage_path: path }) });
      }
      return gallery;
    },
    async createOrder(galleryId, order) {
      if (!SUPABASE_ON) {
        const d = demoLoad(); const g = d.galleries.find(x => x.id === galleryId);
        const o = { id: uid(), status: "aguardando_pagamento", created_at: new Date().toISOString(), ...order };
        g.orders.unshift(o); demoSave(d); return o;
      }
      try {
        const [o] = await sb("/rest/v1/orders", { method: "POST", body: JSON.stringify({ gallery_id: galleryId, ...order }) });
        return o;
      } catch (err) {
        if (!isMissingColumn(err)) throw err;
        const { pix_txid, ...legacy } = order;
        const [o] = await sb("/rest/v1/orders", { method: "POST", body: JSON.stringify({ gallery_id: galleryId, ...legacy }) });
        return { ...o, pix_txid };
      }
    },
    async markPaid(galleryId, orderId) {
      if (!SUPABASE_ON) {
        const d = demoLoad(); const g = d.galleries.find(x => x.id === galleryId);
        const o = g.orders.find(x => x.id === orderId); if (o) o.status = "pago";
        demoSave(d); return;
      }
      await sb("/rest/v1/orders?id=eq." + orderId, { method: "PATCH", body: JSON.stringify({ status: "pago" }) });
    }
  };

  // Demo: reduz a foto pra caber no localStorage (não é a foto em alta real).
  function shrinkToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, 900 / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL("image/jpeg", 0.82));
      };
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }

  // ---------- Preview protegido em canvas ----------
  // Desenha a foto reduzida (recorte 4:5, máx. 720×900) com a marca
  // d'água repetida em grade diagonal sobre TODA a imagem, embutida
  // nos pixels. Nenhum <img> com a URL original entra no DOM do cliente.
  async function drawProtectedPreview(canvas, url) {
    const W = 720, H = 900;
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#222"; ctx.fillRect(0, 0, W, H);
    try {
      const blob = await (await fetch(url)).blob();
      const bmp = await createImageBitmap(blob);
      const scale = Math.max(W / bmp.width, H / bmp.height);
      const dw = bmp.width * scale, dh = bmp.height * scale;
      ctx.drawImage(bmp, (W - dw) / 2, (H - dh) / 2, dw, dh);
      if (bmp.close) bmp.close();
    } catch (_) {
      ctx.fillStyle = "#444"; ctx.fillRect(0, 0, W, H);
    }
    // Grade diagonal de marcas d'água sobre a imagem inteira.
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.rotate(-24 * Math.PI / 180);
    ctx.font = "700 44px 'Space Grotesk', sans-serif";
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const stepX = 340, stepY = 170;
    for (let y = -H; y <= H; y += stepY) {
      for (let x = -W; x <= W; x += stepX) {
        const ox = x + ((Math.round(y / stepY) % 2) ? stepX / 2 : 0);
        ctx.lineWidth = 5; ctx.strokeStyle = "rgba(0,0,0,.28)";
        ctx.strokeText("ELTCHONGAS", ox, y);
        ctx.fillStyle = "rgba(255,255,255,.42)";
        ctx.fillText("ELTCHONGAS", ox, y);
      }
    }
    ctx.restore();
  }

  // Bloqueios na galeria do cliente (dissuasão; screenshot é impossível
  // de impedir — ver comentário no topo e no README).
  const galeriaEl = $("#galeria");
  ["contextmenu", "dragstart", "selectstart"].forEach(ev =>
    galeriaEl.addEventListener(ev, (e) => { if (e.target.closest(".photo-grid")) e.preventDefault(); }));
  document.addEventListener("keydown", (e) => {
    if (galeriaEl.hidden) return;
    const k = (e.key || "").toLowerCase();
    if ((e.ctrlKey || e.metaKey) && ["s", "p", "u"].includes(k)) e.preventDefault();
  });

  // ---------- Cliente ----------
  let current = null;
  let settings = {};
  let pollTimer = null;
  const selected = new Set();

  function totals() {
    const pacote = current.package_qty ?? current.packageQty ?? 0;
    const preco = current.extra_price ?? current.extraPrice ?? 0;
    const extras = Math.max(0, selected.size - pacote);
    return { pacote, preco, extras, total: extras * preco };
  }
  function renderResumo() {
    const t = totals();
    $("#resumo").innerHTML = "<strong>" + selected.size + "</strong> foto(s) selecionada(s)<br>" +
      t.pacote + " incluída(s) no pacote" +
      (t.extras ? "<br>" + t.extras + " extra(s) × " + BRL(t.preco) + " = <strong>" + BRL(t.total) + "</strong>" : "<br>Sem custo extra");
    $("#checkout-resumo").textContent = selected.size
      ? "Você selecionou " + selected.size + " foto(s). " + (t.extras ? "Extras: " + BRL(t.total) + "." : "Tudo dentro do pacote, sem custo extra.")
      : "Selecione ao menos uma foto acima para finalizar.";
    syncPagamentoUI();
  }

  function paidOrder() {
    return (current?.orders || []).find(o => o.status === "pago") || null;
  }
  function pendingOrder() {
    return (current?.orders || []).find(o => o.status !== "pago") || null;
  }

  // ---------- Download em alta (pós-pagamento) ----------
  // Celular (iOS/Android): Web Share API de arquivos — o cliente toca
  // em "Salvar imagens" e as fotos vão direto pra galeria/Fotos.
  // Como o share exige toque recente do usuário, primeiro preparamos
  // (baixamos) os arquivos com progresso e o botão vira "Salvar na
  // galeria"; em lotes de até 10, um toque por lote.
  // Desktop/sem share: um ZIP com todas (JSZip no navegador, nada é
  // enviado a terceiros); se o ZIP falhar, downloads individuais.
  const SHARE_BATCH = 10;
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isMobile = isIOS || /Android/i.test(navigator.userAgent);
  const canShareFiles = (() => {
    try {
      return !!(navigator.share && navigator.canShare &&
        navigator.canShare({ files: [new File(["x"], "foto.jpg", { type: "image/jpeg" })] }));
    } catch (_) { return false; }
  })();
  const useShare = isMobile && canShareFiles;

  // Estado do download (sobrevive a re-renderizações da seção).
  let dl = null; // { orderId, files: Map<photoId, File>, nextBatch, busy, done, failed: [] }

  function photoFileName(photo, used) {
    let name = (photo.name || "foto.jpg").replace(/[\\/:*?"<>|]+/g, "_");
    if (!/\.[a-z0-9]{2,5}$/i.test(name)) name += ".jpg";
    let candidate = name, i = 2;
    while (used.has(candidate.toLowerCase())) {
      candidate = name.replace(/(\.[^.]+)$/, "-" + i + "$1"); i++;
    }
    used.add(candidate.toLowerCase());
    return candidate;
  }

  async function fetchPhotoFile(photo, usedNames) {
    const res = await fetch(photo.url);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const blob = await res.blob();
    const type = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg";
    return new File([blob], photoFileName(photo, usedNames), { type });
  }

  function saveBlob(blob, name) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 6000);
  }

  async function downloadPhoto(photo) {
    try {
      const file = await fetchPhotoFile(photo, new Set());
      saveBlob(file, file.name);
    } catch (_) {
      window.open(photo.url, "_blank", "noopener");
    }
  }

  // Atualiza painel + barra fixa com o mesmo estado (rótulo, progresso).
  function setDownloadUI({ label, status, pct, busy, error }) {
    document.querySelectorAll(".btn-download-all, #download-bar-btn").forEach(btn => {
      if (label) btn.textContent = label;
      btn.disabled = !!busy;
    });
    const statusEl = $("#download-status");
    if (statusEl && status != null) {
      statusEl.textContent = status;
      statusEl.classList.toggle("download-erro", !!error);
    }
    const barStatus = $("#download-bar-status");
    if (barStatus && status != null) barStatus.textContent = status;
    const fill = $("#download-progress-fill");
    const track = $("#download-progress");
    if (fill && track) {
      track.hidden = pct == null;
      fill.style.width = Math.max(0, Math.min(100, pct || 0)) + "%";
    }
  }

  function downloadHint(total) {
    if (useShare) {
      return isIOS
        ? "No iPhone: toque no botão, aguarde preparar e depois toque em “Salvar imagens” para as fotos irem direto pra sua galeria (app Fotos)."
        : "Toque no botão, aguarde preparar e escolha salvar na galeria do seu celular.";
    }
    return "Baixa um arquivo ZIP com as " + total + " foto(s) em alta resolução.";
  }

  async function prepareFiles(fotos) {
    const usedNames = new Set([...dl.files.values()].map(f => f.name.toLowerCase()));
    dl.failed = [];
    let done = dl.files.size;
    for (const p of fotos) {
      if (dl.files.has(p.id)) continue;
      setDownloadUI({
        busy: true, pct: (done / fotos.length) * 100,
        label: "Preparando suas fotos…",
        status: "Preparando foto " + (done + 1) + " de " + fotos.length + "…"
      });
      try {
        dl.files.set(p.id, await fetchPhotoFile(p, usedNames));
        done++;
      } catch (_) {
        dl.failed.push(p);
      }
    }
    return dl.failed.length === 0;
  }

  async function baixarTodas(fotos) {
    if (!dl || dl.busy) return;
    const total = fotos.length;
    const batches = Math.ceil(total / SHARE_BATCH);

    // --- Celular: salvar na galeria via folha de compartilhamento ---
    if (useShare) {
      // Já preparado e ainda há lote pendente: este toque abre o share.
      if (dl.files.size === total && dl.nextBatch < batches) {
        const files = fotos.map(p => dl.files.get(p.id))
          .slice(dl.nextBatch * SHARE_BATCH, (dl.nextBatch + 1) * SHARE_BATCH);
        try {
          await navigator.share({ files, title: "Minhas fotos — Eltchongas" });
        } catch (err) {
          if (err && err.name === "AbortError") {
            setDownloadUI({ busy: false, pct: (dl.nextBatch / batches) * 100,
              label: "Salvar na galeria" + (batches > 1 ? " — lote " + (dl.nextBatch + 1) + " de " + batches : ""),
              status: "Você fechou a folha de compartilhamento. Toque no botão para tentar de novo." });
            return;
          }
          setDownloadUI({ busy: false, pct: null, error: true,
            label: "Tentar de novo",
            status: "Não foi possível abrir o salvamento. Toque em “Tentar de novo” ou baixe foto por foto abaixo." });
          dl.files.clear(); dl.nextBatch = 0;
          return;
        }
        dl.nextBatch++;
        if (dl.nextBatch >= batches) {
          dl.done = true;
          setDownloadUI({ busy: false, pct: 100, label: "✅ Fotos salvas — baixar de novo",
            status: "Pronto! Suas " + total + " foto(s) foram enviadas para a galeria. 🎉" });
          dl.nextBatch = 0; // permite repetir o processo
        } else {
          setDownloadUI({ busy: false, pct: (dl.nextBatch / batches) * 100,
            label: "Salvar na galeria — lote " + (dl.nextBatch + 1) + " de " + batches,
            status: "Lote " + dl.nextBatch + " de " + batches + " salvo. Toque no botão para salvar o próximo lote." });
        }
        return;
      }
      // Primeira etapa: preparar os arquivos.
      dl.busy = true;
      const ok = await prepareFiles(fotos);
      dl.busy = false;
      if (!ok) {
        setDownloadUI({ busy: false, pct: null, error: true, label: "Tentar de novo",
          status: "Não consegui preparar " + dl.failed.length + " foto(s) (conexão?). Toque em “Tentar de novo”." });
        return;
      }
      setDownloadUI({ busy: false, pct: 100,
        label: "Salvar " + total + " foto(s) na galeria" + (batches > 1 ? " — lote 1 de " + batches : ""),
        status: isIOS
          ? "Tudo pronto! Toque no botão e depois em “Salvar imagens” para ir pra sua galeria."
          : "Tudo pronto! Toque no botão e escolha salvar na galeria." });
      return;
    }

    // --- Desktop/sem share: ZIP com todas ---
    dl.busy = true;
    const ok = await prepareFiles(fotos);
    if (!ok) {
      dl.busy = false;
      setDownloadUI({ busy: false, pct: null, error: true, label: "Tentar de novo",
        status: "Não consegui baixar " + dl.failed.length + " foto(s) (conexão?). Toque em “Tentar de novo”." });
      return;
    }
    try {
      if (!window.JSZip) throw new Error("JSZip indisponível");
      setDownloadUI({ busy: true, pct: 100, label: "Gerando o ZIP…",
        status: "Gerando o arquivo ZIP com suas " + total + " foto(s)…" });
      const zip = new JSZip();
      fotos.forEach(p => { const f = dl.files.get(p.id); zip.file(f.name, f); });
      const blob = await zip.generateAsync(
        { type: "blob", compression: "STORE" },
        (meta) => setDownloadUI({ busy: true, pct: meta.percent, label: "Gerando o ZIP…",
          status: "Gerando o ZIP… " + Math.round(meta.percent) + "%" }));
      const titulo = (current.client_name || current.clientName || "fotos")
        .normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase();
      saveBlob(blob, "eltchongas-" + (titulo || "fotos") + ".zip");
      dl.done = true;
      setDownloadUI({ busy: false, pct: 100, label: "✅ ZIP baixado — baixar de novo",
        status: "Pronto! O ZIP com suas " + total + " foto(s) em alta foi baixado. 🎉" });
    } catch (_) {
      // ZIP falhou: downloads individuais sequenciais.
      setDownloadUI({ busy: true, pct: null, label: "Baixando foto por foto…",
        status: "O ZIP não funcionou aqui; baixando as fotos uma por uma…" });
      for (const p of fotos) {
        const f = dl.files.get(p.id);
        if (f) saveBlob(f, f.name);
        await new Promise(r => setTimeout(r, 450));
      }
      dl.done = true;
      setDownloadUI({ busy: false, pct: 100, label: "✅ Fotos baixadas — baixar de novo",
        status: "Pronto! Suas " + total + " foto(s) em alta foram baixadas. 🎉" });
    }
    dl.busy = false;
  }

  function renderDownloads(avisar) {
    const box = $("#downloads");
    const bar = $("#download-bar");
    const paid = paidOrder();
    if (!paid) { box.innerHTML = ""; bar.hidden = true; bar.innerHTML = ""; dl = null; return; }
    const ids = paid.photo_ids || paid.photoIds || [];
    const fotos = current.photos.filter(p => ids.includes(p.id));
    if (!dl || dl.orderId !== paid.id) {
      dl = { orderId: paid.id, files: new Map(), nextBatch: 0, busy: false, done: false, failed: [] };
    }
    const labelInicial = useShare
      ? "📲 Baixar todas as fotos (" + fotos.length + ")"
      : "⬇ Baixar todas as fotos (" + fotos.length + ")";
    box.innerHTML =
      "<div class='download-panel'>" +
      "<p class='download-badge'>✅ Pagamento confirmado</p>" +
      "<h3>Suas fotos em alta estão liberadas 🎉</h3>" +
      "<p class='download-count'><strong>" + fotos.length + "</strong> foto(s) em alta resolução, sem marca d'água.</p>" +
      "<button class='btn-primary btn-download-all' type='button'>" + labelInicial + "</button>" +
      "<p class='download-hint'>" + downloadHint(fotos.length) + "</p>" +
      "<div class='download-progress' id='download-progress' hidden><div class='download-progress-fill' id='download-progress-fill'></div></div>" +
      "<p class='msg download-status' id='download-status' role='status' aria-live='polite'></p>" +
      "<details class='download-individual'><summary>Baixar foto por foto</summary>" +
      "<div class='download-list'>" +
      fotos.map(p => "<button class='download-item' type='button' data-download='" + esc(p.id) + "'>⬇ " + esc(p.name || "foto") + "</button>").join("") +
      "</div></details>" +
      (SUPABASE_ON ? "" : "<p class='muted'>No modo demonstração o download é da prévia reduzida guardada neste navegador.</p>") +
      "</div>";
    bar.hidden = false;
    bar.innerHTML = "<span class='download-bar-text'><strong>✅ Pagamento confirmado</strong>" +
      "<small id='download-bar-status'>" + fotos.length + " foto(s) em alta liberada(s)</small></span>" +
      "<button class='btn-primary' type='button' id='download-bar-btn'>" + labelInicial + "</button>";
    box.querySelector(".btn-download-all").addEventListener("click", () => baixarTodas(fotos));
    $("#download-bar-btn").addEventListener("click", () => baixarTodas(fotos));
    box.querySelectorAll("[data-download]").forEach(btn => btn.addEventListener("click", () => {
      const p = fotos.find(f => f.id === btn.dataset.download);
      if (p) downloadPhoto(p);
    }));
    if (avisar) {
      $("#msg-pedido").textContent = "✅ Pagamento confirmado! Seu download em alta resolução já está liberado aqui embaixo.";
      box.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  // Polling: enquanto houver pedido aguardando, confere a cada 15s se
  // virou "pago" (webhook do Mercado Pago ou "Marcar pago" do admin)
  // e libera o download sem recarregar a página.
  function startPolling() {
    stopPolling();
    if (!current || paidOrder() || !pendingOrder()) return;
    pollTimer = setInterval(async () => {
      try {
        const g = await db.galleryByCode(current.code);
        if (!g) return;
        const wasPaid = !!paidOrder();
        current.orders = g.orders;
        if (!wasPaid && paidOrder()) {
          stopPolling();
          hidePixPanel();
          renderDownloads(true);
        } else if (!pendingOrder()) {
          stopPolling();
        }
      } catch (_) { /* tenta de novo no próximo ciclo */ }
    }, 15000);
  }
  function stopPolling() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }

  // ---------- Pagamento (Pix maquineta) ----------
  function syncPagamentoUI() {
    if (!current) return;
    const method = $("#pedido-pagamento").value;
    const t = totals();
    const btn = $("#btn-pedido");
    if (method === "pix" && t.total > 0) {
      btn.textContent = "Gerar Pix de " + BRL(t.total) + " e registrar pedido";
      $("#pix-info").textContent = "Ao finalizar, geramos o QR code e o Pix copia e cola com o valor exato. " +
        "Informe seu e-mail para a confirmação ser automática; sem e-mail, o fotógrafo confirma manualmente.";
    } else if (method === "pix") {
      btn.textContent = "Registrar pedido";
      $("#pix-info").textContent = "Sem custo extra: é só registrar e aguardar a liberação do download.";
    } else {
      btn.textContent = "Registrar pedido";
      $("#pix-info").textContent = "Cartão/boleto: o pedido fica registrado e o fotógrafo combina o pagamento com você. " +
        "Confirmação automática só existe no Pix via Mercado Pago, quando configurado.";
    }
  }
  $("#pedido-pagamento").addEventListener("change", syncPagamentoUI);

  function hidePixPanel() { $("#pix-panel").hidden = true; }

  function showPixPanel({ copiaCola, qrBase64, automatico, aviso }) {
    const panel = $("#pix-panel");
    panel.hidden = false;
    $("#pix-qr").innerHTML = "";
    if (qrBase64) {
      const img = document.createElement("img");
      img.alt = "QR code Pix";
      img.src = "data:image/png;base64," + qrBase64;
      $("#pix-qr").appendChild(img);
    } else if (copiaCola && window.QRCode) {
      // QR gerado no navegador (biblioteca qrcodejs via CDN); o código
      // em si não sai do aparelho — nada é enviado a terceiros.
      new window.QRCode($("#pix-qr"), { text: copiaCola, width: 220, height: 220, correctLevel: window.QRCode.CorrectLevel.M });
    }
    $("#pix-codigo").value = copiaCola || "";
    $("#pix-status").textContent = aviso ||
      (automatico
        ? "⏳ Aguardando pagamento… assim que o Pix cair, o botão de download aparece aqui automaticamente, sem recarregar."
        : "⏳ Pague pelo QR ou copia e cola e avise o fotógrafo. Assim que ele confirmar, o botão de download aparece aqui automaticamente, sem recarregar.");
    panel.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  $("#pix-copiar").addEventListener("click", async () => {
    const code = $("#pix-codigo").value;
    if (!code) return;
    try { await navigator.clipboard.writeText(code); }
    catch (_) { $("#pix-codigo").select(); document.execCommand("copy"); }
    $("#pix-copiar").textContent = "✅ Código copiado!";
    setTimeout(() => { $("#pix-copiar").textContent = "Copiar código Pix"; }, 2500);
  });

  // Tenta Pix dinâmico do Mercado Pago (confirmação automática via
  // webhook). Se a API não estiver configurada (501) ou faltar e-mail,
  // cai para o Pix estático gerado no navegador com txid do pedido.
  async function gerarPix(order, t) {
    const email = $("#pedido-email").value.trim();
    if (SUPABASE_ON && email) {
      try {
        const res = await fetch("/api/criar-pagamento", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            order_id: order.id,
            amount: t.total,
            description: "Fotos extras — " + (current.client_name || "Eltchongas"),
            payer_email: email,
            payer_name: $("#pedido-nome").value.trim()
          })
        });
        if (res.ok) {
          const data = await res.json();
          if (data.qr_code) {
            showPixPanel({ copiaCola: data.qr_code, qrBase64: data.qr_code_base64, automatico: true });
            return;
          }
        }
      } catch (_) { /* sem API (ex.: preview local): usa Pix estático */ }
    }
    const copiaCola = window.EltchongasPix?.buildPixCode({
      key: settings.pix_key || settings.pixKey,
      receiverName: settings.pix_receiver_name || settings.pixReceiverName || settings.studio_name || settings.studioName,
      city: settings.pix_city || settings.pixCity,
      amount: t.total,
      txid: order.pix_txid,
      description: "Fotos extras Eltchongas"
    });
    if (copiaCola) {
      showPixPanel({ copiaCola, automatico: false });
    } else {
      showPixPanel({
        copiaCola: settings.pix_key || settings.pixKey || "",
        aviso: "⚠️ O fotógrafo ainda não cadastrou nome do recebedor e cidade do Pix nas configurações, " +
          "então não deu para gerar o QR com valor. Pague " + BRL(t.total) + " na chave acima e avise o fotógrafo."
      });
    }
  }

  async function openGallery(code) {
    const g = await db.galleryByCode(code);
    if (!g) { $("#msg-acesso").textContent = "Código não encontrado. Confira e tente de novo."; return; }
    stopPolling();
    current = g; selected.clear();
    $("#msg-acesso").textContent = "";
    hidePixPanel();
    $("#galeria").hidden = false;
    $("#galeria-titulo").textContent = g.client_name || g.clientName;
    const t = totals();
    $("#galeria-info").textContent = g.photos.length + " fotos • " + t.pacote + " incluídas no pacote • extra " + BRL(t.preco) + "/foto. Toque nas fotos para selecionar. As prévias têm marca d'água; o download em alta libera após o pagamento.";
    $("#photo-grid").innerHTML = g.photos.map(p =>
      "<figure class='photo-card' data-id='" + esc(p.id) + "' role='button' tabindex='0' aria-pressed='false' aria-label='Selecionar foto " + esc(p.name || "") + "'>" +
      "<canvas class='photo-preview' width='720' height='900' aria-hidden='true'></canvas>" +
      "<span class='check'>✓</span>" +
      "<figcaption>" + esc(p.name || "") + "</figcaption></figure>").join("") ||
      "<p class='muted'>Esta galeria ainda não tem fotos.</p>";
    // Renderiza as prévias protegidas sob demanda (perto da tela).
    const cards = [...document.querySelectorAll(".photo-card")];
    const renderCard = (card) => {
      const p = g.photos.find(f => f.id === card.dataset.id);
      if (p) drawProtectedPreview(card.querySelector("canvas"), p.url);
    };
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((entries) => {
        entries.forEach(en => { if (en.isIntersecting) { renderCard(en.target); io.unobserve(en.target); } });
      }, { rootMargin: "400px" });
      cards.forEach(c => io.observe(c));
    } else {
      cards.forEach(renderCard);
    }
    cards.forEach(card => {
      const toggle = () => {
        const id = card.dataset.id;
        selected.has(id) ? selected.delete(id) : selected.add(id);
        card.classList.toggle("selected", selected.has(id));
        card.setAttribute("aria-pressed", String(selected.has(id)));
        renderResumo();
      };
      card.addEventListener("click", toggle);
      card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(); } });
    });
    settings = await db.getSettings().catch(() => ({}));
    renderResumo(); renderDownloads();
    startPolling();
    $("#galeria").scrollIntoView({ behavior: "smooth" });
  }
  $("#form-codigo").addEventListener("submit", async (e) => {
    e.preventDefault();
    $("#msg-acesso").textContent = "Procurando sua galeria…";
    try { await openGallery($("#codigo").value.trim().toUpperCase()); }
    catch (err) { $("#msg-acesso").textContent = "Erro ao acessar: " + err.message; }
  });
  $("#form-pedido").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!current || !selected.size) { $("#msg-pedido").textContent = "Selecione ao menos uma foto."; return; }
    const t = totals();
    const method = $("#pedido-pagamento").value;
    try {
      const order = await db.createOrder(current.id, {
        customer_name: $("#pedido-nome").value.trim(),
        payment_method: method,
        photo_ids: [...selected], extras_qty: t.extras, total: t.total,
        pix_txid: window.EltchongasPix ? window.EltchongasPix.genTxid() : null
      });
      current.orders = [order, ...(current.orders || [])];
      settings = await db.getSettings().catch(() => settings);
      if (method === "pix" && t.total > 0) {
        $("#msg-pedido").textContent = "Pedido registrado! Pague " + BRL(t.total) + " pelo Pix abaixo.";
        await gerarPix(order, t);
      } else if (t.total > 0) {
        hidePixPanel();
        $("#msg-pedido").textContent = "Pedido registrado! Combine o pagamento de " + BRL(t.total) + " via " +
          (method === "cartao" ? "cartão" : "boleto") + " com o fotógrafo. O download em alta libera após a confirmação.";
      } else {
        hidePixPanel();
        $("#msg-pedido").textContent = "Pedido registrado, sem custo extra! Aguardando o fotógrafo liberar — o botão de download aparece aqui automaticamente.";
      }
      renderDownloads();
      startPolling();
    } catch (err) { $("#msg-pedido").textContent = "Erro ao registrar: " + err.message; }
  });

  // ---------- Admin ----------
  // Senha simples só neste navegador: guardamos apenas o hash (SHA-256).
  // Isto NÃO é segurança de verdade no modo Supabase (ver README/schema):
  // quem tiver a anon key pode chamar a API. Serve como trava casual.
  const ADMIN_KEY = "eltchongas-admin-hash";
  async function sha256(text) {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
  }
  const hasAdmin = () => !!localStorage.getItem(ADMIN_KEY);
  function syncAdminLabel() {
    $("#admin-senha-label").firstChild.textContent = hasAdmin() ? "Senha do admin" : "Crie sua senha do admin";
    $("#admin-senha-ajuda").textContent = hasAdmin() ? "" : "Primeira vez aqui: a senha que você digitar vira sua senha do admin neste navegador.";
  }
  syncAdminLabel();

  async function renderAdmin() {
    const galleries = await db.listGalleries();
    $("#admin-lista").innerHTML = galleries.length ? galleries.map(g => {
      const orders = (g.orders || []).map(o =>
        "<div class='order-row'><span><strong>" + esc(o.customer_name || "Cliente") + "</strong> • " +
        (o.photo_ids || []).length + " foto(s) • " + BRL(o.total) + " via " + esc(o.payment_method) + "</span>" +
        "<span><span class='badge " + (o.status === "pago" ? "pago" : "") + "'>" + (o.status === "pago" ? "Pago" : "Aguardando pagamento") + "</span> " +
        (o.status !== "pago" ? "<button class='btn-small' data-pagar='" + esc(g.id) + "|" + esc(o.id) + "'>Marcar pago</button>" : "") + "</span></div>").join("");
      return "<div class='admin-gallery'><strong>" + esc(g.client_name || g.clientName) + "</strong> — código <code>" + esc(g.code) + "</code><br>" +
        "<span class='muted'>" + (g.photos || []).length + " foto(s) • pacote " + (g.package_qty ?? g.packageQty) + " • extra " + BRL(g.extra_price ?? g.extraPrice) + "</span>" +
        (orders || "<p class='muted'>Nenhum pedido ainda.</p>") + "</div>";
    }).join("") : "<p class='muted'>Nenhuma galeria criada ainda.</p>";
    document.querySelectorAll("[data-pagar]").forEach(btn => btn.addEventListener("click", async () => {
      const [gid, oid] = btn.dataset.pagar.split("|");
      await db.markPaid(gid, oid);
      await renderAdmin();
      if (current && current.id === gid) {
        const g = await db.galleryByCode(current.code);
        if (g) { current.orders = g.orders; hidePixPanel(); renderDownloads(true); stopPolling(); }
      }
    }));
    const s = await db.getSettings().catch(() => ({}));
    settings = s;
    $("#c-estudio").value = s.studio_name || s.studioName || "";
    $("#c-pix").value = s.pix_key || s.pixKey || "";
    $("#c-pix-nome").value = s.pix_receiver_name || s.pixReceiverName || "";
    $("#c-pix-cidade").value = s.pix_city || s.pixCity || "";
    $("#c-whats").value = s.whatsapp || "";
  }
  $("#form-admin").addEventListener("submit", async (e) => {
    e.preventDefault();
    const hash = await sha256($("#admin-senha").value);
    if (!hasAdmin()) localStorage.setItem(ADMIN_KEY, hash);
    else if (localStorage.getItem(ADMIN_KEY) !== hash) { $("#msg-admin").textContent = "Senha incorreta."; return; }
    $("#msg-admin").textContent = "";
    $("#admin-login").hidden = true;
    $("#admin-panel").hidden = false;
    try { await renderAdmin(); } catch (err) { $("#msg-admin").textContent = "Erro ao carregar: " + err.message; }
  });
  $("#admin-sair").addEventListener("click", () => {
    $("#admin-panel").hidden = true; $("#admin-login").hidden = false; $("#admin-senha").value = "";
  });
  $("#form-galeria").addEventListener("submit", async (e) => {
    e.preventDefault();
    const files = [...$("#g-fotos").files];
    $("#msg-galeria").textContent = "Criando galeria" + (files.length ? " e enviando " + files.length + " foto(s)…" : "…");
    try {
      const g = await db.createGallery({
        code: genCode(),
        client_name: $("#g-nome").value.trim(),
        package_qty: Number($("#g-pacote").value),
        extra_price: Number($("#g-extra").value)
      }, files);
      $("#msg-galeria").textContent = "Galeria criada! Código do cliente: " + g.code + " — envie esse código para ele acessar aqui na página de clientes.";
      e.target.reset(); $("#g-pacote").value = 10; $("#g-extra").value = 15;
      await renderAdmin();
    } catch (err) { $("#msg-galeria").textContent = "Erro: " + err.message; }
  });
  $("#form-config").addEventListener("submit", async (e) => {
    e.preventDefault();
    const s = {
      studio_name: $("#c-estudio").value.trim(),
      pix_key: $("#c-pix").value.trim(),
      pix_receiver_name: $("#c-pix-nome").value.trim(),
      pix_city: $("#c-pix-cidade").value.trim(),
      whatsapp: $("#c-whats").value.trim()
    };
    try {
      const r = await db.saveSettings(s);
      settings = s;
      $("#msg-config").textContent = r.schemaAntigo
        ? "Configurações básicas salvas, mas nome/cidade do Pix NÃO: rode o supabase/schema.sql atualizado no SQL Editor do Supabase e salve de novo."
        : "Configurações salvas" + (SUPABASE_ON ? " no Supabase." : " neste navegador (modo demonstração).") +
          (s.pix_key && s.pix_receiver_name && s.pix_city ? " QR Pix com valor já funciona no checkout." : " Para o QR Pix com valor, preencha chave, nome do recebedor e cidade.");
    } catch (err) { $("#msg-config").textContent = "Erro: " + err.message; }
  });
})();
