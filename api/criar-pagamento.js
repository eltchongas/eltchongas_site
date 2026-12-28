// Vercel Serverless Function — cria cobrança Pix dinâmica no Mercado Pago
// usando a API de Orders (POST /v1/orders, Checkout Transparente).
// A API de Payments (/v1/payments) está descontinuada; a aplicação do
// Gabriel foi criada com "API de Orders".
//
// Variáveis de ambiente necessárias (Vercel > Settings > Environment Variables):
//   MERCADOPAGO_ACCESS_TOKEN  — access token de PRODUÇÃO da conta Mercado Pago
//   SUPABASE_URL              — https://<projeto>.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY — chave secreta service_role/secret do Supabase
// Nenhum segredo fica no código nem no navegador. Sem as envs, retorna
// 501 e o front cai para o Pix estático (QR/copia-e-cola gerado no cliente)
// com confirmação manual pelo fotógrafo.
//
// Formato (doc oficial checkout-api-orders):
//   POST https://api.mercadopago.com/v1/orders
//   { type:"online", external_reference, total_amount:"50.00",
//     description, payer:{email, first_name},
//     transactions:{ payments:[{ amount:"50.00",
//       payment_method:{ id:"pix", type:"bank_transfer" } }] } }
//   Resposta 201: status "action_required", status_detail
//   "waiting_transfer"; QR em
//   transactions.payments[0].payment_method.{qr_code,qr_code_base64,ticket_url}

function supabaseHeaders(key) {
  const headers = { apikey: key, "Content-Type": "application/json" };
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
    return res.status(400).json({ error: "email_obrigatorio" });
  }

  try {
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

    const valor = Number(order.total).toFixed(2); // Orders API: string decimal
    const mpRes = await fetch("https://api.mercadopago.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + mpToken,
        "Content-Type": "application/json",
        "X-Idempotency-Key": String(order_id)
      },
      body: JSON.stringify({
        type: "online",
        external_reference: String(order_id),
        total_amount: valor,
        description: description || "Fotos extras — Eltchongas",
        payer: {
          email: payer_email,
          first_name: String(payer_name || "Cliente").split(" ")[0]
        },
        transactions: {
          payments: [
            {
              amount: valor,
              payment_method: { id: "pix", type: "bank_transfer" }
            }
          ]
        }
      })
    });
    const mpOrder = await mpRes.json().catch(() => ({}));
    if (!mpRes.ok) {
      return res.status(502).json({ error: "mercadopago_recusou", detail: mpOrder.message || mpRes.status });
    }

    const payment = mpOrder.transactions?.payments?.[0] || {};
    const pm = payment.payment_method || {};

    await fetch(supabaseUrl + "/rest/v1/orders?id=eq." + encodeURIComponent(order_id), {
      method: "PATCH",
      headers: { ...supabaseHeaders(serviceKey), Prefer: "return=minimal" },
      body: JSON.stringify({ mp_payment_id: String(mpOrder.id) })
    }).catch(() => {});

    return res.status(200).json({
      payment_id: mpOrder.id,
      mp_payment_id: payment.id || null,
      status: mpOrder.status,
      status_detail: mpOrder.status_detail,
      qr_code: pm.qr_code || null,
      qr_code_base64: pm.qr_code_base64 || null,
      ticket_url: pm.ticket_url || null
    });
  } catch (err) {
    return res.status(500).json({ error: "erro_interno", detail: String(err && err.message || err) });
  }
}
