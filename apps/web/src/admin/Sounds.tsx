// SPDX-License-Identifier: AGPL-3.0-only
// Painel do ADM → Sons: o que toca no escritório, com que som e em que volume.
import { useEffect, useState } from 'react';
import { DEFAULT_SOUND_SETTINGS, SOUND_EVENTS, soundSettings, type OfficeSettings, type SoundEvent, type SoundRule, type SoundSettings, type SoundStyle } from '@office-imp/shared';
import { Badge, Button, Card, Range, Select, Toggle, cx } from '@office-imp/ui';
import { api } from '../lib/api';
import { t } from '../lib/i18n';
import { Emo } from '../lib/icons';
import { useSession } from '../lib/session';
import { STYLE_GROUP_IDS } from '../office/sound-styles';
import { previewSound } from '../office/sounds';
import { Loadable, OfficeSelect, Page, act, useLoad, useOfficeChoice } from './util';

type Item = { id: SoundEvent; label: () => string; hint: () => string };

/** Todos os eventos que podem tocar, por assunto (a ordem é a da tela). */
const GROUPS: { id: string; title: () => string; items: Item[] }[] = [
  {
    id: 'call',
    title: () => t('snd.gCall', 'Chamadas e conversa'),
    items: [
      { id: 'hand', label: () => t('snd.hand', 'Mão levantada'), hint: () => t('snd.handHint', 'Alguém na conversa com você levantou a mão (você também ouve quando levanta a sua).') },
      { id: 'handDown', label: () => t('snd.handDown', 'Mão baixada'), hint: () => t('snd.handDownHint', 'A mão levantada foi baixada.') },
      { id: 'join', label: () => t('snd.join', 'Alguém entrou na conversa'), hint: () => t('snd.joinHint', 'Uma pessoa chegou perto de você ou entrou na sua sala (ou você chegou numa conversa).') },
      { id: 'leave', label: () => t('snd.leave', 'Alguém saiu da conversa'), hint: () => t('snd.leaveHint', 'Uma pessoa se afastou ou saiu da sua sala.') },
      { id: 'screen', label: () => t('snd.screen', 'Compartilhamento de tela começou'), hint: () => t('snd.screenHint', 'Você ou alguém da conversa começou a compartilhar a tela.') },
      { id: 'screenStop', label: () => t('snd.screenStop', 'Compartilhamento de tela terminou'), hint: () => t('snd.screenStopHint', 'Você ou alguém da conversa parou de compartilhar a tela.') },
      { id: 'emote', label: () => t('snd.emote', 'Reação'), hint: () => t('snd.emoteHint', 'Alguém da conversa mandou uma reação (emoji).') },
      { id: 'muted', label: () => t('snd.muted', 'Desligaram o seu microfone, câmera ou tela'), hint: () => t('snd.mutedHint', 'Outra pessoa da conversa desligou para todos.') },
      { id: 'micToggle', label: () => t('snd.mic', 'Ligar/desligar o próprio microfone'), hint: () => t('snd.micHint', 'Ao clicar no microfone ou usar o atalho (⌘/Ctrl + D).') },
    ],
  },
  {
    id: 'you',
    title: () => t('snd.gYou', 'Avisos para você'),
    items: [
      { id: 'wave', label: () => t('snd.wave', 'Aceno recebido'), hint: () => t('snd.waveHint', 'Alguém acenou para você (abre o pop-up no meio da tela).') },
      { id: 'lead', label: () => t('snd.lead', 'Pedido para seguir'), hint: () => t('snd.leadHint', 'Alguém da conversa pediu para você segui-lo(a).') },
      { id: 'deskItem', label: () => t('snd.desk', 'Recado ou presente na sua mesa'), hint: () => t('snd.deskHint', 'Alguém deixou um recado ou presente na sua mesa.') },
    ],
  },
  {
    id: 'chat',
    title: () => t('snd.gChat', 'Chat'),
    items: [
      { id: 'msgDm', label: () => t('snd.dm', 'Mensagem direta'), hint: () => t('snd.dmHint', 'Mensagem só para você.') },
      { id: 'msgNear', label: () => t('snd.near', 'Mensagem de quem está perto'), hint: () => t('snd.nearHint', 'Chat da conversa (quem está perto ou na mesma sala).') },
      { id: 'msgAll', label: () => t('snd.all', 'Mensagem no chat geral'), hint: () => t('snd.allHint', 'Chat do escritório inteiro.') },
    ],
  },
  {
    id: 'office',
    title: () => t('snd.gOffice', 'Escritório'),
    items: [
      { id: 'officeJoin', label: () => t('snd.officeJoin', 'Alguém chegou ao escritório'), hint: () => t('snd.officeJoinHint', 'Uma pessoa entrou (ficou online).') },
      { id: 'officeLeave', label: () => t('snd.officeLeave', 'Alguém saiu do escritório'), hint: () => t('snd.officeLeaveHint', 'Uma pessoa saiu (fechou o app, fechou a tampa ou o computador dormiu).') },
      { id: 'door', label: () => t('snd.door', 'Porta abrindo ou fechando'), hint: () => t('snd.doorHint', 'Uma porta a até 4 blocos de você abriu ou fechou.') },
      { id: 'rec', label: () => t('snd.rec', 'Gravação de notas começou'), hint: () => t('snd.recHint', 'O áudio da sua sala começou a ser gravado para as notas de reunião.') },
      { id: 'recStop', label: () => t('snd.recStop', 'Gravação de notas terminou'), hint: () => t('snd.recStopHint', 'A gravação da sua sala terminou.') },
      { id: 'update', label: () => t('snd.update', 'Aviso de atualização do app'), hint: () => t('snd.updateHint', 'A administração mandou atualizar o app de todos (aviso de 30 segundos).') },
      { id: 'netDown', label: () => t('snd.netDown', 'Sua conexão caiu'), hint: () => t('snd.netDownHint', 'A conexão com o escritório caiu e o app está reconectando.') },
      { id: 'netBack', label: () => t('snd.netBack', 'Sua conexão voltou'), hint: () => t('snd.netBackHint', 'Reconectou depois de uma queda.') },
    ],
  },
];

const STYLE_LABEL: Record<SoundStyle, () => string> = {
  sino: () => t('snd.sSino', 'Sino (3 notas)'),
  plim: () => t('snd.sPlim', 'Plim'),
  bloop: () => t('snd.sBloop', 'Bloop (macio)'),
  bolha: () => t('snd.sBolha', 'Bolha'),
  ding: () => t('snd.sDing', 'Ding'),
  campainha: () => t('snd.sCampainha', 'Campainha'),
  subida: () => t('snd.sSubida', 'Subida'),
  descida: () => t('snd.sDescida', 'Descida'),
  gravacao: () => t('snd.sGravacao', 'Gravação'),
  toques: () => t('snd.sToques', 'Dois toques'),
  clique: () => t('snd.sClique', 'Clique'),
  toc: () => t('snd.sToc', 'Toc-toc'),
  marimba: () => t('snd.sMarimba', 'Marimba'),
  alerta: () => t('snd.sAlerta', 'Alerta (3 bipes)'),
  brilho: () => t('snd.sBrilho', 'Brilho'),
  balcao: () => t('snd.sBalcao', 'Sino de balcão'),
  elevador: () => t('snd.sElevador', 'Elevador'),
  triangulo: () => t('snd.sTriangulo', 'Triângulo'),
  ventos: () => t('snd.sVentos', 'Sinos de vento'),
  gongo: () => t('snd.sGongo', 'Gongo'),
  agogo: () => t('snd.sAgogo', 'Agogô'),
  xilofone: () => t('snd.sXilofone', 'Xilofone'),
  piano: () => t('snd.sPiano', 'Piano'),
  harpa: () => t('snd.sHarpa', 'Harpa'),
  kalimba: () => t('snd.sKalimba', 'Kalimba'),
  vibrafone: () => t('snd.sVibrafone', 'Vibrafone'),
  caixinha: () => t('snd.sCaixinha', 'Caixinha de música'),
  acorde: () => t('snd.sAcorde', 'Acorde suave'),
  sucesso: () => t('snd.sSucesso', 'Sucesso'),
  fanfarra: () => t('snd.sFanfarra', 'Fanfarra'),
  pop: () => t('snd.sPop', 'Pop'),
  blip: () => t('snd.sBlip', 'Blip'),
  bipe: () => t('snd.sBipe', 'Bipe'),
  notificacao: () => t('snd.sNotificacao', 'Notificação'),
  pergunta: () => t('snd.sPergunta', 'Pergunta'),
  erro: () => t('snd.sErro', 'Erro'),
  digital: () => t('snd.sDigital', 'Digital'),
  sonar: () => t('snd.sSonar', 'Sonar'),
  swoosh: () => t('snd.sSwoosh', 'Swoosh'),
  palmas: () => t('snd.sPalmas', 'Palmas'),
  estalo: () => t('snd.sEstalo', 'Estalo de dedos'),
  tambor: () => t('snd.sTambor', 'Tambor'),
  chocalho: () => t('snd.sChocalho', 'Chocalho'),
  gota: () => t('snd.sGota', "Gota d'água"),
  passaro: () => t('snd.sPassaro', 'Passarinho'),
  grilo: () => t('snd.sGrilo', 'Grilo'),
  varinha: () => t('snd.sVarinha', 'Varinha mágica'),
  laser: () => t('snd.sLaser', 'Laser'),
  moeda: () => t('snd.sMoeda', 'Moeda'),
  assobio: () => t('snd.sAssobio', 'Assobio'),
  boing: () => t('snd.sBoing', 'Boing (mola)'),
};

/** Os tipos de som agrupados na lista. */
const STYLE_GROUPS: { label: () => string; styles: readonly SoundStyle[] }[] = [
  { label: () => t('snd.tBells', 'Sinos e campainhas'), styles: STYLE_GROUP_IDS.bells },
  { label: () => t('snd.tMusic', 'Musicais'), styles: STYLE_GROUP_IDS.music },
  { label: () => t('snd.tUi', 'Avisos de interface'), styles: STYLE_GROUP_IDS.ui },
  { label: () => t('snd.tPerc', 'Percussão'), styles: STYLE_GROUP_IDS.perc },
  { label: () => t('snd.tFun', 'Natureza e divertidos'), styles: STYLE_GROUP_IDS.fun },
];

const same = (a: SoundSettings, b: SoundSettings) => JSON.stringify(a) === JSON.stringify(b);

function TestButton({ onClick, testid, label }: { onClick: () => void; testid?: string; label: string }) {
  return (
    <button type="button" onClick={onClick} data-testid={testid} title={label} aria-label={label} className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-stone-300 ring-1 ring-inset ring-line transition-colors hover:bg-panel-2 hover:text-gold">
      <Emo e="▶" size={14} />
    </button>
  );
}

function Volume({ value, onChange, disabled, label, testid }: { value: number; onChange: (v: number) => void; disabled?: boolean; label: string; testid?: string }) {
  return (
    <div className={cx('flex items-center gap-2', disabled && 'opacity-40')}>
      <Range min={0} max={100} step={5} value={value} onChange={onChange} disabled={disabled} aria-label={label} data-testid={testid} className="min-w-0 flex-1" />
      <span className="w-10 text-right text-xs tabular-nums text-stone-300">{value}%</span>
    </div>
  );
}

function Row({ item, rule, master, onChange }: { item: Item; rule: SoundRule; master: number; onChange: (r: SoundRule) => void }) {
  const test = () => previewSound(rule.sound, rule.volume, master);
  return (
    <div className="grid grid-cols-1 items-center gap-x-4 gap-y-2 py-3 md:grid-cols-[minmax(0,1fr)_11rem_11rem_2rem]" data-testid={`snd-row-${item.id}`}>
      <Toggle checked={rule.on} onChange={(on) => onChange({ ...rule, on })} label={item.label()} hint={item.hint()} testid={`snd-on-${item.id}`} />
      <Select
        value={rule.sound}
        disabled={!rule.on}
        aria-label={t('snd.type', 'Tipo de som')}
        data-testid={`snd-style-${item.id}`}
        className={cx('py-1.5', !rule.on && 'opacity-40')}
        onChange={(e) => {
          const sound = e.target.value as SoundStyle;
          onChange({ ...rule, sound });
          previewSound(sound, rule.volume, master);
        }}
      >
        {STYLE_GROUPS.map((g) => (
          <optgroup key={g.styles[0]} label={g.label()}>
            {g.styles.map((s) => (
              <option key={s} value={s}>
                {STYLE_LABEL[s]()}
              </option>
            ))}
          </optgroup>
        ))}
      </Select>
      <Volume value={rule.volume} disabled={!rule.on} onChange={(volume) => onChange({ ...rule, volume })} label={t('snd.volumeOf', 'Volume: {{name}}', { name: item.label() })} testid={`snd-vol-${item.id}`} />
      <TestButton onClick={test} testid={`snd-test-${item.id}`} label={t('snd.test', 'Ouvir')} />
    </div>
  );
}

function Editor({ officeId, saved, onSaved }: { officeId: string; saved: SoundSettings; onSaved: () => void }) {
  const offices = useSession((s) => s.me?.offices ?? []);
  const [draft, setDraft] = useState(saved);
  const [busy, setBusy] = useState(false);
  useEffect(() => setDraft(saved), [saved]);
  const dirty = !same(draft, saved);
  const onCount = SOUND_EVENTS.filter((e) => draft.events[e].on).length;
  const setRule = (e: SoundEvent, r: SoundRule) => setDraft((d) => ({ ...d, events: { ...d.events, [e]: r } }));
  const setGroup = (items: Item[], on: boolean) => setDraft((d) => ({ ...d, events: { ...d.events, ...Object.fromEntries(items.map((i) => [i.id, { ...d.events[i.id], on }])) } }));

  const save = async () => {
    setBusy(true);
    const ok = await act(() => api.patch(`/api/offices/${officeId}`, { settings: { sounds: draft } }), t('snd.saved', 'Sons salvos. Quem está no escritório já ouve assim.'));
    setBusy(false);
    if (ok) onSaved();
  };
  const saveAll = async () => {
    if (!confirm(t('snd.allAsk', 'Usar estes sons em todos os {{n}} escritórios? As escolhas de sons dos outros escritórios serão trocadas por estas.', { n: offices.length }))) return;
    setBusy(true);
    const ok = await act(async () => {
      for (const o of offices) await api.patch(`/api/offices/${o.id}`, { settings: { sounds: draft } });
    }, t('snd.savedAll', 'Sons salvos em todos os escritórios.'));
    setBusy(false);
    if (ok) onSaved();
  };

  return (
    <>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-semibold">{t('snd.master', 'Volume geral dos avisos')}</h2>
            <p className="text-xs text-muted">{t('snd.masterHint2', 'Aumenta ou diminui todos os sons de uma vez, sem mexer no volume de cada aviso. 25% é o volume da versão anterior; em 100% os avisos ficam 4× mais altos.')}</p>
          </div>
          <Badge color={onCount ? 'green' : 'gray'}>{t('snd.count', '{{n}} de {{total}} avisos ligados', { n: onCount, total: SOUND_EVENTS.length })}</Badge>
        </div>
        <div className="flex items-center gap-3">
          <div className="max-w-md flex-1">
            <Volume value={draft.master} onChange={(master) => setDraft((d) => ({ ...d, master }))} label={t('snd.master', 'Volume geral dos avisos')} testid="snd-master" />
          </div>
          <TestButton onClick={() => previewSound(draft.events.hand.sound, draft.events.hand.volume, draft.master)} testid="snd-test-master" label={t('snd.test', 'Ouvir')} />
        </div>
      </Card>

      {GROUPS.map((g) => {
        const allOn = g.items.every((i) => draft.events[i.id].on);
        return (
          <Card key={g.id} className="py-2">
            <div className="flex items-center justify-between gap-2 border-b border-line pb-2 pt-1">
              <h2 className="font-semibold">{g.title()}</h2>
              <button type="button" className="text-xs text-gold hover:underline" onClick={() => setGroup(g.items, !allOn)} data-testid={`snd-group-${g.id}`}>
                {allOn ? t('snd.groupOff', 'Desligar todos') : t('snd.groupOn', 'Ligar todos')}
              </button>
            </div>
            <div className="divide-y divide-line">
              {g.items.map((i) => (
                <Row key={i.id} item={i} rule={draft.events[i.id]} master={draft.master} onChange={(r) => setRule(i.id, r)} />
              ))}
            </div>
          </Card>
        );
      })}

      <div className="sticky bottom-0 -mx-6 flex flex-wrap items-center gap-2 border-t border-line bg-ink/95 px-6 py-3 backdrop-blur">
        <Button onClick={() => void save()} disabled={!dirty || busy} data-testid="snd-save">
          {t('app.save', 'Salvar')}
        </Button>
        {dirty ? (
          <Button variant="ghost" onClick={() => setDraft(saved)} disabled={busy}>
            {t('snd.undo', 'Desfazer alterações')}
          </Button>
        ) : null}
        <Button variant="subtle" onClick={() => setDraft(DEFAULT_SOUND_SETTINGS)} disabled={busy || same(draft, DEFAULT_SOUND_SETTINGS)} data-testid="snd-defaults">
          {t('snd.defaults', 'Voltar ao padrão')}
        </Button>
        {offices.length > 1 ? (
          <Button variant="ghost" onClick={() => void saveAll()} disabled={busy}>
            {t('snd.applyAll', 'Salvar em todos os escritórios')}
          </Button>
        ) : null}
        <span className={cx('ml-auto text-xs', dirty ? 'text-warn' : 'text-muted')} data-testid="snd-state">
          {dirty ? t('snd.dirty', 'Alterações não salvas') : t('snd.clean', 'Tudo salvo')}
        </span>
      </div>
    </>
  );
}

export function Sounds() {
  const { officeId, choose } = useOfficeChoice();
  const s = useLoad(() => (officeId ? api.get<{ settings: OfficeSettings }>(`/api/offices/${officeId}/admin`).then((o) => soundSettings(o.settings.sounds)) : Promise.resolve(null)), [officeId]);
  return (
    <Page
      title={t('admin.navSounds', 'Sons')}
      subtitle={t('snd.subtitle', 'Escolha o que toca no escritório, com que som e em que volume. Vale para todos que estão nele assim que você salva; cada pessoa ainda pode silenciar tudo só para si em Configurações → Escritório.')}
      actions={<OfficeSelect value={officeId} onChange={choose} />}
    >
      <Loadable state={s}>{s.data && officeId ? <Editor key={officeId} officeId={officeId} saved={s.data} onSaved={s.reload} /> : null}</Loadable>
    </Page>
  );
}
