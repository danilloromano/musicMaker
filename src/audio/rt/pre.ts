// Pedais de antes do amp (mono), como os do rack do app (amp.ts): mesmos filtros, curvas e valores.
import { Curve } from './curves';
import { Biquad, Highpass1, Shaper, applyGain, tiny } from './dsp';
import { BASS_OD, BASS_DIODE, BASS_PRE_HIGH, BASS_PRE_LOW, BASS_PRE_MID_Q, bassPreSettings, bassSynthSettings, BASS_FUZZ, BASS_OCTAVE, BASS_TUBE, BassDriveArgs, FUZZ_GATED, FUZZ_OCTAVE, FUZZ_SQUARE, DIST_INDUSTRIAL, DIST_LEAD, DIST_VINTAGE, OD_BROWN, OD_PURPLE, OD_RED, BOOST_SILICON, BOOST_TAPE, midBoostSettings, COMP_REF, DIST_ORANGE, EQ_BANDS, eqDb, eqKind, FUZZ_BENDER, HARMONY_DEF, HARMONY_STEPS, OD_BLUE, OD_WHITE, TREBLE_BOOST, compSettings, envFilterSettings, expMap, harmonyKey, harmonyScale, harmonyStep, gateSettings, pitchVoices, univibeKind, wahSettings } from './pedalMath';
import { HarmonyCore, OctaveCore, PitchCore, SynthCore, UnivibeCore } from './cores';
import { Fx, add, copy, f32, gateTable, num, scale } from './base';

// ---------- Pedais ----------

/** Noise gate (ver noiseGate em amp.ts): envelope retificado → curva de abertura → ataque rápido + release. */
class Gate extends Fx {
  private pre = this.p(1);
  private rect = new Shaper(gateTable('rect'), this.sr);
  private open = new Shaper(gateTable('open'), this.sr);
  private clamp = new Shaper(gateTable('clamp'), this.sr);
  private envLp = this.vb('lowpass', 150);
  private fast = this.bq('lowpass', 1 / (2 * Math.PI * 0.001));
  private rel = this.vb('lowpass', 5);
  private floor = this.p(0);
  run(b: Float64Array, n: number) {
    const rel = this.rel, envLp = this.envLp;
    rel.update();
    envLp.update();
    const g0 = this.pre.prev, dg = (this.pre.value - g0) / n;
    const f0 = this.floor.prev, df = (this.floor.value - f0) / n;
    for (let i = 0; i < n; i++) {
      const e = envLp.bq.tick(this.rect.tick(b[i] * (g0 + dg * (i + 1))));
      const o = this.open.tick(e);
      const fl = f0 + df * (i + 1);
      b[i] *= fl + (1 - fl) * this.clamp.tick(this.fast.tick(o) + rel.bq.tick(o));
    }
  }
  set(p: number[], snap: boolean) {
    // números de cada tipo em gateSettings (rt/pedalMath.ts)
    const s = gateSettings(p);
    this.pre.set(s.pre, snap);
    this.rel.f.set(1 / (2 * Math.PI * s.release), snap);
    this.envLp.f.set(s.env, snap);
    this.floor.set(s.floor, snap);
  }
}

/** Distorção simples (drivePedal): passa-altas → ganho → clipagem → tom → nível. */
class Drive extends Fx {
  private h: Biquad;
  private pre = this.p();
  private sh: Shaper;
  private dc = this.bq('highpass', 25);
  private tone = this.vb('lowpass', 3000);
  private out = this.p();
  constructor(sr: number, B: number, hp: number, private range: number, kind: Curve, private toneA: number, private toneB: number, private outScale: number) {
    super(sr, B);
    this.h = this.bq('highpass', hp);
    this.sh = this.clip(kind);
  }
  run(b: Float64Array, n: number) {
    this.h.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    this.dc.run(b, n);
    this.tone.run(b, n);
    applyGain(b, n, this.out);
  }
  set([drive, t, level]: number[], snap: boolean) {
    this.pre.set(1 + num(drive, 0.5) * this.range, snap);
    this.tone.f.set(expMap(num(t, 0.5), this.toneA, this.toneB), snap);
    this.out.set(this.outScale * num(level, 0.5) * 2, snap);
  }
}

interface FeedbackOpts { min: number; range: number; curve: Curve; bassCut: number; hump: [number, number]; toneA: number; toneB: number; out: number }

/** Overdrive com diodos na realimentação (TS808 / SD-1): limpo + parte clipada sem graves. */
class FeedbackDrive extends Fx {
  private clean = this.buf();
  private hp = new Highpass1(this.sr, 720);
  private pre = this.p();
  private sh: Shaper;
  private dc = this.bq('highpass', 30);
  private bass: Biquad;
  private hump: Biquad;
  private tone = this.vb('lowpass', 3000, 0.6);
  private out = this.p();
  constructor(sr: number, B: number, private o: FeedbackOpts) {
    super(sr, B);
    this.sh = this.clip(o.curve);
    this.bass = this.bq('lowshelf', 250, 0.7, -o.bassCut);
    this.hump = this.bq('peaking', o.hump[0], 0.7, o.hump[1]);
  }
  run(b: Float64Array, n: number) {
    copy(b, this.clean, n);
    this.hp.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    scale(b, n, 0.5);
    add(b, this.clean, n);
    this.dc.run(b, n);
    this.bass.run(b, n);
    this.hump.run(b, n);
    this.tone.run(b, n);
    applyGain(b, n, this.out);
  }
  set([drive, t, level]: number[], snap: boolean) {
    this.pre.set(this.o.min + num(drive, 0.4) * this.o.range, snap);
    this.tone.f.set(expMap(num(t, 0.5), this.o.toneA, this.o.toneB), snap);
    this.out.set(this.o.out * num(level, 0.5) * 2, snap);
  }
}

/** Overdrive transparente (Klon): limpo de banda cheia + sujo de germânio, cruzados pelo ganho. */
class TransparentDrive extends Fx {
  private cleanBuf = this.buf();
  private clean = this.p();
  private hp = new Highpass1(this.sr, 250);
  private pre = this.p();
  private sh = this.clip('germ');
  private lp = this.bq('lowpass', 6500);
  private dirty = this.p();
  private mid = this.bq('peaking', 1000, 0.8, 0.5);
  private treble = this.vb('highshelf', 1500);
  private dc = this.bq('highpass', 30);
  private out = this.p();
  run(b: Float64Array, n: number) {
    copy(b, this.cleanBuf, n);
    applyGain(this.cleanBuf, n, this.clean);
    this.hp.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    this.lp.run(b, n);
    applyGain(b, n, this.dirty);
    add(b, this.cleanBuf, n);
    this.mid.run(b, n);
    this.treble.run(b, n);
    this.dc.run(b, n);
    applyGain(b, n, this.out);
  }
  set([gain, tr, level]: number[], snap: boolean) {
    const g = num(gain, 0.35);
    this.clean.set(1 - g * 0.5, snap);
    this.pre.set(1 + g * 50, snap);
    this.dirty.set(0.1 + g * 0.35, snap);
    this.treble.db.set((num(tr, 0.5) - 0.5) * 20, snap);
    this.out.set(0.5 * num(level, 0.55) * 2, snap);
  }
}

/** Distorção Preta (RAT). */
class BlackDist extends Fx {
  private hp = new Highpass1(this.sr, 60);
  private emph = this.bq('peaking', 1000, 0.6, 3);
  private pre = this.p();
  private sh = this.clip('diode');
  private dc = this.bq('highpass', 30);
  private flt = this.vb('lowpass', 3000, 0.5);
  private out = this.p();
  run(b: Float64Array, n: number) {
    this.hp.run(b, n);
    this.emph.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    this.dc.run(b, n);
    this.flt.run(b, n);
    applyGain(b, n, this.out);
  }
  set([dist, f, vol]: number[], snap: boolean) {
    this.pre.set(2 + num(dist, 0.5) ** 2 * 400, snap);
    this.flt.f.set(expMap(1 - num(f, 0.4), 600, 14000), snap);
    this.out.set(0.3 * num(vol, 0.5) * 2, snap);
  }
}

/** Distorção Britânica (amp num pedal): dois estágios assimétricos e médios. */
class BritDist extends Fx {
  private hp = new Highpass1(this.sr, 90);
  private g1 = this.p();
  private s1 = this.clip('asym');
  private between = this.bq('lowpass', 5500);
  private g2 = this.p();
  private s2 = this.clip('soft');
  private dc = this.bq('highpass', 30);
  private mid = this.bq('peaking', 750, 0.8, 4);
  private tone = this.vb('highshelf', 2200);
  private cut = this.bq('lowpass', 7000);
  private out = this.p();
  run(b: Float64Array, n: number) {
    this.hp.run(b, n);
    applyGain(b, n, this.g1);
    this.s1.run(b, n);
    this.between.run(b, n);
    applyGain(b, n, this.g2);
    this.s2.run(b, n);
    this.dc.run(b, n);
    this.mid.run(b, n);
    this.tone.run(b, n);
    this.cut.run(b, n);
    applyGain(b, n, this.out);
  }
  set([gain, t, level]: number[], snap: boolean) {
    const g = num(gain, 0.5);
    this.g1.set(1.5 + g * 12, snap);
    this.g2.set(1 + g * 6, snap);
    this.tone.db.set((num(t, 0.5) - 0.5) * 18, snap);
    this.out.set(0.32 * num(level, 0.5) * 2, snap);
  }
}

/** Distorção Metal (MT-2): dois estágios duros e EQ ativo. */
class MetalDist extends Fx {
  private hp = new Highpass1(this.sr, 100);
  private g1 = this.p();
  private s1 = this.clip('hard');
  private between = this.bq('lowpass', 6000);
  private g2 = this.p();
  private s2 = this.clip('diode');
  private dc = this.bq('highpass', 30);
  private low = this.bq('lowshelf', 120, 0.7, 6);
  private mid = this.vb('peaking', 800, 0.9);
  private high = this.vb('highshelf', 3000);
  private fizz = this.bq('lowpass', 8000, 0.7);
  private out = this.p();
  run(b: Float64Array, n: number) {
    this.hp.run(b, n);
    applyGain(b, n, this.g1);
    this.s1.run(b, n);
    this.between.run(b, n);
    applyGain(b, n, this.g2);
    this.s2.run(b, n);
    this.dc.run(b, n);
    this.low.run(b, n);
    this.mid.run(b, n);
    this.high.run(b, n);
    this.fizz.run(b, n);
    applyGain(b, n, this.out);
  }
  set([drive, m, h, level]: number[], snap: boolean) {
    const d = num(drive, 0.6);
    this.g1.set(5 + d * 40, snap);
    this.g2.set(2 + d * 10, snap);
    this.mid.db.set((num(m, 0.3) - 0.5) * 30, snap);
    this.high.db.set((num(h, 0.55) - 0.5) * 24, snap);
    this.out.set(0.22 * num(level, 0.5) * 2, snap);
  }
}

/** Fuzz Muff (Big Muff): dois estágios macios e o tom que mistura passa-baixas e passa-altas. */
class MuffFuzz extends Fx {
  private hp = new Highpass1(this.sr, 80);
  private g1 = this.p();
  private s1 = this.clip('soft');
  private f1 = this.bq('lowpass', 3500);
  private g2 = this.p();
  private s2 = this.clip('soft');
  private dc = this.bq('highpass', 30);
  private lp = this.bq('lowpass', 700, 0.5);
  private hpT = this.bq('highpass', 1400, 0.5);
  private lg = this.p();
  private hg = this.p();
  private out = this.p();
  private hi = this.buf();
  run(b: Float64Array, n: number) {
    this.hp.run(b, n);
    applyGain(b, n, this.g1);
    this.s1.run(b, n);
    this.f1.run(b, n);
    applyGain(b, n, this.g2);
    this.s2.run(b, n);
    this.dc.run(b, n);
    copy(b, this.hi, n);
    this.lp.run(b, n);
    applyGain(b, n, this.lg);
    this.hpT.run(this.hi, n);
    applyGain(this.hi, n, this.hg);
    add(b, this.hi, n);
    applyGain(b, n, this.out);
  }
  set([sus, t, vol]: number[], snap: boolean) {
    const s = num(sus, 0.6), tt = num(t, 0.5);
    this.g1.set(3 + s * 30, snap);
    this.g2.set(2 + s * 12, snap);
    this.lg.set(1 - tt, snap);
    this.hg.set(tt * 1.3, snap);
    this.out.set(0.45 * num(vol, 0.5) * 2, snap);
  }
}

/** Fuzz Germânio (Fuzz Face): um estágio assimétrico, limpa tocando leve. */
class GermFuzz extends Fx {
  private hp = new Highpass1(this.sr, 40);
  private pre = this.p();
  private sh = this.clip('germAsym');
  private dc = this.bq('highpass', 30);
  private warm = this.bq('lowpass', 4500, 0.6);
  private out = this.p();
  run(b: Float64Array, n: number) {
    this.hp.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    this.dc.run(b, n);
    this.warm.run(b, n);
    applyGain(b, n, this.out);
  }
  set([fuzz, vol]: number[], snap: boolean) {
    this.pre.set(1 + num(fuzz, 0.65) * 60, snap);
    this.out.set(0.35 * num(vol, 0.5) * 2, snap);
  }
}

/** Equalizador gráfico de 7 bandas e volume. */
class GraphicEq extends Fx {
  private bands = EQ_BANDS.map((f) => this.vb('peaking', f, 1.4));
  private level = this.p();
  run(b: Float64Array, n: number) {
    for (const x of this.bands) x.run(b, n);
    applyGain(b, n, this.level);
  }
  set(p: number[], snap: boolean) {
    const kind = p[EQ_BANDS.length + 1];
    const k = eqKind(kind);
    this.bands.forEach((x, i) => {
      x.f.set(k.bands[i], snap);
      x.setQ(k.q);
      x.db.set(eqDb(p[i], kind), snap);
    });
    this.level.set(10 ** (((num(p[EQ_BANDS.length], 0.5) - 0.5) * 30) / 20), snap);
  }
}

/** Booster limpo: ganho linear e prateleiras. */
class BoostClean extends Fx {
  private g = this.p();
  private ls = this.vb('lowshelf', 120);
  private hs = this.vb('highshelf', 2500);
  run(b: Float64Array, n: number) {
    applyGain(b, n, this.g);
    this.ls.run(b, n);
    this.hs.run(b, n);
  }
  set([gain, bright, bass]: number[], snap: boolean) {
    this.g.set(1 + num(gain, 0.4) * 7, snap);
    this.hs.db.set(num(bright, 0.3) * 10, snap);
    this.ls.db.set((num(bass, 0.5) - 0.5) * 12, snap);
  }
}

/** Booster de médios (o case 'boostMid' de makePedal em amp.ts). */
class BoostMid extends Fx {
  private g = this.p();
  private pk = this.vb('peaking', 800, 0.9);
  run(b: Float64Array, n: number) {
    applyGain(b, n, this.g);
    this.pk.run(b, n);
  }
  set(p: number[], snap: boolean) {
    const s = midBoostSettings(p);
    this.g.set(s.gain * s.out, snap);
    this.pk.f.set(s.freq, snap);
    this.pk.db.set(s.db, snap);
  }
}

/** Booster FET: satura de leve, presença e tom. */
class BoostFet extends Fx {
  private hp = new Highpass1(this.sr, 70);
  private pre = this.p();
  private sh = this.clip('fet');
  private dc = this.bq('highpass', 25);
  private presence = this.bq('peaking', 2800, 0.8, 3);
  private tone = this.vb('lowpass', 8000, 0.6);
  private out = this.p();
  run(b: Float64Array, n: number) {
    this.hp.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    this.dc.run(b, n);
    this.presence.run(b, n);
    this.tone.run(b, n);
    applyGain(b, n, this.out);
  }
  set([gain, t, level]: number[], snap: boolean) {
    this.pre.set(1 + num(gain, 0.45) * 14, snap);
    this.tone.f.set(expMap(num(t, 0.55), 2500, 14000), snap);
    this.out.set((num(level, 0.5) * 2) / 1.49, snap);
  }
}

// ---------- Pedais de baixo ----------
// Todos misturam o sinal limpo de banda cheia (Blend) com o saturado: o grave continua firme e definido
// mesmo com muito drive, que é o que separa um drive de baixo de um de guitarra.

/** Mistura de blend: limpo (1 - blend) + sujo (blend × escala do circuito). */
const blendGains = (blend: number, wetScale: number) => ({ dry: 1 - blend, wet: blend * wetScale });

/** Pré DI de baixo (estilo SansAmp Bass Driver): válvula simulada, simulação de falante, graves e agudos. */
class BassDi extends Fx {
  private dryBuf = this.buf();
  private dry = this.p(0.3);
  private hp = new Highpass1(this.sr, 40);
  private pre = this.p();
  private sh = this.clip('asym');
  private dc = this.bq('highpass', 25);
  private cab = this.bq('lowpass', 5000, 0.7);
  private wet = this.p();
  private low = this.vb('lowshelf', 90);
  private high = this.vb('highshelf', 2500);
  private out = this.p();
  run(b: Float64Array, n: number) {
    copy(b, this.dryBuf, n);
    applyGain(this.dryBuf, n, this.dry);
    this.hp.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    this.dc.run(b, n);
    this.cab.run(b, n);
    applyGain(b, n, this.wet);
    add(b, this.dryBuf, n);
    this.low.run(b, n);
    this.high.run(b, n);
    applyGain(b, n, this.out);
  }
  set([drive, blend, bass, treble, level]: number[], snap: boolean) {
    const g = blendGains(num(blend, 0.7), 0.15);
    this.dry.set(g.dry, snap);
    this.wet.set(g.wet, snap);
    this.pre.set(1 + num(drive, 0.4) ** 2 * 60, snap);
    this.low.db.set((num(bass, 0.5) - 0.5) * 24, snap);
    this.high.db.set((num(treble, 0.5) - 0.5) * 24, snap);
    this.out.set(num(level, 0.5) * 2, snap);
  }
}

/**
 * Drive moderno de baixo (estilo Darkglass): só médios e agudos vão para a distorção (o grave fica no limpo),
 * Grunt engorda o grave que entra na distorção e Ataque realça o estalo das cordas.
 */
class BassModern extends Fx {
  private dryBuf = this.buf();
  private dry = this.p(0.4);
  private hp = new Highpass1(this.sr, 120);
  private grunt = this.vb('lowshelf', 250);
  private pre = this.p();
  private sh = this.clip('diode');
  private dc = this.bq('highpass', 30);
  private scoop = this.bq('peaking', 500, 0.8, -4);
  private attack = this.vb('highshelf', 2500);
  private fizz = this.bq('lowpass', 6500, 0.7);
  private wet = this.p();
  private out = this.p();
  run(b: Float64Array, n: number) {
    copy(b, this.dryBuf, n);
    applyGain(this.dryBuf, n, this.dry);
    this.hp.run(b, n);
    this.grunt.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    this.dc.run(b, n);
    this.scoop.run(b, n);
    this.attack.run(b, n);
    this.fizz.run(b, n);
    applyGain(b, n, this.wet);
    add(b, this.dryBuf, n);
    applyGain(b, n, this.out);
  }
  set([drive, blend, grunt, attack, level]: number[], snap: boolean) {
    const g = blendGains(num(blend, 0.6), 0.15);
    this.dry.set(g.dry, snap);
    this.wet.set(g.wet, snap);
    this.pre.set(1 + num(drive, 0.5) ** 2 * 150, snap);
    this.grunt.db.set(num(grunt, 0.5) * 12, snap);
    this.attack.db.set((num(attack, 0.5) - 0.5) * 24, snap);
    this.out.set(num(level, 0.5) * 2, snap);
  }
}

/** Fuzz de baixo: clipagem dura e tom, com o limpo misturado por baixo para o grave não sumir. */
/** Drive de baixo com Blend (bassBlendDrive em amp.ts): [Drive, Blend, Tom, Nível]; números em BassDriveArgs. */
class BassBlendDrive extends Fx {
  private dryBuf = this.buf();
  private dry = this.p(0.5);
  private hp: Highpass1;
  private pre = this.p();
  private sh: ReturnType<Fx['clip']>;
  constructor(sr: number, B: number, private a: BassDriveArgs) {
    super(sr, B);
    this.hp = new Highpass1(this.sr, a.hp);
    this.sh = this.clip(a.curve);
  }
  private dc = this.bq('highpass', 30);
  private tone = this.vb('lowpass', 3000, 0.6);
  private wet = this.p();
  private out = this.p();
  run(b: Float64Array, n: number) {
    copy(b, this.dryBuf, n);
    applyGain(this.dryBuf, n, this.dry);
    this.hp.run(b, n);
    applyGain(b, n, this.pre);
    this.sh.run(b, n);
    this.dc.run(b, n);
    this.tone.run(b, n);
    applyGain(b, n, this.wet);
    add(b, this.dryBuf, n);
    applyGain(b, n, this.out);
  }
  set([drive, blend, t, level]: number[], snap: boolean) {
    const a = this.a;
    const g = blendGains(num(blend, 0.5), a.scale);
    this.dry.set(g.dry, snap);
    this.wet.set(g.wet, snap);
    this.pre.set(a.min + num(drive, 0.6) * a.range, snap);
    this.tone.f.set(expMap(num(t, 0.5), a.toneA, a.toneB), snap);
    this.out.set(num(level, 0.5) * 2, snap);
  }
}

/**
 * Envelope filter (estilo Mu-Tron / Q-Tron, afinado para baixo): a força da nota move a frequência de um
 * passa-baixas ressonante (o "funk" clássico) ou de um passa-banda. Sobe: a nota abre o filtro; Desce: fecha.
 * Os coeficientes seguem as fórmulas do BiquadFilterNode (o passa-baixas com ressonância em dB), recalculados
 * a cada amostra como o nó faz quando a frequência recebe um sinal.
 */
class EnvFilter extends Fx {
  private rect = new Shaper(gateTable('rect'), this.sr);
  private envLp = this.vb('lowpass', 12);
  private base = this.p(200);
  private amount = this.p(0);
  private qdb = this.p(9);
  private q = this.p(5);
  private lpGain = this.p(1);
  private bpGain = this.p(0);
  private dry = this.p(0);
  private l1 = 0; private l2 = 0; private m1 = 0; private m2 = 0;
  private p1 = 0; private p2 = 0; private n1 = 0; private n2 = 0;
  run(b: Float64Array, n: number) {
    const sr = this.sr, nyq = sr / 2;
    const ramp = (p: { prev: number; value: number }) => [p.prev, (p.value - p.prev) / n] as const;
    const [b0, db] = ramp(this.base), [a0, da] = ramp(this.amount);
    const [qd0, dqd] = ramp(this.qdb), [q0, dq] = ramp(this.q);
    const [lg0, dlg] = ramp(this.lpGain), [bg0, dbg] = ramp(this.bpGain), [d0, dd] = ramp(this.dry);
    let l1 = this.l1, l2 = this.l2, m1 = this.m1, m2 = this.m2;
    let p1 = this.p1, p2 = this.p2, n1 = this.n1, n2 = this.n2;
    const envLp = this.envLp;
    envLp.update();
    for (let i = 0; i < n; i++) {
      const k = i + 1;
      const x = b[i];
      const e = envLp.bq.tick(this.rect.tick(x));
      const f = Math.min(nyq * 0.999, Math.max(1, b0 + db * k + e * (a0 + da * k)));
      const w = (2 * Math.PI * f) / sr, s = Math.sin(w), c = Math.cos(w);
      // passa-baixas (Q em dB, como no BiquadFilterNode)
      const al = s / (2 * 10 ** ((qd0 + dqd * k) / 20));
      const yl = (((1 - c) / 2) * (x + n2) + (1 - c) * n1 + 2 * c * m1 - (1 - al) * m2) / (1 + al);
      // passa-banda (Q linear)
      const ab = s / (2 * (q0 + dq * k));
      const yb = (ab * x - ab * p2 + 2 * c * l1 - (1 - ab) * l2) / (1 + ab);
      n2 = n1; n1 = x; m2 = m1; m1 = yl;
      p2 = p1; p1 = x; l2 = l1; l1 = yb;
      b[i] = yl * (lg0 + dlg * k) + yb * (bg0 + dbg * k) + x * (d0 + dd * k);
    }
    // estados desprezíveis viram zero (subnormais deixam o processamento muito lento no silêncio)
    this.l1 = tiny(l1); this.l2 = tiny(l2); this.m1 = tiny(m1); this.m2 = tiny(m2);
    this.p1 = tiny(p1); this.p2 = tiny(p2); this.n1 = tiny(n1); this.n2 = tiny(n2);
  }
  set(p: number[], snap: boolean) {
    const s = envFilterSettings(p);
    this.base.set(s.base, snap);
    this.amount.set(s.amount, snap);
    this.qdb.set(s.qdb, snap);
    this.q.set(s.q, snap);
    this.lpGain.set(s.lp, snap);
    this.bpGain.set(s.bp, snap);
    this.dry.set(s.dry, snap);
    this.envLp.f.set(s.env, snap);
  }
}

export function makeFx(id: string, sr: number, B: number): Fx | null {
  switch (id) {
    case 'gate': return new Gate(sr, B);
    case 'eq': return new GraphicEq(sr, B);
    case 'boostClean': return new BoostClean(sr, B);
    case 'boostFet': return new BoostFet(sr, B);
    case 'odGreen': return new FeedbackDrive(sr, B, { min: 12, range: 106, curve: 'soft', bassCut: 9, hump: [720, 4], toneA: 800, toneB: 5000, out: 0.37 });
    case 'odYellow': return new FeedbackDrive(sr, B, { min: 10, range: 120, curve: 'asym', bassCut: 6, hump: [900, 2], toneA: 1500, toneB: 9000, out: 0.4 });
    case 'odGold': return new TransparentDrive(sr, B);
    case 'dist': return new Drive(sr, B, 120, 250, 'hard', 1200, 9000, 0.25);
    case 'distBlack': return new BlackDist(sr, B);
    case 'distBrit': return new BritDist(sr, B);
    case 'distMetal': return new MetalDist(sr, B);
    case 'fuzz': return new Drive(sr, B, 60, 600, 'asym', 700, 6000, 0.25);
    case 'fuzzMuff': return new MuffFuzz(sr, B);
    case 'fuzzGerm': return new GermFuzz(sr, B);
    case 'boostTreble': return new Drive(sr, B, ...TREBLE_BOOST);
    case 'boostTape': return new Drive(sr, B, ...BOOST_TAPE);
    case 'boostSilicon': return new Drive(sr, B, ...BOOST_SILICON);
    case 'boostMid': return new BoostMid(sr, B);
    case 'odBlue': return new FeedbackDrive(sr, B, OD_BLUE);
    case 'odWhite': return new FeedbackDrive(sr, B, OD_WHITE);
    case 'odPurple': return new FeedbackDrive(sr, B, OD_PURPLE);
    case 'odRed': return new FeedbackDrive(sr, B, OD_RED);
    case 'odBrown': return new Drive(sr, B, ...OD_BROWN);
    case 'distOrange': return new Drive(sr, B, ...DIST_ORANGE);
    case 'distVintage': return new Drive(sr, B, ...DIST_VINTAGE);
    case 'distLead': return new Drive(sr, B, ...DIST_LEAD);
    case 'distIndustrial': return new Drive(sr, B, ...DIST_INDUSTRIAL);
    case 'fuzzBender': return new Drive(sr, B, ...FUZZ_BENDER);
    case 'fuzzOctave': return new Drive(sr, B, ...FUZZ_OCTAVE);
    case 'fuzzGated': return new Drive(sr, B, ...FUZZ_GATED);
    case 'fuzzSquare': return new Drive(sr, B, ...FUZZ_SQUARE);
    case 'bdOd': return new FeedbackDrive(sr, B, BASS_OD);
    case 'comp': return new Comp(sr, B);
    case 'octave': return new Octave(sr, B);
    case 'pitch': return new Pitch(sr, B);
    case 'harmony': return new Harmony(sr, B);
    case 'univibe': return new Univibe(sr, B);
    case 'wah': return new Wah(sr, B);
    case 'bdDi': return new BassDi(sr, B);
    case 'bdModern': return new BassModern(sr, B);
    case 'bdFuzz': return new BassBlendDrive(sr, B, BASS_FUZZ);
    case 'bdTube': return new BassBlendDrive(sr, B, BASS_TUBE);
    case 'bdDiode': return new BassBlendDrive(sr, B, BASS_DIODE);
    case 'bdOctave': return new BassBlendDrive(sr, B, BASS_OCTAVE);
    case 'envfilter': return new EnvFilter(sr, B);
    case 'bassSynth': return new BassSynth(sr, B);
    case 'bassPre': return new BassPre(sr, B);
    default: return null;
  }
}

/** Pedais (ids de circuito) que a monitoração de baixa latência já processa. */
export const RT_PEDALS = new Set([
  'gate', 'eq', 'boostClean', 'boostFet', 'odGreen', 'odYellow', 'odGold',
  'dist', 'distBlack', 'distBrit', 'distMetal', 'fuzz', 'fuzzMuff', 'fuzzGerm',
  'boostTreble', 'boostTape', 'boostSilicon', 'boostMid', 'odPurple', 'odRed', 'odBrown', 'odBlue', 'odWhite', 'distOrange', 'distVintage', 'distLead', 'distIndustrial', 'fuzzBender', 'fuzzOctave', 'fuzzGated', 'fuzzSquare', 'bdOd',
  'comp', 'octave', 'pitch', 'harmony', 'univibe', 'wah', 'bdDi', 'bdModern', 'bdFuzz', 'bdTube', 'bdDiode', 'bdOctave', 'envfilter', 'bassSynth', 'bassPre',
]);


// ---------- Compressor ----------

const dB = (x: number) => 20 * Math.log10(x);
const lin = (d: number) => 10 ** (d / 20);

/**
 * O algoritmo do DynamicsCompressorNode do Chromium (DynamicsCompressorKernel): curva estática com joelho
 * exponencial e razão constante depois dele, detector com "release de saturação", envelope com ataque
 * pelo maior excesso visto e release adaptativo (mais compressão = volta mais rápido), curva em seno e o
 * ganho de compensação automático (60% da redução de um sinal em 0 dBFS). Processa em divisões de 32 amostras.
 * Sem o pré-atraso de 6 ms do original: na monitoração ele seria só latência.
 */
class ChromeCompressor {
  private detector = 0;
  private gain = 1;
  private maxAttackDiff = -1;
  private key = '';
  private k = 1;
  private linThr = 1;
  private kneeThr = 1;
  private kneeThrDb = 0;
  private yKneeThrDb = 0;
  private slope = 1;
  constructor(private sr: number) {}
  private knee(x: number, k: number) {
    if (x < this.linThr) return x;
    return this.linThr + (1 - Math.exp(-k * (x - this.linThr))) / k;
  }
  private saturate(x: number, k: number) {
    if (x < this.kneeThr) return this.knee(x, k);
    return lin(this.yKneeThrDb + this.slope * (dB(x) - this.kneeThrDb));
  }
  private slopeAt(x: number, k: number) {
    if (x < this.linThr) return 1;
    const x2 = x * 1.001;
    return (dB(this.knee(x2, k)) - dB(this.knee(x, k))) / (dB(x2) - dB(x));
  }
  private curve(thr: number, kneeDb: number, ratio: number) {
    const key = `${thr}|${kneeDb}|${ratio}`;
    if (key === this.key) return this.k;
    this.key = key;
    this.linThr = lin(thr);
    this.slope = 1 / ratio;
    // k tal que a inclinação no fim do joelho seja 1/razão (busca geométrica, 15 passos)
    const x = lin(thr + kneeDb);
    let minK = 0.1, maxK = 10000, k = 5;
    for (let i = 0; i < 15; i++) {
      if (this.slopeAt(x, k) < this.slope) maxK = k;
      else minK = k;
      k = Math.sqrt(minK * maxK);
    }
    this.kneeThrDb = thr + kneeDb;
    this.kneeThr = lin(this.kneeThrDb);
    this.yKneeThrDb = dB(this.knee(this.kneeThr, k));
    this.k = k;
    return k;
  }
  process(b: Float64Array, n: number, thr: number, kneeDb: number, ratio: number, attack: number, release: number) {
    const k = this.curve(thr, kneeDb, ratio);
    const makeup = (1 / this.saturate(1, k)) ** 0.6;
    const attackFrames = Math.max(0.001, attack) * this.sr;
    const releaseFrames = this.sr * release;
    const satReleaseFrames = 0.0025 * this.sr;
    // release adaptativo: curva que passa por 4 pontos (zonas de 9%, 16%, 42% e 98% do release)
    const y1 = releaseFrames * 0.09, y2 = releaseFrames * 0.16, y3 = releaseFrames * 0.42, y4 = releaseFrames * 0.98;
    const kA = 0.9999999999999998 * y1 + 1.8432219684323923e-16 * y2 - 1.9373394351676423e-16 * y3 + 8.824516011816245e-18 * y4;
    const kB = -1.5788320352845888 * y1 + 2.3305837032074286 * y2 - 0.9141194204840429 * y3 + 0.1623677525612032 * y4;
    const kC = 0.5334142869106424 * y1 - 1.272736789213631 * y2 + 0.9258856042207512 * y3 - 0.18656310191776226 * y4;
    const kD = 0.08783463138207234 * y1 - 0.1694162967925622 * y2 + 0.08588057951595272 * y3 - 0.00429891410546283 * y4;
    const kE = -0.042416883008123074 * y1 + 0.1115693827987602 * y2 - 0.09764676325265872 * y3 + 0.028494263462021576 * y4;
    for (let d = 0; d < n; d += 32) {
      const end = Math.min(n, d + 32);
      let det = this.detector;
      if (!Number.isFinite(det)) det = 1;
      const scaled = Math.asin(Math.min(1, det)) / (Math.PI / 2);
      let rate: number;
      let diff = dB(this.gain / scaled);
      if (scaled > this.gain) {
        this.maxAttackDiff = -1;
        if (!Number.isFinite(diff)) diff = -1;
        const x = 0.25 * (Math.min(0, Math.max(-12, diff)) + 12);
        const frames = kA + kB * x + kC * x * x + kD * x * x * x + kE * x * x * x * x;
        rate = lin(5 / frames);
      } else {
        if (!Number.isFinite(diff)) diff = 1;
        if (this.maxAttackDiff === -1 || this.maxAttackDiff < diff) this.maxAttackDiff = diff;
        const eff = Math.max(0.5, this.maxAttackDiff);
        rate = 1 - (0.25 / eff) ** (1 / attackFrames);
      }
      let g = this.gain;
      for (let i = d; i < end; i++) {
        const ax = Math.abs(b[i]);
        const att = ax <= 0.0001 ? 1 : this.saturate(ax, k) / ax;
        const attDb = Math.max(2, -dB(att));
        const satRate = lin(attDb / satReleaseFrames) - 1;
        det += (att - det) * (att > det ? satRate : 1);
        det = Math.min(1, det);
        if (!Number.isFinite(det)) det = 1;
        if (rate < 1) g += (scaled - g) * rate;
        else g = Math.min(1, g * rate);
        b[i] *= makeup * Math.sin((Math.PI / 2) * g);
      }
      this.gain = g;
      this.detector = det;
    }
  }
}

/** Compressor de pedal (compPedal em amp.ts): compressão paralela com blend e compensação automática. */
class Comp extends Fx {
  private c = new ChromeCompressor(this.sr);
  private tone = this.vb('lowpass', 20000, 0.5);
  private dryBuf = this.buf();
  private dry = this.p(0);
  private wet = this.p(1);
  private out = this.p(1);
  private s = compSettings(0.5, 0.35, 0);
  run(b: Float64Array, n: number) {
    copy(b, this.dryBuf, n);
    applyGain(this.dryBuf, n, this.dry);
    const s = this.s;
    this.c.process(b, n, s.threshold, s.knee, s.ratio, s.attack, s.release);
    this.tone.run(b, n);
    applyGain(b, n, this.wet);
    add(b, this.dryBuf, n);
    applyGain(b, n, this.out);
  }
  set([sus, lvl, att, blend, mode]: number[], snap: boolean) {
    const s = (this.s = compSettings(num(sus, 0.5), num(att, 0.35), num(mode, 0)));
    this.tone.f.set(s.tone, snap);
    const slope = 1 - 1 / s.ratio;
    const reduction = Math.max(0, (COMP_REF - s.threshold) * slope);
    const builtIn = 0.6 * -s.threshold * slope;
    const bl = num(blend, 0.85);
    this.wet.set(bl * 10 ** ((reduction - builtIn) / 20), snap);
    this.dry.set(1 - bl, snap);
    this.out.set(num(lvl, 0.5) * 2, snap);
  }
}

// ---------- Pedais que no app são AudioWorklets (mesmo núcleo: rt/cores.ts) ----------

/** Octaver: direto + oitavas abaixo. */
class Octave extends Fx {
  private core = new OctaveCore(this.sr);
  private sub = this.buf();
  private dry = this.p();
  private g1 = this.p(0);
  private g2 = this.p(0);
  run(b: Float64Array, n: number) {
    this.core.process(b, [this.sub], n, f32(this.g1), f32(this.g2));
    applyGain(b, n, this.dry);
    add(b, this.sub, n);
  }
  set([direct, sub1, sub2, kind]: number[], snap: boolean) {
    this.core.setKind(num(kind, 0));
    this.dry.set(num(direct, 0.7) * 1.4, snap);
    this.g1.set(num(sub1, 0.6) * 3, snap);
    this.g2.set(num(sub2, 0) * 3, snap);
  }
}

/** Synth de Baixo (bassSynthPedal): direto + synth. */
class BassSynth extends Fx {
  private core = new SynthCore(this.sr);
  private syn = this.buf();
  private dry = this.p();
  private wave = 0;
  private cutoff = this.p(300);
  private damp = this.p(1);
  private sweep = this.p(2.5);
  private gain = this.p(0);
  run(b: Float64Array, n: number) {
    this.core.process(b, [this.syn], n, this.wave, f32(this.cutoff), f32(this.damp), f32(this.sweep), f32(this.gain));
    applyGain(b, n, this.dry);
    add(b, this.syn, n);
  }
  set(p: number[], snap: boolean) {
    const s = bassSynthSettings(p);
    this.wave = s.wave;
    this.dry.set(s.dry, snap);
    this.cutoff.set(s.cutoff, snap);
    this.damp.set(s.damp, snap);
    this.sweep.set(s.sweep, snap);
    this.gain.set(s.gain, snap);
  }
}

/** Pré de Baixo (bassPrePedal). */
class BassPre extends Fx {
  private low = this.vb('lowshelf', BASS_PRE_LOW);
  private mid = this.vb('peaking', 500, BASS_PRE_MID_Q);
  private high = this.vb('highshelf', BASS_PRE_HIGH);
  private curve = this.vb('peaking', 500, 0.7);
  private out = this.p();
  run(b: Float64Array, n: number) {
    for (const f of [this.low, this.mid, this.high, this.curve]) {
      f.update();
      for (let i = 0; i < n; i++) b[i] = f.bq.tick(b[i]);
    }
    applyGain(b, n, this.out);
  }
  set(p: number[], snap: boolean) {
    const s = bassPreSettings(p);
    this.low.db.set(s.low, snap);
    this.mid.db.set(s.mid, snap);
    this.mid.f.set(s.midF, snap);
    this.high.db.set(s.high, snap);
    this.curve.setQ(s.curve.q);
    this.curve.f.set(s.curve.f, snap);
    this.curve.db.set(s.curve.db, snap);
    this.out.set(s.out, snap);
  }
}

/** Pitch (pitchPedalHQ): direto + transposto (WSOLA) com o agudo arredondado. */
class Pitch extends Fx {
  private core = new PitchCore(this.sr);
  /** segunda voz (Espelho, Dobra, Com Oitava): criada só quando um desses tipos é escolhido */
  private core2: PitchCore | null = null;
  private wetBuf = this.buf();
  private buf2 = this.buf();
  private tone = this.bq('lowpass', 9000);
  private ratio = this.p(2);
  private ratio2 = this.p(1);
  private g1 = this.p(1);
  private g2 = this.p(0);
  private dry = this.p();
  private wet = this.p();
  run(b: Float64Array, n: number) {
    this.core.process(b, [this.wetBuf], n, f32(this.ratio));
    applyGain(this.wetBuf, n, this.g1);
    if (this.core2) {
      this.core2.process(b, [this.buf2], n, f32(this.ratio2));
      applyGain(this.buf2, n, this.g2);
      add(this.wetBuf, this.buf2, n);
    }
    this.tone.run(this.wetBuf, n);
    applyGain(this.wetBuf, n, this.wet);
    applyGain(b, n, this.dry);
    add(b, this.wetBuf, n);
  }
  set(p: number[], snap: boolean) {
    const v = pitchVoices(p);
    this.ratio.set(v.r1, snap);
    this.g1.set(v.g1, snap);
    if (v.g2 > 0 && !this.core2) this.core2 = new PitchCore(this.sr);
    this.ratio2.set(v.r2, snap);
    this.g2.set(v.g2, snap);
    const m = num(p[2], 0.5);
    this.dry.set(Math.min(1, 2 * (1 - m)), snap);
    this.wet.set(Math.min(1, 2 * m), snap);
  }
}

/** Harmonizador: direto + voz na escala (tom da música ou o do pedal). */
class Harmony extends Fx {
  private core = new HarmonyCore(this.sr);
  private voice = this.buf();
  private level = this.p(0);
  private sent = '';
  run(b: Float64Array, n: number) {
    this.core.process(b, [this.voice], n, f32(this.level));
    add(b, this.voice, n);
  }
  set([key, step, voice, minor, manual]: number[], snap: boolean) {
    this.level.set(num(voice, 0.6) * 1.5, snap);
    const song = num(manual, 0) < 0.5 ? this.env.song : null;
    const msg = {
      key: song ? song.root : harmonyKey(num(key, 0)),
      scale: harmonyScale(num(minor, 0), song ? song.minor : undefined),
      offset: HARMONY_STEPS[harmonyStep(num(step, HARMONY_DEF))].deg,
    };
    const k = JSON.stringify(msg);
    if (k !== this.sent) {
      this.sent = k;
      this.core.setKey(msg);
    }
  }
}

/** Univibe: pré com saturação suave, 30% do direto + 70% do defasado. */
class Univibe extends Fx {
  private sat = this.clip('tape');
  private core = new UnivibeCore(this.sr);
  private wetBuf = this.buf();
  private rate = this.p(2);
  private depth = this.p(0.65);
  private out = this.p();
  private dry = this.p(0.3);
  private wet = this.p(0.7);
  run(b: Float64Array, n: number) {
    scale(b, n, 1.4);
    this.sat.run(b, n);
    this.core.process(b, [this.wetBuf], n, f32(this.rate), f32(this.depth));
    applyGain(b, n, this.dry);
    applyGain(this.wetBuf, n, this.wet);
    add(b, this.wetBuf, n);
    applyGain(b, n, this.out);
  }
  set([rate, depth, vol, kind]: number[], snap: boolean) {
    const k = univibeKind(num(kind, 0));
    this.core.setKind(num(kind, 0));
    this.rate.set(expMap(num(rate, 0.35), 0.4, 12), snap);
    this.depth.set(num(depth, 0.65), snap);
    this.dry.set(k.dry, snap);
    this.wet.set(k.wet, snap);
    this.out.set(((num(vol, 0.5) * 2) / 1.4) * 1.1 * k.gain, snap);
  }
}

/**
 * Wah: passa-banda ressonante (fórmula do BiquadFilterNode, recalculada a cada amostra como o nó faz quando a
 * frequência recebe um sinal) na posição do pedal; no Auto o envelope da palhetada soma à frequência.
 */
export class Wah extends Fx {
  /** frequência vinda da automação (Hz); null = a do botão Posição */
  ext: number | null = null;
  /** modo Auto (a automação converte a posição do pedal em Hz conforme o modo) */
  auto = false;
  /** valor do menu Tipo (a automação converte a posição em Hz na faixa dele) */
  kind = 0;
  private dry = this.p(0.12);
  private rect = new Shaper(gateTable('rect'), this.sr);
  private envLp = this.bq('lowpass', 9);
  private base = this.p(800);
  private amount = this.p(0);
  private q = this.p(4);
  private wet = this.p(1);
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  run(b: Float64Array, n: number) {
    const sr = this.sr, nyq = sr / 2;
    const b0 = this.ext ?? this.base.prev, db = this.ext !== null ? 0 : (this.base.value - b0) / n;
    const a0 = this.amount.prev, da = (this.amount.value - a0) / n;
    const q0 = this.q.prev, dq = (this.q.value - q0) / n;
    const w0 = this.wet.prev, dw = (this.wet.value - w0) / n;
    const r0 = this.dry.prev, dr = (this.dry.value - r0) / n;
    let x1 = this.x1, x2 = this.x2, y1 = this.y1, y2 = this.y2;
    for (let i = 0; i < n; i++) {
      const x = b[i];
      const e = this.envLp.tick(this.rect.tick(x));
      const f = Math.min(nyq * 0.999, Math.max(1, b0 + db * (i + 1) + e * (a0 + da * (i + 1))));
      const w = (2 * Math.PI * f) / sr, al = Math.sin(w) / (2 * (q0 + dq * (i + 1))), c = -2 * Math.cos(w);
      const y = (al * x - al * x2 - c * y1 - (1 - al) * y2) / (1 + al);
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      b[i] = y * (w0 + dw * (i + 1)) + x * (r0 + dr * (i + 1));
    }
    this.x1 = tiny(x1);
    this.x2 = tiny(x2);
    this.y1 = tiny(y1);
    this.y2 = tiny(y2);
  }
  set(p: number[], snap: boolean) {
    const s = wahSettings(p);
    this.auto = s.auto;
    this.kind = num(p[4], 0);
    this.base.set(s.base, snap);
    this.amount.set(s.amount, snap);
    this.q.set(s.q, snap);
    this.wet.set(s.wet, snap);
    this.dry.set(s.dry, snap);
  }
}
