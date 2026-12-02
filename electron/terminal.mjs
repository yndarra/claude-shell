// Терминал справа (как в десктопе) и команды «!» в поле ввода (как bash-режим терминального
// Claude Code).
//
// Терминал — настоящий псевдотерминал (ConPTY через @lydell/node-pty, готовые сборки без
// компиляции) с PowerShell в папке сессии. На каждую сессию — свой терминал; он живёт,
// пока открыто приложение, а последние 300 КБ экрана хранятся, чтобы при переключении
// сессий терминал показывался с тем же содержимым.
//
// Команда «!» выполняется один раз в Git Bash (как Bash у Claude Code; если его нет —
// в PowerShell) и возвращает вывод: его увидит Claude вместе со следующим сообщением.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import ptyPkg from '@lydell/node-pty';
import { HOME } from './env.mjs';

const MAX_BUFFER = 300_000;
const BANG_TIMEOUT_MS = 120_000;
const BANG_MAX_OUTPUT = 4 * 1024 * 1024;

/** Окружение для оболочки: как у пользователя, но без переменных десктопного Claude. */
function shellEnv() {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_') || k.startsWith('ELECTRON_')) continue;
    env[k] = v;
  }
  return env;
}

/** Git Bash: тот же, что у Claude Code (CLAUDE_CODE_GIT_BASH_PATH или стандартная установка Git). */
function gitBash() {
  const candidates = [process.env.CLAUDE_CODE_GIT_BASH_PATH, 'C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe'];
  return candidates.find((p) => p && fs.existsSync(p)) ?? null;
}

/** PowerShell 7, если установлен, иначе встроенный Windows PowerShell. */
function powershell() {
  const pwsh = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'PowerShell', '7', 'pwsh.exe');
  return fs.existsSync(pwsh) ? pwsh : 'powershell.exe';
}

export class Terminals {
  /** @param {(ev: any) => void} emit */
  constructor(emit) {
    this.emit = emit;
    /** @type {Map<string, { pty: any, buffer: string, cwd: string }>} */
    this.map = new Map();
  }

  /** Открыть (или подключиться к уже открытому) терминалу. Возвращает накопленный экран. */
  open(id, cwd, cols, rows) {
    const cur = this.map.get(id);
    if (cur) {
      this.resize(id, cols, rows);
      return { buffer: cur.buffer, reused: true };
    }
    const dir = cwd && fs.existsSync(cwd) ? cwd : HOME;
    const shell = powershell();
    const p = ptyPkg.spawn(shell, ['-NoLogo'], { name: 'xterm-256color', cols: Math.max(20, cols | 0), rows: Math.max(5, rows | 0), cwd: dir, env: shellEnv() });
    const t = { pty: p, buffer: '', cwd: dir };
    this.map.set(id, t);
    p.onData((d) => {
      t.buffer = (t.buffer + d).slice(-MAX_BUFFER);
      this.emit({ kind: 'pty-data', id, data: d });
    });
    p.onExit(() => {
      if (this.map.get(id) === t) this.map.delete(id);
      this.emit({ kind: 'pty-exit', id });
    });
    return { buffer: '', reused: false };
  }

  write(id, data) {
    this.map.get(id)?.pty.write(data);
  }

  resize(id, cols, rows) {
    try {
      this.map.get(id)?.pty.resize(Math.max(20, cols | 0), Math.max(5, rows | 0));
    } catch {}
  }

  kill(id) {
    const t = this.map.get(id);
    if (!t) return;
    this.map.delete(id);
    try {
      t.pty.kill();
    } catch {}
  }

  killAll() {
    for (const id of [...this.map.keys()]) this.kill(id);
  }
}

/**
 * Команда «!»: выполнить один раз в папке сессии и вернуть вывод.
 * @returns {Promise<{ stdout: string, stderr: string, code: number, shell: string }>}
 */
export function runBang(cwd, command) {
  const dir = cwd && fs.existsSync(cwd) ? cwd : HOME;
  const bash = gitBash();
  const [file, args] = bash
    ? [bash, ['-c', command]]
    : [powershell(), ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ' + command]];
  return new Promise((resolve) => {
    execFile(file, args, { cwd: dir, env: shellEnv(), windowsHide: true, timeout: BANG_TIMEOUT_MS, maxBuffer: BANG_MAX_OUTPUT, encoding: 'utf8' }, (err, stdout, stderr) => {
      const code = err ? (typeof (/** @type {any} */ (err).code) === 'number' ? /** @type {any} */ (err).code : 1) : 0;
      const killed = /** @type {any} */ (err)?.killed ? '\n[остановлено: дольше 2 минут]' : '';
      resolve({ stdout: String(stdout ?? ''), stderr: String(stderr ?? '') + killed, code, shell: bash ? 'bash' : 'powershell' });
    });
  });
}
