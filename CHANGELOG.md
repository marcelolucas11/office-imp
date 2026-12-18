# Changelog

As versões seguem `MAJOR.MINOR.PATCH`. Cada versão publicada tem os instaladores e as notas em
[Releases](https://github.com/marcelolucas11/office-imp/releases).

## 1.21.0 — 18/12/2026 — Notas de reunião funcionando, áudio com barra de tempo e registro de quedas mais honesto

**Notas de reunião (o "fetch failed")**
- **Causa:** cada faixa ia inteira num pedido só ao Whisper. Numa reunião de 40 min ele leva mais de 5 min
  para responder, e o `fetch` do Node desiste aos 5 min com "fetch failed" — mesmo com prazo maior. O Whisper
  continuava trabalhando no pedido abandonado e as faixas seguintes esperavam atrás dele e estouravam também.
  Por isso as notas falhavam sempre, para todos.
- **Agora a faixa vai em trechos curtos, só com as falas.** Uma passada do ffmpeg acha onde há voz; o
  silêncio de quem estava calado fica de fora (numa reunião de 40 min, cada pessoa fala uma fração disso) e
  cada pedido leva no máximo 2 min de áudio. As falas voltam para o horário certo da reunião.
- **Se o Whisper cair ou estiver reiniciando, espera ele voltar e tenta de novo** (até 3 vezes por trecho).
  Um trecho que falhar não derruba a faixa inteira: a nota sai com o resto e avisa quantos trechos faltaram.
- **Erro em palavras:** no lugar de "fetch failed", a nota diz o que houve ("o container whisper está
  desligado ou carregando o modelo", "o Whisper fechou a conexão no meio", "não terminou a tempo").
- **Botão "Transcrever de novo"** em Painel do ADM → Notas de reunião, para reuniões que falharam ou para
  mandar o e-mail depois de cadastrar quem recebe. Usa os áudios guardados (dentro do prazo de retenção).
- **Reunião sem nada transcrito aparece como "falhou"** (antes ficava "pronta" com só o erro) e não manda
  e-mail com a falha.
- **Áudio de cada pessoa com duração e barra para pular:** o servidor passou a entregar o arquivo em
  pedaços, como os players pedem. Antes aparecia "0:00 / 0:00" e não dava para ir a outro ponto.
- **Sistema → Serviços** mostra se o Whisper está **respondendo** de verdade (antes só dizia "ativo" porque
  estava configurado).
- O aviso de "nenhum destinatário" diz onde cadastrar: Painel do ADM → Escritórios → "Quem recebe as notas
  de reunião por e-mail".
- Frases que o Whisper inventa em trecho sem fala ("Legendas pela comunidade Amara.org", "Inscreva-se no
  canal") saem da transcrição.

**Conexão e quedas**
- **Computador dormindo não conta mais como queda.** No Windows com Modern Standby, o sistema dorme sem
  avisar o app; a internet some junto e o registro mostrava "Conexão caiu sem aviso", "Não voltou a tempo" e
  "O app perdeu a conexão" 8 a 65 min depois (no export de 08 a 18/12, 10 dos 14 "não voltou" desde a 1.20 eram
  isso). Agora, ao acordar, o app conta que dormiu e esses avisos viram um registro só, **"O computador
  dormiu"**, com quanto tempo durou. Os avisos guardados no computador e mandados depois também.
- **"VPS sobrecarregada" só quando é a VPS.** As pausas do app com CPU em 4–15%, sem CPU roubada e com
  memória sobrando agora aparecem como **"App do servidor engasgou (VPS folgada)"**, com o motivo provável
  medido no próprio processo (coleta de memória, app ocupado, espera por disco/memória/CPU do container). O
  diagnóstico avisa quando elas se concentram na hora cheia e na meia hora (algo agendado na VPS).
- **O CSV leva o período inteiro.** Antes cortava nos 1000 eventos mais recentes (o arquivo dizia 18/11 a
  18/12, mas começava em 08/12).
- **"[object ProgressEvent]" virou "erro de rede (sem conexão com o servidor)"**, também nos registros antigos.

## 1.20.0 — 15/12/2026 — Esqueci minha senha, e-mail de recuperação e olho na senha

- **"Esqueci minha senha" na tela de login:** a pessoa informa o usuário (ou o e-mail de recuperação),
  recebe um código de 6 dígitos por e-mail e cria a senha nova. Quem estava conectado com a senha antiga
  é desconectado de todos os aparelhos, e chega um e-mail avisando da troca.
- **E-mail de recuperação em Configurações → Conta:** cada pessoa cadastra o seu. Ele só passa a valer
  depois de digitar o código que chegou nele, e para cadastrar, trocar ou remover é preciso a senha atual.
- **Olho no fim de todo campo de senha** (login, troca de senha, configuração inicial, Configurações):
  um clique mostra o que está escrito, outro esconde. Ao enviar, esconde sozinho.
- **Segurança dos códigos:** gerados no servidor e enviados direto para o e-mail; nunca aparecem na tela,
  nas respostas do servidor, no log nem no banco. Valem 10 minutos, uma vez só, morrem com 5 erros e só
  funcionam no navegador que fez o pedido. A tela responde igual para contas que existem e que não
  existem. Donos e Admins continuam precisando do app autenticador para entrar.
- **Painel do ADM → Pessoas** mostra quem ainda não tem e-mail de recuperação e permite remover o de
  alguém (o endereço aparece mascarado). Pedidos, trocas e falhas de envio entram na Auditoria.
- **Muda para Admins:** só o **Dono** altera o SMTP agora, porque é por ele que saem os códigos.
- **Muda no envio:** pela internet, o servidor só manda e-mail com conexão criptografada (TLS).
- **Correção:** quem abria o link de convite da equipe sem estar logado caía na tela inicial depois do
  login e precisava abrir o link de novo; agora segue direto para o escritório.
- **Para funcionar:** configure o SMTP em Painel do ADM → Configurações e use "Testar envio".

## 1.19.0 — 12/12/2026 — Sons mais altos e 51 tipos de som

- **Volume geral mais alto:** o volume que os avisos tinham na 1.18 agora é **25%** do "Volume geral dos
  avisos"; dá para subir até 100%, que deixa tudo **4× mais alto**. Quem já tinha salvo os sons fica com o
  mesmo volume de antes (ex.: 100% vira 25%), sem susto.
- **Níveis equilibrados:** cada tipo de som foi medido e ajustado para soarem igualmente altos (antes o
  "Clique" e o "Plim" eram bem mais baixos que o "Sino"). Os mais baixinhos ficaram mais altos.
- **Sem distorção no máximo:** os sons passam por um limitador suave, então em 100% não estalam.
- **36 tipos de som novos (51 no total)**, agrupados na lista:
  - *Sinos e campainhas:* Sino de balcão, Elevador, Triângulo, Sinos de vento, Gongo, Agogô.
  - *Musicais:* Xilofone, Piano, Harpa, Kalimba, Vibrafone, Caixinha de música, Acorde suave, Sucesso,
    Fanfarra.
  - *Avisos de interface:* Pop, Blip, Bipe, Notificação, Pergunta, Erro, Digital, Sonar, Swoosh.
  - *Percussão:* Palmas, Estalo de dedos, Tambor, Chocalho.
  - *Natureza e divertidos:* Gota d'água, Passarinho, Grilo, Varinha mágica, Laser, Moeda, Assobio,
    Boing (mola).

## 1.18.0 — 11/12/2026 — Som ao levantar a mão e sons escolhidos no Painel do ADM

- **Levantar a mão agora toca um som** ("bloop" macio) para quem está na conversa com a pessoa (perto,
  na mesma sala ou no palco) e para ela mesma.
- **Nova seção "Sons" no Painel do ADM** (logo abaixo de Escritórios). Para cada aviso: **ligar ou
  desligar**, escolher o **tipo de som** (15 opções: Sino, Plim, Bloop, Bolha, Ding, Campainha, Subida,
  Descida, Gravação, Dois toques, Clique, Toc-toc, Marimba, Alerta e Brilho), o **volume** e **ouvir** antes
  de salvar. Tem também o **volume geral** dos avisos, "Ligar/Desligar todos" por grupo, "Voltar ao
  padrão" e, com mais de um escritório, "Salvar em todos os escritórios". Vale para todos que estão no
  escritório **assim que salva**, sem precisar atualizar o app.
- **Todos os eventos que podem tocar (23):**
  - *Chamadas e conversa:* mão levantada, mão baixada, alguém entrou na conversa, alguém saiu da conversa,
    compartilhamento de tela começou, compartilhamento de tela terminou, reação (emoji), desligaram o seu
    microfone/câmera/tela, ligar/desligar o próprio microfone.
  - *Avisos para você:* aceno recebido, pedido para seguir, recado ou presente na sua mesa.
  - *Chat:* mensagem direta, mensagem de quem está perto, mensagem no chat geral (antes eram um som só).
  - *Escritório:* alguém chegou ao escritório, alguém saiu do escritório, porta abrindo ou fechando perto
    de você, gravação de notas começou, gravação de notas terminou, aviso de atualização do app, sua
    conexão caiu, sua conexão voltou.
- **Padrão de fábrica:** os sons que já existiam continuam iguais (aceno, mensagens, tela, gravação) e
  passam a tocar também mão levantada, microfone desligado por outra pessoa, pedido para seguir, recado na
  mesa e aviso de atualização. Os que podem cansar (gente passando, reações, portas, entradas e saídas do
  escritório, mão baixada, microfone próprio, conexão) começam **desligados** — é só ligar no painel.
- Em **"Não incomodar"** só tocam os avisos sobre você mesmo (gravação, microfone, conexão e
  atualização). Cada pessoa continua podendo silenciar todos os sons só para si em Configurações →
  Escritório.

## 1.17.0 — 11/12/2026 — Nomes no mapa: sempre, só mesas, só bonecos ou ao passar o mouse

- **Nova opção em Configurações → Escritório → Aparência**, numa faixa só: **Sempre** (nomes dos bonecos e
  das mesas à vista), **Mesas** (só o nome das mesas; o dos bonecos aparece ao passar o mouse),
  **Bonecos** (só o nome dos bonecos; o das mesas aparece ao passar o mouse) e **No mouse** (nenhum nome à
  vista; aparece o do boneco ou da mesa sob o mouse).
- O padrão é **Sempre**. A escolha fica salva neste computador, como "Reduzir animações".
- Junto com o nome do boneco somem e voltam o ponto de status e os ícones ao lado dele.

## 1.16.0 — 10/12/2026 — Voz primeiro: vídeo e tela cedem antes, a call aguenta as quedas

A regra agora é uma só: **a voz de todos vem antes de tudo**. Se a internet de alguém apertar, o vídeo e a
tela perdem qualidade (ou pausam só para essa pessoa), mas a voz segue limpa.

**Voz na frente do vídeo e da tela**
- **Prioridade:** o microfone sai com prioridade **alta**, a tela com **média** e a câmera com **baixa**. Na
  internet de quem fala, a voz passa primeiro; a câmera é a primeira a ceder. A voz vai com redundância
  (cada pacote leva uma cópia do anterior, então perder um pacote não picota) e quase não usa banda no
  silêncio.
- **Tela compartilhada em duas camadas** (imagem cheia e metade da resolução). Quem tem internet boa e vê a
  tela grande continua recebendo a imagem cheia e nítida; quem não aguenta recebe a metade ou menos quadros
  por segundo, em vez de uma tela pesada que travava a voz dela. Antes era uma camada só, igual para todos.
  Teto de banda menor: **nitidez** a 15 quadros, até 3 Mbps (Full HD) ou 4,5 Mbps (2K); **movimento** a
  30 quadros, até 4,5 ou 6 Mbps (antes 6 a 14 Mbps).
- **Servidor de mídia pausa o vídeo antes de travar a voz:** quando a internet de alguém não dá conta, o
  servidor baixa a qualidade e, em último caso, pausa câmera ou tela **só para essa pessoa**. O áudio nunca é
  pausado. ⚠️ Esta parte muda a configuração do servidor de mídia, que o botão **Atualizar servidor** não
  mexe: rode uma vez na VPS, fora do horário de reunião, `cd /opt/office-imp && ./update.sh` (as calls caem
  por alguns segundos enquanto o servidor de mídia reinicia).

**A call aguenta as quedas da conexão do escritório**
- **O app percebe a queda em 15 s, e não em 40 a 100 s.** Quando a internet sumia no meio do caminho, o
  computador demorava mais de um minuto para notar; nesse meio tempo o servidor desistia da pessoa e a
  tirava da call (no registro de 03 a 10/12 foram 26 vezes "Não voltou em 30 s"). Agora o app confere a
  conexão a cada 5 s e, sem resposta a 3 seguidas, já volta para a mesma sessão.
- **Espera do servidor de 30 s para 45 s** antes de tirar alguém do escritório e da call.
- **A call continua enquanto o escritório reconecta** (até 30 s). A voz não passa pela conexão do
  escritório; se ela cair e voltar, você segue ouvindo e sendo ouvido.
- **Volta para onde estava:** depois de uma queda (ou de uma atualização do servidor), o app reaparece no
  mesmo lugar — a mesma sala de reunião, a mesma call — e não na própria mesa. Entrar de novo pelo mesmo app
  também não aparece mais como "Abriu o escritório em outro lugar".
- **Atualizar o servidor não derruba mais a call:** o servidor de mídia não reinicia junto com o app, então
  ninguém é tirado da sala de áudio e vídeo durante a atualização.
- **Entrar numa área privada sem esperar 4 s** quando o servidor ainda não tinha recebido a posição nova: o
  app tenta de novo em meio segundo.

**Painel do ADM → Conexão e quedas sem falsos alarmes**
- **O "100% do áudio picotado" sumiu.** Com a outra pessoa calada ou de microfone fechado não chega áudio, o
  navegador preenche o silêncio e a conta tratava isso como picote (por isso Picote e Call ruim apareciam
  altos em quem fica na call em silêncio). Agora só conta o áudio que chegou com falhas; as medições antigas
  com esse erro saem da média.
- **Andar entre as áreas não conta mais como queda** ("removido da sala" é o servidor trocando você de sala).
  Os registros antigos também deixam de contar.

## 1.15.0 — 10/12/2026 — Setup vira uma configuração própria e mais 23 setups de mesa

![Minha mesa → Decorar: o Setup numa linha própria, com os grupos](docs/setups-1.15/build-tool-setup.png)

- **O setup agora é uma configuração à parte, não mais uma sub-aba da cor da mesa.** Em **Minha mesa →
  Decorar (Build Tool)** há uma linha própria, **Setup** ("Computador e telas"), entre **A sua mesa** e
  **Cadeira**. A linha **A sua mesa** fica só com o **modelo e a cor**. O painel do Setup mostra as opções
  em grupos (**Monitores e PCs**, **Notebooks e tablet**, **Gamer e streaming**, **Criativos e retrô** e
  **Sem computador**), cada uma com a miniatura na cor da sua mesa, e tem o botão **Voltar ao setup
  original da mesa** (só o setup; o modelo, a cor, a cadeira e o tapete ficam como estão).
- **No Mapmaker, a mesma separação:** com uma mesa selecionada (ou uma mesa da paleta para colocar), o
  canto do mapa mostra o painel **Cor** e, embaixo, o painel **Setup**.
![Mapmaker: painel Cor e, separado, o painel Setup](docs/setups-1.15/mapmaker-cor-e-setup.png)

![Os 30 setups de mesa, por grupo](docs/setups-1.15/catalogo-setups.png)

- **Mais 23 setups (de 7 para 30)**, todos animados como os de antes (telas, luzes RGB e LEDs) e parados
  com "Reduzir animações":
  - **Monitores e PCs:** monitor ultrawide (painel de métricas), três monitores, monitor + tela vertical
    (programador), dois monitores empilhados num braço, quatro telas 2×2 (bolsa e gráficos), PC de
    escritório (gabinete e planilha) e mini PC branco (setup todo branco, com e-mail na tela).
  - **Notebooks e tablet:** **notebook + tablet ao lado** (o tablet de pé, com uma chamada de vídeo),
    **notebook + ultrawide em cima**, notebook + dois monitores em cima, notebook + monitor ao lado,
    notebook no suporte (teclado e mouse soltos), notebook fechado na dock + ultrawide, notebook gamer
    (teclas RGB) e tablet com teclado e caneta.
  - **Gamer e streaming:** **PC gamer branco**, **PC gamer + tela vertical** (chat de voz), **PC gamer com
    tela curva** e gabinete aquário, **simulador** (três telas com a pista contínua e volante) e
    **streamer** (ring light, webcam, microfone no braço e a live com o chat).
  - **Criativos e retrô:** designer (mesa digitalizadora com caneta), produtor musical (caixas de estúdio
    e teclado musical) e computador retrô (monitor de tubo bege).
- Todos cabem em qualquer mesa de trabalho (reta, grande, em L, de pé, de vidro, executiva, gamer e
  bancada). Os 7 setups de antes continuam com os mesmos pixels: mesas que já tinham setup não mudam.

### Antes de atualizar

- **Servidor:** o botão **Atualizar servidor** traz tudo (os setups novos também são aceitos e conferidos
  no servidor).
- **Apps:** nada a instalar. O app do Mac e do Windows abre a página do servidor, então a interface nova
  e os setups novos aparecem assim que o servidor for atualizado.

## 1.14.1 — 09/12/2026 — Painel do ADM não vai mais para o Modo Mini nem perde o que estava sendo preenchido

- **Configurando, o escritório não entra no Modo Mini sozinho.** No app do Mac e do Windows, com o
  **Painel do ADM** aberto (ou as Configurações, o Mapmaker, o editor do boneco, a sua mesa ou o status
  personalizado), clicar fora da janela ou ir para outro programa não joga mais o escritório no Modo Mini
  automático. Ao fechar o painel, o Modo Mini automático volta a funcionar normalmente.
- **Se for para o Modo Mini (pelo atalho ou pelo menu), nada se perde.** O painel só fica escondido
  enquanto o Modo Mini está aberto e volta exatamente onde estava: seção, formulário aberto e tudo o que
  já tinha sido digitado (ex.: um login de funcionário pela metade).
- **Clicar fora da caixa não fecha formulário.** "Nova pessoa" / "Editar pessoa" e "Criar escritório"
  fecham só pelo **X**, **Cancelar** ou **Esc**; um clique sem querer no fundo escuro não apaga mais nada.
- Requer o app desktop atualizado para a parte do Modo Mini automático; a parte de não perder o que foi
  digitado já vale assim que o servidor for atualizado.

## 1.14.0 — 05/12/2026 — Aceno com pop-up no meio da tela, sons de aviso e borda verde em quem fala

![Pop-up de aceno no meio da tela](docs/aceno-1.14/popup-no-escritorio.png)

- **Aceno vira pop-up no meio da tela.** Quando alguém acena para você, aparece um cartão no centro com
  o boneco e o nome da pessoa e os botões **Ir até lá** e **Acenar de volta** (e o **×** para fechar, ou
  **Esc**). Ele não trava o escritório (dá para continuar andando e falando), some sozinho depois de
  15 s (o tempo para com o mouse em cima) e, se várias pessoas acenarem, aparecem até três cartões.
- **Mesmo com o app em segundo plano.** No app do Mac e do Windows, com outro programa na frente, o app
  minimizado ou no **Modo Mini**, o pop-up abre numa janela própria **por cima de tudo**, no meio da
  tela onde está o mouse (inclusive sobre apps em tela cheia), sem tirar o foco de quem está digitando
  em outro programa. "Ir até lá" abre o escritório e leva o boneco até a pessoa. No navegador, o cartão
  espera na página e o sistema mostra uma notificação.
- **"Não incomodar" bloqueia:** quem está em Não incomodar não recebe pop-up nem som (quem acenou vê o
  aviso), e mudar para Não incomodar fecha o pop-up que estiver aberto.
- **Espera de 30 s entre acenos para a mesma pessoa.** Depois de acenar, o botão mostra quanto falta
  ("Acenar (25 s)") e, se tentar antes, aparece "Espere 25 s para acenar de novo". A espera é conferida
  no servidor e vale por pessoa: dá para acenar para outra pessoa na hora, e quem recebeu pode acenar de
  volta na hora.
- **Sons novos** (gerados pelo próprio app, curtos e baixos), cada um diferente para dar para reconhecer:
  - **aceno** (o pop-up): três notas subindo;
  - **compartilhamento de tela:** quando você começa a compartilhar ou alguém da sua conversa começa
    (chegar perto de quem já estava compartilhando não toca);
  - **mensagem recebida** no chat (para todos, perto ou direta; não toca para as suas e no máximo uma vez
    a cada 1,2 s);
  - **gravação de áudio começou** (notas de reunião) para quem está na sala, com outro som, mais baixo,
    quando a gravação termina.
  - Os sons tocam na **saída de som escolhida** nas Configurações e podem ser desligados em
    **Configurações → Escritório → Sons de aviso**.
- **Borda verde fina em quem está falando, agora visível com a câmera ligada.** O anel verde ficava
  desenhado atrás da imagem e só aparecia sem câmera; agora fica por cima do vídeo (2 px), na faixa e no
  palco. No seu próprio vídeo ele mede o som **depois do filtro de voz**, então acende quando o som está
  saindo de fato para a call (barulho que o filtro corta não acende). No Modo Mini, o seu quadro fica
  verde só enquanto você fala (antes ficava meio verde o tempo todo com o microfone ligado).
- **Entrar no escritório não trava mais ~30 s quando a primeira tentativa falha.** Num computador lento
  (ou com o servidor reiniciando), a conexão às vezes caía antes de terminar de entrar e o app ficava
  tentando "voltar" para uma sessão que nunca existiu, até desistir e entrar de novo. Agora ele entra de
  novo na hora; e, quando o servidor avisa que a sessão antiga não existe mais, para de insistir.

### Antes de atualizar

- **Servidor:** o botão **Atualizar servidor** traz o pop-up na página, os sons, a borda verde e a espera
  de 30 s (conferida no servidor).
- **Apps:** o pop-up **por cima de tudo com o app em segundo plano** precisa do app novo (1.14.0) no Mac e
  no Windows: ele se atualiza sozinho (ou pelo botão de atualizar). Até lá, o app antigo mostra o cartão
  dentro do escritório e a notificação do sistema, como no navegador.

## 1.13.0 — 03/12/2026 — Build Tool e Mapmaker: selecionar, arrastar e apagar um objeto direto no mapa

![Editando a própria mesa no mapa](docs/build-1.13/mesa-no-mapa.png)

- **Minha mesa → “Editar no mapa”** (Build Tool do funcionário): a área verde da mesa aparece e cada
  objeto que você pôs ganha um contorno branco. **Clique num objeto para selecionar** (fica dourado) e
  **arraste para mover**: a prévia fica dourada onde pode e vermelha onde não pode (fora da área, em
  cima do assento, de outro objeto, ou objeto grande no tampo). Uma barra embaixo mostra o objeto
  selecionado com os botões **Cor** e **Apagar**, além de **Adicionar objeto** e **Concluir**.
- **Teclas avisadas na tela:** **Del** (ou Backspace) apaga o selecionado, as **setas** movem 1 bloco
  (e não andam com o boneco enquanto algo está selecionado), **Esc** tira a seleção e, de novo, sai da
  edição.
- **Depois de colocar um objeto você continua editando**, para ajustar a posição na hora. Na lista
  “Na sua mesa” cada objeto tem os botões **Selecionar no mapa** e **Apagar** (ícones), no lugar do
  antigo “Remover”. O boneco sentado não atrapalha mais o clique no tampo da mesa.
- **Mapmaker (ADM):**
  ![Barra de ações no objeto selecionado](docs/build-1.13/mapmaker-selecao.png)
  - **Barra de ações em cima do objeto selecionado**, como num editor de design: nome, **Mover**,
    **Girar (R)**, **Duplicar (⌘/Ctrl+D)**, **Apagar (Del)** e tirar a seleção (Esc). Aparece também no
    objeto que acabou de ser colocado, para apagar ou girar na hora.
  - **Ferramentas com ícone e tecla:** Selecionar e mover (**V**), Colocar (**B**), Apagar (**E**).
  - **Setas movem o selecionado** 1 bloco (Shift+setas, 5 blocos), cada movimento com “desfazer”;
    arrastar vale um “desfazer” só.
  - **Dica embaixo do mapa** com o que cada clique e cada tecla fazem na ferramenta atual.
  - **Esc tira a seleção sem fechar o Mapmaker**; Del agora apaga a mesa junto com a decoração dela,
    igual ao botão “Excluir objeto” (que também mostra “Del”).

### Antes de atualizar

- **Servidor:** o botão **Atualizar servidor** traz tudo (há uma mensagem nova, “mover decoração”,
  validada no servidor com as mesmas regras de colocar).
- **Apps:** nada a instalar.

## 1.12.0 — 03/12/2026 — Interface do escritório refeita: barra nova, controles no meio do vídeo e Configurações em abas

![Barra de baixo antes e depois](docs/interface-1.12/barra-antes-depois.png)

- **Barra de baixo nova, com ícones de traço (sem figuras 3D nem coloridas).** Todos os botões do
  escritório agora têm o mesmo desenho: fundo transparente, ícone branco e uma dica escura que aparece
  com o mouse parado em cima (com o atalho, quando tem). Os estados ficaram claros: microfone e câmera
  **ligados** em cinza, **desligados em vermelho** (com o risco no ícone), tela compartilhada e mão
  levantada em **dourado**, menu ou painel aberto em destaque.
- **Microfone, câmera e tela com uma seta ao lado** (como no Google Meet): a seta abre na hora a lista
  de **microfones e saídas de som**, o **filtro de voz** (Leve, Normal, Forte), as **câmeras** e o
  **vídeo em HD**, e a **qualidade da tela** (Full HD ou 2K; nitidez ou movimento). Cada menu tem um
  atalho para a aba certa das Configurações.
- **Controles no meio do vídeo ao passar o mouse.** No vídeo (ou na tela compartilhada) de outra pessoa
  aparece no centro: **silenciar só para você**, a **barra de volume** (com a porcentagem nos vídeos
  maiores) e **⋯** com o resto (ocultar o vídeo para você, desligar o microfone, a câmera ou a tela para
  todos). Na tela compartilhada também tem **ocultar a tela**. No seu próprio vídeo aparecem o
  **microfone e a câmera**; na sua tela, **parar de compartilhar**. Clicar no vídeo continua ampliando.
  ![Controles no meio do vídeo](docs/interface-1.12/controles-no-video.png)
- **Configurações separadas em abas**: **Áudio** (microfone com **medidor de volume** para testar,
  saída de som com botão **Testar**, filtro de voz, ouvir quem está perto), **Vídeo** (**prévia da
  câmera**, câmera e HD), **Tela compartilhada** (qualidade e som da tela), **Escritório** (reduzir
  animações, distância de interação, notificações e a lista de **atalhos do teclado**) e **Conta** (sair
  da conta, trocar de servidor, versão). No lugar do antigo "Áudio, vídeo e preferências" tudo junto.
- **Menus organizados:**
  - **Visualização** (ícone de grade): o layout dos vídeos (só a faixa, destaque, lado a lado, mosaico)
    e as chaves da **Visualização Simplificada** e do **mini-mapa**, no mesmo lugar.
  - **Modo Mini** ganhou um botão próprio na barra.
  - **Mais opções** separado em "Você" (avatar, minha mesa, ir para a minha mesa, liderar),
    **Configurações**, "Administração" (Mapmaker, Painel do ADM) e **Sair do escritório** em vermelho.
  - Todos os menus fecham ao clicar fora ou apertar **Esc**.
- **Atalhos novos:** **⌘/Ctrl + D** liga e desliga o microfone e **⌘/Ctrl + E** a câmera (como no Google
  Meet). Com ⌘/Ctrl apertado as letras W A S D não andam mais com o boneco.
- **O resto combinando:** o cartão com o seu boneco e status (a bolinha do status fica no boneco), o
  menu de status, o chat (botão de enviar com ícone), a lista de participantes (boneco de cada pessoa e
  ações ao passar o mouse), o rádio, o palco dos vídeos (layout, tela cheia e fechar só com ícones), os
  avisos em cima da barra, as janelas (fechar com ícone de traço), os avisos do canto e o Modo Mini.
  Os últimos emojis coloridos que sobravam (sinal de internet, suspensão, paleta…) viraram ícones de
  traço também no Painel do ADM.
- **Janela estreita:** abaixo de 1024 px o cartão de status mostra só o boneco, para a barra caber.

### Desempenho

- **Nada de animação em segundo plano:** com a janela escondida ou minimizada, a aba em segundo plano
  ou no **Modo Mini**, todas as animações da interface param (o app desktop continua desenhando a
  janela escondida para a call não cair, então isso agora é desligado de propósito). O mapa já parava;
  o mini-mapa também não redesenha com a aba escondida.
- **Menos trabalho por segundo:** a barra de baixo, o seu cartão e os vídeos deixaram de ser
  redesenhados toda vez que alguém anda pelo mapa (só mudam quando o que mostram muda). O medidor do
  microfone só lê o volume com a aba Áudio aberta. Nenhum efeito de desfoque (pesado para a placa de
  vídeo) foi usado. A lista de dispositivos só é lida quando o menu abre.

### Antes de atualizar

- **Servidor:** o botão **Atualizar servidor** já traz tudo (só mudou a interface).
- **Apps:** nada a instalar. O app do Mac e do Windows abre a página do servidor, então a interface
  nova vale para todos assim que o servidor for atualizado.

## 1.11.0 — 01/12/2026 — Quedas nas calls corrigidas e nova área "Conexão e quedas" no Painel do ADM

- **Uma piscada na internet não derruba mais a call.** Antes, quando a conexão com o escritório caía por um
  instante, o servidor tirava a pessoa na hora: o avatar sumia, ela saía da call e o app recarregava o
  escritório do zero (2 a 15 s fora). Agora o servidor segura a pessoa no escritório **e na call** por até
  30 s, e o app volta sozinho para a mesma sessão. Aparece só um aviso discreto ("Conexão instável —
  reconectando… Você continua no escritório e na call") e, para os outros, "📶 reconectando" ao lado do nome.
  Se não voltar em 30 s, sai como antes e o tempo fora fica registrado.
- **Nova seção "Conexão e quedas" no Painel do ADM** (📶):
  - **Servidor agora:** CPU da VPS, **CPU roubada** pela Contabo, memória, atraso do app, LiveKit, banco e
    quantas pessoas estão online e em call (medido a cada 30 s).
  - **Diagnóstico automático:** servidor que caiu ou reiniciou (e por quê: atualização, erro, falta de
    memória ou VPS reiniciada), quedas coletivas, CPU no limite, uma pessoa que cai muito mais que as outras,
    rede sem UDP, áudio picotado, computador no limite, escritório aberto em dois lugares.
  - **Gráficos:** quedas por hora (ou por dia) por tipo; saúde da VPS no tempo.
  - **Por pessoa:** quedas, quantas voltaram sozinhas, tempo fora, ping, perda, picote, % de call ruim,
    UDP/TCP/relay e app.
  - **Registro:** data, hora, pessoa, o que aconteceu, motivo e duração, com filtros e **Exportar CSV**.
    Guarda 30 dias.
- **Telemetria no app:** o app mede a call a cada 30 s (ping, perda, oscilação, áudio remendado, UDP/TCP,
  o que limitou o vídeo) e avisa quando o áudio e vídeo reconecta ou cai, quando o computador fica sem
  internet e quando o microfone ou a câmera dão erro. O que acontece sem internet fica guardado e é enviado
  na volta. Nada do conteúdo da conversa é medido.
- **Abrir o escritório em dois lugares** (app e navegador) continua derrubando a sessão anterior, mas agora
  fica registrado e aparece no diagnóstico.
- **Prioridade de CPU para as calls** (`docker-compose.yml`): o LiveKit vem antes de tudo, depois o app; a
  transcrição e a gravação cedem a vez quando a VPS aperta.
- **TURN opcional pela porta 443** para redes que bloqueiam UDP — desligado por padrão; passo a passo em
  `docs/CONEXAO.md`.

### Antes de atualizar

- **Servidor:** o botão **Atualizar servidor** já traz a reconexão de 30 s e o painel novo (as tabelas são
  criadas sozinhas). A prioridade de CPU e o TURN ficam no `docker-compose.yml`: para aplicar, rode uma vez
  `cd /opt/office-imp && ./update.sh` na VPS, fora do horário (as calls caem por alguns segundos).
- **Apps:** nada a instalar. O app do Mac e do Windows abre a página do servidor, então a reconexão sem
  sair da call e a medição da call valem para todos assim que o servidor for atualizado (quem estiver com o
  app aberto recebe na próxima vez que ele recarregar).

## 1.10.0 — 27/11/2026 — Tampa fechada e suspensão tiram o avatar do escritório; estatísticas novas por pessoa

- **Fechou a tampa ou o computador dormiu: o avatar sai do escritório na hora.** No app do Mac e do
  Windows, quando o notebook fecha a tampa, o computador entra em suspensão (por inatividade ou pelo
  menu) ou é desligado, o app avisa o motivo ao servidor e sai do escritório: o avatar some do mapa
  para todos, a call é encerrada e o painel **para de contar o tempo** naquele minuto. Ao abrir a
  tampa (o computador acordar), a pessoa entra de novo sozinha, na própria mesa.
- **O motivo de cada saída fica registrado.** No Painel do ADM, cada entrada e saída aparece com o
  horário e o motivo: "Fechou a tampa do notebook", "Computador entrou em suspensão por inatividade",
  "Computador foi suspenso (menu ou botão de energia)", "Computador desligado ou reiniciado", "Saiu do
  escritório (botão Sair)", "Fechou o app ou a aba", "Perdeu a conexão com a internet", e a volta
  ("Voltou: o computador acordou"). No Mac a tampa é lida pelo sensor do próprio Mac; no Windows, num
  notebook, dormir logo depois de usado conta como tampa fechada (o Windows não informa a tampa aos
  apps). Se a internet cair antes de o aviso chegar, ele vai na volta e a saída é corrigida para o
  minuto certo. No navegador, a suspensão é percebida quando o computador acorda.
- **Novo tempo "Inativo".** No app do Mac e do Windows, 5 minutos sem mexer no mouse nem no teclado
  (fora de call) passam a contar como inativo. O status não muda (o "Ausente" continua só manual).
- **Estatísticas da pessoa refeitas.** Clique em uma pessoa no Painel em tempo real:
  - **Dia (hora a hora):** gráfico de barras com os minutos de cada hora divididos em Disponível, Em
    call, Ocupado, Inativo, Não incomodar e Ausente; linha do tempo do dia com as entradas (▶) e as
    saídas (💻 tampa, 💤 suspensão…); lista de entradas e saídas com o motivo e quanto tempo ficou
    fora; calls do dia.
  - **Semana (segunda a domingo):** horas por dia empilhadas por categoria, média trabalhada e
    quantas saídas por tampa/suspensão houve em cada dia; tabela com entrada, saída, logado,
    trabalhado e cada categoria; clicar num dia abre ele hora a hora.
  - **Filtro:** ligue e desligue cada categoria (ou use **Só trabalho** e **Só parado**); os gráficos e
    a tabela mostram só o que está selecionado, com o total no canto. Setas ‹ › andam um dia ou uma
    semana.
  - Números no topo: logado, trabalhado, em call, inativo, não incomodar, ausente e saídas por
    tampa/suspensão.
- **Tabela do painel:** "Trabalhado" (online menos inativo e ausente), barra de como o tempo foi
  usado, colunas **Inativo** e **Tampa/susp.**, e "inativo" ao vivo na coluna Agora. O CSV ganhou as
  mesmas colunas.
- **Aviso de transparência atualizado** para citar os horários de entrada e saída com o motivo e o
  tempo inativo. Escritórios que já tinham editado o texto mantêm o deles (dá para ajustar em
  *Escritórios → Configurações*).

### Antes de atualizar

- **Servidor e apps.** Atualize o servidor (ele cria as colunas novas sozinho) e os apps do Mac e do
  Windows pelo botão de atualização. A saída ao fechar a tampa e o tempo inativo precisam do app na
  1.10.0; no navegador, só a suspensão percebida ao voltar. As saídas registradas antes desta versão
  aparecem como "Perdeu a conexão" ou "O servidor reiniciou", porque não tinham motivo.

## 1.9.0 — 17/11/2026 — Vídeos flutuando sobre o mapa e tela compartilhada sempre nítida

- **Sem fundo preto atrás dos vídeos.** No Destaque, no Lado a lado e no Mosaico, as câmeras e as
  telas compartilhadas agora flutuam direto sobre o mapa, sem o painel escuro em volta. O espaço entre
  os vídeos continua sendo o mapa (dá para clicar e andar). Os botões de layout, Tela cheia e Fechar
  ficam numa pequena barra no canto.
- **Tela compartilhada sem faixas pretas.** O quadro da tela segue a proporção real dela (a tela de um
  Mac é 16:10, não 16:9), então a imagem ocupa o quadro inteiro.
- **Tela compartilhada sempre nítida.** Antes, junto com a tela ia uma cópia com metade da resolução
  (540p), e quem estava com a internet apertada ou via a tela pequena recebia essa cópia — por isso ela
  pixelava. Agora a tela vai numa resolução só, a cheia (codificador VP9 com modo próprio para tela): se
  a internet de alguém apertar, a tela fica com menos quadros por segundo, mas não perde nitidez. A tela
  também tem prioridade sobre a câmera na internet de quem compartilha.
- **Qualidade da tela: Full HD (1080p) ou 2K (1440p).** Em Configurações → Áudio, vídeo e preferências.
  Dá para escolher também o que priorizar: **Nitidez** (texto, planilhas, código — o padrão) ou
  **Movimento** (vídeos). Trocar durante o compartilhamento já vale na hora, sem escolher a tela de novo.

### Antes de atualizar

- **Só o app.** Nada muda no servidor. Atualize o app do Mac e do Windows pelo botão de atualização (no
  navegador, recarregar a página). Quem compartilha e quem assiste precisam estar na 1.9.0 para a tela
  sair nítida; o 2K pede uma internet de envio mais forte de quem compartilha.

## 1.8.0 — 17/11/2026 — Layout dos vídeos como no Google Meet

- **Escolha como os vídeos aparecem.** Novo botão **Layout dos vídeos** (ícone de quatro quadrados) na
  barra de baixo, com quatro opções:
  - **Só a faixa:** os vídeos pequenos em cima do mapa, como antes (clicar num vídeo amplia ele);
  - **Destaque:** um vídeo grande e os outros pequenos na faixa — fica grande quem você clicar, ou,
    sem escolha, quem está compartilhando a tela ou falando;
  - **Lado a lado:** dois vídeos grandes, do mesmo tamanho, e os outros pequenos. Clicar num vídeo da
    faixa coloca ele no lugar do que está há mais tempo em destaque;
  - **Mosaico:** todos os vídeos do mesmo tamanho, no maior tamanho que cabe na tela.
- **Troca rápida no próprio palco.** Com o Destaque, o Lado a lado ou o Mosaico abertos, os três
  ícones no canto do palco trocam o layout na hora; **Tela cheia** e **Fechar** (volta para o mapa)
  continuam lá. No Mosaico ou no Lado a lado, clicar num vídeo abre ele em Destaque.
- **A escolha fica salva** neste computador e vale nas próximas conversas. Quando ninguém está
  conectado com você, o palco some sozinho e o mapa fica livre; ele volta quando alguém chega perto.
- **Também na Visualização Simplificada** (só as pessoas): Mosaico continua o padrão, e dá para usar
  Destaque ou Lado a lado.
- Os vídeos grandes recebem automaticamente a qualidade maior (o app já ajusta a resolução ao tamanho
  do quadro), e os pequenos continuam leves.

### Antes de atualizar

- **Só o app.** Nada muda no servidor: basta atualizar o app do Mac e do Windows pelo botão de
  atualização (no navegador, recarregar a página).

## 1.7.0 — 16/11/2026 — Filtro de voz sempre ligado: só a sua voz vai para a call

- **O som do computador não vaza mais no microfone.** O microfone agora cancela tudo o que o
  computador toca — a própria call, música no Spotify, vídeo do YouTube ou do Instagram em outra aba
  ou em outro app —, usando como referência o som que sai do sistema (cancelamento de eco "all").
  Antes só era cancelado o som tocado pelo próprio app. Vale no app desktop (Mac e Windows) e no Chrome
  ou Edge atualizados. No Mac, na primeira vez, o sistema pede a permissão **"Gravação de áudio do
  sistema"**: ela é usada só para tirar esse som do seu microfone (nada é gravado nem enviado).
- **Filtro de voz sempre ligado.** O botão para desligar o filtro saiu das configurações: o corte de
  graves, a rede neural (tira música e vídeo do celular, TV, rua, teclado, latido) e o portão de voz
  (só passa quem está perto do microfone) ficam sempre ativos, para todos. Continua dando para escolher
  a intensidade (Leve, Normal ou Forte). Quem tinha desligado o filtro passa a ter ele ligado.
- **Microfone sem ganho automático para todos.** O ganho automático aumentava o microfone quando a
  pessoa se afastava e trazia o barulho de fundo junto; agora fica sempre desligado.
- **App desktop no Electron 41** (Chromium 146), necessário para o cancelamento do som do computador.

### Antes de atualizar

- **Servidor e apps.** Atualize o servidor pelo botão de sempre e os apps do Mac e do Windows pelo botão
  de atualização do app. No Mac, aceite o pedido de "Gravação de áudio do sistema" quando aparecer (se
  negar, o filtro de voz continua, mas o som de outros apps pode vazar; dá para liberar depois em
  Ajustes do Sistema → Privacidade e Segurança → Gravação de Tela e Áudio do Sistema).

## 1.6.1 — 16/11/2026 — Entrada na mesa do sócio e ponto do Dock no Modo Mini

- **Entrar na própria mesa, também na Sala do Sócio.** Quem tem a mesa dentro de uma sala privada
  (como as mesas da Sala do Sócio) agora aparece sentado nela ao entrar. Antes, a regra que evita
  aparecer dentro de salas privadas mandava essas pessoas para a área de entrada. Quem não tem mesa
  continua aparecendo na área de entrada; se a sala da mesa estiver cheia, também.
- **Mac: o ponto do app continua no Dock no Modo Mini.** Ao abrir o Modo Mini, o macOS tirava o ponto
  embaixo do ícone no Dock (o app parecia fechado, mas continuava aberto). Agora o app segue como app
  normal, com o ponto aceso, e o Modo Mini continua por cima de apps em tela cheia.

### Antes de atualizar

- **Servidor e app do Mac.** Atualize o servidor pelo botão de sempre (entrada na mesa) e o app do Mac
  pelo botão de atualização do app (ponto do Dock). O Windows não muda.

## 1.6.0 — 16/11/2026 — Ausente manual e app mais leve

- **"Ausente" só manual.** O app não marca mais ninguém como ausente sozinho (antes, 10 minutos sem
  mexer na janela do escritório deixavam a pessoa "Ausente", inclusive no Modo Mini e com a câmera
  ligada, e escolher outro status não tirava). Agora "Ausente" é uma opção do menu de status (na barra,
  no Modo Mini, no menu Status e na caixinha da barra de menus do app desktop) e fica até a pessoa
  escolher outro status — por exemplo com ⌘/Ctrl + O. A opção "Ausente depois de (minutos)" saiu das
  configurações do escritório.
- **Mapa desenhado só quando muda.** Parado, o mapa é desenhado 10 vezes por segundo em vez de 60 (as
  animações das plantas, nuvens e relógios andam a cada 100 ms, então a tela fica idêntica). Volta para
  60 na hora em que alguém anda, ao dar zoom ou ao mexer no teclado/mouse; com o foco em outro app,
  fica em 5 parado e 30 com movimento. Na medição da cena parada, o processamento caiu cerca de 80%.
- **Modo Mini sem o escritório por trás.** No Modo Mini (e no modo simplificado) o mapa para de ser
  desenhado por completo. No app desktop, os vídeos e o mini-mapa da janela escondida também param: as
  câmeras ficam só na janelinha do Modo Mini.
- **Câmera no chip de vídeo.** A câmera passa a usar H.264, que no Mac (e na maioria dos PCs com
  Windows) é codificado e decodificado pelo chip de vídeo, e não mais pelo processador (VP8). A câmera
  também passa a 24 quadros por segundo (antes 30).
- **Filtro de voz pausado com o microfone desligado.** A redução de ruído (rede neural) seguia
  processando o silêncio do microfone mudo o tempo todo; agora ela para e volta junto com o microfone.
- **Modo Mini mais leve para a placa de vídeo.** Sem efeito de desfoque por cima dos vídeos e dos
  controles do Modo Mini (o desfoque era recalculado a cada quadro do vídeo).

### Antes de atualizar

- **Atualize o servidor e os apps (Mac e Windows)** pelos botões de sempre. A opção "Ausente" no menu
  Status e na caixinha da barra de menus precisa do app desktop novo; no app antigo, ela aparece no menu
  de status dentro do escritório e no Modo Mini.

## 1.5.2 — 16/11/2026 — Painel do ADM sem sair do escritório

- **Painel do ADM dentro do escritório.** Em "⋯ Mais opções → Painel do ADM", o painel abre por cima
  do mapa, sem sair do escritório: a pessoa continua conectada, conversando, ouvindo e compartilhando
  a tela. A fileira de câmeras (em cima) e a barra de microfone, câmera e tela (embaixo) continuam à
  vista, e o chat e a lista de pessoas abrem por cima do painel. Todas as seções funcionam ali
  (painel em tempo real, escritórios, pessoas, convites, notas, configurações, atualizações e
  auditoria). "← Voltar ao escritório" (ou Esc) fecha o painel e volta ao mapa, sem reconectar.
- **Setas não andam com o boneco** enquanto o painel está aberto (servem para rolar o painel).
- **Atalhos do painel continuam funcionando:** "Abrir no Mapmaker" fecha o painel e abre o Mapmaker
  no escritório atual; "Entrar no escritório" em outro escritório troca de escritório normalmente.
- O endereço `/admin` continua existindo para abrir o painel fora do escritório (pela tela inicial).

### Antes de atualizar

- **Nada manual.** Atualize o servidor pelo botão de sempre (a mudança é só da parte web; os apps de
  Mac e Windows recebem tudo pelo servidor).

## 1.5.1 — 16/11/2026 — Modo Mini menor e entrada na própria mesa

- **Câmeras desligadas, Modo Mini pequeno.** Em conversa, se ninguém estiver com a câmera ligada nem
  compartilhando a tela, o Modo Mini fica em ícones pequenos (um por pessoa, até 4, e "+N" para o
  resto), em vez dos quadros grandes. Cada ícone mostra o boneco, o primeiro nome, o microfone
  desligado e a bolinha do status; a borda fica verde em quem está falando. Quando alguém liga a
  câmera ou a tela, voltam os quadros grandes.
- **Câmeras do tamanho de ícones.** Diminuindo o Modo Mini pelas bordas, os quadros das câmeras
  viram ícones (com o vídeo dentro) para ocupar pouco da tela; aumentando, voltam os quadros. A troca
  não dá salto de tamanho e o tamanho escolhido fica guardado.
- **Cantos marcados em amarelo.** Com o mouse em cima, uma linha amarela curva aparece em cada canto
  do Modo Mini, mostrando onde clicar e arrastar para aumentar ou diminuir (só nos cantos, não no
  contorno todo).
- **Barra das câmeras estreita.** Com os quadros diminuídos pelas bordas, a barra mostra só a bolinha
  do status (antes o nome do status aparecia cortado).
- **Entrar na própria mesa.** Ao entrar no escritório, quem tem mesa aparece sentado nela, virado
  para a mesa. Quem não tem mesa aparece na área de entrada (antes voltava para o último lugar onde
  estava).

### Antes de atualizar

- **Nada manual.** Atualize o servidor pelo botão de sempre (as mudanças são da parte web e do
  servidor; os apps de Mac e Windows recebem tudo pelo servidor).

## 1.5.0 — 16/11/2026 — Modo Mini em ícone

- **Sozinho, o Modo Mini vira um ícone.** Sem ninguém na conversa, o Modo Mini fica do tamanho de um
  ícone, como no Gather: o seu boneco (ou a sua câmera, se estiver ligada), a bolinha do status e
  quantas outras pessoas estão online no escritório. Quando alguém entra na conversa, voltam as
  câmeras; quando a conversa acaba, volta o ícone.
- **Controles ao passar o mouse.** Aparecem a moldura e três botões: configurações (status, microfone,
  câmera, voltar ao escritório e **Fechar o Modo Mini**), arrastar e expandir. Clicar no ícone também
  volta para o escritório. "Fechar" some com o Modo Mini sem trazer o escritório para a frente (no
  Windows a janela fica minimizada na barra de tarefas; no Mac, no Dock).
- **Arrastar para qualquer canto.** Pela alça do meio, o Modo Mini vai para qualquer lugar de qualquer
  tela e abre no mesmo lugar da próxima vez.
- **Aumentar e diminuir pelas bordas.** Com o mouse em cima, puxe qualquer borda ou canto: o ícone vai
  de 56 a 220 px e as câmeras de 220 a 480 px de largura. O canto oposto fica parado e o tamanho fica
  guardado.
- **"Não incomodar" esconde o Modo Mini.** No app desktop ele some na hora e volta sozinho quando o
  status muda; o Modo Mini automático não entra em "Não incomodar". No navegador, o Modo Mini acaba.
- **Correção.** A janela do Modo Mini no app desktop agora acompanha o tamanho do conteúdo sempre
  (antes o tamanho só era enviado ao abrir, e a janela não crescia quando alguém entrava na conversa).

### Antes de atualizar

- **Nada manual.** Atualize o servidor e os apps (Mac e Windows) pelos botões de sempre. O arrastar
  suave e o "Fechar" sem trazer o escritório precisam do app desktop novo; com o app antigo, o
  arraste usa a alça do sistema e "Fechar" volta para o escritório.

## 1.4.0 — 16/11/2026 — Controles de áudio e vídeo por pessoa

- **Botão "⋯" em cada vídeo e em cada tela compartilhada.** Passe o mouse no quadro de outra pessoa
  (ou clique com o botão direito) para abrir os controles dela. Na tela ampliada, o botão "Áudio e
  vídeo" fica ao lado de "Tela cheia".
- **Só para você:** barra de volume da voz de cada pessoa (0 a 100%, por cima da queda de volume pela
  distância), silenciar a pessoa só para você, e ocultar o vídeo dela só para você (o vídeo deixa de
  ser baixado, o áudio continua). Na tela compartilhada: volume e silenciar o áudio da tela, e ocultar
  a tela. Volume e silenciar ficam guardados por pessoa no seu computador; ocultar vale até sair do
  escritório. Quadro oculto mostra "Vídeo oculto para você" — um clique mostra de novo.
- **Para todos na conversa:** qualquer pessoa desliga o microfone, a câmera ou o compartilhamento de
  tela de quem está conversando com ela (mesma área privada, mesma mesa ou dentro do raio). O corte é
  feito no servidor de áudio e vídeo, então vale para a sala inteira. Só a própria pessoa religa, e ela
  recebe um aviso com o nome de quem desligou. Quem só está ouvindo o palco (Spotlight) não desliga o
  palco.
- **Auditoria.** Cada "desligar para todos" fica registrado em Administração → Auditoria (quem, de
  quem e o quê).

### Antes de atualizar

- **Nada manual.** Atualize o servidor e os apps pelos botões de sempre.

## 1.3.0 — 16/11/2026 — Áreas das mesas no Mapmaker, mesa do funcionário e auditoria

- **Áreas das mesas no Mapmaker.** A aba "Áreas" agora lista, em "Áreas das mesas", a área de
  conversa de cada mesa de trabalho. Dá para renomear ("Mesa do João"), mudar a capacidade, marcar
  "somente equipe" ou "sala de reunião", aumentar ou diminuir com "Marcar área" (arraste; com Alt,
  diminui), voltar ao padrão 2×2 ou tirar a área da mesa. A configuração fica gravada na mesa e anda
  junto quando a mesa muda de lugar. A validação recusa área de mesa por cima de outra área privada.
- **Mesa do funcionário: modelo, cadeira e tapete.** Em Minha mesa → Decorar, além de cor e setup,
  cada pessoa escolhe o modelo da mesa (entre os do mesmo tamanho), a cadeira (tipo e cor) e um
  tapete debaixo da mesa (cor, ou sem). Vale só enquanto a mesa for dela e não muda o mapa publicado
  nem a passagem.
- **Funcionário mexe só na própria mesa e no avatar.** O servidor já recusava qualquer mudança fora
  da mesa; agora as mesas da sala dos sócios só podem ser pegas por Dono e Admin, e o pôster da mesa
  só aceita imagem enviada ao próprio servidor (link externo vazaria o IP de quem olha).
- **Performance.** O servidor entrega o app já comprimido (brotli/gzip gerados no build): o código
  do escritório cai de 2,3 MB para 0,47 MB na rede, sem depender do proxy da VPS comprimir. Os
  arquivos com hash ficam no cache do navegador e do app por 1 ano. No app desktop, o mapa para de
  ser redesenhado com a janela escondida, minimizada ou no Modo Mini (antes seguia a 60 quadros por
  segundo sem ninguém ver).
- **Segurança.** Limite de mensagens por pessoa no tempo real (chat, recados, decoração, quadro…);
  o IP usado no limite de login só vem de proxies da própria máquina ou da rede privada
  (`TRUST_PROXY`); teto de tentativas de login por usuário somando todos os IPs; token do
  atualizador comparado em tempo constante; dependências atualizadas (nodemailer 10, @fastify/static
  10, drizzle-orm 0.45, zod 4) — o `pnpm audit` passou de 45 alertas (18 altos) para só o nanoid
  antigo dentro do Colyseus, que não é explorável aqui. Relatório completo em
  [docs/AUDITORIA-1.3.0.md](docs/AUDITORIA-1.3.0.md).

### Antes de atualizar

- **Nada manual.** Mapas, mesas e personalizações salvas continuam valendo. A variável nova
  `TRUST_PROXY` é opcional: vazia, o app confia no proxy da própria VPS (nginx no host ou
  Traefik/Caddy em Docker), que é o caso da instalação atual.
- **App desktop:** a pausa do mapa com a janela escondida chega com a atualização automática do app.

## 1.2.2 — 15/11/2026 — Compartilhar a tela no Modo Mini

- **Botão de compartilhar a tela no Modo Mini.** A barrinha da janela flutuante ganhou o botão de
  tela, ao lado do microfone e da câmera: dá para começar e parar de compartilhar sem voltar para o
  escritório. A janela mini ficou um pouco mais larga para caber tudo com o status visível.
- **Seletor de tela visível no Modo Mini (app desktop).** Com a janela principal escondida, o seletor
  de tela/janela agora abre solto e por cima de tudo, em vez de ficar preso à janela invisível.

## 1.2.1 — 15/11/2026 — Clique só na janela aberta

- **O clique não atravessa mais os painéis.** Clicar no editor de avatar, num modal ou em qualquer
  painel por cima do mapa selecionava também o que estava por baixo (quadro, objeto, o personagem de
  outra pessoa) ou marcava o destino da caminhada. Agora o clique vale só para a janela que está à
  vista; o mapa só recebe o clique feito diretamente nele.

## 1.2.0 — 15/11/2026 — Paredes altas

As paredes eram finas demais para o tamanho do boneco: o personagem ficava maior que a porta e os
objetos encostados na parede passavam por cima dela. Agora paredes, portas e janelas têm a escala
do avatar.

![Antes e depois](docs/paredes-altas/antes-depois.png)

- **Paredes de 2 blocos de altura.** A face da parede (a parte de frente) ocupa 2 fileiras: o boneco
  tem cerca de 3/4 da altura da parede, e geladeira, estante, quadro branco e TV ficam encostados
  nela em vez de passar por cima. Os cantos e os trechos verticais continuam como topo de parede.
- **Portas de 2 blocos.** O vão da porta atravessa a parede inteira, com verga por cima no
  acabamento da parede; o boneco passa por ela com folga. Fechada, a porta bloqueia o vão todo; dá
  para abrir e fechar dos dois lados (X perto dela).
- **Janelas altas**, com mais céu na vista, travessa e peitoril. Todos os acabamentos (ardósia,
  escura, lisa, tijolo, madeira e vidro) foram adaptados.
- **Árvores maiores** no exterior, na escala do prédio (2 a 3 vezes a altura de uma pessoa).
- Ao entrar numa sala privada, o recorte claro pega a parede alta inteira.

### Antes de atualizar

- **Mapas salvos:** nenhum passo manual. Ao carregar, o servidor atualiza o mapa sozinho: cada
  parede com face ganha uma fileira, e tudo o que fica abaixo dela desce junto (mesas, áreas,
  spawns, portas). Por isso o mapa fica algumas fileiras mais alto. Objetos de parede (relógio,
  split, neon…) ficam na fileira de cima da face. A versão atualizada passa a ser a salva na
  próxima publicação pelo Mapmaker. A ala nova de uma expansão já sai com paredes altas.
- **Posições salvas:** quem estava numa posição que virou parede volta para a entrada.
- **Mapmaker:** uma parede desenhada com 1 fileira continua aparecendo fina (como antes). Para a
  parede alta, desenhe 2 fileiras.

## 1.1.0 — 14/11/2026 — Visual v2

A arte do cenário e dos objetos foi refeita com mais detalhe, mais objetos e mais variações, e o
avatar ganhou mais opções. A mudança é **só estética**: grade, colisão, áreas, mesas, permissões e
tempo real continuam como eram, e mapas e avatares já salvos continuam válidos.

![Antes e depois](docs/visual-v2/prints/antes-depois.png)

### Antes de atualizar

- **Banco de dados:** esta versão inclui a migração `0001_desk_look.sql` (uma coluna nova,
  `desks.look`). Ela é **aplicada sozinha quando o servidor inicia**; não há nada a rodar à mão.
  A atualização pelo painel (Painel do ADM → Atualizações → **Atualizar servidor**) já faz o backup
  do banco antes.
- **Clientes antigos:** quem estiver com o app ou a aba numa versão anterior continua entrando
  normalmente, mas vê os avatares sem os acessórios novos e as mesas sem a cor e o setup escolhidos
  pelos ocupantes, até atualizar. Depois de atualizar o servidor, use **Atualizar todos agora**.
- **Mapas e avatares salvos:** nenhum passo manual. Os escritórios existentes abrem com a arte nova
  nos mesmos lugares, e um avatar já salvo é desenhado pixel a pixel como antes.

### Cenário

- Pisos, paredes e todos os objetos redesenhados em 32 px com traço de 1 px e contorno.
- **Pisos novos:** porcelanato, cimento queimado, espinha de peixe, carpete com padrão e grama
  sintética (15 no total). **Paredes novas:** lisa clara, tijolo aparente, painel de madeira e
  divisória de vidro (7 no total). Janelas com vista para fora.
- **Exterior:** grama, árvores, arbustos, flores e pedras em volta do escritório. A câmera agora
  anda alguns blocos além da borda do mapa para mostrar o lado de fora (colisão e movimento não
  mudam).
- **Dia e noite** pelo horário do fuso do escritório: amanhecer, dia, entardecer e noite, com
  estrelas e lua à noite.
- Os escritórios novos criados pelo assistente já saem com os pisos novos, plantas variadas, setups
  variados nas mesas e uma cor de cadeira por sala. Os escritórios existentes não são alterados.

### Objetos

- **Mesas de trabalho:** reta, de 3 blocos, em L, standing desk, de vidro, de madeira escura, gamer
  e bancada compartilhada.
- **Cadeiras e assentos:** de escritório, gamer, executiva de couro, banqueta, poltrona e pufe.
- **Setup da mesa** (o que fica em cima): monitor, PC gamer com ultrawide, dois monitores, notebook
  prata, all-in-one, notebook e vazio.
- **Objetos de mesa:** teclado mecânico, mousepad, mouse, caneca, garrafa, fone, luminária,
  porta-retrato, post-its, livros, troféu, suculenta e cacto.
- **Extras:** cafeteira expresso, microfone de podcast, ring light, impressora, máquina de snacks,
  aquário, quadro de cortiça, relógio de parede com a hora do escritório, letreiro neon com texto
  editável e ar-condicionado split.
- **Plantas:** costela-de-adão, espada-de-são-jorge, mandacaru, suculentas, palmeira, vaso alto,
  samambaia pendurada e jardim vertical.
- O restante do catálogo (sofá, estante, armário, copa, tapetes, porta, portal, quadro branco, TV,
  quiosque, fliperama, pôster, placa, mesas de reunião e balcão) foi redesenhado no mesmo estilo.

### Cores e mesa de cada pessoa

- Cada objeto aparece **uma vez** na paleta; a **aba "Cor"** (Mapmaker e Build Tool) mostra as
  variantes dele. Nas mesas, a mesma aba tem o **Setup**.
- Cada pessoa escolhe a **cor e o setup da própria mesa** em ⋯ → Minha mesa → Decorar, sem alterar
  o mapa publicado. **"Deixar o posto"** (antes "Liberar esta mesa") devolve a mesa ao padrão.
- Objetos de parede (cortiça, relógio, neon, split, samambaia e jardim vertical) só podem ser
  colocados na face de uma parede.

### Avatar

- O boneco continua o mesmo (formato, tamanho e animação). Novas opções: **acessórios com seleção
  múltipla** (3 óculos, boné, chapéu, fones, headset gamer, gravata, relógio, brinco e crachá
  Impera), **16 cores por peça**, 15 cabelos, barba e bigode, tipo de roupa de cima e de baixo,
  estampa e calçado. Editor novo, com abas e prévia nas 4 direções.

### Animações de contexto

- Telas dos monitores, RGB do PC gamer e do teclado, vapor do café, peixes do aquário, ponteiros do
  relógio, neon, plantas perto do split, árvores e nuvens na vista das janelas. São trocas de
  quadros prontos, pausadas fora da tela e com a aba oculta.
- Opção **"Reduzir animações do cenário"** nas configurações (por padrão segue a preferência de
  movimento reduzido do sistema).

### Correções desta versão

- Zoom com a roda do mouse: um passo dado durante a transição não é mais ignorado.
- Gravata com a cor igual à da roupa não some mais (ela escurece ou clareia um tom).
- Escritório pequeno em tela grande: as árvores cobrem toda a área visível, em vez de sobrar só grama.

Detalhes técnicos, guias por fase e problemas conhecidos: [docs/visual-v2/PROGRESS.md](docs/visual-v2/PROGRESS.md).

## 1.0.0 a 1.0.8

Primeiras versões: escritório virtual com vídeo por proximidade, Mapmaker, Build Tool, painel do
ADM, notas de reunião, rádio, agenda e apps de desktop. O histórico está nas notas de cada
[release](https://github.com/marcelolucas11/office-imp/releases).
