// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { parseNameLabels, showAvatarNames, showDeskNames } from '../src/game/labels';

describe('nomes no mapa', () => {
  it('sem escolha salva (ou valor estranho) mostra tudo', () => {
    expect(parseNameLabels(null)).toBe('all');
    expect(parseNameLabels('x')).toBe('all');
    expect(parseNameLabels('hover')).toBe('hover');
  });
  it('cada opção mostra o que promete', () => {
    expect([showAvatarNames('all'), showDeskNames('all')]).toEqual([true, true]);
    expect([showAvatarNames('desks'), showDeskNames('desks')]).toEqual([false, true]);
    expect([showAvatarNames('avatars'), showDeskNames('avatars')]).toEqual([true, false]);
    expect([showAvatarNames('hover'), showDeskNames('hover')]).toEqual([false, false]);
  });
});
