// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DESK_AREA_PREFIX,
  DESK_AREA_PROPS,
  DIRS,
  Floor,
  MAX_MAP_SIZE,
  OBJECT_DEFS,
  OBJECT_GROUPS,
  OBJECT_TYPES,
  defaultDeskSeat,
  defaultDeskZone,
  deskAreaSettings,
  deskAreas,
  deskSetups,
  isDesk,
  isDeskType,
  mapDesks,
  objSize,
  objectColors,
  objectGroup,
  rectContains,
  rectsToTiles,
  resizeMap,
  tilesToRects,
  wallMountError,
  type Dir,
  type MapArea,
  type MapObject,
  type ObjectGroup,
  stripDerivedAreas,
  withDeskAreas,
  type OfficeMap,
  type Point,
  type Rect,
} from '@office-imp/shared';
import { Badge, Button, Field, IconButton, Input, Modal, Select, Tabs, Textarea, Toggle, cx } from '@office-imp/ui';
import { objectIcon } from '../game/art/objects';
import { renderFull } from '../game/art/render';
import { FLOOR_COLOR, T, tilesetCanvas } from '../game/art/tiles';
import { useGame } from '../game/store';
import { api, errMsg } from '../lib/api';
import { t } from '../lib/i18n';
import { FLOOR_IDS, WALL_IDS, floorLabel, wallLabel } from './tileLabels';
import { toast } from '../lib/session';
import { ColorTab, ICON_TILE, hasVariants } from './ColorTab';
import { groupLabel } from './groupLabels';
import { SetupPicker } from './SetupPicker';
import { uploadImage } from './Modals';
import { Emo, EmoText, Ico, type IcoName } from '../lib/icons';
import { MOD, isMac } from './kit';

type Tool = 'select' | 'object' | 'floor' | 'wall' | 'erase' | 'fill' | 'area' | 'spawn' | 'target';
const DIR_LABEL: Record<Dir, string> = { down: '↓', left: '←', right: '→', up: '↑' };
const rid = (p: string) => `${p}_${Math.random().toString(36).slice(2, 10)}`;

interface Version {
  id: string;
  authorName: string | null;
  note: string | null;
  published: boolean;
  createdAt: number;
}

/** Editor do escritório: Mapmaker (mapa inteiro) e Build Tool (objetos interativos). */
export default function Mapmaker() {
  const office = useGame((s) => s.office)!;
  // o Mapmaker edita o mapa publicado: a cor e o setup que cada ocupante escolheu (look) não entram nele
  const live = useGame((s) => s.baseMap ?? s.map)!;
  const desks = useGame((s) => s.desks);
  // as áreas das mesas são derivadas das mesas: aparecem na aba "Áreas", mas o que se edita nelas
  // (nome, forma, capacidade…) é gravado nas props da mesa, nunca como área do mapa
  const mapRef = useRef<OfficeMap>(stripDerivedAreas(structuredClone(live)));
  const [rev, setRev] = useState(0);
  const undo = useRef<string[]>([]);
  const redo = useRef<string[]>([]);
  const [tab, setTab] = useState<'build' | 'map' | 'areas' | 'versions'>('build');
  const [tool, setTool] = useState<Tool>('object');
  // arrastando um objeto: a barrinha de ações some até soltar
  const [dragging, setDragging] = useState(false);
  const [floorId, setFloorId] = useState(1);
  const [wallId, setWallId] = useState(1);
  const [objType, setObjType] = useState('whiteboard');
  // aba "Cor": a última cor e o último setup escolhidos por tipo valem para os próximos que forem colocados
  const [placeColors, setPlaceColors] = useState<Record<string, string>>({});
  const [placeSetups, setPlaceSetups] = useState<Record<string, string>>({});
  const [colorHidden, setColorHidden] = useState(false);
  const [openGroups, setOpenGroups] = useState<Partial<Record<ObjectGroup, boolean>>>({});
  const [dir, setDir] = useState<Dir>('down');
  const [eraseFloor, setEraseFloor] = useState(false);
  const [selObj, setSelObj] = useState<string | null>(null);
  const [selArea, setSelArea] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [overlays, setOverlays] = useState(true);
  const [report, setReport] = useState<{ ok: boolean; errors: string[]; warnings: string[]; desks: number } | null>(null);
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [size, setSize] = useState({ w: live.width, h: live.height });
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ start: Point; last: Point; moving?: { dx: number; dy: number } } | null>(null);
  const [box, setBox] = useState<Rect | null>(null);
  const map = mapRef.current;
  const dirty = undo.current.length > 0;

  const bump = () => setRev((r) => r + 1);
  const snapshot = () => {
    undo.current.push(JSON.stringify(mapRef.current));
    if (undo.current.length > 60) undo.current.shift();
    redo.current = [];
  };
  const doUndo = () => {
    const prev = undo.current.pop();
    if (!prev) return;
    redo.current.push(JSON.stringify(mapRef.current));
    mapRef.current = JSON.parse(prev);
    bump();
  };
  const doRedo = () => {
    const next = redo.current.pop();
    if (!next) return;
    undo.current.push(JSON.stringify(mapRef.current));
    mapRef.current = JSON.parse(next);
    bump();
  };

  const selected = map.objects.find((o) => o.id === selObj) ?? null;
  // áreas das mesas como o escritório vai ver (recalculadas a cada edição)
  const deskAreaList = useMemo(() => deskAreas(map), [rev, map]);
  const desksOff = useMemo(() => mapDesks(map).filter((d) => deskAreaSettings(d).off), [rev, map]);
  const selDeskId = selArea?.startsWith(DESK_AREA_PREFIX) ? selArea.slice(DESK_AREA_PREFIX.length) : null;
  const selDesk = selDeskId ? (mapDesks(map).find((d) => d.id === selDeskId) ?? null) : null;
  const area = selDeskId ? (deskAreaList.find((a) => a.deskId === selDeskId) ?? null) : (map.areas.find((a) => a.id === selArea) ?? null);

  // ---------- desenho ----------
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const full = renderFull(overlays ? withDeskAreas(map) : map, { areas: overlays, spawns: overlays, grid: overlays, selectedArea: selArea });
    c.width = full.width;
    c.height = full.height;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(full, 0, 0);
    if (selected && overlays) {
      const { w, h } = objSize(selected);
      ctx.strokeStyle = '#34d399';
      ctx.lineWidth = 2;
      ctx.strokeRect(selected.x * T + 1, selected.y * T + 1, w * T - 2, h * T - 2);
      if (selected.type === 'portal' && Number.isInteger(selected.props?.toX)) {
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(selected.x * T + 16, selected.y * T + 16);
        ctx.lineTo(selected.props!.toX * T + 16, selected.props!.toY * T + 16);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    if (box) {
      ctx.fillStyle = 'rgba(56,189,248,0.25)';
      ctx.fillRect(box.x * T, box.y * T, box.w * T, box.h * T);
    }
  }, [rev, overlays, selArea, selObj, box, map, selected]);

  // ---------- teclado ----------
  // capturado antes da janela: Esc tira a seleção sem fechar o Mapmaker
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) doRedo();
        else doUndo();
        return;
      }
      if (mod && k === 'y') {
        e.preventDefault();
        doRedo();
        return;
      }
      if (typing) return;
      if (mod && k === 'd' && selObj) {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if (mod || e.altKey) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selObj) {
        e.preventDefault();
        deleteSelected();
      } else if (e.key === 'Escape' && (selObj || tool === 'target')) {
        e.preventDefault();
        e.stopPropagation();
        setSelObj(null);
        if (tool === 'target') setTool('select');
      } else if (e.key.startsWith('Arrow') && selObj) {
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        nudgeSelected(dx, dy);
      } else if (k === 'r') {
        rotateSelected();
      } else if (k === 'v') setTool('select');
      else if (k === 'b') setTool('object');
      else if (k === 'e') setTool('erase');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // ---------- ferramentas ----------
  const tileOf = (e: React.MouseEvent): Point => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: Math.floor((e.clientX - r.left) / (T * zoom)), y: Math.floor((e.clientY - r.top) / (T * zoom)) };
  };
  const inside = (p: Point) => p.x >= 0 && p.y >= 0 && p.x < map.width && p.y < map.height;
  const objectAt = (p: Point): MapObject | null => {
    for (let i = map.objects.length - 1; i >= 0; i--) {
      const o = map.objects[i];
      const { w, h } = objSize(o);
      if (rectContains({ x: o.x, y: o.y, w, h }, p.x, p.y)) return o;
    }
    return null;
  };
  const paint = (p: Point) => {
    if (!inside(p)) return;
    const i = p.y * map.width + p.x;
    if (tool === 'floor') map.layers.floor[i] = floorId;
    else if (tool === 'wall') {
      map.layers.walls[i] = wallId;
      if (!map.layers.floor[i]) map.layers.floor[i] = floorId;
    } else if (tool === 'erase') {
      map.layers.walls[i] = 0;
      if (eraseFloor) map.layers.floor[i] = 0;
      map.objects = map.objects.filter((o) => {
        const { w, h } = objSize(o);
        return !rectContains({ x: o.x, y: o.y, w, h }, p.x, p.y);
      });
      map.spawns = map.spawns.filter((s) => s.x !== p.x || s.y !== p.y);
    }
  };
  const fill = (p: Point) => {
    const target = map.layers.floor[p.y * map.width + p.x];
    if (target === floorId) return;
    const stack = [p];
    const seen = new Set<number>();
    while (stack.length) {
      const c = stack.pop()!;
      const i = c.y * map.width + c.x;
      if (!inside(c) || seen.has(i) || map.layers.floor[i] !== target || map.layers.walls[i]) continue;
      seen.add(i);
      map.layers.floor[i] = floorId;
      stack.push({ x: c.x + 1, y: c.y }, { x: c.x - 1, y: c.y }, { x: c.x, y: c.y + 1 }, { x: c.x, y: c.y - 1 });
      if (seen.size > 40000) break;
    }
  };

  /** Move um objeto (a mesa leva junto assento, área e decoração). Objeto de parede não sai da parede. */
  const moveObj = (o: MapObject, x: number, y: number): boolean => {
    const nx = Math.max(0, Math.min(map.width - 1, x));
    const ny = Math.max(0, Math.min(map.height - 1, y));
    if (nx === o.x && ny === o.y) return false;
    if (wallMountError(map, { ...o, x: nx, y: ny })) return false;
    if (isDesk(o) && o.props) {
      const ox = nx - o.x;
      const oy = ny - o.y;
      const seat = o.props.seat as Point | undefined;
      const zone = o.props.zone as Rect | undefined;
      if (seat) o.props.seat = { x: seat.x + ox, y: seat.y + oy };
      if (zone) o.props.zone = { ...zone, x: zone.x + ox, y: zone.y + oy };
      // a área desenhada da mesa anda junto
      const custom = o.props.area as Rect | undefined;
      if (custom) o.props.area = { ...custom, x: custom.x + ox, y: custom.y + oy };
      if (Array.isArray(o.props.areaRects)) o.props.areaRects = (o.props.areaRects as Rect[]).map((r) => ({ ...r, x: r.x + ox, y: r.y + oy }));
      for (const dec of map.objects) {
        if (dec.ownerDeskId === o.id) {
          dec.x += ox;
          dec.y += oy;
        }
      }
    }
    o.x = nx;
    o.y = ny;
    return true;
  };
  const selectedNow = () => mapRef.current.objects.find((o) => o.id === selObj) ?? null;
  const deleteSelected = () => {
    const o = selectedNow();
    if (!o) return;
    snapshot();
    mapRef.current.objects = mapRef.current.objects.filter((x) => x.id !== o.id && x.ownerDeskId !== o.id);
    setSelObj(null);
    bump();
  };
  const rotateSelected = () => {
    const o = selectedNow();
    const next = DIRS[(DIRS.indexOf(o?.dir ?? dir) + 1) % DIRS.length];
    setDir(next);
    if (!o) return;
    snapshot();
    o.dir = next;
    bump();
  };
  const nudgeSelected = (dx: number, dy: number) => {
    const o = selectedNow();
    if (!o) return;
    const before = JSON.stringify(mapRef.current);
    if (moveObj(o, o.x + dx, o.y + dy)) {
      undo.current.push(before);
      if (undo.current.length > 60) undo.current.shift();
      redo.current = [];
      bump();
    }
  };
  /** Cópia ao lado (mesas não: cada mesa tem assento e área próprios — use Colocar). */
  const duplicateSelected = () => {
    const o = selectedNow();
    if (!o || isDesk(o)) return;
    const { w, h } = objSize(o);
    const copy: MapObject = { ...structuredClone(o), id: rid('o') };
    delete copy.ownerDeskId;
    for (const [dx, dy] of [[w, 0], [0, h], [-w, 0], [0, -h]]) {
      const x = o.x + dx;
      const y = o.y + dy;
      if (x < 0 || y < 0 || x + w > map.width || y + h > map.height || wallMountError(map, { ...copy, x, y })) continue;
      snapshot();
      copy.x = x;
      copy.y = y;
      mapRef.current.objects.push(copy);
      setSelObj(copy.id);
      bump();
      return;
    }
    toast(t('mm.dupNoRoom', 'Sem espaço ao lado para a cópia.'), 'info');
  };

  const onDown = (e: React.MouseEvent) => {
    const p = tileOf(e);
    if (!inside(p)) return;
    drag.current = { start: p, last: p };
    if (tool === 'floor' || tool === 'wall' || tool === 'erase') {
      snapshot();
      paint(p);
      bump();
    } else if (tool === 'fill') {
      snapshot();
      fill(p);
      bump();
    } else if (tool === 'object') {
      const def = OBJECT_DEFS[objType];
      if (!def) return;
      // relógio, cortiça, neon, split e plantas de parede: só na face de uma parede
      if (wallMountError(map, { type: objType, x: p.x, y: p.y })) {
        toast(t('mm.wallOnly', '“{{name}}” vai na face de uma parede: clique num bloco de parede que tenha chão logo abaixo.', { name: def.label }), 'error');
        return;
      }
      snapshot();
      const color = placeColors[objType];
      const setup = placeSetups[objType];
      const o: MapObject = {
        id: rid(isDeskType(objType) ? 'desk' : 'o'),
        type: objType,
        x: p.x,
        y: p.y,
        ...(dir !== 'down' ? { dir } : {}),
        ...(color && color !== objectColors(objType)[0]?.id ? { color } : {}),
        ...(setup && setup !== deskSetups(objType)[0]?.id ? { setup } : {}),
      };
      if (isDeskType(objType)) o.props = { seat: defaultDeskSeat(o), zone: defaultDeskZone(o) };
      map.objects.push(o);
      setSelObj(o.id);
      bump();
    } else if (tool === 'select') {
      const o = objectAt(p);
      setSelObj(o?.id ?? null);
      if (o) {
        drag.current.moving = { dx: p.x - o.x, dy: p.y - o.y };
        setDragging(true);
      }
    } else if (tool === 'spawn') {
      snapshot();
      const i = map.spawns.findIndex((s) => s.x === p.x && s.y === p.y);
      if (i >= 0) map.spawns.splice(i, 1);
      else map.spawns.push(p);
      bump();
    } else if (tool === 'target' && selected) {
      snapshot();
      selected.props = { ...(selected.props ?? {}), toX: p.x, toY: p.y };
      setTool('select');
      bump();
    } else if (tool === 'area') setBox({ x: p.x, y: p.y, w: 1, h: 1 });
  };

  const onMove = (e: React.MouseEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = tileOf(e);
    if (p.x === d.last.x && p.y === d.last.y) return;
    d.last = p;
    if (tool === 'floor' || tool === 'wall' || tool === 'erase') {
      paint(p);
      bump();
    } else if (tool === 'select' && d.moving && selected) {
      const before = (d as { snap?: string }).snap ?? JSON.stringify(mapRef.current);
      if (moveObj(selected, p.x - d.moving.dx, p.y - d.moving.dy)) {
        // um passo de "desfazer" por arrasto
        if (!(d as { snap?: string }).snap) {
          (d as { snap?: string }).snap = before;
          undo.current.push(before);
          if (undo.current.length > 60) undo.current.shift();
          redo.current = [];
        }
        bump();
      }
    } else if (tool === 'area') {
      const x = Math.min(d.start.x, p.x);
      const y = Math.min(d.start.y, p.y);
      setBox({ x, y, w: Math.abs(p.x - d.start.x) + 1, h: Math.abs(p.y - d.start.y) + 1 });
    }
  };

  const onUp = (e: React.MouseEvent) => {
    drag.current = null;
    setDragging(false);
    if (tool !== 'area' || !box) return;
    const rect = { x: Math.max(0, box.x), y: Math.max(0, box.y), w: box.w, h: box.h };
    setBox(null);
    snapshot();
    if (area) {
      const tiles = new Map(rectsToTiles(area.rects).map((p) => [`${p.x},${p.y}`, p]));
      for (const p of rectsToTiles([rect])) {
        if (e.altKey) tiles.delete(`${p.x},${p.y}`);
        else tiles.set(`${p.x},${p.y}`, p);
      }
      const rects = tilesToRects([...tiles.values()]);
      if (selDesk) {
        // área de mesa: a forma nova fica na mesa (sem nenhum bloco, a mesa fica sem área)
        const { area: _old, areaRects: _rects, noArea: _off, ...rest } = selDesk.props ?? {};
        selDesk.props = rects.length ? { ...rest, areaRects: rects } : { ...rest, noArea: true };
        if (!rects.length) setSelArea(null);
      } else area.rects = rects;
    } else if (selDesk) {
      // mesa sem área: o retângulo vira a área dela
      const { noArea: _off, area: _old, ...rest } = selDesk.props ?? {};
      selDesk.props = { ...rest, areaRects: [rect] };
    } else {
      const a: MapArea = { id: rid('area'), name: t('mm.newArea', 'Nova sala'), kind: 'private', staffOnly: false, meeting: true, capacity: 8, rects: [rect] };
      map.areas.push(a);
      setSelArea(a.id);
      setTab('areas');
    }
    bump();
  };

  const patchObj = (fn: (o: MapObject) => void) => {
    if (!selected) return;
    snapshot();
    fn(selected);
    bump();
  };
  const patchArea = (fn: (a: MapArea) => void) => {
    if (!area || selDesk) return;
    snapshot();
    fn(area);
    bump();
  };
  /** Muda uma prop da área de uma mesa (gravada na mesa). `undefined` apaga a prop. */
  const patchDeskArea = (props: Record<string, unknown>) => {
    if (!selDesk) return;
    snapshot();
    const next = { ...(selDesk.props ?? {}) };
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined) delete next[k];
      else next[k] = v;
    }
    selDesk.props = next;
    bump();
  };
  const resetDeskArea = (deskId: string, off: boolean) => {
    const d = mapDesks(mapRef.current).find((x) => x.id === deskId);
    if (!d) return;
    snapshot();
    const next = { ...(d.props ?? {}) };
    for (const k of DESK_AREA_PROPS) delete next[k];
    if (off) next.noArea = true;
    d.props = next;
    if (off) setSelArea(null);
    else setSelArea(`${DESK_AREA_PREFIX}${deskId}`);
    bump();
  };
  const setProp = (k: string, v: unknown) => patchObj((o) => (o.props = { ...(o.props ?? {}), [k]: v }));

  // ---------- servidor ----------
  const validate = async () => {
    try {
      const r = await api.post(`/api/offices/${office.id}/map/validate`, { map: mapRef.current });
      setReport(r);
      return r as { ok: boolean };
    } catch (e) {
      toast(errMsg(e), 'error');
      return { ok: false };
    }
  };
  const publish = async () => {
    setBusy(true);
    try {
      const r = await validate();
      if (!r.ok) {
        toast(t('mm.fixFirst', 'Corrija os erros apontados antes de publicar.'), 'error');
        return;
      }
      await api.post(`/api/offices/${office.id}/map`, { map: mapRef.current, note: note.trim() });
      toast(t('mm.published', 'Mapa publicado. Todos já estão vendo a nova versão.'), 'ok');
      useGame.setState({ modal: null });
    } catch (e) {
      toast(errMsg(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const loadVersions = () =>
    api
      .get<Version[]>(`/api/offices/${office.id}/map/versions`)
      .then(setVersions)
      .catch((e) => toast(errMsg(e), 'error'));
  const restore = async (id: string) => {
    if (!confirm(t('mm.restoreAsk', 'Restaurar esta versão? Ela vira a versão publicada (a atual continua no histórico).'))) return;
    try {
      await api.post(`/api/offices/${office.id}/map/versions/${id}/restore`);
      toast(t('mm.restored', 'Versão restaurada.'), 'ok');
      useGame.setState({ modal: null });
    } catch (e) {
      toast(errMsg(e), 'error');
    }
  };
  useEffect(() => {
    if (tab === 'versions' && !versions) void loadVersions();
  }, [tab]);

  const closeAsk = () => {
    if (dirty && !confirm(t('mm.discardAsk', 'Sair sem publicar? As alterações serão perdidas.'))) return;
    useGame.setState({ modal: null });
  };

  const floorTiles = useMemo(() => tilesetCanvas('floor').toDataURL(), []);
  const wallTiles = useMemo(() => tilesetCanvas('walls').toDataURL(), []);
  // o fundo aparece só atrás de desenhos com transparência (a divisória de vidro)
  const swatch = (sheet: string, id: number, active: boolean, label: string, bg: string, onClick: () => void) => (
    <button key={id} type="button" title={label} aria-label={label} onClick={onClick} className={cx('h-9 w-9 rounded-md border-2', active ? 'border-gold' : 'border-line')} style={{ backgroundImage: `url(${sheet})`, backgroundPosition: `-${(id - 1) * T}px 0`, backgroundColor: bg }} />
  );
  const toolBtn = (id: Tool, label: string, title: string, icon?: IcoName, key?: string) => (
    <Button key={id} small variant={tool === id ? 'primary' : 'subtle'} title={key ? `${title} (${key})` : title} onClick={() => setTool(id)} data-testid={`mm-tool-${id}`}>
      {icon ? (
        <>
          <Ico name={icon} size={15} /> {label}
        </>
      ) : (
        <EmoText text={label} />
      )}
    </Button>
  );
  const def = selected ? OBJECT_DEFS[selected.type] : null;
  // look do ocupante da mesa selecionada (cor e setup escolhidos por ele, por cima deste mapa)
  const deskLook = (() => {
    const info = selected && isDesk(selected) ? desks.find((d) => d.id === selected.id) : null;
    if (!info?.look) return null;
    const lk = info.look;
    const type = lk.type ?? selected!.type;
    const what = [
      lk.type ? OBJECT_DEFS[lk.type]?.label : null,
      lk.setup ? deskSetups(type).find((x) => x.id === lk.setup)?.label : null,
      lk.color ? objectColors(type).find((x) => x.id === lk.color)?.label : null,
      lk.chair || lk.chairColor ? t('mm.lookChair', 'cadeira') : null,
      lk.rug ? t('mm.lookRug', 'tapete') : null,
    ]
      .filter(Boolean)
      .join(', ');
    return what ? { name: info.userName ?? t('mm.occupant', 'O ocupante'), what } : null;
  })();
  // aba "Cor": o objeto selecionado; sem seleção, o item da paleta que vai ser colocado
  const colorTarget = selected && hasVariants(selected.type) ? selected : null;
  const placing = !colorTarget && tool === 'object' && hasVariants(objType) ? objType : null;
  const typesByGroup = useMemo(() => Object.fromEntries(OBJECT_GROUPS.map((g) => [g, OBJECT_TYPES.filter((ty) => objectGroup(ty) === g)])) as Record<ObjectGroup, string[]>, []);

  return (
    <Modal title={t('mm.title', 'Mapmaker — {{name}}', { name: office.name })} wide="full" onClose={closeAsk}>
      <div className="flex h-full gap-4" data-testid="mapmaker">
        {/* painel de ferramentas */}
        <div className="flex w-80 shrink-0 flex-col gap-3 overflow-auto pr-1">
          <Tabs
            tabs={[
              { id: 'build', label: t('mm.tabBuild', 'Objetos') },
              { id: 'map', label: t('mm.tabMap', 'Chão e paredes') },
              { id: 'areas', label: t('mm.tabAreas', 'Áreas') },
              { id: 'versions', label: t('mm.tabVersions', 'Versões') },
            ]}
            value={tab}
            onChange={setTab}
          />
          {tab === 'build' ? (
            <>
              <div className="flex flex-wrap gap-1.5">
                {toolBtn('select', t('mm.selectMove', 'Selecionar e mover'), t('mm.selectTip', 'Clique em um objeto para editar; arraste para mover'), 'pointer', 'V')}
                {toolBtn('object', t('mm.placeShort', 'Colocar'), t('mm.placeTip', 'Clique no mapa para colocar o objeto escolhido'), 'plus', 'B')}
                {toolBtn('erase', t('mm.eraseShort', 'Apagar'), t('mm.eraseTip', 'Apaga objetos e paredes do tile'), 'eraser', 'E')}
              </div>
              <Field group label={t('mm.dir', 'Direção (tecla R gira)')}>
                <div className="flex gap-1">
                  {DIRS.map((d) => (
                    <Button key={d} small variant={dir === d ? 'primary' : 'subtle'} onClick={() => setDir(d)}>
                      {DIR_LABEL[d]}
                    </Button>
                  ))}
                </div>
              </Field>
              {OBJECT_GROUPS.map((g) => (
                <details key={g} open={openGroups[g] ?? true} onToggle={(e) => setOpenGroups((o) => ({ ...o, [g]: (e.target as HTMLDetailsElement).open }))} data-testid={`grp-${g}`}>
                  <summary className="mb-1 cursor-pointer select-none text-[11px] font-semibold uppercase tracking-wide text-muted hover:text-ink">
                    {groupLabel(g)} <span className="font-normal normal-case">({typesByGroup[g].length})</span>
                  </summary>
                  <div className="flex flex-wrap gap-1.5">
                    {typesByGroup[g].map((ty) => (
                      <button
                        key={ty}
                        type="button"
                        title={OBJECT_DEFS[ty].label}
                        data-testid={`obj-${ty}`}
                        onClick={() => {
                          setObjType(ty);
                          setTool('object');
                          // a aba "Cor" passa a mostrar o item da paleta (o que vai ser colocado)
                          setSelObj(null);
                        }}
                        className={cx('rounded-lg border p-0.5', objType === ty && tool === 'object' ? 'border-gold bg-gold/10' : 'border-line hover:border-muted')}
                      >
                        <img src={objectIcon(ty, placeColors[ty], placeSetups[ty])} alt={OBJECT_DEFS[ty].label} className={cx('pixel h-10 w-10', ICON_TILE)} />
                      </button>
                    ))}
                  </div>
                </details>
              ))}
            </>
          ) : null}
          {tab === 'map' ? (
            <>
              <div className="flex flex-wrap gap-1.5">
                {toolBtn('floor', t('mm.floor', '▦ Chão'), t('mm.floorTip', 'Pinta o chão (arraste)'))}
                {toolBtn('wall', t('mm.wall', '▮ Parede'), t('mm.wallTip', 'Pinta paredes: bloqueiam a passagem'))}
                {toolBtn('fill', t('mm.fill', '🪣 Preencher'), t('mm.fillTip', 'Troca o chão de toda a região'))}
                {toolBtn('erase', t('mm.erase', '🧽 Apagar'), t('mm.eraseTip', 'Apaga objetos e paredes do tile'))}
                {toolBtn('spawn', t('mm.spawn', '⬤ Entrada'), t('mm.spawnTip', 'Marca/desmarca os pontos onde as pessoas aparecem ao entrar'))}
              </div>
              <Field group label={t('mm.floors', 'Chão')}>
                <div className="flex flex-wrap gap-1.5">{FLOOR_IDS.map((id) => swatch(floorTiles, id, floorId === id, floorLabel(id), FLOOR_COLOR[id], () => (setFloorId(id), tool !== 'fill' && setTool('floor'))))}</div>
                <p className="mt-1 text-xs text-muted">{floorLabel(floorId)}</p>
              </Field>
              <Field group label={t('mm.walls', 'Paredes')}>
                <div className="flex flex-wrap gap-1.5">{WALL_IDS.map((id) => swatch(wallTiles, id, wallId === id, wallLabel(id), FLOOR_COLOR[Floor.Tile], () => (setWallId(id), setTool('wall'))))}</div>
                <p className="mt-1 text-xs text-muted">{wallLabel(wallId)}</p>
              </Field>
              <Toggle checked={eraseFloor} onChange={setEraseFloor} label={t('mm.eraseFloor', 'A borracha também apaga o chão')} />
              <div className="space-y-2 rounded-xl border border-line p-3">
                <p className="text-xs font-semibold text-muted">{t('mm.size', 'Tamanho do mapa (em tiles)')}</p>
                <div className="flex items-center gap-2">
                  <Input type="number" min={5} max={MAX_MAP_SIZE} value={size.w} onChange={(e) => setSize({ ...size, w: Number(e.target.value) })} />
                  ×
                  <Input type="number" min={5} max={MAX_MAP_SIZE} value={size.h} onChange={(e) => setSize({ ...size, h: Number(e.target.value) })} />
                  <Button
                    small
                    variant="ghost"
                    onClick={() => {
                      const w = Math.max(5, Math.min(MAX_MAP_SIZE, Math.round(size.w)));
                      const h = Math.max(5, Math.min(MAX_MAP_SIZE, Math.round(size.h)));
                      snapshot();
                      resizeMap(mapRef.current, w, h);
                      mapRef.current.objects = mapRef.current.objects.filter((o) => o.x < w && o.y < h);
                      mapRef.current.spawns = mapRef.current.spawns.filter((s) => s.x < w && s.y < h);
                      bump();
                    }}
                  >
                    {t('mm.apply', 'Aplicar')}
                  </Button>
                </div>
                <p className="text-[11px] text-muted">{t('mm.sizeHint', 'O mapa cresce para a direita e para baixo; o que já existe não sai do lugar.')}</p>
              </div>
            </>
          ) : null}
          {tab === 'areas' ? (
            <>
              <div className="flex flex-wrap gap-1.5">
                {toolBtn('area', t('mm.areaTool', '▭ Marcar área'), t('mm.areaTip', 'Arraste um retângulo. Com uma área selecionada, soma a ela; com Alt, remove.'))}
                <Button small variant="subtle" onClick={() => setSelArea(null)}>
                  {t('mm.newAreaBtn', '＋ Nova área')}
                </Button>
              </div>
              <p className="text-[11px] text-muted">{t('mm.areaHelp', 'Área privada: só quem está dentro se vê e se ouve. Palco (Spotlight): quem pisa nele fala para o escritório todo.')}</p>
              <div className="space-y-1" data-testid="mm-areas">
                {map.areas.map((a) => (
                  <button key={a.id} type="button" onClick={() => (setSelArea(a.id), setTool('area'))} className={cx('flex w-full items-center justify-between rounded-lg border px-2 py-1.5 text-left text-sm', selArea === a.id ? 'border-gold bg-gold/10' : 'border-line hover:border-muted')}>
                    <span className="truncate">
                      {a.kind === 'spotlight' ? '★ ' : a.staffOnly ? <Emo e="🔒" size={14} /> : ''} 
                      {a.name}
                    </span>
                    <Badge color="gray">{a.kind === 'spotlight' ? t('mm.kindSpot', 'palco') : t('mm.cap', '{{n}} lugares', { n: a.capacity })}</Badge>
                  </button>
                ))}
              </div>
              {deskAreaList.length || desksOff.length ? (
                <div className="space-y-1" data-testid="mm-desk-areas">
                  <p className="pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted">{t('mm.deskAreas', 'Áreas das mesas')}</p>
                  {deskAreaList.map((a) => [
                    <button
                      key={a.id}
                      type="button"
                      data-testid={`mm-desk-area-${a.deskId}`}
                      onClick={() => (setSelArea(a.id), setTool('area'))}
                      className={cx('flex w-full items-center justify-between rounded-lg border px-2 py-1.5 text-left text-sm', selArea === a.id ? 'border-gold bg-gold/10' : 'border-line hover:border-muted')}
                    >
                      <span className="truncate">
                        {a.staffOnly ? <Emo e="🔒" size={14} /> : ''} {a.name}
                      </span>
                      <Badge color="gray">{t('mm.cap', '{{n}} lugares', { n: a.capacity })}</Badge>
                    </button>,
                    selArea === a.id && area && selDesk ? (
                      <div key={`${a.id}-form`} className="space-y-2 rounded-xl border border-line p-3" data-testid="mm-desk-area-form">
                        <p className="text-[11px] leading-snug text-muted">
                          {t('mm.deskAreaHelp', 'Área de conversa da mesa: quem está nela conversa só com quem também está. Com "Marcar área", arraste para aumentar; com Alt, para diminuir.')}
                        </p>
                        <Field label={t('mm.areaName', 'Nome')}>
                          <Input
                            value={typeof selDesk.props?.areaName === 'string' ? selDesk.props.areaName : area.name}
                            placeholder={area.name}
                            data-testid="mm-desk-area-name"
                            onChange={(e) => patchDeskArea({ areaName: e.target.value.slice(0, 60) })}
                          />
                        </Field>
                        <Field label={t('mm.areaCap', 'Capacidade')}>
                          <Input type="number" min={1} max={200} value={area.capacity} onChange={(e) => patchDeskArea({ areaCapacity: Math.max(1, Math.min(200, Math.floor(Number(e.target.value)) || 1)) })} />
                        </Field>
                        <Toggle checked={Boolean(area.meeting)} onChange={(v) => patchDeskArea({ areaMeeting: v || undefined })} label={t('mm.areaMeeting', 'Sala de reunião (permite notas de reunião)')} />
                        <Toggle checked={area.staffOnly} onChange={(v) => patchDeskArea({ areaStaffOnly: v || undefined })} label={t('mm.areaStaff', 'Somente equipe (convidados não entram)')} />
                        <div className="flex flex-wrap gap-1.5">
                          <Button small variant="subtle" onClick={() => resetDeskArea(selDesk.id, false)}>
                            {t('mm.deskAreaAuto', 'Voltar ao padrão (2×2)')}
                          </Button>
                          <Button small variant="danger" data-testid="mm-desk-area-off" onClick={() => resetDeskArea(selDesk.id, true)}>
                            {t('mm.deskAreaOff', 'Tirar a área desta mesa')}
                          </Button>
                        </div>
                      </div>
                    ) : null,
                  ])}
                  {desksOff.map((d) => (
                    <div key={d.id} className="flex items-center justify-between rounded-lg border border-dashed border-line px-2 py-1.5 text-sm text-muted">
                      <span className="truncate">{deskAreaSettings(d).name ?? t('mm.deskNoArea', 'Mesa sem área')}</span>
                      <Button small variant="subtle" onClick={() => resetDeskArea(d.id, false)}>
                        {t('mm.deskAreaRestore', 'Recriar área')}
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}
              {area && !selDesk ? (
                <div className="space-y-2 rounded-xl border border-line p-3">
                  <Field label={t('mm.areaName', 'Nome')}>
                    <Input value={area.name} onChange={(e) => patchArea((a) => (a.name = e.target.value.slice(0, 60)))} />
                  </Field>
                  <Field label={t('mm.areaKind', 'Tipo')}>
                    <Select value={area.kind} onChange={(e) => patchArea((a) => (a.kind = e.target.value as MapArea['kind']))}>
                      <option value="private">{t('mm.kindPrivate', 'Área privada (sala, mesa de conversa)')}</option>
                      <option value="spotlight">{t('mm.kindSpotlight', 'Palco (Spotlight)')}</option>
                    </Select>
                  </Field>
                  {area.kind === 'private' ? (
                    <>
                      <Field label={t('mm.areaCap', 'Capacidade')}>
                        <Input type="number" min={1} max={200} value={area.capacity} onChange={(e) => patchArea((a) => (a.capacity = Math.max(1, Math.min(200, Number(e.target.value) || 1))))} />
                      </Field>
                      <Toggle checked={Boolean(area.meeting)} onChange={(v) => patchArea((a) => (a.meeting = v))} label={t('mm.areaMeeting', 'Sala de reunião (permite notas de reunião)')} />
                      <Toggle checked={area.staffOnly} onChange={(v) => patchArea((a) => (a.staffOnly = v))} label={t('mm.areaStaff', 'Somente equipe (convidados não entram)')} />
                    </>
                  ) : null}
                  <Button
                    small
                    variant="danger"
                    onClick={() => {
                      snapshot();
                      mapRef.current.areas = mapRef.current.areas.filter((a) => a.id !== area.id);
                      setSelArea(null);
                      bump();
                    }}
                  >
                    {t('mm.areaDelete', 'Excluir área')}
                  </Button>
                </div>
              ) : null}
            </>
          ) : null}
          {tab === 'versions' ? (
            <div className="space-y-2">
              <a href={`/api/offices/${office.id}/map/tiled`} className="text-xs text-gold underline">
                {t('mm.tiled', 'Exportar a versão publicada para o Tiled (.json)')}
              </a>
              {(versions ?? []).map((v) => (
                <div key={v.id} className="rounded-lg border border-line p-2 text-xs">
                  <p className="flex items-center justify-between gap-2">
                    <span>{new Date(v.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>
                    {v.published ? <Badge color="green">{t('mm.current', 'publicada')}</Badge> : null}
                  </p>
                  <p className="text-muted">
                    {v.authorName ?? '—'} · {v.note ?? ''}
                  </p>
                  {!v.published ? (
                    <Button small variant="ghost" className="mt-1" onClick={() => void restore(v.id)}>
                      {t('mm.restore', 'Restaurar')}
                    </Button>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {/* propriedades do objeto selecionado */}
          {selected && def ? (
            <div className="space-y-2 rounded-xl border border-ok/50 p-3" data-testid="obj-props">
              <p className="text-xs font-semibold text-ok">{def.label}</p>
              {def.interact ? (
                <Field label={t('mm.pTitle', 'Título')}>
                  <Input value={selected.props?.title ?? ''} onChange={(e) => setProp('title', e.target.value.slice(0, 80))} />
                </Field>
              ) : null}
              {def.interact === 'tv' ? (
                <Field label={t('mm.pYoutube', 'Link do vídeo no YouTube')}>
                  <Input value={selected.props?.url ?? ''} onChange={(e) => setProp('url', e.target.value.trim())} placeholder="https://youtu.be/…" />
                </Field>
              ) : null}
              {def.interact === 'website' || def.interact === 'game' ? (
                <Field label={t('mm.pUrl', 'Endereço (https://…)')}>
                  <Input value={selected.props?.url ?? ''} onChange={(e) => setProp('url', e.target.value.trim())} placeholder="https://" />
                </Field>
              ) : null}
              {def.interact === 'poster' ? (
                <>
                  <Field label={t('mm.pImage', 'Imagem')}>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/gif,image/webp"
                      className="text-xs"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f)
                          uploadImage(f)
                            .then((u) => setProp('url', u))
                            .catch((err) => toast(errMsg(err), 'error'));
                      }}
                    />
                  </Field>
                  {selected.props?.url ? <img src={selected.props.url} alt="" className="max-h-24 rounded" /> : null}
                </>
              ) : null}
              {def.interact === 'note' || def.interact === 'poster' ? (
                <Field label={t('mm.pText', 'Texto')}>
                  <Textarea value={selected.props?.text ?? ''} onChange={(e) => setProp('text', e.target.value.slice(0, 500))} />
                </Field>
              ) : null}
              {def.text ? (
                <Field label={t('mm.pSignText', 'Texto do letreiro (até {{n}} letras)', { n: def.text.max })}>
                  <Input value={selected.props?.text ?? ''} onChange={(e) => setProp('text', e.target.value.slice(0, def.text!.max))} placeholder={def.text.default} maxLength={def.text.max} data-testid="obj-text" />
                </Field>
              ) : null}
              {hasVariants(selected.type) ? <p className="text-[11px] text-muted">{deskSetups(selected.type).length ? t('mm.pColorSetup', 'Cor e setup: nos painéis do canto do mapa.') : t('mm.pColorTab2', 'Cor: no painel do canto do mapa.')}</p> : null}
              {deskLook ? (
                <p className="rounded-lg border border-gold/40 bg-gold/10 p-2 text-[11px] leading-snug" data-testid="obj-desk-look">
                  {t('mm.deskLook', '{{name}} personalizou esta mesa ({{what}}). No escritório essa escolha vale até a mesa ser liberada; aqui você edita o padrão dela.', { name: deskLook.name, what: deskLook.what })}
                </p>
              ) : null}
              {selected.type === 'portal' ? (
                <div className="space-y-1">
                  <p className="text-xs text-muted">{Number.isInteger(selected.props?.toX) ? t('mm.pTarget', 'Destino: {{x}}, {{y}}', { x: selected.props!.toX, y: selected.props!.toY }) : t('mm.pNoTarget', 'Sem destino definido.')}</p>
                  <Button small variant={tool === 'target' ? 'primary' : 'ghost'} onClick={() => setTool('target')}>
                    {t('mm.pPick', 'Clicar no destino')}
                  </Button>
                </div>
              ) : null}
              {def.resizable ? (
                <div className="flex items-center gap-2 text-xs">
                  {t('mm.pSize', 'Tamanho')}
                  <Input type="number" min={1} max={12} value={objSize(selected).w} onChange={(e) => patchObj((o) => (o.w = Math.max(1, Math.min(12, Number(e.target.value) || 1))))} />
                  ×
                  <Input type="number" min={1} max={12} value={objSize(selected).h} onChange={(e) => patchObj((o) => (o.h = Math.max(1, Math.min(12, Number(e.target.value) || 1))))} />
                </div>
              ) : null}
              <Toggle checked={Boolean(selected.props?.above)} onChange={(v) => setProp('above', v)} label={t('mm.pAbove', 'Desenhar acima dos avatares')} />
              <Button small variant="danger" onClick={deleteSelected} data-testid="obj-delete">
                <Ico name="trash" size={14} /> {t('mm.pDelete', 'Excluir objeto')} <kbd className="font-sans text-[11px] opacity-75">Del</kbd>
              </Button>
            </div>
          ) : null}
        </div>

        {/* mapa */}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button small variant="subtle" onClick={doUndo} disabled={!undo.current.length} title={`${MOD}${isMac ? '' : '+'}Z`}>
              <Ico name="undo" size={14} /> {t('mm.undoShort', 'Desfazer')}
            </Button>
            <Button small variant="subtle" onClick={doRedo} disabled={!redo.current.length} title={`${MOD}${isMac ? '' : '+'}Y`}>
              <Ico name="redo" size={14} /> {t('mm.redoShort', 'Refazer')}
            </Button>
            <span className="mx-1 h-5 w-px bg-line" />
            <Button small variant="subtle" onClick={() => setZoom(Math.max(0.25, zoom / 1.5))}>
              −
            </Button>
            <span className="w-12 text-center text-xs text-muted">{Math.round(zoom * 100)}%</span>
            <Button small variant="subtle" onClick={() => setZoom(Math.min(3, zoom * 1.5))}>
              ＋
            </Button>
            <Toggle checked={!overlays} onChange={(v) => setOverlays(!v)} label={t('mm.preview', 'Pré-visualizar')} />
            <span className="text-xs text-muted">{t('mm.stats', '{{w}}×{{h}} · {{d}} mesas · {{a}} áreas', { w: map.width, h: map.height, d: mapDesks(map).length, a: map.areas.length })}</span>
            <span className="ml-auto flex items-center gap-2">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('mm.note', 'Descrição da mudança (opcional)')} className="w-56" maxLength={200} />
              <Button small variant="ghost" onClick={() => void validate()}>
                {t('mm.validate', 'Validar')}
              </Button>
              <Button small onClick={() => void publish()} disabled={busy || !dirty} data-testid="mm-publish">
                {t('mm.publish', 'Publicar')}
              </Button>
            </span>
          </div>
          {report ? (
            <div className={cx('rounded-lg border px-3 py-2 text-xs', report.ok ? 'border-ok/50 text-ok' : 'border-danger/60 text-red-200')}>
              {report.ok ? t('mm.valid', '✓ Mapa válido ({{n}} mesas).', { n: report.desks }) : null}
              {report.errors.map((e) => (
                <p key={e}>✗ {e}</p>
              ))}
              {report.warnings.map((w) => (
                <p key={w} className="text-warn">
                  ⚠ {w}
                </p>
              ))}
            </div>
          ) : null}
          <div className="relative min-h-0 flex-1">
          {colorTarget || placing ? (
            <div className="absolute right-3 top-3 z-10 max-h-[calc(100%-1.5rem)] overflow-y-auto">
              {colorHidden ? (
                <button type="button" onClick={() => setColorHidden(false)} data-testid="color-tab-show" className="rounded-full border border-gold/60 bg-panel/95 px-3 py-1 text-xs font-semibold text-gold shadow-lg">
                  <EmoText text={deskSetups(colorTarget?.type ?? placing ?? '').length ? t('mm.colorSetupShow', '🎨 Cor e setup') : t('mm.colorShow', '🎨 Cor')} />
                </button>
              ) : colorTarget ? (
                // cor e setup são dois painéis separados (o setup só aparece nas mesas de trabalho)
                <div className="flex flex-col items-end gap-2">
                  <ColorTab
                    key={colorTarget.id}
                    type={colorTarget.type}
                    color={colorTarget.color}
                    note={t('mm.colorSelected', 'Objeto selecionado. A escolha vale também para os próximos deste tipo.')}
                    onHide={() => setColorHidden(true)}
                    onColor={(id) => {
                      setPlaceColors((c) => ({ ...c, [colorTarget.type]: id }));
                      patchObj((o) => {
                        if (id === objectColors(o.type)[0]?.id) delete o.color;
                        else o.color = id;
                      });
                    }}
                  />
                  {deskSetups(colorTarget.type).length ? (
                    <SetupPicker
                      key={`setup-${colorTarget.id}`}
                      testid="mm-setup"
                      listClassName="max-h-[min(18rem,30vh)]"
                      type={colorTarget.type}
                      color={colorTarget.color}
                      setup={colorTarget.setup}
                      note={t('mm.setupSelected', 'Mesa selecionada. O setup vale também para as próximas mesas deste tipo.')}
                      onHide={() => setColorHidden(true)}
                      onPick={(id) => {
                        setPlaceSetups((c) => ({ ...c, [colorTarget.type]: id }));
                        patchObj((o) => {
                          if (id === deskSetups(o.type)[0]?.id) delete o.setup;
                          else o.setup = id;
                        });
                      }}
                    />
                  ) : null}
                </div>
              ) : (
                <div className="flex flex-col items-end gap-2">
                  <ColorTab
                    key={placing!}
                    type={placing!}
                    color={placeColors[placing!]}
                    note={t('mm.colorPlace', 'Para os próximos que você colocar.')}
                    onHide={() => setColorHidden(true)}
                    onColor={(id) => setPlaceColors((c) => ({ ...c, [placing!]: id }))}
                  />
                  {deskSetups(placing!).length ? (
                    <SetupPicker
                      key={`setup-${placing!}`}
                      testid="mm-setup"
                      listClassName="max-h-[min(18rem,30vh)]"
                      type={placing!}
                      color={placeColors[placing!]}
                      setup={placeSetups[placing!]}
                      note={t('mm.setupPlace', 'Para as próximas mesas que você colocar.')}
                      onHide={() => setColorHidden(true)}
                      onPick={(id) => setPlaceSetups((c) => ({ ...c, [placing!]: id }))}
                    />
                  ) : null}
                </div>
              )}
            </div>
          ) : null}
          <div className="h-full overflow-auto rounded-xl border border-line bg-black">
            <div className="relative" style={{ width: map.width * T * zoom, height: map.height * T * zoom }}>
            <canvas
              ref={canvas}
              data-testid="mm-canvas"
              onMouseDown={onDown}
              onMouseMove={onMove}
              onMouseUp={onUp}
              onMouseLeave={() => {
                drag.current = null;
                setDragging(false);
                setBox(null);
              }}
              style={{ width: map.width * T * zoom, height: map.height * T * zoom, cursor: tool === 'select' ? (dragging ? 'grabbing' : 'default') : 'crosshair' }}
            />
            {selected && overlays && !dragging && tool !== 'target' ? (
              <SelectionBar
                obj={selected}
                zoom={zoom}
                mapW={map.width}
                label={selected.props?.title || OBJECT_DEFS[selected.type]?.label || selected.type}
                onMove={() => setTool('select')}
                onRotate={rotateSelected}
                onDuplicate={isDesk(selected) ? null : duplicateSelected}
                onDelete={deleteSelected}
                onClose={() => setSelObj(null)}
              />
            ) : null}
            </div>
          </div>
          </div>
          <MapHint tool={tool} selected={Boolean(selected)} placing={OBJECT_DEFS[objType]?.label ?? ''} />
        </div>
      </div>
    </Modal>
  );
}

/** Tecla em destaque nas dicas. */
function K({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded border border-white/15 bg-white/[0.06] px-1 py-px font-sans text-[10px] text-stone-200">{children}</kbd>;
}

/** Dica embaixo do mapa: o que cada clique e cada tecla fazem na ferramenta atual. */
function MapHint({ tool, selected, placing }: { tool: Tool; selected: boolean; placing: string }) {
  const mod = isMac ? '⌘' : 'Ctrl+';
  const sel = (
    <>
      <K>←↑↓→</K> {t('mm.hMove1', 'move 1 bloco')} · <K>R</K> {t('mm.hRotate', 'gira')} · <K>{mod}D</K> {t('mm.hDup', 'duplica')} · <K>Del</K> {t('mm.hDel', 'apaga')} · <K>Esc</K> {t('mm.hDeselect', 'tira a seleção')}
    </>
  );
  let body: React.ReactNode;
  if (tool === 'select') body = selected ? (<>{t('mm.hDrag', 'Arraste o objeto para mover')} · {sel}</>) : t('mm.hSelect', 'Clique num objeto para selecionar e arraste para mover. Depois de selecionar: Del apaga, R gira, setas movem.');
  else if (tool === 'object') body = selected ? (<>{t('mm.hPlaced', 'Clique para colocar outro “{{name}}”.', { name: placing })} {t('mm.hLast', 'O último colocado está selecionado')}: {sel}</>) : t('mm.hPlace', 'Clique no mapa para colocar “{{name}}”. R gira antes de colocar. Para mover algo já colocado, use Selecionar e mover (V).', { name: placing });
  else if (tool === 'erase') body = t('mm.hErase', 'Clique ou arraste para apagar objetos e paredes. Para apagar um objeto só, selecione-o e aperte Del.');
  else if (tool === 'target') body = t('mm.hTarget', 'Clique no lugar de destino do portal. Esc cancela.');
  else return null;
  return (
    <p className="flex flex-wrap items-center gap-x-1 gap-y-1 rounded-lg border border-white/[0.06] bg-panel-2 px-3 py-1.5 text-[11px] text-muted" data-testid="mm-hint">
      <Ico name="keyboard" size={14} className="mr-1" />
      {body}
      <span className="ml-auto">
        <K>V</K> {t('mm.hToolSelect', 'selecionar')} · <K>B</K> {t('mm.hToolPlace', 'colocar')} · <K>E</K> {t('mm.hToolErase', 'apagar')} · <K>{mod}Z</K> {t('mm.hUndo', 'desfaz')}
      </span>
    </p>
  );
}

/** Barrinha de ações em cima do objeto selecionado no mapa (estilo editor de design). */
function SelectionBar({ obj, zoom, mapW, label, onMove, onRotate, onDuplicate, onDelete, onClose }: { obj: MapObject; zoom: number; mapW: number; label: string; onMove: () => void; onRotate: () => void; onDuplicate: (() => void) | null; onDelete: () => void; onClose: () => void }) {
  const { w, h } = objSize(obj);
  const top = obj.y * T * zoom;
  const below = top < 52;
  // alinhada ao objeto, sem sair do mapa pela esquerda ou pela direita
  const nearRight = (obj.x + w) * T * zoom > mapW * T * zoom - 300;
  const horiz = nearRight ? { right: Math.max(4, (mapW - obj.x - w) * T * zoom) } : { left: Math.max(4, obj.x * T * zoom) };
  const vert = below ? { top: (obj.y + h) * T * zoom + 8 } : { top: top - 8, transform: 'translateY(-100%)' };
  const mod = isMac ? '⌘' : 'Ctrl+';
  return (
    <div
      data-testid="mm-selbar"
      className="absolute z-10 flex items-center gap-0.5 whitespace-nowrap rounded-xl border border-white/10 bg-panel/95 p-1 text-stone-100 shadow-[0_10px_28px_rgba(0,0,0,0.55)]"
      style={{ ...horiz, ...vert }}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <span className="max-w-40 truncate px-2 text-xs font-semibold text-gold">{label}</span>
      <span className="mx-0.5 h-5 w-px bg-white/10" />
      <IconButton small label={t('mm.sbMove', 'Mover')} tip={<>{t('mm.sbMoveTip', 'Arraste o objeto ou use as setas')}</>} onClick={onMove} data-testid="mm-sb-move">
        <Ico name="move" size={16} />
      </IconButton>
      <IconButton small label={t('mm.sbRotate', 'Girar')} tip={<>{t('mm.sbRotate', 'Girar')} <kbd>R</kbd></>} onClick={onRotate} data-testid="mm-sb-rotate">
        <Ico name="rotate" size={16} />
      </IconButton>
      {onDuplicate ? (
        <IconButton small label={t('mm.sbDup', 'Duplicar')} tip={<>{t('mm.sbDup', 'Duplicar')} <kbd>{mod}D</kbd></>} onClick={onDuplicate} data-testid="mm-sb-dup">
          <Ico name="copy" size={16} />
        </IconButton>
      ) : null}
      <IconButton small tone="off" label={t('mm.sbDelete', 'Apagar')} tip={<>{t('mm.sbDelete', 'Apagar')} <kbd>Del</kbd></>} onClick={onDelete} data-testid="mm-sb-delete">
        <Ico name="trash" size={16} />
      </IconButton>
      <span className="mx-0.5 h-5 w-px bg-white/10" />
      <IconButton small label={t('mm.sbClose', 'Tirar a seleção')} tip={<>{t('mm.sbClose', 'Tirar a seleção')} <kbd>Esc</kbd></>} onClick={onClose}>
        <Ico name="close" size={15} />
      </IconButton>
    </div>
  );
}
