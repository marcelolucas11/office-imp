// SPDX-License-Identifier: AGPL-3.0-only
// Edição da própria mesa direto no mapa (Build Tool): selecionar, arrastar, mover com as setas e
// apagar as decorações que a pessoa pôs. As mesmas regras do servidor, para não mandar o que ele recusaria.
import { OBJECT_DEFS, deskSeat, deskTopAt, deskZone, mapDesks, objSize, rectContains, type MapObject, type Rect } from '@office-imp/shared';
import { useGame, type GameState } from '../game/store';

export interface MyDeskEdit {
  desk: MapObject;
  zone: Rect;
  seat: { x: number; y: number };
  mine: MapObject[];
}

/** A mesa da pessoa, a área dela e as decorações que ela pôs (ou null sem mesa). */
export function myDeskEdit(g: Pick<GameState, 'map' | 'players' | 'meId'> = useGame.getState()): MyDeskEdit | null {
  const deskId = g.players[g.meId]?.deskId;
  if (!g.map || !deskId) return null;
  const desk = mapDesks(g.map).find((d) => d.id === deskId);
  if (!desk) return null;
  return { desk, zone: deskZone(desk), seat: deskSeat(desk), mine: g.map.objects.filter((o) => o.ownerDeskId === deskId) };
}

/** Decoração da própria mesa no bloco (x, y). */
export function myDecorAt(e: MyDeskEdit, x: number, y: number): MapObject | null {
  for (let i = e.mine.length - 1; i >= 0; i--) {
    const o = e.mine[i];
    const { w, h } = objSize(o);
    if (rectContains({ x: o.x, y: o.y, w, h }, x, y)) return o;
  }
  return null;
}

/** O objeto pode ir para (x, y)? Dentro da área da mesa, fora do assento e de outra peça; sólido não vai no tampo. */
export function decorSpotOk(e: MyDeskEdit, o: MapObject, x: number, y: number): boolean {
  if (!rectContains(e.zone, x, y)) return false;
  if (x === e.seat.x && y === e.seat.y) return false;
  if (e.mine.some((m) => m.id !== o.id && m.x === x && m.y === y)) return false;
  if (OBJECT_DEFS[o.type]?.solid && deskTopAt(e.desk, x, y)) return false;
  return true;
}
