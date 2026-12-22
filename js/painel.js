import { horario, dia, abrirChamada } from './chamada.js';

const $ = (id) => document.getElementById(id);

async function pedir(metodo, caminho, corpo) {
  let r;
  try { r = await fetch('/api' + caminho, { method: metodo, body: corpo && JSON.stringify(corpo) }); }
  catch { throw new Error('Sem conexão com o site. Confira sua internet.'); }
  const dados = await r.json();
  if (r.status === 401) mostrarLogin(true);
  if (!r.ok) throw new Error(dados.erro);
  return dados;
}

function avisar(texto, erro = false) {
  $('aviso').textContent = texto;
  $('aviso').classList.toggle('sala-aviso--erro', erro);
}

function mostrarLogin(sim) {
  $('login').hidden = !sim;
  $('area').hidden = $('sair').hidden = sim;
}

// Executa a ação do botão sem deixar clicar duas vezes, e mostra o erro se houver.
async function comBotao(botao, acao) {
  botao.disabled = true;
  avisar('');
  try { await acao(); } catch (e) { avisar(e.message, true); }
  botao.disabled = false;
}

const linkDe = (s) => `${location.origin}/sala/#${s.nome}.${(s.inicio / 60).toString(36)}`;

function criarBotao(texto, classe, acao) {
  const b = document.createElement('button');
  b.type = 'button'; b.className = classe; b.textContent = texto;
  b.onclick = () => comBotao(b, () => acao(b));
  return b;
}

function desenharSessao(s) {
  const li = document.createElement('li');
  const hora = document.createElement('div'), forte = document.createElement('strong');
  hora.className = 'sessoes__hora';
  forte.textContent = `${horario(s.inicio)}, ${dia(s.inicio)}`;
  hora.append(forte, `${s.duracao} minutos`);

  const entrar = criarBotao('Entrar na sala', 'botao', async () => {
    const { url } = await pedir('POST', `/sessoes/${s.nome}/entrar`);
    abrirChamada(url, carregar);
  });
  const copiar = criarBotao('Copiar link do paciente', 'sala-link', async () => {
    try { await navigator.clipboard.writeText(linkDe(s)); avisar('Link copiado. Envie só para quem vai ser atendido nesse horário.'); }
    catch { avisar('Copie o link: ' + linkDe(s)); }
  });
  let confirmando = false;
  const cancelar = criarBotao('Cancelar', 'sala-link sala-link--perigo', async (b) => {
    if (!confirmando) { confirmando = true; b.textContent = 'Cancelar mesmo?'; setTimeout(() => { confirmando = false; b.textContent = 'Cancelar'; }, 5000); return; }
    await pedir('DELETE', `/sessoes/${s.nome}`);
    await carregar();
    avisar('Sessão cancelada. O link dela não funciona mais.');
  });
  li.append(hora, entrar, copiar, cancelar);
  return li;
}

async function carregar() {
  const { sessoes, minutos, limite } = await pedir('GET', '/sessoes');
  mostrarLogin(false);
  $('sessoes').replaceChildren(...sessoes.map(desenharSessao));
  $('vazio').hidden = sessoes.length > 0;
  const numero = (n) => n.toLocaleString('pt-BR', { useGrouping: 'always' });
  $('minutos').textContent = minutos === null
    ? 'Não foi possível contar os minutos de vídeo agora. Recarregue a página para tentar de novo.'
    : `Minutos de vídeo usados e agendados: ${numero(minutos)} de ${numero(limite)}.`;
}

$('login').onsubmit = (e) => {
  e.preventDefault();
  comBotao(e.submitter, async () => { await pedir('POST', '/entrar', { senha: $('senha').value }); $('senha').value = ''; await carregar(); });
};
$('nova').onsubmit = (e) => {
  e.preventDefault();
  comBotao(e.submitter, async () => {
    await pedir('POST', '/sessoes', { data: $('data').value, hora: $('hora').value, duracao: Number($('duracao').value) });
    await carregar();
    avisar('Sessão criada. Copie o link dela na lista abaixo e envie ao paciente.');
  });
};
$('sair').onclick = () => comBotao($('sair'), async () => { await pedir('POST', '/sair'); $('sessoes').replaceChildren(); mostrarLogin(true); });

$('data').min = $('data').value = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());
carregar().catch((e) => { mostrarLogin(true); if (!e.message.startsWith('Entre com')) avisar(e.message, true); });
