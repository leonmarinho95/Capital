// js/app.js — orquestrador. Liga auth → repositório → estado → telas.
import { $, $$ } from './ui/dom.js';
import { observarSessao, entrarComGoogle, sair } from './auth.js';
import * as estado from './state.js';
import * as repo from './repository.js';
import { rotuloMes } from './dates.js';
import { salvarLancamento, excluirLancamento, excluirCompra, salvarFixo, excluirFixo, importarCompras } from './services.js';
import { renderPainel } from './ui/painel.js';
import { renderGastos, renderGanhos, renderFixos } from './ui/listas.js';
import { renderCartao } from './ui/cartao.js';
import { renderOrcamento } from './ui/orcamento.js';
import { iniciarModal, abrirNovo, abrirEdicao } from './ui/modal.js';
import { iniciarModalFixo, abrirNovoFixo, abrirEdicaoFixo } from './ui/modal-fixo.js';
import { dataISOLocal } from './vencimentos.js';
import { mostrarToast } from './ui/toast.js';
import { abrirExportar } from './ui/exportar.js';
import { abrirImportar } from './ui/importar.js';

let unsubscribers = []; // listeners do Firestore, limpos no logout
let abaAtiva = 'painel';

// ---------- AUTENTICAÇÃO ----------
$('#auth-google').addEventListener('click', tentarEntrarGoogle);

async function tentarEntrarGoogle() {
  const msg = $('#auth-msg'); msg.textContent = '';
  const btn = $('#auth-google'); btn.disabled = true;
  const txt = btn.innerHTML; btn.textContent = 'Entrando…';
  try {
    await entrarComGoogle();
  } catch (e) {
    msg.textContent = e.message;
    btn.disabled = false; btn.innerHTML = txt;
  }
}

$('#btn-sair').addEventListener('click', sair);

observarSessao((usuario) => {
  if (usuario) {
    $('#tela-auth').classList.add('hidden');
    $('#tela-app').classList.remove('hidden');
    estado.definirUid(usuario.uid);
    conectarDados(usuario.uid);
  } else {
    desconectarDados();
    estado.limpar();
    $('#tela-app').classList.add('hidden');
    $('#tela-auth').classList.remove('hidden');
  }
});

// ---------- DADOS ----------
function conectarDados(uid) {
  desconectarDados();
  for (const nome of ['gastos', 'ganhos', 'fixos']) {
    const u = repo.escutar(uid, nome,
      (itens) => estado.definirColecao(nome, itens),
      (erro) => estado.definirErro(erro));
    unsubscribers.push(u);
  }
  // configuração do cartão (dia de fechamento)
  unsubscribers.push(
    repo.escutarConfig(uid, 'cartao', (cfg) => estado.definirCartaoConfig(cfg))
  );
  // orçamento por categoria
  unsubscribers.push(
    repo.escutarConfig(uid, 'orcamento', (orc) => estado.definirOrcamento(orc))
  );
  // metas de economia (guardadas como { lista: [...] })
  unsubscribers.push(
    repo.escutarConfig(uid, 'metas', (cfg) => estado.definirMetas(cfg && Array.isArray(cfg.lista) ? cfg.lista : []))
  );
  // config geral do app (ex.: última atualização para o lembrete)
  unsubscribers.push(
    repo.escutarConfig(uid, 'app', (cfg) => estado.definirAppConfig(cfg))
  );
}

function desconectarDados() {
  unsubscribers.forEach((u) => { try { u(); } catch {} });
  unsubscribers = [];
}

// ---------- NAVEGAÇÃO ----------
$('#mes-ant').addEventListener('click', () => estado.navegarMes(-1));
$('#mes-prox').addEventListener('click', () => estado.navegarMes(1));

$$('.tab').forEach((b) => b.addEventListener('click', () => {
  abaAtiva = b.dataset.aba;
  $$('.tab').forEach((x) => x.classList.toggle('on', x === b));
  $$('.aba').forEach((s) => s.classList.add('hidden'));
  $(`#aba-${abaAtiva}`).classList.remove('hidden');
  renderizar();
}));

// ---------- MODAL ----------
iniciarModal({
  onSalvar: (tipo, id, dados) => salvarComParcelas(tipo, id, dados),
  onExcluir: (tipo, id) => excluirComEscolha(tipo, id),
  getCartaoCfg: () => estado.obter().cartaoConfig
});
iniciarModalFixo({
  onSalvar: (id, dados) => salvarFixo(estado.obter().uid, id, dados),
  onExcluir: (id) => excluirFixoComDesfazer(id)
});

$('#btn-exportar').addEventListener('click', () => abrirExportar(estado.obter));

// O botão + abre o modal certo conforme a aba ativa.
// FAB: esconde ao rolar para baixo (para não cobrir valores) e volta ao
// rolar para cima ou ao chegar no fim da página.
{
  const fab = $('#fab');
  let ultimoY = window.scrollY;
  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    const noFim = window.innerHeight + y >= document.documentElement.scrollHeight - 8;
    if (Math.abs(y - ultimoY) < 6 && !noFim) return;
    fab.classList.toggle('oculto', y > ultimoY && y > 80 && !noFim);
    ultimoY = y;
  }, { passive: true });
}

$('#fab').addEventListener('click', () => {
  if (abaAtiva === 'fixos') abrirNovoFixo();
  else if (abaAtiva === 'cartao') aoNovoCredito();
  else abrirNovo();
});

function aoEditar(tipo, id) {
  const e = estado.obter();
  const colecao = tipo === 'gasto' ? e.gastos : e.ganhos;
  const item = colecao.find((x) => x.id === id);
  if (item) abrirEdicao(tipo, item);
}

// Salva edição; se for parcela de crédito movida de fatura, recoloca também
// as parcelas SEGUINTES, preservando o espaçamento de 1 mês entre elas.
async function salvarComParcelas(tipo, id, dados) {
  const uid = estado.obter().uid;
  const cfg = estado.obter().cartaoConfig;

  if (tipo === 'gasto' && id && dados.forma === 'credito' && dados.faturaMesEscolhida) {
    const item = estado.obter().gastos.find((x) => x.id === id);
    if (item && item.compraId && item.parcelasTotal > 1) {
      const origem = item.faturaMes || (item.data ? item.data.slice(0, 7) : null);
      const destino = dados.faturaMesEscolhida;
      if (origem && destino && origem !== destino) {
        const mover = confirm(
          'Mover também as parcelas seguintes?\n\n' +
          'OK = mover esta e as seguintes (mantendo 1 mês entre elas)\n' +
          'Cancelar = mover só esta parcela'
        );
        // salva a parcela atual na fatura escolhida
        await salvarLancamento(uid, tipo, id, dados, cfg);

        if (mover) {
          // recoloca cada parcela seguinte em destino + (posição relativa),
          // garantindo o espaçamento de 1 mês independentemente do estado salvo.
          const seguintes = estado.obter().gastos
            .filter((g) => g.compraId === item.compraId && g.parcela > item.parcela)
            .sort((a, b) => a.parcela - b.parcela);
          for (const g of seguintes) {
            const passos = g.parcela - item.parcela;          // 1, 2, 3...
            const novoFM = deslocarYM(destino, passos);        // destino + passos meses
            await salvarLancamento(uid, 'gasto', g.id, {
              valorCentavos: g.valor, data: g.data, conta: g.conta,
              categoria: g.categoria, forma: 'credito', obs: g.obs,
              faturaMesEscolhida: novoFM
            }, cfg);
          }
        }
        return;
      }
    }
  }
  return salvarLancamento(uid, tipo, id, dados, cfg);
}

function deslocarYM(ym, k) {
  const [a, m] = ym.split('-').map(Number);
  const t = (a * 12 + (m - 1)) + k;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

// Exclusão que pergunta, para parcelas, se remove só esta ou a compra toda.
// Guarda uma cópia do que foi removido e oferece "Desfazer" por alguns segundos.
async function excluirComEscolha(tipo, id) {
  const uid = estado.obter().uid;
  const colecao = tipo === 'gasto' ? 'gastos' : 'ganhos';
  const item = estado.obter()[colecao].find((x) => x.id === id);
  if (!item) return excluirLancamento(uid, tipo, id);

  if (tipo === 'gasto' && item.compraId && item.parcelasTotal > 1) {
    const todas = confirm(
      `Esta é a parcela ${item.parcela}/${item.parcelasTotal} de "${item.conta}".\n\n` +
      'OK = excluir a COMPRA INTEIRA (todas as parcelas)\n' +
      'Cancelar = excluir só esta parcela'
    );
    if (todas) {
      const copias = estado.obter().gastos.filter((g) => g.compraId === item.compraId).map((g) => ({ ...g }));
      await excluirCompra(uid, item.compraId);
      return avisarExclusao(`Compra excluída (${copias.length} parcelas)`, 'gastos', copias);
    }
  }
  const copia = { ...item };
  await excluirLancamento(uid, tipo, id);
  avisarExclusao(tipo === 'gasto' ? 'Gasto excluído' : 'Ganho excluído', colecao, [copia]);
}

async function excluirFixoComDesfazer(id) {
  const item = estado.obter().fixos.find((x) => x.id === id);
  await excluirFixo(estado.obter().uid, id);
  if (item) avisarExclusao('Gasto fixo excluído', 'fixos', [{ ...item }]);
}

function avisarExclusao(texto, colecao, copias) {
  const uid = estado.obter().uid;
  mostrarToast(texto, {
    acao: 'Desfazer',
    aoAgir: async () => {
      await repo.restaurar(uid, colecao, copias);
      mostrarToast('Restaurado.', { duracao: 2500 });
    }
  });
}

function aoEditarFixo(id) {
  const item = estado.obter().fixos.find((x) => x.id === id);
  if (item) abrirEdicaoFixo(item);
}

// "Lançar" de um vencimento: abre o modal de gasto pré-preenchido.
function aoLancarVencimento(v) {
  abrirNovo({
    conta: v.gasto,
    categoria: v.categoria || 'COMPRAS',
    valor: Number.isInteger(v.valor) ? (v.valor / 100) : null,
    data: dataISOLocal(v.dataVenc)
  });
}

// Importar fatura do banco (CSV/OFX) — a partir da aba Cartão.
function aoImportarFatura() {
  abrirImportar(estado.obter, salvarImportacao);
}

async function salvarImportacao(itens, faturaDestino) {
  const e = estado.obter();
  return importarCompras(e.uid, itens, faturaDestino, e.cartaoConfig);
}

// Lançar compra já com forma = crédito (a partir da aba Cartão).
function aoNovoCredito() {
  abrirNovo({ forma: 'credito' });
}

function aoSalvarCartaoConfig(dados) {
  return repo.salvarConfig(estado.obter().uid, 'cartao', dados);
}

// Marca/desmarca um fixo como resolvido (conferido) no mês atual.
// Mesma marca usada pelo "Já lançado" (alertas) e pelo checklist (aba Fixos).
function aoAlternarResolvido(fixoId, mes, resolvido) {
  const alvo = mes || new Date().toISOString().slice(0, 7);
  const resolvidos = { ...(estado.obter().appConfig?.resolvidos || {}) };
  const chave = `${fixoId}:${alvo}`;
  if (resolvido) resolvidos[chave] = true;
  else delete resolvidos[chave];
  return repo.salvarConfig(estado.obter().uid, 'app', { resolvidos });
}

// "Já lançado" (alertas): marca como resolvido no mês atual.
function aoResolverVencimento(fixoId) {
  return aoAlternarResolvido(fixoId, null, true);
}

// ---------- RENDER ----------
estado.assinar(renderizar);

function renderizar() {
  const e = estado.obter();
  $('#mes-rotulo').textContent = rotuloMes(e.mes);

  if (e.erro) {
    $(`#aba-${abaAtiva}`).innerHTML =
      '<div class="estado-vazio">Não foi possível carregar seus dados. Verifique a conexão.</div>';
    return;
  }

  if (abaAtiva === 'painel') renderPainel($('#aba-painel'), e, aoLancarVencimento, aoResolverVencimento, aoMarcarAtualizado);
  else if (abaAtiva === 'gastos') renderGastos($('#aba-gastos'), e, aoEditar);
  else if (abaAtiva === 'ganhos') renderGanhos($('#aba-ganhos'), e, aoEditar);
  else if (abaAtiva === 'fixos') renderFixos($('#aba-fixos'), e, aoEditarFixo, abrirNovoFixo, aoAlternarResolvido);
  else if (abaAtiva === 'cartao') renderCartao($('#aba-cartao'), e, aoSalvarCartaoConfig, aoNovoCredito, aoEditar, aoImportarFatura);
  else if (abaAtiva === 'orcamento') renderOrcamento($('#aba-orcamento'), e, aoSalvarOrcamento, aoSalvarMetas);
}

function aoSalvarOrcamento(novo) {
  return repo.salvarConfig(estado.obter().uid, 'orcamento', novo, false);
}

function aoSalvarMetas(lista) {
  return repo.salvarConfig(estado.obter().uid, 'metas', { lista }, false);
}

// Reseta o contador do lembrete de atualização para hoje.
function aoMarcarAtualizado() {
  const hoje = new Date();
  const iso = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
  return repo.salvarConfig(estado.obter().uid, 'app', { ultimaAtualizacao: iso });
}
