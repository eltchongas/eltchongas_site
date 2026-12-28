// Vercel Serverless Function — webhook do Mercado Pago.
// URL para cadastrar no painel do Mercado Pago (Webhooks > Pagamentos):
//   https://www.eltchongas.com.br/api/webhook-mercadopago
//
// Quando um pagamento Pix é APROVADO, marca o pedido como "pago" no
// Supabase; a página do cliente detecta via polling (15s) e libera o
// botão de download em alta automaticamente, sem recarregar.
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

function validSignature(req, paymentId) {
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  if (!secret) return true; // sem segredo configurado, confia na consulta à API abaixo
  const signature = req.headers["x-signature"] || "";
  const parts = Object.fromEntries(
    signature.split(",").map((p) => p.split("=").map((s) => s.trim()))
  );
  if (!parts.ts || !parts.v1) return false;
  const manifest =
    "id:" + paymentId +
    ";request-id:" + (req.headers["x-request-id"] || "") +
    ";ts:" + parts.ts + ";";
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
  const paymentId =
    body?.data?.id || req.query?.["data.id"] || req.query?.id || null;
  if (!paymentId) return res.status(200).json({ ok: true, ignored: "sem_id" });
  if (!validSignature(req, paymentId)) {
    return res.status(401).json({ error: "assinatura_invalida" });
  }

  try {
    // Nunca confia só no webhook: consulta o pagamento na API do MP.
    const mpRes = await fetch("https://api.mercadopago.com/v1/payments/" + paymentId, {
      headers: { Authorization: "Bearer " + mpToken }
    });
    if (!mpRes.ok) return res.status(200).json({ ok: true, ignored: "pagamento_nao_consultado" });
    const payment = await mpRes.json();

    if (payment.status !== "approved" || !payment.external_reference) {
      return res.status(200).json({ ok: true, status: payment.status });
    }

    const patch = await fetch(
      supabaseUrl + "/rest/v1/orders?id=eq." + encodeURIComponent(payment.external_reference),
      {
        method: "PATCH",
        headers: { ...supabaseHeaders(serviceKey), Prefer: "return=minimal" },
        body: JSON.stringify({ status: "pago", mp_payment_id: String(payment.id) })
      }
    );
    if (!patch.ok) return res.status(502).json({ error: "falha_ao_marcar_pago" });

    return res.status(200).json({ ok: true, pago: true });
  } catch (err) {
    return res.status(500).json({ error: "erro_interno", detail: String(err && err.message || err) });
  }
}
