# Decisões técnicas

Registro das decisões tomadas durante a construção: o que foi escolhido, o que foi descartado e por quê.

## Diferenças em relação ao plano original

| # | Plano | Decisão | Motivo |
|---|---|---|---|
| 1 | Prisma | **Drizzle ORM** + migrações SQL | Sem binários nativos: imagem Docker menor, build mais simples e testes rodando em um PostgreSQL embutido (PGlite), sem precisar de banco externo. |
| 2 | Serviços `server` e `worker` separados | **Um único container `app`** (API + tempo real + tarefas) | Menos memória em uma VPS que divide espaço com outro sistema. Dá para separar depois com `ROLE=api` / `ROLE=worker`. |
| 3 | Faixa de portas UDP 50000–50200 e TURN em 3478/5349 | **Uma porta UDP (7882) + 7881/tcp**, sem TURN | O LiveKit multiplexa toda a mídia em uma porta: menos regras de firewall e nenhum risco de colisão com outros serviços. O TCP 7881 cobre redes que bloqueiam UDP. Redes que só liberam 443 não conectam (limitação conhecida). |
| 4 | Whisper escolhido uma vez (`small` ou `base`) | **`WHISPER_MODEL=auto`**: `small` com ≥ 3 GB livres, `base` com ≥ 1,2 GB, senão `tiny` | A VPS é compartilhada; o modelo se ajusta à memória disponível na subida. |
| 5 | Deploy por SSH durante a construção | **`infra/install.sh`** rodado pelo dono da VPS | A sessão de construção não tinha acesso à VPS. O instalador faz a descoberta, não toca em nada existente e é testado no CI. |
| 6 | Registro principal com nuvem laranja | **Os dois registros como "DNS only"** (recomendado) | É o caminho mais simples para o HTTPS automático sair de primeira. A nuvem laranja no domínio principal continua funcionando (SSL *Full (strict)*). |
| 7 | Editar o proxy do CRM automaticamente | **Não alterar**: o instalador mostra o que acrescentar e deixa exemplos prontos | Cada proxy (nginx no host, em container, Traefik, painel de hospedagem) é diferente; editar às cegas é o maior risco para o sistema que já está em produção. |
| 8 | Expansão "a leste, depois a sul" | **Sempre a leste** | O corredor central segue em linha reta; a ala nova só abre a parede leste. Mapas de até 300 tiles de largura comportam mais de 100 pessoas. |
| 9 | DMG assinado | **Assinatura ad-hoc** quando não há certificado da Apple | Sem assinatura nenhuma o macOS não abre binários em Apple Silicon. Com os *secrets* da Apple o mesmo fluxo assina e notariza. |
| 10 | `MusicChannel` no banco | **Canais de música em memória** | São efêmeros (somem quando o último ouvinte sai); persistir não traria nada. |

## Decisões de produto

- **Login por usuário, e-mail opcional.** Usuário e senha criados pela administração; 2FA por aplicativo
  (TOTP) para Donos e Admins. Desde a 1.20.0 a pessoa pode confirmar um e-mail, usado só para "Esqueci
  minha senha" (antes a regra era não guardar e-mail de ninguém). Só ela cadastra o próprio endereço: se
  a administração pudesse, conseguiria tomar a conta. O painel mostra o endereço mascarado.
- **SMTP só do Dono.** Quem controla a conta de envio lê os códigos de recuperação de todo mundo.
- **Código em vez de link.** Não depende do endereço do servidor, funciona no app desktop e não é
  "clicado" por antivírus que abrem links de e-mail.
- **O link da equipe ativa o acesso.** O Admin atribui a pessoa ao escritório, mas a primeira entrada
  exige abrir o link de convite. Depois de ativado, o escritório aparece na lista da pessoa.
- **Convites guardados com hash.** O link completo só é mostrado na criação.
- **Destinatários das notas são uma lista do escritório**, sem vínculo com contas nem com o e-mail de
  recuperação delas.
- **Gravação visível.** Todos na sala veem o indicador vermelho e ouvem um aviso; quem entra depois
  também. Só áudio.
- **"Em call" = conectado em áudio e vídeo com pelo menos uma pessoa**, por proximidade ou em sala
  privada, medido pelo servidor. Vizinhos de mesa dentro do raio contam como conectados; quem quer
  medir só reuniões pode olhar a coluna de salas.
- **Ocupado** continua conectando por proximidade, mas desliga o microfone ao ser ativado.
  **Não incomodar** tira a pessoa de qualquer sala de mídia e silencia acenos.
- **Aviso de transparência** obrigatório no primeiro acesso (funcionários e convidados), por causa
  do painel de horas.
- **Rádio pelo player do YouTube de cada pessoa.** Retransmitir o áudio violaria os termos do YouTube.
- **Arte gerada por código.** Nenhum pacote de sprites de terceiros: sem risco de licença e sem
  arquivos binários no repositório.
- **Licença AGPL-3.0 + marcas fora da licença.** É a combinação que mais desestimula alguém de fechar
  o código e vender como serviço, mantendo o projeto open source.

## Decisões de implementação

- **Movimento por tiles com previsão no cliente.** O servidor valida cada passo (adjacência,
  colisão e ritmo) e corrige o cliente quando recusa.
- **Uma sala LiveKit por área privada**, com token condicionado à posição confirmada pelo servidor.
- **Textos com `t('chave', 'padrão')`** e catálogo extraído por script: traduzir é copiar um arquivo.
- **Electron em vez de Tauri.** O mesmo Chromium no Mac e no Windows dá WebRTC e compartilhamento de
  tela previsíveis.
- **`electron-updater` empacotado no processo principal** (esbuild), para o instalador não depender
  da estrutura de `node_modules` do pnpm.
- **Atualizador como serviço separado**, com token, versão validada por expressão regular e lista
  fixa de serviços: é a única peça com acesso ao Docker do host.
- **Testes de ponta a ponta com três navegadores** e mídia falsa; no CI, com um LiveKit real.
- **Versões do LiveKit travadas em par.** O cliente (`livekit-client`, versão exata no
  `package.json`) e o servidor (`LIVEKIT_VERSION` no compose) sobem juntos: o cliente 2.23 só conclui
  a publicação de microfone e câmera com um servidor que devolve o identificador da oferta
  (1.9 ou mais novo). Com o servidor 1.8 a negociação expira, e foi o teste de ponta a ponta com o
  LiveKit real que pegou isso. Ao atualizar um dos dois, rode o E2E do CI antes de publicar.

## Melhorias de 13/11/2026

- **Movimento sem "voltar".** O servidor aceita uma rajada de até 8 passos (antes 3): quando a rede
  entrega vários passos juntos, eles não são mais recusados. Cada passo leva a "época" de movimento;
  depois de uma correção, os passos que já estavam a caminho são ignorados em silêncio (antes cada um
  gerava outra correção e o avatar pulava várias vezes). O servidor repassa todos os passos do tick,
  não só o último, e o cliente anda de forma contínua (sem pausa entre tiles), adiantando um pouco o
  passo de quem está atrasado em vez de teleportar. A interface React só recebe as posições a cada
  200 ms, e os retratos dos avatares ficam em cache (antes eram redesenhados 20 vezes por segundo).
- **Câmera e microfone na troca de sala.** As faixas seguem abertas e são publicadas de novo na sala
  seguinte (`disconnect(false)` + `publishTrack`), sem desligar e religar o dispositivo.
- **Área das mesas.** Cada mesa comum ganha uma área privada de 2×2 tiles com a cadeira (4 lugares).
  A área é derivada da mesa a cada carga e nunca é gravada no mapa: vale para mapas antigos e para
  mesas colocadas no Mapmaker. Ao entrar nela a câmera liga sozinha, e desliga ao sair se a pessoa
  não mexeu nela. Mesas dentro de salas privadas (sócios) não ganham área própria.
- **Raio de proximidade do escritório.** 2 blocos de fábrica, igual para todos; só Dono/Admin mudam
  (Configurações do escritório ou o controle no próprio escritório).
- **Portas.** Começam fechadas e bloqueiam a passagem; X perto delas abre ou fecha para todos.
  Quem anda sozinho (clique duplo, seguir) abre a porta pelo caminho. Não fecha com alguém na porta.
  O estado fica na memória da sala (volta a "fechada" se o servidor reiniciar).
- **Ícones 2D.** Os emojis da interface e das reações viraram ícones de traço branco sobre fundo
  preto (desenhos do Lucide, ISC). O que a pessoa digita no chat continua como ela escreveu.
- **Imagens do quadro branco.** O Excalidraw guarda as imagens fora do desenho; agora elas são
  enviadas para `/api/offices/:id/whiteboards/:obj/files` e baixadas por quem está com o quadro aberto.


## 1.3.0 (16/11/2026)

- **Área da mesa gravada na mesa, não no mapa.** O que o Mapmaker muda numa área de mesa (nome,
  forma, capacidade, "somente equipe", "sala de reunião", sem área) vai para as props da mesa
  (`areaName`, `areaRects`, `areaCapacity`…). A área continua derivada a cada carga: mesas novas e
  mapas antigos seguem funcionando, e a área anda junto quando a mesa muda de lugar. As desenhadas
  reservam o lugar antes das automáticas.
- **Personalização do funcionário sem mexer na colisão.** Modelo só entre mesas do mesmo tamanho,
  desenho de blocos e assento; cadeiras só de 1 bloco e sem colisão; tapete no chão. Por isso o look
  pode ficar só no registro da mesa e ser aplicado por cima do mapa, sem o servidor mudar a planta.
- **Limite de mensagens por pessoa no tempo real** (balde de fichas por tipo, valores bem acima do
  uso normal): protege banco e participantes de um cliente em loop. O excesso é descartado em
  silêncio.
- **Proxy confiável só na rede privada por padrão** (`TRUST_PROXY`): o IP real vem do
  `X-Forwarded-For` apenas quando quem conecta é a própria máquina ou a rede do Docker.
- **Compressão no build, não no proxy.** Cada VPS tem um proxy diferente (o Traefik do Easypanel
  não comprime por padrão); com `.br`/`.gz` prontos, o app sai comprimido em qualquer instalação.


## Interface 1.12.0 (03/12/2026)

- **Um só desenho de botão.** `IconButton` (pacote `ui`) com tons nomeados: `on` (ligado, cinza),
  `off` (desligado/silenciado, vermelho discreto), `live` (transmitindo: tela e mão, dourado),
  `active` (menu/painel aberto) e `accent` (opção escolhida). Ícones só de traço, pelo nome
  (`Ico name="mic"`), todos do Lucide. A dica dos botões é CSS (`.oi-tip`), sem JavaScript.
- **Microfone, câmera e tela como botões com seta**, igual ao Google Meet: o clique principal
  liga/desliga e a seta abre os dispositivos e a qualidade. Assim quem quer trocar o fone não precisa
  abrir as Configurações.
- **Controles da pessoa no centro do vídeo**, aparecendo só com o mouse em cima (ou com o foco do
  teclado). O menu "⋯" continua com tudo (ocultar, desligar para todos); o clique direito também abre.
  Em quadros muito pequenos fica só o "⋯".
- **Configurações em abas** (Áudio, Vídeo, Tela compartilhada, Escritório, Conta), abertas direto na
  aba certa pelos menus (`modal: { kind: 'settings', tab }`).
- **Visualização Simplificada e mini-mapa foram para o menu de layout** ("Visualização"), e o Modo Mini
  ganhou botão próprio. O botão do olho saiu da barra.
- **Atalhos ⌘/Ctrl + D e + E** para microfone e câmera (os mesmos do Google Meet). No mapa, as letras
  de andar são ignoradas com ⌘/Ctrl apertado, para o atalho não mover o boneco.
- **"Modo parado"** (`html[data-still]`): com a janela escondida/minimizada (app desktop), a aba em
  segundo plano ou o Modo Mini, todas as animações e transições CSS ficam desligadas. Necessário
  porque o app desktop roda com `backgroundThrottling: false` (para a call não parar) e o Chromium
  continuaria animando a janela escondida.
- **Sem desfoque de fundo (`backdrop-filter`)** nas barras e menus por cima do mapa: o canvas do mapa
  é redesenhado e o desfoque obrigaria a placa de vídeo a recalcular tudo a cada quadro. As barras usam
  fundo quase opaco.
- **Barra, cartão e vídeos com seletores rasos** (`useShallow`): andar pelo mapa muda as posições a
  cada lote, e antes isso redesenhava a barra inteira e os vídeos.

## Build Tool e Mapmaker 1.13.0 (03/12/2026)

- **Edição da mesa no próprio mapa** (`deskEdit`/`deskSel` no store) em vez de só pela lista do modal:
  o funcionário vê onde o objeto está e arrasta. A validação do lugar (`office/deskEdit.ts`) é a mesma
  do servidor, para a prévia vermelha bater com o que o servidor recusaria.
- **Mensagem nova `decor:move`** (30/5 por segundo), com as regras do `decor:add`: dentro da área da
  mesa, fora do assento e de outra peça, objeto sólido fora do tampo. Só quem pôs move.
- **Com uma decoração selecionada as setas movem ela e não o boneco**; o clique no boneco sentado passa
  para o mapa durante a edição (o sprite cobre o tampo).
- **Mapmaker:** barra de ações ancorada no objeto (alinhada à esquerda dele e presa dentro do mapa),
  atalhos V/B/E, setas com Shift, Esc capturado antes da janela para não fechar o editor. Duplicar não
  vale para mesas (cada uma tem assento, área e decoração próprios).

## Aceno, sons e borda de fala 1.14.0 (05/12/2026)

- **Pop-up de aceno em dois lugares:** com a página em primeiro plano, um cartão na própria página
  (`office/WavePopup.tsx`, estado em `game/waves.ts`); com o app desktop em segundo plano (sem foco,
  minimizado, escondido ou no Modo Mini), uma janela própria (`assets/wave.html`, `wave-preload.ts`):
  sem moldura, transparente, `alwaysOnTop` no nível `pop-up-menu` (acima do Modo Mini), tipo `panel` no
  Mac e visível em todas as mesas e sobre tela cheia. Abre com `showInactive` para não roubar o foco, no
  meio da tela onde está o mouse, e **fecha** (não esconde) quando fica vazia, para não deixar um
  processo parado ocupando memória. O avatar vai como PNG em data URL, conferido no processo principal.
- **Espera de 30 s por par de pessoas** (`WAVE_COOLDOWN_MS` no shared), guardada na sala do servidor (e
  não na conexão, para reconectar não zerar). O servidor responde `wave_sent`/`wave_wait` com o id da
  pessoa e o cliente conta a partir daí (botão com contagem, sem relógio rodando quando não há espera).
- **Sons por código** (`office/sounds.ts`): o `AudioContext` dos avisos é suspenso 2,5 s depois do
  último som (não gasta processamento parado), toca na saída escolhida (`setSinkId`) e é preparado no
  primeiro clique, porque o navegador só deixa o áudio começar depois de um gesto. O som de tela só toca
  para quem já estava conectado na conversa (`live`) antes de começar a compartilhar.
- **Borda de fala por cima do vídeo:** o `ring` com `inset` é uma sombra interna, que fica atrás do
  conteúdo; com o vídeo ocupando o quadro ela sumia. Virou um elemento próprio acima da imagem. O
  medidor do seu microfone passou a ler a faixa processada pelo filtro de voz (`processedTrack`), com
  volta para a faixa crua se o filtro não estiver ligado, e se reconecta sozinho quando a faixa acaba.
- Remotos continuam usando a detecção de fala do LiveKit (`isSpeaking`, medida no servidor de mídia):
  analisar o áudio de cada pessoa no computador custaria processamento a mais em toda call.

## Sons escolhidos pela administração 1.18.0 (11/12/2026)

- **Por escritório, dentro das configurações do escritório** (`settings.sounds` no JSON de `offices`):
  sem tabela nova nem migração. O catálogo (eventos, tipos de som, padrões e o normalizador
  `soundSettings`) fica no shared, para servidor e cliente concordarem; evento novo ganha o padrão sozinho
  em escritórios que já salvaram os sons.
- **Muda na hora para quem está online:** o PATCH do escritório já chama `refreshOffice`, que manda a
  mensagem `office` com `publicSettings` (agora com `sounds`). O cliente só troca a regra em memória.
- **Regra = ligado + tipo + volume** (em vez de "Desligado" dentro da lista de tipos): desligar e religar
  não perde o tipo escolhido. O ganho é `volume × geral × 1,7`, para 60% soar como os sons antigos.
- **Quem ouve o quê:** mão levantada/baixada e reação só para quem está na conversa com a pessoa (vista
  `av` do servidor: perto, mesma sala ou palco) e para a própria pessoa; "entrou/saiu da conversa" compara
  a lista de pessoas da vista (posição), e não a conexão de mídia, para uma piscada na mídia não tocar;
  porta só a até 4 blocos. Em "Não incomodar" só tocam os avisos sobre a própria pessoa.
- **Toggle pessoal continua:** cada pessoa ainda silencia tudo só para si (Configurações → Escritório).
- Teste de ponta a ponta lê os sons tocados por `window.__oiSoundLog` (só existe se o teste criar).

## Volume e variedade dos sons 1.19.0 (12/12/2026)

- **Escala do volume com versão** (`SoundSettings.v`, `SOUND_SETTINGS_VERSION = 2`): o ganho passou a ser
  `volume × geral × 1,7 × 4`, e o padrão do geral caiu de 100 para 25, então o padrão soa igual à 1.18.
  O normalizador divide por 4 o geral salvo sem versão (escala 1.18); o servidor sempre grava com `v: 2`.
- **Síntese em `office/sound-styles.ts`** (só Web Audio, sem estado): sinos com parciais inarmônicas,
  cordas pinçadas, ruído filtrado com buffer fixo (palmas, estalo, chocalho, swoosh), vibrato e tremolo
  por LFO. Funciona em `OfflineAudioContext`, o que permitiu medir cada som fora da tela.
- **Níveis medidos, não no ouvido:** cada tipo foi renderizado em k = 1, passou por ponderação K (prateleira
  +4 dB acima de 1,7 kHz e passa-alta de 38 Hz) e teve o maior volume em janela de 150 ms comparado com o
  "Sino". O fator fica em `LEVEL`, limitado para o pico não passar de 0,15 em k = 1. A diferença entre o
  mais baixo e o mais alto caiu de ~15 dB para ~5 dB.
- **Limitador suave** (`WaveShaper` com curva linear até 0,6 e `tanh` até 0,98, oversample 2×) em vez de
  `DynamicsCompressor`: o compressor do navegador aplica ganho de compensação automático e mudaria o
  volume dos sons baixos também.

