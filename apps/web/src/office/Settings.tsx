// SPDX-License-Identifier: AGPL-3.0-only
// Configurações separadas por assunto: Áudio, Vídeo, Tela compartilhada, Escritório e Conta.
// O medidor do microfone só lê o volume com esta janela aberta (e a janela à vista).
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { DEFAULT_INTERACTION_DISTANCE, MAX_INTERACTION_DISTANCE, MIN_INTERACTION_DISTANCE, ROLE_LABEL } from '@office-imp/shared';
import { Button, Modal, Range, Segmented, Select, Toggle, cx } from '@office-imp/ui';
import { setNameLabels, useNameLabels, type NameLabels } from '../game/labels';
import { setReduceMotion, useMotion } from '../game/motion';
import { net } from '../game/net';
import { useGame, type SettingsTab } from '../game/store';
import { t } from '../lib/i18n';
import { Ico, type IcoName } from '../lib/icons';
import { desktop, toast, useSession } from '../lib/session';
import { RecoveryEmail } from './RecoveryEmail';
import { av, useAv } from './av';
import { TrackView } from './Hud';
import { CAM_KEY, MIC_KEY, MOD, MicFilterPicker, STATUS_KEYS, ScreenQualityPicker, deviceName, isMac, useDevices } from './kit';
import { playTest, previewSound, setSoundsOn, soundConfig, useSounds } from './sounds';

const close = () => useGame.setState({ modal: null });

const TABS: { id: SettingsTab; icon: IcoName; label: () => string }[] = [
  { id: 'audio', icon: 'mic', label: () => t('settings.tabAudio', 'Áudio') },
  { id: 'video', icon: 'cam', label: () => t('settings.tabVideo', 'Vídeo') },
  { id: 'screen', icon: 'screen', label: () => t('settings.tabScreen', 'Tela compartilhada') },
  { id: 'office', icon: 'sliders', label: () => t('settings.tabOffice', 'Escritório') },
  { id: 'account', icon: 'user', label: () => t('settings.tabAccount', 'Conta') },
];

function Section({ title, children, hint }: { title: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <section className="space-y-2.5 border-b border-white/[0.06] pb-5 last:border-b-0 last:pb-0">
      <div>
        <h3 className="text-[13px] font-semibold text-stone-100">{title}</h3>
        {hint ? <p className="mt-0.5 text-xs leading-snug text-muted">{hint}</p> : null}
      </div>
      {children}
    </section>
  );
}

function DeviceSelect({ kind, value, label }: { kind: 'audioinput' | 'videoinput' | 'audiooutput'; value: string; label: string }) {
  const list = useDevices(kind);
  const known = list.some((d) => d.deviceId === value);
  return (
    <Select aria-label={label} value={known ? value : ''} onChange={(e) => void av.setDevice(kind, e.target.value)} data-testid={`settings-${kind}`}>
      <option value="">{t('settings.default', 'Padrão do sistema')}</option>
      {list.map((d, i) => (
        <option key={d.deviceId} value={d.deviceId}>
          {deviceName(d, i, kind)}
        </option>
      ))}
    </Select>
  );
}

/** Medidor do microfone: só lê o volume com a aba aberta, sem redesenhar a tela inteira. */
function MicMeterBar() {
  const mic = useAv((s) => s.mic);
  const dnd = useGame((s) => s.players[s.meId]?.status === 'DND');
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!mic) return;
    const id = window.setInterval(() => {
      if (document.hidden || !bar.current) return;
      bar.current.style.transform = `scaleX(${av.micLevel().toFixed(3)})`;
    }, 90);
    return () => {
      clearInterval(id);
      if (bar.current) bar.current.style.transform = 'scaleX(0)';
    };
  }, [mic]);
  return (
    <div className="flex items-center gap-3" data-testid="mic-meter">
      <Ico name={mic ? 'mic' : 'micOff'} size={16} className={mic ? 'text-muted' : 'text-red-400'} />
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/10">
        <div ref={bar} className="h-full w-full origin-left rounded-full bg-ok" style={{ transform: 'scaleX(0)' }} />
      </div>
      {mic ? (
        <span className="w-28 shrink-0 text-right text-[11px] text-muted">{t('settings.speakToTest', 'Fale para testar')}</span>
      ) : (
        <Button small variant="subtle" disabled={dnd} onClick={() => void av.setMic(true)} className="w-28 shrink-0">
          {t('settings.micTurnOn', 'Ligar o microfone')}
        </Button>
      )}
    </div>
  );
}

function AudioTab() {
  // só o que a aba mostra (falar não redesenha a janela)
  const s = useAv(useShallow((a) => ({ micId: a.micId, outId: a.outId, hearNearby: a.hearNearby })));
  const [testing, setTesting] = useState(false);
  const outs = useDevices('audiooutput');
  const test = async () => {
    setTesting(true);
    try {
      await playTest(s.outId);
    } catch {
      toast(t('settings.testFail', 'Não foi possível tocar o som de teste.'), 'error');
    } finally {
      setTesting(false);
    }
  };
  return (
    <div className="space-y-5">
      <Section title={t('settings.mic', 'Microfone')}>
        <DeviceSelect kind="audioinput" value={s.micId} label={t('settings.mic', 'Microfone')} />
        <MicMeterBar />
      </Section>
      <Section title={t('settings.out', 'Saída de som')} hint={outs.length ? undefined : t('settings.outSystem', 'Este navegador usa a saída de som do sistema.')}>
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">{outs.length ? <DeviceSelect kind="audiooutput" value={s.outId} label={t('settings.out', 'Saída de som')} /> : <Select disabled><option>{t('settings.default', 'Padrão do sistema')}</option></Select>}</div>
          <Button variant="subtle" onClick={() => void test()} disabled={testing} data-testid="test-speaker">
            <Ico name="volume" size={16} /> {testing ? t('settings.testing', 'Tocando…') : t('settings.test', 'Testar')}
          </Button>
        </div>
      </Section>
      <Section title={t('settings.voiceFilter', 'Filtro de voz')} hint={<span data-testid="voice-filter-note">{t('settings.noiseAlways', 'Filtro de voz sempre ligado: só a sua voz vai para a conversa. O som do computador (música, vídeos, outras abas e apps) e o barulho em volta — celular tocando música ou vídeo, TV, rua, teclado — ficam de fora.')}</span>}>
        <MicFilterPicker />
        <p className="text-xs text-muted">{t('settings.micFilterHint', 'Forte: só passa quem está bem perto do microfone. Leve: use se a sua voz estiver cortando.')}</p>
      </Section>
      <Section title={t('settings.nearby', 'Área aberta')}>
        <Toggle checked={s.hearNearby} onChange={(v) => void av.setPrefs({ hearNearby: v })} label={t('settings.hear', 'Ouvir quem está por perto na área aberta')} hint={t('settings.hearHint', 'Desligado: você só ouve quem está na mesma sala ou mesa, ou no palco.')} />
      </Section>
    </div>
  );
}

function VideoTab() {
  const cam = useAv((s) => s.cam);
  const localCam = useAv((s) => s.localCam);
  const camId = useAv((s) => s.camId);
  const hd = useAv((s) => s.hd);
  const dnd = useGame((s) => s.players[s.meId]?.status === 'DND');
  return (
    <div className="space-y-5">
      <Section title={t('settings.preview', 'Prévia')}>
        <div className="relative aspect-video overflow-hidden rounded-xl bg-panel-2 ring-1 ring-inset ring-white/[0.06]" data-testid="cam-preview">
          {cam && localCam ? (
            <TrackView track={localCam} mirror />
          ) : (
            <div className="grid h-full place-items-center">
              <div className="flex flex-col items-center gap-3 text-sm text-muted">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/[0.05] text-stone-300">
                  <Ico name="camOff" size={22} />
                </span>
                {t('settings.camIsOff', 'A sua câmera está desligada')}
                <Button small disabled={dnd} onClick={() => void av.setCam(true)}>
                  {t('settings.camTurnOn', 'Ligar a câmera')}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Section>
      <Section title={t('settings.cam', 'Câmera')}>
        <DeviceSelect kind="videoinput" value={camId} label={t('settings.cam', 'Câmera')} />
        <Toggle checked={hd} onChange={(v) => void av.setPrefs({ hd: v })} label={t('settings.hd', 'Vídeo em HD (usa mais internet)')} hint={t('settings.hdHint2', 'Desligado, a câmera vai em qualidade normal e a call fica mais leve para todos.')} />
      </Section>
    </div>
  );
}

function ScreenTab() {
  return (
    <div className="space-y-5">
      <Section title={t('settings.tabScreen', 'Tela compartilhada')} hint={t('settings.screenHint', 'A tela sempre chega na resolução escolhida: se a internet de alguém apertar, ela fica com menos quadros por segundo, mas não pixela. 2K precisa de uma internet mais forte de quem compartilha.')}>
        <ScreenQualityPicker />
      </Section>
      <Section title={t('settings.screenAudio', 'Som da tela')}>
        <p className="text-xs leading-snug text-muted">{t('settings.screenAudioHint', 'O som vai junto com a tela: compartilhando uma janela, só o som dela; a tela inteira, todo o som do computador. Quem assiste pode baixar o volume ou silenciar só para si, passando o mouse sobre a tela.')}</p>
      </Section>
    </div>
  );
}

function Shortcut({ keys, label }: { keys: string[]; label: string }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-[13px]">
      <span className="text-stone-200">{label}</span>
      <span className="flex gap-1">
        {keys.map((k) => (
          <kbd key={k} className="min-w-6 rounded-md border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-center font-sans text-[11px] text-stone-200">
            {k}
          </kbd>
        ))}
      </span>
    </div>
  );
}

/** Faixa única: quando os nomes dos bonecos e das mesas aparecem no mapa. */
function NameLabelsStrip() {
  const mode = useNameLabels((s) => s.mode);
  return (
    <div className="flex items-center justify-between gap-3" data-testid="name-labels">
      <span className="text-[13px] text-stone-200">{t('settings.names', 'Nomes no mapa')}</span>
      <Segmented<NameLabels>
        label={t('settings.names', 'Nomes no mapa')}
        value={mode}
        testid="name-labels-mode"
        onChange={setNameLabels}
        options={[
          { id: 'all', label: t('settings.namesAll', 'Sempre'), title: t('settings.namesAllTip', 'Nomes dos bonecos e das mesas sempre à vista') },
          { id: 'desks', label: t('settings.namesDesks', 'Mesas'), title: t('settings.namesDesksTip', 'Só o nome das mesas; o dos bonecos aparece ao passar o mouse') },
          { id: 'avatars', label: t('settings.namesAvatars', 'Bonecos'), title: t('settings.namesAvatarsTip', 'Só o nome dos bonecos; o das mesas aparece ao passar o mouse') },
          { id: 'hover', label: t('settings.namesHover', 'No mouse'), title: t('settings.namesHoverTip', 'Os nomes só aparecem ao passar o mouse') },
        ]}
      />
    </div>
  );
}

function OfficeTab() {
  const motion = useMotion();
  const sounds = useSounds((s) => s.on);
  const me = useGame((g) => g.players[g.meId]);
  const canAdmin = useGame((g) => g.canAdmin);
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied');
  const distance = me?.distance ?? DEFAULT_INTERACTION_DISTANCE;
  const mod = isMac ? MOD : 'Ctrl';
  return (
    <div className="space-y-5">
      <Section title={t('settings.look', 'Aparência')}>
        <NameLabelsStrip />
        <div className="space-y-1" data-testid="reduce-motion">
          <Toggle checked={motion.reduce} onChange={setReduceMotion} label={t('settings.reduceMotionShort', 'Reduzir animações do cenário')} hint={t('settings.reduceMotionHint', 'Telas, luzes, vapor, peixes, árvores e nuvens ficam parados.')} />
          {!motion.explicit ? <p className="pl-12 text-[11px] text-muted">{t('settings.reduceMotionSystem', 'Seguindo a opção “reduzir movimento” do sistema até você escolher aqui.')}</p> : null}
        </div>
      </Section>
      <Section title={t('settings.distance', 'Distância de interação')} hint={canAdmin ? t('settings.distanceAdminHint', 'Vale para todos no escritório. O padrão é 2 blocos. Em salas e mesas o raio não vale.') : t('settings.distanceInfo', 'Distância de interação: {{n}} blocos (definida pela administração).', { n: distance })}>
        {canAdmin ? (
          <div className="flex items-center gap-3">
            <Range min={MIN_INTERACTION_DISTANCE} max={MAX_INTERACTION_DISTANCE} value={distance} onChange={(v) => net.send('distance', { value: v })} className="flex-1" aria-label={t('settings.distance', 'Distância de interação')} />
            <span className="w-16 text-right text-xs tabular-nums text-stone-200">{t('settings.blocks', '{{n}} blocos', { n: distance })}</span>
          </div>
        ) : null}
      </Section>
      <Section title={t('settings.sounds', 'Sons')}>
        <Toggle
            testid="sounds-toggle"
            checked={sounds}
            onChange={(v) => {
              setSoundsOn(v);
              if (v) {
                const cfg = soundConfig();
                const w = cfg.events.wave;
                if (w.on && w.volume > 0 && cfg.master > 0) previewSound(w.sound, w.volume, cfg.master);
                else previewSound('plim', 60);
              }
            }}
            label={t('settings.soundsOn', 'Sons de aviso')}
            hint={t('settings.soundsHint2', 'Desligado, nenhum aviso toca só para você. Quais avisos tocam (aceno, mão levantada, mensagens, tela compartilhada, gravação…), o tipo de som e o volume são escolhidos pela administração. Em “Não incomodar” só tocam os avisos sobre você mesmo.')}
          />
      </Section>
      {!desktop && perm !== 'granted' ? (
        <Section title={t('settings.notifications', 'Notificações')}>
          <Button small variant="ghost" onClick={() => void Notification.requestPermission().then(setPerm)}>
            <Ico name="bell" size={15} /> {t('settings.notify', 'Ativar notificações de acenos e mensagens')}
          </Button>
        </Section>
      ) : null}
      <Section title={t('settings.shortcuts', 'Atalhos do teclado')}>
        <div className="divide-y divide-white/[0.05]" data-testid="shortcuts">
          <Shortcut keys={[mod, MIC_KEY]} label={t('settings.scMic', 'Ligar/desligar o microfone')} />
          <Shortcut keys={[mod, CAM_KEY]} label={t('settings.scCam', 'Ligar/desligar a câmera')} />
          <Shortcut keys={[mod, STATUS_KEYS.AVAILABLE!]} label={t('status.AVAILABLE', 'Disponível')} />
          <Shortcut keys={[mod, STATUS_KEYS.BUSY!]} label={t('status.BUSY', 'Ocupado')} />
          <Shortcut keys={[mod, STATUS_KEYS.DND!]} label={t('status.DND', 'Não incomodar')} />
          <Shortcut keys={['W', 'A', 'S', 'D']} label={t('settings.scWalk', 'Andar (ou as setas)')} />
          <Shortcut keys={['X']} label={t('settings.scInteract', 'Abrir a mesa, a porta ou o objeto perto')} />
        </div>
      </Section>
    </div>
  );
}

function AccountTab() {
  const me = useSession((s) => s.me);
  const { logout } = useSession();
  return (
    <div className="space-y-5">
      <Section title={t('settings.account', 'Sua conta')}>
        <div className="flex items-center gap-3 rounded-xl bg-white/[0.04] px-3 py-2.5 ring-1 ring-inset ring-white/[0.05]">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-white/[0.06] text-stone-300">
            <Ico name="userRound" size={18} />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{me?.name ?? ''}</span>
            <span className="block truncate text-xs text-muted">{me?.role ? ROLE_LABEL[me.role] : ''}</span>
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {desktop ? (
            <Button small variant="ghost" onClick={() => desktop?.changeServer()}>
              <Ico name="server" size={15} /> {t('shell.changeServerFull', 'Trocar de servidor')}
            </Button>
          ) : null}
          <Button small variant="subtle" onClick={() => void logout().then(() => location.assign('/login'))} data-testid="logout">
            <Ico name="logout" size={15} /> {t('settings.logout', 'Sair da conta')}
          </Button>
        </div>
      </Section>
      {me?.kind === 'user' ? (
        <Section title={t('recovery.title', 'E-mail de recuperação')} hint={t('recovery.hint', 'Se você esquecer a senha, um código de 6 dígitos chega neste e-mail. Ele só serve para isso, e o painel da administração mostra apenas o começo do endereço.')}>
          <RecoveryEmail />
        </Section>
      ) : null}
      <Section title={t('settings.about', 'Sobre')}>
        <p className="text-xs text-muted">
          office-imp <span className="tabular-nums text-stone-300">v{__APP_VERSION__}</span>
        </p>
      </Section>
    </div>
  );
}

export function SettingsModal({ initialTab = 'audio' }: { initialTab?: SettingsTab }) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  useEffect(() => setTab(initialTab), [initialTab]);
  return (
    <Modal title={t('settings.titleShort', 'Configurações')} wide="lg" bodyClass="p-0" onClose={close} testid="settings-modal">
      <div className="flex h-[min(600px,76vh)] min-h-0">
        <nav className="w-52 shrink-0 space-y-0.5 overflow-y-auto border-r border-white/[0.06] p-2" role="tablist" aria-orientation="vertical" aria-label={t('settings.titleShort', 'Configurações')}>
          {TABS.map((x) => (
            <button
              key={x.id}
              type="button"
              role="tab"
              aria-selected={tab === x.id}
              data-testid={`settings-tab-${x.id}`}
              onClick={() => setTab(x.id)}
              className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors', tab === x.id ? 'bg-white/[0.08] font-medium text-white' : 'text-stone-300 hover:bg-white/[0.05] hover:text-stone-100')}
            >
              <Ico name={x.icon} size={17} className={tab === x.id ? 'text-gold' : 'text-muted'} />
              {x.label()}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto p-6" role="tabpanel">
          {tab === 'audio' ? <AudioTab /> : tab === 'video' ? <VideoTab /> : tab === 'screen' ? <ScreenTab /> : tab === 'office' ? <OfficeTab /> : <AccountTab />}
        </div>
      </div>
    </Modal>
  );
}
