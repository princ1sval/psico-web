import test, { beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import servidor from '../servidor/index.js';

const SITE = 'https://malu.test';
const env = { DAILY_API_KEY: 'chave-secreta', PAINEL_SENHA: 'uma senha bem comprida' };
let salas, pedidos, fetchReal;

beforeEach(() => {
  salas = new Map(); pedidos = []; fetchReal = globalThis.fetch;
  globalThis.fetch = async (url, { method, body, headers }) => {
    const caminho = url.replace('https://api.daily.co/v1', ''), corpo = body && JSON.parse(body);
    pedidos.push({ method, caminho, corpo, headers });
    const r = (d, status = 200) => new Response(JSON.stringify(d), { status });
    if (method === 'POST' && caminho === '/rooms') { const s = { name: corpo.name, config: corpo.properties }; salas.set(s.name, s); return r(s); }
    if (caminho === '/') return r({ domain_name: 'malu' });
    if (caminho.startsWith('/rooms?')) return r({ data: [...salas.values()] });
    if (caminho === '/meeting-tokens') return r({ token: 'tok' });
    const s = salas.get(caminho.slice(7));
    if (!s) return r({ error: 'not-found' }, 404);
    if (method === 'DELETE') salas.delete(s.name);
    return r(s);
  };
});
afterEach(() => { globalThis.fetch = fetchReal; });

const pedir = (metodo, caminho, { corpo, cookie, origin = SITE, ambiente = env } = {}) =>
  servidor.fetch(new Request(SITE + caminho, { method: metodo, body: corpo && JSON.stringify(corpo), headers: { origin, ...(cookie && { cookie }) } }), ambiente);

async function entrar() {
  const r = await pedir('POST', '/api/entrar', { corpo: { senha: env.PAINEL_SENHA } });
  assert.equal(r.status, 200);
  return r.headers.get('set-cookie').split(';')[0];
}
const amanha = () => new Date(Date.now() + 86400e3 - 3 * 3600e3).toISOString().slice(0, 10);

test('sem login, ninguém lista, cria, entra ou apaga', async () => {
  const nome = 's' + 'a'.repeat(32);
  for (const [m, c] of [['GET', '/api/sessoes'], ['POST', '/api/sessoes'], ['POST', `/api/sessoes/${nome}/entrar`], ['DELETE', `/api/sessoes/${nome}`]])
    assert.equal((await pedir(m, c)).status, 401);
  assert.equal(pedidos.length, 0);
});

test('senha errada, cookie adulterado e cookie vencido são recusados', async () => {
  assert.equal((await pedir('POST', '/api/entrar', { corpo: { senha: 'errada' } })).status, 401);
  const bom = await entrar();
  const [, exp, sig] = bom.match(/painel=(\d+)\.(.*)/);
  assert.equal((await pedir('GET', '/api/sessoes', { cookie: `painel=${+exp + 999}.${sig}` })).status, 401);
  assert.equal((await pedir('GET', '/api/sessoes', { cookie: `painel=1000.${sig}` })).status, 401);
  assert.equal((await pedir('GET', '/api/sessoes', { cookie: bom })).status, 200);
});

test('o cookie não é legível por script nem enviado por outros sites', async () => {
  const c = (await pedir('POST', '/api/entrar', { corpo: { senha: env.PAINEL_SENHA } })).headers.get('set-cookie');
  for (const parte of ['HttpOnly', 'SameSite=Strict', 'Secure']) assert.ok(c.includes(parte));
});

test('limite de tentativas de senha', async () => {
  const ambiente = { ...env, LIMITE_LOGIN: { limit: async () => ({ success: false }) } };
  assert.equal((await pedir('POST', '/api/entrar', { ambiente, corpo: { senha: env.PAINEL_SENHA } })).status, 429);
});

test('pedido vindo de outro site é recusado', async () => {
  const cookie = await entrar();
  assert.equal((await pedir('POST', '/api/sessoes', { cookie, origin: 'https://outro.test', corpo: {} })).status, 403);
});

test('cria sala privada, com espera, horário de Brasília, P2P e sem gravação', async () => {
  const cookie = await entrar(), data = amanha();
  const r = await pedir('POST', '/api/sessoes', { cookie, corpo: { data, hora: '14:00', duracao: 50 } });
  assert.equal(r.status, 201);
  const { privacy, properties: p, name } = pedidos.at(-1).corpo;
  const inicio = Date.parse(`${data}T17:00:00Z`) / 1000;
  assert.match(name, /^s[0-9a-f]{32}$/);
  assert.equal(privacy, 'private');
  assert.equal(p.nbf, inicio - 600);
  assert.equal(p.exp, inicio + 80 * 60);
  assert.equal(p.enable_knocking, true);
  assert.equal(p.enable_adaptive_simulcast, false);
  assert.ok(p.sfu_switchover >= p.max_participants);
  assert.equal('enable_recording' in p, false);

  const { sessoes } = await (await pedir('GET', '/api/sessoes', { cookie })).json();
  assert.deepEqual(sessoes.map((s) => [s.inicio, s.duracao]), [[inicio, 50]]);
});

test('recusa data inválida, passada e duração fora da lista', async () => {
  const cookie = await entrar();
  for (const corpo of [{ data: '', hora: '14:00', duracao: 50 }, { data: '2020-01-01', hora: '14:00', duracao: 50 }, { data: amanha(), hora: '14:00', duracao: 9999 }, { data: '2030-13-45', hora: '14:00', duracao: 50 }])
    assert.equal((await pedir('POST', '/api/sessoes', { cookie, corpo })).status, 400);
  assert.equal(salas.size, 0);
});

test('a psicóloga entra como dona e pode cancelar', async () => {
  const cookie = await entrar();
  const { nome } = await (await pedir('POST', '/api/sessoes', { cookie, corpo: { data: amanha(), hora: '09:00', duracao: 50 } })).json();
  const { url } = await (await pedir('POST', `/api/sessoes/${nome}/entrar`, { cookie })).json();
  assert.equal(url, `https://malu.daily.co/${nome}?t=tok`);
  const { is_owner, room_name } = pedidos.find((p) => p.caminho === '/meeting-tokens').corpo.properties;
  assert.deepEqual([is_owner, room_name], [true, nome]);
  assert.equal((await pedir('DELETE', `/api/sessoes/${nome}`, { cookie })).status, 200);
  assert.equal((await pedir('POST', `/api/sessoes/${nome}/entrar`, { cookie })).status, 404);
});

test('a rota pública não revela a chave nem sessões, e tudo para sem configuração', async () => {
  const t = await (await pedir('GET', '/api/sala')).text();
  assert.ok(!t.includes(env.DAILY_API_KEY));
  assert.deepEqual(Object.keys(JSON.parse(t)), ['dominio', 'agora', 'minutosAntes']);
  assert.equal((await pedir('GET', '/api/sala', { ambiente: { ...env, PAINEL_SENHA: 'curta' } })).status, 503);
});
