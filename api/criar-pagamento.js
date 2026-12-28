// Vercel Serverless Function — cria cobrança Pix dinâmica no Mercado Pago.
//
// Variáveis de ambiente necessárias (Vercel > Settings > Environment Variables):
//   MERCADOPAGO_ACCESS_TOKEN  — access token de PRODUÇÃO da conta Mercado Pago
//   SUPABASE_URL              — https://<projeto>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY — chave secreta service_role/secret do Supabase
// Nenhum segredo fica no código nem no navegador. Sem as envs, retorna
// 501 e o front cai para o Pix estático (QR/copia-e-cola gerado no cliente)
// com confirmação manual pelo fotógrafo.

function supabaseHeaders(key) {
  const headers = { apikey: key, "Content-Type": "application/json" };
  // Chaves legadas (JWT) também vão como Bearer; chaves novas sb_secret_
  // são enviadas só no header apikey.
  if (!key.startsWith("sb_")) headers.Authorization = "Bearer " + key;
  return headers;
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "metodo_nao_permitido" });

  const mpToken = process.env.MERCADOPAGO_ACCESS_TOKEN;
  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!mpToken || !supabaseUrl || !serviceKey) {
    return res.status(501).json({ error: "mercadopago_nao_configurado" });
  }

  const { order_id, amount, description, payer_email, payer_name } = req.body || {};
  if (!order_id || !(Number(amount) > 0)) {
    return res.status(400).json({ error: "pedido_ou_valor_invalido" });
  }
  if (!payer_email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(payer_email)) {
    // O Mercado Pago exige e-mail do pagador para Pix.
    return res.status(400).json({ error: "email_obrigatorio" });
  }

  try {
    // Confere o pedido no banco: o valor cobrado é o do pedido, não o
    // que o navegador mandou (evita adulteração do total).
    const orderRes = await fetch(
      supabaseUrl + "/rest/v1/orders?id=eq." + encodeURIComponent(order_id) + "&select=id,total,status",
      { headers: supabaseHeaders(serviceKey) }
    );
    if (!orderRes.ok) return res.status(502).json({ error: "falha_ao_consultar_pedido" });
    const [order] = await orderRes.json();
    if (!order) return res.status(404).json({ error: "pedido_nao_encontrado" });
    if (order.status === "pago") return res.status(409).json({ error: "pedido_ja_pago" });
    if (Math.abs(Number(order.total) - Number(amount)) > 0.005) {
      return res.status(400).json({ error: "valor_divergente" });
    }

    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const mpRes = await fetch("https://api.mercadopago.com/v1/payments", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + mpToken,
        "Content-Type": "application/json",
        "X-Idempotency-Key": String(order_id)
      },
      body: JSON.stringify({
        transaction_amount: Number(Number(order.total).toFixed(2)),
        description: description || "Fotos extras — Eltchongas",
        payment_method_id: "pix",
        external_reference: String(order_id),
        notification_url: "https://" + host + "/api/webhook-mercadopago",
        payer: {
          email: payer_email,
          first_name: String(payer_name || "Cliente").split(" ")[0]
        }
      })
    });
    const payment = await mpRes.json().catch(() => ({}));
    if (!mpRes.ok) {
      return res.status(502).json({ error: "mercadopago_recusou", detail: payment.message || mpRes.status });
    }

    const tx = payment.point_of_interaction?.transaction_data || {};

    // Guarda o id do pagamento no pedido (best-effort; coluna criada
    // pelo schema.sql atualizado).
    await fetch(supabaseUrl + "/rest/v1/orders?id=eq." + encodeURIComponent(order_id), {
      method: "PATCH",
      headers: { ...supabaseHeaders(serviceKey), Prefer: "return=minimal" },
      body: JSON.stringify({ mp_payment_id: String(payment.id) })
    }).catch(() => {});

    return res.status(200).json({
      payment_id: payment.id,
      status: payment.status,
      qr_code: tx.qr_code || null,               // Pix copia e cola dinâmico
      qr_code_base64: tx.qr_code_base64 || null, // imagem do QR (PNG base64)
      ticket_url: tx.ticket_url || null
    });
  } catch (err) {
    return res.status(500).json({ error: "erro_interno", detail: String(err && err.message || err) });
  }
}
