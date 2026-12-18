// js/importacao.js — leitura da fatura exportada pelo banco (CSV ou OFX)
// e montagem dos lançamentos. Não toca no DOM nem no Firestore (testável).
//
// Ideia central: o arquivo É uma fatura. Em vez de recalcular a fatura pela
// data de cada compra (que varia de banco para banco), o usuário confirma a
// "fatura de destino" e todas as compras entram nela. Parcela k/n entra na
// fatura de destino e as seguintes (k+1..n) nas faturas dos meses seguintes.
import { vencimentoDaFatura, deslocarFaturaMes, faturaMesDaCompra } from './cartao.js';
import { CATEGORIAS } from './validation.js';

/* ------------------------------------------------------------------ leitura */

/** Lê o texto do arquivo e devolve { itens, erro }. */
export function lerFatura(texto, nomeArquivo = '') {
  const ehOFX = /\.ofx$/i.test(nomeArquivo) || /<STMTTRN>/i.test(texto);
  const brutos = ehOFX ? lerOFX(texto) : lerCSV(texto);
  if (brutos.erro) return { itens: [], erro: brutos.erro };
  if (!brutos.linhas.length) return { itens: [], erro: 'Não encontrei lançamentos no arquivo.' };
  return { itens: classificar(brutos.linhas), erro: null };
}

function lerOFX(texto) {
  const blocos = texto.split(/<STMTTRN>/i).slice(1);
  const tag = (b, nome) => {
    const m = b.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, 'i'));
    return m ? m[1].trim() : '';
  };
  const linhas = [];
  for (const b of blocos) {
    const data = lerData(tag(b, 'DTPOSTED').slice(0, 8));
    const valor = lerValor(tag(b, 'TRNAMT'));
    const descricao = tag(b, 'MEMO') || tag(b, 'NAME');
    if (data && valor !== null) linhas.push({ data, descricao, valor });
  }
  return { linhas };
}

function lerCSV(texto) {
  const limpo = texto.replace(/^﻿/, '');
  const primeira = limpo.split(/\r?\n/).find((l) => l.trim()) || '';
  const sep = [';', ',', '\t'].sort((a, b) => contar(primeira, b) - contar(primeira, a))[0];
  const tabela = csvParaTabela(limpo, sep).filter((l) => l.some((c) => c.trim()));
  if (tabela.length < 2) return { erro: 'O arquivo parece vazio.' };

  const cab = tabela[0].map(normalizar);
  const iData = cab.findIndex((c) => /^(data|date|dt)\b/.test(c));
  const iDesc = cab.findIndex((c) => /(descri|title|titulo|lancamento|estabelecimento|historico|memo|nome)/.test(c));
  let iValor = cab.findIndex((c) => /^valor( \(r\$\)| em reais| r\$)?$/.test(c) || /^(amount|valor brl)$/.test(c));
  if (iValor < 0) iValor = cab.findIndex((c) => /(valor|amount|montante)/.test(c) && !/dolar|usd|us\$/.test(c));
  // alguns bancos põem "Parcela 2/3" numa coluna à parte (ex.: "Tipo")
  const iParc = cab.findIndex((c, i) => i !== iDesc && /^(parcela|parcelas|tipo|tipo de compra)$/.test(c));
  if (iData < 0 || iValor < 0) {
    return { erro: 'Não reconheci as colunas do CSV. Ele precisa ter um cabeçalho com data, descrição e valor.' };
  }
  const linhas = [];
  for (const l of tabela.slice(1)) {
    const data = lerData(l[iData]);
    const valor = lerValor(l[iValor]);
    if (!data || valor === null) continue;
    linhas.push({ data, descricao: iDesc >= 0 ? (l[iDesc] || '').trim() : '', valor,
      extra: iParc >= 0 ? (l[iParc] || '').trim() : '' });
  }
  return { linhas };
}

function contar(s, ch) { return s.split(ch).length - 1; }

function csvParaTabela(texto, sep) {
  const linhas = []; let linha = []; let campo = ''; let aspas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (aspas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') aspas = false;
      else campo += c;
    } else if (c === '"') aspas = true;
    else if (c === sep) { linha.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      linha.push(campo); linhas.push(linha); linha = []; campo = '';
    } else campo += c;
  }
  if (campo || linha.length) { linha.push(campo); linhas.push(linha); }
  return linhas;
}

const normalizar = (s) => (s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** '15/12/2026', '15/12/26', '2026-12-15', '20261215' -> '2026-12-15' (ou null). */
export function lerData(s) {
  const t = (s || '').trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (m) {
    const ano = m[3].length === 2 ? '20' + m[3] : m[3];
    return `${ano}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return null;
}

/** 'R$ 1.234,56', '-12.50', '1,234.56', '(45,00)' -> centavos com sinal (ou null). */
export function lerValor(s) {
  let t = (s || '').trim();
  if (!t) return null;
  const sem = t.replace(/\s/g, '');
  // negativo: '-' antes do primeiro dígito, '-' no fim ou entre parênteses
  const neg = /^[^\d]*-/.test(sem) || /-$/.test(sem) || /^\(.*\)$/.test(sem);
  t = t.replace(/[^\d.,]/g, '');
  if (!t) return null;
  const ultVirg = t.lastIndexOf(','), ultPonto = t.lastIndexOf('.');
  if (ultVirg >= 0 && ultPonto >= 0) {
    // o separador que aparece por último é o decimal
    t = ultVirg > ultPonto ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  } else if (ultVirg >= 0) {
    t = t.replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(t)) {
    t = t.replace(/\./g, ''); // "1.234" = mil duzentos e trinta e quatro
  }
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  const c = Math.round(n * 100);
  return neg ? -c : c;
}

/* ------------------------------------------------------------ classificação */

const RE_PARCELA = [
  /\bparc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\b/i,
  /\s(\d{1,2})\/(\d{1,2})\s*$/
];
const RE_NAO_COMPRA = /(pagamento|pgto|estorno|credito de|cr[eé]dito em|ajuste|desconto|reembolso|cashback|anuidade diferenciada)/i;

/** Separa compras de pagamentos, detecta parcelas e sugere conta. */
function classificar(linhas) {
  // Em geral as compras são a maioria; o sinal delas define o que é "compra".
  const pos = linhas.filter((l) => l.valor > 0).length;
  const sinalCompra = pos >= linhas.length - pos ? 1 : -1;
  return linhas.map((l, i) => {
    let { parcela, parcelasTotal, resto } = extrairParcela(l.descricao);
    if (parcelasTotal === 1 && l.extra) {
      const p = extrairParcela(' ' + l.extra);
      if (p.parcelasTotal > 1) ({ parcela, parcelasTotal } = p);
    }
    const ehCompra = Math.sign(l.valor) === sinalCompra && l.valor !== 0 && !RE_NAO_COMPRA.test(l.descricao);
    return {
      chave: `i${i}`,
      data: l.data,
      descricao: l.descricao,
      valorCentavos: Math.abs(l.valor),
      ehCompra,
      parcela, parcelasTotal,
      contaSugerida: sugerirConta(resto)
    };
  });
}

export function extrairParcela(descricao) {
  const d = descricao || '';
  for (const re of RE_PARCELA) {
    const m = d.match(re);
    if (m) {
      const k = Number(m[1]), n = Number(m[2]);
      if (n > 1 && n <= 48 && k >= 1 && k <= n) {
        return { parcela: k, parcelasTotal: n, resto: d.replace(m[0], ' ') };
      }
    }
  }
  return { parcela: 1, parcelasTotal: 1, resto: d };
}

function sugerirConta(texto) {
  return (texto || '')
    .replace(/\s*[-–·|]\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, 40) || 'COMPRA';
}

/* ---------------------------------------------- sugestões a partir do app */

const PALAVRAS = [
  [/uber|99 ?app|99pop|cabify|posto|shell|ipiranga|petrobras|estacion|pedagio|sem parar|veloe|conectcar/i, 'TRANSPORTE'],
  [/ifood|rappi|restaurante|lanch|padaria|mercado|supermerc|hortifruti|acougue|pizza|burger|cafe/i, 'ALIMENTAÇÃO'],
  [/farmacia|drogaria|droga ?raia|pacheco|academia|smart ?fit|clinica|laborat/i, 'BEM-ESTAR'],
  [/netflix|spotify|disney|prime video|hbo|max\b|steam|playstation|xbox|cinema|ingresso/i, 'LAZER'],
  [/pet|veterin|cobasi|petz/i, 'VETERINÁRIO']
];

/**
 * Completa cada item com categoria sugerida e marca os que já existem no app.
 * @param gastos lista atual de gastos do app
 * @param faturaDestino 'YYYY-MM'
 */
export function prepararRevisao(itens, gastos, faturaDestino) {
  // última categoria usada para cada conta
  const catPorConta = new Map();
  for (const g of [...gastos].sort((a, b) => (a.data || '').localeCompare(b.data || ''))) {
    if (g.conta && g.categoria) catPorConta.set(g.conta, g.categoria);
  }
  return itens.map((it) => {
    const categoria = catPorConta.get(it.contaSugerida)
      || (PALAVRAS.find(([re]) => re.test(it.descricao)) || [])[1]
      || 'COMPRAS';
    const jaExiste = jaExisteNaFatura(it, gastos, faturaDestino);
    return {
      ...it,
      categoria: CATEGORIAS.includes(categoria) ? categoria : 'COMPRAS',
      jaExiste,
      // por padrão, marca só compras que ainda não estão no app
      selecionado: it.ehCompra && !jaExiste
    };
  });
}

/**
 * A compra já está no app nesta fatura? (mesmo valor, ±1 centavo, e mesma
 * data de compra ou mesma conta; em parcelado, também a mesma parcela).
 */
export function jaExisteNaFatura(it, gastos, faturaDestino) {
  return gastos.some((g) =>
    g.forma === 'credito' &&
    (g.faturaMes || (g.data || '').slice(0, 7)) === faturaDestino &&
    Math.abs((g.valor || 0) - it.valorCentavos) <= 1 &&
    (g.dataCompra === it.data || g.conta === it.contaSugerida) &&
    (it.parcelasTotal <= 1 || g.parcela === it.parcela));
}

/** Fatura mais provável do arquivo: a da compra mais recente. */
export function sugerirFaturaDestino(itens, diaFechamento, excecoes = {}) {
  const datas = itens.filter((i) => i.ehCompra && i.parcela === 1).map((i) => i.data).sort();
  const ref = datas[datas.length - 1] || itens.map((i) => i.data).sort().pop();
  if (!ref) return null;
  return diaFechamento ? faturaMesDaCompra(ref, diaFechamento, excecoes) : ref.slice(0, 7);
}

/* ------------------------------------------------------------- montagem */

/**
 * Lançamentos (formato aceito por validarGasto) de um item revisado.
 * Parcela k/n: cria k..n, a primeira na fatura de destino.
 */
export function montarLancamentos(item, faturaDestino, diaVencimento, compraId) {
  const k = item.parcela || 1;
  const n = item.parcelasTotal || 1;
  const compraBR = item.data.split('-').reverse().join('/');
  const obsBase = (item.obs || '').trim();
  const obs = obsBase ? `${obsBase} · compra ${compraBR}` : `compra ${compraBR}`;
  const out = [];
  for (let p = k; p <= n; p++) {
    const faturaMes = deslocarFaturaMes(faturaDestino, p - k);
    out.push({
      conta: item.conta,
      categoria: item.categoria,
      obs,
      forma: 'credito',
      valorCentavos: item.valorCentavos,
      data: vencimentoDaFatura(faturaMes, diaVencimento),
      dataCompra: item.data,
      faturaMes,
      parcela: p,
      parcelasTotal: n,
      compraId
    });
  }
  return out;
}
