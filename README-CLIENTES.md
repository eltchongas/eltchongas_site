# Área de clientes — galeria, Pix e download automático

A página `clientes.html` funciona em dois modos:

- **Demonstração**: sem Supabase configurado, tudo fica só no navegador.
- **Real**: com Supabase ligado (passos abaixo), o cliente acessa de
  qualquer celular com o código de 6 caracteres, seleciona as fotos,
  paga os extras por Pix (QR code + copia e cola com valor exato) e,
  quando o pagamento é confirmado, o **botão de download em alta
  aparece automaticamente** na tela dele (barra fixa no rodapé +
  lista de fotos), sem recarregar a página.

## 1. Ligar o Supabase (grátis, ~10 min)

1. Crie conta em [supabase.com](https://supabase.com) → **New project**
   (nome `eltchongas`, região São Paulo se aparecer).
2. **SQL Editor** → **New query** → cole todo o `supabase/schema.sql`
   deste repositório → **Run**. Isso cria as tabelas e o bucket
   `galerias`. (Se você já tinha rodado uma versão anterior do schema,
   rode de novo: ele é idempotente e só adiciona as colunas novas
   `pix_receiver_name`, `pix_city`, `pix_txid` e `mp_payment_id`.)
3. **Project Settings → API**: copie a **Project URL** e a chave
   **anon public** (nunca a `service_role` no site) e cole em
   `assets/js/supabase-config.js`. Publique — a Vercel atualiza sozinha.

## 2. Configurar o Pix "maquininha" (QR com valor)

Na página **Clientes → Área do fotógrafo → Configurações**, preencha:

- **Chave Pix** (e-mail, telefone, CPF ou chave aleatória);
- **Nome do recebedor Pix** — como aparece no seu banco;
- **Cidade do recebedor Pix** — ex.: Currais Novos.

Com isso, no checkout o cliente escolhe Pix e recebe na hora o
**QR code + Pix copia e cola** (BR Code válido, valor exato dos
extras, txid único do pedido), gerados no navegador dele — nenhum
dado passa por terceiros. Você confirma o recebimento no seu banco e
clica **Marcar pago** no painel; a tela do cliente detecta em até
15 segundos (polling) e libera o download sozinha.

> Sem nome/cidade cadastrados, o QR com valor não é gerado e o cliente
> vê só a chave. Preencha os três campos.

## 3. Confirmação 100% automática com Mercado Pago (opcional)

Para o download liberar **sem você clicar em nada** quando o Pix cair:

1. Crie/entre na sua conta em [mercadopago.com.br](https://www.mercadopago.com.br)
   e, no painel de desenvolvedores, pegue o **Access Token de produção**
   da sua aplicação.
2. Na **Vercel** (projeto do site → **Settings → Environment Variables**),
   cadastre:
   - `MERCADOPAGO_ACCESS_TOKEN` — o access token de produção;
   - `SUPABASE_URL` — `https://<seu-projeto>.supabase.co`;
   - `SUPABASE_SERVICE_ROLE_KEY` — chave **secreta** do Supabase
     (Project Settings → API → `service_role`/`secret`; ela fica só na
     Vercel, nunca no código nem no navegador);
   - `MERCADOPAGO_WEBHOOK_SECRET` — opcional, recomendado: segredo de
     assinatura do webhook (passo 3).
3. No painel do Mercado Pago, em **Webhooks**, cadastre a URL
   `https://www.eltchongas.com.br/api/webhook-mercadopago`
   para o evento **Order (Mercado Pago)** (tópico `orders`, da API de
   Orders — não o evento antigo de pagamentos) e copie o segredo de assinatura
   para a env acima.
4. Faça um novo deploy na Vercel (para as envs valerem).

Como funciona: o cliente informa o e-mail no checkout (o Mercado Pago
exige), `api/criar-pagamento.js` cria a cobrança Pix dinâmica
conferindo o valor direto no banco, e quando o pagamento é aprovado o
Mercado Pago chama `api/webhook-mercadopago.js`, que valida a
assinatura, consulta a order na API (`GET /v1/orders/{id}`) e, se ela
estiver `processed`/`accredited`, marca o pedido como pago.
O polling da página libera o download em até 15 segundos.

Sem essas envs, as APIs retornam 501 e tudo continua funcionando no
modo do passo 2 (Pix estático + confirmação manual). Cartão e boleto
seguem manuais (você combina com o cliente); automático, por
enquanto, só o Pix via Mercado Pago.

## Proteção das imagens — o que dá e o que não dá

O que está implementado nas prévias do cliente:

- foto renderizada em **canvas em resolução reduzida** (máx. 720×900),
  com **marca d'água ELTCHONGAS repetida em grade diagonal embutida
  nos pixels** — não é uma camada removível por cima;
- **nenhum `<img>` com a URL original** no DOM da galeria;
- bloqueio de menu de contexto (botão direito / toque longo),
  arrastar, seleção de texto/imagem e atalhos Ctrl/Cmd+S, P e U;
- download em alta resolução **só depois do pagamento confirmado**.

**Limite honesto:** impedir screenshot/print da tela é **impossível**
em qualquer site ou aplicativo — quem vê a foto na tela sempre pode
fotografar a tela. A proteção real aqui é que qualquer cópia feita
assim sai **pequena e coberta de marcas d'água**, sem valor comercial,
enquanto a foto limpa em alta só é entregue após o pagamento.

## Uso no dia a dia

- **Área do fotógrafo**: defina sua senha do admin (fica só no seu
  navegador), crie a galeria (cliente, fotos do pacote, preço do
  extra, upload) e envie o **código de 6 caracteres** ao cliente.
- Pedidos aparecem no painel com status; **Marcar pago** libera o
  download do cliente na hora (ou o webhook do Mercado Pago faz isso
  sozinho, se configurado).

## Limites honestos

- Plano grátis do Supabase: ~500 MB de banco e 1 GB de arquivos.
  Foto em alta pesa: apague galerias antigas já entregues.
- A segurança do acesso é "trava casual": chave pública + código de
  6 caracteres. Não guarde dados sensíveis nas galerias. Detalhes no
  topo do `supabase/schema.sql`.
