// js/ui/exportar.js — janela "Exportar dados" (backup JSON e planilha CSV).
import { el } from './dom.js';
import { gerarBackupJSON, gerarLancamentosCSV } from '../exportacao.js';
import { hoje } from '../dates.js';

export function abrirExportar(obterEstado) {
  const fechar = () => overlay.remove();

  const btnJSON = el('button', { class: 'btn btn-primary' }, 'Backup completo (JSON)');
  btnJSON.addEventListener('click', () =>
    baixar(gerarBackupJSON(obterEstado()), `capital-backup-${hoje()}.json`, 'application/json'));

  const btnCSV = el('button', { class: 'btn btn-ghost' }, 'Gastos e ganhos (CSV para Excel)');
  btnCSV.addEventListener('click', () =>
    baixar(gerarLancamentosCSV(obterEstado()), `capital-lancamentos-${hoje()}.csv`, 'text/csv;charset=utf-8'));

  const modal = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Exportar dados' }, [
    el('h3', {}, 'Exportar dados'),
    el('p', { class: 'muted', style: 'margin-bottom:16px' },
      'O backup guarda tudo: lançamentos, fixos, cartão, orçamento e metas. A planilha traz só gastos e ganhos.'),
    el('div', { class: 'export-acoes' }, [btnJSON, btnCSV]),
    el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:14px', onclick: fechar }, 'Fechar')
  ]);
  const overlay = el('div', { class: 'modal-overlay' }, [modal]);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) fechar(); });
  document.body.appendChild(overlay);
}

function baixar(conteudo, nome, tipo) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = el('a', { href: url, download: nome });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
