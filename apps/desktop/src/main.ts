// SPDX-License-Identifier: AGPL-3.0-only
// App desktop do office-imp: uma janela Chromium que abre o escritório hospedado no servidor
// (a VPS), com atalhos de status, Modo Mini sempre no topo, bandeja, notificações e atualização.
import { BrowserWindow, Menu, Notification, Tray, app, desktopCapturer, dialog, ipcMain, powerMonitor, screen, session, shell, systemPreferences, type IpcMainEvent, type MenuItemConstructorOptions } from 'electron';
import { execFile, execFileSync } from 'node:child_process';
import { autoUpdater } from 'electron-updater';
import fs from 'node:fs';
import path from 'node:path';
import branding from '../branding.json';
import { MacUpdater } from './mac-updater';
import { trayIcon } from './tray-icon';

declare const __MAC_SIGNED__: boolean;
declare const __SERVER_URL__: string;

type Status = 'AVAILABLE' | 'BUSY' | 'DND' | 'AWAY';
interface WavePayload {
  from: string;
  name: string;
  title: string;
  avatar: string;
  labels: { goto: string; back: string; close: string };
}
interface UpdateState {
  status: string;
  version?: string;
  message?: string;
}

const isMac = process.platform === 'darwin';
const DEFAULT_URL = (__SERVER_URL__ || branding.serverUrl).replace(/\/$/, '');
// "Ausente" é só manual: a pessoa escolhe e ele fica até escolher outro status
const STATUS_LABEL: Record<Status, string> = { AVAILABLE: 'Disponível', BUSY: 'Ocupado', DND: 'Não incomodar', AWAY: 'Ausente' };
const STATUS_RGB: Record<Status, [number, number, number]> = { AVAILABLE: [52, 211, 153], BUSY: [251, 191, 36], DND: [239, 68, 68], AWAY: [156, 163, 175] };
const NORMAL_MIN: [number, number] = [940, 600];

let win: BrowserWindow | null = null;
let tray: Tray | null = null;
let status: Status = 'AVAILABLE';
let mini = false;
let normalBounds: Electron.Rectangle | null = null;
let quitting = false;
/** Nome do escritório aberto (null = fora de um escritório). Informado pela página. */
let inOffice: string | null = null;
/** A página sabe abrir o Modo Mini como janela flutuante transparente (cliente web novo). */
let pageMiniWindow = false;
let miniWin: BrowserWindow | null = null;
let trayWin: BrowserWindow | null = null;
let trayHiddenAt = 0;
let autoMiniTimer: NodeJS.Timeout | undefined;
/** Modo Mini ligado, mas escondido porque a pessoa está em "Não incomodar". */
let miniSuspended = false;
/** A janela mini está sendo fechada pelo "Fechar" (não traz a janela principal de volta). */
let miniQuietClose = false;
/** Depois do "Fechar", o Modo Mini automático espera a pessoa voltar para a janela principal. */
let autoMiniPaused = false;
/** A página está com o Painel do ADM ou uma tela de configuração aberta: o Modo Mini automático não entra. */
let pageBusy = false;
let miniDragStart: { cursor: Electron.Point; bounds: Electron.Rectangle } | null = null;
let miniSaveTimer: NodeJS.Timeout | undefined;
const MINI_FRAME = 'oi-mini';
/** Pop-up de aceno (janela própria, no meio da tela e por cima de tudo). */
let waveWin: BrowserWindow | null = null;
let waveReady = false;
/** Esperando a página do pop-up medir a altura para aparecer já no lugar certo. */
let wavePending: NodeJS.Timeout | undefined;
const waveQueue: WavePayload[] = [];
const cfg: { serverUrl: string; autoMini: boolean; miniCorner: { right: number; bottom: number } | null } = { serverUrl: DEFAULT_URL, autoMini: true, miniCorner: null };

// ---------- configuração local (endereço do servidor) ----------
const configFile = () => path.join(app.getPath('userData'), 'config.json');
function loadConfig() {
  try {
    const saved = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    if (typeof saved.serverUrl === 'string' && saved.serverUrl) cfg.serverUrl = saved.serverUrl;
    if (typeof saved.autoMini === 'boolean') cfg.autoMini = saved.autoMini;
    if (saved.miniCorner && Number.isFinite(saved.miniCorner.right) && Number.isFinite(saved.miniCorner.bottom)) cfg.miniCorner = { right: saved.miniCorner.right, bottom: saved.miniCorner.bottom };
  } catch {}
}
function saveConfig() {
  try {
    fs.mkdirSync(path.dirname(configFile()), { recursive: true });
    fs.writeFileSync(configFile(), JSON.stringify(cfg, null, 2));
  } catch {}
}
function normalizeUrl(input: string): string | null {
  let v = input.trim();
  if (!v) return null;
  if (!/^https?:\/\//i.test(v)) v = `https://${v}`;
  try {
    const u = new URL(v);
    return `${u.protocol}//${u.host}`;
  } catch {
    return null;
  }
}
const serverOrigin = () => {
  try {
    return new URL(cfg.serverUrl).origin;
  } catch {
    return '';
  }
};
const isOurs = (url: string) => {
  try {
    return new URL(url).origin === serverOrigin();
  } catch {
    return false;
  }
};
const fromLocalPage = (e: IpcMainEvent) => (e.senderFrame?.url ?? '').startsWith('file:');
const fromApp = (e: IpcMainEvent) => fromLocalPage(e) || isOurs(e.senderFrame?.url ?? '');

// ---------- janela ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: NORMAL_MIN[0],
    minHeight: NORMAL_MIN[1],
    backgroundColor: '#0b0b0d',
    title: branding.productName,
    autoHideMenuBar: true,
    show: false,
    icon: isMac ? undefined : path.join(__dirname, '../assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  });
  win.once('ready-to-show', () => win?.show());
  // Windows: a sessão vai terminar (desligar, reiniciar, sair da conta)
  win.on('session-end', () => sendPower({ type: 'suspend', reason: 'shutdown', idleSec: powerMonitor.getSystemIdleTime() }));
  win.webContents.setWindowOpenHandler(({ url, frameName }) => {
    // Modo Mini: a página abre uma janela em branco (mesma origem) e desenha as câmeras nela
    if (frameName === MINI_FRAME && (url === 'about:blank' || url === '') && isOurs(win?.webContents.getURL() ?? '')) {
      return { action: 'allow', overrideBrowserWindowOptions: miniWindowOptions() };
    }
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('did-create-window', (child, details) => {
    if (details.frameName === MINI_FRAME) setupMiniWindow(child);
    else child.close();
  });
  // Modo Mini automático: ao minimizar ou ir para outro app, só as câmeras ficam flutuando
  win.on('blur', scheduleAutoMini);
  win.on('focus', () => {
    clearTimeout(autoMiniTimer);
    autoMiniPaused = false;
    // voltou para o escritório com o Modo Mini escondido por "Não incomodar": ele acaba
    if (mini && miniSuspended) setMini(false, true);
  });
  win.on('minimize', () => {
    if (autoMiniReady()) setMini(true, true);
  });
  win.webContents.on('did-start-navigation', (_e, _url, _inPlace, isMainFrame) => {
    // página nova (recarga, troca de servidor): ela avisa de novo se está num escritório
    if (isMainFrame && !_inPlace) {
      if (miniWin && !miniWin.isDestroyed()) miniWin.close(); // o "closed" sai do Modo Mini e mostra a janela
      else if (mini) setMini(false, false);
      inOffice = null;
      pageMiniWindow = false;
      pageBusy = false;
      hideWave();
      buildMenu();
    }
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (isOurs(url) || url.startsWith('file:')) return;
    e.preventDefault();
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
  });
  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMainFrame) => {
    if (isMainFrame && code !== -3) showLocal('offline', desc);
  });
  win.on('close', (e) => {
    // no Mac, fechar a janela mantém o app (e a conversa) rodando; Cmd+Q encerra
    if (!quitting && isMac) {
      e.preventDefault();
      if (autoMiniReady()) setMini(true, true);
      else win?.hide();
    }
  });
  win.on('closed', () => {
    win = null;
    closeWaveWindow();
  });
  // janela escondida ou minimizada (Modo Mini, bandeja): a página para de desenhar o mapa. Com
  // backgroundThrottling desligado (para a call continuar), o Chromium não faz isso sozinho e o mapa
  // seguiria sendo redesenhado 60 vezes por segundo sem ninguém ver.
  const sendVisible = () => {
    if (win && !win.isDestroyed()) win.webContents.send('window-visible', win.isVisible() && !win.isMinimized());
  };
  win.on('show', sendVisible);
  win.on('hide', sendVisible);
  win.on('minimize', sendVisible);
  win.on('restore', sendVisible);
  loadServer();
}

function loadServer() {
  void win?.loadURL(cfg.serverUrl).catch(() => {});
}
function showLocal(reason: 'offline' | 'change', detail = '') {
  void win?.loadFile(path.join(__dirname, '../assets/offline.html'), { query: { reason, url: cfg.serverUrl, detail, name: branding.productName } }).catch(() => {});
}
function showWindow() {
  if (!win) return createWindow();
  if (mini && miniWin) return setMini(false, true);
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// ---------- permissões (só para o endereço do servidor) ----------
const ALLOWED = new Set(['media', 'mediaKeySystem', 'notifications', 'fullscreen', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write', 'speaker-selection', 'window-management']);
function setupPermissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((wc, permission, cb, details) => cb(ALLOWED.has(permission) && isOurs((details as { requestingUrl?: string }).requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => ALLOWED.has(permission) && isOurs(requestingOrigin));
  ses.setDisplayMediaRequestHandler(
    (request, callback) => {
      const deny = () => {
        try {
          callback({} as Electron.Streams);
        } catch {}
      };
      desktopCapturer
        .getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 200 } })
        .then((sources) => pickSource(sources))
        .then((source) => {
          if (!source) return deny();
          callback({ video: source, ...(process.platform === 'win32' && request.audioRequested ? { audio: 'loopback' as const } : {}) });
        })
        .catch(deny);
    },
    { useSystemPicker: true },
  );
}

/** Janela para escolher a tela ou a janela a compartilhar. */
function pickSource(sources: Electron.DesktopCapturerSource[]): Promise<Electron.DesktopCapturerSource | null> {
  return new Promise((resolve) => {
    if (!win || !sources.length) return resolve(null);
    if (sources.length === 1) return resolve(sources[0]);
    // no Modo Mini a janela principal fica escondida: um modal preso a ela não apareceria (no Mac vira folha
    // da janela invisível), então o seletor abre solto e por cima de tudo
    const hidden = !win.isVisible() || win.isMinimized();
    const picker = new BrowserWindow({
      ...(hidden ? { alwaysOnTop: true } : { parent: win, modal: true }),
      width: 760,
      height: 560,
      backgroundColor: '#0b0b0d',
      title: 'Compartilhar tela',
      autoHideMenuBar: true,
      minimizable: false,
      maximizable: false,
      webPreferences: { preload: path.join(__dirname, 'picker-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    let done = false;
    const finish = (s: Electron.DesktopCapturerSource | null) => {
      if (done) return;
      done = true;
      ipcMain.removeHandler('picker:list');
      ipcMain.removeListener('picker:choose', onChoose);
      if (!picker.isDestroyed()) picker.close();
      resolve(s);
    };
    const onChoose = (e: IpcMainEvent, id: string | null) => {
      if (e.sender !== picker.webContents) return;
      finish(sources.find((s) => s.id === id) ?? null);
    };
    ipcMain.handle('picker:list', () => sources.map((s) => ({ id: s.id, name: s.name, thumbnail: s.thumbnail.toDataURL(), screen: s.id.startsWith('screen:') })));
    ipcMain.on('picker:choose', onChoose);
    picker.on('closed', () => finish(null));
    void picker.loadFile(path.join(__dirname, '../assets/picker.html'));
  });
}

// ---------- status, menu e bandeja ----------
function sendStatus(s: Status) {
  // não traz a janela para frente: dá para trocar o status pela barra de menus sem sair do que está fazendo
  win?.webContents.send('status-shortcut', s);
}

function statusItems(): MenuItemConstructorOptions[] {
  const key: Partial<Record<Status, string>> = { AVAILABLE: 'O', BUSY: 'I', DND: 'U' };
  return (Object.keys(STATUS_LABEL) as Status[]).map((s) => ({ label: STATUS_LABEL[s], type: 'radio' as const, checked: status === s, ...(key[s] ? { accelerator: `CmdOrCtrl+${key[s]}` } : {}), click: () => sendStatus(s) }));
}

function buildMenu() {
  const template: MenuItemConstructorOptions[] = [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { label: 'Status', submenu: statusItems() },
    {
      label: 'Editar',
      submenu: [
        { role: 'undo', label: 'Desfazer' },
        { role: 'redo', label: 'Refazer' },
        { type: 'separator' },
        { role: 'cut', label: 'Recortar' },
        { role: 'copy', label: 'Copiar' },
        { role: 'paste', label: 'Colar' },
        { role: 'selectAll', label: 'Selecionar tudo' },
      ],
    },
    {
      label: 'Exibir',
      submenu: [
        { label: 'Modo Mini', type: 'checkbox', checked: mini, enabled: Boolean(inOffice) || mini, accelerator: 'CmdOrCtrl+Shift+M', click: () => setMini(!mini, true) },
        { label: 'Modo Mini automático', type: 'checkbox', checked: cfg.autoMini, click: () => setAutoMini(!cfg.autoMini) },
        { type: 'separator' },
        { role: 'reload', label: 'Recarregar' },
        { role: 'togglefullscreen', label: 'Tela cheia' },
        { role: 'resetZoom', label: 'Tamanho real' },
        { role: 'zoomIn', label: 'Aumentar' },
        { role: 'zoomOut', label: 'Diminuir' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Ferramentas de desenvolvedor' },
      ],
    },
    { role: 'windowMenu', label: 'Janela' },
    {
      label: 'Ajuda',
      submenu: [
        { label: `${branding.productName} ${app.getVersion()}`, enabled: false },
        { label: 'Procurar atualizações…', click: () => void checkUpdates(true, true) },
        { label: 'Trocar servidor…', click: () => showLocal('change') },
        { label: 'Código-fonte (GitHub)', click: () => void shell.openExternal(`https://github.com/${branding.github}`) },
        ...(isMac ? [] : [{ type: 'separator' as const }, { role: 'quit' as const, label: 'Sair' }]),
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  refreshTray();
}

// ---------- Modo Mini ----------
// Cliente web novo: a página abre uma janela própria, sem moldura e transparente, e desenha nela só as
// câmeras (React portal na mesma página, então a conexão de áudio e vídeo é a mesma). A janela principal
// fica escondida até a pessoa clicar numa câmera.
// Cliente web antigo: a própria janela encolhe e fica sempre no topo (comportamento da 1.0).
const MINI_MARGIN = 20;

/**
 * Janela visível em todas as mesas (Spaces) e por cima de apps em tela cheia. No Mac, o Electron
 * por padrão transforma o app em "app de fundo" para isso, e o macOS tira o ponto do Dock (o app
 * parece fechado com o Modo Mini aberto). `skipTransformProcessType` mantém o app como app normal,
 * com o ponto no Dock; as janelas do tipo "panel" (Modo Mini, bandeja) continuam por cima da tela cheia.
 */
function showOnAllSpaces(w: BrowserWindow, on: boolean) {
  w.setVisibleOnAllWorkspaces(on, on ? { visibleOnFullScreen: true, skipTransformProcessType: true } : { skipTransformProcessType: true });
  if (isMac) void app.dock?.show().catch(() => {});
}

function miniWindowOptions(): Electron.BrowserWindowConstructorOptions {
  return {
    width: 260,
    height: 210,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: `${branding.productName} — Modo Mini`,
    ...(isMac ? { type: 'panel' as const } : {}),
    webPreferences: { backgroundThrottling: false },
  };
}

function miniArea(): Electron.Rectangle {
  const ref = win ? (win.isVisible() ? win.getBounds() : normalBounds ?? win.getBounds()) : undefined;
  return (ref ? screen.getDisplayMatching(ref) : screen.getPrimaryDisplay()).workArea;
}

/** Canto inferior direito da janela mini (ela cresce para cima e para a esquerda). */
function miniCorner(): { right: number; bottom: number } {
  const c = cfg.miniCorner;
  if (c && screen.getAllDisplays().some((d) => c.right > d.workArea.x + 30 && c.right <= d.workArea.x + d.workArea.width + 1 && c.bottom > d.workArea.y + 30 && c.bottom <= d.workArea.y + d.workArea.height + 1)) return c;
  const a = miniArea();
  return { right: a.x + a.width - MINI_MARGIN, bottom: a.y + a.height - MINI_MARGIN };
}

type Anchor = 'tl' | 'tr' | 'bl' | 'br';
const ANCHORS = new Set<Anchor>(['tl', 'tr', 'bl', 'br']);

/** Guarda onde a janela mini está (canto de baixo à direita), para abrir no mesmo lugar da próxima vez. */
function rememberMiniCorner() {
  if (!miniWin || miniWin.isDestroyed()) return;
  const b = miniWin.getBounds();
  cfg.miniCorner = { right: b.x + b.width, bottom: b.y + b.height };
  clearTimeout(miniSaveTimer);
  miniSaveTimer = setTimeout(saveConfig, 400);
}

/**
 * Ajusta a janela mini ao tamanho do conteúdo. Sem `anchor` ela cresce para cima e para a esquerda a partir
 * do canto guardado; com `anchor` (redimensionar pelas bordas) o canto indicado fica parado.
 */
function placeMini(width: number, height: number, anchor?: Anchor) {
  if (!miniWin || miniWin.isDestroyed()) return;
  let right: number;
  let bottom: number;
  let left: number | null = null;
  let top: number | null = null;
  if (anchor) {
    const b = miniWin.getBounds();
    right = b.x + b.width;
    bottom = b.y + b.height;
    if (anchor[1] === 'l') left = b.x;
    if (anchor[0] === 't') top = b.y;
  } else ({ right, bottom } = miniCorner());
  const area = screen.getDisplayNearestPoint({ x: right - 1, y: bottom - 1 }).workArea;
  const w = Math.max(40, Math.min(Math.round(width), 560));
  const h = Math.max(40, Math.min(Math.round(height), area.height - 40));
  const x = left ?? Math.max(area.x, right - w);
  const y = top ?? Math.max(area.y, bottom - h);
  const cur = miniWin.getBounds();
  if (cur.x === x && cur.y === y && cur.width === w && cur.height === h) return;
  miniWin.setBounds({ x, y, width: w, height: h });
  if (anchor) rememberMiniCorner();
}

/** Arrastar a janela mini pela alça: segue o cursor (a página só avisa início, movimento e fim). */
function dragMini(phase: string) {
  if (!miniWin || miniWin.isDestroyed()) return;
  if (phase === 'start') {
    miniDragStart = { cursor: screen.getCursorScreenPoint(), bounds: miniWin.getBounds() };
  } else if (phase === 'move' && miniDragStart) {
    const p = screen.getCursorScreenPoint();
    const { bounds, cursor } = miniDragStart;
    miniWin.setBounds({ x: bounds.x + p.x - cursor.x, y: bounds.y + p.y - cursor.y, width: bounds.width, height: bounds.height });
  } else if (phase === 'end' && miniDragStart) {
    miniDragStart = null;
    // solta dentro da tela mais próxima (dá para levar a qualquer canto, mas não para fora da tela)
    const b = miniWin.getBounds();
    const a = screen.getDisplayNearestPoint({ x: b.x + Math.round(b.width / 2), y: b.y + Math.round(b.height / 2) }).workArea;
    const x = Math.max(a.x, Math.min(b.x, a.x + a.width - b.width));
    const y = Math.max(a.y, Math.min(b.y, a.y + a.height - b.height));
    if (x !== b.x || y !== b.y) miniWin.setBounds({ x, y, width: b.width, height: b.height });
    rememberMiniCorner();
  }
}

/** A janela principal some da frente: minimizada no Windows/Linux, escondida no Mac (volta pelo Dock). */
function parkMainWindow() {
  if (!win || win.isDestroyed()) return;
  if (isMac) {
    if (win.isVisible()) win.hide();
  } else if (!win.isMinimized()) win.minimize();
}

/** "Fechar" do Modo Mini: some com ele sem trazer o escritório para a frente. */
function closeMini() {
  if (!mini) return;
  autoMiniPaused = true; // não volta sozinho até a pessoa abrir a janela principal de novo
  mini = false;
  miniSuspended = false;
  win?.webContents.send('mini-changed', false);
  if (miniWin && !miniWin.isDestroyed()) {
    miniQuietClose = true;
    miniWin.close(); // o "closed" deixa a janela principal minimizada
  } else parkMainWindow();
  buildMenu();
}

/** "Não incomodar": o Modo Mini some (continua ligado e volta quando o status mudar). */
function suspendMini() {
  if (!mini || miniSuspended || !miniWin || miniWin.isDestroyed()) return;
  miniSuspended = true;
  miniWin.hide();
  parkMainWindow();
  buildMenu();
}

function resumeMini() {
  if (!miniSuspended) return;
  miniSuspended = false;
  if (!mini || !miniWin || miniWin.isDestroyed()) return;
  if (win && win.isVisible() && !win.isMinimized() && win.isFocused()) return setMini(false, true);
  if (win?.isVisible()) win.hide();
  miniWin.showInactive();
  buildMenu();
}

function setupMiniWindow(child: BrowserWindow) {
  if (miniWin && !miniWin.isDestroyed() && miniWin !== child) miniWin.close();
  miniWin = child;
  child.setAlwaysOnTop(true, 'floating');
  showOnAllSpaces(child, true);
  const [w, h] = child.getSize();
  placeMini(w, h);
  // em "Não incomodar" o Modo Mini fica ligado, mas escondido
  miniSuspended = status === 'DND';
  if (!miniSuspended) child.showInactive();
  if (win) {
    if (win.isVisible() && !win.isMinimized()) normalBounds = win.getBounds();
    win.hide();
    if (miniSuspended) parkMainWindow();
  }
  child.on('moved', () => {
    if (!child.isDestroyed() && miniWin === child && !miniDragStart) rememberMiniCorner();
  });
  child.on('closed', () => {
    if (miniWin === child) miniWin = null;
    miniDragStart = null;
    miniSuspended = false;
    if (miniQuietClose) {
      miniQuietClose = false;
      parkMainWindow();
      return;
    }
    if (mini) {
      mini = false;
      win?.webContents.send('mini-changed', false);
      buildMenu();
    }
    showWindow();
  });
  mini = true;
  buildMenu();
}

function setMini(on: boolean, notifyPage: boolean) {
  if (!win || mini === on) return;
  if (on && !inOffice && pageMiniWindow) return;
  mini = on;
  if (!on) miniSuspended = false;
  if (pageMiniWindow) {
    if (on) {
      if (win.isFullScreen()) win.setFullScreen(false);
    } else if (miniWin && !miniWin.isDestroyed()) {
      miniWin.close(); // o "closed" mostra a janela principal de novo
    } else {
      showWindow();
    }
  } else if (on) {
    if (win.isFullScreen()) win.setFullScreen(false);
    if (win.isMinimized()) win.restore();
    normalBounds = win.getBounds();
    const area = screen.getDisplayMatching(normalBounds).workArea;
    win.setMinimumSize(320, 300);
    win.setBounds({ width: 380, height: 460, x: area.x + area.width - 400, y: area.y + area.height - 480 });
    win.setAlwaysOnTop(true, 'floating');
    showOnAllSpaces(win, true);
  } else {
    win.setAlwaysOnTop(false);
    showOnAllSpaces(win, false);
    win.setMinimumSize(...NORMAL_MIN);
    if (normalBounds) win.setBounds(normalBounds);
  }
  if (notifyPage) win.webContents.send('mini-changed', on);
  buildMenu();
}

function setAutoMini(on: boolean) {
  cfg.autoMini = on;
  saveConfig();
  buildMenu();
}

/** Dá para entrar no Modo Mini automático agora? */
function autoMiniReady() {
  return Boolean(win && !mini && cfg.autoMini && inOffice && pageMiniWindow && !win.isFullScreen() && status !== 'DND' && !autoMiniPaused && !pageBusy);
}

function scheduleAutoMini() {
  clearTimeout(autoMiniTimer);
  autoMiniTimer = setTimeout(() => {
    if (!autoMiniReady() || !win?.isVisible() || win.isMinimized()) return;
    // o foco foi para outra janela do próprio app (escolher tela, caixinha da barra de menus): não entra
    if (BrowserWindow.getFocusedWindow()) return;
    setMini(true, true);
  }, 700);
}

// ---------- ícone e caixinha na barra de menus / bandeja ----------
function trayState() {
  return { office: inOffice, status, autoMini: cfg.autoMini, mini, version: app.getVersion(), productName: branding.productName, platform: process.platform };
}

function refreshTray() {
  if (tray) {
    tray.setImage(trayIcon(inOffice ? STATUS_RGB[status] : null));
    tray.setToolTip(inOffice ? `${branding.productName} — ${inOffice} · ${STATUS_LABEL[status]}` : branding.productName);
  }
  if (trayWin && !trayWin.isDestroyed()) trayWin.webContents.send('tray:state', trayState());
}

const TRAY_W = 320;
function createTrayWindow() {
  trayWin = new BrowserWindow({
    width: TRAY_W,
    height: 420,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: branding.productName,
    ...(isMac ? { type: 'panel' as const } : {}),
    webPreferences: { preload: path.join(__dirname, 'tray-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  showOnAllSpaces(trayWin, true);
  trayWin.on('blur', hideTrayWindow);
  trayWin.on('closed', () => {
    trayWin = null;
  });
  void trayWin.loadFile(path.join(__dirname, '../assets/tray.html'));
}

function hideTrayWindow() {
  if (!trayWin || trayWin.isDestroyed() || !trayWin.isVisible()) return;
  trayWin.hide();
  trayHiddenAt = Date.now();
}

function placeTrayWindow() {
  if (!tray || !trayWin) return;
  const t = tray.getBounds();
  const [w, h] = trayWin.getSize();
  const display = screen.getDisplayNearestPoint({ x: Math.round(t.x + t.width / 2), y: Math.round(t.y + t.height / 2) });
  const a = display.workArea;
  let x = Math.round(t.x + t.width / 2 - w / 2);
  // barra no topo (Mac) → abre para baixo; barra de tarefas embaixo (Windows) → abre para cima
  let y = t.y < display.bounds.y + display.bounds.height / 2 ? Math.round(t.y + t.height + 2) : Math.round(t.y - h - 2);
  if (!t.width) {
    // alguns ambientes não informam a posição do ícone: canto da área de trabalho
    x = a.x + a.width - w - 8;
    y = isMac ? a.y + 4 : a.y + a.height - h - 8;
  }
  x = Math.max(a.x + 4, Math.min(x, a.x + a.width - w - 4));
  y = Math.max(a.y, Math.min(y, a.y + a.height - h));
  trayWin.setPosition(x, y);
}

function toggleTrayWindow() {
  if (!trayWin || trayWin.isDestroyed()) createTrayWindow();
  if (!trayWin) return;
  if (trayWin.isVisible()) return hideTrayWindow();
  // o clique no ícone tira o foco da caixinha (que se fecha) antes de chegar aqui: não reabre
  if (Date.now() - trayHiddenAt < 300) return;
  trayWin.webContents.send('tray:state', trayState());
  placeTrayWindow();
  trayWin.show();
  trayWin.focus();
}

/** "Fechar tudo": encerra o app por completo (janela, Modo Mini, bandeja e processos em segundo plano). */
function quitAll() {
  quitting = true;
  hideTrayWindow();
  app.quit();
  // se alguma janela segurar o fechamento, força a saída em seguida
  setTimeout(() => app.exit(0), 3000);
}

function setupTray() {
  try {
    tray = new Tray(trayIcon(null));
  } catch {
    return;
  }
  tray.on('click', toggleTrayWindow);
  tray.on('right-click', toggleTrayWindow);
  createTrayWindow();
  ipcMain.handle('tray:state', (e) => (e.sender === trayWin?.webContents ? trayState() : null));
  ipcMain.on('tray:action', (e, action: string, arg?: unknown) => {
    if (!trayWin || e.sender !== trayWin.webContents) return;
    switch (action) {
      case 'status':
        if (inOffice && typeof arg === 'string' && arg in STATUS_LABEL) sendStatus(arg as Status);
        break;
      case 'auto-mini':
        setAutoMini(Boolean(arg));
        break;
      case 'mini':
        if (inOffice || mini) setMini(Boolean(arg), true);
        break;
      case 'leave':
        hideTrayWindow();
        if (mini) setMini(false, true);
        else showWindow();
        win?.webContents.send('leave-office');
        break;
      case 'open':
        hideTrayWindow();
        showWindow();
        break;
      case 'settings':
        hideTrayWindow();
        showWindow();
        win?.webContents.send('open-settings');
        break;
      case 'updates':
        hideTrayWindow();
        showWindow();
        void checkUpdates(true, true);
        break;
      case 'quit':
        quitAll();
        break;
      case 'close':
        hideTrayWindow();
        break;
      case 'resize': {
        const h = Math.round(Number(arg));
        if (!Number.isFinite(h) || h < 100 || h > 900) return;
        const [w, cur] = trayWin.getSize();
        if (cur === h) return;
        trayWin.setSize(w, h);
        if (trayWin.isVisible()) placeTrayWindow();
        break;
      }
    }
  });
}

// ---------- pop-up de aceno ----------
// Com o app em segundo plano (outra janela na frente, minimizado ou no Modo Mini) o aceno aparece
// numa janela própria, no meio da tela onde está o mouse e por cima de tudo, sem roubar o foco de
// quem está digitando em outro app. Em "Não incomodar" nada aparece. O som toca pela página.
const WAVE_W = 380;

const clip = (v: unknown, max: number) => String(v ?? '').slice(0, max);

function sanitizeWave(w: unknown): WavePayload | null {
  if (!w || typeof w !== 'object') return null;
  const o = w as Record<string, unknown>;
  const from = clip(o.from, 64);
  if (!/^[\w-]+$/.test(from)) return null;
  const labels = (o.labels ?? {}) as Record<string, unknown>;
  const avatar = typeof o.avatar === 'string' && o.avatar.length < 300_000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(o.avatar) ? o.avatar : '';
  return {
    from,
    name: clip(o.name, 80),
    title: clip(o.title, 160),
    avatar,
    labels: { goto: clip(labels.goto, 40) || 'Ir até lá', back: clip(labels.back, 40) || 'Acenar de volta', close: clip(labels.close, 40) || 'Fechar' },
  };
}

function createWaveWindow() {
  waveReady = false;
  const w = new BrowserWindow({
    width: WAVE_W,
    height: 180,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    title: `${branding.productName} — Aceno`,
    ...(isMac ? { type: 'panel' as const } : {}),
    webPreferences: { preload: path.join(__dirname, 'wave-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  waveWin = w;
  // acima do Modo Mini e de apps em tela cheia, em todas as mesas (Spaces)
  w.setAlwaysOnTop(true, 'pop-up-menu');
  showOnAllSpaces(w, true);
  w.on('closed', () => {
    if (waveWin !== w) return;
    waveWin = null;
    waveReady = false;
  });
  void w.loadFile(path.join(__dirname, '../assets/wave.html'));
}

/** Fecha a janela do pop-up (um aceno que chegar logo depois abre uma nova). */
function closeWaveWindow() {
  clearTimeout(wavePending);
  wavePending = undefined;
  const w = waveWin;
  waveWin = null;
  waveReady = false;
  if (w && !w.isDestroyed()) w.close();
}

/** Centraliza o pop-up na tela onde está o mouse (é para onde a pessoa está olhando). */
function placeWave(height?: number) {
  if (!waveWin || waveWin.isDestroyed()) return;
  const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const h = Math.max(80, Math.min(Math.round(height ?? waveWin.getSize()[1]), a.height - 40));
  waveWin.setBounds({ x: Math.round(a.x + (a.width - WAVE_W) / 2), y: Math.round(a.y + (a.height - h) / 2), width: WAVE_W, height: h });
}

function showWave(w: WavePayload) {
  if (status === 'DND') return;
  if (!waveWin || waveWin.isDestroyed()) createWaveWindow();
  if (!waveWin) return;
  if (!waveReady) {
    waveQueue.push(w);
    return;
  }
  waveWin.webContents.send('wave:show', w);
  if (waveWin.isVisible()) {
    waveWin.moveTop();
    return;
  }
  // aparece quando a página disser a altura (sem pular de lugar); se demorar, aparece assim mesmo
  clearTimeout(wavePending);
  wavePending = setTimeout(() => revealWave(), 300);
}

function revealWave(height?: number) {
  clearTimeout(wavePending);
  wavePending = undefined;
  if (!waveWin || waveWin.isDestroyed()) return;
  placeWave(height);
  waveWin.showInactive();
  waveWin.moveTop();
}

function hideWave() {
  waveQueue.length = 0;
  closeWaveWindow();
}

function setupWave() {
  ipcMain.on('wave-popup', (e, w: unknown) => {
    if (!fromApp(e) || e.sender !== win?.webContents) return;
    const payload = sanitizeWave(w);
    if (payload) showWave(payload);
  });
  ipcMain.on('wave:action', (e, action: string, arg?: unknown) => {
    if (!waveWin || waveWin.isDestroyed() || e.sender !== waveWin.webContents) return;
    switch (action) {
      case 'ready':
        waveReady = true;
        for (const w of waveQueue.splice(0)) showWave(w);
        break;
      case 'resize': {
        const h = Math.round(Number(arg));
        if (!Number.isFinite(h) || h < 60 || h > 900) return;
        if (wavePending) revealWave(h);
        else placeWave(h);
        break;
      }
      case 'empty':
        // sem acenos na tela: fecha a janela (não fica um processo parado ocupando memória)
        closeWaveWindow();
        break;
      case 'goto':
        // "Ir até lá": abre o escritório (sai do Modo Mini) e o boneco vai até a pessoa
        showWindow();
        win?.webContents.send('wave-action', { kind: 'goto', from: clip(arg, 64) });
        break;
      case 'back':
        win?.webContents.send('wave-action', { kind: 'back', from: clip(arg, 64) });
        break;
    }
  });
}

// ---------- atualizações ----------
// Windows (e Mac com assinatura da Apple): electron-updater pelo GitHub Releases.
// Mac sem assinatura: o Squirrel.Mac recusa apps ad-hoc, então usamos o MacUpdater (src/mac-updater.ts),
// que baixa, confere, troca o app e apaga os arquivos da atualização sozinho.
let downloaded = false;
let installWhenReady = false;
let notifiedVersion = '';
const sendUpdate = (s: UpdateState) => win?.webContents.send('update-state', s);

function notifyDownloaded(version: string) {
  if (notifiedVersion === version || !Notification.isSupported()) return;
  notifiedVersion = version;
  new Notification({ title: branding.productName, body: `Versão ${version} baixada. Ela será instalada quando você fechar o app.` }).show();
}

const macUpdater =
  isMac && !__MAC_SIGNED__
    ? new MacUpdater(branding.github, branding.appId, {
        onChecking: () => sendUpdate({ status: 'procurando' }),
        onAvailable: (version) => sendUpdate({ status: 'disponível', version }),
        onNotAvailable: () => {
          installWhenReady = false;
          sendUpdate({ status: 'atualizado' });
        },
        onProgress: (p) => sendUpdate({ status: 'baixando', message: `${p}%` }),
        onDownloaded: (version) => {
          downloaded = true;
          sendUpdate({ status: 'pronta para instalar', version });
          if (installWhenReady) installMacNow();
          else notifyDownloaded(version);
        },
        onError: (message) => {
          installWhenReady = false;
          sendUpdate({ status: 'erro', message });
        },
      })
    : null;

function installMacNow() {
  if (!macUpdater?.install(true)) return;
  quitting = true;
  app.quit();
}

function setupUpdater() {
  if (macUpdater) {
    if (app.isPackaged) macUpdater.cleanup();
    return;
  }
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate({ status: 'procurando' }));
  autoUpdater.on('update-available', (i) => sendUpdate({ status: 'disponível', version: i.version }));
  autoUpdater.on('update-not-available', () => {
    installWhenReady = false;
    sendUpdate({ status: 'atualizado' });
  });
  autoUpdater.on('download-progress', (p) => sendUpdate({ status: 'baixando', message: `${Math.round(p.percent)}%` }));
  autoUpdater.on('update-downloaded', (i) => {
    downloaded = true;
    sendUpdate({ status: 'pronta para instalar', version: i.version });
    if (installWhenReady) {
      quitting = true;
      autoUpdater.quitAndInstall(true, true);
    } else notifyDownloaded(i.version);
  });
  autoUpdater.on('error', (e) => {
    installWhenReady = false;
    sendUpdate({ status: 'erro', message: e.message });
  });
}

async function checkUpdates(auto: boolean, interactive = false) {
  if (!app.isPackaged) return sendUpdate({ status: 'modo de desenvolvimento' });
  if (macUpdater) {
    await macUpdater.check(auto || interactive);
    if (interactive && win) {
      const v = macUpdater.downloadedVersion;
      if (v) {
        const r = await dialog.showMessageBox(win, {
          type: 'info',
          buttons: ['Reiniciar agora', 'Ao fechar o app'],
          defaultId: 0,
          cancelId: 1,
          message: `Versão ${v} pronta para instalar`,
          detail: 'O app fecha, atualiza e abre de novo em alguns segundos.',
        });
        if (r.response === 0) installMacNow();
      } else if (!downloaded) void dialog.showMessageBox(win, { type: 'info', message: 'Você já está na versão mais recente.' });
    }
    return;
  }
  autoUpdater.autoDownload = auto || interactive;
  try {
    await autoUpdater.checkForUpdates();
  } catch (e) {
    sendUpdate({ status: 'erro', message: (e as Error).message });
  }
}

/** "Atualizar todos agora": recarrega o cliente na hora e, se houver, instala a nova versão do app. */
function installUpdateNow() {
  win?.webContents.reloadIgnoringCache();
  if (!app.isPackaged) return;
  if (macUpdater) {
    if (macUpdater.downloadedVersion) return installMacNow();
    installWhenReady = true;
    void macUpdater.check(true);
    return;
  }
  if (downloaded) {
    quitting = true;
    autoUpdater.quitAndInstall(true, true);
    return;
  }
  installWhenReady = true;
  autoUpdater.autoDownload = true;
  autoUpdater.checkForUpdates().catch(() => {
    installWhenReady = false;
  });
}

// ---------- energia: tampa fechada, suspensão, desligar e inatividade ----------
// Quando o computador vai dormir, a página tira o avatar do escritório na hora (e o painel do ADM
// registra o motivo). Ao acordar, ela entra de novo sozinha.
type PowerEvent = { type: 'suspend'; reason: 'lid' | 'sleep_idle' | 'sleep' | 'shutdown'; idleSec: number } | { type: 'resume' };
/** Sem mexer no mouse nem no teclado por este tempo = inativo (o mesmo IDLE_AFTER_MS do painel). */
const IDLE_SEC = 300;
/** Já estava parado há tanto tempo quando o computador dormiu: suspensão por inatividade. */
const SLEEP_IDLE_SEC = 60;
let hasBattery: boolean | null = null;

function sendPower(ev: PowerEvent) {
  if (win && !win.isDestroyed()) win.webContents.send('power', ev);
}

/** Mac: a tampa está fechada? (sensor "clamshell" do sistema). null se não deu para saber. */
function macLidClosed(): boolean | null {
  if (!isMac) return null;
  try {
    const out = execFileSync('/usr/sbin/ioreg', ['-r', '-k', 'AppleClamshellState', '-d', '1'], { encoding: 'utf8', timeout: 1000 });
    const m = /"AppleClamshellState"\s*=\s*(Yes|No)/.exec(out);
    return m ? m[1] === 'Yes' : null;
  } catch {
    return null;
  }
}

/**
 * Por que o computador está indo dormir. Mac: lê o sensor da tampa. Windows e Linux não informam a
 * tampa ao app: num notebook (tem bateria), dormir logo depois de usado é, quase sempre, a tampa.
 */
function sleepReason(idleSec: number): 'lid' | 'sleep_idle' | 'sleep' {
  const lid = macLidClosed();
  if (lid === true) return 'lid';
  if (idleSec >= SLEEP_IDLE_SEC) return 'sleep_idle';
  if (lid === false) return 'sleep';
  return hasBattery ? 'lid' : 'sleep';
}

function setupPower() {
  if (process.platform === 'win32') {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Battery | Measure-Object).Count'], { timeout: 15000, windowsHide: true }, (err, out) => {
      if (!err) hasBattery = Number(String(out).trim()) > 0;
    });
  } else if (process.platform === 'linux') {
    try {
      hasBattery = fs.readdirSync('/sys/class/power_supply').some((n) => n.startsWith('BAT'));
    } catch {}
  }
  powerMonitor.on('suspend', () => {
    const idleSec = powerMonitor.getSystemIdleTime();
    sendPower({ type: 'suspend', reason: sleepReason(idleSec), idleSec });
  });
  powerMonitor.on('resume', () => sendPower({ type: 'resume' }));
  powerMonitor.on('shutdown', () => sendPower({ type: 'suspend', reason: 'shutdown', idleSec: powerMonitor.getSystemIdleTime() }));
  // inatividade: confere a cada 15 s há quanto tempo ninguém mexe no mouse/teclado
  setInterval(() => {
    if (!win || win.isDestroyed()) return;
    const idleSec = powerMonitor.getSystemIdleTime();
    win.webContents.send('idle-state', { idle: idleSec >= IDLE_SEC, idleSec });
  }, 15000);
}

// ---------- mensagens da página ----------
function setupIpc() {
  ipcMain.on('get-info', (e) => {
    e.returnValue = { version: app.getVersion(), platform: process.platform };
  });
  ipcMain.on('set-status', (e, s: Status) => {
    if (!fromApp(e) || !(s in STATUS_LABEL)) return;
    status = s;
    if (s === 'DND') {
      suspendMini();
      hideWave();
    } else resumeMini();
    buildMenu();
  });
  ipcMain.on('set-mini', (e, on: boolean) => fromApp(e) && setMini(Boolean(on), false));
  // Painel do ADM / configurações abertos: clicar fora ou minimizar não joga a janela no Modo Mini
  ipcMain.on('set-busy', (e, busy: unknown) => {
    if (!fromApp(e) || e.sender !== win?.webContents) return;
    pageBusy = Boolean(busy);
    if (pageBusy) clearTimeout(autoMiniTimer);
  });
  // a página informa em que escritório está (null = saiu); só o cliente novo manda isto
  ipcMain.on('set-office', (e, name: unknown) => {
    if (!fromApp(e) || e.sender !== win?.webContents) return;
    inOffice = typeof name === 'string' && name ? name.slice(0, 80) : null;
    pageMiniWindow = true;
    if (!inOffice && mini) setMini(false, true);
    buildMenu();
  });
  ipcMain.on('mini-size', (e, w: number, h: number, anchor?: unknown) => {
    if (!fromApp(e) || e.sender !== win?.webContents || !Number.isFinite(w) || !Number.isFinite(h)) return;
    placeMini(w, h, ANCHORS.has(anchor as Anchor) ? (anchor as Anchor) : undefined);
  });
  ipcMain.on('mini-close', (e) => fromApp(e) && e.sender === win?.webContents && closeMini());
  ipcMain.on('mini-drag', (e, phase: unknown) => fromApp(e) && e.sender === win?.webContents && dragMini(String(phase)));
  ipcMain.on('check-updates', (e, auto: boolean) => fromApp(e) && void checkUpdates(Boolean(auto)));
  ipcMain.on('install-update-now', (e) => fromApp(e) && installUpdateNow());
  ipcMain.on('notify', (e, title: string, body: string) => {
    if (!fromApp(e) || !Notification.isSupported() || win?.isFocused()) return;
    const n = new Notification({ title: String(title).slice(0, 80), body: String(body).slice(0, 240) });
    n.on('click', showWindow);
    n.show();
  });
  ipcMain.on('change-server', (e) => fromApp(e) && showLocal('change'));
  // só as páginas locais do app (tela offline) podem trocar o endereço do servidor
  ipcMain.on('local:retry', (e) => fromLocalPage(e) && loadServer());
  ipcMain.on('local:set-server', (e, url: string) => {
    if (!fromLocalPage(e)) return;
    const next = normalizeUrl(String(url));
    if (!next) return;
    cfg.serverUrl = next;
    saveConfig();
    loadServer();
  });
}

// ---------- ciclo de vida ----------
// Áudio da call: o filtro de voz do microfone (rede neural) pode iniciar sem esperar um clique.
// O cancelamento do som do computador vem do próprio microfone (echoCancellation 'all', Chromium 141+):
// usa como referência tudo o que o sistema toca — este app, música, vídeos e outros apps —, então nada
// disso vaza na call. No Mac (14.2+) o sistema pede a permissão "Gravação de áudio do sistema".
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.setAppUserModelId(branding.appId);
  void app.whenReady().then(async () => {
    loadConfig();
    setupPermissions();
    setupIpc();
    setupWave();
    setupPower();
    setupUpdater();
    setupTray();
    buildMenu();
    createWindow();
    if (isMac) {
      // pede câmera e microfone ao sistema já na primeira abertura
      await systemPreferences.askForMediaAccess('microphone').catch(() => false);
      await systemPreferences.askForMediaAccess('camera').catch(() => false);
    }
    app.on('activate', () => (mini ? setMini(false, true) : showWindow()));
  });
  app.on('before-quit', () => {
    quitting = true;
    // Mac sem assinatura: atualização baixada é instalada ao fechar, como no Windows
    macUpdater?.install(false);
  });
  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });
}
