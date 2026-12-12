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
    const s = soundSettings({ master: 40, events: { hand: { on: false, sound: 'ding', volume: 90 } } });
    expect(s.master).toBe(40);
    expect(s.events.hand).toEqual({ on: false, sound: 'ding', volume: 90 });
    expect(s.events.wave).toEqual(DEFAULT_SOUND_SETTINGS.events.wave);
  });

  it('corrige valores inválidos', () => {
    const s = soundSettings({ master: 500, events: { wave: { on: 'sim', sound: 'trombone', volume: -3 }, msgDm: { volume: 33.6 } } });
    expect(s.master).toBe(100);
    expect(s.events.wave).toEqual({ on: DEFAULT_SOUND_SETTINGS.events.wave.on, sound: DEFAULT_SOUND_SETTINGS.events.wave.sound, volume: 0 });
    expect(s.events.msgDm.volume).toBe(34);
  });
});
