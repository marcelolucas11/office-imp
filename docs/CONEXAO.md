# Conexão, quedas e telemetria

Desde a versão **1.11.0** o office-imp registra cada queda e mede a saúde do servidor e a qualidade da call
de cada pessoa. Tudo aparece em **Painel do ADM → Conexão e quedas** e fica guardado por 30 dias.

## O que causava as quedas (até a 1.10.0)

1. **Uma piscada na internet derrubava a call inteira.** Quando a conexão do escritório (WebSocket) caía,
   mesmo por 1 s, o servidor tirava a pessoa na hora: o avatar sumia para todos, ela saía da sala de vídeo e o
   app desmontava a tela e reconectava do zero (2 a 15 s). **Corrigido:** o servidor segura a pessoa no
   escritório e na call por até 45 s; o app volta para a mesma sessão sozinho, com um aviso discreto
   ("Conexão instável — reconectando…"). Os outros veem "📶 reconectando" ao lado do nome.
2. **Abrir em dois lugares** (app + navegador, ou duas abas) derruba a sessão anterior. Agora fica
   registrado ("Abriu o escritório em outro lugar") e aparece no diagnóstico.
3. **CPU disputada.** O LiveKit (áudio e vídeo), o Whisper (transcrição), o Egress e o CRM dividem a mesma
   VPS. Sem prioridade, uma transcrição longa deixava o áudio picotado. **Corrigido no
   `docker-compose.yml`:** o LiveKit tem prioridade máxima de CPU (`cpu_shares`), depois o app; Whisper e
   Egress cedem a vez.
4. **Rede sem UDP.** Quem está numa rede que bloqueia UDP fica com o áudio por TCP, que trava a cada
   perda de pacote. O painel mostra quem está assim; a solução é o TURN pela porta 443 (abaixo).

## O que o painel mostra

| Parte | O que é |
|---|---|
| **Servidor agora** | Versão, CPU da VPS, **CPU roubada** (a parte que a Contabo não entregou por causa de outras VMs na mesma máquina física), memória, atraso do app, LiveKit, banco e quantas pessoas estão online e em call. Medido a cada 30 s. |
| **O que parece estar causando as quedas** | Diagnóstico automático: servidor que caiu ou reiniciou, quedas coletivas (3+ pessoas no mesmo minuto = problema na VPS), CPU roubada/no limite, memória, uma pessoa que cai muito mais que as outras (internet dela), rede sem UDP, áudio picotado, computador no limite, sessão aberta em dois lugares. |
| **Resumo** | Quedas e pessoas afetadas, % que voltou sozinha sem sair da call, tempo médio fora, quedas do áudio e vídeo, incidentes do servidor, perda e ping médios. |
| **Quedas ao longo do tempo** | Por hora (até 3 dias) ou por dia, separadas em conexão do escritório, áudio e vídeo, internet da pessoa e servidor. |
| **Saúde da VPS** | CPU, CPU roubada e memória (%); atraso do app e tempo de resposta do LiveKit (ms). Faixas vermelhas = o LiveKit não respondeu. |
| **Por pessoa** | Quedas (escritório/áudio-vídeo/sem internet), quantas voltaram sozinhas, tempo fora, ping, perda ao receber e enviar, áudio picotado, % do tempo com call ruim, UDP/TCP/relay e app. Clique numa pessoa para filtrar o registro. |
| **Registro de eventos** | Data, hora, pessoa, o que aconteceu, motivo, duração e app. Filtros por tipo, gravidade e "só quedas"; **Exportar CSV** (o painel mostra os 1000 mais recentes; o CSV leva o período inteiro). |

### Eventos registrados

- **Servidor:** conexão do escritório caiu (com o código: "caiu sem aviso", "o servidor reiniciou"…),
  reconectou sozinho (quanto tempo levou), não voltou em 45 s, voltou entrando de novo, abriu em outro
  lugar, servidor iniciado/reiniciado (atualização)/caiu (erro no app, falta de memória ou VPS reiniciada,
  com quanto tempo ficou fora), atualização pedida, LiveKit/banco/Redis parou e voltou, VPS sobrecarregada
  (CPU ≥ 90% ou CPU roubada ≥ 20% por 1 min), **app do servidor engasgou** (pausas ≥ 200 ms por 1 min com a
  VPS folgada; o motivo provável vem junto: coleta de memória do Node, o próprio app ocupado, espera por
  disco, memória ou CPU do container) e pouca memória.
- **Computador dormiu** (tampa fechada, suspensão, desligou ou o app ficou parado e voltou sozinho): quando a
  pessoa volta, os avisos de queda daquele intervalo ("caiu sem aviso", "não voltou a tempo", "perdeu a
  conexão", "sem internet", "áudio e vídeo reconectando") viram um registro só, com quanto tempo durou. No
  Windows com Modern Standby o sistema nem sempre avisa o app antes de dormir; o app percebe pelo relógio
  parado ao acordar.
- **App de cada pessoa:** áudio e vídeo reconectando/voltaram/caíram (com o motivo do LiveKit), não
  conseguiu conectar, demorou para conectar, qualidade ruim na call (perda ≥ 5%, picote ≥ 5%, ping ≥ 400 ms
  ou oscilação ≥ 60 ms por 1 min) e quando voltou ao normal, rede sem UDP, computador sem internet e quando
  voltou, erro de microfone ou câmera. Eventos de quando a pessoa estava sem internet ficam guardados no
  computador e chegam quando a conexão volta.
- **Amostras a cada 30 s** (só durante call): ping, oscilação, perda ao receber e enviar, áudio remendado,
  banda de envio, UDP/TCP/relay, qualidade do LiveKit, o que limitou o vídeo (CPU ou internet) e o tipo de
  rede. Nada de conteúdo da conversa é medido.

## Aplicar as mudanças de infraestrutura

O botão **Atualizar servidor** troca só o app e o Whisper. A prioridade de CPU e o TURN estão no
`docker-compose.yml`, que só é renovado pelo script, uma vez, na VPS:

```bash
cd /opt/office-imp && ./update.sh
```

(As calls caem por alguns segundos enquanto o LiveKit reinicia; faça fora do horário.)

## TURN pela porta 443 (opcional)

Para redes que bloqueiam UDP (empresas, hotéis, algumas operadoras). O tráfego passa a parecer HTTPS comum.

1. **Cloudflare:** registro A `turn-office-impera` → IP da VPS, **somente DNS** (nuvem cinza).
2. **`/opt/office-imp/.env`:**
   ```
   TURN_ENABLED=true
   TURN_DOMAIN=turn-office-impera.imperaservices.com
   TURN_TLS_PUBLISH=172.17.0.1:5349
   TURN_UDP_PUBLISH=3478
   ```
   (`127.0.0.1:5349` se o Traefik roda fora do Docker.) Libere a porta **3478/udp** no firewall da VPS.
3. **Traefik do Easypanel:** no arquivo `office-imp.yaml`, acrescente o bloco `tcp:` que está comentado no
   fim de `infra/proxy/traefik.yml` (o Traefik termina o TLS e repassa para o LiveKit).
4. `./update.sh` para aplicar.

Depois, no painel, a coluna **Rede** de quem estava em "TCP" passa a mostrar "Relay (TURN)", com áudio estável.
