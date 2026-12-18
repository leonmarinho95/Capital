// js/exportacao.js — gera os arquivos de exportação (sem tocar no DOM).
// Valores no JSON ficam em CENTAVOS, como no banco; no CSV vão em reais,
// no formato brasileiro (1234,56), para abrir direto no Excel.

/** Backup completo: lançamentos, fixos e configurações. */
export function gerarBackupJSON(estado, agora = new Date()) {
  const copiar = (lista) => (lista || []).map((x) => ({ ...x }));
  const dados = {
    app: 'Capital',
    formato: 1,
    exportadoEm: agora.toISOString(),
    observacao: 'Valores em centavos (ex.: 1250 = R$ 12,50).',
    gastos: copiar(estado.gastos),
    ganhos: copiar(estado.ganhos),
    fixos: copiar(estado.fixos),
    config: {
      cartao: estado.cartaoConfig || null,
      orcamento: estado.orcamento || null,
      metas: estado.metas || null,
      app: estado.appConfig || null
    }
  };
  return JSON.stringify(dados, null, 2);
}

const COLUNAS = ['tipo', 'data', 'data_compra', 'fatura', 'conta', 'categoria', 'forma', 'parcela', 'valor', 'observacao'];

/** Gastos e ganhos numa planilha só (separador ";", padrão do Excel em português). */
export function gerarLancamentosCSV(estado) {
  const linhas = [];
  for (const g of estado.gastos || []) {
    linhas.push({
      tipo: 'gasto', data: g.data, data_compra: g.dataCompra || '', fatura: g.faturaMes || '',
      conta: g.conta || '', categoria: g.categoria || '', forma: g.forma || '',
      parcela: g.parcelasTotal > 1 ? `${g.parcela}/${g.parcelasTotal}` : '',
      valor: reais(g.valor), observacao: g.obs || ''
    });
  }
  for (const g of estado.ganhos || []) {
    linhas.push({
      tipo: 'ganho', data: g.data, data_compra: '', fatura: '', conta: g.tipo || '',
      categoria: '', forma: '', parcela: '', valor: reais(g.valor), observacao: ''
    });
  }
  linhas.sort((a, b) => (a.data || '').localeCompare(b.data || ''));
  const corpo = linhas.map((l) => COLUNAS.map((c) => celula(l[c])).join(';'));
  // BOM no início para o Excel reconhecer os acentos (UTF-8)
  return '﻿' + [COLUNAS.join(';'), ...corpo].join('\r\n');
}

function reais(centavos) {
  if (!Number.isInteger(centavos)) return '';
  const sinal = centavos < 0 ? '-' : '';
  const abs = Math.abs(centavos);
  return `${sinal}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')}`;
}

function celula(v) {
  const s = v == null ? '' : String(v);
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
