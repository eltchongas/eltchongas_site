// Vercel Serverless Function — webhook do Mercado Pago (API de Orders).
// URL para cadastrar no painel do Mercado Pago (Webhooks > evento
// "Order (Mercado Pago)", tópico orders):
//   https://www.eltchongas.com.br/api/webhook-mercadopago
//
// Notificação: POST JSON { type:"order", action:"order.updated",
// data:{ id:"ORD..." } } e data.id também na query string.
// Quando a order fica processed/accredited, marca o pedido como
// "pago" no Supabase; a página do cliente detecta via polling (15s)
// e libera o download em alta automaticamente.
//
// Variáveis de ambiente (Vercel > Settings > Environment Variables):
//   MERCADOPAGO_ACCESS_TOKEN    — access token de produção
//   SUPABASE_URL                — https://<projeto>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY   — chave secreta service_role/secret
//   MERCADOPAGO_WEBHOOK_SECRET  — (opcional, recomendado) segredo de
//                                 assinatura do webhook no painel do MP
import { createHmac, timingSafeEqual } from "node:crypto";

function supabaseHeaders(key) {
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (!key.startsWith("sb_")) headers.Authorization = "Bearer " + key;
  return headers;
}

function validSignature(req, dataId) {
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  if (!secret) return true;
  const signature = req.headers["x-signature"] || "";
  const parts = Object.fromEntries(
    signature.split(",").map((p) => p.split("=").map((s) => s.trim()))
  );
  if (!parts.ts || !parts.v1) return false;
  // Manifest oficial; id de order (ORD...) é assinado em minúsculas.
  let manifest = "";
  if (dataId) manifest += "id:" + String(dataId).toLowerCase() + ";";
  if (req.headers["x-request-id"]) manifest += "request-id:" + req.headers["x-request-id"] + ";";
  manifest += "ts:" + parts.ts + ";";
  const expected = createHmac("sha256", secret).update(manifest).digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(req, res) {
  if (req.method === "GET") return res.status(200).json({ ok: true });
  if (req.method !== "POST") return res.status(405).json({ error: "metodo_nao_permitido" });

  const mpToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!mpToken || !supabaseUrl || !serviceKey) {
    return res.status(501).json({ error: "mercadopago_nao_configurado" });
  }

  const body = req.body || {};
  const orderId =
    req.query?.["data.id"] || body?.data?.id || req.query?.id || null;
  if (!orderId) return res.status(200).json({ ok: true, ignored: "sem_id" });
  if (!validSignature(req, orderId)) {
    return res.status(401).json({ error: "assinatura_invalida" });
  }

  try {
    // Nunca confia só no webhook: consulta a order na API do MP.
    const mpRes = await fetch("https://api.mercadopago.com/v1/orders/" + encodeURIComponent(orderId), {
      headers: { Authorization: "Bearer " + mpToken }
    });
    if (!mpRes.ok) return res.status(200).json({ ok: true, ignored: "order_nao_consultada" });
    const mpOrder = await mpRes.json();
    const payment = mpOrder.transactions?.payments?.[0] || {};

    const pago =
      mpOrder.status === "processed" &&
      (mpOrder.status_detail === "accredited" || payment.status_detail === "accredited");
    if (!pago || !mpOrder.external_reference) {
      return res.status(200).json({ ok: true, status: mpOrder.status, status_detail: mpOrder.status_detail });
    }

    const patch = await fetch(
      supabaseUrl + "/rest/v1/orders?id=eq." + encodeURIComponent(mpOrder.external_reference),
      {
        method: "PATCH",
        headers: { ...supabaseHeaders(serviceKey), Prefer: "return=minimal" },
        body: JSON.stringify({ status: "pago", mp_payment_id: String(mpOrder.id) })
      }
    );
    if (!patch.ok) return res.status(502).json({ error: "falha_ao_marcar_pago" });

    return res.status(200).json({ ok: true, pago: true });
  } catch (err) {
    return res.status(500).json({ error: "erro_interno", detail: String(err && err.message || err) });
  }
}
