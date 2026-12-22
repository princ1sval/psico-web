// Peças comuns à sala do paciente e ao painel.
const FUSO = 'America/Sao_Paulo';
export const horario = (s) => new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' }).format(s * 1000);
export const dia = (s) => new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, weekday: 'long', day: 'numeric', month: 'long' }).format(s * 1000);

// Abre a sala dentro da página. A barra com "Sair" fica sempre visível.
export function abrirChamada(url, aoSair) {
  const camada = document.getElementById('chamada');
  const quadro = document.createElement('iframe');
  quadro.title = 'Sala de vídeo';
  quadro.allow = 'camera; microphone; autoplay; display-capture; fullscreen; picture-in-picture';
  quadro.src = url;
  const pagina = document.querySelector('.sala');
  const sair = camada.querySelector('[data-sair]');
  pagina.inert = true;
  camada.append(quadro);
  camada.hidden = false;
  sair.focus();
  sair.onclick = () => {
    quadro.remove(); // remover o quadro desliga câmera e microfone
    camada.hidden = true;
    pagina.inert = false;
    aoSair();
  };
}
