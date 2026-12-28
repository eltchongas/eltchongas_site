// Pix estático (BR Code / EMV) gerado 100% no navegador.
// Nenhum dado é enviado a terceiros: o código "copia e cola" e o QR
// são montados aqui com a chave, o valor exato e um txid único.
(function (global) {
  "use strict";

  function normalize(text, max) {
    return String(text || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // remove acentos
      .toUpperCase().replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim()
      .slice(0, max);
  }

  function field(id, value) {
    const v = String(value);
    return id + String(v.length).padStart(2, "0") + v;
  }

  // CRC16-CCITT (polinômio 0x1021, valor inicial 0xFFFF) exigido pelo BR Code.
  function crc16(payload) {
    let crc = 0xffff;
    for (let i = 0; i < payload.length; i++) {
      crc ^= payload.charCodeAt(i) << 8;
      for (let j = 0; j < 8; j++) {
        crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1);
        crc &= 0xffff;
      }
    }
    return crc.toString(16).toUpperCase().padStart(4, "0");
  }

  function cleanKey(key) {
    // Remove espaços; telefone/CPF/CNPJ podem ir só com dígitos ou +55.
    return String(key || "").trim().replace(/\s+/g, "");
  }

  function genTxid() {
    // txid: alfanumérico, até 25 caracteres, único por pedido.
    const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
    return ("ELT" + Date.now().toString(36).toUpperCase() + rand).slice(0, 25);
  }

  // Monta o BR Code. Retorna null se faltar chave/nome/cidade/valor.
  function buildPixCode({ key, receiverName, city, amount, txid, description }) {
    const k = cleanKey(key);
    const name = normalize(receiverName, 25);
    const c = normalize(city, 15);
    const value = Number(amount);
    if (!k || !name || !c || !(value > 0)) return null;

    const merchantAccount =
      field("00", "br.gov.bcb.pix") +
      field("01", k) +
      (description ? field("02", normalize(description, 40)) : "");

    const additionalData = field("05", String(txid || "***").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "***");

    const payload =
      field("00", "01") +                       // Payload Format Indicator
      field("26", merchantAccount) +            // Merchant Account Information (Pix)
      field("52", "0000") +                     // Merchant Category Code
      field("53", "986") +                      // Moeda: BRL
      field("54", value.toFixed(2)) +           // Valor exato
      field("58", "BR") +                       // País
      field("59", name) +                       // Nome do recebedor (máx. 25)
      field("60", c) +                          // Cidade (máx. 15)
      field("62", additionalData) +             // Additional Data (txid)
      "6304";                                   // CRC16 entra a seguir

    return payload + crc16(payload);
  }

  global.EltchongasPix = { buildPixCode, crc16, genTxid, normalize };
})(typeof window !== "undefined" ? window : globalThis);
