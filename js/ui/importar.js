// js/ui/importar.js — janela "Importar fatura": escolhe o arquivo do banco,
// mostra cada compra para revisão (conta, categoria e o motivo da compra)
// e só grava o que estiver marcado.
import { el } from './dom.js';
import { formatar } from '../money.js';
import { diaMes } from '../dates.js';
import { CATEGORIAS, corDaCategoria } from '../validation.js';
import { rotuloFatura } from '../cartao.js';
import { lerFatura, prepararRevisao, sugerirFaturaDestino, jaExisteNaFatura } from '../importacao.js';
import { mostrarToast } from './toast.js';

export function abrirImportar(obterEstado, aoSalvar) {
  let itens = [];
  let destino = '';

  const fechar = () => overlay.remove();
  const msg = el('p', { class: 'modal-msg' });
  const corpo = el('div', {});
  const rodape = el('div', {});

  const arquivo = el('input', { type: 'file', accept: '.csv,.ofx,.txt', class: 'input' });
  arquivo.addEventListener('change', async () => {
    const f = arquivo.files && arquivo.files[0];
    if (!f) return;
    msg.textContent = '';
    const texto = decodificar(await f.arrayBuffer());
    const { itens: lidos, erro } = lerFatura(texto, f.name);
    if (erro) { msg.textContent = erro; corpo.replaceChildren(); rodape.replaceChildren(); return; }
    const e = obterEstado();
    const cfg = e.cartaoConfig || {};
    destino = sugerirFaturaDestino(lidos, cfg.fechamento, cfg.excecoes || {}) || '';
    itens = prepararRevisao(lidos, e.gastos, destino).map((it) => ({ ...it, conta: it.contaSugerida, obs: '' }));
    pintar();
  });

  function pintar() {
    const inDestino = el('input', { class: 'input', type: 'month', value: destino, 'aria-label': 'Fatura de destino' });
    const rotulo = el('span', { class: 'muted' }, destino ? rotuloFatura(destino) : '');
    inDestino.addEventListener('change', () => {
      destino = inDestino.value;
      rotulo.textContent = destino ? rotuloFatura(destino) : '';
      const gastos = obterEstado().gastos;
      for (const it of itens) {
        it.jaExiste = destino ? jaExisteNaFatura(it, gastos, destino) : false;
        if (it.jaExiste) it.selecionado = false;
      }
      pintar();
    });

    const ignorados = itens.filter((i) => !i.ehCompra).length;
    const existentes = itens.filter((i) => i.jaExiste).length;
    const resumo = [
      `${itens.filter((i) => i.ehCompra).length} compras no arquivo`,
      existentes ? `${existentes} já no app` : null,
      ignorados ? `${ignorados} pagamentos/créditos ignorados` : null
    ].filter(Boolean).join(' · ');

    corpo.replaceChildren(
      el('div', { class: 'campo' }, [
        el('label', {}, 'Fatura de destino (todas as compras entram nela)'),
        el('div', { class: 'imp-destino' }, [inDestino, rotulo])
      ]),
      el('p', { class: 'muted', style: 'margin-bottom:12px' }, resumo),
      el('div', { class: 'imp-lista' }, itens.map(cartaoItem))
    );
    pintarRodape();
  }

  function cartaoItem(it) {
    const chk = el('input', { type: 'checkbox', class: 'fx-check', 'aria-label': 'Importar esta compra' });
    chk.checked = !!it.selecionado;
    chk.disabled = !it.ehCompra;

    const etiquetas = [
      it.parcelasTotal > 1 ? el('span', { class: 'imp-tag' }, `parcela ${it.parcela}/${it.parcelasTotal}`) : null,
      it.jaExiste ? el('span', { class: 'imp-tag ok' }, 'já está no app') : null,
      !it.ehCompra ? el('span', { class: 'imp-tag' }, 'pagamento/crédito') : null
    ].filter(Boolean);

    const cab = el('label', { class: 'imp-cab' }, [
      chk,
      el('div', { class: 'imp-info' }, [
        el('div', { class: 'imp-desc' }, it.descricao || '(sem descrição)'),
        el('div', { class: 'imp-sub' }, [el('span', {}, diaMes(it.data)), ...etiquetas])
      ]),
      el('div', { class: 'imp-valor tnum' }, formatar(it.valorCentavos))
    ]);

    const caixa = el('div', { class: `imp-item ${it.selecionado ? 'on' : ''} ${it.ehCompra ? '' : 'off'}` }, [cab]);

    if (it.selecionado) {
      const inConta = el('input', { class: 'input', type: 'text', value: it.conta, 'aria-label': 'Conta' });
      inConta.addEventListener('input', () => { it.conta = inConta.value; });

      const selCat = el('select', { class: 'input', 'aria-label': 'Categoria' },
        CATEGORIAS.map((c) => el('option', { value: c, ...(c === it.categoria ? { selected: '' } : {}) }, c)));
      const ponto = el('span', { class: 'row-dot', style: `background:${corDaCategoria(it.categoria)}` });
      selCat.addEventListener('change', () => { it.categoria = selCat.value; ponto.style.background = corDaCategoria(it.categoria); });

      const inObs = el('input', { class: 'input', type: 'text', value: it.obs, placeholder: 'O que foi e por quê?', 'aria-label': 'Observação' });
      inObs.addEventListener('input', () => { it.obs = inObs.value; pintarRodape(); });

      caixa.appendChild(el('div', { class: 'imp-campos' }, [
        el('div', { class: 'imp-duo' }, [inConta, el('div', { class: 'imp-cat' }, [ponto, selCat])]),
        inObs,
        it.parcelasTotal > 1 && it.parcela < it.parcelasTotal
          ? el('p', { class: 'muted' }, `Cria as parcelas ${it.parcela} a ${it.parcelasTotal}, uma por fatura a partir desta.`)
          : null
      ]));
    }

    chk.addEventListener('change', () => {
      it.selecionado = chk.checked;
      caixa.replaceWith(cartaoItem(it));
      pintarRodape();
    });
    return caixa;
  }

  function pintarRodape() {
    const sel = itens.filter((i) => i.selecionado);
    const semObs = sel.filter((i) => !i.obs.trim()).length;
    const btn = el('button', { class: 'btn btn-primary' },
      sel.length ? `Importar ${sel.length} compra${sel.length > 1 ? 's' : ''}` : 'Nada selecionado');
    btn.disabled = !sel.length;
    btn.addEventListener('click', async () => {
      if (!destino) { msg.textContent = 'Escolha a fatura de destino.'; return; }
      const semConta = sel.find((i) => !i.conta.trim());
      if (semConta) { msg.textContent = `Falta a conta de "${semConta.descricao}".`; return; }
      msg.textContent = ''; btn.disabled = true; btn.textContent = 'Importando…';
      try {
        await aoSalvar(sel, destino);
        fechar();
        mostrarToast(sel.length === 1 ? `1 compra importada na ${rotuloFatura(destino)}.` : `${sel.length} compras importadas na ${rotuloFatura(destino)}.`);
      } catch (e) {
        msg.textContent = e.message || 'Não foi possível importar.';
        btn.disabled = false; btn.textContent = `Importar ${sel.length}`;
      }
    });
    rodape.replaceChildren(
      semObs ? el('p', { class: 'muted', style: 'margin:4px 0 10px' },
        `${semObs} sem observação. Dá para completar depois, editando o lançamento.`) : null,
      el('div', { class: 'modal-acoes' }, [
        el('button', { class: 'btn btn-ghost', onclick: fechar }, 'Cancelar'),
        btn
      ])
    );
  }

  const modal = el('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Importar fatura' }, [
    el('h3', {}, 'Importar fatura'),
    el('p', { class: 'muted', style: 'margin-bottom:12px' },
      'Exporte a fatura no app ou site do banco (CSV ou OFX) e escolha o arquivo. Você revisa cada compra antes de salvar.'),
    el('div', { class: 'campo' }, [arquivo]),
    corpo,
    msg,
    rodape
  ]);
  const overlay = el('div', { class: 'modal-overlay' }, [modal]);
  document.body.appendChild(overlay);
  rodape.appendChild(el('div', { class: 'modal-acoes' }, [el('button', { class: 'btn btn-ghost', onclick: fechar }, 'Cancelar')]));
}

// Bancos brasileiros às vezes exportam em Latin-1; tenta UTF-8 primeiro.
function decodificar(buffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
  catch { return new TextDecoder('iso-8859-1').decode(buffer); }
}
