// js/ui/toast.js — aviso curto na parte de baixo da tela, com ação opcional
// (ex.: "Lançamento excluído · Desfazer"). Só um aviso por vez.
import { el } from './dom.js';

let atual = null;

export function mostrarToast(texto, { acao, aoAgir, duracao = 6000 } = {}) {
  fecharToast();
  const caixa = el('div', { class: 'toast', role: 'status' }, [el('span', { class: 'toast-txt' }, texto)]);
  if (acao && aoAgir) {
    const btn = el('button', { class: 'toast-acao' }, acao);
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      fecharToast();
      try { await aoAgir(); }
      catch (e) { mostrarToast('Não foi possível desfazer: ' + (e.message || e)); }
    });
    caixa.appendChild(btn);
  }
  document.body.appendChild(caixa);
  const timer = setTimeout(fecharToast, duracao);
  atual = { caixa, timer };
}

export function fecharToast() {
  if (!atual) return;
  clearTimeout(atual.timer);
  atual.caixa.remove();
  atual = null;
}
