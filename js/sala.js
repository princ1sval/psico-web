import { horario, dia, abrirChamada } from './chamada.js';

const $ = (id) => document.getElementById(id);
const titulo = $('titulo'), quando = $('quando'), botao = $('entrar'), aviso = $('aviso');

// Link: /sala/#<sala>.<início>. O que vem depois do # não é enviado ao servidor do site.
const [, sala, codigo] = location.hash.match(/^#(s[0-9a-f]{32})\.([0-9a-z]{4,8})$/) || [];

function semBotao(t, q) { titulo.textContent = t; quando.textContent = q; botao.hidden = true; }

async function iniciar() {
  if (!sala) return semBotao('Este link está incompleto', 'Abra de novo o link que você recebeu, tocando nele inteiro, ou peça outro à psicóloga.');
  const inicio = parseInt(codigo, 36) * 60;
  titulo.textContent = `Sua sessão é às ${horario(inicio)}`;
  quando.textContent = `${dia(inicio)}, no horário de Brasília`;

  let dados;
  try {
    const r = await fetch('/api/sala');
    dados = await r.json();
    if (!r.ok) throw new Error(dados.erro);
  } catch {
    aviso.textContent = 'Não foi possível carregar a sala. Confira sua internet e recarregue a página.';
    aviso.classList.add('sala-aviso--erro');
    return;
  }

  // Usa o relógio do servidor, porque o do aparelho pode estar errado.
  const desvio = dados.agora - Date.now() / 1000;
  const abre = inicio - dados.minutosAntes * 60;
  (function conferir() {
    const falta = abre - (Date.now() / 1000 + desvio);
    if (falta > 0) {
      aviso.textContent = `A sala abre às ${horario(abre)}. Pode deixar esta página aberta.`;
      setTimeout(conferir, Math.min(falta * 1000 + 500, 30000));
      return;
    }
    aviso.textContent = 'Você vai testar câmera e microfone e aguardar a psicóloga liberar sua entrada.';
    botao.disabled = false;
  })();

  botao.onclick = () => abrirChamada(`https://${dados.dominio}.daily.co/${sala}`, () => {
    titulo.textContent = 'Você saiu da sala';
    quando.textContent = 'Se saiu sem querer, é só entrar de novo.';
    botao.textContent = 'Entrar de novo';
    botao.focus();
  });
}
iniciar();
addEventListener('hashchange', () => location.reload());
