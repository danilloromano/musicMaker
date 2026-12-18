// Takes e comping: várias passadas gravadas no mesmo trecho de uma trilha de áudio, e a montagem da versão
// final (o "comp") escolhendo o melhor pedaço de cada uma.
//
// Cada gravação é um take numerado (`Region.take`). O que toca fica em `project.regions`, como qualquer
// região; os pedaços dos takes que não estão em uso ficam guardados em `project.takes` (fora da
// reprodução, da exportação e do congelamento). Escolher um trecho de um take divide as regiões nas bordas
// do trecho: o pedaço daquele take entra no comp e os pedaços dos outros saem para a gaveta.
import { Project, Region, Tempo, beatAfter, fitFades, secBetween, uid } from '../types';
import { regionTempo } from './tempo';
import { timeAtBeat } from './warp';

const EPS = 1e-6;

/** Onde a região de áudio termina (tempos), pelo mapa de tempo. */
const endOf = (r: Region, bpm: Tempo) => beatAfter(bpm, r.start, r.duration ?? 0);
const isAudioOf = (trackId: string) => (r: Region) => r.trackId === trackId && !!r.bufferId;

/** Corta uma região de áudio no tempo `beat` (estritamente dentro dela): esquerda e direita, sem fade no corte. */
function cut(r: Region, beat: number, bpm: Tempo): [Region, Region] {
  const sec = secBetween(bpm, r.start, beat);
  const left = fitFades({ ...r, duration: sec, fadeOut: 0 });
  const right = fitFades({ ...r, id: uid(), start: beat, offset: (r.offset ?? 0) + sec, duration: (r.duration ?? 0) - sec, fadeIn: 0 });
  return [left, right];
}

/** Divide `r` em antes / dentro / depois do trecho [a, b]. */
function pieces(r: Region, a: number, b: number, bpm: Tempo) {
  let rest: Region | undefined = r;
  let before: Region | undefined, after: Region | undefined;
  if (a > r.start + EPS && a < endOf(r, bpm) - EPS) [before, rest] = cut(r, a, bpm);
  else if (a >= endOf(r, bpm) - EPS) return { before: r };
  if (rest && b > rest.start + EPS && b < endOf(rest, bpm) - EPS) [rest, after] = cut(rest, b, bpm);
  else if (rest && b <= rest.start + EPS) return { before, after: rest };
  return { before, inside: rest, after };
}

/** Junta pedaços vizinhos do mesmo take que continuam o mesmo áudio (sobram depois de várias escolhas). */
function merge(list: Region[], bpm: Tempo): Region[] {
  const out: Region[] = [];
  for (const r of [...list].sort((x, y) => x.start - y.start)) {
    const prev = out[out.length - 1];
    if (
      prev &&
      prev.trackId === r.trackId &&
      prev.bufferId === r.bufferId &&
      prev.take === r.take &&
      (prev.gain ?? 1) === (r.gain ?? 1) &&
      Math.abs(endOf(prev, bpm) - r.start) < 1e-4 &&
      Math.abs((prev.offset ?? 0) + (prev.duration ?? 0) - (r.offset ?? 0)) < 1e-4
    ) {
      out[out.length - 1] = { ...prev, duration: (prev.duration ?? 0) + (r.duration ?? 0), fadeOut: r.fadeOut };
    } else out.push(r);
  }
  return out;
}

/** Números dos takes de uma trilha (em uso ou guardados), em ordem. */
export function trackTakes(p: Project, trackId: string): number[] {
  const all = [...p.regions, ...(p.takes ?? [])].filter(isAudioOf(trackId));
  return [...new Set(all.map((r) => r.take).filter((n): n is number => n !== undefined))].sort((a, b) => a - b);
}

/** Pedaços do take `n` (em uso e guardados), com a marca de qual está tocando. */
export function takePieces(p: Project, trackId: string, n: number): { region: Region; active: boolean }[] {
  return [
    ...p.regions.filter((r) => isAudioOf(trackId)(r) && r.take === n).map((region) => ({ region, active: true })),
    ...(p.takes ?? []).filter((r) => r.trackId === trackId && r.take === n).map((region) => ({ region, active: false })),
  ].sort((x, y) => x.region.start - y.region.start);
}

/** Trecho que o take ocupa na timeline (do começo do primeiro pedaço ao fim do último). */
export function takeSpan(p: Project, trackId: string, n: number): [number, number] | null {
  const ps = takePieces(p, trackId, n);
  if (!ps.length) return null;
  return [Math.min(...ps.map((x) => x.region.start)), Math.max(...ps.map((x) => endOf(x.region, p)))];
}

/** Regiões de áudio da trilha ainda sem número de take viram takes (cada arquivo de áudio, um take). */
function numberUntagged(p: Project, trackId: string, only?: (r: Region) => boolean): Project {
  const untagged = p.regions.filter((r) => isAudioOf(trackId)(r) && r.take === undefined && (!only || only(r)));
  if (!untagged.length) return p;
  let next = Math.max(0, ...trackTakes(p, trackId)) + 1;
  const num = new Map<string, number>();
  for (const r of [...untagged].sort((a, b) => a.start - b.start)) if (!num.has(r.bufferId!)) num.set(r.bufferId!, next++);
  return {
    ...p,
    regions: p.regions.map((r) => (untagged.includes(r) ? { ...r, take: num.get(r.bufferId!), name: `Take ${num.get(r.bufferId!)}` } : r)),
  };
}

/**
 * Comp: no trecho [a, b], passa a tocar o take `n` (onde ele tem áudio) e os outros takes saem desse trecho
 * (ficam guardados). Fora do trecho nada muda.
 */
export function compRange(p: Project, trackId: string, n: number, a: number, b: number): Project {
  if (b - a < EPS) return p;
  const bpm: Tempo = p;
  let active = p.regions.filter(isAudioOf(trackId));
  let stored = (p.takes ?? []).filter((r) => r.trackId === trackId);
  // trechos onde o take n tem áudio, dentro de [a, b]
  const segs = [...active, ...stored]
    .filter((r) => r.take === n && r.start < b - EPS && endOf(r, bpm) > a + EPS)
    .map((r) => [Math.max(a, r.start), Math.min(b, endOf(r, bpm))] as [number, number]);
  if (!segs.length) return p;
  for (const [s, e] of segs) {
    const nextActive: Region[] = [];
    const nextStored: Region[] = [];
    for (const [list, wasActive] of [[active, true], [stored, false]] as const) {
      for (const r of list) {
        if (r.start >= e - EPS || endOf(r, bpm) <= s + EPS) {
          (wasActive ? nextActive : nextStored).push(r);
          continue;
        }
        const { before, inside, after } = pieces(r, s, e, bpm);
        for (const x of [before, after]) if (x) (wasActive ? nextActive : nextStored).push(x);
        if (inside) (inside.take === n ? nextActive : nextStored).push(inside);
      }
    }
    active = nextActive;
    stored = nextStored;
  }
  const keep = (r: Region) => !isAudioOf(trackId)(r);
  return {
    ...p,
    regions: [...p.regions.filter(keep), ...merge(active, bpm)],
    takes: [...(p.takes ?? []).filter((r) => r.trackId !== trackId), ...merge(stored, bpm)],
  };
}

/** Usa o take `n` inteiro (onde ele tem áudio, os outros saem). */
export function pickWholeTake(p: Project, trackId: string, n: number): Project {
  const span = takeSpan(p, trackId, n);
  return span ? compRange(p, trackId, n, span[0], span[1]) : p;
}

/**
 * Apaga o take `n`. Onde ele estava tocando, entra o take mais recente que tem áudio ali (para o comp não
 * ficar com buracos).
 */
export function deleteTake(p: Project, trackId: string, n: number): Project {
  const holes = p.regions.filter((r) => isAudioOf(trackId)(r) && r.take === n).map((r) => [r.start, endOf(r, p)] as const);
  let out: Project = {
    ...p,
    regions: p.regions.filter((r) => !(isAudioOf(trackId)(r) && r.take === n)),
    takes: (p.takes ?? []).filter((r) => !(r.trackId === trackId && r.take === n)),
  };
  const others = trackTakes(out, trackId).reverse();
  for (const [s, e] of holes) {
    for (const m of others) {
      // preenche só o que ainda está vazio: do mais novo para o mais velho
      const free = gaps(out, trackId, s, e);
      for (const [gs, ge] of free) out = compRange(out, trackId, m, gs, ge);
    }
  }
  return out;
}

/** Partes de [s, e] em que a trilha não tem áudio tocando. */
function gaps(p: Project, trackId: string, s: number, e: number): [number, number][] {
  const busy = p.regions
    .filter((r) => isAudioOf(trackId)(r) && r.start < e && endOf(r, p) > s)
    .map((r) => [r.start, endOf(r, p)] as const)
    .sort((x, y) => x[0] - y[0]);
  const out: [number, number][] = [];
  let at = s;
  for (const [a, b] of busy) {
    if (a > at + EPS) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < e - EPS) out.push([at, e]);
  return out;
}

/** Descarta os pedaços guardados (fica só o comp que está tocando). */
export function clearUnusedTakes(p: Project, trackId: string): Project {
  return { ...p, takes: (p.takes ?? []).filter((r) => r.trackId !== trackId) };
}

/**
 * Gravações novas viram takes: o áudio que já estava no trecho vira take também (se ainda não era), e cada
 * passada nova entra no comp por cima do que havia (a última passada fica tocando).
 */
export function addRecordedTakes(p: Project, trackId: string, recs: Region[]): Project {
  if (!recs.length) return p;
  const bpm: Tempo = p;
  const lo = Math.min(...recs.map((r) => r.start));
  const hi = Math.max(...recs.map((r) => endOf(r, bpm)));
  let out = numberUntagged(p, trackId, (r) => r.start < hi && endOf(r, bpm) > lo);
  let next = Math.max(0, ...trackTakes(out, trackId)) + 1;
  for (const rec of recs) {
    const n = next++;
    const r: Region = { ...rec, id: uid(), trackId, take: n, name: `Take ${n}` };
    // entra guardado e é escolhido no trecho dele (isso tira o que estava por baixo)
    out = { ...out, takes: [...(out.takes ?? []), r] };
    out = compRange(out, trackId, n, r.start, endOf(r, bpm));
  }
  return out;
}

// ---------- Warp no take inteiro ----------
//
// Os pedaços de um take (tocando ou guardados) dividem os mesmos marcadores, que cobrem a gravação toda: o
// áudio é renderizado uma vez e cada pedaço toca a sua janela dele (offset = distância do começo do take).
// Assim o comp continua encaixando: trocar de take num trecho não desalinha nada.

type Warp = NonNullable<Region['warp']>;

/** Id usado em `warpEditId` para editar os marcadores de um take. */
export const takeWarpKey = (trackId: string, n: number) => `take:${trackId}:${n}`;

/** `[trackId, n]` de um id de `takeWarpKey` (ou null se for o id de uma região). */
export function parseTakeWarpKey(id: string): [string, number] | null {
  const m = /^take:(.+):(\d+)$/.exec(id);
  return m ? [m[1], Number(m[2])] : null;
}

const sameWarp = (a: Warp | undefined, b: Warp | undefined) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/** Os pedaços já dividem os mesmos marcadores, cada um na sua janela. */
function sharedWarp(ps: Region[], start: number, bpm: number): boolean {
  const spb = 60 / bpm;
  return ps.every((r) => sameWarp(r.warp, ps[0].warp) && Math.abs((r.offset ?? 0) - (r.start - start) * spb) < 1e-4);
}

/** Pedaço com marcadores de volta a um trecho do original esticado por igual (como soa na média). */
function flatten(r: Region, m: Warp['markers'], src: string, bpm: number): Region {
  const spb = 60 / bpm;
  const b0 = (r.offset ?? 0) / spb;
  const t0 = timeAtBeat(m, b0), t1 = timeAtBeat(m, b0 + (r.duration ?? 0) / spb);
  const ratio = (r.duration ?? 0) / Math.max(1e-6, t1 - t0);
  return { ...r, warp: undefined, bufferId: src, offset: t0 * ratio, src: { bufferId: src, ratio }, bufRatio: 1 };
}

/**
 * O take inteiro como uma região só (do começo do primeiro pedaço ao fim do último), com os marcadores que os
 * pedaços dividem; se ainda não têm, os das pontas (como o take toca agora). Não fica no projeto: é o que o
 * editor de marcadores mostra e edita.
 */
export function takeWhole(p: Project, trackId: string, n: number): Region | undefined {
  const ps = takePieces(p, trackId, n).map((x) => x.region);
  const span = takeSpan(p, trackId, n);
  if (!ps.length || !span) return undefined;
  // o áudio com marcadores é renderizado num andamento só: o da região (o do lugar onde o take está)
  const wt = regionTempo(p, ps[0]);
  const spb = 60 / wt;
  const name = `Take ${n}`;
  if (sharedWarp(ps, span[0], wt)) {
    const w = ps[0].warp!;
    return { ...ps[0], name, start: span[0], offset: 0, duration: w.markers[w.markers.length - 1].beat * spb };
  }
  // sem marcadores em comum: parte do primeiro pedaço como ele toca (esticado por igual) e cobre o take todo
  const r0 = ps[0].warp ? flatten(ps[0], ps[0].warp.markers, ps[0].warp.src, wt) : ps[0];
  const duration = secBetween(p, span[0], span[1]);
  const ratio = r0.src?.ratio ?? 1;
  const t0 = (r0.offset ?? 0) / ratio;
  const src = r0.src?.bufferId ?? r0.bufferId!;
  return {
    ...r0,
    name,
    start: span[0],
    bufferId: src,
    offset: 0,
    duration,
    src: undefined,
    bufRatio: undefined,
    fixedTempo: undefined,
    warp: { src, markers: [{ t: t0, beat: 0 }, { t: t0 + duration / ratio, beat: duration / spb }] },
  };
}

/** Põe os marcadores `warp` (do take inteiro, como `takeWhole` dá) em todos os pedaços do take `n`. */
export function warpTake(p: Project, trackId: string, n: number, warp: Warp): Project {
  const span = takeSpan(p, trackId, n);
  if (!span) return p;
  const spb = 60 / regionTempo(p, takePieces(p, trackId, n)[0].region);
  const fix = (r: Region): Region =>
    r.trackId === trackId && r.take === n && r.bufferId
      ? {
          ...r,
          // o áudio renderizado entra quando ficar pronto (até lá toca o original)
          bufferId: sameWarp(r.warp, warp) ? r.bufferId : warp.src,
          offset: (r.start - span[0]) * spb,
          src: undefined,
          bufRatio: undefined,
          fixedTempo: undefined,
          warp,
        }
      : r;
  return { ...p, regions: p.regions.map(fix), takes: p.takes?.map(fix) };
}

/** Prepara o take `n` para editar os marcadores (cria os das pontas, se faltar). */
export function openTakeWarp(p: Project, trackId: string, n: number): Project {
  const whole = takeWhole(p, trackId, n);
  return whole?.warp ? warpTake(p, trackId, n, whole.warp) : p;
}

/** Tira os marcadores do take: cada pedaço volta a ser um trecho do original esticado por igual. */
export function unwarpTake(p: Project, trackId: string, n: number): Project {
  const fix = (r: Region): Region =>
    r.trackId === trackId && r.take === n && r.warp ? flatten(r, r.warp.markers, r.warp.src, regionTempo(p, r)) : r;
  return { ...p, regions: p.regions.map(fix), takes: p.takes?.map(fix) };
}

/** O take `n` tem marcadores (em todos os pedaços). */
export function takeWarped(p: Project, trackId: string, n: number): boolean {
  const ps = takePieces(p, trackId, n);
  return ps.length > 0 && ps.every((x) => !!x.region.warp);
}
