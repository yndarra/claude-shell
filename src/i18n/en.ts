// Английские переводы интерфейса: { 'русская строка': 'English string' }.
// По файлу на часть интерфейса — чтобы правки разных частей не мешали друг другу.
// Подстановки {имя} в переводе должны совпадать с русской строкой.
import app from './en/app';
import sidebar from './en/sidebar';
import transcript from './en/transcript';
import dialogs from './en/dialogs';
import format from './en/format';

export const EN: Record<string, string> = { ...format, ...dialogs, ...transcript, ...sidebar, ...app };
