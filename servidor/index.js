// Parte de servidor da Sala de atendimento (Cloudflare Worker, sem dependências).
// Só atende /api/*; o resto do site continua sendo arquivo estático. Ver docs/SALA.md.
// Guarda a chave do Daily fora do navegador e só cria salas para quem tem a senha do painel.
// Não há banco de dados: a lista de sessões é a própria lista de salas da conta do Daily.

const COOKIE = 'painel';
const HORAS_LOGADA = 12;
const MIN_ANTES = 10;       // a sala abre 10 min antes do horário
const MIN_TOLERANCIA = 30;  // e fecha 30 min depois do fim previsto
const DURACOES = [30, 50, 60, 80, 90];
const SENHA_MINIMA = 16;

// Trava de custo. O Daily dá 10.000 minutos grátis por mês (cada pessoa conta) e não corta sozinho.
// Paramos em 9.000: a folga cobre o tempo de espera do paciente, que o Daily não diz se conta.
// Medimos em 31 dias seguidos, e não no mês do calendário, porque o Daily não diz em que dia o mês dele vira.
const LIMITE_MINUTOS = 9000;
const JANELA = 31 * 86400;
const MIN_FOLGA = 10;       // reserva de cada pessoa além da duração, por sessão agendada

const agora = () => Math.floor(Date.now() / 1000);

class Erro extends Error {
  constructor(status, mensagem) { super(mensagem); this.status = status; }
}

const json = (dados, status = 200, extras = {}) =>
  new Response(JSON.stringify(dados), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extras },
  });

// ---------- senha e login ----------

const texto = new TextEncoder();

async function assinar(segredo, mensagem) {
  const chave = await crypto.subtle.importKey('raw', texto.encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', chave, texto.encode(mensagem)));
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Compara assinaturas (sempre do mesmo tamanho) sem revelar, pelo tempo, onde diferem.
function iguais(a, b) {
  if (a.length !== b.length) return false;
  let diferenca = 0;
  for (let i = 0; i < a.length; i++) diferenca |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diferenca === 0;
}

async function senhaCorreta(env, senha) {
  const [a, b] = await Promise.all([assinar(env.PAINEL_SENHA, 'senha:' + senha), assinar(env.PAINEL_SENHA, 'senha:' + env.PAINEL_SENHA)]);
  return iguais(a, b);
}

async function estaLogada(req, env) {
  const valor = (req.headers.get('cookie') || '').match(/(?:^|;\s*)painel=(\d+)\.([0-9a-f]{64})(?:;|$)/);
  if (!valor || Number(valor[1]) < agora()) return false;
  return iguais(valor[2], await assinar(env.PAINEL_SENHA, 'login:' + valor[1]));
}

const cookie = (req, valor, segundos) =>
  `${COOKIE}=${valor}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${segundos}` +
  (new URL(req.url).protocol === 'https:' ? '; Secure' : '');

// ---------- Daily ----------

async function daily(env, metodo, caminho, corpo) {
  let resposta;
  try {
    resposta = await fetch((env.DAILY_API_BASE || 'https://api.daily.co/v1') + caminho, {
      method: metodo,
      headers: { authorization: `Bearer ${env.DAILY_API_KEY}`, 'content-type': 'application/json' },
      body: corpo ? JSON.stringify(corpo) : undefined,
    });
  } catch {
    throw new Erro(502, 'O serviço de vídeo não respondeu. Tente de novo em instantes.');
  }
  if (resposta.status === 404) throw new Erro(404, 'Essa sessão não existe mais.');
  if (resposta.status === 401) throw new Erro(502, 'O serviço de vídeo recusou a chave da conta. Confira a DAILY_API_KEY.');
  if (!resposta.ok) throw new Erro(502, 'O serviço de vídeo recusou o pedido. Tente de novo em instantes.');
  return resposta.json();
}

// Endereço da conta no Daily (o "exemplo" de exemplo.daily.co). Não muda, então basta perguntar uma vez.
let dominioGuardado;
async function dominio(env) {
  dominioGuardado ??= (await daily(env, 'GET', '/')).domain_name;
  if (!/^[a-z0-9-]+$/i.test(dominioGuardado || '')) { dominioGuardado = undefined; throw new Erro(502, 'O serviço de vídeo não informou o endereço da conta.'); }
  return dominioGuardado;
}

// O nome da sala é o que torna o link impossível de adivinhar: 128 bits aleatórios.
function nomeDeSala() {
  return 's' + [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const NOME_VALIDO = /^s[0-9a-f]{32}$/;

function resumo(sala) {
  const abre = sala.config?.nbf, fecha = sala.config?.exp;
  if (!NOME_VALIDO.test(sala.name) || !abre || !fecha) return null;
  const inicio = abre + MIN_ANTES * 60;
  return { nome: sala.name, inicio, abre, fecha, duracao: Math.round((fecha - inicio) / 60) - MIN_TOLERANCIA };
}

// Lê uma lista inteira do Daily, página por página. A documentação não deixa claro qual dos dois
// cursores avança, então tentamos os dois. Se a lista vier incompleta, é erro: melhor que contar a menos.
async function lerTudo(env, caminho) {
  const itens = new Map();
  let ultimo, total = 0;
  const pagina = async (cursor = '') => {
    const antes = itens.size;
    const { data, total_count } = await daily(env, 'GET', `${caminho}${cursor}`);
    for (const item of data) itens.set(item.id, item);
    ultimo = data.at(-1)?.id ?? ultimo;
    total = total_count ?? itens.size;
    return itens.size > antes;
  };
  await pagina();
  for (let i = 0; i < 15 && itens.size < total; i++) {
    const cursor = encodeURIComponent(ultimo);
    if (!(await pagina(`&starting_after=${cursor}`)) && !(await pagina(`&ending_before=${cursor}`))) break;
  }
  if (itens.size < total) throw new Erro(502, 'Não foi possível ler a lista completa do serviço de vídeo.');
  return [...itens.values()];
}

async function listarSessoes(env) {
  const data = await lerTudo(env, '/rooms?limit=100');
  return data.map(resumo).filter((s) => s && s.fecha > agora()).sort((a, b) => a.inicio - b.inicio);
}

// ---------- minutos grátis ----------

const reservaDe = (duracao) => 2 * (duracao + MIN_FOLGA);

// Tudo o que gasta minutos: chamadas feitas nos últimos 31 dias (da conta toda) e sessões agendadas.
async function gastos(env, sessoes) {
  const desde = agora() - JANELA;
  const chamadas = await lerTudo(env, `/meetings?limit=100&timeframe_start=${desde}`);
  const abertas = new Map(sessoes.map((s) => [s.nome, { quando: s.inicio, minutos: reservaDe(s.duracao), feitos: 0 }]));
  const lista = [...abertas.values()];
  for (const c of chamadas) {
    const minutos = (c.participants || []).reduce((soma, p) => soma + Math.ceil((p.duration || 0) / 60), 0);
    const sessao = abertas.get(c.room);
    if (sessao) sessao.feitos += minutos;
    else lista.push({ quando: c.start_time, minutos, feitos: 0 });
  }
  // Sessão ainda aberta: vale o maior entre a reserva e o que já gastou, para não contar duas vezes.
  return lista.map(({ quando, minutos, feitos }) => ({ quando, minutos: Math.max(minutos, feitos) }));
}

// O período de 31 dias mais cheio entre os que incluem o momento dado.
function maiorPeriodo(lista, momento) {
  const fins = [momento, ...lista.map((g) => g.quando).filter((q) => q > momento && q < momento + JANELA)];
  return Math.max(...fins.map((fim) => lista.reduce((soma, g) => (g.quando > fim - JANELA && g.quando <= fim ? soma + g.minutos : soma), 0)));
}

async function criarSessao(env, { data, hora, duracao }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora)) throw new Erro(400, 'Escolha a data e o horário da sessão.');
  if (!DURACOES.includes(duracao)) throw new Erro(400, 'Escolha uma das durações da lista.');
  // Horário de Brasília (o Brasil não tem horário de verão desde 2019).
  const inicio = Date.parse(`${data}T${hora}:00-03:00`) / 1000;
  if (!Number.isFinite(inicio)) throw new Erro(400, 'Essa data não existe. Confira o dia e o mês.');
  const fecha = inicio + (duracao + MIN_TOLERANCIA) * 60;
  if (inicio + duracao * 60 <= agora()) throw new Erro(400, 'Esse horário já passou. Escolha outro.');

  const comEsta = [...(await gastos(env, await listarSessoes(env))), { quando: inicio, minutos: reservaDe(duracao) }];
  if (maiorPeriodo(comEsta, inicio) > LIMITE_MINUTOS) {
    throw new Erro(409, 'Sessão não criada: ela passaria do limite de minutos grátis do vídeo. Cancele uma sessão que não vai acontecer ou escolha uma data mais distante.');
  }

  const sala = await daily(env, 'POST', '/rooms', {
    name: nomeDeSala(),
    privacy: 'private',
    properties: {
      nbf: inicio - MIN_ANTES * 60,
      exp: fecha,
      eject_at_room_exp: true,
      enable_knocking: true,            // o paciente espera até a psicóloga deixar entrar
      enable_prejoin_ui: true,          // teste de câmera e microfone antes de entrar
      max_participants: 4,              // folga para quem cai e volta, e para casais
      // Vídeo direto entre os aparelhos, cifrado de ponta a ponta (modo P2P do Daily).
      enable_adaptive_simulcast: false,
      sfu_switchover: 4,
      enable_chat: true,
      enable_screenshare: true,
      lang: 'pt-BR',
      // Gravação: não ligar. Sem "enable_recording", nenhum modo de gravação é habilitado.
    },
  });
  return { nome: sala.name, inicio, abre: inicio - MIN_ANTES * 60, fecha, duracao };
}

async function entrarComoPsicologa(env, nome) {
  const sala = await daily(env, 'GET', '/rooms/' + nome);
  const { token } = await daily(env, 'POST', '/meeting-tokens', {
    properties: { room_name: nome, is_owner: true, user_name: env.NOME_NA_CHAMADA || 'Maria Luiza', exp: sala.config.exp, lang: 'pt-BR' },
  });
  return { url: `https://${await dominio(env)}.daily.co/${nome}?t=${encodeURIComponent(token)}` };
}

// ---------- rotas ----------

async function rotear(req, env) {
  const { pathname, origin } = new URL(req.url);
  const rota = `${req.method} ${pathname}`;

  if (!env.DAILY_API_KEY) throw new Erro(503, 'A sala ainda não foi configurada.');
  if ((env.PAINEL_SENHA || '').length < SENHA_MINIMA) throw new Erro(503, `A senha do painel precisa ter pelo menos ${SENHA_MINIMA} caracteres.`);

  // Única rota pública além do login: o que a página do paciente precisa saber.
  if (rota === 'GET /api/sala') return json({ dominio: await dominio(env), agora: agora(), minutosAntes: MIN_ANTES });

  // Pedidos que mudam algo só valem se vierem do próprio site.
  if (req.method !== 'GET' && req.headers.get('origin') !== origin) throw new Erro(403, 'Pedido recusado.');

  if (rota === 'POST /api/entrar') {
    const quem = req.headers.get('cf-connecting-ip') || 'local';
    if (env.LIMITE_LOGIN && !(await env.LIMITE_LOGIN.limit({ key: quem })).success) throw new Erro(429, 'Muitas tentativas. Espere um minuto e tente de novo.');
    const { senha } = await lerJson(req);
    if (typeof senha !== 'string' || !(await senhaCorreta(env, senha))) throw new Erro(401, 'Senha incorreta.');
    const validade = agora() + HORAS_LOGADA * 3600;
    const valor = `${validade}.${await assinar(env.PAINEL_SENHA, 'login:' + validade)}`;
    return json({ ok: true }, 200, { 'set-cookie': cookie(req, valor, HORAS_LOGADA * 3600) });
  }

  if (!(await estaLogada(req, env))) throw new Erro(401, 'Entre com a senha para continuar.');

  if (rota === 'POST /api/sair') return json({ ok: true }, 200, { 'set-cookie': cookie(req, '', 0) });
  if (rota === 'GET /api/sessoes') {
    const sessoes = await listarSessoes(env);
    // Se a contagem falhar, a lista ainda aparece: a Malu precisa conseguir entrar na sala.
    const minutos = await gastos(env, sessoes).then((g) => maiorPeriodo(g, agora()), () => null);
    return json({ sessoes, minutos, limite: LIMITE_MINUTOS });
  }
  if (rota === 'POST /api/sessoes') return json(await criarSessao(env, await lerJson(req)), 201);

  const [, nome, acao] = pathname.match(/^\/api\/sessoes\/([^/]+)(\/entrar)?$/) || [];
  if (nome && NOME_VALIDO.test(nome)) {
    if (req.method === 'POST' && acao) return json(await entrarComoPsicologa(env, nome));
    if (req.method === 'DELETE' && !acao) { await daily(env, 'DELETE', '/rooms/' + nome); return json({ ok: true }); }
  }
  throw new Erro(404, 'Endereço não encontrado.');
}

async function lerJson(req) {
  const dados = await req.json().catch(() => null);
  if (!dados || typeof dados !== 'object') throw new Erro(400, 'Pedido inválido.');
  return dados;
}

export default {
  async fetch(req, env) {
    if (!new URL(req.url).pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    try {
      return await rotear(req, env);
    } catch (e) {
      if (e instanceof Erro) return json({ erro: e.message }, e.status);
      return json({ erro: 'Algo deu errado. Tente de novo em instantes.' }, 500);
    }
  },
};
