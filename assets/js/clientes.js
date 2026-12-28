// Área de clientes Eltchongas — galeria tipo Alboom Proof.
// Dois modos:
//  - Supabase: se assets/js/supabase-config.js estiver preenchido,
//    usa REST (PostgREST) + Storage direto do navegador com a anon key.
//  - Demonstração: sem config, tudo fica no localStorage deste navegador
//    (fotos em base64 reduzido). Nada é salvo no servidor nesse modo.
(() => {
  const cfg = window.ELTCHONGAS_SUPABASE || {};
  const SUPABASE_ON = /^https:\/\/.+\.supabase\.co$/.test(cfg.SUPABASE_URL || "") &&
    cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.startsWith("COLE_AQUI");
  const $ = (s) => document.querySelector(s);
  const BRL = (v) => Number(v || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(36).slice(2));
  const genCode = () => Array.from({ length: 6 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[Math.floor(Math.random() * 31)]).join("");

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

  const db = {
    async getSettings() {
      if (!SUPABASE_ON) return demoLoad().settings || {};
      const rows = await sb("/rest/v1/studio_settings?id=eq.1&select=*");
      return rows[0] || {};
    },
    async saveSettings(s) {
      if (!SUPABASE_ON) { const d = demoLoad(); d.settings = s; demoSave(d); return; }
      await sb("/rest/v1/studio_settings", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=representation" }, body: JSON.stringify({ id: 1, ...s }) });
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
      const [o] = await sb("/rest/v1/orders", { method: "POST", body: JSON.stringify({ gallery_id: galleryId, ...order }) });
      return o;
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

  // ---------- Cliente ----------
  let current = null;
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
  }
  function renderDownloads() {
    const box = $("#downloads");
    const paid = (current.orders || []).find(o => o.status === "pago");
    if (!paid) { box.innerHTML = ""; return; }
    const ids = paid.photo_ids || paid.photoIds || [];
    const fotos = current.photos.filter(p => ids.includes(p.id));
    box.innerHTML = "<h3>Download em alta resolução liberado 🎉</h3><div class='download-list'>" +
      fotos.map(p => "<a href='" + p.url + "' download='" + (p.name || "foto.jpg") + "' target='_blank' rel='noopener'>⬇ " + (p.name || "foto") + "</a>").join("") + "</div>" +
      (SUPABASE_ON ? "" : "<p class='muted'>No modo demonstração o download é da prévia reduzida guardada neste navegador.</p>");
  }
  async function openGallery(code) {
    const g = await db.galleryByCode(code);
    if (!g) { $("#msg-acesso").textContent = "Código não encontrado. Confira e tente de novo."; return; }
    current = g; selected.clear();
    $("#msg-acesso").textContent = "";
    $("#galeria").hidden = false;
    $("#galeria-titulo").textContent = g.client_name || g.clientName;
    const t = totals();
    $("#galeria-info").textContent = g.photos.length + " fotos • " + t.pacote + " incluídas no pacote • extra " + BRL(t.preco) + "/foto. Toque nas fotos para selecionar.";
    $("#photo-grid").innerHTML = g.photos.map(p =>
      "<figure class='photo-card' data-id='" + p.id + "' role='button' tabindex='0' aria-pressed='false'>" +
      "<img src='" + p.url + "' alt='" + (p.name || "Foto do ensaio") + "' loading='lazy'>" +
      "<span class='wm'>ELTCHONGAS</span><span class='check'>✓</span>" +
      "<figcaption>" + (p.name || "") + "</figcaption></figure>").join("") ||
      "<p class='muted'>Esta galeria ainda não tem fotos.</p>";
    document.querySelectorAll(".photo-card").forEach(card => {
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
    const s = await db.getSettings().catch(() => ({}));
    $("#pix-info").textContent = s.pix_key || s.pixKey ? "Chave Pix: " + (s.pix_key || s.pixKey) : "";
    renderResumo(); renderDownloads();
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
    try {
      const order = await db.createOrder(current.id, {
        customer_name: $("#pedido-nome").value.trim(),
        payment_method: $("#pedido-pagamento").value,
        photo_ids: [...selected], extras_qty: t.extras, total: t.total
      });
      current.orders = [order, ...(current.orders || [])];
      const s = await db.getSettings().catch(() => ({}));
      $("#msg-pedido").textContent = "Pedido registrado! " + (t.total > 0
        ? "Pague " + BRL(t.total) + " via " + order.payment_method + ((s.pix_key || s.pixKey) && order.payment_method === "pix" ? " na chave " + (s.pix_key || s.pixKey) : "") + " e avise o fotógrafo. O download em alta libera após a confirmação do pagamento."
        : "Avise o fotógrafo para liberar seu download em alta resolução.");
      renderDownloads();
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
        "<div class='order-row'><span><strong>" + (o.customer_name || "Cliente") + "</strong> • " +
        (o.photo_ids || []).length + " foto(s) • " + BRL(o.total) + " via " + o.payment_method + "</span>" +
        "<span><span class='badge " + (o.status === "pago" ? "pago" : "") + "'>" + (o.status === "pago" ? "Pago" : "Aguardando pagamento") + "</span> " +
        (o.status !== "pago" ? "<button class='btn-small' data-pagar='" + g.id + "|" + o.id + "'>Marcar pago</button>" : "") + "</span></div>").join("");
      return "<div class='admin-gallery'><strong>" + (g.client_name || g.clientName) + "</strong> — código <code>" + g.code + "</code><br>" +
        "<span class='muted'>" + (g.photos || []).length + " foto(s) • pacote " + (g.package_qty ?? g.packageQty) + " • extra " + BRL(g.extra_price ?? g.extraPrice) + "</span>" +
        (orders || "<p class='muted'>Nenhum pedido ainda.</p>") + "</div>";
    }).join("") : "<p class='muted'>Nenhuma galeria criada ainda.</p>";
    document.querySelectorAll("[data-pagar]").forEach(btn => btn.addEventListener("click", async () => {
      const [gid, oid] = btn.dataset.pagar.split("|");
      await db.markPaid(gid, oid);
      await renderAdmin();
      if (current && current.id === gid) { current = await db.galleryByCode(current.code); renderDownloads(); }
    }));
    const s = await db.getSettings().catch(() => ({}));
    $("#c-estudio").value = s.studio_name || s.studioName || "";
    $("#c-pix").value = s.pix_key || s.pixKey || "";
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
    try {
      await db.saveSettings({ studio_name: $("#c-estudio").value.trim(), pix_key: $("#c-pix").value.trim(), whatsapp: $("#c-whats").value.trim() });
      $("#msg-config").textContent = "Configurações salvas" + (SUPABASE_ON ? " no Supabase." : " neste navegador (modo demonstração).");
    } catch (err) { $("#msg-config").textContent = "Erro: " + err.message; }
  });
})();
