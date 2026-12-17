// Áudio que segue o andamento: ao mudar o BPM, as regiões de áudio esticam/encolhem junto (sem mudar a
// altura) e continuam no mesmo lugar da grade.
//
// Cada região guarda o áudio original (`src.bufferId`) e quanto ele precisa ser esticado (`src.ratio`,
// duração nova ÷ original). O áudio esticado é sempre feito a partir do original (mudar o BPM várias vezes
// não acumula perdas) e fica guardado com um id que diz de onde veio e quanto foi esticado; `bufRatio` diz
// quanto o áudio que a região usa agora (`bufferId`) já está esticado.
import { Project, Region } from '../types';
import { wsola } from './wsola';

/** Precisa (re)esticar: o áudio que a região usa não está na proporção pedida. */
export const needsStretch = (r: Region) => !!r.src && Math.abs((r.bufRatio ?? 1) - r.src.ratio) > 1e-6;

/** Id do áudio esticado: o original na proporção 1. */
export const stretchedId = (src: string, ratio: number) => (Math.abs(ratio - 1) < 1e-6 ? src : `${src}~${ratio.toFixed(6)}`);

/**
 * Muda o andamento do projeto para `bpm` levando o áudio junto: cada região de áudio (que segue o
 * andamento) continua começando no mesmo tempo da grade e dura os mesmos tempos — em segundos, encolhe ou
 * estica (o áudio de verdade é refeito depois, em segundo plano).
 */
export function retimeAudio(p: Project, bpm: number): Project {
  if (bpm === p.bpm) return p;
  const f = p.bpm / bpm; // segundos novos por segundo antigo
  const fix = (r: Region): Region => {
    if (!r.bufferId || r.fixedTempo) return r;
    if (r.warp) return { ...r, offset: (r.offset ?? 0) * f, duration: (r.duration ?? 0) * f, fadeIn: r.fadeIn && r.fadeIn * f, fadeOut: r.fadeOut && r.fadeOut * f };
    return {
      ...r,
      offset: (r.offset ?? 0) * f,
      duration: (r.duration ?? 0) * f,
      fadeIn: r.fadeIn && r.fadeIn * f,
      fadeOut: r.fadeOut && r.fadeOut * f,
      src: { bufferId: r.src?.bufferId ?? r.bufferId, ratio: (r.src?.ratio ?? 1) * f },
    };
  };
  return { ...p, bpm, regions: p.regions.map(fix), takes: p.takes?.map(fix), clips: p.clips?.map(fix) };
}

/** Troca, nas regiões que esperavam por ele, o áudio pelo esticado (`id`, feito de `src` na proporção `ratio`). */
export function applyStretched(p: Project, src: string, ratio: number, id: string): Project {
  const fix = (r: Region): Region =>
    r.src?.bufferId === src && Math.abs(r.src.ratio - ratio) < 1e-6 && r.bufferId !== id ? { ...r, bufferId: id, bufRatio: ratio } : r;
  return { ...p, regions: p.regions.map(fix), takes: p.takes?.map(fix), clips: p.clips?.map(fix) };
}

// ---------- esticar (num worker) ----------

let worker: Worker | null | undefined;
let seq = 0;
const waiting = new Map<number, (ch: Float32Array[]) => void>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL('./stretch.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<{ id: number; channels: Float32Array[] }>) => {
      waiting.get(e.data.id)?.(e.data.channels);
      waiting.delete(e.data.id);
    };
  } catch {
    worker = null;
  }
  return worker;
}

/** Áudio esticado para durar `ratio` vezes o original, na mesma altura. */
export async function stretchBuffer(buf: AudioBuffer, ratio: number): Promise<AudioBuffer> {
  const input = Array.from({ length: buf.numberOfChannels }, (_, c) => buf.getChannelData(c).slice());
  const w = getWorker();
  const out = w
    ? await new Promise<Float32Array[]>((resolve) => {
        const id = ++seq;
        waiting.set(id, resolve);
        w.postMessage({ id, channels: input, ratio, sampleRate: buf.sampleRate }, input.map((c) => c.buffer));
      })
    : wsola(input, ratio, buf.sampleRate);
  const res = new AudioBuffer({ length: out[0].length, numberOfChannels: out.length, sampleRate: buf.sampleRate });
  out.forEach((c, i) => res.getChannelData(i).set(c));
  return res;
}

// ---------- warp de clipe (Session View) ----------

const RATIO_MIN = 0.25, RATIO_MAX = 4;

/** Quanto o áudio da região está esticado em relação ao original (1 = velocidade natural). */
export function regionRatio(r: Region): number {
  if (r.warp) {
    // com marcadores: a média (tempo que o clipe dura ÷ trecho do original que ele toca)
    const m = r.warp.markers;
    return (r.duration ?? 0) / Math.max(1e-6, m[m.length - 1].t - m[0].t);
  }
  return r.src?.ratio ?? 1;
}

/**
 * Andamento original do áudio da região: o BPM em que ele toca na velocidade natural, com os mesmos tempos
 * que ocupa agora. (Tocando a `bpm` com o áudio esticado `ratio` vezes, ele soava a `ratio × bpm`.)
 */
export const originalTempo = (r: Region, bpm: number) => regionRatio(r) * bpm;

/**
 * Estica/encolhe a região de áudio para durar `ratio` vezes o original (sem mudar a altura), mantendo o ponto
 * do original onde ela começa. O áudio esticado de verdade é feito depois, em segundo plano (como no BPM).
 */
export function setRatio(r: Region, ratio: number): Region {
  if (!r.bufferId) return r;
  ratio = Math.min(RATIO_MAX, Math.max(RATIO_MIN, ratio));
  const f = ratio / regionRatio(r);
  if (Math.abs(f - 1) < 1e-9) return r;
  if (r.warp) {
    // com marcadores: todos os tempos esticam juntos (o desenho do warp fica, só muda a escala)
    const w = r.warp;
    return { ...r, offset: (r.offset ?? 0) * f, duration: (r.duration ?? 0) * f, fadeIn: r.fadeIn && r.fadeIn * f, fadeOut: r.fadeOut && r.fadeOut * f, warp: { ...w, markers: w.markers.map((m) => ({ ...m, beat: m.beat * f })) } };
  }
  return {
    ...r,
    offset: (r.offset ?? 0) * f,
    duration: (r.duration ?? 0) * f,
    fadeIn: r.fadeIn && r.fadeIn * f,
    fadeOut: r.fadeOut && r.fadeOut * f,
    src: { bufferId: r.src?.bufferId ?? r.bufferId, ratio },
  };
}

/** Faz o áudio tocar como se tivesse sido gravado a `tempo` BPM (no andamento `bpm` do projeto). */
export const setOriginalTempo = (r: Region, tempo: number, bpm: number) => setRatio(r, tempo / bpm);

/** Estica a região para durar exatamente `beats` tempos (ex.: encaixar um loop em N compassos). */
export function fitBeats(r: Region, beats: number, bpm: number): Region {
  const now = ((r.duration ?? 0) * bpm) / 60;
  return now > 0 ? setRatio(r, (regionRatio(r) * beats) / now) : r;
}

/**
 * Quantos compassos o loop provavelmente tem: o número (1, 2, 4, 8 ou 16) que dá ao áudio original um
 * andamento mais perto do projeto, dentro de uma faixa de música real (60–200 BPM).
 */
export function guessBars(r: Region, bpm: number, barBeats: number): number {
  const orig = (r.duration ?? 0) / regionRatio(r); // segundos do trecho na velocidade natural
  if (orig <= 0) return 1;
  let best = 1, bestErr = Infinity;
  for (const n of [1, 2, 4, 8, 16]) {
    const tempo = (n * barBeats * 60) / orig;
    if (tempo < 60 || tempo > 200) continue;
    const err = Math.abs(Math.log(tempo / bpm));
    if (err < bestErr) [best, bestErr] = [n, err];
  }
  return best;
}
