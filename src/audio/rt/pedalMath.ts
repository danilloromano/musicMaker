// Conversão dos botões dos pedais (0..1) para valores do circuito, sem dependência do navegador: usada pelo
// rack do app (amp.ts) e pelo motor de baixa latência (rt/rig.ts).

import type { Curve } from './curves';
export const expMap = (v: number, a: number, b: number) => a * (b / a) ** v;

/** Tons do harmonizador e intervalos (em graus da escala: 2 = terça, 4 = quinta, 7 = oitava). */
export const KEY_NAMES = ['Dó', 'Dó#', 'Ré', 'Ré#', 'Mi', 'Fá', 'Fá#', 'Sol', 'Sol#', 'Lá', 'Lá#', 'Si'];
export const HARMONY_STEPS = [
  { name: '-8ª', deg: -7 }, { name: '-6ª', deg: -5 }, { name: '-5ª', deg: -4 }, { name: '-4ª', deg: -3 }, { name: '-3ª', deg: -2 },
  { name: '+3ª', deg: 2 }, { name: '+4ª', deg: 3 }, { name: '+5ª', deg: 4 }, { name: '+6ª', deg: 5 }, { name: '+8ª', deg: 7 },
];
export const harmonyKey = (v: number) => Math.min(11, Math.round(v * 11));
export const harmonyStep = (v: number) => Math.min(HARMONY_STEPS.length - 1, Math.round(v * (HARMONY_STEPS.length - 1)));
export const HARMONY_DEF = 5 / (HARMONY_STEPS.length - 1); // terça acima
/**
 * Escalas do harmonizador (menu Escala; guarda o índice, então Maior = 0 e Menor = 1 como na antiga chave).
 * Semitons a partir da tônica; todas com 7 notas, para os intervalos (graus) valerem em qualquer uma.
 */
export const HARMONY_SCALES = [
  { id: 'major', name: 'Maior', steps: [0, 2, 4, 5, 7, 9, 11] },
  { id: 'minor', name: 'Menor', steps: [0, 2, 3, 5, 7, 8, 10] },
  { id: 'harmMinor', name: 'Menor Harmônica', steps: [0, 2, 3, 5, 7, 8, 11] },
  { id: 'melMinor', name: 'Menor Melódica', steps: [0, 2, 3, 5, 7, 9, 11] },
  { id: 'dorian', name: 'Dórico', steps: [0, 2, 3, 5, 7, 9, 10] },
  { id: 'phrygian', name: 'Frígio', steps: [0, 1, 3, 5, 7, 8, 10] },
  { id: 'lydian', name: 'Lídio', steps: [0, 2, 4, 6, 7, 9, 11] },
  { id: 'mixolydian', name: 'Mixolídio', steps: [0, 2, 4, 5, 7, 9, 10] },
] as const;
/**
 * Índice da escala do harmonizador. `v`: valor guardado do menu; `songMinor`: o tom da música, quando o pedal
 * o segue (aí Maior/Menor vêm da música e as outras escalas usam a tônica dela).
 */
export function harmonyScale(v: number | undefined, songMinor?: boolean) {
  const i = Math.min(HARMONY_SCALES.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)));
  return songMinor !== undefined && i < 2 ? (songMinor ? 1 : 0) : i;
}

/** Botão de intervalo do pedal de pitch (0..1) → semitons inteiros de -12 a +12. */
export const pitchSemis = (v: number) => Math.round(v * 24 - 12);
/** Razão de transposição do pedal de pitch (intervalo + ajuste fino de ±50 cents). */
export const pitchRatio = (interval: number, fine: number) => 2 ** ((pitchSemis(interval) + (fine - 0.5)) / 12);

/**
 * Tipos do pedal de Pitch (menu Tipo; projetos de antes do menu ficam no Clássico, uma voz só).
 * Espelho: o intervalo para cima e para baixo juntos · Dobra: duas vozes no intervalo, uma um pouco acima e outra
 * um pouco abaixo (o Fino escolhe o quanto: 8 a 30 cents), som de dobra/chorus · Com Oitava: o intervalo e uma
 * oitava abaixo dele.
 */
export const PITCH_KINDS = [
  { id: 'classic', name: 'Clássico' },
  { id: 'mirror', name: 'Espelho' },
  { id: 'detune', name: 'Dobra' },
  { id: 'octave', name: 'Com Oitava' },
] as const;
/**
 * Vozes do Pitch a partir de [Intervalo, Fino, Mix, Tipo]: razão e ganho de cada uma (g2 = 0: só uma voz).
 * As razões ficam entre 0,25 e 4 (a faixa do worklet).
 */
export function pitchVoices([interval, fine, , kind]: number[]) {
  const v = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const iv = v(interval, 1), fn = v(fine, 0.5);
  const k = PITCH_KINDS[Math.min(PITCH_KINDS.length - 1, Math.max(0, Math.round(v(kind, 0))))];
  const clamp = (r: number) => Math.min(4, Math.max(0.25, r));
  const s = pitchSemis(iv), c = fn - 0.5;
  switch (k.id) {
    case 'mirror':
      return { r1: clamp(2 ** ((s + c) / 12)), r2: clamp(2 ** ((-s + c) / 12)), g1: 0.72, g2: s === 0 ? 0 : 0.72 };
    case 'detune': {
      const d = (8 + Math.abs(c) * 2 * 22) / 100; // semitons
      return { r1: clamp(2 ** ((s + d) / 12)), r2: clamp(2 ** ((s - d) / 12)), g1: 0.72, g2: 0.72 };
    }
    case 'octave':
      return { r1: clamp(pitchRatio(iv, fn)), r2: clamp(pitchRatio(iv, fn) / 2), g1: 0.75, g2: 0.6 };
    default:
      return { r1: pitchRatio(iv, fn), r2: 1, g1: 1, g2: 0 };
  }
}

/**
 * Tipos do pedal de reverb (ordem do botão Tipo) e a faixa de tempo (s) de cada um. O botão guarda i / (n - 1):
 * os cinco primeiros tipos (Mola, Placa, Shimmer, Hall, Sala) eram 0, 0,25, 0,5, 0,75 e 1 e continuam nesses
 * valores (índices pares); os novos ficam entre eles. Um tipo novo só entra mantendo isso (n - 1 múltiplo de 8).
 */
export const REVERB_TYPES = [
  { id: 'spring', name: 'Mola', min: 0.8, max: 3.5 },
  { id: 'chamber', name: 'Câmara', min: 0.8, max: 4 },
  { id: 'plate', name: 'Placa', min: 0.6, max: 5 },
  { id: 'gated', name: 'Gated', min: 0.15, max: 0.7 },
  { id: 'shimmer', name: 'Shimmer', min: 2, max: 9 },
  { id: 'cathedral', name: 'Catedral', min: 4, max: 12 },
  { id: 'hall', name: 'Hall', min: 1.5, max: 8 },
  { id: 'ambience', name: 'Ambiente', min: 0.3, max: 1.5 },
  { id: 'room', name: 'Sala', min: 0.8, max: 5 },
] as const;
export type ReverbType = (typeof REVERB_TYPES)[number]['id'];
export const reverbType = (v: number) => Math.min(REVERB_TYPES.length - 1, Math.round(v * (REVERB_TYPES.length - 1)));
/** Tempo do reverb quantizado (0..15): cada passo é uma IR (não recalcula a cada movimento do botão). */
export const reverbStep = (v: number) => Math.round(v * 15);

/**
 * Tipos do delay (menu Tipo; o valor guardado é o índice, então Fita = 0 e Digital = 1 como na antiga chave
 * Fita/Digital). hp/lp: filtros de cada repetição; sat: satura e comprime as repetições (curva 'tape', ganho 1 nos
 * sinais baixos); wow: quanto o tempo oscila (1 = a fita; 0 = parado); fb: realimentação no máximo do Ecos.
 */
export const DELAY_KINDS = [
  { id: 'tape', name: 'Fita', hp: 140, lp: 2600, sat: true, wow: 1, fb: 0.95 },
  { id: 'digital', name: 'Digital', hp: 20, lp: 12000, sat: false, wow: 0, fb: 0.85 },
  { id: 'analog', name: 'Analógico', hp: 60, lp: 3200, sat: true, wow: 0, fb: 0.9 },
  { id: 'lofi', name: 'Lo-fi', hp: 450, lp: 1800, sat: true, wow: 3, fb: 0.9 },
  // dub: no máximo do Ecos o laço passa de 1 e entra em auto-oscilação; a saturação segura o volume
  { id: 'dub', name: 'Dub', hp: 250, lp: 1600, sat: true, wow: 1, fb: 1.02 },
] as const;
export type DelayKind = (typeof DELAY_KINDS)[number];
/** Tipo do delay a partir do valor guardado (índice; valores fora da faixa vão para o mais perto). */
export const delayKind = (v: number | undefined): DelayKind =>
  DELAY_KINDS[Math.min(DELAY_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];

/** Figuras do delay sincronizado (em tempos de semínima). */
export const DELAY_DIVS = [
  { name: '1/16', beats: 0.25 },
  { name: '1/8 tercina', beats: 1 / 3 },
  { name: '1/16 pont.', beats: 0.375 },
  { name: '1/8', beats: 0.5 },
  { name: '1/4 tercina', beats: 2 / 3 },
  { name: '1/8 pont.', beats: 0.75 },
  { name: '1/4', beats: 1 },
  { name: '1/4 pont.', beats: 1.5 },
  { name: '1/2', beats: 2 },
];
export const delayDiv = (v: number) => DELAY_DIVS[Math.min(DELAY_DIVS.length - 1, Math.round(v * (DELAY_DIVS.length - 1)))];
/** Tempo livre do delay (s): normal 60 ms a 1 s; reverso, trechos de 0,15 a 1,5 s. */
export const freeDelay = (v: number, reverse: boolean) => (reverse ? 0.15 + v * 1.35 : 0.06 + v * 0.94);
/** Tempo do eco (s) a partir dos botões: livre, ou a figura no andamento (no máximo 2,4 s, o limite da linha). */
export const delaySeconds = (time: number, sync: boolean, reverse: boolean, bpm: number) =>
  sync ? Math.min(2.4, (delayDiv(time).beats * 60) / bpm) : freeDelay(time, reverse);

/** Bandas do equalizador gráfico (uma oitava entre elas, como nos pedais de EQ de 7 bandas). */
export const EQ_BANDS = [100, 200, 400, 800, 1600, 3200, 6400];
/**
 * Tipos do Noise Gate (menu Tipo; projetos de antes do menu ficam no Clássico, o gate de sempre).
 * thr: limiar com o botão no zero e quanto o botão sobe (dB); rel: release com o botão no zero e quanto ele soma (s);
 * env: corte do detector (Hz; mais alto = reage mais rápido às notas curtas); floor: quanto do som passa com o
 * gate fechado (0 = corta tudo; o Expansor só abaixa o ruído).
 */
export const GATE_KINDS = [
  { id: 'classic', name: 'Clássico', thr: [-80, 50], rel: [0.02, 0.38], env: 150, floor: 0 },
  // abaixa o ruído uns 18 dB em vez de cortar: as notas terminam naturais
  { id: 'expander', name: 'Expansor', thr: [-80, 50], rel: [0.04, 0.5], env: 150, floor: 0.12 },
  // detector rápido e release curto: os cortes secos entre os acordes do metal
  { id: 'tight', name: 'Metal', thr: [-75, 50], rel: [0.005, 0.115], env: 400, floor: 0 },
  // detector lento: notas graves (baixo, afinações baixas) não fazem o gate "tremer" no fim da nota
  { id: 'bass', name: 'Graves', thr: [-80, 50], rel: [0.04, 0.5], env: 45, floor: 0 },
] as const;
/** Ajustes do Noise Gate a partir de [Limiar, Release, Tipo]: ganho do detector, release (s), detector (Hz) e piso. */
export function gateSettings([thr, release, kind]: number[]) {
  const v = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const k = GATE_KINDS[Math.min(GATE_KINDS.length - 1, Math.max(0, Math.round(v(kind, 0))))];
  const db = k.thr[0] + v(thr, 0.4) * k.thr[1];
  return {
    pre: 0.4 / 10 ** (db / 20),
    release: k.rel[0] + v(release, 0.3) * k.rel[1],
    env: k.env,
    floor: k.floor,
  };
}

/**
 * Tipos do Equalizador (menu Tipo, guardado depois do Nível; projetos de antes do menu ficam no Guitarra).
 * bands: frequência de cada fader (Hz); q: largura das bandas (maior = mais estreita); range: ± dB de cada fader.
 */
export const EQ_KINDS = [
  { id: 'guitar', name: 'Guitarra', bands: EQ_BANDS, q: 1.4, range: 15 },
  // faixas do baixo: do subgrave ao estalo das cordas
  { id: 'bass', name: 'Baixo', bands: [40, 100, 250, 500, 1000, 2500, 5000], q: 1.2, range: 15 },
  // bandas largas e menos curso: curvas suaves, difícil de soar mal
  { id: 'musical', name: 'Musical', bands: EQ_BANDS, q: 0.7, range: 12 },
  // bandas estreitas: tira ou realça um ponto só (ressonância, chiado, microfonia)
  { id: 'surgical', name: 'Cirúrgico', bands: EQ_BANDS, q: 3.5, range: 15 },
  // tudo nos médios, onde a guitarra aparece na mixagem
  { id: 'mids', name: 'Médios', bands: [250, 400, 630, 1000, 1600, 2500, 4000], q: 1.8, range: 15 },
] as const;
/** Tipo do Equalizador a partir do valor guardado (índice; ausente = Guitarra). */
export const eqKind = (v: number | undefined) =>
  EQ_KINDS[Math.min(EQ_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];
/** Ganho (dB) de um fader do Equalizador no tipo `kind` (valor guardado do menu). */
export const eqDb = (v: number | undefined, kind: number | undefined) =>
  ((typeof v === 'number' && Number.isFinite(v) ? v : 0.5) - 0.5) * 2 * eqKind(kind).range;

/**
 * Tipos do Wah (menu Tipo, guardado depois da chave Pedal/Auto; projetos de antes do menu ficam no Clássico).
 * lo/hi: faixa da varredura (Hz, pedal fechado → aberto); q: multiplica a ressonância do botão Resson.;
 * dry: quanto do sinal direto passa junto (corpo da nota).
 */
export const WAH_KINDS = [
  { id: 'classic', name: 'Clássico', lo: 350, hi: 2400, q: 1, dry: 0.12 },
  // estilo wah italiano dos anos 60: faixa mais curta e centrada, pico mais "vocal"
  { id: 'vintage', name: 'Vintage', lo: 450, hi: 2100, q: 1.3, dry: 0.1 },
  // estilo wah de metal/"cry" moderno: vai mais alto e é mais agressivo
  { id: 'cry', name: 'Agudo', lo: 500, hi: 3200, q: 1.45, dry: 0.08 },
  // faixa larga e pico macio: varre do grave ao agudo sem gritar (bom com baixo afinado baixo ou guitarra limpa)
  { id: 'wide', name: 'Faixa Larga', lo: 220, hi: 3000, q: 0.75, dry: 0.15 },
  // wah de baixo: faixa mais grave e mais direto por baixo (o passa-banda sozinho tira o grave da nota)
  { id: 'bass', name: 'Baixo', lo: 120, hi: 1200, q: 0.8, dry: 0.6 },
] as const;
/** Tipo do Wah a partir do valor guardado (índice; ausente = Clássico). */
export const wahKind = (v: number | undefined) =>
  WAH_KINDS[Math.min(WAH_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];
/**
 * Frequência do wah (Hz) para uma posição 0..1 do pedal; no modo Auto a posição é só o ponto de partida.
 * `kind`: valor guardado do menu Tipo (ausente = Clássico).
 */
export const wahFreq = (pos: number, auto: boolean, kind?: number) => {
  const k = wahKind(kind);
  return expMap(pos, k.lo, k.hi) * (auto ? 0.6 : 1);
};
/** Ajustes do Wah a partir de [Posição, Sensib., Resson., Pedal/Auto, Tipo] (iguais nos dois motores). */
export function wahSettings([pos, sens, res, mode, kind]: number[]) {
  const v = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const k = wahKind(kind);
  const auto = v(mode, 0) >= 0.5;
  const q = (2 + v(res, 0.5) * 8) * k.q;
  return {
    auto,
    base: wahFreq(v(pos, 0.5), auto, kind),
    amount: auto ? v(sens, 0.5) * 9000 * (k.hi / 2400) : 0,
    q,
    wet: 0.9 + q * 0.18, // o passa-banda estreito tira volume: compensa
    dry: k.dry,
  };
}

/**
 * Envelope filter: botões [Sensib., Faixa, Resson., Mix, Passa-baixas/Passa-banda, Sobe/Desce] → frequência
 * de partida e quanto o envelope a move (Hz por unidade do envelope; negativo no Desce), ressonância dos dois
 * filtros e o ganho de cada caminho. A frequência é base + envelope × amount.
 */
/** Filtros do Envelope Filter (menu; guarda o índice: P.-baixas = 0 e P.-banda = 1 como na antiga chave). */
export const ENV_FILTER_MODES = ['P.-baixas', 'P.-banda', 'Misto'] as const;
/** Resposta do envelope (menu; ausente = Normal): corte do seguidor de envelope (Hz), mais alto = abre e fecha mais rápido. */
export const ENV_FILTER_SPEEDS = [
  { name: 'Normal', hz: 12 },
  { name: 'Rápida', hz: 30 },
  { name: 'Lenta', hz: 4 },
] as const;
export function envFilterSettings([sens, range, res, mix, mode, dir, speed]: number[]) {
  const v = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const idx = (x: number | undefined, n: number) => Math.min(n - 1, Math.max(0, Math.round(v(x, 0))));
  const start = expMap(v(range, 0.35), 100, 800);
  const amt = expMap(v(sens, 0.5), 1500, 30000);
  const down = v(dir, 0) >= 0.5;
  const r = v(res, 0.6);
  const qdb = r * 18;
  const q = 1 + r * 9;
  const m = v(mix, 1);
  const md = idx(mode, ENV_FILTER_MODES.length);
  // Misto: os dois filtros juntos, o "uau" do passa-baixas com a vogal do passa-banda
  const lpMix = md === 0 ? 1 : md === 2 ? MIXED_LP : 0, bpMix = md === 1 ? 1 : md === 2 ? MIXED_BP : 0;
  return {
    // Desce: parte de cima e a nota fecha o filtro
    base: down ? start + amt * 0.15 : start,
    amount: down ? -amt : amt,
    qdb,
    q,
    // a ressonância alta sobe o pico (passa-baixas) ou estreita a banda (passa-banda): compensa o volume
    lp: lpMix * m * 10 ** (-qdb / 80),
    bp: bpMix * m * (2 + q * 0.9),
    dry: 1 - m,
    /** corte do seguidor de envelope (Hz) */
    env: ENV_FILTER_SPEEDS[idx(speed, ENV_FILTER_SPEEDS.length)].hz,
  };
}
/** ganhos de cada filtro no modo Misto (o volume fica perto do dos outros modos) */
const MIXED_LP = 0.6, MIXED_BP = 0.5;

/**
 * Tipos do Flanger (menu Tipo; projetos de antes do menu não têm o valor e ficam no Clássico, o som de sempre).
 * rate e sweep multiplicam a Velocidade e a Profund.; extra: atraso somado (s), longe do "zero" o som fica mais
 * de chorus; fb multiplica a Realim. (negativo = realimentação invertida: o pente fica oco, os picos vão para
 * os harmônicos ímpares). |fb| nunca passa de 1: acima de 0,85 de realimentação o laço dispara (medido).
 */
export const FLANGER_KINDS = [
  { id: 'classic', name: 'Clássico', rate: 1, sweep: 1, extra: 0, fb: 1 },
  { id: 'negative', name: 'Negativo', rate: 1, sweep: 1, extra: 0, fb: -1 },
  // varredura lenta e funda com bastante realimentação: o avião passando
  { id: 'jet', name: 'Jato', rate: 0.4, sweep: 1.4, extra: 0, fb: 1 },
  // quase parado e ressonante: um pente fixo, som de robô/sino (parado, o pente ressoa mais: realimentação
  // menor para não disparar)
  { id: 'metal', name: 'Metálico', rate: 0.2, sweep: 0.15, extra: 0, fb: 0.8 },
  // atraso maior e pouca realimentação: entre o flanger e o chorus
  { id: 'soft', name: 'Suave', rate: 1, sweep: 1.2, extra: 0.004, fb: 0.4 },
] as const;
/** Tipo do Flanger a partir do valor guardado (índice; ausente = Clássico). */
export const flangerKind = (v: number | undefined) =>
  FLANGER_KINDS[Math.min(FLANGER_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];
/**
 * Flanger: botões [Velocidade, Profund., Realim., Tipo] → velocidade do LFO (Hz), atraso no meio da varredura e
 * meia excursão (s), realimentação e ganho de saída (segura o volume quando a realimentação sobe). Os dois motores
 * usam estes números (o atraso varre de base - sweep a base + sweep, sempre acima de 3 ms).
 */
export function flangerSettings([rate, depth, regen, kind]: number[]) {
  const v = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const k = flangerKind(kind);
  const sweep = (0.0005 + v(depth, 0.6) * 0.0035) * k.sweep;
  const r = v(regen, 0.5);
  return {
    rate: (0.05 + v(rate, 0.25) * 2) * k.rate,
    base: 0.003 + k.extra + sweep,
    sweep,
    fb: r * 0.85 * k.fb,
    out: 0.75 * (1 - r * 0.3 * Math.abs(k.fb)),
  };
}

/**
 * Tipos do Phaser (menu Tipo; o valor guardado é o índice, então 4 estágios = 0 e 8 = 1 como na antiga chave 4/8).
 * stages: filtros passa-tudo em série; fMin: de onde a varredura parte (Hz); span: oitavas varridas com a
 * Profund. no máximo (além de meia oitava fixa).
 */
export const PHASER_KINDS = [
  { id: 'p4', name: '4 estágios', stages: 4, fMin: 180, span: 5 },
  { id: 'p8', name: '8 estágios', stages: 8, fMin: 180, span: 5 },
  // estilo Phase 45: dois estágios, um vale só, bem sutil
  { id: 'p2', name: '2 estágios (sutil)', stages: 2, fMin: 250, span: 4 },
  // estilo Bi-Phase/Phase 100: seis estágios partindo mais de baixo, quente
  { id: 'p6', name: '6 estágios (vintage)', stages: 6, fMin: 120, span: 4.5 },
  // doze estágios e varredura larga: muitos vales, o "jato" de um flanger sem o metálico
  { id: 'p12', name: '12 estágios (jato)', stages: 12, fMin: 150, span: 6 },
] as const;
/** Tipo do Phaser a partir do valor guardado (índice; valores fora da faixa vão para o mais perto). */
export const phaserKind = (v: number | undefined) =>
  PHASER_KINDS[Math.min(PHASER_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];

/**
 * Tipos do Chorus (menu Tipo; o valor guardado é o índice, então Analógico = 0 e Digital = 1 como na antiga chave).
 * tri: LFO quase-triangular (senão senoidal); tone: corte das vozes (Hz); depth e rate multiplicam a Profund. e a
 * Velocidade; bases: atraso de base de cada voz (s); dark: o modo Ensemble usa o corte escuro (5 kHz).
 */
export const CHORUS_KINDS = [
  { id: 'analog', name: 'Analógico', tri: true, tone: 5500, depth: 1, rate: 1, bases: [0.0072, 0.0094, 0.0118], dark: true },
  { id: 'digital', name: 'Digital', tri: false, tone: 16000, depth: 1, rate: 1, bases: [0.0072, 0.0094, 0.0118], dark: false },
  // estilo Dimension D / DC-2: varredura pequena e lenta, quase sem balanço de afinação, só largura
  { id: 'dimension', name: 'Dimensão', tri: false, tone: 9000, depth: 0.3, rate: 0.6, bases: [0.0055, 0.0085, 0.0115], dark: false },
  // chorus "aquático" (estilo Small Clone com a chave de profundidade): varredura funda, escuro
  { id: 'deep', name: 'Profundo', tri: true, tone: 4200, depth: 1.8, rate: 0.8, bases: [0.008, 0.0105, 0.013], dark: true },
  // tri-chorus de rack dos anos 80: atrasos maiores, brilhante e bem aberto
  { id: 'rack', name: 'Rack Anos 80', tri: false, tone: 13000, depth: 1.3, rate: 1, bases: [0.009, 0.0125, 0.016], dark: false },
] as const;
export type ChorusKind = (typeof CHORUS_KINDS)[number];
/** Tipo do Chorus a partir do valor guardado (índice; valores fora da faixa vão para o mais perto). */
export const chorusKind = (v: number | undefined): ChorusKind =>
  CHORUS_KINDS[Math.min(CHORUS_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];

/** Chorus ensemble: atrasos de base das três vozes (s) e o ganho da soma delas. */
export const ENSEMBLE = { bases: [0.0085, 0.0105, 0.0125], net: 0.45 };

/**
 * Modo Ensemble do Chorus: os botões do Chorus [Velocidade, Profund., Mix, Tipo, Mono/Estéreo] →
 * as duas velocidades dos LFOs (o rápido anda ~9× o lento, como nos ensembles de cordas), quanto cada um varre
 * do atraso (s), o corte das repetições (tipos escuros, como o Analógico, ou abertos) e os ganhos de mistura (o mesmo
 * volume do Chorus).
 */
export function ensembleSettings([rate, depth, mix, kind, side]: number[]) {
  const v = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const slow = expMap(v(rate, 0.3), 0.25, 1.6);
  const slowAmt = 0.0005 + v(depth, 0.5) * 0.003;
  const m = v(mix, 0.5);
  return {
    slow,
    fast: slow * 9,
    slowAmt,
    fastAmt: slowAmt * 0.12,
    tone: chorusKind(kind).dark ? 5000 : 11000,
    wet: m,
    out: 1 / (1 + m * 0.6),
    stereo: v(side, 1) >= 0.5,
  };
}

/** Curva que deforma a senoide do LFO do tremolo: passo 0 = senoide pura, passo 20 = quase quadrada. */
export function tremCurveFn(step: number, opto = false) {
  const k = 0.3 + (step / 20) ** 2 * 30;
  const f = (x: number) => Math.tanh(k * x) / Math.tanh(k);
  if (!opto) return f;
  // óptico: o brilho da lâmpada segue o quadrado da onda e a fotocélula o acompanha; o volume fica mais tempo
  // embaixo e sobe num pulso mais curto
  return (x: number) => 2 * ((f(x) + 1) / 2) ** 2 - 1;
}

/**
 * Tipos do Vibrato (menu Tipo; projetos de antes do menu não têm o valor e ficam no Clássico, o som de sempre).
 * tri: onda triangular (afinação sobe e desce em linha reta); stereo: o lado direito ondula ao contrário;
 * warble: parte da ondulação que vai para uma onda lenta (0,29× a Velocidade), a fita gasta; amp: multiplica a
 * excursão (a triangular varia a afinação mais devagar que a senoide com a mesma excursão: compensa).
 */
export const VIBRATO_KINDS = [
  { id: 'classic', name: 'Clássico', tri: false, stereo: false, warble: 0, amp: 1 },
  { id: 'tri', name: 'Triangular', tri: true, stereo: false, warble: 0, amp: 1.4 },
  { id: 'stereo', name: 'Estéreo', tri: false, stereo: true, warble: 0, amp: 1 },
  { id: 'warble', name: 'Fita Gasta', tri: false, stereo: false, warble: 0.5, amp: 1 },
] as const;
/**
 * Vibrato: botões [Velocidade, Profund., Tipo] → velocidade das duas ondas (Hz), excursão de cada uma (s) e o atraso
 * no meio. A Profund. fixa o desvio de afinação (até ~±1 semitom): a excursão depende da velocidade (desvio =
 * 2π·f·A). O atraso nunca passa de base + excursão = ~55 ms (a linha tem 60 ms).
 */
export function vibratoSettings([rate, depth, kind]: number[]) {
  const v = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  const k = VIBRATO_KINDS[Math.min(VIBRATO_KINDS.length - 1, Math.max(0, Math.round(v(kind, 0))))];
  const f = expMap(v(rate, 0.35), 0.5, 10);
  const total = ((v(depth, 0.35) * 0.06) / (2 * Math.PI * f)) * k.amp; // segundos
  return {
    kind: k,
    f,
    f2: f * 0.29,
    amp1: total * (1 - k.warble),
    amp2: total * k.warble,
    base: 0.001 + total,
  };
}

/**
 * Tipos do Tremolo (menu Tipo; o valor guardado é o índice, então Clássico = 0 e Harmônico = 1 como na antiga chave).
 * harmonic: graves e agudos alternados; ramp: onda dente de serra (1 = o volume cai e volta de uma vez, -1 = sobe
 * devagar e cai de uma vez; 0 = senoide); opto: pulso assimétrico de lâmpada e fotocélula.
 */
export const TREM_KINDS = [
  { id: 'classic', name: 'Clássico', harmonic: false, ramp: 0, opto: false },
  { id: 'harmonic', name: 'Harmônico', harmonic: true, ramp: 0, opto: false },
  { id: 'rampDown', name: 'Rampa ↓', harmonic: false, ramp: 1, opto: false },
  { id: 'rampUp', name: 'Rampa ↑', harmonic: false, ramp: -1, opto: false },
  { id: 'opto', name: 'Óptico', harmonic: false, ramp: 0, opto: true },
] as const;
/** Tipo do Tremolo a partir do valor guardado (índice; valores fora da faixa vão para o mais perto). */
export const tremKind = (v: number | undefined) =>
  TREM_KINDS[Math.min(TREM_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];
/** Harmônicos da rampa (série de Fourier do dente de serra, só os 8 primeiros: sem estalo na volta). */
export const TREM_RAMP_HARMONICS = 8;
/**
 * Um ciclo da rampa, normalizado para pico 1 como o PeriodicWave do Web Audio: `dir` 1 = descendo, -1 = subindo.
 * Para o motor de baixa latência (o app usa createPeriodicWave com os mesmos harmônicos).
 */
export function tremRampTable(dir: number, n = 2048) {
  const t = new Float32Array(n + 1);
  let peak = 0;
  for (let i = 0; i <= n; i++) {
    const x = (2 * Math.PI * i) / n;
    let v = 0;
    for (let k = 1; k <= TREM_RAMP_HARMONICS; k++) v += (dir / k) * Math.sin(k * x);
    t[i] = v;
    peak = Math.max(peak, Math.abs(v));
  }
  for (let i = 0; i <= n; i++) t[i] /= peak;
  return t;
}

/** Velocidades (Hz) e inércia (constante de tempo, s) de cada rotor do rotary: a corneta é leve, o tambor pesado. */
export const ROTORS = {
  horn: { slow: 0.83, fast: 6.7, tau: 0.35, xover: 'highpass' as const, doppler: 0.00035, am: 0.45, mics: 0.25 },
  drum: { slow: 0.67, fast: 5.8, tau: 1.3, xover: 'lowpass' as const, doppler: 0.00012, am: 0.3, mics: 0.25 },
};
type RotorKey = keyof typeof ROTORS;
/** O que um tipo de caixa muda em cada rotor (o tipo do filtro e as fases dos mics ficam os de ROTORS). */
export interface RotorSpec { slow: number; fast: number; tau: number; doppler: number; am: number; xf: number; gain: number }
const rotor = (k: RotorKey, o: Partial<RotorSpec> = {}): RotorSpec => {
  const r = ROTORS[k];
  return { slow: r.slow, fast: r.fast, tau: r.tau, doppler: r.doppler, am: r.am, xf: 800, gain: 1, ...o };
};
/**
 * Tipos do Rotary (menu Tipo, guardado depois da chave Lento/Rápido; projetos de antes do menu ficam no Clássico).
 * Cada rotor: velocidades (Hz), inércia (s), Doppler (s), quanto o volume pulsa, frequência do divisor (Hz) e
 * ganho (0 = o rotor não soa). hornLp: corte da corneta (Hz).
 */
export const ROTARY_KINDS: { id: string; name: string; horn: RotorSpec; drum: RotorSpec; hornLp: number }[] = [
  { id: 'classic', name: 'Clássico', horn: rotor('horn'), drum: rotor('drum'), hornLp: 6500 },
  // estilo Fender Vibratone: um falante só atrás de um tambor girando, sem corneta; leve, gira e freia rápido
  { id: 'compact', name: 'Compacto', horn: rotor('horn', { gain: 0 }), drum: rotor('drum', { slow: 0.9, fast: 6.3, tau: 0.25, doppler: 0.0002, am: 0.5, xf: 6000, gain: 1.15 }), hornLp: 6500 },
  // gabinete grande de órgão: rotores pesados (aceleram e freiam bem devagar), mais Doppler, um pouco mais lento
  { id: 'big', name: 'Gabinete Grande', horn: rotor('horn', { slow: 0.7, fast: 6.2, tau: 0.6, doppler: 0.0005 }), drum: rotor('drum', { slow: 0.55, fast: 5.3, tau: 2.2, doppler: 0.00018 }), hornLp: 6000 },
  // simulação sem inércia, como os pedais baratos: troca de velocidade na hora e corneta mais aberta
  { id: 'digital', name: 'Digital', horn: rotor('horn', { tau: 0.05 }), drum: rotor('drum', { tau: 0.05 }), hornLp: 9000 },
];
/** Tipo do Rotary a partir do valor guardado (índice; ausente = Clássico). */
export const rotaryKind = (v: number | undefined) =>
  ROTARY_KINDS[Math.min(ROTARY_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];

/**
 * Botão Velocidade do rotary → quanto multiplicar as velocidades dos rotores (no lento e no rápido): de 0,4× a
 * 2,5×, com o meio do botão = 1× (as velocidades de uma caixa de verdade).
 */
export const rotarySpeed = (v: number) => 0.4 * 6.25 ** v;

/** Harmônicos (senos) da onda do LFO do chorus/rotary: senoide ou quase-triangular. */
export const lfoHarmonics = (triangle: boolean) => (triangle ? [1, 0, -1 / 9, 0, 1 / 25, 0, -1 / 49] : [1]);

/** Nível de referência de uma palhetada (dBFS) usado na compensação automática do compressor. */
export const COMP_REF = -12;
/**
 * Tipos do Univibe (menu Tipo; projetos de antes do menu ficam no Chorus, o som de sempre).
 * base: frequência de cada um dos 4 estágios com a lâmpada apagada (Hz); up/down: quanto a fotocélula demora para
 * seguir a luz (s); dry/wet: mistura do direto com o defasado (Vibrato = só o defasado, como a chave do original);
 * gain: iguala o volume ao do Chorus.
 */
export const UNIVIBE_KINDS = [
  { id: 'chorus', name: 'Chorus', base: [55, 210, 680, 2400], up: 0.012, down: 0.07, dry: 0.3, wet: 0.7, gain: 1 },
  { id: 'vibrato', name: 'Vibrato', base: [55, 210, 680, 2400], up: 0.012, down: 0.07, dry: 0, wet: 1, gain: 0.67 },
  { id: 'bright', name: 'Brilhante', base: [110, 420, 1300, 4200], up: 0.005, down: 0.03, dry: 0.4, wet: 0.6, gain: 1.21 },
  { id: 'dark', name: 'Lâmpada Lenta', base: [40, 150, 480, 1600], up: 0.025, down: 0.15, dry: 0.3, wet: 0.7, gain: 0.94 },
] as const;
/** Tipo do Univibe a partir do valor guardado (índice; ausente = Chorus). */
export const univibeKind = (v: number | undefined) =>
  UNIVIBE_KINDS[Math.min(UNIVIBE_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];

/**
 * Tipos do Octaver (menu Tipo; projetos de antes do menu ficam no Analógico, o som de sempre).
 * track: corte do filtro de rastreamento (Hz); post: corte que arredonda a quadrada (Hz; baixo = quase senoide);
 * rel: soltura do envelope (s); ring: a oitava é o próprio sinal multiplicado pela quadrada (sujo, como os
 * fuzz-oitavadores) em vez da quadrada seguindo o volume; gain: iguala o volume ao do Analógico.
 */
export const OCTAVE_KINDS = [
  { id: 'analog', name: 'Analógico', track: 650, post: 700, rel: 0.06, ring: false, gain: 1 },
  { id: 'round', name: 'Sub Redondo', track: 450, post: 160, rel: 0.09, ring: false, gain: 1.4 },
  { id: 'synth', name: 'Synth', track: 650, post: 4000, rel: 0.025, ring: false, gain: 1.05 },
  { id: 'ring', name: 'Fuzz', track: 650, post: 2500, rel: 0.06, ring: true, gain: 1.3 },
] as const;
/** Tipo do Octaver a partir do valor guardado (índice; ausente = Analógico). */
export const octaveKind = (v: number | undefined) =>
  OCTAVE_KINDS[Math.min(OCTAVE_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];

/**
 * Tipos do compressor (menu Tipo; guarda o índice, então Pedal = 0 e Estúdio = 1 como na antiga chave).
 * O Sustain vai de thr a thr - thrRange dB e a razão de ratio a ratio + ratioRange (o compressor do Web Audio
 * aceita até 20); o Ataque vai de attLo a attHi segundos; release (s), knee (dB) e tone: corte de agudo (Hz).
 */
export const COMP_KINDS = [
  { id: 'pedal', name: 'Pedal', thr: -10, thrRange: 40, ratio: 6, ratioRange: 14, knee: 3, attLo: 0.001, attHi: 0.04, release: 0.1, tone: 6500 },
  { id: 'studio', name: 'Estúdio', thr: -6, thrRange: 34, ratio: 2, ratioRange: 4, knee: 12, attLo: 0.001, attHi: 0.04, release: 0.3, tone: 20000 },
  // óptico (estilo LA-2A): joelho bem largo, ataque e soltura lentos, "respira" junto com a nota
  { id: 'opto', name: 'Óptico', thr: -8, thrRange: 32, ratio: 3, ratioRange: 3, knee: 20, attLo: 0.008, attHi: 0.06, release: 0.6, tone: 14000 },
  // FET (estilo 1176): ataque rapidíssimo e soltura curta, pega cada palhetada e deixa o som na cara
  { id: 'fet', name: 'FET', thr: -8, thrRange: 34, ratio: 4, ratioRange: 12, knee: 4, attLo: 0.0002, attHi: 0.01, release: 0.06, tone: 20000 },
  // o "squash" do country: amassa tudo, a nota quase não cai, agudo arredondado
  { id: 'squash', name: 'Country', thr: -18, thrRange: 32, ratio: 12, ratioRange: 8, knee: 2, attLo: 0.0005, attHi: 0.008, release: 0.08, tone: 7500 },
  // limitador: só segura os picos (o Sustain escolhe a partir de onde), o resto passa igual
  { id: 'limit', name: 'Limitador', thr: -3, thrRange: 27, ratio: 20, ratioRange: 0, knee: 0, attLo: 0.0005, attHi: 0.005, release: 0.15, tone: 20000 },
] as const;
/** Tipo do compressor a partir do valor guardado (índice; ausente = Pedal). */
export const compKind = (v: number | undefined) =>
  COMP_KINDS[Math.min(COMP_KINDS.length - 1, Math.max(0, Math.round(typeof v === 'number' && Number.isFinite(v) ? v : 0)))];
/** Ajustes do compressor a partir dos botões (os mesmos no app e na monitoração). `kind`: valor do menu Tipo. */
export function compSettings(sus: number, att: number, kind: number | undefined) {
  const k = compKind(kind);
  return {
    threshold: k.thr - sus * k.thrRange,
    ratio: k.ratio + sus * k.ratioRange,
    knee: k.knee,
    attack: expMap(att, k.attLo, k.attHi),
    release: k.release,
    tone: k.tone,
  };
}

// ---------- Modelos de drive que reaproveitam circuitos (os mesmos números nos dois motores) ----------

/** Drive simples: [passa-altas de entrada (Hz), faixa de ganho, curva, tom de (Hz), tom até (Hz), nível de saída] */
type DriveArgs = [number, number, Curve, number, number, number];
/** Overdrive com o limpo somado (diodos na realimentação): ver FeedbackDrive em pre.ts */
interface FeedbackArgs { min: number; range: number; curve: Curve; bassCut: number; hump: [number, number]; toneA: number; toneB: number; out: number }

/** treble booster de germânio (estilo Rangemaster): corta o grave antes e satura de leve */
export const TREBLE_BOOST: DriveArgs = [700, 18, 'germAsym', 3000, 14000, 0.55];
/** pré de fita (estilo EP Booster, o pré do eco de fita Echoplex): quase limpo, encorpa e abre um pouco o agudo */
export const BOOST_TAPE: DriveArgs = [30, 5, 'tape', 5000, 18000, 1.36];
/** booster de um transistor de silício (estilo LPB-1): muito ganho disponível, fica sujo e brilhante no máximo */
export const BOOST_SILICON: DriveArgs = [90, 10, 'asym', 3500, 16000, 0.7];
/** Booster de médios: ganho limpo (como o Clean) e um pico de médios na frequência escolhida. */
export function midBoostSettings([gain, mids, freq]: number[]) {
  const v = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
  return { gain: 1 + v(gain, 0.4) * 7, db: v(mids, 0.5) * 12, freq: expMap(v(freq, 0.4), 400, 2000), q: 0.9, out: 0.84 };
}
/** overdrive transparente e plano (estilo Timmy): pouca compressão, sem realçar médios, grave controlável no amp */
export const OD_PURPLE: FeedbackArgs = { min: 4, range: 90, curve: 'soft', bassCut: 0, hump: [1000, 0], toneA: 2500, toneB: 14000, out: 0.37 };
/** overdrive de germânio quente e "mole": médios graves gordos, quebra arredondado como um amp tweed */
export const OD_RED: FeedbackArgs = { min: 8, range: 140, curve: 'germ', bassCut: 3, hump: [600, 3], toneA: 1200, toneB: 7000, out: 0.34 };
/** amp britânico num pedal de overdrive (estilo "plexi in a box"): clipagem para o terra, crocante e com médios-agudos */
export const OD_BROWN: DriveArgs = [90, 60, 'asym', 1800, 10000, 0.19];
/** distorção vintage de op-amp com diodos de germânio para o terra (estilo Distortion+): simples, quente e meio "fuzz" */
export const DIST_VINTAGE: DriveArgs = [60, 180, 'germ', 2000, 8000, 0.28];
/** distorção de lead californiana (estilo amp de lead dos anos 80 num pedal): muito ganho, macia e com sustain */
export const DIST_LEAD: DriveArgs = [150, 400, 'soft', 2000, 7000, 0.28];
/** distorção industrial: clipagem dura com muito agudo, áspera e cortante */
export const DIST_INDUSTRIAL: DriveArgs = [200, 600, 'hard', 3000, 14000, 0.28];
/** fuzz oitavado (estilo Octavia): pouco ganho, senão a quadrada some no retificador e a oitava vai junto */
export const FUZZ_OCTAVE: DriveArgs = [120, 10, 'octUp', 1500, 9000, 0.92];
/** fuzz de bateria fraca: muito ganho e a zona morta faz o fim das notas engasgar */
export const FUZZ_GATED: DriveArgs = [80, 400, 'gated', 1000, 7000, 0.25];
/** fuzz de onda quadrada: grosso, quase sintetizador */
export const FUZZ_SQUARE: DriveArgs = [60, 900, 'square', 800, 5000, 0.25];
/**
 * Drive de baixo com o limpo misturado (Blend): passa-altas de entrada (Hz), ganho antes da clipagem (min + botão ×
 * range), curva, tom de/até (Hz) e o nível do caminho sujo (scale). Os botões são [Drive, Blend, Tom, Nível].
 */
export interface BassDriveArgs { hp: number; min: number; range: number; curve: Curve; toneA: number; toneB: number; scale: number }
/** o Fuzz de baixo de sempre */
export const BASS_FUZZ: BassDriveArgs = { hp: 60, min: 2, range: 150, curve: 'hard', toneA: 800, toneB: 8000, scale: 0.15 };
/** pré valvulado de baixo (estilo SVT num pedal): saturação de fita/válvula macia, encorpa sem ficar áspero */
export const BASS_TUBE: BassDriveArgs = { hp: 40, min: 1, range: 12, curve: 'tape', toneA: 1500, toneB: 9000, scale: 0.29 };
/** distorção de diodos no baixo (o pedal de distorção de guitarra mais usado no baixo): rasgada e com ataque */
export const BASS_DIODE: BassDriveArgs = { hp: 150, min: 3, range: 200, curve: 'diode', toneA: 1500, toneB: 10000, scale: 0.2 };
/** fuzz oitavado de baixo: a parte suja sobe uma oitava, o limpo segura o grave (som de sintetizador de baixo) */
export const BASS_OCTAVE: BassDriveArgs = { hp: 200, min: 1, range: 10, curve: 'octUp', toneA: 1200, toneB: 8000, scale: 0.85 };
/** overdrive aberto sem calombo de médios (estilo Blues Driver) */
export const OD_BLUE: FeedbackArgs = { min: 6, range: 150, curve: 'hard', bassCut: 1, hump: [1000, 0.5], toneA: 2000, toneB: 11000, out: 0.394 };
/** overdrive de MOSFET com muito ganho (estilo OCD) */
export const OD_WHITE: FeedbackArgs = { min: 15, range: 230, curve: 'asym', bassCut: 2, hump: [1400, 2], toneA: 1500, toneB: 9000, out: 0.398 };
/** distorção de diodos brilhante (estilo DS-1) */
export const DIST_ORANGE: DriveArgs = [110, 320, 'diode', 1500, 11000, 0.272];
/** fuzz de três transistores (estilo Tone Bender MkII): grave cortado e médio rasgado */
export const FUZZ_BENDER: DriveArgs = [220, 500, 'germAsym', 1000, 8000, 0.292];
/** overdrive de baixo: o clipado sem grave somado ao limpo inteiro */
export const BASS_OD: FeedbackArgs = { min: 5, range: 80, curve: 'soft', bassCut: 0, hump: [800, 2], toneA: 1500, toneB: 8000, out: 0.151 };

// ---------- Synth de Baixo ----------

const okNum = (x: number | undefined, d: number) => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const pick = (v: number | undefined, len: number) => Math.min(len - 1, Math.max(0, Math.round(okNum(v, 0))));

/** Onda do Synth de Baixo: Serra (rica, de sintetizador), Quadrada (oca) e Sub-oitava (quadrada uma oitava abaixo). */
export const SYNTH_WAVES = [
  { name: 'Serra', gain: 1 },
  { name: 'Quadrada', gain: 0.56 },
  { name: 'Sub-oitava', gain: 0.56 },
] as const;
export const synthWave = (v: number | undefined) => pick(v, SYNTH_WAVES.length);
/** [Filtro, Resson., Varredura, Synth, Direto, Onda] → o que o SynthCore (rt/cores.ts) recebe. */
export function bassSynthSettings([filt, res, sweep, synth, direct, wave]: number[]) {
  const w = synthWave(wave);
  return {
    wave: w,
    cutoff: expMap(okNum(filt, 0.3), 80, 2000),
    /** amortecimento do filtro de estado (2 = sem pico, 0,2 = pico forte) */
    damp: 2 - okNum(res, 0.5) * 1.8,
    /** quantas oitavas a nota abre o filtro */
    sweep: okNum(sweep, 0.5) * 5,
    gain: okNum(synth, 0.7) * SYNTH_OUT * SYNTH_WAVES[w].gain,
    dry: okNum(direct, 0.3) * 1.4,
  };
}
const SYNTH_OUT = 2;

// ---------- Pré de Baixo ----------

/** Curva fixa do Pré de Baixo, somada ao EQ: Plana, Contorno (médios cavados) e Vintage (agudo macio). */
export const BASS_PRE_CURVES = [
  { name: 'Plana', f: 500, db: 0, q: 0.7 },
  { name: 'Contorno', f: 500, db: -6, q: 0.8 },
  { name: 'Vintage', f: 5000, db: -8, q: 0.6 },
] as const;
/** [Graves, Médios, Freq. Médios, Agudos, Nível, Curva] → ganhos (dB) e frequências do Pré de Baixo. */
export function bassPreSettings([bass, mid, midF, treble, level, curve]: number[]) {
  const c = BASS_PRE_CURVES[pick(curve, BASS_PRE_CURVES.length)];
  return {
    low: (okNum(bass, 0.5) - 0.5) * 30,
    mid: (okNum(mid, 0.5) - 0.5) * 30,
    midF: expMap(okNum(midF, 0.5), 200, 2000),
    high: (okNum(treble, 0.5) - 0.5) * 30,
    out: okNum(level, 0.5) * 2,
    curve: c,
  };
}
/** frequências fixas dos graves e agudos do Pré de Baixo, e a largura dos médios */
export const BASS_PRE_LOW = 80, BASS_PRE_HIGH = 4000, BASS_PRE_MID_Q = 0.9;
