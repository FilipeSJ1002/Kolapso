// Teclas personalizáveis: cada ação tem a tecla padrão do jogo; o jogador pode trocar.
// O jogo inteiro continua lendo a tecla padrão (e.code): aqui, antes de qualquer outro ouvinte,
// a tecla apertada é traduzida para a padrão da ação. Trocar uma tecla já usada troca as duas de lugar.
import { store } from './store';

export interface Bind { id: string; label: string; def: string }
export const BINDS: Bind[] = [
  { id: 'fwd', label: 'Frente', def: 'KeyW' },
  { id: 'back', label: 'Trás', def: 'KeyS' },
  { id: 'left', label: 'Esquerda', def: 'KeyA' },
  { id: 'right', label: 'Direita', def: 'KeyD' },
  { id: 'jump', label: 'Pular · subir', def: 'Space' },
  { id: 'down', label: 'Agachar · descer', def: 'KeyC' },
  { id: 'run', label: 'Correr · disparada', def: 'ShiftLeft' },
  { id: 'q', label: 'Inclinar esq. · especial · menor', def: 'KeyQ' },
  { id: 'e', label: 'Inclinar dir. · agarrar · maior', def: 'KeyE' },
  { id: 'reload', label: 'Recarregar · golpe final · rebobinar', def: 'KeyR' },
  { id: 'nade', label: 'Granada · câmera lenta', def: 'KeyG' },
  { id: 'light', label: 'Lanterna · voar · ação', def: 'KeyF' },
  { id: 'heal', label: 'Curar', def: 'KeyX' },
  { id: 'nvg', label: 'Visão noturna · música', def: 'KeyN' },
  { id: 'cam', label: 'Câmera corporal · foto', def: 'KeyV' },
  { id: 'body', label: 'Olhar o corpo', def: 'KeyI' },
  { id: 'mag', label: 'Conferir o pente', def: 'KeyB' },
  { id: 'tab', label: 'Placar · menu rápido', def: 'Tab' },
];

/** ação → tecla escolhida (só as trocadas) */
let custom: Record<string, string> = {};
/** tecla física → tecla padrão (null = tecla sem função) */
let table = new Map<string, string | null>();

export function keyOf(id: string) { return custom[id] ?? BINDS.find((b) => b.id === id)!.def; }

function rebuild() {
  table = new Map();
  const used = new Set(BINDS.map((b) => keyOf(b.id)));
  for (const b of BINDS) {
    const k = keyOf(b.id);
    if (k === b.def) continue;
    table.set(k, b.def);
    if (!used.has(b.def)) table.set(b.def, null);
  }
}

export function setBind(id: string, code: string) {
  const old = keyOf(id);
  const other = BINDS.find((b) => b.id !== id && keyOf(b.id) === code);
  const next = { ...custom, [id]: code };
  if (other) next[other.id] = old;
  for (const b of BINDS) if (next[b.id] === b.def) delete next[b.id];
  custom = next;
  store.set('keys', custom);
  rebuild();
}
export function resetBinds() { custom = {}; store.set('keys', custom); rebuild(); }

const NAMES: Record<string, string> = { Space: 'Espaço', ShiftLeft: 'Shift', ShiftRight: 'Shift dir.', ControlLeft: 'Ctrl', ControlRight: 'Ctrl dir.', AltLeft: 'Alt', AltRight: 'Alt Gr', Tab: 'Tab', CapsLock: 'Caps', Enter: 'Enter', Backspace: 'Apagar', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: 'Ç', Quote: '~', Backslash: '\\', Comma: ',', Period: '.', Slash: ';', IntlBackslash: '\\' };
export function keyName(code: string) {
  if (NAMES[code]) return NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}

/** Quem está esperando uma tecla nova (o painel de teclas). Recebe a tecla crua. */
export let capture: ((code: string) => void) | null = null;
export function captureNext(fn: ((code: string) => void) | null) { capture = fn; }

const fake = new WeakSet<Event>();
export function initInput() {
  custom = store.get<Record<string, string>>('keys') ?? {};
  rebuild();
  store.merge.push((remote) => { if (remote.keys) { custom = remote.keys as Record<string, string>; rebuild(); } });
  const hook = (e: KeyboardEvent) => {
    if (fake.has(e)) return;
    if (capture && e.type === 'keydown') {
      e.preventDefault(); e.stopImmediatePropagation();
      const fn = capture; capture = null;
      fn(e.code);
      return;
    }
    if (!table.has(e.code)) return;
    // não traduz o que se digita num campo de texto
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const to = table.get(e.code);
    if (!to) return;
    const ev = new KeyboardEvent(e.type, { code: to, key: to, repeat: e.repeat, bubbles: true, cancelable: true, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey });
    fake.add(ev);
    (e.target ?? window).dispatchEvent(ev);
  };
  addEventListener('keydown', hook, { capture: true });
  addEventListener('keyup', hook, { capture: true });
}
