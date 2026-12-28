# Área de clientes — como ligar o Supabase (grátis)

A página `clientes.html` já funciona em **modo demonstração** (tudo fica
só no seu navegador). Para funcionar de verdade, com cliente acessando
de outro celular, ligue o Supabase seguindo estes passos (uns 10 min):

## 1. Criar o projeto
1. Entre em [supabase.com](https://supabase.com) e crie uma conta grátis.
2. **New project**: nome `eltchongas`, senha do banco à sua escolha
   (guarde essa senha, ela não vai no site), região **South America (São Paulo)** se aparecer.
3. Aguarde o projeto ficar pronto.

## 2. Criar as tabelas e o bucket
1. No menu do projeto, abra **SQL Editor** → **New query**.
2. Abra o arquivo `supabase/schema.sql` deste repositório, copie tudo,
   cole no editor e clique em **Run**. Deve terminar sem erro.
3. Isso já cria as tabelas (`galleries`, `photos`, `orders`,
   `studio_settings`) **e** o bucket de fotos chamado `galerias`.
   Para conferir: menu **Storage** → deve existir o bucket `galerias`
   marcado como público. Se não existir, crie com **New bucket**,
   nome `galerias`, e marque **Public bucket**.

## 3. Pegar a URL e a chave pública
1. Menu **Project Settings** (engrenagem) → **API**.
2. Copie a **Project URL** (algo como `https://abcdefgh.supabase.co`).
3. Copie a chave **anon public**.
   ⚠️ É só essa. **Nunca** use a `service_role` no site — ela é secreta.

## 4. Colar no site
Abra `assets/js/supabase-config.js` e troque os dois placeholders:

```js
window.ELTCHONGAS_SUPABASE = {
  SUPABASE_URL: "https://abcdefgh.supabase.co",
  SUPABASE_ANON_KEY: "eyJ...sua-chave-anon..."
};
```

Publique o site (commit/push — a Vercel atualiza sozinha). Pronto:
o aviso de "modo demonstração" some e a galeria passa a salvar no servidor.

## Como usar no dia a dia
- Na página **Clientes**, desça até **Área do fotógrafo** e defina sua
  senha do admin (fica só no seu navegador).
- Crie a galeria (nome do cliente, fotos do pacote, preço do extra,
  upload das fotos) e envie o **código de 6 caracteres** para o cliente.
- O cliente entra com o código, seleciona, registra o pedido e paga
  por fora (Pix/cartão/boleto). Quando o dinheiro cair, você marca
  **Marcar pago** no painel e o download em alta libera para ele.
- Em **Configurações**, cadastre nome do estúdio, chave Pix e WhatsApp.

## Limites honestos
- Plano grátis do Supabase: ~500 MB de banco e 1 GB de arquivos.
  Foto em alta pesa: apague galerias antigas entregues.
- A segurança é "trava casual": o site usa a chave pública e o cliente
  entra só com código. Não guarde dados sensíveis nas galerias.
  Detalhes no topo do `supabase/schema.sql`.
