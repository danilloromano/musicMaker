// Relato de erros: guarda os últimos erros (da tela, do processo principal e do áudio) e monta o texto do relato
// que a pessoa revisa antes de mandar. Nada sai do computador sozinho: abrir no GitHub, copiar ou salvar são
// cliques dela. Caminhos de arquivo do computador são tirados (podem ter o nome de usuário).
import { create } from 'zustand';
import { useStore } from './store';

export type ErrSource = 'ui' | 'main' | 'host' | 'chromium' | 'audio';

export interface ErrEntry {
  t: number;
  src: ErrSource;
  msg: string;
  stack?: string;
  /** mostra o aviso "Algo deu errado" (erros de placa já aparecem na tela da monitoração: só entram no relato) */
  toast?: boolean;
}

interface AppInfo {
  version: string;
  os: string;
  arch: string;
  electron: string;
  packaged: boolean;
}

interface Bridge {
  list: () => Promise<ErrEntry[]>;
  info: () => Promise<AppInfo>;
  onError: (cb: (e: ErrEntry) => void) => () => void;
}

const bridge = (globalThis as { appErrors?: Bridge }).appErrors;
export const ISSUES_URL = 'https://github.com/danilloromano/musicMaker/issues/new';
const KEY = 'as.errorLog';
const MAX = 30;

interface ErrState {
  entries: ErrEntry[];
  /** erro do aviso no canto (null = sem aviso) */
  toast: ErrEntry | null;
  /** janela do relato aberta */
  open: boolean;
  info: AppInfo | null;
}

const load = (): ErrEntry[] => {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.slice(-MAX) : [];
  } catch {
    return [];
  }
};

export const useErrors = create<ErrState>(() => ({ entries: load(), toast: null, open: false, info: null }));

/** Barulho do navegador que não é erro do app. */
const IGNORE = /ResizeObserver loop|Script error\.?$|AbortError|The play\(\) request was interrupted/i;

/** Tira caminhos do computador (C:\Users\fulano\…, /Users/fulano/…, file:///…/app.asar/) das mensagens. */
export function scrub(s: string): string {
  return s
    .replace(/file:\/\/\/?[^\s)'"]*?(?=(?:dist|dist-host|electron|src|node_modules)\/)/g, '')
    .replace(/https?:\/\/(?:localhost|127\.0\.0\.1):\d+\//g, '')
    .replace(/[A-Za-z]:\\Users\\[^\\\s]+/g, 'C:\\Users\\<usuário>')
    .replace(/\/Users\/[^/\s]+/g, '/Users/<usuário>')
    .replace(/\/home\/[^/\s]+/g, '/home/<usuário>');
}

/** Guarda um erro (o mesmo erro repetido em seguida conta uma vez só). */
export function logError(src: ErrSource, err: unknown, toast = true) {
  const e0 = err as { name?: string; message?: string; stack?: string } | null;
  const msg = scrub(e0 && typeof e0 === 'object' && 'message' in e0 ? `${e0.name ?? 'Error'}: ${e0.message}` : String(err));
  if (!msg || IGNORE.test(msg)) return;
  addEntry({ t: Date.now(), src, msg, stack: e0?.stack ? scrub(e0.stack) : undefined, toast });
}

function addEntry(e: ErrEntry) {
  const s = useErrors.getState();
  const last = s.entries[s.entries.length - 1];
  if (last && last.msg === e.msg && last.src === e.src && e.t - last.t < 3000) return;
  const entries = [...s.entries, e].slice(-MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    /* sem espaço: fica só na memória */
  }
  useErrors.setState({ entries, ...(e.toast && !s.open ? { toast: e } : {}) });
}

/** Liga a captura: erros soltos da tela, os do processo principal/áudio e as falhas da placa na monitoração. */
export function installErrorLog() {
  window.addEventListener('error', (ev) => logError('ui', ev.error ?? ev.message));
  window.addEventListener('unhandledrejection', (ev) => logError('ui', ev.reason));
  if (bridge) {
    // os que aconteceram antes da tela abrir (ou antes de ela cair e recarregar)
    void bridge.list().then((list) => {
      const seen = new Set(useErrors.getState().entries.map((e) => `${e.t}|${e.msg}`));
      for (const e of list) if (!seen.has(`${e.t}|${e.msg}`)) addEntry({ ...e, msg: scrub(e.msg), stack: e.stack && scrub(e.stack) });
    });
    bridge.onError((e) => addEntry({ ...e, msg: scrub(e.msg), stack: e.stack && scrub(e.stack) }));
    void bridge.info().then((info) => useErrors.setState({ info }));
  }
  let lastErr: string | null = null;
  useStore.subscribe((s) => {
    const err = s.llStatus.error;
    if (err && err !== lastErr) logError('audio', err, false);
    lastErr = err;
  });
}

export const openReport = () => useErrors.setState({ open: true, toast: null });

/** Texto do relato (Markdown, para a issue do GitHub). `maxLog` limita o tamanho do registro. */
export function buildReport(note: string, labels: { what: string; system: string; errors: string; none: string }, maxLog = 6000): string {
  const { entries, info } = useErrors.getState();
  const s = useStore.getState();
  const p = s.project;
  const dev = s.llDevices.find((d) => d.id === s.llDeviceId);
  const sys = [
    info ? `Alien Studio ${info.version}${info.packaged ? '' : ' (dev)'} · ${info.os} · ${info.arch} · Electron ${info.electron}` : `Alien Studio (navegador) · ${navigator.userAgent}`,
    `Áudio: ${s.monitorEngine === 'low' && s.llStatus.running ? `baixa latência ${s.llApi || ''} · ${dev?.name ?? '?'} · buffer ${s.llStatus.buffer} · ${s.llStatus.rate} Hz · ${s.llStatus.latencyMs.toFixed(1)} ms` : `sistema · taxa ${s.rateSetting}`} · entrada ${s.inputOpen ? 'aberta' : 'fechada'}`,
    `Projeto: ${p.tracks.length} trilhas · ${p.regions.length} regiões · ${p.clips?.length ?? 0} clipes · ${p.bpm} BPM${p.tempoChanges?.length ? ` (+${p.tempoChanges.length} mudanças)` : ''}`,
    `Idioma: ${document.documentElement.lang} · tela ${window.innerWidth}×${window.innerHeight}`,
  ];
  // do mais novo para o mais velho, até caber
  let log = '';
  for (const e of [...entries].reverse()) {
    const when = new Date(e.t).toLocaleString('pt-BR');
    const stack = e.stack ? '\n' + e.stack.split('\n').slice(1, 8).join('\n') : '';
    const item = `[${when}] ${e.src}: ${e.msg}${stack}\n\n`;
    if (log.length + item.length > maxLog) break;
    log += item;
  }
  return [
    `### ${labels.what}`,
    note.trim() || '…',
    '',
    `### ${labels.system}`,
    ...sys.map((x) => `- ${x}`),
    '',
    `### ${labels.errors}`,
    log ? '```\n' + log.trim() + '\n```' : labels.none,
  ].join('\n');
}

/** Endereço da issue nova já preenchida (o GitHub aceita URLs de até ~8 mil caracteres). */
export function issueUrl(title: string, body: string): string {
  return `${ISSUES_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

export function clearErrors() {
  localStorage.removeItem(KEY);
  useErrors.setState({ entries: [], toast: null });
}
