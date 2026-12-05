// SPDX-License-Identifier: AGPL-3.0-only
/** Raio de proximidade de fábrica (em tiles). Só Dono/Admin aumentam, nas configurações do escritório. */
export const DEFAULT_INTERACTION_DISTANCE = 2;
export const MIN_INTERACTION_DISTANCE = 1;
export const MAX_INTERACTION_DISTANCE = 10;
export const TICK_MS = 50; // 20 ticks/s
export const STEP_MS = 130; // duração de um passo (tile) do avatar
export const MIN_STEP_INTERVAL_MS = 85; // limite do servidor contra speed hack
export const EMOTES = ['👋', '👍', '❤️', '😂', '🎉', '✋', '👏', '🤔', '🔥', '☕'];
export const EMOTE_MS = 3000;
export const CHAT_MAX_LEN = 1000;
/** Espera entre dois acenos para a mesma pessoa (o pop-up aparece no meio da tela dela). */
export const WAVE_COOLDOWN_MS = 30_000;
export const EXPANSION_THRESHOLD = 0.9;
export const DESKS_PER_BLOCK = 6;
export const FORCE_UPDATE_SECONDS = 30;
export const APP_NAME = 'office-imp';
export const DEFAULT_SERVER_URL = 'https://office-impera.imperaservices.com';
export const GITHUB_REPO = 'marcelolucas11/office-imp';
