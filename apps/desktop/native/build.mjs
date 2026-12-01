// SPDX-License-Identifier: AGPL-3.0-only
// Compila o "imp-audio", o programinha que captura o som do compartilhamento de tela:
//  - Mac: Swift (Core Audio tap), um binário por arquitetura (arm64 e x64) — o build universal junta os dois;
//  - Windows: C++ (WASAPI), com o compilador da Microsoft (cl.exe) no PATH (no GitHub Actions: ilammy/msvc-dev-cmd).
// Saída em native/bin/<plataforma>-<arquitetura>/, de onde o electron-builder copia para o app.
// Em outros sistemas não faz nada (o app segue sem o som nativo da tela).
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const bin = (dir) => {
  const out = path.join(here, 'bin', dir);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  return out;
};
const run = (cmd, args, opts = {}) => {
  console.log(`  • ${cmd} ${args.join(' ')}`);
  execFileSync(cmd, args, { stdio: 'inherit', ...opts });
};

if (process.platform === 'darwin') {
  const src = path.join(here, 'mac', 'imp-audio.swift');
  for (const [arch, triple] of [
    ['arm64', 'arm64-apple-macos12'],
    ['x64', 'x86_64-apple-macos12'],
  ]) {
    const out = path.join(bin(`darwin-${arch}`), 'imp-audio');
    run('xcrun', ['swiftc', '-O', '-target', triple, src, '-o', out]);
    // assinatura ad-hoc (o arm64 não roda sem); com certificado, o electron-builder assina de novo
    run('codesign', ['--force', '--sign', '-', out]);
  }
} else if (process.platform === 'win32') {
  const out = bin('win32-x64');
  run('cl', ['/nologo', '/O2', '/EHsc', '/MT', '/std:c++17', '/W3', '/DUNICODE', '/D_UNICODE', path.join(here, 'win', 'imp-audio.cpp'), `/Fo${out}\\`, `/Fe${path.join(out, 'imp-audio.exe')}`, '/link', '/SUBSYSTEM:CONSOLE']);
  rmSync(path.join(out, 'imp-audio.obj'), { force: true });
} else {
  console.log('  • imp-audio: só Mac e Windows (pulado)');
}
