# Sala de atendimento por vídeo

- `/painel/`: a Malu entra com senha, cria a sessão (dia, horário de Brasília, duração), copia o link e entra na sala.
- `/sala/#...`: a página do paciente. O link vale para uma sessão só. A sala abre 10 min antes e fecha 30 min depois do fim previsto.
- `servidor/index.js`: roda na Cloudflare só para `/api/*`. Guarda a chave do Daily e cria as salas. Não há banco de dados: as sessões são as salas da conta do Daily.

## Ligar a sala
1. Criar a conta em https://dashboard.daily.co e copiar a chave em **Developers**.
2. Publicar esta versão do site (a Cloudflare só aceita segredos depois que o site tem a parte de servidor).
3. Na Cloudflare: **Workers & Pages › psico-web › Settings › Variables and Secrets**, adicionar dois itens do tipo **Secret**:
   - `DAILY_API_KEY`: a chave do Daily.
   - `PAINEL_SENHA`: a senha do painel, com 16 caracteres ou mais.

A chave e a senha nunca vão para o repositório nem para conversas. Para trocar a senha, edite o segredo: quem estava no painel sai na hora.

## Trava de minutos grátis
O Daily dá 10.000 minutos grátis por mês (50 minutos com 2 pessoas gastam 100) e cobra o que passar, sem cortar sozinho. O painel não cria sessão nova se o total de qualquer período de 31 dias seguidos passar de **9.000**.
- Conta as chamadas feitas na conta toda do Daily e reserva, para cada sessão agendada, a duração mais 10 min para cada uma de 2 pessoas (120 min numa sessão de 50).
- A folga de 1.000 cobre a espera do paciente, que o Daily não esclarece se conta.
- Não derruba nem impede sessões já marcadas. Se chamadas passarem muito do horário, ou tiverem mais de 2 aparelhos, o total ainda pode passar do previsto.
- Para mudar: `LIMITE_MINUTOS` em `servidor/index.js`.

## Sigilo
- Sala privada, com nome aleatório; o paciente espera até a Malu liberar a entrada.
- Gravação não habilitada. Vídeo direto entre os aparelhos (modo P2P do Daily), que o Daily descreve como cifrado de ponta a ponta.
- O painel não pede nome de paciente. No Daily ficam o nome que a pessoa digitar e dados técnicos da conexão.
- Resolução CFP 9/2024, art. 7º: a Malu deve informar ao paciente os recursos usados. O texto de `/sala/` faz isso e precisa da aprovação dela.

## Antes do primeiro paciente
- [ ] Malu aprovar o texto de sigilo da página `/sala/`
- [ ] Preencher o CRP
- [ ] Decidir sobre os termos do Daily: o acordo de dados não cita a LGPD, os dados são processados nos EUA, e o pacote de saúde (HIPAA) é pago à parte
- [ ] Testar computador + celular, em redes diferentes
- [ ] Trocar no site "Google Meet ou Microsoft Teams" pela sala própria (`index.html` e `docs/conteudo.md`)

## Testes
`node --test` (Node 22 ou mais novo, sem instalar nada).
