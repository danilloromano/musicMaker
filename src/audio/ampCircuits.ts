// Matemática dos circuitos dos amplificadores, sem dependência do navegador
// (é a mesma que a simulação de testes usa).

// ---------- Tone stack passivo (Graves / Médios / Agudos) ----------
// Topologia "TMB" usada por Fender e Marshall: três potenciômetros e três capacitores que interagem
// (mexer nos graves muda os médios etc.). Função de transferência de 3ª ordem conforme D. T. Yeh e
// J. O. Smith, "Discretization of the '59 Fender Bassman Tone Stack" (DAFx 2006).

export interface ToneStackParts {
  R1: number; // resistor de "slope"
  R2: number; // potenciômetro de graves
  R3: number; // potenciômetro de médios
  R4: number; // potenciômetro de agudos
  C1: number; // capacitor de agudos
  C2: number; // capacitor de graves
  C3: number; // capacitor de médios
}

/** Valores de componentes dos esquemas publicados. */
export const STACKS = {
  // Fender "blackface" AB763 (Twin Reverb)
  blackface: { R1: 100e3, R2: 250e3, R3: 10e3, R4: 250e3, C1: 250e-12, C2: 100e-9, C3: 47e-9 },
  // Fender 5F6-A Bassman (1959)
  bassman: { R1: 56e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 250e-12, C2: 20e-9, C3: 20e-9 },
  // Marshall JCM800 2203
  jcm800: { R1: 33e3, R2: 1e6, R3: 25e3, R4: 220e3, C1: 470e-12, C2: 22e-9, C3: 22e-9 },
  // lead moderno de alto ganho (estilo SLO-100): slope maior que o do JCM800
  slo: { R1: 47e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 470e-12, C2: 22e-9, C3: 22e-9 },
  // retificador americano de alto ganho (estilo Dual Rectifier): agudos com capacitor maior, valores aproximados
  rect: { R1: 47e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 680e-12, C2: 22e-9, C3: 22e-9 },
  // classe A britânico (estilo AC30 Top Boost): o circuito real só tem graves e agudos; aqui um TMB com médios
  // bem cavados e agudos abertos, que dá o "brilho de sino"
  topboost: { R1: 100e3, R2: 1e6, R3: 10e3, R4: 1e6, C1: 100e-12, C2: 47e-9, C3: 22e-9 },
  // metal americano (estilo 5150): capacitor de agudos pequeno, valores aproximados
  metal: { R1: 47e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 250e-12, C2: 22e-9, C3: 22e-9 },
  // baixo valvulado de palco (estilo SVT): capacitores de graves e médios maiores, grave fundo e médios cavados em 500 Hz.
  // O circuito real tem outro EQ (graves/médios com frequência/agudos); aqui um TMB que chega perto da curva
  svt: { R1: 47e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 250e-12, C2: 47e-9, C3: 47e-9 },
  // baixo transistorizado (estilo Gallien-Krueger RB): curva em "sorriso", médios bem cavados em 500 Hz e agudos
  // abertos. O circuito real é ativo e tem "contour" e EQ de 4 bandas; aqui um TMB que chega perto da curva
  gk: { R1: 100e3, R2: 1e6, R3: 10e3, R4: 250e3, C1: 250e-12, C2: 47e-9, C3: 47e-9 },
  // britânico dos anos 60 sem master (estilo 1959 Super Lead "plexi")
  plexi: { R1: 33e3, R2: 1e6, R3: 25e3, R4: 220e3, C1: 500e-12, C2: 22e-9, C3: 22e-9 },
  // overdrive "boutique" californiano (estilo ODS): valores aproximados das réplicas, médios mais presentes
  ods: { R1: 100e3, R2: 250e3, R3: 25e3, R4: 250e3, C1: 500e-12, C2: 22e-9, C3: 22e-9 },
  // boutique californiano de muita folga (estilo Two-Rock): parente do ODS com capacitor de agudos menor e médios mais abertos,
  // valores aproximados
  tworock: { R1: 100e3, R2: 250e3, R3: 25e3, R4: 250e3, C1: 250e-12, C2: 22e-9, C3: 22e-9 },
  // britânico de graves gordos (estilo dos cabeçotes ingleses dos anos 70): capacitor de graves maior
  thick: { R1: 47e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 470e-12, C2: 47e-9, C3: 22e-9 },
  // britânico de palco de muita folga (estilo Hiwatt DR103): o circuito real é diferente; aqui um TMB de médios
  // presentes e agudos firmes, valores aproximados
  hiwatt: { R1: 56e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 330e-12, C2: 22e-9, C3: 22e-9 },
  // lead californiano (estilo Mesa Mark IIC+): slope grande e capacitor de agudos alto, EQ logo após o 1º triodo;
  // o EQ gráfico de 5 bandas do real fica de fora, valores aproximados
  mark: { R1: 100e3, R2: 250e3, R3: 10e3, R4: 250e3, C1: 750e-12, C2: 22e-9, C3: 47e-9 },
  // alto ganho alemão (estilo Diezel VH4): capacitor de médios maior, médios mais firmes, valores aproximados
  german: { R1: 33e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 470e-12, C2: 22e-9, C3: 47e-9 },
  // baixo hi-fi moderno (estilo dos cabeçotes leves classe D): curva quase plana, valores aproximados
  hifi: { R1: 100e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 250e-12, C2: 47e-9, C3: 22e-9 },
  // baixo valvulado britânico (estilo dos cabeçotes ingleses de baixo dos anos 70): graves e médios gordos, valores aproximados
  bassBrit: { R1: 47e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 330e-12, C2: 47e-9, C3: 47e-9 },
  // baixo transistorizado dos anos 70 (estilo Acoustic 360): médios presentes e agudo macio, valores aproximados
  bass70s: { R1: 56e3, R2: 1e6, R3: 25e3, R4: 250e3, C1: 250e-12, C2: 47e-9, C3: 22e-9 },
} satisfies Record<string, ToneStackParts>;

/** Potenciômetro logarítmico (curva de áudio), como os de graves e médios dos amps. */
export const potLog = (v: number) => Math.exp((v - 1) * 3.4);

/** Coeficientes analógicos H(s) = (b1 s + b2 s² + b3 s³) / (1 + a1 s + a2 s² + a3 s³). t, m, l = posição dos pots (0..1). */
export function toneStackS({ R1, R2, R3, R4, C1, C2, C3 }: ToneStackParts, t: number, m: number, l: number) {
  const b1 = t * C1 * R1 + m * C3 * R3 + l * (C1 * R2 + C2 * R2) + (C1 * R3 + C2 * R3);
  const b2 =
    t * (C1 * C2 * R1 * R4 + C1 * C3 * R1 * R4) -
    m * m * (C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3) +
    m * (C1 * C3 * R1 * R3 + C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3) +
    l * (C1 * C2 * R1 * R2 + C1 * C2 * R2 * R4 + C1 * C3 * R2 * R4) +
    l * m * (C1 * C3 * R2 * R3 + C2 * C3 * R2 * R3) +
    (C1 * C2 * R1 * R3 + C1 * C2 * R3 * R4 + C1 * C3 * R3 * R4);
  const b3 =
    l * m * (C1 * C2 * C3 * R1 * R2 * R3 + C1 * C2 * C3 * R2 * R3 * R4) -
    m * m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R3 * R3 * R4) +
    m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R3 * R3 * R4) +
    t * C1 * C2 * C3 * R1 * R3 * R4 -
    t * m * C1 * C2 * C3 * R1 * R3 * R4 +
    t * l * C1 * C2 * C3 * R1 * R2 * R4;
  const a1 = C1 * R1 + C1 * R3 + C2 * R3 + C2 * R4 + C3 * R4 + m * C3 * R3 + l * (C1 * R2 + C2 * R2);
  const a2 =
    m * (C1 * C3 * R1 * R3 - C2 * C3 * R3 * R4 + C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3) +
    l * m * (C1 * C3 * R2 * R3 + C2 * C3 * R2 * R3) -
    m * m * (C1 * C3 * R3 * R3 + C2 * C3 * R3 * R3) +
    l * (C1 * C2 * R2 * R4 + C1 * C2 * R1 * R2 + C1 * C3 * R2 * R4 + C2 * C3 * R2 * R4) +
    (C1 * C2 * R1 * R4 + C1 * C3 * R1 * R4 + C1 * C2 * R3 * R4 + C1 * C2 * R1 * R3 + C1 * C3 * R3 * R4 + C2 * C3 * R3 * R4);
  const a3 =
    l * m * (C1 * C2 * C3 * R1 * R2 * R3 + C1 * C2 * C3 * R2 * R3 * R4) -
    m * m * (C1 * C2 * C3 * R1 * R3 * R3 + C1 * C2 * C3 * R3 * R3 * R4) +
    m * (C1 * C2 * C3 * R3 * R3 * R4 + C1 * C2 * C3 * R1 * R3 * R3 - C1 * C2 * C3 * R1 * R3 * R4) +
    l * C1 * C2 * C3 * R1 * R2 * R4 +
    C1 * C2 * C3 * R1 * R3 * R4;
  return { b: [0, b1, b2, b3], a: [1, a1, a2, a3] };
}

/** Transformada bilinear de um filtro analógico (coeficientes em potências crescentes de s) para z⁻¹. */
export function bilinear(bs: number[], as: number[], sr: number) {
  const n = Math.max(bs.length, as.length) - 1;
  const c = 2 * sr;
  const mul = (p: number[], q: number[]) => {
    const r = new Array(p.length + q.length - 1).fill(0);
    p.forEach((x, i) => q.forEach((y, j) => (r[i + j] += x * y)));
    return r;
  };
  const term = (k: number) => {
    // s^k → c^k (1 - z⁻¹)^k (1 + z⁻¹)^(n-k)
    let p = [1];
    for (let i = 0; i < k; i++) p = mul(p, [1, -1]);
    for (let i = 0; i < n - k; i++) p = mul(p, [1, 1]);
    return p.map((x) => x * c ** k);
  };
  const b = new Array(n + 1).fill(0), a = new Array(n + 1).fill(0);
  for (let k = 0; k <= n; k++) {
    const t = term(k);
    for (let i = 0; i <= n; i++) {
      b[i] += (bs[k] ?? 0) * t[i];
      a[i] += (as[k] ?? 0) * t[i];
    }
  }
  return { b: b.map((x) => x / a[0]), a: a.map((x) => x / a[0]) };
}

/** Posição dos pots a partir dos botões do app (0..1): graves e médios são logarítmicos, agudos linear. */
export const stackPots = (bass: number, mid: number, treble: number) => ({ t: treble, m: potLog(mid), l: potLog(bass) });

export function toneStackZ(p: ToneStackParts, bass: number, mid: number, treble: number, sr: number) {
  const { t, m, l } = stackPots(bass, mid, treble);
  const s = toneStackS(p, t, m, l);
  return bilinear(s.b, s.a, sr);
}

/** Módulo da resposta de um filtro digital numa frequência. */
export function magnitude(b: number[], a: number[], f: number, sr: number) {
  const w = (2 * Math.PI * f) / sr;
  const ev = (c: number[]) => {
    let re = 0, im = 0;
    c.forEach((x, k) => { re += x * Math.cos(-w * k); im += x * Math.sin(-w * k); });
    return Math.hypot(re, im);
  };
  return ev(b) / ev(a);
}

// ---------- Válvulas ----------

/** Quanto do curso da curva é usado: o joelho da saturação fica em ~1/HEAD do sinal cheio. */
export const HEAD = 4;

/**
 * Estágio de pré (triodo 12AX7) normalizado com inclinação 1 no centro. Assimétrico como a válvula real:
 * do lado positivo a grade começa a conduzir e comprime cedo; do lado negativo a válvula corta mais tarde
 * e mais duro. A assimetria gera harmônicos pares, o "calor" do pré valvulado.
 */
export function triode(x: number) {
  const u = HEAD * x;
  const y = u >= 0 ? Math.tanh(u) : -1.4 * Math.tanh(-u / 1.4);
  return y / HEAD;
}

/**
 * Triodo "cold clipper" (2º estágio do JCM800 2203): polarizado perto do corte, com o resistor de catodo de 10 kΩ sem
 * capacitor. O lado que vai ao corte satura bem cedo e com joelho duro; o outro segue a curva normal. A assimetria
 * forte (muito harmônico par) é o rasgado característico do britânico dos anos 80.
 */
export function coldTriode(x: number) {
  const u = HEAD * x;
  const c = 0.4; // o corte chega com 40% da excursão do lado da grade
  const y = u >= 0 ? Math.tanh(u) : -u / (1 + (-u / c) ** 4) ** 0.25;
  return y / HEAD;
}

/**
 * Triodo seguido de um par de diodos de silício em antiparalelo (pré do Silver Jubilee 2555): os diodos cortam os
 * dois lados por igual num nível abaixo da saturação da válvula, com joelho firme. A distorção fica mais lisa,
 * comprimida e com sustain, menos "rasgada" que a do cold clipper.
 */
export function diodeTriode(x: number) {
  const v = HEAD * triode(x);
  const c = 0.55; // os diodos conduzem com 55% da excursão da válvula
  return v / (1 + Math.abs(v / c) ** 3) ** (1 / 3) / HEAD;
}

/** Curva de cada triodo do pré: a normal, o cold clipper ou o triodo com diodos. */
export type StageCurve = 'triode' | 'cold' | 'diode';

/** Estágio de potência push-pull: simétrico (os dois lados se cancelam), satura macio, harmônicos ímpares. */
export function powerTube(x: number) {
  return Math.tanh(HEAD * x) / HEAD;
}

// ---------- Modelos ----------

export interface AmpModel {
  id: string;
  name: string;
  desc: string;
  /** de que circuito vêm o tone stack e a ordem dos estágios */
  ref: string;
  stack: ToneStackParts;
  /** 'early' = tone stack logo depois do 1º triodo (Fender); 'late' = depois de toda a distorção (Marshall, Bassman) */
  stackPos: 'early' | 'late';
  inHp: number; // capacitor de entrada (Hz)
  v1: number; // ganho do 1º triodo, antes do botão de ganho
  stages: number[]; // ganhos dos triodos depois do botão de ganho
  /** índice em `stages` do triodo polarizado a frio ("cold clipper", ver coldTriode), se houver */
  cold?: number;
  /** índice em `stages` do triodo com diodos de clipagem depois (ver diodeTriode), se houver */
  diode?: number;
  stageHp: number; // corte de graves entre estágios (capacitor de catodo/acoplamento), em Hz
  stageLp: number; // corte de agudos de cada estágio (capacitância Miller), em Hz
  bright: number; // dB do capacitor "bright" no pot de ganho (some com o ganho no máximo)
  power: number; // quanto o master empurra as válvulas de potência
  postLp?: number; // corte final de agudos (Hz)
  /** quanto do volume perdido no pot de ganho é devolvido na saída (0 = nada, 1 = tudo): o Ganho mexe na sujeira, não só no volume */
  comp: number;
  out: number; // compensação de volume (ajustada na simulação)
  /** amp de baixo (o rack no modo Baixo mostra só estes; no modo Guitarra, só os outros) */
  bass?: boolean;
}

export const AMPS: AmpModel[] = [
  {
    id: 'clean', name: 'Limpo Americano', desc: 'Limpo cristalino, médios cavados, muita folga',
    ref: 'Tone stack Fender AB763 "blackface" (Twin Reverb); EQ logo após o 1º triodo',
    stack: STACKS.blackface, stackPos: 'early', inHp: 40, v1: 0.5, stages: [3], stageHp: 20, stageLp: 12000, bright: 6, power: 0.8, comp: 0.8, out: 2.82,
  },
  {
    id: 'deluxe', name: 'Combo Americano', desc: 'Limpo gordo que quebra cedo, ótimo para blues',
    ref: 'Combo americano pequeno estilo Deluxe Reverb AB763: tone stack "blackface" logo após o 1º triodo, mais ganho no pré e potência (6V6) saturando cedo',
    stack: STACKS.blackface, stackPos: 'early', inHp: 40, v1: 0.8, stages: [6], stageHp: 20, stageLp: 10000, bright: 0, power: 1.6, comp: 0.5, out: 1.3,
  },
  {
    id: 'tweed', name: 'Tweed Anos 50', desc: 'Distorção gorda e crua, graves soltos, rosna no volume',
    ref: 'Tweed 5F6-A Bassman tocado com guitarra (canais em ponte): EQ depois do seguidor de catodo, pré e potência saturando juntos',
    stack: STACKS.bassman, stackPos: 'late', inHp: 30, v1: 1.5, stages: [5], stageHp: 40, stageLp: 9000, bright: 4, power: 1.9, comp: 0.3, out: 0.372,
  },
  {
    id: 'jazz', name: 'Jazz Limpo', desc: 'Redondo e quente, agudos domados',
    ref: 'Tone stack Fender AB763 "blackface", com corte de agudos na saída',
    stack: STACKS.blackface, stackPos: 'early', inHp: 40, v1: 0.5, stages: [2], stageHp: 20, stageLp: 9000, bright: 0, power: 0.6, postLp: 4500, comp: 0.8, out: 5.64,
  },
  {
    id: 'crunch', name: 'Crunch Britânico', desc: 'Médios na cara, sujeira de válvula',
    ref: 'Tone stack Marshall JCM800 2203; EQ depois dos estágios de ganho',
    stack: STACKS.jcm800, stackPos: 'late', inHp: 60, v1: 1.5, stages: [8, 4], stageHp: 100, stageLp: 9000, bright: 5, power: 1.2, comp: 0.15, out: 0.525,
  },
  {
    id: 'high', name: 'Alto Ganho', desc: 'Distorção pesada e grave apertado',
    ref: 'Marshall JCM800 "envenenado": um triodo a mais e graves cortados entre estágios',
    stack: STACKS.jcm800, stackPos: 'late', inHp: 120, v1: 1.5, stages: [12, 8, 4], stageHp: 180, stageLp: 7000, bright: 3, power: 1.2, comp: 0.1, out: 0.433,
  },
  {
    id: 'brit80', name: 'Britânico Anos 80', desc: 'O rasgado do hard rock dos anos 80: médios agressivos, agudo serrilhado e ataque que corta',
    ref: 'Britânico de 100 W com master dos anos 80 (estilo JCM800 2203): pot de ganho com capacitor bright, 2º triodo "cold clipper" (catodo de 10 kΩ sem capacitor), 3º triodo quente, seguidor de catodo e EQ depois de tudo; potência EL34',
    stack: STACKS.jcm800, stackPos: 'late', inHp: 90, v1: 1.6, stages: [6, 10], cold: 0, stageHp: 110, stageLp: 8000, bright: 6, power: 1.3, comp: 0.12, out: 0.425,
  },
  {
    id: 'jubilee', name: 'Britânico Lead', desc: 'Lead britânico do fim dos anos 80: diodos no pré, distorção lisa e comprimida, sustain longo e médios na cara',
    ref: 'Britânico de 100 W do fim dos anos 80 (estilo Silver Jubilee 2555, canal lead): três triodos em cascata com par de diodos de silício clipando depois do 2º, EQ depois de tudo; potência EL34',
    stack: STACKS.jcm800, stackPos: 'late', inHp: 100, v1: 1.6, stages: [8, 6], diode: 0, stageHp: 120, stageLp: 7500, bright: 4, power: 1.2, comp: 0.12, out: 0.435,
  },
  {
    id: 'boutique', name: 'Overdrive Boutique', desc: 'Lead suave e vocal, médios cantando, sustain longo',
    ref: 'Overdrive boutique estilo ODS: EQ logo após o 1º triodo e cascata de ganho macia depois, agudos domados',
    stack: STACKS.ods, stackPos: 'early', inHp: 50, v1: 1.2, stages: [7, 4], stageHp: 90, stageLp: 6500, bright: 3, power: 1, postLp: 7000, comp: 0.3, out: 1,
  },
  {
    id: 'tworock', name: 'Limpo Boutique', desc: 'Limpo enorme e tridimensional, responde ao toque e quebra vocal no talo',
    ref: 'Boutique californiano estilo Two-Rock: EQ logo após o 1º triodo, muita folga na potência, agudos abertos e médios-graves cheios',
    stack: STACKS.tworock, stackPos: 'early', inHp: 40, v1: 0.9, stages: [5], stageHp: 40, stageLp: 11000, bright: 4, power: 1.1, postLp: 9000, comp: 0.5, out: 1.9,
  },
  {
    id: 'thick', name: 'Britânico Encorpado', desc: 'Médios-graves gordos, distorção grossa e áspera',
    ref: 'Cabeçote britânico estilo anos 70: EQ depois dos estágios de ganho, graves cheios entre estágios e potência bem empurrada',
    stack: STACKS.thick, stackPos: 'late', inHp: 60, v1: 1.5, stages: [10, 6], stageHp: 60, stageLp: 6000, bright: 2, power: 1.5, comp: 0.12, out: 0.41,
  },
  {
    id: 'lead', name: 'Lead Moderno', desc: 'Alto ganho liso e cortante, sustain infinito',
    ref: 'Lead de alto ganho estilo SLO-100: quatro triodos em cascata, EQ depois do ganho, graves apertados entre estágios',
    stack: STACKS.slo, stackPos: 'late', inHp: 100, v1: 1.5, stages: [14, 10, 5], stageHp: 150, stageLp: 7500, bright: 3, power: 1.1, comp: 0.1, out: 0.437,
  },
  {
    id: 'vintage', name: 'Britânico Vintage', desc: 'Rugido dos anos 60/70, sujeira das válvulas de potência',
    ref: 'Britânico sem master estilo 1959 Super Lead (canais em ponte): pouco ganho no pré, capacitor bright forte, potência saturando',
    stack: STACKS.plexi, stackPos: 'late', inHp: 50, v1: 1.5, stages: [5], stageHp: 60, stageLp: 10000, bright: 7, power: 1.9, comp: 0.3, out: 0.513,
  },
  {
    id: 'plexi50', name: 'Britânico 50 Watts', desc: 'Plexi de 50 W: quebra mais cedo, solto e comprimido, o rock do fim dos anos 60',
    ref: 'Britânico de 50 W sem master estilo 1987 (canais em ponte): mesmo pré do 100 W, mas só duas EL34 e transformador menor, a potência satura e comprime bem antes; graves mais soltos e agudo um pouco mais macio',
    stack: STACKS.plexi, stackPos: 'late', inHp: 45, v1: 1.5, stages: [5.5], stageHp: 50, stageLp: 9500, bright: 6, power: 2.4, postLp: 9000, comp: 0.35, out: 0.367,
  },
  {
    id: 'rectifier', name: 'Retificador Americano', desc: 'Alto ganho moderno, grave enorme e solto, médios cavados',
    ref: 'Alto ganho americano estilo Dual Rectifier: três triodos em cascata, EQ depois do ganho, graves mais soltos entre estágios e potência empurrada',
    stack: STACKS.rect, stackPos: 'late', inHp: 70, v1: 1.5, stages: [14, 10, 6], stageHp: 70, stageLp: 6500, bright: 2, power: 1.6, comp: 0.1, out: 0.372,
  },
  {
    id: 'rect150', name: 'Retificador 150 Watts', desc: 'O retificador americano de 150 W: mesmo pré de alto ganho, grave mais apertado e firme, som focado e com muita folga',
    ref: 'Alto ganho americano de 150 W estilo Triple Rectifier: mesmo pré de três triodos do Dual, mas seis 6L6 e transformador maior; a potência quase não satura, o grave não embola e os graves são mais cortados entre estágios',
    stack: STACKS.rect, stackPos: 'late', inHp: 90, v1: 1.5, stages: [14, 10, 6], stageHp: 110, stageLp: 7000, bright: 2, power: 1, comp: 0.1, out: 0.403,
  },
  {
    id: 'classA', name: 'Classe A Britânico', desc: 'Brilho de sino, quebra cedo e responde à palhetada',
    ref: 'Classe A britânico estilo AC30 Top Boost: pouco ganho no pré, agudos abertos, válvulas de potência saturando cedo (sem realimentação)',
    stack: STACKS.topboost, stackPos: 'late', inHp: 40, v1: 1.5, stages: [4], stageHp: 40, stageLp: 12000, bright: 4, power: 1.8, postLp: 10000, comp: 0.4, out: 0.589,
  },
  {
    id: 'metal', name: 'Metal Americano', desc: 'Ganho extremo, grave apertado e médios agressivos',
    ref: 'Metal americano estilo 5150 (canal lead): quatro triodos em cascata com graves bem cortados entre estágios, EQ depois do ganho',
    stack: STACKS.metal, stackPos: 'late', inHp: 150, v1: 2, stages: [16, 12, 8], stageHp: 200, stageLp: 7000, bright: 3, power: 1.3, comp: 0.1, out: 0.363,
  },
  {
    id: 'plexiMod', name: 'Britânico Modificado', desc: 'Rugido britânico com ganho a mais: crunch quente e solto que vira lead',
    ref: 'Britânico de 50 W modificado (estilo "brown sound"/hot-rod plexi): um triodo a mais no pré, EQ depois do ganho, potência empurrada',
    stack: STACKS.plexi, stackPos: 'late', inHp: 80, v1: 1.5, stages: [10, 6], stageHp: 120, stageLp: 8000, bright: 4, power: 1.5, comp: 0.12, out: 0.437,
  },
  {
    id: 'stage', name: 'Britânico de Palco', desc: 'Limpo potente e articulado, muita folga; quebra firme só no talo',
    ref: 'Cabeçote britânico de palco de 100 W (estilo Hiwatt DR103): pré com pouco ganho, muita folga na potência e agudos firmes',
    stack: STACKS.hiwatt, stackPos: 'late', inHp: 50, v1: 1.2, stages: [3], stageHp: 50, stageLp: 12000, bright: 3, power: 0.9, comp: 0.65, out: 1.8,
  },
  {
    id: 'mark', name: 'Californiano de Lead', desc: 'Lead encorpado e focado, médios gordos e sustain de violino',
    ref: 'Lead californiano estilo Mesa Mark IIC+: EQ logo após o 1º triodo e cascata de ganho depois, graves apertados entre estágios',
    stack: STACKS.mark, stackPos: 'early', inHp: 90, v1: 1.5, stages: [12, 8, 4], stageHp: 140, stageLp: 7000, bright: 2, power: 1.3, postLp: 8000, comp: 0.1, out: 0.389,
  },
  {
    id: 'german', name: 'Alemão de Alto Ganho', desc: 'Alto ganho preciso e encorpado, grave firme e médios na frente',
    ref: 'Alto ganho alemão estilo Diezel VH4: quatro triodos em cascata, graves bem cortados entre estágios, EQ depois do ganho e médios firmes',
    stack: STACKS.german, stackPos: 'late', inHp: 160, v1: 2, stages: [15, 10, 6], stageHp: 220, stageLp: 7500, bright: 2, power: 1.2, comp: 0.1, out: 0.442,
  },
  {
    id: 'bass', name: 'Baixo Valvulado', desc: 'Grave cheio, quebra suave no talo',
    ref: 'Tone stack Fender 5F6-A Bassman; EQ depois do seguidor de catodo',
    stack: STACKS.bassman, stackPos: 'late', inHp: 20, v1: 1, stages: [2.5], stageHp: 15, stageLp: 10000, bright: 0, power: 1, comp: 0.6, out: 0.815, bass: true,
  },
  {
    id: 'svt', name: 'Baixo de Palco', desc: 'Grave enorme e rosnado, médios cavados, quebra com peso',
    ref: 'Cabeçote de baixo valvulado de 300 W estilo SVT: graves fundos, médios cavados, pré com dois estágios e potência (6550) com muita folga',
    stack: STACKS.svt, stackPos: 'late', inHp: 15, v1: 1.2, stages: [4], stageHp: 15, stageLp: 8000, bright: 2, power: 1.3, postLp: 7000, comp: 0.5, out: 0.79, bass: true,
  },
  {
    id: 'gk', name: 'Baixo Transistorizado', desc: 'Ataque estalado e agudos brilhantes, grave firme, muita folga',
    ref: 'Cabeçote de baixo transistorizado estilo Gallien-Krueger RB: curva em sorriso, muita folga, pouca saturação; as curvas de válvula aqui trabalham quase sempre na região linear',
    stack: STACKS.gk, stackPos: 'late', inHp: 20, v1: 0.6, stages: [2], stageHp: 20, stageLp: 14000, bright: 4, power: 0.7, comp: 0.8, out: 2.99, bass: true,
  },
  {
    id: 'b15', name: 'Baixo Vintage de Estúdio', desc: 'Redondo e quente, agudo macio, quebra cedo: o grave dos discos dos anos 60',
    ref: 'Combo de baixo valvulado pequeno estilo Ampeg B-15 (flip-top): EQ depois do pré, potência pequena saturando cedo e agudos domados',
    stack: STACKS.bassman, stackPos: 'late', inHp: 25, v1: 1, stages: [3.5], stageHp: 25, stageLp: 6000, bright: 0, power: 1.6, postLp: 5000, comp: 0.5, out: 0.63, bass: true,
  },
  {
    id: 'hifi', name: 'Baixo Moderno Hi-Fi', desc: 'Transparente e definido, grave profundo e agudo limpo, quase sem saturação',
    ref: 'Cabeçote de baixo leve e moderno (classe D com pré limpo): curva quase plana, muita folga; as curvas de válvula trabalham na região linear',
    stack: STACKS.hifi, stackPos: 'late', inHp: 20, v1: 0.5, stages: [1.5], stageHp: 15, stageLp: 16000, bright: 2, power: 0.6, comp: 0.85, out: 5.01, bass: true,
  },
  {
    id: 'bassBrit', name: 'Baixo Britânico', desc: 'Valvulado de médios gordos: rosna cedo, grave cheio e sujeira quente, o baixo do rock pesado inglês',
    ref: 'Cabeçote de baixo valvulado britânico dos anos 70 (estilo dos cabeçotes ingleses de 200 W): pré com mais ganho, médios gordos e potência saturando',
    stack: STACKS.bassBrit, stackPos: 'late', inHp: 20, v1: 1.3, stages: [5], stageHp: 20, stageLp: 7000, bright: 0, power: 1.6, postLp: 6000, comp: 0.4, out: 0.91, bass: true,
  },
  {
    id: 'bassDrive', name: 'Baixo Moderno com Drive', desc: 'Canal de drive moderno: o grave fica firme e os médios e agudos distorcem rasgados, para metal e rock pesado',
    ref: 'Cabeçote de baixo moderno com canal de drive: dois estágios de ganho com o grave cortado entre eles (o grave não embola) e EQ depois',
    stack: STACKS.svt, stackPos: 'late', inHp: 30, v1: 1.5, stages: [8, 3], stageHp: 90, stageLp: 7000, bright: 3, power: 1.2, postLp: 7500, comp: 0.25, out: 1.26, bass: true,
  },
  {
    id: 'bass70s', name: 'Baixo Transistor Anos 70', desc: 'Transistorizado dos anos 70: médios que "falam", grave redondo e um rosnado leve no talo, o som do baixo fretless de jazz-fusion',
    ref: 'Cabeçote de baixo transistorizado dos anos 70 (estilo Acoustic 360): médios presentes, agudo macio e pouca saturação até o talo',
    stack: STACKS.bass70s, stackPos: 'late', inHp: 25, v1: 0.8, stages: [2.5], stageHp: 20, stageLp: 9000, bright: 2, power: 0.9, postLp: 6000, comp: 0.7, out: 0.72, bass: true,
  },
];

/** Pot de ganho com curva de áudio bem aberta (~ -48 dB no zero, como um pot log de 1 MΩ). */
export const gainPot = (g: number) => Math.exp((g - 1) * 5.5);
/** Ganho final de saída: compensação do modelo + parte do volume tirado pelo pot de ganho. */
export const outGain = (m: AmpModel, gain: number) => m.out * gainPot(gain) ** -m.comp;
/** Empurrão no estágio de potência conforme o master. */
export const powerDrive = (m: AmpModel, master: number) => m.power * (0.15 + master * 1.7);
/** Curva do triodo `i` de `stages` (o 1º triodo, antes do pot de ganho, é sempre o normal). */
export const stageCurve = (m: AmpModel, i: number): StageCurve => (i === m.cold ? 'cold' : i === m.diode ? 'diode' : 'triode');
export const stageCurveFn = (k: StageCurve) => (k === 'cold' ? coldTriode : k === 'diode' ? diodeTriode : triode);
