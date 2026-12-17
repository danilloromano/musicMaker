// Salvamento: automático no IndexedDB e manual em arquivo .mmproj (JSON com o áudio embutido).
import { tr } from '../i18n';
import { Project, Region } from '../types';

interface RawBuffer {
  sampleRate: number;
  channels: Float32Array[];
}

export interface RawAudio {
  sampleRate: number;
  channels: Float32Array[];
}

export const toRaw = (b: AudioBuffer): RawBuffer => ({
  sampleRate: b.sampleRate,
  channels: Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c).slice()),
});

export function fromRaw(r: RawBuffer): AudioBuffer {
  const b = new AudioBuffer({ length: r.channels[0].length, numberOfChannels: r.channels.length, sampleRate: r.sampleRate });
  r.channels.forEach((d, c) => b.getChannelData(c).set(d));
  return b;
}

/**
 * Áudios que o projeto usa: das regiões e dos IRs carregados nos racks de amp. `frozen`: também os das
 * trilhas congeladas (ficam no salvamento automático; no arquivo, não: são grandes e dá para recongelar).
 */
function bufferIds(p: Project, frozen = true): string[] {
  const ids = new Set<string>();
  for (const r of [...p.regions, ...(p.takes ?? []), ...(p.clips ?? [])]) {
    if (r.bufferId) ids.add(r.bufferId);
    if (r.src) ids.add(r.src.bufferId); // o original (o esticado pode ser refeito a partir dele)
    if (r.warp) ids.add(r.warp.src); // idem com marcadores de warp
  }
  for (const t of p.tracks) {
    if (t.amp?.irId) ids.add(t.amp.irId);
    if (t.amp?.irB) ids.add(t.amp.irB);
  }
  if (frozen) for (const t of p.tracks) if (t.frozen) ids.add(t.frozen.bufferId);
  if (p.reference) ids.add(p.reference.bufferId);
  return [...ids];
}

// ---------- IndexedDB ----------

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((res, rej) => {
    const rq = indexedDB.open('musicmaker', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  }));
}

export async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((res, rej) => {
    const rq = fn(d.transaction('kv', mode).objectStore('kv'));
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
}

export const saveBufferLocal = (id: string, b: AudioBuffer) => idb('readwrite', (s) => s.put(toRaw(b), `buf:${id}`));
export const saveProjectLocal = (p: Project) => idb('readwrite', (s) => s.put(p, 'project'));

export async function loadLocal(buffers: Map<string, AudioBuffer>): Promise<Project | null> {
  const p = (await idb('readonly', (s) => s.get('project'))) as Project | undefined;
  if (!p) return null;
  const used = new Set(bufferIds(p));
  for (const id of used) {
    if (buffers.has(id)) continue;
    // IRs da biblioteca ficam em "ir:" (não são apagados com o projeto)
    const raw = ((await idb('readonly', (s) => s.get(`buf:${id}`))) ?? (await idb('readonly', (s) => s.get(`ir:${id}`)))) as RawBuffer | undefined;
    if (raw) buffers.set(id, fromRaw(raw));
  }
  // áudio esticado que se perdeu: volta ao original (e é esticado de novo ao abrir)
  // (com marcadores de warp: volta ao original e é renderizado de novo)
  const heal = (r: Region): Region => {
    if (!r.bufferId || buffers.has(r.bufferId)) return r;
    if (r.warp && buffers.has(r.warp.src)) return { ...r, bufferId: r.warp.src, offset: r.warp.markers[0].t };
    return r.src && buffers.has(r.src.bufferId) ? { ...r, bufferId: r.src.bufferId, bufRatio: 1 } : r;
  };
  p.regions = p.regions.map(heal).filter((r) => !r.bufferId || buffers.has(r.bufferId));
  if (p.takes) p.takes = p.takes.map(heal).filter((r) => !r.bufferId || buffers.has(r.bufferId));
  if (p.clips) p.clips = p.clips.map(heal).filter((r) => !r.bufferId || buffers.has(r.bufferId));
  p.tracks = p.tracks.map((t) => (t.frozen && !buffers.has(t.frozen.bufferId) ? { ...t, frozen: undefined } : t));
  // limpa áudios que nenhuma região usa mais
  const keys = (await idb('readonly', (s) => s.getAllKeys())) as string[];
  for (const k of keys) {
    if (k.startsWith('buf:') && !used.has(k.slice(4))) void idb('readwrite', (s) => s.delete(k));
  }
  return p;
}

// ---------- Arquivo ----------

function f32ToB64(a: Float32Array): string {
  const u = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}

function b64ToF32(b: string): Float32Array {
  const s = atob(b);
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return new Float32Array(u.buffer);
}

export function download(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export function saveProjectFile(p: Project, buffers: Map<string, AudioBuffer>) {
  // áudio esticado para o andamento não vai no arquivo (só o original; ao abrir, é esticado de novo)
  const orig = (r: Region): Region =>
    r.warp && r.bufferId !== r.warp.src
      ? { ...r, bufferId: r.warp.src, offset: r.warp.markers[0].t }
      : r.src && r.bufferId !== r.src.bufferId
        ? { ...r, bufferId: r.src.bufferId, bufRatio: 1 }
        : r;
  p = { ...p, regions: p.regions.map(orig), takes: p.takes?.map(orig), clips: p.clips?.map(orig) };
  const out: Record<string, { sampleRate: number; channels: string[] }> = {};
  for (const id of bufferIds(p, false)) {
    const b = buffers.get(id);
    if (!b) continue;
    const raw = toRaw(b);
    out[id] = { sampleRate: raw.sampleRate, channels: raw.channels.map(f32ToB64) };
  }
  const project = { ...p, tracks: p.tracks.map((t) => ({ ...t, frozen: undefined })) };
  const json = JSON.stringify({ version: 1, project, buffers: out });
  download(new Blob([json], { type: 'application/json' }), `${p.name || 'projeto'}.mmproj`);
}

export async function openProjectFile(file: File, buffers: Map<string, AudioBuffer>): Promise<Project> {
  const data = JSON.parse(await file.text());
  if (!data?.project?.tracks || !data.project.regions) throw new Error(tr().engine.badProject);
  for (const [id, raw] of Object.entries<{ sampleRate: number; channels: string[] }>(data.buffers ?? {})) {
    const b = fromRaw({ sampleRate: raw.sampleRate, channels: raw.channels.map(b64ToF32) });
    buffers.set(id, b);
    void saveBufferLocal(id, b);
  }
  return data.project as Project;
}
