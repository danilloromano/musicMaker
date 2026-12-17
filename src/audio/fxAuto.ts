// Automação dos efeitos da trilha: qualquer botão do EQ, do compressor, do amp e dos pedais ligados.
//
// Cada parâmetro tem um id ('eq.b1.gain', 'comp.threshold', 'amp.gain', 'pedal.drive.0', 'pedal.chorus.on'…)
// que diz onde o valor fica na trilha. Esses parâmetros não são AudioParams que dá para agendar de uma vez (o
// rack roda num worklet, o EQ e o compressor são reaplicados por inteiro): a curva é aplicada aos poucos — a cada
// ~25 ms tocando e, na exportação/congelamento, em pausas curtas da renderização (ver Mixer.tickAuto).
import { tr } from '../i18n';
import type { AmpRig, Track } from '../types';
import { PEDALS, PedalDef, paramsOf, pedalFor, pedalOf, rigInstrument } from './amp';
import { AutoParamInfo, valueAt } from './routing';
import { DEFAULT_COMP, EQ_F_MAX, EQ_F_MIN, EQ_GAIN_MAX, bandName, compOf, eqOf } from './trackfx';

/** Parâmetro de efeito (o id começa com eq., comp., amp. ou pedal.). */
export const isFxParam = (id: string) => /^(eq|comp|amp|pedal)\./.test(id);
/** Parâmetro que vive no rack (amp e pedais): vai junto no congelamento. */
export const isRigParam = (id: string) => /^(amp|pedal)\./.test(id);

const AMP_KNOBS = ['gain', 'bass', 'mid', 'treble', 'presence', 'master'] as const;
/** pedais com automação própria (posição do wah e velocidade do rotary, em routing.ts) */
const SPECIAL = new Set(['wah', 'rotary']);

const num = (v: number, d = 1) => tr().num(v, d);
const hz = (f: number) => (f >= 1000 ? `${num(f / 1000, f >= 10000 ? 0 : 1)} kHz` : `${Math.round(f)} Hz`);
const db = (v: number) => `${v > 0.05 ? '+' : ''}${num(v)} dB`;
const knob = (v: number) => num(v * 10);

const pedalDef = (id: string) => PEDALS.find((d) => d.id === id);

/** Valor atual do parâmetro na trilha (sem automação). */
export function getFxParam(t: Track, id: string): number {
  const [kind, a, b] = id.split('.');
  if (kind === 'eq') {
    const eq = eqOf(t.fx);
    if (a === 'hp') return eq.hp.freq;
    if (a === 'lp') return eq.lp.freq;
    const band = eq.bands[+a.slice(1)];
    return b === 'gain' ? band.gain : b === 'q' ? band.q : band.freq;
  }
  if (kind === 'comp') return compOf(t.fx)[a as 'threshold'] ?? 0;
  if (!t.amp) return 0;
  if (kind === 'amp') return t.amp.knobs[a as (typeof AMP_KNOBS)[number]] ?? 0.5;
  const d = pedalDef(a);
  if (!d) return 0;
  const st = pedalOf(t.amp, d);
  return b === 'on' ? (st.on ? 1 : 0) : st.p[+b] ?? 0;
}

/** A trilha com o parâmetro valendo `v` (cópia; o resto fica igual). */
export function setFxParam(t: Track, id: string, v: number): Track {
  const [kind, a, b] = id.split('.');
  if (kind === 'eq') {
    const eq = eqOf(t.fx);
    if (a === 'hp') return { ...t, fx: { ...t.fx, eq: { ...eq, hp: { ...eq.hp, freq: v } } } };
    if (a === 'lp') return { ...t, fx: { ...t.fx, eq: { ...eq, lp: { ...eq.lp, freq: v } } } };
    const i = +a.slice(1);
    const bands = eq.bands.map((x, j) => (j === i ? { ...x, [b]: v } : x));
    return { ...t, fx: { ...t.fx, eq: { ...eq, bands } } };
  }
  if (kind === 'comp') return { ...t, fx: { ...t.fx, compressor: { ...compOf(t.fx), [a]: v } } };
  if (!t.amp) return t;
  if (kind === 'amp') return { ...t, amp: { ...t.amp, knobs: { ...t.amp.knobs, [a]: v } } };
  const d = pedalDef(a);
  if (!d) return t;
  const st = pedalOf(t.amp, d);
  const next = b === 'on' ? { ...st, on: v >= 0.5 } : { ...st, p: st.p.map((x, j) => (j === +b ? v : x)) };
  return { ...t, amp: { ...t.amp, pedals: { ...t.amp.pedals, [a]: next } } };
}

/** Faixas de automação de efeito que valem (com pontos). */
export const fxLanes = (t: Track) => (t.automation ?? []).filter((l) => l.points.length > 0 && isFxParam(l.param));

/** A trilha como ela soa no tempo `beat`: cada parâmetro de efeito automatizado no valor da curva. */
export function withFxAuto(t: Track, beat: number): Track {
  const lanes = fxLanes(t);
  let out = t;
  for (const l of lanes) out = setFxParam(out, l.param, valueAt(l.points, beat));
  return out;
}

/**
 * Parâmetros de efeito automatizáveis da trilha, agrupados: EQ e compressor sempre; com o rack ligado, os
 * botões do amp e os pedais ligados (botões e liga/desliga). Pedais desligados aparecem só se já têm curva.
 */
export function fxAutoParams(t: Track): AutoParamInfo[] {
  const T = tr();
  const out: AutoParamInfo[] = [];
  const eqG = T.fx.eq, compG = T.fx.comp;
  out.push(
    { id: 'eq.hp', group: eqG, name: `${T.fx.highpass}`, min: EQ_F_MIN, max: 2000, log: true, base: (t) => getFxParam(t, 'eq.hp'), format: hz },
    { id: 'eq.lp', group: eqG, name: `${T.fx.lowpass}`, min: 1000, max: EQ_F_MAX, log: true, base: (t) => getFxParam(t, 'eq.lp'), format: hz },
  );
  for (let i = 0; i < 4; i++) {
    const n = bandName(i);
    out.push(
      { id: `eq.b${i}.gain`, group: eqG, name: `${n} · ${T.fx.gain}`, min: -EQ_GAIN_MAX, max: EQ_GAIN_MAX, base: (t) => getFxParam(t, `eq.b${i}.gain`), format: db },
      { id: `eq.b${i}.freq`, group: eqG, name: `${n} · Hz`, min: EQ_F_MIN, max: EQ_F_MAX, log: true, base: (t) => getFxParam(t, `eq.b${i}.freq`), format: hz },
    );
  }
  const comp: [keyof typeof DEFAULT_COMP, string, number, number, (v: number) => string, boolean?][] = [
    ['threshold', T.fx.threshold, -60, 0, (v) => `${num(v)} dB`],
    ['ratio', T.fx.ratio, 1, 20, (v) => `${num(v)} : 1`, true],
    ['attack', T.fx.attack, 0.1, 100, (v) => `${num(v, v < 10 ? 1 : 0)} ms`, true],
    ['release', T.fx.release, 10, 1000, (v) => `${Math.round(v)} ms`, true],
    ['makeup', T.fx.makeup, 0, 24, db],
  ];
  for (const [k, name, min, max, format, log] of comp) {
    out.push({ id: `comp.${k}`, group: compG, name, min, max, log, base: (t) => getFxParam(t, `comp.${k}`), format });
  }
  const used = new Set(fxLanes(t).map((l) => l.param.split('.').slice(0, 2).join('.')));
  const rig = t.amp;
  if (rig && (rig.on || [...used].some(isRigParam))) {
    if (rig.amp !== 'none' || AMP_KNOBS.some((k) => used.has(`amp.${k}`))) {
      for (const k of AMP_KNOBS) {
        out.push({ id: `amp.${k}`, group: T.rack.amp, name: T.rack.knobs[k], min: 0, max: 1, base: (t) => getFxParam(t, `amp.${k}`), format: knob });
      }
    }
    const inst = rigInstrument(rig);
    for (const d of PEDALS) {
      if (SPECIAL.has(d.id) || !pedalFor(d, inst)) continue;
      const st = pedalOf(rig, d);
      if (!st.on && !used.has(`pedal.${d.id}`)) continue;
      out.push(...pedalParams(rig, d));
    }
  }
  return out;
}

/** Liga/desliga e botões contínuos de um pedal (os menus e as chaves ficam de fora). */
function pedalParams(rig: AmpRig, d: PedalDef): AutoParamInfo[] {
  const st = pedalOf(rig, d);
  const params = paramsOf(d, st.model);
  const out: AutoParamInfo[] = [
    {
      id: `pedal.${d.id}.on`, group: d.name, name: tr().fx.on, min: 0, max: 1, step: true,
      base: (t) => getFxParam(t, `pedal.${d.id}.on`),
      format: (v) => (v >= 0.5 ? tr().fx.on : tr().fx.off),
    },
  ];
  params.forEach((x, i) => {
    // menus (tipo de reverb etc.) e o tamanho do reverb (refaz a resposta ao impulso) não são automatizáveis
    if (x.options || (d.id === 'reverb' && i === 0)) return;
    out.push({
      id: `pedal.${d.id}.${i}`, group: d.name, name: x.label, min: 0, max: 1,
      base: (t) => getFxParam(t, `pedal.${d.id}.${i}`),
      format: (v) => {
        if (!x.fmt) return knob(v);
        const all = [...st.p];
        all[i] = v;
        return x.fmt(v, all);
      },
    });
  });
  return out;
}
