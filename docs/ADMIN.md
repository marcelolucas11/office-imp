# Guia do Painel do ADM

O painel fica em `/admin` (menu **⋯ → Painel do ADM** dentro do escritório, ou o botão na tela inicial).
Só **Donos** e **Admins** entram.

## Papéis e permissões

| Ação | Dono | Admin | Funcionário | Convidado |
|---|:-:|:-:|:-:|:-:|
| Criar escritório | ✅ | ✅ | — | — |
| Excluir escritório | ✅ | — | — | — |
| Criar, editar e remover pessoas; redefinir senha | ✅ todas | ✅ só Funcionários dos escritórios dele | — | — |
| Promover a Admin/Dono ou rebaixar | ✅ | — | — | — |
| Gerar e revogar links de convite | ✅ | ✅ | — | — |
| Mapmaker e aprovar expansão | ✅ | ✅ | — | — |
| Decorar a própria mesa (Build Tool) | ✅ | ✅ | ✅ | — |
| Falar no palco (Spotlight) | ✅ | ✅ | — | — |
| Painel em tempo real e notas de reunião | ✅ | ✅ nos escritórios dele | — | — |
| Configurar o SMTP (por onde saem os códigos de recuperação) | ✅ | — | — | — |
| Configurar Google e destinatários das notas | ✅ | ✅ | — | — |
| Atualizar o servidor | ✅ | — | — | — |
| "Atualizar todos agora" e modo de atualização | ✅ | ✅ | — | — |
| Andar, falar, chat, status, reações, ouvir o rádio | ✅ | ✅ | ✅ | ✅ |
| Abrir canal de música (DJ), ter mesa, usar a agenda | ✅ | ✅ | ✅ | — |
| Entrar em áreas "Somente equipe" | ✅ | ✅ | ✅ | — |

O Dono enxerga todos os escritórios. Admins e Funcionários, só aqueles aos quais foram atribuídos.

## Painel em tempo real

Uma linha por pessoa (Donos e Admins incluídos), atualizada ao vivo:

- **Online** — tempo dentro do escritório. **Trabalhado** — online menos o tempo inativo e ausente.
- **Como o tempo foi usado** — barra com Disponível (verde), Em call (azul), Ocupado (amarelo),
  Inativo (roxo), Não incomodar (vermelho) e Ausente (cinza). Cada minuto entra em uma só categoria,
  nesta prioridade: em call → ausente → inativo → status. "Ausente" é só manual.
- **Inativo** — 5 minutos ou mais sem mexer no mouse nem no teclado, fora de call (só no app do Mac
  e do Windows; o navegador não informa isso).
- **Tampa/susp.** — quantas vezes a pessoa saiu porque fechou a tampa, o computador entrou em
  suspensão ou foi desligado. Nesses casos o avatar sai do escritório na hora e o tempo para de
  contar; ao acordar, ela entra de novo sozinha.
- **Em call** — tempo conectada em áudio e vídeo com pelo menos uma pessoa, por proximidade ou na
  mesma sala privada. **Com quem** — as cinco pessoas com mais tempo, e em quais salas.
- **Agora** — status, local, e se está em call ou inativa.

Troque o período (hoje ao vivo, um dia, 7 ou 30 dias) e use **Exportar CSV**. O "dia" segue o fuso
horário do escritório.

### Estatísticas de uma pessoa

Clique em uma pessoa:

- **Dia (hora a hora)** — barras com os minutos de cada hora por categoria, a linha do tempo do dia
  com cada entrada (▶) e saída (💻 tampa, 💤 suspensão, 🌙 suspenso pelo menu, 🚪 saiu, 📶 caiu a
  internet) e a lista de **entradas e saídas** com horário, motivo, de onde (app do Mac, do Windows
  ou navegador) e quanto tempo ficou fora. As saídas causadas pelo computador ficam destacadas.
- **Semana (segunda a domingo)** — horas por dia empilhadas por categoria, média trabalhada, tabela
  com entrada, saída e cada categoria por dia. Clique num dia para abri-lo hora a hora.
- **Filtro** — ligue e desligue categorias, ou use **Só trabalho** e **Só parado**. As setas ‹ ›
  andam um dia ou uma semana.

Motivos de saída registrados: botão Sair, fechou o app ou a aba, fechou a tampa do notebook,
suspensão por inatividade, suspensão pelo menu ou botão de energia, suspensão percebida ao voltar
(navegador), computador desligado ou reiniciado, perdeu a conexão, entrou em outro aparelho, removido
pela administração e servidor reiniciou. No Mac a tampa vem do sensor do próprio Mac; no Windows, num
notebook, dormir logo depois de usado conta como tampa fechada (o Windows não informa a tampa aos
apps).

Todos os horários são registrados pelo servidor. No primeiro acesso, cada pessoa lê e aceita o
**aviso de transparência** dizendo o que é registrado; o texto é editável pelo Dono em
*Escritórios → Configurações*.

## Conexão e quedas

Registro de cada queda (data, hora, pessoa, motivo e quanto durou), saúde da VPS a cada 30 s (CPU, CPU
roubada pela Contabo, memória, atraso do app, LiveKit, banco), qualidade da call de cada pessoa (ping,
perda, áudio picotado, UDP/TCP) e um diagnóstico que aponta se o problema está no servidor ou na internet
de alguém. Filtros por tipo, gravidade, pessoa e "só quedas"; exporta CSV; guarda 30 dias. Detalhes,
causas e como ligar o TURN: [CONEXAO.md](CONEXAO.md).

## Escritórios

- **Criar escritório** — o assistente pergunta o nome, o tamanho (1–10, 11–21 ou personalizado),
  quantos sócios e se eles dividem a sala, e mostra a pré-visualização.

  | Módulo | 1–10 | 11–21 | Personalizado (N) |
  |---|---|---|---|
  | Recepção | 1 | 1 | 1 |
  | Blocos de 6 mesas | 2 | 4 | ⌈N/6⌉ |
  | Salas de reunião (privadas, 8 lugares) | 1 | 2 | ⌈N/10⌉ |
  | Copa com mesas de conversa privadas | 1 | 1 | 1 + ⌊N/25⌋ |
  | Auditório com palco | — | 1 | se N > 10 |
  | Sala dos Sócios | conforme a resposta | idem | idem |

- **Expansão** — quando as mesas chegam a 90% de ocupação, ou quando os "funcionários previstos"
  passam da capacidade, o painel sugere uma nova ala. Você vê a pré-visualização e escolhe
  **Aprovar e criar a ala** (anexada a leste, sem alterar o que existe) ou **Criar manualmente no
  Mapmaker** (o mapa cresce com uma área em branco). Nada é expandido sem aprovação.
- **Mesas** — atribua ou libere mesas. Quando alguém é removido, a mesa fica livre e os objetos dela
  vão para **Achados e perdidos**. Nenhuma área do mapa é apagada.
- **Configurações** — nome, fuso, retenção do chat (90 dias) e dos áudios
  (30 dias; o texto das notas não expira), quem pode iniciar notas e quem recebe o e-mail.

## Mapmaker e Build Tool

Dentro do escritório: **⋯ → Mapmaker e Build Tool**.

- **Objetos** — a paleta é dividida em grupos (interativos, estrutura, mesas de trabalho, cadeiras e
  sofás, mesas e móveis, objetos de mesa, copa e equipamentos, de parede, plantas e decoração) e
  cada objeto aparece uma vez só. Escolha e clique no mapa. Interativos: quadro branco, site, TV
  (YouTube), pôster, jogo e placa. Selecione um objeto para editar título, endereço, imagem ou
  texto (o letreiro neon tem o campo "Texto do letreiro"). `R` gira, `Delete` apaga.
- **Cor e Setup** — no canto de cima à direita do mapa. Com um objeto selecionado, o painel **Cor**
  mostra as cores dele; numa mesa de trabalho aparece também, logo abaixo e separado, o painel
  **Setup**: 29 computadores e telas em grupos (monitores e PCs, notebooks e tablet, gamer e
  streaming, criativos e retrô) e o "Vazio". Sem seleção, vale para o próximo objeto que você
  colocar daquele tipo. O botão "–" recolhe os painéis; "🎨 Cor" (ou "🎨 Cor e setup") abre de novo.
- **Objetos de parede** (quadro de cortiça, relógio, letreiro neon, split, samambaia pendurada e
  jardim vertical) só podem ser colocados na face de uma parede.
- **Chão e paredes** — pintar, preencher, apagar, marcar os pontos de entrada e mudar o tamanho do
  mapa. São 15 pisos e 7 paredes (lisa, tijolo, painel de madeira, divisória de vidro…). A janela
  adota o acabamento da parede vizinha e mostra a paisagem quando dá para fora. As paredes de cima
  e de baixo dos cômodos têm **2 fileiras** (a face da parede fica na altura do boneco); uma parede
  pintada com 1 fileira aparece fina. A porta vai na fileira de baixo do vão e ocupa as duas.
- **Áreas** — arraste um retângulo para criar uma **área privada** (sala, mesa de conversa) ou um
  **palco**. Defina nome, capacidade, "sala de reunião" (permite notas) e "somente equipe".
  Em **Áreas das mesas** ficam as áreas de conversa de cada mesa de trabalho (por padrão 2×2 com a
  cadeira). Selecione uma para renomear, mudar a capacidade, marcar "somente equipe" ou "sala de
  reunião", desenhar outra forma com **Marcar área** (arraste para aumentar; com Alt, para
  diminuir), voltar ao padrão ou tirar a área da mesa. Isso fica gravado na mesa: se ela mudar de
  lugar no Mapmaker, a área vai junto. Uma área de mesa não pode invadir outra área privada.
- **Portal** — coloque o objeto, selecione e clique em "Clicar no destino".
- **Pré-visualizar** esconde as marcações. **Validar** confere se tudo é alcançável.
  **Publicar** envia a nova versão para todos na hora. Em **Versões** dá para restaurar qualquer
  versão anterior e exportar para o Tiled.

O lado de fora do escritório (grama e árvores) e o dia e a noite são automáticos: o período segue o
horário do **fuso do escritório** (Painel do ADM → Configurações). Não há nada para desenhar no mapa.

### Minha mesa (cada pessoa)

Em **⋯ → Minha mesa → Decorar**, cada funcionário:

- coloca objetos na própria mesa e em volta dela (objetos de mesa, plantas, quadros), escolhendo a
  cor de cada um na aba "Cor";
- troca, cada um na sua linha: **A sua mesa** (o modelo, entre os do mesmo tamanho: reta, de pé,
  de vidro, executiva, gamer, bancada; e a cor), o **Setup** (o computador e as telas em cima da
  mesa: 29 opções em grupos, do monitor simples ao PC gamer, notebook com tablet ao lado, notebook
  com ultrawide em cima, simulador, streamer, designer, produtor musical, retrô…), a **Cadeira**
  (de escritório, gamer, executiva ou banqueta, com a cor) e o **Tapete** debaixo da mesa (com a
  cor, ou sem). Isso não altera o mapa publicado nem a passagem: a escolha vale enquanto a mesa for
  da pessoa. Uma mesa com a escolha do ocupante aparece com um aviso no Mapmaker;
- usa **"Deixar o posto"** para liberar a mesa. A mesa volta à cor e ao setup do mapa; os objetos
  colocados continuam nela. O mesmo acontece quando a pessoa é removida ou troca de mesa.

O funcionário **só** mexe na própria mesa (objetos na área verde dela, modelo, cor, setup, cadeira e
tapete) e no próprio avatar. Todo o resto do mapa é do Mapmaker (Dono e Admin), e o servidor recusa
qualquer outra mudança, mesmo vinda de um cliente adulterado. As mesas da sala dos sócios só podem
ser pegas por Dono e Admin.

### Avatar e animações

- **Avatar** — em ⋯ → Personalizar o avatar: abas por peça (pele, cabelo, barba, roupa de cima, estampa, roupa de
  baixo, calçado e acessórios), 16 cores por peça e prévia nas 4 direções. Dá para usar vários
  acessórios ao mesmo tempo; o editor bloqueia só as combinações impossíveis (dois óculos, boné com
  chapéu, chapéu com fones).
- **Reduzir animações** — em ⋯ → Áudio, vídeo e preferências, "Reduzir animações do cenário" deixa telas, luzes,
  vapor, peixes, árvores e nuvens parados. É uma preferência de cada aparelho; sem escolha, segue a
  configuração de movimento reduzido do sistema.

## Pessoas e links de convite

- **Pessoas** — crie a conta com usuário e senha temporária (a troca é obrigatória no primeiro
  login). Na edição dá para redefinir a senha e remover o e-mail de recuperação da pessoa.
- **Esqueci minha senha** — funciona para quem confirmou um e-mail em **Configurações → Conta**. O
  código de 6 dígitos vale por 10 minutos. Quem não tem e-mail depende de um Admin ou Dono; a lista de
  Pessoas mostra quem está "sem e-mail de recuperação". Só a própria pessoa cadastra o endereço.
- **Para bloquear alguém, remova a conta.** Só trocar a senha não basta se a pessoa tiver e-mail de
  recuperação, porque ela consegue redefinir.
- **Link da equipe** — um por escritório, permanente. O funcionário abre o link, faz login e o acesso
  é ativado. Gerar de novo invalida o link anterior (quem já ativou continua entrando).
- **Link de convidado** — sem validade ou com data e hora de expiração, e limite de usos opcional.
  O convidado só digita um nome. Ao expirar ou ser revogado, quem entrou por ele é desconectado na hora.
- O link completo aparece **uma vez**, na criação. Se perder, gere outro.

## Notas de reunião, Configurações, Atualizações e Auditoria

- **Notas de reunião** — lista com busca no texto; cada reunião tem a transcrição, o áudio por
  pessoa, o status do e-mail e o download em `.md`.
- **Configurações** — SMTP (só o Dono, com teste de envio) e credenciais do Google Calendar.
  O passo a passo está em [INSTALL.md](INSTALL.md).
- **Atualizações** — versão instalada e disponível, **Atualizar servidor** (Dono),
  **Atualizar automaticamente ao abrir** e **Atualizar todos agora**.
- **Auditoria** — quem criou, removeu ou promoveu quem; convites gerados e revogados; mapas
  publicados; mudanças de configuração.
