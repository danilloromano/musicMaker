// Marcadores de warp nos clipes de áudio (Session View). Cada marcador prende um ponto do áudio original
// (`t`, segundos) a um tempo do clipe (`beat`, desde o começo dele). Entre dois marcadores o áudio estica por
// igual; arrastar um marcador leva aquele ponto do áudio para outro tempo (ex.: pôr uma batida atrasada no
// lugar). O primeiro marcador fica no tempo 0 e o último marca o fim do clipe.
//
// O áudio que toca é renderizado a partir do original (trecho a trecho, sem mudar a altura) e fica guardado
// com um id que diz de onde veio, com que marcadores e em que BPM: mudou algo, é refeito em segundo plano.
import { Project, Region, WarpMarker } from '../types';
import { regionTempo, stretchBuffer } from './tempo';

/** menor distância entre dois marcadores, em tempos */
export const MIN_GAP = 1 / 16;

const sorted = (m: WarpMarker[]) => [...m].sort((a, b) => a.beat - b.beat);

/** Ponto do áudio original (segundos) que toca no tempo `beat` do clipe. */
export function timeAtBeat(markers: WarpMarker[], beat: number): number {
  const m = markers;
  let i = 0;
  while (i < m.length - 2 && beat > m[i + 1].beat) i++;
  const a = m[i], b = m[i + 1];
  return a.t + ((beat - a.beat) * (b.t - a.t)) / (b.beat - a.beat);
}

/** Tempo do clipe em que toca o ponto `t` (segundos) do áudio original. */
export function beatAtTime(markers: WarpMarker[], t: number): number {
  const m = markers;
  let i = 0;
  while (i < m.length - 2 && t > m[i + 1].t) i++;
  const a = m[i], b = m[i + 1];
  return a.beat + ((t - a.t) * (b.beat - a.beat)) / (b.t - a.t);
}

/** Id do áudio renderizado para estes marcadores neste BPM. */
export function warpId(w: NonNullable<Region['warp']>, bpm: number): string {
  const key = `${bpm}|${w.markers.map((m) => `${m.t.toFixed(5)}:${m.beat.toFixed(5)}`).join(',')}`;
  let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h << 5) + h + key.charCodeAt(i)) >>> 0;
  return `${w.src}@w${h.toString(36)}`;
}

/** O clipe espera um áudio renderizado que ainda não está nele. */
export const needsWarp = (r: Region, bpm: number) => !!r.warp && r.bufferId !== warpId(r.warp, bpm);

/**
 * Põe, nas regiões que esperavam por ele, o áudio renderizado `id`. O áudio cobre do primeiro ao último marcador;
 * `offset`/`duration` da região são a janela dele que toca (uma região da timeline pode ter sido aparada ou
 * dividida), por isso não mudam aqui.
 */
export function applyWarped(p: Project, id: string): Project {
  const fix = (r: Region): Region => (r.warp && r.bufferId !== id && warpId(r.warp, regionTempo(p, r)) === id ? { ...r, bufferId: id } : r);
  return { ...p, regions: p.regions.map(fix), takes: p.takes?.map(fix), clips: p.clips?.map(fix) };
}

/** Clipe com marcadores, a partir do jeito que ele toca agora (esticado por igual): dois marcadores, nas pontas. */
export function initWarp(r: Region, bpm: number): Region {
  if (!r.bufferId || r.warp) return r;
  const ratio = r.src?.ratio ?? 1;
  const t0 = (r.offset ?? 0) / ratio;
  const t1 = ((r.offset ?? 0) + (r.duration ?? 0)) / ratio;
  const len = ((r.duration ?? 0) * bpm) / 60;
  // offset 0: a janela é o áudio renderizado inteiro (até ele ficar pronto, toca o original por um instante)
  const src = r.src?.bufferId ?? r.bufferId;
  return { ...r, bufferId: src, offset: 0, src: undefined, bufRatio: undefined, fixedTempo: undefined, warp: { src, markers: [{ t: t0, beat: 0 }, { t: t1, beat: len }] } };
}

/**
 * Prepara a região para editar os marcadores: sem marcadores, cria os das pontas; com marcadores mas aparada ou
 * dividida (tocando só uma janela do áudio renderizado), os marcadores passam a ser os dessa janela.
 */
export function rebaseWarp(r: Region, bpm: number): Region {
  if (!r.warp) return initWarp(r, bpm);
  const m = r.warp.markers;
  const spb = 60 / bpm;
  const b0 = (r.offset ?? 0) / spb, b1 = b0 + (r.duration ?? 0) / spb;
  if (b0 < 1e-6 && Math.abs(b1 - m[m.length - 1].beat) < 1e-6) return r;
  const inner = m.filter((x) => x.beat > b0 + MIN_GAP && x.beat < b1 - MIN_GAP).map((x) => ({ t: x.t, beat: x.beat - b0 }));
  const markers = [{ t: timeAtBeat(m, b0), beat: 0 }, ...inner, { t: timeAtBeat(m, b1), beat: b1 - b0 }];
  return { ...r, bufferId: r.warp.src, offset: 0, warp: { ...r.warp, markers } };
}

/** Tira os marcadores: a região volta a ser um trecho do original esticado por igual (como soava na média). */
export function clearWarp(r: Region, bpm: number): Region {
  if (!r.warp) return r;
  const m = r.warp.markers;
  // a janela que toca (região aparada ou dividida: só um pedaço do áudio renderizado)
  const spb = 60 / bpm;
  const b0 = (r.offset ?? 0) / spb;
  const t0 = timeAtBeat(m, b0), t1 = timeAtBeat(m, b0 + (r.duration ?? 0) / spb);
  const ratio = (r.duration ?? 0) / Math.max(1e-6, t1 - t0);
  return { ...r, warp: undefined, bufferId: r.warp.src, offset: t0 * ratio, duration: r.duration, src: { bufferId: r.warp.src, ratio }, bufRatio: 1 };
}

/** Troca os marcadores (o tamanho do clipe acompanha o último). */
function withMarkers(r: Region, markers: WarpMarker[], bpm: number): Region {
  const m = sorted(markers);
  const len = m[m.length - 1].beat;
  return { ...r, duration: (len * 60) / bpm, warp: { ...r.warp!, markers: m } };
}

/** Novo marcador no tempo `beat`, sem mexer no som (ele prende o ponto do áudio que já toca ali). */
export function addMarker(r: Region, beat: number, bpm: number): Region {
  const m = r.warp?.markers;
  if (!m || beat <= MIN_GAP || beat >= m[m.length - 1].beat - MIN_GAP) return r;
  if (m.some((x) => Math.abs(x.beat - beat) < MIN_GAP)) return r;
  return withMarkers(r, [...m, { t: timeAtBeat(m, beat), beat }], bpm);
}

/** Leva o marcador `i` para o tempo `beat` (entre os vizinhos). O primeiro fica no 0. */
export function moveMarker(r: Region, i: number, beat: number, bpm: number): Region {
  const m = r.warp?.markers;
  if (!m || i <= 0 || i >= m.length) return r;
  const lo = m[i - 1].beat + MIN_GAP;
  const hi = i < m.length - 1 ? m[i + 1].beat - MIN_GAP : Infinity;
  const b = Math.min(hi, Math.max(lo, beat));
  return withMarkers(r, m.map((x, j) => (j === i ? { ...x, beat: b } : x)), bpm);
}

/** Apaga o marcador `i` (os das pontas ficam). */
export function removeMarker(r: Region, i: number, bpm: number): Region {
  const m = r.warp?.markers;
  if (!m || i <= 0 || i >= m.length - 1) return r;
  return withMarkers(r, m.filter((_, j) => j !== i), bpm);
}

/**
 * Puxa cada marcador para a grade (`grid` em tempos), sem passar por cima dos vizinhos. `at`: tempo da música
 * onde fica o marcador 0 (a grade é a da música, não a da região); `strength`: quanto puxar (1 = até a grade);
 * `lockEnd`: o último fica onde está (take: os pedaços têm tamanho fixo).
 */
export function quantizeMarkers(
  r: Region,
  grid: number,
  bpm: number,
  { at = 0, strength = 1, lockEnd = false }: { at?: number; strength?: number; lockEnd?: boolean } = {},
): Region {
  const m = r.warp?.markers;
  if (!m) return r;
  const out: WarpMarker[] = [m[0]];
  for (let i = 1; i < m.length; i++) {
    const g = Math.round((m[i].beat + at) / grid) * grid - at;
    const q = lockEnd && i === m.length - 1 ? m[i].beat : Math.max(MIN_GAP, m[i].beat + (g - m[i].beat) * strength);
    // dois marcadores caindo no mesmo ponto da grade: fica o primeiro (o outro sairia do lugar)
    if (q <= out[out.length - 1].beat + MIN_GAP / 2) {
      if (i === m.length - 1) out[out.length - 1] = { ...m[i], beat: Math.max(q, out[out.length - 1].beat) };
      continue;
    }
    out.push({ ...m[i], beat: q });
  }
  return withMarkers(r, out, bpm);
}

/**
 * Onde as notas/batidas começam (transientes) no trecho [t0, t1] do áudio: saltos de energia em janelas de
 * ~6 ms, acima do nível típico do trecho, com pelo menos ~90 ms entre um e outro. Devolve segundos.
 */
export function detectTransients(buf: AudioBuffer, t0: number, t1: number): number[] {
  const sr = buf.sampleRate;
  const hop = Math.max(64, Math.round(sr * 0.006));
  const a = Math.max(0, Math.floor(t0 * sr)), b = Math.min(buf.length, Math.ceil(t1 * sr));
  const chans = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c));
  const env: number[] = [];
  for (let s = a; s + hop <= b; s += hop) {
    let e = 0;
    for (const d of chans) for (let i = s; i < s + hop; i++) e += d[i] * d[i];
    env.push(Math.log10(1e-9 + e / (hop * chans.length)));
  }
  // fluxo: quanto a energia subiu em relação às janelas logo antes
  const flux = env.map((v, i) => (i < 3 ? 0 : Math.max(0, v - Math.max(env[i - 1], env[i - 2], env[i - 3]))));
  const mean = flux.reduce((x, y) => x + y, 0) / Math.max(1, flux.length);
  const sd = Math.sqrt(flux.reduce((x, y) => x + (y - mean) ** 2, 0) / Math.max(1, flux.length));
  const thr = Math.max(0.25, mean + 1.5 * sd);
  const gap = Math.ceil(0.09 / (hop / sr));
  const out: number[] = [];
  let last = -Infinity;
  for (let i = 1; i < flux.length - 1; i++) {
    if (flux[i] < thr || flux[i] < flux[i - 1] || flux[i] < flux[i + 1] || i - last < gap) continue;
    last = i;
    out.push((a + i * hop) / sr);
  }
  return out.filter((t) => t > t0 + 0.02 && t < t1 - 0.02);
}

/** Marcadores nos transientes do clipe (os que já existem ficam; os novos não mudam o som). */
export function markTransients(r: Region, orig: AudioBuffer, bpm: number): Region {
  const m = r.warp?.markers;
  if (!m) return r;
  let out = r;
  for (const t of detectTransients(orig, m[0].t, m[m.length - 1].t)) out = addMarker(out, beatAtTime(out.warp!.markers, t), bpm);
  return out;
}

/** Áudio do clipe com os marcadores: cada trecho do original esticado para caber entre os seus tempos. */
export async function renderWarp(orig: AudioBuffer, markers: WarpMarker[], bpm: number): Promise<AudioBuffer> {
  const sr = orig.sampleRate;
  const spb = 60 / bpm;
  const at = (beat: number) => Math.round(beat * spb * sr);
  const total = at(markers[markers.length - 1].beat);
  const out = new AudioBuffer({ length: Math.max(1, total), numberOfChannels: orig.numberOfChannels, sampleRate: sr });
  for (let i = 0; i < markers.length - 1; i++) {
    const a = markers[i], b = markers[i + 1];
    const s0 = Math.max(0, Math.round(a.t * sr)), s1 = Math.min(orig.length, Math.round(b.t * sr));
    const d0 = at(a.beat), want = at(b.beat) - d0;
    if (s1 - s0 < 16 || want < 16) continue;
    const piece = new AudioBuffer({ length: s1 - s0, numberOfChannels: orig.numberOfChannels, sampleRate: sr });
    for (let c = 0; c < orig.numberOfChannels; c++) piece.getChannelData(c).set(orig.getChannelData(c).subarray(s0, s1));
    const ratio = want / (s1 - s0);
    const done = Math.abs(ratio - 1) < 1e-4 ? piece : await stretchBuffer(piece, ratio);
    const n = Math.min(want, done.length, total - d0);
    const fade = Math.min(64, n >> 2); // micro-fade nas emendas: sem estalo entre um trecho e o outro
    for (let c = 0; c < out.numberOfChannels; c++) {
      const src = done.getChannelData(c), dst = out.getChannelData(c);
      for (let k = 0; k < n; k++) {
        const g = k < fade && i > 0 ? k / fade : n - k <= fade && i < markers.length - 2 ? (n - k) / fade : 1;
        dst[d0 + k] = src[k] * g;
      }
    }
  }
  return out;
}
