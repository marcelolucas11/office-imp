// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { DEFAULT_OFFICE_SETTINGS, DEFAULT_SOUND_SETTINGS, SOUND_EVENTS, SOUND_STYLES, soundSettings } from '../src';

describe('sons de aviso', () => {
  it('todo evento tem um padrão com um som que existe', () => {
    for (const e of SOUND_EVENTS) {
      const d = DEFAULT_SOUND_SETTINGS.events[e];
      expect(d, e).toBeTruthy();
      expect(SOUND_STYLES).toContain(d.sound);
      expect(d.volume).toBeGreaterThan(0);
    }
    expect(Object.keys(DEFAULT_SOUND_SETTINGS.events).sort()).toEqual([...SOUND_EVENTS].sort());
  });

  it('a mão levantada toca por padrão e o escritório nasce com os sons', () => {
    expect(DEFAULT_SOUND_SETTINGS.events.hand.on).toBe(true);
    expect(DEFAULT_OFFICE_SETTINGS.sounds).toEqual(DEFAULT_SOUND_SETTINGS);
  });

  it('sem nada salvo, devolve o padrão', () => {
    expect(soundSettings(undefined)).toEqual(DEFAULT_SOUND_SETTINGS);
    expect(soundSettings(null)).toEqual(DEFAULT_SOUND_SETTINGS);
    expect(soundSettings('lixo')).toEqual(DEFAULT_SOUND_SETTINGS);
  });

  it('mantém o que a administração escolheu e completa o resto', () => {
    const s = soundSettings({ v: 2, master: 40, events: { hand: { on: false, sound: 'ding', volume: 90 } } });
    expect(s.master).toBe(40);
    expect(s.events.hand).toEqual({ on: false, sound: 'ding', volume: 90 });
    expect(s.events.wave).toEqual(DEFAULT_SOUND_SETTINGS.events.wave);
  });

  it('corrige valores inválidos', () => {
    const s = soundSettings({ v: 2, master: 500, events: { wave: { on: 'sim', sound: 'trombone', volume: -3 }, msgDm: { volume: 33.6 } } });
    expect(s.master).toBe(100);
    expect(s.events.wave).toEqual({ on: DEFAULT_SOUND_SETTINGS.events.wave.on, sound: DEFAULT_SOUND_SETTINGS.events.wave.sound, volume: 0 });
    expect(s.events.msgDm.volume).toBe(34);
  });

  it('volume geral: o nível de antes agora é 25% (salvo na 1.18 vira 1/4)', () => {
    expect(DEFAULT_SOUND_SETTINGS.master).toBe(25);
    expect(soundSettings({ master: 100 }).master).toBe(25);
    expect(soundSettings({ master: 80, events: { hand: { on: true, sound: 'bloop', volume: 70 } } })).toMatchObject({ v: 2, master: 20 });
    expect(soundSettings({ v: 2, master: 100 }).master).toBe(100);
    expect(soundSettings(soundSettings({ master: 60 })).master).toBe(15);
  });

  it('os sons novos são aceitos', () => {
    expect(SOUND_STYLES.length).toBeGreaterThanOrEqual(50);
    expect(new Set(SOUND_STYLES).size).toBe(SOUND_STYLES.length);
    expect(soundSettings({ v: 2, events: { hand: { on: true, sound: 'palmas', volume: 50 } } }).events.hand.sound).toBe('palmas');
  });
});
