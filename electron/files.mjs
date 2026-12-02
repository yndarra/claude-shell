// Панель файлов: содержимое папки и предпросмотр файла (только чтение).
import fs from 'node:fs';
import path from 'node:path';

const MAX_TEXT = 400_000; // байт текста в предпросмотре
const MAX_IMAGE = 8_000_000; // байт картинки (уходит в окно как data:)
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.ico': 'image/x-icon' };
// Служебные папки показываем, но в конце и приглушёнными (раскрывать можно)
const HEAVY = new Set(['node_modules', '.git', '.venv', 'venv', '__pycache__', '.gradle', 'build', 'dist', '.idea', '.next']);

/** Содержимое папки: сначала папки, потом файлы, по алфавиту. */
export function listDir(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  return entries
    .map((e) => {
      const full = path.join(dir, e.name);
      let size = 0;
      let mtime = 0;
      if (!e.isDirectory()) {
        try {
          const st = fs.statSync(full);
          size = st.size;
          mtime = st.mtimeMs;
        } catch {}
      }
      return { name: e.name, path: full, dir: e.isDirectory(), size, mtime, heavy: e.isDirectory() && HEAVY.has(e.name) };
    })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || Number(a.heavy) - Number(b.heavy) || a.name.localeCompare(b.name, 'ru', { numeric: true }));
}

/** Предпросмотр: текст (с обрезкой), картинка (data:) или «двоичный файл». */
export function readFilePreview(file) {
  const st = fs.statSync(file);
  const ext = path.extname(file).toLowerCase();
  if (IMAGE_TYPES[ext]) {
    if (st.size > MAX_IMAGE) return { kind: 'big', size: st.size };
    return { kind: 'image', size: st.size, url: `data:${IMAGE_TYPES[ext]};base64,${fs.readFileSync(file).toString('base64')}` };
  }
  const fd = fs.openSync(file, 'r');
  const buf = Buffer.alloc(Math.min(st.size, MAX_TEXT));
  fs.readSync(fd, buf, 0, buf.length, 0);
  fs.closeSync(fd);
  // Нулевые байты в начале — почти наверняка не текст
  if (buf.subarray(0, 8000).includes(0)) return { kind: 'binary', size: st.size };
  return { kind: 'text', size: st.size, text: buf.toString('utf8'), truncated: st.size > MAX_TEXT, ext: ext.slice(1) };
}
