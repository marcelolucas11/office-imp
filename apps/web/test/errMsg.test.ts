// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { errMsg } from '../src/lib/api';

describe('errMsg', () => {
  it('falha de rede vira texto, e não "[object ProgressEvent]"', () => {
    class FakeEvent {
      constructor(readonly type: string) {}
    }
    const g = globalThis as { Event?: unknown };
    const had = g.Event;
    g.Event = had ?? FakeEvent;
    const E = g.Event as new (t: string) => object;
    try {
      expect(errMsg(new E('error'))).toBe('erro de rede (sem conexão com o servidor)');
      expect(errMsg(new E('timeout'))).toBe('o servidor não respondeu a tempo');
      expect(errMsg(new Error('token inválido'))).toBe('token inválido');
      expect(errMsg({ message: 'seat reservation expired.' })).toBe('seat reservation expired.');
      expect(errMsg('texto')).toBe('texto');
    } finally {
      if (!had) delete g.Event;
    }
  });
});
