// Gravar a Session View na timeline: o que os clipes tocaram (trechos por trilha, no tempo contínuo do motor)
// vira regiões na timeline, no lugar do que a trilha tinha ali. Assim a exportação (que sai da timeline) pega
// a performance. Tudo aqui é puro: recebe o projeto e devolve o projeto novo.
import { Project, Region, Tempo, fitFades, regionLen, secBetween, uid } from '../types';

/** Um clipe tocando numa trilha de `from` a `to` (tempo contínuo); `at` = quando ele foi disparado (volta 0). */
export interface SessionSeg {
  trackId: string;
  clipId: string;
  at: number;
  from: number;
  to: number;
}

/** Trecho em que o arranjo de uma trilha ficou mudo (ela tocou clipes), no tempo contínuo. */
export interface SessionMute {
  trackId: string;
  from: number;
  to: number;
}

/** Pedaço [x, y) (tempos da timeline) de uma região; null se não sobra nada. */
function piece(r: Region, x: number, y: number, bpm: Tempo, keepId: boolean): Region | null {
  const rs = r.start;
  const re = rs + regionLen(r, bpm);
  x = Math.max(x, rs);
  y = Math.min(y, re);
  if (y - x < 0.01) return null;
  const id = keepId ? r.id : uid();
  if (r.bufferId) {
    return fitFades({
      ...r,
      id,
      start: x,
      offset: (r.offset ?? 0) + secBetween(bpm, rs, x),
      duration: secBetween(bpm, x, y),
      fadeIn: x > rs ? 0 : r.fadeIn,
      fadeOut: y < re ? 0 : r.fadeOut,
    });
  }
  const a = x - rs, b = y - rs;
  return {
    ...r,
    id,
    start: x,
    length: y - x,
    notes: (r.notes ?? [])
      .filter((n) => n.start >= a - 1e-6 && n.start < b)
      .map((n) => ({ ...n, id: keepId ? n.id : uid(), start: n.start - a, duration: Math.min(n.duration, b - n.start) })),
    // a harmonia de origem continua do ponto do corte (como no dividir região)
    harmony: r.harmony && a > 0 ? { ...r.harmony, offset: (r.harmony.offset ?? 0) + a } : r.harmony,
  };
}

/** Tira da trilha tudo o que há no trecho [a, b) da timeline (as regiões que cruzam a borda são cortadas). */
function clearRange(regions: Region[], trackId: string, a: number, b: number, bpm: Tempo): Region[] {
  return regions.flatMap((r) => {
    if (r.trackId !== trackId) return [r];
    const rs = r.start;
    const re = rs + regionLen(r, bpm);
    if (re <= a || rs >= b) return [r];
    const out: Region[] = [];
    const before = piece(r, rs, a, bpm, true);
    if (before) out.push(before);
    const after = piece(r, b, re, bpm, !before);
    if (after) out.push(after);
    return out;
  });
}

/** As voltas do clipe no trecho tocado, cada uma (ou o pedaço dela) uma região na timeline. */
function clipRegions(clip: Region, seg: SessionSeg, toTimeline: (c: number) => number, p: Project): Region[] {
  // o clipe toca no BPM do começo (o da Session View): as voltas e os pedaços contam nele
  const len = regionLen(clip, p.bpm);
  if (len < 0.05) return [];
  // clipe não segue acordes; com marcadores, a região leva os marcadores (offset/duration são a janela)
  const base: Region = { ...clip, slot: undefined, take: undefined, harmony: undefined };
  const out: Region[] = [];
  for (let k = Math.max(0, Math.floor((seg.from - seg.at) / len)); seg.at + k * len < seg.to; k++) {
    const lap = seg.at + k * len;
    // a volta inteira como se fosse uma região na timeline, recortada ao trecho tocado
    const whole: Region = { ...base, start: toTimeline(lap) };
    const x = piece(whole, toTimeline(Math.max(seg.from, lap)), toTimeline(Math.min(seg.to, lap + len)), p.bpm, false);
    if (x) out.push(x);
  }
  return out;
}

/**
 * Escreve na timeline a performance gravada: limpa onde o arranjo das trilhas ficou mudo e põe ali as voltas
 * dos clipes tocados. `off` converte o tempo contínuo em tempo da timeline (timeline = contínuo - off).
 */
export function writeSessionTake(p: Project, segs: SessionSeg[], mutes: SessionMute[], off: number): Project {
  const tl = (c: number) => Math.max(0, c - off);
  let regions = p.regions;
  for (const m of mutes) if (m.to > m.from) regions = clearRange(regions, m.trackId, tl(m.from), tl(m.to), p);
  for (const s of segs) regions = clearRange(regions, s.trackId, tl(s.from), tl(s.to), p);
  const added: Region[] = [];
  for (const s of segs) {
    const clip = p.clips?.find((c) => c.id === s.clipId);
    if (clip && s.to > s.from) added.push(...clipRegions(clip, s, tl, p));
  }
  return { ...p, regions: [...regions, ...added] };
}
