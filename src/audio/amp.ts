// Rack de guitarra/baixo: pedais → amplificador → caixa (impulse response) → pedais de modulação e tempo.
// Tudo roda no canal da trilha, então a gravação continua seca e o timbre pode ser trocado depois (re-amp).
import { AmpRig, MusicKey, PedalState, RigInstrument } from '../types';
import { workletsReady } from './master';
import { Curve, GateCurve, curveFn, gateCurveFn, sampleCurve } from './rt/curves';
import {
  CHORUS_KINDS, chorusKind, SYNTH_WAVES, bassSynthSettings, BASS_PRE_CURVES, bassPreSettings, BASS_PRE_LOW, BASS_PRE_HIGH, BASS_PRE_MID_Q, ENV_FILTER_MODES, ENV_FILTER_SPEEDS, GATE_KINDS, gateSettings, EQ_KINDS, eqKind, eqDb, UNIVIBE_KINDS, univibeKind, HARMONY_SCALES, harmonyScale, PITCH_KINDS, pitchVoices, OCTAVE_KINDS, COMP_KINDS, ROTARY_KINDS, rotaryKind, VIBRATO_KINDS, vibratoSettings, TREM_KINDS, TREM_RAMP_HARMONICS, tremKind, FLANGER_KINDS, flangerSettings, PHASER_KINDS, phaserKind, COMP_REF, DELAY_KINDS, DelayKind, delayKind, EQ_BANDS, HARMONY_DEF, HARMONY_STEPS, KEY_NAMES, REVERB_TYPES, ROTORS, ReverbType, ENSEMBLE, compSettings, DELAY_DIVS, delayDiv, ensembleSettings, envFilterSettings, delaySeconds,
  BASS_OD, BASS_DIODE, BASS_FUZZ, BASS_OCTAVE, BASS_TUBE, BassDriveArgs, FUZZ_GATED, FUZZ_OCTAVE, FUZZ_SQUARE, DIST_INDUSTRIAL, DIST_LEAD, DIST_VINTAGE, OD_BROWN, OD_PURPLE, OD_RED, BOOST_SILICON, BOOST_TAPE, DIST_ORANGE, FUZZ_BENDER, OD_BLUE, OD_WHITE, TREBLE_BOOST, midBoostSettings,
  expMap, freeDelay, harmonyKey, harmonyStep, lfoHarmonics, pitchSemis, reverbStep, reverbType, rotarySpeed, tremCurveFn, wahFreq, WAH_KINDS, wahSettings,
} from './rt/pedalMath';
export { pitchSemis };
import { AMPS, AmpModel, StageCurve, ToneStackParts, gainPot, magnitude, outGain, powerDrive, powerTube, stageCurve, stageCurveFn, toneStackZ } from './ampCircuits';
import { catalogRegistry, tl, tlAll, translate } from '../i18n/catalog';
import { tr } from '../i18n';

// ---------- Definições ----------

export interface PedalDef {
  id: string;
  name: string;
  color: string;
  /** true = entra depois do amp e da caixa (modulação/tempo), como no loop de efeitos */
  post: boolean;
  /** descrição curta do timbre, mostrada no pedal */
  desc?: string;
  /** `fmt` mostra o valor do botão na unidade dele (ex.: semitons) em vez da escala 0–10 */
  params: {
    label: string;
    def: number;
    fmt?: (v: number, all: number[]) => string;
    short?: string;
    /** nome curto que depende dos outros valores (ex.: a frequência do fader conforme o tipo do Equalizador) */
    shortOf?: (all: number[]) => string;
    /** botão de escolha (ex.: tipo do reverb): vira um menu com estas opções; a opção i vale i / (n - 1) */
    options?: () => string[];
  }[];
  /**
   * chave de dois lados (como as mini-chaves de pedal): guardada como 0/1 logo depois dos botões. Nos pedais com
   * `dropdowns` (ou com `menu` na chave) uma chave pode ter mais de duas opções: guarda o índice (0, 1, 2…)
   */
  toggles?: { labels: string[]; titles: string[]; def: 0 | 1; menu?: boolean }[];
  /** pedal com vários circuitos: cada modelo tem nome, cor, descrição e botões próprios (`params` acima = os do 1º) */
  models?: PedalModel[];
  /** desenha os botões como faders verticais (equalizador gráfico), com `short` embaixo de cada um */
  faders?: boolean;
  /** desenha as chaves como menus suspensos (pedais com muitas chaves, como o delay) */
  dropdowns?: boolean;
  /** pedal de um instrumento só (ausente = aparece na guitarra e no baixo) */
  only?: RigInstrument;
}

export interface PedalModel {
  /** id do circuito (é o id do pedal separado que ele substituiu: os projetos antigos são convertidos) */
  id: string;
  name: string;
  color: string;
  desc?: string;
  params: PedalDef['params'];
}

const fmtSemis = (s: number) => (s === 12 ? translate('fmt.octUp', '+8ª') : s === -12 ? translate('fmt.octDown', '-8ª') : `${s > 0 ? '+' : ''}${s} st`);

function delayTimeLabel(v: number, all: number[]) {
  if ((all[7] ?? 0) >= 0.5) return delayDiv(v).name;
  return `${Math.round(freeDelay(v, (all[6] ?? 0) >= 0.5) * 1000)} ms`;
}

/** Pedal com vários modelos (antes da pedaleira; os botões do pedal são os do modelo escolhido). */
function group(id: string, name: string, models: PedalModel[], only?: RigInstrument): PedalDef {
  return { id, name, color: models[0].color, post: false, params: models[0].params, models, ...(only ? { only } : {}) };
}

const fmtHz = (f: number) => (f >= 1000 ? `${tr().num(f / 1000, f % 1000 ? 1 : 0)}k` : `${f}`);
const fmtDb = (db: number) => `${db > 0.05 ? '+' : ''}${tr().num(db, 1)} dB`;

/** Valores padrão de um pedal: botões e, se houver, a chave. */
/** Modelo atual de um pedal com modelos (o 1º se nada foi escolhido); undefined nos pedais comuns. */
export const modelOf = (d: PedalDef, model?: string) => (d.models ? d.models.find((m) => m.id === model) ?? d.models[0] : undefined);
/** Botões de um pedal (os do modelo escolhido, nos pedais com modelos). */
export const paramsOf = (d: PedalDef, model?: string) => modelOf(d, model)?.params ?? d.params;
export const pedalDefaults = (d: PedalDef, model?: string) => [...paramsOf(d, model).map((x) => x.def), ...(d.toggles ?? []).map((t) => t.def)];

export const PEDALS: PedalDef[] = [
  { id: 'gate', name: 'Noise Gate', color: '#c8c8bd', post: false, dropdowns: true,
    desc: 'Corta o chiado quando você para de tocar · Limiar: a partir de que volume o som passa · Release: quanto demora para fechar · Expansor: abaixa o ruído em vez de cortar · Metal: cortes secos entre os acordes · Graves: não "treme" no fim das notas graves (baixo, afinações baixas)',
    params: [{ label: 'Limiar', def: 0.4 }, { label: 'Release', def: 0.3 }],
    toggles: [{
      labels: GATE_KINDS.map((k) => k.name),
      titles: [
        'Clássico: fecha de vez quando a nota cai abaixo do limiar',
        'Expansor: com o gate fechado o som só abaixa (uns 18 dB), as notas terminam naturais',
        'Metal: detector rápido e fechamento curto, para os cortes secos entre os acordes',
        'Graves: detector mais lento, o gate não "treme" no fim das notas graves do baixo e das afinações baixas',
      ],
      def: 0,
    }] },
  { id: 'comp', name: 'Compressor', color: '#38d9c0', post: false, dropdowns: true,
    desc: 'Ataque: devagar deixa passar a palhetada antes de comprimir · Blend: mistura o som limpo (compressão paralela) · Pedal: o "squash" clássico, mais escuro · Estúdio: transparente · Óptico: suave e lento, "respira" com a nota · FET: rápido, pega cada palhetada · Country: amassa tudo, a nota quase não cai · Limitador: só segura os picos',
    params: [{ label: 'Sustain', def: 0.5 }, { label: 'Nível', def: 0.5 }, { label: 'Ataque', def: 0.35 }, { label: 'Blend', def: 0.85 }],
    toggles: [{
      labels: COMP_KINDS.map((k) => k.name),
      titles: [
        'Pedal: compressão forte e rápida, agudo um pouco arredondado (estilo Dyna Comp)', 'Estúdio: compressão suave, joelho largo, som transparente',
        'Óptico: compressão suave e lenta que "respira" junto com a nota, como os compressores de válvula e fotocélula',
        'FET: ataque rapidíssimo e soltura curta, pega cada palhetada e deixa o som na cara',
        'Country: amassa tudo, a nota quase não cai, agudo arredondado (o "chicken picking")',
        'Limitador: só segura os picos acima do ponto do Sustain, o resto passa igual',
      ],
      def: 0,
    }] },
  { id: 'octave', name: 'Octaver', color: '#6a5acd', post: false, dropdowns: true,
    desc: 'Oitava e duas oitavas abaixo, como os octavers analógicos: grave gordo, toque uma nota por vez · Sub Redondo: grave quase liso, de sintetizador de baixo · Synth: quadrada aberta e seca · Fuzz: a oitava vem suja e rasgada',
    params: [{ label: 'Direto', def: 0.7 }, { label: '-1 Oit.', def: 0.6 }, { label: '-2 Oit.', def: 0 }],
    toggles: [{
      labels: OCTAVE_KINDS.map((k) => k.name),
      titles: [
        'Analógico: o octaver de sempre, grave gordo e redondo',
        'Sub Redondo: grave quase liso, sem aspereza, como um sintetizador de baixo por baixo da nota',
        'Synth: onda quadrada aberta e brilhante que corta rápido quando a nota para',
        'Fuzz: a oitava sai do próprio sinal, suja e rasgada, como os fuzz com oitava',
      ],
      def: 0,
    }] },
  { id: 'pitch', name: 'Pitch', color: '#d2457a', post: false, dropdowns: true,
    desc: 'Muda a afinação: oitava acima/abaixo, quinta, terça… Mix no máximo = só o som transposto; no meio = harmonia · Espelho: o intervalo para cima e para baixo juntos · Dobra: duas vozes levemente desafinadas, som encorpado · Com Oitava: o intervalo e uma oitava abaixo dele',
    params: [
      { label: 'Intervalo', def: 1, fmt: (v) => fmtSemis(pitchSemis(v)) },
      { label: 'Fino', def: 0.5, fmt: (v) => `${Math.round((v - 0.5) * 100)} ct` },
      { label: 'Mix', def: 0.5 },
    ],
    toggles: [{
      labels: PITCH_KINDS.map((k) => k.name),
      titles: [
        'Clássico: uma voz no intervalo escolhido',
        'Espelho: o intervalo para cima e para baixo ao mesmo tempo (ex.: oitava acima e abaixo)',
        'Dobra: duas vozes no intervalo, uma um pouco acima e outra um pouco abaixo; o Fino escolhe o quanto',
        'Com Oitava: o intervalo e mais uma voz uma oitava abaixo dele, som cheio',
      ],
      def: 0,
    }] },
  { id: 'harmony', name: 'Harmonizer', color: '#4fc3a1', post: false, only: 'guitar',
    desc: 'Segunda voz no intervalo escolhido, dentro da escala do tom (terça maior ou menor conforme a nota). Uma nota por vez · Tom da música: segue o tom escolhido na barra de cima (sem tom escolhido, usa o botão Tom e a escala do pedal) · Manual: usa sempre o botão Tom e a escala · Escalas: além de Maior e Menor, menores harmônica e melódica e os modos (com o tom da música, usam a tônica dela)',
    params: [
      { label: 'Tom', def: 0, fmt: (v) => translate(`harmonyKey.${harmonyKey(v)}`, KEY_NAMES[harmonyKey(v)]) },
      { label: 'Intervalo', def: HARMONY_DEF, fmt: (v) => HARMONY_STEPS[harmonyStep(v)].name },
      { label: 'Voz', def: 0.6 },
    ],
    toggles: [
      {
        labels: HARMONY_SCALES.map((s) => s.name),
        titles: [
          'Escala maior', 'Escala menor natural',
          'Menor harmônica: a menor com a sétima maior, som "espanhol"/neoclássico',
          'Menor melódica: a menor com sexta e sétima maiores, som de jazz',
          'Dórico: menor com a sexta maior, o som do funk e do rock de jam',
          'Frígio: menor com a segunda menor, som flamenco e de metal',
          'Lídio: maior com a quarta aumentada, som "flutuante" de trilha de filme',
          'Mixolídio: maior com a sétima menor, o som do blues-rock e do country',
        ],
        def: 0,
        menu: true,
      },
      { labels: ['Da música', 'Manual'], titles: ['Segue o tom da música escolhido na barra de cima', 'Usa o botão Tom e a chave Maior/Menor do pedal'], def: 0 },
    ] },
  { id: 'wah', name: 'Wah', color: '#9bd94a', post: false,
    desc: 'Pedal: o filtro fica parado na posição escolhida · Auto: abre sozinho com a força da palhetada · Tipo: Vintage (mais vocal), Agudo (grita mais), Faixa Larga (do grave ao agudo, macio) ou Baixo (faixa grave, com o grave da nota por baixo)',
    params: [{ label: 'Posição', def: 0.5 }, { label: 'Sensib.', def: 0.5 }, { label: 'Resson.', def: 0.5 }],
    toggles: [
      { labels: ['Pedal', 'Auto'], titles: ['Wah parado na posição do botão (como o pedal meio aberto)', 'Auto-wah: a palhetada abre o filtro e ele fecha quando a nota cai'], def: 0 },
      {
        labels: WAH_KINDS.map((k) => k.name),
        titles: [
          'Clássico: o wah de sempre, do "abafado" ao "quack"',
          'Vintage: faixa mais curta e pico mais "vocal", como os wahs italianos dos anos 60',
          'Agudo: vai mais alto e grita mais, o wah do rock pesado',
          'Faixa Larga: varre do grave ao agudo com pico macio, sem gritar',
          'Baixo: varre mais embaixo, de 120 Hz a 1,2 kHz, e deixa passar mais do sinal direto para o grave não sumir',
        ],
        def: 0,
        menu: true,
      },
    ] },
  { id: 'envfilter', name: 'Envelope Filter', color: '#e85d9a', post: false,
    desc: 'O filtro "funk" do baixo (estilo Mu-Tron): a força da nota abre o filtro · Faixa: de onde ele parte · P.-baixas: o "uau" gordo; P.-banda: mais fino e falado; Misto: os dois juntos, quase uma vogal · Desce: a nota fecha o filtro em vez de abrir · Resposta: Rápida dá o "quack" seco, Lenta abre devagar como um swell',
    params: [{ label: 'Sensib.', def: 0.5 }, { label: 'Faixa', def: 0.35 }, { label: 'Resson.', def: 0.6 }, { label: 'Mix', def: 1 }],
    toggles: [
      {
        labels: [...ENV_FILTER_MODES],
        titles: ['Passa-baixas ressonante: grave cheio, o clássico do funk', 'Passa-banda: tira o grave e os agudos, som mais "falado"', 'Misto: passa-baixas e passa-banda juntos, o grave do primeiro com a vogal do segundo'],
        def: 0,
        menu: true,
      },
      { labels: ['Sobe', 'Desce'], titles: ['Sobe: a nota abre o filtro e ele fecha quando ela cai', 'Desce: a nota fecha o filtro e ele abre quando ela cai'], def: 0 },
      {
        labels: ENV_FILTER_SPEEDS.map((s) => s.name),
        titles: ['Resposta normal: abre com a palhetada e acompanha a nota', 'Resposta rápida: abre e fecha num estalo, o "quack" seco do funk', 'Resposta lenta: abre devagar, como um swell, bom para notas longas'],
        def: 0,
        menu: true,
      },
    ] },
  { id: 'bassSynth', name: 'Synth de Baixo', color: '#3fb6d9', post: false, only: 'bass',
    desc: 'Transforma o baixo num sintetizador: segue cada nota (uma por vez) e toca uma onda de synth com filtro ressonante · Filtro: de onde ele parte · Varredura: o quanto a força da nota abre o filtro · Synth e Direto: o volume do synth e do baixo limpo',
    params: [{ label: 'Filtro', def: 0.3 }, { label: 'Resson.', def: 0.5 }, { label: 'Varredura', def: 0.5 }, { label: 'Synth', def: 0.7 }, { label: 'Direto', def: 0.3 }],
    toggles: [
      {
        labels: SYNTH_WAVES.map((w) => w.name),
        titles: ['Dente de serra: rico e brilhante, o synth de baixo clássico', 'Quadrada: oca e redonda, som de videogame', 'Sub-oitava: quadrada uma oitava abaixo, grave enorme'],
        def: 0,
        menu: true,
      },
    ] },
  group('boost', 'Booster', [
    { id: 'boostClean', name: 'Clean', color: '#e0b48a', desc: 'Aumento limpo e transparente: empurra o amp ou um drive sem mudar o timbre; Graves e Brilho para ajustar',
      params: [
        { label: 'Ganho', def: 0.4, fmt: (v) => fmtDb(20 * Math.log10(1 + v * 7)) },
        { label: 'Brilho', def: 0.3, fmt: (v) => fmtDb(v * 10) },
        { label: 'Graves', def: 0.5, fmt: (v) => fmtDb((v - 0.5) * 12) },
      ] },
    { id: 'boostFet', name: 'FET', color: '#c98a5a', desc: 'Transistor JFET: aumento quente, um pouco de compressão e harmônicos pares; com ganho alto já começa a saturar',
      params: [
        { label: 'Ganho', def: 0.45 },
        { label: 'Tom', def: 0.55 },
        { label: 'Nível', def: 0.5 },
      ] },
    { id: 'boostTreble', name: 'Agudos', color: '#d8c8a0', desc: 'Treble booster de germânio dos anos 60: tira o grave e empurra os médios-agudos, o amp britânico quebra cantando',
      params: [{ label: 'Ganho', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'boostMid', name: 'Médios', color: '#b8a070', desc: 'Aumento limpo com um pico de médios: a guitarra "salta" na mixagem e o solo aparece sem ficar mais alto no grave · Freq.: onde fica o pico',
      params: [
        { label: 'Ganho', def: 0.4, fmt: (v) => { const m = midBoostSettings([v]); return fmtDb(20 * Math.log10(m.gain * m.out)); } },
        { label: 'Médios', def: 0.5, fmt: (v) => fmtDb(v * 12) },
        { label: 'Freq.', def: 0.4, fmt: (v) => `${fmtHz(Math.round(midBoostSettings([0, 0, v]).freq / 10) * 10)} Hz` },
      ] },
    { id: 'boostTape', name: 'Fita', color: '#9c7a5a', desc: 'O pré de um eco de fita dos anos 70 usado só como booster: quase limpo, encorpa e abre um pouco o agudo, o som fica "mais caro"',
      params: [{ label: 'Ganho', def: 0.5 }, { label: 'Tom', def: 0.6 }, { label: 'Nível', def: 0.5 }] },
    { id: 'boostSilicon', name: 'Silício', color: '#a8b0b8', desc: 'Booster de um transistor de silício: muito ganho disponível, brilhante; no máximo ele mesmo começa a sujar',
      params: [{ label: 'Ganho', def: 0.25 }, { label: 'Tom', def: 0.55 }, { label: 'Nível', def: 0.5 }] },
  ]),
  // Drives de baixo: todos misturam o limpo (Blend) para o grave não perder corpo. Pré DI ≈ SansAmp Bass
  // Driver, Moderno ≈ Darkglass B7K.
  group('bassdrive', 'Drive de Baixo', [
    { id: 'bdDi', name: 'Pré DI', color: '#3a4a66', desc: 'Pré de baixo com válvula simulada e simulação de falante: do limpo encorpado ao rosnado · Blend mistura o baixo limpo',
      params: [{ label: 'Drive', def: 0.35 }, { label: 'Blend', def: 0.7 }, { label: 'Graves', def: 0.55 }, { label: 'Agudos', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'bdModern', name: 'Moderno', color: '#8a2433', desc: 'Distorção moderna: só médios e agudos distorcem, o grave fica limpo · Grunt engorda o grave que entra na distorção · Ataque realça o estalo das cordas',
      params: [{ label: 'Drive', def: 0.5 }, { label: 'Blend', def: 0.6 }, { label: 'Grunt', def: 0.5 }, { label: 'Ataque', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'bdFuzz', name: 'Fuzz', color: '#5a8a3c', desc: 'Fuzz de baixo áspero, com o limpo por baixo para o grave não sumir',
      params: [{ label: 'Fuzz', def: 0.6 }, { label: 'Blend', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'bdOd', name: 'Overdrive', color: '#c07a2a', desc: 'Overdrive valvulado de baixo: só a parte de cima satura, o grave passa inteiro e limpo',
      params: [{ label: 'Drive', def: 0.4 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'bdTube', name: 'Válvula', color: '#7a5a3a', desc: 'Pré valvulado de amp de baixo num pedal: encorpa e arredonda, saturação macia que nunca fica áspera · Blend mistura o baixo limpo',
      params: [{ label: 'Drive', def: 0.4 }, { label: 'Blend', def: 0.7 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'bdDiode', name: 'Diodo', color: '#2a2a2e', desc: 'Distorção de diodos no baixo: rasgada e com ataque, o som do rock alternativo e do noise; o Blend segura o grave',
      params: [{ label: 'Distorção', def: 0.5 }, { label: 'Blend', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'bdOctave', name: 'Fuzz Oitavado', color: '#8a3a8a', desc: 'A parte suja sobe uma oitava e o limpo segura o grave: som de sintetizador de baixo',
      params: [{ label: 'Fuzz', def: 0.5 }, { label: 'Blend', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
  ], 'bass'),
  { id: 'bassPre', name: 'Pré de Baixo', color: '#2e3540', post: false, only: 'bass',
    desc: 'Pré de palco de baixo: graves e agudos e médios com a frequência ajustável (de 200 Hz a 2 kHz) · Curva: Contorno cava os médios, Vintage amacia o agudo',
    params: [{ label: 'Graves', def: 0.5 }, { label: 'Médios', def: 0.5 }, { label: 'Freq. Méd.', def: 0.5, fmt: (v: number) => fmtHz(Math.round(bassPreSettings([0.5, 0.5, v]).midF / 10) * 10) }, { label: 'Agudos', def: 0.5 }, { label: 'Nível', def: 0.5 }],
    toggles: [
      {
        labels: BASS_PRE_CURVES.map((c) => c.name),
        titles: ['Plana: só o EQ dos botões', 'Contorno: médios cavados em 500 Hz, o grave e o agudo na frente (slap, metal)', 'Vintage: agudo macio e sem chiado, som de baixo antigo'],
        def: 0,
        menu: true,
      },
    ] },
  // Overdrive, distorção e fuzz: um pedal de cada, com vários circuitos clássicos dentro (os nomes na tela
  // são genéricos de propósito). Dourado ≈ Klon Centaur, Verde ≈ Ibanez TS808, Amarelo ≈ Boss SD-1;
  // Preta ≈ ProCo RAT, Britânica ≈ Marshall Guv'nor, Metal ≈ Boss MT-2; Muff ≈ Big Muff Pi, Germânio ≈ Fuzz Face.
  // Depois: Azul ≈ Boss BD-2, Branco ≈ Fulltone OCD, Laranja ≈ Boss DS-1, Rasgado ≈ Tone Bender MkII, Agudos (booster)
  // ≈ Rangemaster; esses reaproveitam circuitos daqui com outros valores (rt/pedalMath.ts).
  group('overdrive', 'Overdrive', [
    { id: 'odGold', name: 'Dourado', color: '#d9b44a', desc: 'Transparente: mistura o limpo com o sujo, mantém os graves',
      params: [{ label: 'Ganho', def: 0.35 }, { label: 'Agudos', def: 0.5 }, { label: 'Nível', def: 0.55 }] },
    { id: 'odGreen', name: 'Verde', color: '#5cc25a', desc: 'Médios na frente, grave enxuto, saturação macia',
      params: [{ label: 'Drive', def: 0.4 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'odYellow', name: 'Amarelo', color: '#f2d33c', desc: 'Clipagem assimétrica: mais brilho e harmônicos pares',
      params: [{ label: 'Drive', def: 0.45 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'odBlue', name: 'Azul', color: '#3b7fd9', desc: 'Aberto e dinâmico, sem o calombo de médios: soa como um amp valvulado quebrando, com o grave inteiro',
      params: [{ label: 'Ganho', def: 0.4 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'odWhite', name: 'Branco', color: '#e8e6df', desc: 'Clipagem de MOSFET: mais ganho, ataque firme e médios abertos; vai do crunch ao quase-distorção',
      params: [{ label: 'Drive', def: 0.45 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'odPurple', name: 'Roxo', color: '#8a5ac2', desc: 'Transparente e plano: sem calombo de médios e pouca compressão, o som do amp continua o mesmo, só mais quente',
      params: [{ label: 'Ganho', def: 0.35 }, { label: 'Agudos', def: 0.55 }, { label: 'Nível', def: 0.5 }] },
    { id: 'odRed', name: 'Vermelho', color: '#c2453a', desc: 'Germânio quente e macio: médios graves gordos e quebra arredondada, como um amp pequeno dos anos 50 no talo',
      params: [{ label: 'Drive', def: 0.45 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'odBrown', name: 'Marrom', color: '#8a5a3a', desc: 'Um amp britânico de cabeçote num pedal: crocante, médios-agudos na frente, o crunch do rock clássico',
      params: [{ label: 'Ganho', def: 0.4 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
  ], 'guitar'),
  group('distortion', 'Distorção', [
    { id: 'dist', name: 'Clássica', color: '#ff9a3c', desc: 'Distorção dura e direta, de rock',
      params: [{ label: 'Drive', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'distBlack', name: 'Preta', color: '#3a3a3a', desc: 'Op-amp com diodos de silício: muito ganho, médios cheios; o Filtro escurece girando para a direita',
      params: [{ label: 'Distorção', def: 0.5 }, { label: 'Filtro', def: 0.4 }, { label: 'Volume', def: 0.5 }] },
    { id: 'distBrit', name: 'Britânica', color: '#c9a35c', desc: 'Amp valvulado britânico num pedal: crocante, médios na frente, ótimo em amp limpo',
      params: [{ label: 'Ganho', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'distMetal', name: 'Metal', color: '#9aa0a6', desc: 'Dois estágios de ganho altíssimo e EQ ativo: médios cavados para metal, ou no máximo para solos',
      params: [{ label: 'Drive', def: 0.6 }, { label: 'Médios', def: 0.3 }, { label: 'Agudos', def: 0.55 }, { label: 'Nível', def: 0.5 }] },
    { id: 'distOrange', name: 'Laranja', color: '#ff7a1a', desc: 'Distorção de diodos brilhante e rasgada: agudo afiado e grave enxuto, o clássico de punk e grunge',
      params: [{ label: 'Distorção', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'distVintage', name: 'Vintage', color: '#d8a03a', desc: 'Distorção simples do fim dos anos 70, com diodos de germânio: quente, médios gordos e um pé no fuzz',
      params: [{ label: 'Distorção', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'distLead', name: 'Californiana', color: '#6a3a8a', desc: 'O lead dos amps californianos dos anos 80 num pedal: muito ganho, macia e com sustain longo para solos',
      params: [{ label: 'Ganho', def: 0.55 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'distIndustrial', name: 'Industrial', color: '#7a8a8e', desc: 'Clipagem dura com muito agudo: áspera, cortante e agressiva, do industrial ao noise',
      params: [{ label: 'Distorção', def: 0.55 }, { label: 'Tom', def: 0.45 }, { label: 'Nível', def: 0.5 }] },
  ], 'guitar'),
  group('fuzzbox', 'Fuzz', [
    { id: 'fuzz', name: 'Clássico', color: '#e8564a', desc: 'Fuzz de silício áspero e cheio',
      params: [{ label: 'Fuzz', def: 0.6 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'fuzzMuff', name: 'Muff', color: '#5b6fa8', desc: 'Sustain enorme e parede de som; o Tom passa de grave gordo a agudo, com os médios cavados no meio',
      params: [{ label: 'Sustain', def: 0.6 }, { label: 'Tom', def: 0.5 }, { label: 'Volume', def: 0.5 }] },
    { id: 'fuzzGerm', name: 'Germânio', color: '#b0412e', desc: 'Fuzz redondo e quente dos anos 60; limpa quando você toca mais leve',
      params: [{ label: 'Fuzz', def: 0.65 }, { label: 'Volume', def: 0.5 }] },
    { id: 'fuzzBender', name: 'Rasgado', color: '#8c8f3a', desc: 'Fuzz britânico de três transistores dos anos 60: médio rasgado e agressivo, mais cortante que o Germânio',
      params: [{ label: 'Fuzz', def: 0.6 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'fuzzOctave', name: 'Oitavado', color: '#d24a8a', desc: 'Fuzz com oitava acima: a nota ganha um brilho "metálico" uma oitava acima, melhor nos solos das casas mais altas com o captador do braço',
      params: [{ label: 'Fuzz', def: 0.5 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
    { id: 'fuzzGated', name: 'Bateria Fraca', color: '#5a5a4a', desc: 'Fuzz de bateria quase acabando: muito ganho e o fim das notas engasga e corta, som "cuspido" e instável',
      params: [{ label: 'Fuzz', def: 0.6 }, { label: 'Tom', def: 0.45 }, { label: 'Nível', def: 0.5 }] },
    { id: 'fuzzSquare', name: 'Quadrado', color: '#3a8ad2', desc: 'Fuzz de onda quadrada: grosso, compacto e quase de sintetizador, todo o sustain do mundo',
      params: [{ label: 'Fuzz', def: 0.6 }, { label: 'Tom', def: 0.5 }, { label: 'Nível', def: 0.5 }] },
  ], 'guitar'),
  { id: 'univibe', name: 'Univibe', color: '#8a6e4b', post: false, dropdowns: true,
    desc: 'O pulso "latejante" do fim dos anos 60: quatro fases em frequências diferentes varridas por uma lâmpada, com o redemoinho do chorus e a afinação balançando do vibrato ao mesmo tempo · Vibrato: só a afinação balançando, sem o redemoinho · Brilhante: varre mais alto e mais rápido · Lâmpada Lenta: pulso escuro e arrastado',
    params: [{ label: 'Velocidade', def: 0.35 }, { label: 'Intens.', def: 0.65 }, { label: 'Volume', def: 0.5 }],
    toggles: [{
      labels: UNIVIBE_KINDS.map((k) => k.name),
      titles: [
        'Chorus: o defasado com um pouco do direto, o redemoinho "latejante" clássico',
        'Vibrato: só o sinal defasado, a afinação balança sem o redemoinho (a outra posição da chave do original)',
        'Brilhante: as fases ficam mais altas e a lâmpada responde mais rápido, pulso mais nítido, perto de um phaser',
        'Lâmpada Lenta: fases mais graves e lâmpada preguiçosa, pulso escuro e arrastado',
      ],
      def: 0,
    }] },
  { id: 'eq', name: 'Equalizador', color: '#e9e9e4', post: false, faders: true,
    desc: 'Equalizador gráfico de 7 bandas (±15 dB) e volume: depois dos drives, molda o timbre antes do amp (ex.: médios para solos, graves cortados para limpar) · Tipo: Baixo (faixas do baixo), Musical (bandas largas, ±12 dB), Cirúrgico (bandas estreitas) ou Médios (tudo nos médios)',
    params: [
      ...EQ_BANDS.map((f, i) => ({
        label: `${fmtHz(f)}Hz`, short: fmtHz(f), def: 0.5,
        fmt: (v: number, all: number[]) => fmtDb(eqDb(v, all[EQ_BANDS.length + 1])),
        shortOf: (all: number[]) => fmtHz(eqKind(all[EQ_BANDS.length + 1]).bands[i]),
      })),
      { label: 'Nível', short: 'Nív', def: 0.5, fmt: (v: number) => fmtDb((v - 0.5) * 30) },
    ],
    toggles: [{
      labels: EQ_KINDS.map((k) => k.name),
      titles: [
        'Guitarra: 7 bandas de 100 Hz a 6,4 kHz, uma oitava cada',
        'Baixo: 7 bandas de 40 Hz a 5 kHz, do subgrave ao estalo das cordas',
        'Musical: bandas largas e ±12 dB, curvas suaves que dificilmente soam mal',
        'Cirúrgico: bandas estreitas, para tirar ou realçar um ponto só (ressonância, chiado, microfonia)',
        'Médios: 7 bandas de 250 Hz a 4 kHz, onde a guitarra aparece na mixagem',
      ],
      def: 0,
      menu: true,
    }] },
  { id: 'chorus', name: 'Chorus', color: '#5fb4ff', post: true, dropdowns: true,
    desc: 'Três vozes defasadas, abertas no estéreo · Analógico: quente e escuro como os chips BBD · Digital: brilhante e cristalino · Dimensão: só largura, quase sem balanço · Profundo: varredura funda e escura, "aquática" · Rack Anos 80: brilhante, largo e bem marcado · Ensemble: como o dos teclados de cordas e o CE-1, cada voz balança em dois ritmos ao mesmo tempo (lento e rápido) e o som fica largo e "coral"',
    params: [{ label: 'Velocidade', def: 0.3 }, { label: 'Profund.', def: 0.5 }, { label: 'Mix', def: 0.5 }],
    toggles: [
      {
        labels: CHORUS_KINDS.map((k) => k.name),
        titles: [
          'Analógico: quente e escuro, como os chips BBD', 'Digital: limpo e brilhante',
          'Dimensão: varredura pequena e lenta, abre o som no estéreo quase sem balançar a afinação',
          'Profundo: varredura funda e lenta, escuro e "aquático"',
          'Rack Anos 80: atrasos maiores, brilhante e bem aberto, como os tri-chorus de estúdio',
        ],
        def: 0,
      },
      { labels: ['Mono', 'Estéreo'], titles: ['Mono: vozes no centro', 'Estéreo: uma voz de cada lado e uma no centro'], def: 1 },
      { labels: ['Chorus', 'Ensemble'], titles: ['Chorus: cada voz balança num ritmo só', 'Ensemble: cada voz balança num ritmo lento e num rápido ao mesmo tempo (som largo e "coral")'], def: 0 },
    ] },
  { id: 'phaser', name: 'Phaser', color: '#b98cff', post: true, dropdowns: true,
    desc: '4 estágios: o "whoosh" suave clássico · 8 estágios: mais vales, mais intenso · 2 estágios: um vale só, sutil · 6 estágios: quente, varre mais de baixo · 12 estágios: muitos vales, o "jato" · Realim.: ressonância, o som fica "falado"',
    params: [{ label: 'Velocidade', def: 0.25 }, { label: 'Profund.', def: 0.6 }, { label: 'Intens.', def: 0.6 }, { label: 'Realim.', def: 0.3 }],
    toggles: [
      {
        labels: PHASER_KINDS.map((k) => k.name),
        titles: [
          '4 estágios: suave e clássico', '8 estágios: mais vales, varredura mais intensa',
          '2 estágios: um vale só, o phaser sutil dos anos 70 que só dá movimento',
          '6 estágios: quente e encorpado, varre partindo mais do grave',
          '12 estágios: muitos vales e varredura larga, o "jato" sem o metálico do flanger',
        ],
        def: 0,
      },
      { labels: ['Mono', 'Estéreo'], titles: ['Mono: os dois lados juntos', 'Estéreo: o lado direito varre defasado do esquerdo'], def: 1 },
    ] },
  { id: 'flanger', name: 'Flanger', color: '#7fd6e8', post: true, dropdowns: true,
    desc: 'O "avião a jato": eco curtíssimo que varre, com realimentação para ficar mais metálico · Negativo: oco e anasalado · Jato: lento, fundo e ressonante · Metálico: quase parado, som de robô · Suave: entre o flanger e o chorus',
    params: [{ label: 'Velocidade', def: 0.25 }, { label: 'Profund.', def: 0.6 }, { label: 'Realim.', def: 0.5 }],
    toggles: [{
      labels: FLANGER_KINDS.map((k) => k.name),
      titles: [
        'Clássico: o flanger de sempre',
        'Negativo: realimentação invertida, som oco e anasalado',
        'Jato: varredura lenta e funda com muita ressonância, o avião passando',
        'Metálico: quase parado e ressonante, som de robô ou de sino',
        'Suave: atraso maior e pouca realimentação, entre o flanger e o chorus',
      ],
      def: 0,
    }] },
  { id: 'vibrato', name: 'Vibrato', color: '#e8a33c', post: true, dropdowns: true,
    desc: 'Ondula a afinação (não o volume, como o tremolo): só o sinal modulado, sem o direto · Triangular: sobe e desce em linha reta · Estéreo: cada lado ondula ao contrário, o som abre · Fita Gasta: ondulação lenta e irregular, como fita velha',
    params: [{ label: 'Velocidade', def: 0.35 }, { label: 'Profund.', def: 0.35 }],
    toggles: [{
      labels: VIBRATO_KINDS.map((k) => k.name),
      titles: [
        'Clássico: a afinação ondula suave (senoide)',
        'Triangular: a afinação sobe e desce em linha reta, mais "nervoso"',
        'Estéreo: o lado direito ondula ao contrário do esquerdo, o som abre como um chorus',
        'Fita Gasta: soma uma ondulação lenta, a afinação fica irregular como numa fita velha',
      ],
      def: 0,
    }] },
  { id: 'rotary', name: 'Rotary', color: '#a0522d', post: true,
    desc: 'Caixa rotativa: corneta (agudos) e tambor (graves) girando · Lento/Rápido acelera e freia aos poucos, como a de verdade · Velocidade: gira mais devagar ou mais rápido nos dois modos (no meio, a velocidade de uma caixa de verdade) · Tipo: Compacto (só um tambor, sem corneta), Gabinete Grande (rotores pesados) ou Digital (sem inércia)',
    params: [
      { label: 'Drive', def: 0.2 },
      { label: 'Balanço', def: 0.5 },
      { label: 'Mix', def: 1 },
      { label: 'Velocidade', def: 0.5, fmt: (v) => `${tr().num(rotarySpeed(v), 1)}×` },
    ],
    toggles: [
      { labels: ['Lento', 'Rápido'], titles: ['Lento (coral): giro calmo, ondulação larga', 'Rápido (tremolo): giro rápido, o som "gira" pela sala'], def: 0 },
      {
        labels: ROTARY_KINDS.map((k) => k.name),
        titles: [
          'Clássico: a caixa de órgão com corneta e tambor',
          'Compacto: um tambor girando na frente de um falante só, sem corneta; acelera e freia rápido',
          'Gabinete Grande: rotores pesados, aceleram e freiam bem devagar, mais balanço de afinação',
          'Digital: sem inércia, troca de velocidade na hora, como os pedais simples',
        ],
        def: 0,
        menu: true,
      },
    ] },
  { id: 'tremolo', name: 'Tremolo', color: '#ff5fa2', post: true, dropdowns: true,
    desc: 'Forma: de ondulação suave a corte seco (o "helicóptero") · Harmônico: graves e agudos pulsam alternados, como nos amps americanos dos anos 60 · Rampa: dente de serra, o volume cai e volta de uma vez (ou cresce e corta) · Óptico: pulso de lâmpada e fotocélula, mais tempo embaixo · Estéreo: o som passeia de um lado ao outro',
    params: [{ label: 'Velocidade', def: 0.4 }, { label: 'Profund.', def: 0.5 }, { label: 'Forma', def: 0.15 }],
    toggles: [
      {
        labels: TREM_KINDS.map((k) => k.name),
        titles: [
          'Clássico: o volume todo sobe e desce', 'Harmônico: graves e agudos se alternam (som mais "líquido", quase um phaser)',
          'Rampa ↓: o volume cai devagar e volta de uma vez, pulsando no ritmo',
          'Rampa ↑: o volume cresce devagar e corta de uma vez, como notas tocadas ao contrário',
          'Óptico: pulso assimétrico de lâmpada e fotocélula, o volume fica mais tempo embaixo',
        ],
        def: 0,
      },
      { labels: ['Mono', 'Estéreo'], titles: ['Mono: os dois lados juntos', 'Estéreo: os lados se alternam (auto-pan)'], def: 0 },
    ] },
  { id: 'delay', name: 'Delay', color: '#a3b1c2', post: true, dropdowns: true, desc: 'Fita: repetições quentes que oscilam e escurecem · Digital: limpas e exatas · Analógico: escuras e macias, sem oscilar · Lo-fi: finas, sujas e tortas · Dub: graves cortados e escuras; com Ecos no máximo entra em auto-oscilação · Estéreo: ping-pong · Reverso: cada trecho volta de trás para frente',
    params: [
      { label: 'Tempo', def: 0.35, fmt: (v, all) => delayTimeLabel(v, all) },
      { label: 'Ecos', def: 0.35 },
      { label: 'Mix', def: 0.3 },
      { label: 'Mod.', def: 0.15 },
    ],
    toggles: [
      {
        labels: DELAY_KINDS.map((k) => k.name),
        titles: [
          'Delay de fita', 'Delay digital',
          'Delay analógico (chip BBD): repetições escuras e macias',
          'Lo-fi: fita gasta, repetições finas, sujas e oscilando muito',
          'Dub: repetições escuras e sem grave; com Ecos no máximo entra em auto-oscilação',
        ],
        def: 0,
      },
      { labels: ['Mono', 'Estéreo'], titles: ['Mono: repetições no centro', 'Estéreo: repetições alternando entre esquerda e direita'], def: 0 },
      { labels: ['Normal', 'Reverso'], titles: ['Repetições normais', 'Reverso: o som volta de trás para frente, com tempo = tamanho de cada trecho invertido'], def: 0 },
      { labels: ['Livre', 'BPM'], titles: ['Livre: o Tempo vai em milissegundos', 'BPM: o Tempo escolhe a figura (colcheia, pontuada, tercina…) no andamento da música'], def: 0 },
    ] },
  { id: 'reverb', name: 'Reverb', color: '#3f8fe0', post: true,
    desc: 'Mola: o "boing" dos amps antigos · Câmara: a sala de eco dos estúdios antigos, densa e nos médios · Placa: denso e brilhante, de estúdio · Gated: o reverb cortado dos anos 80, cheio e seco no fim · Shimmer: cauda que sobe uma oitava, etérea · Catedral: enorme e escura, com pré-atraso longo · Hall: sala de concerto, longo e escuro · Ambiente: só abre e tira o seco, quase não se ouve a cauda · Sala: ambiente menor, cauda lisa',
    params: [
      { label: 'Tempo', def: 0.4 },
      { label: 'Tom', def: 0.5 },
      { label: 'Mix', def: 0.35 },
      { label: 'Tipo', def: 0, fmt: (v) => REVERB_TYPES[reverbType(v)].name, options: () => REVERB_TYPES.map((r) => r.name) },
    ] },
];

// Textos traduzíveis (ver i18n/catalog.ts): nome, descrição, botões e chaves de cada pedal e de cada circuito.
for (const d of PEDALS) {
  tl(d, `pedal.${d.id}`, ['name', 'desc']);
  d.params.forEach((p, i) => tl(p, `pedal.${d.id}.p${i}`, ['label', 'short']));
  d.toggles?.forEach((t, i) => tl(t, `pedal.${d.id}.t${i}`, ['labels', 'titles']));
  for (const m of d.models ?? []) {
    tl(m, `pedal.${m.id}`, ['name', 'desc']);
    m.params.forEach((p, i) => tl(p, `pedal.${m.id}.p${i}`, ['label', 'short']));
  }
}
tlAll(HARMONY_STEPS, (x) => `harmony.${x.deg}`, ['name']);
tlAll(REVERB_TYPES, (x) => `reverbType.${x.id}`, ['name']);
tlAll(DELAY_DIVS, (x) => `delayDiv.${x.beats}`, ['name']);
KEY_NAMES.forEach((n, i) => catalogRegistry.set(`harmonyKey.${i}`, n));
tlAll(AMPS, (x) => `amp.${x.id}`, ['name', 'desc']);


export { AMPS } from './ampCircuits';

interface CabSpec {
  id: string;
  name: string;
  hp: number;
  lp: number;
  lpOrder: number;
  peaks: [number, number, number][]; // [Hz, dB, Q]
  taps: [number, number][]; // reflexões dentro da caixa: [ms, ganho]
  /** caixa de baixo (o rack no modo Baixo mostra só estas; no modo Guitarra, só as outras) */
  bass?: boolean;
}

export const CABS: CabSpec[] = tlAll([
  { id: '1x12', name: '1x12 Aberta', hp: 85, lp: 5500, lpOrder: 2, peaks: [[115, 3, 1], [900, -2, 1], [2500, 4, 1.4]], taps: [[0.7, 0.25], [1.6, -0.15]] },
  { id: '2x12', name: '2x12 Combo', hp: 75, lp: 5000, lpOrder: 3, peaks: [[100, 4, 1.1], [1800, 3, 1.2], [3200, 2, 2]], taps: [[0.5, 0.3], [1.2, -0.2], [2.3, 0.1]] },
  { id: '4x12', name: '4x12 Fechada', hp: 70, lp: 4500, lpOrder: 4, peaks: [[90, 6, 1.2], [400, -3, 1], [3000, 5, 1.5]], taps: [[0.4, 0.35], [1.1, -0.25], [2.6, 0.15]] },
  { id: '1x8', name: '1x8 Pequena', hp: 220, lp: 3500, lpOrder: 3, peaks: [[1200, 6, 1], [2600, 3, 2]], taps: [[0.3, 0.3], [0.8, -0.2]] },
  // 1x10 tweed: combinho antigo, pouco grave e médio na cara; quebra cedo e soa "de quarto"
  { id: '1x10', name: '1x10 Tweed', hp: 140, lp: 4500, lpOrder: 3, peaks: [[900, 4, 1], [2400, 3, 1.5]], taps: [[0.4, 0.28], [1, -0.18]] },
  // 1x12 fechada: o mesmo falante da aberta, mas com grave firme e mais focado (sem o vazamento de trás)
  { id: '1x12c', name: '1x12 Fechada', hp: 80, lp: 5000, lpOrder: 3, peaks: [[110, 4, 1.2], [600, -1.5, 1], [2200, 3, 1.4]], taps: [[0.5, 0.3], [1.3, -0.2]] },
  // 2x10 combo: aberta e brilhante, falantes de 10" com ataque rápido (country, funk, surf)
  { id: '2x10', name: '2x10 Combo', hp: 95, lp: 6000, lpOrder: 2, peaks: [[130, 2, 1], [1000, -1, 1], [3000, 4, 1.5]], taps: [[0.6, 0.25], [1.4, -0.15]] },
  // 4x10 combo: o clássico de blues americano, aberto, grave solto e agudo cintilante
  { id: '4x10', name: '4x10 Combo', hp: 80, lp: 5500, lpOrder: 2, peaks: [[120, 3, 1], [700, -1.5, 1], [2800, 4, 1.3]], taps: [[0.6, 0.28], [1.5, -0.18], [2.4, 0.08]] },
  // 4x12 vintage: falantes de pouca potência; médio gordo, agudo mais macio que a 4x12 moderna (rock dos anos 70)
  { id: '4x12v', name: '4x12 Vintage', hp: 75, lp: 4000, lpOrder: 3, peaks: [[100, 4, 1.1], [1500, 4, 1], [3500, -2, 1.5]], taps: [[0.4, 0.35], [1.1, -0.25], [2.6, 0.15]] },
  // baixo
  { id: '1x15b', name: '1x15 Baixo', hp: 35, lp: 2500, lpOrder: 3, peaks: [[60, 5, 0.9], [350, 1.5, 1], [1500, -2, 1]], taps: [[0.7, 0.25], [1.7, -0.15]], bass: true },
  { id: '2x10b', name: '2x10 Baixo', hp: 55, lp: 4500, lpOrder: 2, peaks: [[90, 3, 1], [1000, 2, 1.2], [3000, 2.5, 1.5]], taps: [[0.5, 0.25], [1.2, -0.15]], bass: true },
  // 4x10 com tweeter: o agudo da corneta deixa o estalo do slap e o clique das cordas aparecendo
  { id: '4x10t', name: '4x10 Baixo com Tweeter', hp: 40, lp: 9000, lpOrder: 2, peaks: [[70, 4, 1], [800, 1, 1], [2500, -1.5, 1.2], [6000, 4, 0.8]], taps: [[0.6, 0.25], [1.5, -0.15]], bass: true },
  { id: '4x10b', name: '4x10 Baixo', hp: 40, lp: 4000, lpOrder: 2, peaks: [[65, 4, 1], [800, 2, 1], [2500, 2, 1.5]], taps: [[0.6, 0.25], [1.5, -0.15]], bass: true },
  { id: '8x10b', name: '8x10 Baixo', hp: 35, lp: 3000, lpOrder: 3, peaks: [[80, 5, 1], [500, -2, 1]], taps: [[0.5, 0.3], [1.3, -0.2], [2.2, 0.12]], bass: true },
  // 1x12 compacta: caixinha leve de falante moderno, grave curto mas firme e médio bem definido (ensaio, palco pequeno)
  { id: '1x12b', name: '1x12 Baixo Compacta', hp: 60, lp: 5000, lpOrder: 2, peaks: [[100, 3, 1.1], [1200, 2.5, 1.2], [3500, 1.5, 1.5]], taps: [[0.4, 0.25], [1, -0.15]], bass: true },
  // 2x12: meio-termo entre a 15" e a 10": grave encorpado com o ataque ainda na frente
  { id: '2x12b', name: '2x12 Baixo', hp: 45, lp: 4200, lpOrder: 2, peaks: [[80, 4, 1], [600, 1.5, 1], [2400, 2, 1.4]], taps: [[0.5, 0.28], [1.3, -0.18]], bass: true },
  // 2x15: muito grave e pouco agudo, o som redondo e gordo do reggae e do dub
  { id: '2x15b', name: '2x15 Baixo', hp: 30, lp: 2200, lpOrder: 3, peaks: [[55, 6, 0.9], [280, 2, 1], [1200, -3, 1]], taps: [[0.7, 0.3], [1.8, -0.2]], bass: true },
  // 6x10: "meia geladeira", grave fundo com o soco dos 10" e médios um pouco mais abertos que a 8x10
  { id: '6x10b', name: '6x10 Baixo', hp: 38, lp: 3500, lpOrder: 3, peaks: [[75, 5, 1], [600, 0.5, 1], [2200, 1.5, 1.4]], taps: [[0.5, 0.3], [1.3, -0.2], [2.2, 0.1]], bass: true },
], (x) => `cab.${x.id}`, ['name']);

/**
 * Microfone na frente da caixa: muda o corte de agudos dela (`lpMul`) e soma picos de EQ. O dinâmico é neutro
 * (o som das caixas sempre foi o de um dinâmico), então rigs sem mic escolhido continuam soando igual.
 */
interface MicSpec {
  id: string;
  name: string;
  desc: string;
  lpMul: number;
  peaks: [number, number, number][]; // [Hz, dB, Q]
  /** força do efeito de proximidade (grave a mais quando o mic encosta na caixa); a fita, bidirecional, tem mais */
  prox: number;
  /** só nas caixas desse instrumento (ausente = nas duas) */
  only?: RigInstrument;
}

export const MICS: MicSpec[] = tlAll([
  { id: 'dyn', name: 'Dinâmico', desc: 'Médios na frente e presença: o som clássico de caixa microfonada', lpMul: 1, peaks: [], prox: 1 },
  { id: 'cond', name: 'Condensador', desc: 'Aberto e detalhado: mais agudo, mais grave e menos médio anasalado', lpMul: 1.45, peaks: [[110, 1.5, 0.8], [2500, -1.5, 1.2], [7000, 3, 0.9]], prox: 0.7, only: 'guitar' },
  // de baixo: o dinâmico de grave (de bumbo) e o condensador de diafragma grande
  { id: 'bassdyn', name: 'Dinâmico de Grave', desc: 'Grave gordo e ataque estalado, médios cavados: o clássico de bumbo e caixa de baixo', lpMul: 1.15, peaks: [[65, 4, 0.9], [400, -3.5, 1], [3500, 3, 1.3]], prox: 1.2, only: 'bass' },
  { id: 'ldc', name: 'Condensador Grande', desc: 'Diafragma grande: grave cheio e natural, médio aberto e o clique das cordas aparecendo', lpMul: 1.35, peaks: [[50, 2, 0.8], [250, -1.5, 0.9], [5000, 2.5, 0.8]], prox: 0.8, only: 'bass' },
  { id: 'ribbon', name: 'Fita', desc: 'Escuro e macio: o agudo cai cedo e o grave fica encorpado; doma o drive', lpMul: 0.78, peaks: [[160, 3, 0.8], [3200, -2.5, 1]], prox: 1.5 },
  // dinâmicos que servem nos dois
  { id: 'dynFull', name: 'Dinâmico Encorpado', desc: 'Bobina larga: médio-grave cheio e agudo limpo, mais corpo que o dinâmico comum', lpMul: 1.1, peaks: [[200, 2.5, 0.9], [1200, -1, 1], [5000, 2, 1.2]], prox: 1.1 },
  { id: 'dynSmooth', name: 'Dinâmico de Rádio', desc: 'Macio e redondo: agudo suave sem perder a presença, bom para drive com muito chiado', lpMul: 0.9, peaks: [[150, 2, 0.8], [2500, -1.5, 1], [5000, 1.5, 1.2]], prox: 1 },
  // de guitarra
  { id: 'dynBright', name: 'Dinâmico Brilhante', desc: 'Grave enxuto e presença alta: a guitarra corta a mixagem', lpMul: 1.15, peaks: [[180, -1.5, 0.9], [4500, 3.5, 1.2]], prox: 0.9, only: 'guitar' },
  { id: 'sdc', name: 'Condensador Pequeno', desc: 'Diafragma pequeno: agudo bem aberto e grave enxuto, bom para limpos e violão', lpMul: 1.6, peaks: [[150, -1.5, 0.8], [8000, 3, 0.8]], prox: 0.5, only: 'guitar' },
  { id: 'tube', name: 'Condensador Valvulado', desc: 'Quente e cheio: médio encorpado, agudo sedoso e o grave aparecendo', lpMul: 1.3, peaks: [[150, 2, 0.8], [900, 1, 1], [3500, -1.5, 1.2], [9000, 2, 0.7]], prox: 0.8, only: 'guitar' },
  { id: 'ribbonAct', name: 'Fita Ativa', desc: 'Fita moderna: o corpo macio da fita com um pouco mais de brilho e ar', lpMul: 0.95, peaks: [[150, 2.5, 0.8], [2500, -1, 1], [6000, 1.5, 0.9]], prox: 1.3, only: 'guitar' },
  // de baixo
  { id: 'bassMod', name: 'Dinâmico de Grave Moderno', desc: 'Grave profundo, médio bem cavado e ataque forte: o baixo de rock e metal moderno', lpMul: 1.2, peaks: [[55, 5, 0.9], [450, -4.5, 1], [4000, 4, 1.2]], prox: 1.3, only: 'bass' },
  { id: 'bassTube', name: 'Condensador Valvulado de Grave', desc: 'Grave cheio e quente com médio-grave gordo: o som clássico de baixo de estúdio', lpMul: 1.25, peaks: [[60, 3, 0.8], [200, 1.5, 0.9], [800, -1, 1], [4000, 1.5, 1]], prox: 0.9, only: 'bass' },
  { id: 'bassFlat', name: 'Dinâmico de Locução', desc: 'Plano e natural, quase sem efeito de proximidade: o baixo como ele é, mesmo com o mic colado', lpMul: 1.1, peaks: [[100, 1, 0.8], [600, -0.5, 1], [3000, 1, 1]], prox: 0.35, only: 'bass' },
  { id: 'bassFet', name: 'Condensador FET de Grave', desc: 'Soco no grave e médio firme, ataque rápido: o baixo encorpado de rock e pop', lpMul: 1.3, peaks: [[90, 3, 0.9], [1000, 1.5, 1], [4500, 2, 1]], prox: 0.9, only: 'bass' },
  { id: 'bassSub', name: 'Subgrave', desc: 'Um falante usado ao contrário como mic: só o fundo do grave, quase sem médio; serve para somar a outro mic', lpMul: 0.6, peaks: [[50, 3, 0.8], [400, -2, 1]], prox: 0.5, only: 'bass' },
], (x) => `mic.${x.id}`, ['name', 'desc']);

/** mics que servem numa caixa (as de baixo têm os seus) */
export const micsFor = (cab: string | undefined) => {
  const inst: RigInstrument = isBassCab(cab) ? 'bass' : 'guitar';
  return MICS.filter((m) => !m.only || m.only === inst);
};

/**
 * Posição (0 = centro do cone, 1 = borda) e distância (0 = encostado, 1 = longe, com a sala) do mic, em
 * MIC_STEPS passos: cada passo gera um IR novo. Os padrões (meio, perto) são o som original das caixas.
 */
export const MIC_STEPS = 4;
export interface MicChoice { mic: string; pos: number; dist: number }
export const DEFAULT_MIC: MicChoice = { mic: 'dyn', pos: 0.5, dist: 0.25 };
const micStep = (v: number | undefined, def: number) => Math.round(Math.min(1, Math.max(0, v ?? def)) * MIC_STEPS) / MIC_STEPS;
/** mic da caixa A ou B do rack, com a posição e a distância já arredondadas para o passo */
export const micOf = (r: AmpRig, which: 'a' | 'b'): MicChoice => {
  const a = which === 'a';
  const mic = a ? r.micA : r.micB;
  return {
    // mic que não serve na caixa (trocou de guitarra para baixo, por exemplo): volta ao dinâmico
    mic: micsFor(a ? r.cab : r.cabB).some((m) => m.id === mic) ? mic! : 'dyn',
    pos: micStep(a ? r.micPosA : r.micPosB, DEFAULT_MIC.pos),
    dist: micStep(a ? r.micDistA : r.micDistB, DEFAULT_MIC.dist),
  };
};
export const micTag = (m: MicChoice) => `${m.mic}@${m.pos}~${m.dist}`;

/** [mic, posição, distância] de um mic numa combinação pronta */
type MicAt = [string, number, number];
/**
 * Combinação pronta de mics na caixa: o mic A e, quando tem `b`, um segundo mic na mesma caixa (a caixa B vira
 * a mesma da A), misturados por `blend`. Não troca a caixa, o amp nem os pedais.
 */
export interface MicSetup {
  name: string;
  desc: string;
  only: RigInstrument;
  a: MicAt;
  b?: MicAt;
  blend?: number;
}

export const MIC_SETUPS: MicSetup[] = tlAll([
  { name: 'Dinâmico no Cone', desc: 'Um dinâmico perto do centro: direto e presente, o padrão de estúdio', only: 'guitar', a: ['dyn', 0.25, 0.25] },
  { name: 'Dinâmico + Fita', desc: 'O par clássico: o ataque do dinâmico com o corpo macio da fita', only: 'guitar', a: ['dyn', 0.25, 0.25], b: ['ribbon', 0.5, 0.25], blend: 0.4 },
  { name: 'Dinâmico + Condensador', desc: 'A presença do dinâmico e o brilho aberto do condensador um pouco afastado', only: 'guitar', a: ['dyn', 0.5, 0.25], b: ['cond', 0.25, 0.5], blend: 0.35 },
  { name: 'Centro + Borda', desc: 'Dois dinâmicos: um brilhante no centro do cone, outro escuro na borda', only: 'guitar', a: ['dyn', 0, 0.25], b: ['dyn', 1, 0.25], blend: 0.5 },
  { name: 'Perto + Sala', desc: 'Dinâmico colado na caixa e um condensador longe pegando a sala', only: 'guitar', a: ['dyn', 0.25, 0], b: ['cond', 0.5, 1], blend: 0.3 },
  { name: 'Fita Macia', desc: 'Só a fita, um pouco afastada: escura e suave, boa para jazz e drive pesado', only: 'guitar', a: ['ribbon', 0.5, 0.5] },
  { name: 'Dinâmico + Valvulado', desc: 'O dinâmico no cone com um valvulado um pouco afastado: presença e calor juntos', only: 'guitar', a: ['dyn', 0.25, 0.25], b: ['tube', 0.5, 0.5], blend: 0.4 },
  { name: 'Brilho que Corta', desc: 'Dinâmico brilhante perto do centro: grave enxuto e presença para sair na mixagem', only: 'guitar', a: ['dynBright', 0.25, 0.25] },
  { name: 'Grave Moderno', desc: 'Dinâmico de grave moderno colado e um dinâmico encorpado: grave fundo e ataque forte', only: 'bass', a: ['bassMod', 0.5, 0], b: ['dynFull', 0.25, 0.25], blend: 0.35 },
  { name: 'Grave de Estúdio', desc: 'Dinâmico de grave perto e condensador grande no meio: cheio e definido', only: 'bass', a: ['bassdyn', 0.5, 0.25], b: ['ldc', 0.5, 0.5], blend: 0.4 },
  { name: 'Grave Colado', desc: 'Dinâmico de grave encostado na caixa: grave enorme pelo efeito de proximidade', only: 'bass', a: ['bassdyn', 0.75, 0] },
  { name: 'Clique Moderno', desc: 'Condensador grande no centro com um dinâmico: ataque e cordas na frente', only: 'bass', a: ['ldc', 0, 0.25], b: ['dyn', 0.25, 0.25], blend: 0.4 },
  { name: 'Grave + Sala', desc: 'Dinâmico de grave colado e um condensador grande longe pegando a sala', only: 'bass', a: ['bassdyn', 0.5, 0], b: ['ldc', 0.5, 1], blend: 0.3 },
  { name: 'Fita Vintage', desc: 'Só a fita, um pouco afastada: grave redondo e agudo macio, som antigo', only: 'bass', a: ['ribbon', 0.5, 0.5] },
  { name: 'Grave + Subgrave', desc: 'Dinâmico de grave perto do cone e o subgrave colado: o fundo do grave que se sente no peito', only: 'bass', a: ['bassdyn', 0.5, 0.25], b: ['bassSub', 0.5, 0], blend: 0.3 },
  { name: 'Baixo Natural', desc: 'Dinâmico de locução no meio do cone: plano e fiel, sem grave inflado', only: 'bass', a: ['bassFlat', 0.5, 0.25] },
  { name: 'FET Encorpado', desc: 'Condensador FET de grave com um dinâmico no centro: soco no grave e ataque claro', only: 'bass', a: ['bassFet', 0.5, 0.25], b: ['dyn', 0.25, 0.25], blend: 0.35 },
], (x) => `micSetup.${x.name}`, ['name', 'desc']);

/** combinações que servem na caixa A do rack (só nas caixas embutidas) */
export const micSetupsFor = (r: AmpRig) =>
  CABS.some((c) => c.id === r.cab) ? MIC_SETUPS.filter((s) => s.only === (isBassCab(r.cab) ? 'bass' : 'guitar')) : [];

/** O que aplicar no rack para usar a combinação. */
export function applyMicSetup(r: AmpRig, s: MicSetup): Partial<AmpRig> {
  const [micA, micPosA, micDistA] = s.a;
  const p: Partial<AmpRig> = { micA, micPosA, micDistA };
  if (!s.b) return { ...p, cabB: undefined };
  const [micB, micPosB, micDistB] = s.b;
  return { ...p, cabB: r.cab, micB, micPosB, micDistB, cabBlend: s.blend ?? 0.5 };
}

/** A combinação que o rack está usando agora (null = mics ajustados à mão). */
export function activeMicSetup(r: AmpRig): MicSetup | null {
  const same = (m: MicChoice, [mic, pos, dist]: MicAt) => m.mic === mic && m.pos === pos && m.dist === dist;
  return micSetupsFor(r).find((s) =>
    same(micOf(r, 'a'), s.a) &&
    (s.b
      ? r.cabB === r.cab && same(micOf(r, 'b'), s.b) && Math.abs((r.cabBlend ?? 0.5) - (s.blend ?? 0.5)) < 0.01
      : !r.cabB),
  ) ?? null;
}

export function defaultRig(instrument: RigInstrument = 'guitar'): AmpRig {
  const bass = instrument === 'bass';
  return {
    on: true,
    instrument,
    pedals: Object.fromEntries(PEDALS.map((p) => [p.id, { on: false, p: pedalDefaults(p), ...(p.models ? { model: p.models[0].id } : {}) }])),
    amp: bass ? 'bass' : 'clean',
    knobs: { gain: 0.3, bass: 0.5, mid: 0.5, treble: 0.5, presence: 0.5, master: 0.5 },
    cab: bass ? '8x10b' : '2x12',
    cabMix: 1,
  };
}

// ---------- Guitarra ou baixo ----------

const isBassAmp = (id: string) => !!AMPS.find((a) => a.id === id)?.bass;
const isBassCab = (id: string | undefined) => !!CABS.find((c) => c.id === id)?.bass;

/** Instrumento do rack: o escolhido, ou (projetos antigos) o que o amp — ou, sem amp, a caixa — indica. */
export function rigInstrument(rig: AmpRig): RigInstrument {
  if (rig.instrument) return rig.instrument;
  if (rig.amp !== 'none') return isBassAmp(rig.amp) ? 'bass' : 'guitar';
  return isBassCab(rig.cab) ? 'bass' : 'guitar';
}

/** Amps do instrumento, na ordem da lista. */
export const ampsFor = (inst: RigInstrument) => AMPS.filter((a) => !!a.bass === (inst === 'bass'));
/** Caixas embutidas do instrumento. */
export const cabsFor = (inst: RigInstrument) => CABS.filter((c) => !!c.bass === (inst === 'bass'));
/** O pedal aparece no rack deste instrumento. */
export const pedalFor = (d: PedalDef, inst: RigInstrument) => !d.only || d.only === inst;

/** Instrumento sugerido para uma trilha nova (trilha de baixo virtual ou com "baixo"/"bass" no nome = baixo). */
export function guessInstrument(t: { instrument: string; name: string }): RigInstrument {
  return /bass|baixo|bajo/i.test(`${t.instrument} ${t.name}`) ? 'bass' : 'guitar';
}

/**
 * Troca o instrumento do rack: amp e caixa vão para os padrões do novo (se os atuais forem do outro) e os pedais
 * que só existem no outro instrumento são desligados (senão continuariam soando sem aparecer).
 */
export function switchInstrument(rig: AmpRig, inst: RigInstrument): AmpRig {
  const def = defaultRig(inst);
  const ampOk = rig.amp === 'none' || isBassAmp(rig.amp) === (inst === 'bass');
  const cabOk = rig.cab === 'none' || rig.cab === 'user' || isBassCab(rig.cab) === (inst === 'bass');
  const cabBOk = !rig.cabB || rig.cabB === 'user' || isBassCab(rig.cabB) === (inst === 'bass');
  const pedals = { ...rig.pedals };
  for (const d of PEDALS) if (!pedalFor(d, inst) && pedals[d.id]?.on) pedals[d.id] = { ...pedals[d.id], on: false };
  return {
    ...rig,
    instrument: inst,
    pedals,
    amp: ampOk ? rig.amp : def.amp,
    cab: cabOk ? rig.cab : def.cab,
    ...(cabBOk ? {} : { cabB: undefined }),
  };
}

/** Monta um timbre a partir do padrão: amp, botões, caixa e pedais ligados (com valores opcionais). */
function preset(
  amp: string,
  knobs: Partial<AmpRig['knobs']>,
  cab: string,
  pedals: Record<string, number[] | true | { model: string; p: number[] }> = {},
): AmpRig {
  const r = defaultRig(isBassAmp(amp) ? 'bass' : 'guitar');
  r.amp = amp;
  r.knobs = { ...r.knobs, ...knobs };
  r.cab = cab;
  for (const [id, v] of Object.entries(pedals)) {
    r.pedals[id] = v === true ? { ...r.pedals[id], on: true } : Array.isArray(v) ? { on: true, p: v } : { on: true, p: v.p, model: v.model };
  }
  return r;
}

export const RIG_PRESETS: { name: string; make: () => AmpRig }[] = tlAll([
  { name: 'Limpo Cristalino', make: () => preset('clean', { gain: 0.2, treble: 0.6 }, '2x12', { comp: [0.4, 0.5], chorus: [0.25, 0.4, 0.35, 1, 1], reverb: [0.5, 0.55, 0.3, 1] }) },
  { name: 'Funk', make: () => preset('clean', { gain: 0.15, bass: 0.4, mid: 0.45, treble: 0.7, presence: 0.65 }, '1x12', { comp: [0.75, 0.5] }) },
  { name: 'Reggae Skank', make: () => preset('clean', { gain: 0.15, bass: 0.3, mid: 0.6, treble: 0.65 }, '1x12', { delay: [0.4, 0.25, 0.2, 0, 0, 0, 0, 0], reverb: [0.35, 0.5, 0.25, 0] }) },
  { name: 'Surf', make: () => preset('clean', { gain: 0.3, bass: 0.45, treble: 0.7 }, '2x12', { reverb: [0.65, 0.6, 0.6, 0], tremolo: [0.45, 0.3] }) },
  // rockabilly: tweed quebrando de leve e eco curto de uma repetição (slapback)
  { name: 'Rockabilly', make: () => preset('tweed', { gain: 0.35, bass: 0.45, mid: 0.55, treble: 0.6 }, '2x12', { delay: [0.05, 0.1, 0.3, 0, 0, 0, 0, 0], reverb: [0.25, 0.4, 0.2, 0] }) },
  { name: 'Blues', make: () => preset('crunch', { gain: 0.35, mid: 0.6 }, '2x12', { overdrive: { model: 'odGreen', p: [0.3, 0.45, 0.6] }, reverb: [0.3, 0.45, 0.2, 0] }) },
  // blues texano: combo americano no limite da quebra, caixa 4x10 aberta, overdrive verde de leve e mola
  { name: 'Blues Texano', make: () => preset('deluxe', { gain: 0.5, bass: 0.45, mid: 0.6, treble: 0.55, master: 0.65 }, '4x10', { overdrive: { model: 'odGreen', p: [0.25, 0.5, 0.7] }, reverb: [0.35, 0.5, 0.25, 0] }) },
  { name: 'Rock Clássico', make: () => preset('crunch', { gain: 0.6, mid: 0.55, treble: 0.55 }, '4x12') },
  { name: 'Hard Rock', make: () => preset('crunch', { gain: 0.8, bass: 0.55, mid: 0.6 }, '4x12', { gate: [0.45, 0.25], boost: [0.5, 0.2] }) },
  { name: 'Hardcore / Metal', make: () => preset('high', { gain: 0.7, bass: 0.6, mid: 0.4, treble: 0.6 }, '4x12', { gate: [0.55, 0.2], overdrive: { model: 'odGreen', p: [0, 0.6, 0.9] } }) },
  // limpo dinâmico: boutique de muita folga no limite da quebra, delay sutil e sala grande
  { name: 'Limpo Dinâmico', make: () => preset('tworock', { gain: 0.4, bass: 0.5, mid: 0.55, treble: 0.6, master: 0.6 }, '2x12', {
    delay: [0.25, 0.3, 0.2, 0, 0, 0, 0, 0],
    reverb: [0.35, 0.55, 0.25, 0],
  }) },
  // solo cantado: overdrive boutique com médios à frente, delay curto e um pouco de sala
  { name: 'Lead Boutique', make: () => preset('boutique', { gain: 0.6, bass: 0.45, mid: 0.65, treble: 0.5 }, '2x12', {
    delay: [0.4, 0.25, 0.2, 0, 0, 0, 0, 0],
    reverb: [0.35, 0.5, 0.25, 0],
  }) },
  // stoner/doom: britânico encorpado no talo, graves gordos e caixa fechada
  { name: 'Stoner / Doom', make: () => preset('thick', { gain: 0.75, bass: 0.65, mid: 0.6, treble: 0.45 }, '4x12', { gate: [0.4, 0.3] }) },
  // solo anos 80: lead moderno com delay e reverb
  { name: 'Solo Anos 80', make: () => preset('lead', { gain: 0.65, bass: 0.5, mid: 0.55, treble: 0.6, presence: 0.6 }, '4x12', {
    gate: [0.4, 0.25],
    delay: [0.4, 0.25, 0.2, 0, 0, 0, 0, 0],
    reverb: [0.35, 0.5, 0.25, 0],
  }) },
  // rock anos 70: britânico vintage com o master alto (sujeira da potência)
  { name: 'Rock Anos 70', make: () => preset('vintage', { gain: 0.6, bass: 0.5, mid: 0.65, treble: 0.6, master: 0.75 }, '4x12v') },
  // hard rock anos 80: britânico com master no ganho alto, overdrive verde só empurrando (drive zero, nível alto) e gate
  { name: 'Hard Rock Anos 80', make: () => preset('brit80', { gain: 0.7, bass: 0.5, mid: 0.7, treble: 0.6, presence: 0.6, master: 0.6 }, '4x12', {
    gate: [0.45, 0.2],
    overdrive: { model: 'odGreen', p: [0, 0.6, 0.85] },
  }) },
  // rock anos 60: plexi de 50 W com o master no alto (a potência saturando e comprimindo), caixa vintage e um pouco de sala
  { name: 'Rock Anos 60', make: () => preset('plexi50', { gain: 0.55, bass: 0.55, mid: 0.6, treble: 0.6, master: 0.8 }, '4x12v', { reverb: [0.2, 0.4, 0.2, 0] }) },
  // solo britânico: lead com diodos e sustain longo, delay de solo e um pouco de sala
  { name: 'Solo Britânico', make: () => preset('jubilee', { gain: 0.7, bass: 0.5, mid: 0.65, treble: 0.55, presence: 0.55, master: 0.6 }, '4x12', {
    gate: [0.4, 0.25],
    delay: [0.35, 0.3, 0.25, 0, 0, 0, 0, 0],
    reverb: [0.3, 0.5, 0.2, 0],
  }) },
  // nu metal: retificador com médios cavados e gate fechando rápido
  { name: 'Nu Metal', make: () => preset('rectifier', { gain: 0.6, bass: 0.7, mid: 0.3, treble: 0.6 }, '4x12', { gate: [0.55, 0.2] }) },
  // metal moderno de 150 W: grave apertado com overdrive verde só empurrando, médios um pouco cavados e gate firme
  { name: 'Metal 150 Watts', make: () => preset('rect150', { gain: 0.65, bass: 0.6, mid: 0.4, treble: 0.6, presence: 0.6, master: 0.55 }, '4x12', {
    gate: [0.55, 0.15],
    overdrive: { model: 'odGreen', p: [0, 0.6, 0.85] },
  }) },
  // britpop: classe A quebrando de leve, um pouco de mola
  { name: 'Britpop', make: () => preset('classA', { gain: 0.45, bass: 0.45, mid: 0.5, treble: 0.6 }, '2x12', { reverb: [0.3, 0.45, 0.2, 0] }) },
  // thrash: metal americano com overdrive na frente apertando o grave, gate firme
  { name: 'Thrash', make: () => preset('metal', { gain: 0.55, bass: 0.55, mid: 0.6, treble: 0.6 }, '4x12', { gate: [0.55, 0.15], overdrive: { model: 'odGreen', p: [0, 0.6, 0.9] } }) },
  // britânico envenenado: crunch quente que vira lead, caixa vintage
  { name: 'Britânico Envenenado', make: () => preset('plexiMod', { gain: 0.6, bass: 0.5, mid: 0.6, treble: 0.55, master: 0.6 }, '4x12v', { gate: [0.4, 0.25] }) },
  // rock de estádio: muita folga, acordes abertos com delay e sala
  { name: 'Rock de Estádio', make: () => preset('stage', { gain: 0.55, bass: 0.5, mid: 0.6, treble: 0.55, master: 0.7 }, '4x12', {
    delay: [0.4, 0.25, 0.2, 0, 0, 0, 0, 0],
    reverb: [0.4, 0.55, 0.25, 0],
  }) },
  // lead californiano: médios gordos, caixa fechada pequena e delay curto
  { name: 'Lead Californiano', make: () => preset('mark', { gain: 0.6, bass: 0.45, mid: 0.6, treble: 0.55 }, '1x12c', {
    gate: [0.4, 0.25],
    delay: [0.4, 0.25, 0.2, 0, 0, 0, 0, 0],
  }) },
  // metal moderno: alto ganho alemão apertado e gate firme
  { name: 'Metal Moderno', make: () => preset('german', { gain: 0.6, bass: 0.55, mid: 0.55, treble: 0.6 }, '4x12', { gate: [0.55, 0.15] }) },
  { name: 'Fuzz Anos 60', make: () => preset('clean', { gain: 0.3 }, '2x12', { fuzzbox: { model: 'fuzz', p: [0.7, 0.45, 0.5] } }) },
  // Psicodélico anos 70: fuzz de germânio, phaser lento, delay de fita na colcheia pontuada e mola
  { name: 'Psicodélico 70', make: () => preset('crunch', { gain: 0.45, bass: 0.5, mid: 0.6, treble: 0.55 }, '2x12', {
    fuzzbox: { model: 'fuzzGerm', p: [0.7, 0.5] },
    phaser: [0.15, 0.65, 0.6, 0.35, 0, 1],
    delay: [0.625, 0.4, 0.25, 0.35, 0, 1, 0, 1],
    reverb: [0.5, 0.5, 0.3, 0],
  }) },
  // órgão pelo rack: um pouco de crunch e a caixa rotativa no rápido
  { name: 'Órgão Psicodélico', make: () => preset('crunch', { gain: 0.25, bass: 0.55, mid: 0.55, treble: 0.5 }, '1x12', {
    rotary: [0.3, 0.5, 1, 0.5, 1],
    reverb: [0.45, 0.45, 0.25, 0],
  }) },
  { name: 'Lo-fi', make: () => preset('crunch', { gain: 0.4, bass: 0.3 }, '1x8', { tremolo: [0.35, 0.35] }) },
  // jazz: amp de jazz redondo, caixa fechada pequena, compressor leve e um pouco de sala
  { name: 'Jazz', make: () => preset('jazz', { gain: 0.3, bass: 0.55, mid: 0.5, treble: 0.35 }, '1x12c', { comp: [0.35, 0.5], reverb: [0.3, 0.4, 0.15, 0] }) },
  // country: combo americano limpo, compressor firme, booster de agudos e eco curto (slapback)
  { name: 'Country', make: () => preset('deluxe', { gain: 0.3, bass: 0.45, mid: 0.5, treble: 0.65 }, '2x10', {
    comp: [0.65, 0.5],
    boost: { model: 'boostTreble', p: [0.3, 0.5, 0.5] },
    delay: [0.08, 0.1, 0.25, 0, 0, 0, 0, 0],
  }) },
  // wah rock: britânico no crunch com o wah no pedal meio aberto
  { name: 'Wah Rock', make: () => preset('crunch', { gain: 0.6, bass: 0.5, mid: 0.6, treble: 0.55, master: 0.7 }, '4x12v', { wah: [0.55, 0.5, 0.5, 0, 0] }) },
  // blues com univibe: combo americano quebrando, overdrive dourado e o pulso do univibe
  { name: 'Blues com Univibe', make: () => preset('deluxe', { gain: 0.45, bass: 0.5, mid: 0.6, treble: 0.55 }, '4x10', {
    overdrive: { model: 'odGold', p: [0.4, 0.5, 0.55] },
    univibe: [0.3, 0.65, 0.5],
    reverb: [0.3, 0.45, 0.2, 0],
  }) },
  // grunge: distorção preta num britânico com médios cavados
  { name: 'Grunge', make: () => preset('crunch', { gain: 0.45, bass: 0.6, mid: 0.4, treble: 0.55 }, '4x12', { gate: [0.4, 0.25], distortion: { model: 'distBlack', p: [0.6, 0.4, 0.5] } }) },
  // punk: britânico modificado com a distorção laranja e médios na cara
  { name: 'Punk', make: () => preset('plexiMod', { gain: 0.5, bass: 0.55, mid: 0.65, treble: 0.6 }, '4x12', { gate: [0.45, 0.2], distortion: { model: 'distOrange', p: [0.55, 0.55, 0.5] } }) },
  // garagem: tweed sujo com o fuzz de bateria fraca, áspero e cortando
  { name: 'Garagem', make: () => preset('tweed', { gain: 0.4, bass: 0.45, mid: 0.6, treble: 0.6 }, '2x12', { fuzzbox: { model: 'fuzzGated', p: [0.6, 0.45, 0.5] }, reverb: [0.25, 0.45, 0.2, 0] }) },
  // shoegaze: muralha de fuzz com vibrato, eco longo e muita sala
  { name: 'Shoegaze', make: () => preset('classA', { gain: 0.35, bass: 0.5, mid: 0.5, treble: 0.55 }, '2x12', {
    fuzzbox: { model: 'fuzzMuff', p: [0.7, 0.45, 0.5] },
    vibrato: [0.3, 0.25],
    delay: [0.55, 0.5, 0.3, 0, 0, 0, 0, 0],
    reverb: [0.8, 0.45, 0.45, 0],
  }) },
  // metal industrial: alto ganho alemão com a distorção industrial na frente e gate bem fechado
  { name: 'Metal Industrial', make: () => preset('german', { gain: 0.45, bass: 0.55, mid: 0.5, treble: 0.6 }, '4x12', { gate: [0.6, 0.1], distortion: { model: 'distIndustrial', p: [0.5, 0.45, 0.5] } }) },
  // solo harmonizado: lead californiano com a terça acima no tom da música (duas guitarras em harmonia)
  { name: 'Solo Harmonizado', make: () => preset('mark', { gain: 0.6, bass: 0.45, mid: 0.6, treble: 0.55 }, '4x12', {
    gate: [0.4, 0.25],
    harmony: [0, HARMONY_DEF, 0.6],
    delay: [0.4, 0.25, 0.2, 0, 0, 0, 0, 0],
  }) },

  // ---------- Estilo de artistas: aproximações a partir do equipamento conhecido de cada um (não são timbres oficiais) ----------
  // Tempo do delay livre = 60 ms + botão × 940 ms; Tipo do reverb = índice / 8 (Mola 0, Placa 0,25, Hall 0,75, Sala 1).
  // John Mayer em "Gravity": boutique limpo com o master alto (encorpado e quente, agudo um pouco fechado), overdrive
  // verde de pouco drive só para o solo cantar com sustain, mola funda do amp e um eco analógico lento bem no fundo
  { name: 'Estilo John Mayer (Gravity)', make: () => preset('tworock', { gain: 0.5, bass: 0.55, mid: 0.6, treble: 0.45, master: 0.7 }, '2x12', {
    overdrive: { model: 'odGreen', p: [0.35, 0.4, 0.65] },
    delay: [0.42, 0.25, 0.14, 0.15, 2, 0, 0, 0],
    reverb: [0.55, 0.45, 0.3, 0],
  }) },
  // Stevie Ray Vaughan: combo americano alto em 4x10, overdrive verde com pouco drive e muito nível, mola
  { name: 'Estilo Stevie Ray Vaughan', make: () => preset('deluxe', { gain: 0.55, bass: 0.5, mid: 0.55, treble: 0.6, master: 0.75 }, '4x10', {
    overdrive: { model: 'odGreen', p: [0.2, 0.55, 0.85] },
    reverb: [0.35, 0.5, 0.25, 0],
  }) },
  // B.B. King: limpo encorpado de médios, quase sem quebra, compressão leve e sala
  { name: 'Estilo B.B. King', make: () => preset('clean', { gain: 0.35, bass: 0.5, mid: 0.65, treble: 0.5 }, '2x12', {
    comp: [0.4, 0.5],
    reverb: [0.3, 0.45, 0.2, 1],
  }) },
  // Eric Clapton (anos 60): britânico pequeno no talo com o agudo bem fechado, o "woman tone"
  { name: 'Estilo Eric Clapton', make: () => preset('plexi50', { gain: 0.65, bass: 0.55, mid: 0.65, treble: 0.35, master: 0.85 }, '4x12v', {
    reverb: [0.25, 0.4, 0.15, 1],
  }) },
  // Gary Moore: britânico com master empurrado por overdrive, sustain de solo, eco analógico e hall
  { name: 'Estilo Gary Moore', make: () => preset('brit80', { gain: 0.6, bass: 0.5, mid: 0.65, treble: 0.55, master: 0.65 }, '4x12', {
    gate: [0.4, 0.3],
    overdrive: { model: 'odGreen', p: [0.4, 0.55, 0.7] },
    delay: [0.4, 0.3, 0.2, 0.1, 2, 0, 0, 0],
    reverb: [0.5, 0.5, 0.25, 0.75],
  }) },
  // Jimi Hendrix: plexi de 100 W no talo, fuzz de germânio e univibe
  { name: 'Estilo Jimi Hendrix', make: () => preset('vintage', { gain: 0.6, bass: 0.5, mid: 0.6, treble: 0.6, master: 0.8 }, '4x12v', {
    fuzzbox: { model: 'fuzzGerm', p: [0.75, 0.55] },
    univibe: [0.35, 0.65, 0.5],
    reverb: [0.25, 0.45, 0.15, 1],
  }) },
  // Slash: britânico de lead com diodos, médios na frente, caixa vintage e eco para os solos
  { name: 'Estilo Slash', make: () => preset('jubilee', { gain: 0.7, bass: 0.55, mid: 0.7, treble: 0.55, master: 0.65 }, '4x12v', {
    gate: [0.4, 0.25],
    delay: [0.36, 0.25, 0.18, 0.1, 2, 0, 0, 0],
    reverb: [0.3, 0.45, 0.15, 1],
  }) },
  // Eddie Van Halen: plexi modificado ("brown sound"), phaser de 4 estágios lento, placa
  { name: 'Estilo Eddie Van Halen', make: () => preset('plexiMod', { gain: 0.75, bass: 0.5, mid: 0.6, treble: 0.6, master: 0.7 }, '4x12', {
    gate: [0.4, 0.25],
    phaser: [0.2, 0.6, 0.5, 0.25, 0, 0],
    delay: [0.3, 0.2, 0.15, 0.1, 2, 0, 0, 0],
    reverb: [0.45, 0.5, 0.25, 0.25],
  }) },
  // Jimmy Page: plexi com o pré de eco de fita como booster, sala
  { name: 'Estilo Jimmy Page', make: () => preset('vintage', { gain: 0.55, bass: 0.5, mid: 0.6, treble: 0.6, master: 0.75 }, '4x12v', {
    boost: { model: 'boostTape', p: [0.6, 0.6, 0.6] },
    reverb: [0.35, 0.45, 0.2, 1],
  }) },
  // David Gilmour: britânico de palco com folga, fuzz de sustain para o solo, eco de ~440 ms e hall grande
  { name: 'Estilo David Gilmour', make: () => preset('stage', { gain: 0.5, bass: 0.5, mid: 0.55, treble: 0.6, master: 0.7 }, '4x12', {
    fuzzbox: { model: 'fuzzMuff', p: [0.55, 0.55, 0.5] },
    delay: [0.4, 0.35, 0.3, 0.1, 1, 1, 0, 0],
    reverb: [0.6, 0.5, 0.3, 0.75],
  }) },
  // Angus Young: plexi sem muito ganho, médios-agudos na cara, só a sujeira do amp no volume
  { name: 'Estilo Angus Young', make: () => preset('vintage', { gain: 0.5, bass: 0.45, mid: 0.65, treble: 0.65, master: 0.85 }, '4x12', {
    boost: { model: 'boostTape', p: [0.45, 0.55, 0.55] },
    reverb: [0.2, 0.45, 0.1, 1],
  }) },
  // James Hetfield: lead californiano com médios cavados, grave cheio e gate firme
  { name: 'Estilo James Hetfield', make: () => preset('mark', { gain: 0.65, bass: 0.6, mid: 0.3, treble: 0.6, presence: 0.6 }, '4x12', {
    gate: [0.55, 0.15],
  }) },
  // Dimebag Darrell: muito ganho, médios bem cavados, grave e agudo altos, gate cortando seco
  { name: 'Estilo Dimebag Darrell', make: () => preset('metal', { gain: 0.65, bass: 0.65, mid: 0.2, treble: 0.65, presence: 0.65 }, '4x12', {
    gate: [0.6, 0.1],
    overdrive: { model: 'odGreen', p: [0, 0.6, 0.85] },
  }) },
  // Zakk Wylde: britânico dos anos 80 empurrado por overdrive amarelo (assimétrico), harmônicos artificiais na cara
  { name: 'Estilo Zakk Wylde', make: () => preset('brit80', { gain: 0.75, bass: 0.55, mid: 0.65, treble: 0.6, master: 0.6 }, '4x12', {
    gate: [0.5, 0.2],
    overdrive: { model: 'odYellow', p: [0.2, 0.55, 0.85] },
  }) },
  // Kirk Hammett: lead californiano com wah aberto para os solos e eco
  { name: 'Estilo Kirk Hammett', make: () => preset('mark', { gain: 0.7, bass: 0.55, mid: 0.45, treble: 0.6 }, '4x12', {
    gate: [0.5, 0.2],
    wah: [0.55, 0.5, 0.55, 0, 0],
    delay: [0.38, 0.25, 0.18, 0.1, 1, 0, 0, 0],
  }) },
  // The Edge: classe A quebrando de leve, eco digital estéreo em colcheia pontuada no andamento e placa
  { name: 'Estilo The Edge', make: () => preset('classA', { gain: 0.4, bass: 0.45, mid: 0.5, treble: 0.65 }, '2x12', {
    delay: [0.625, 0.45, 0.45, 0.1, 1, 1, 0, 1],
    reverb: [0.45, 0.55, 0.25, 0.25],
  }) },
  // Tom Morello: britânico com master, ganho médio, seco e com gate
  { name: 'Estilo Tom Morello', make: () => preset('brit80', { gain: 0.55, bass: 0.55, mid: 0.6, treble: 0.55, master: 0.6 }, '4x12', {
    gate: [0.5, 0.15],
  }) },
  // Kurt Cobain: amp limpo com distorção laranja na frente e chorus profundo
  { name: 'Estilo Kurt Cobain', make: () => preset('clean', { gain: 0.3, bass: 0.55, mid: 0.45, treble: 0.55 }, '4x12', {
    gate: [0.4, 0.25],
    distortion: { model: 'distOrange', p: [0.65, 0.5, 0.55] },
    chorus: [0.3, 0.55, 0.45, 3, 0],
  }) },
  // John Frusciante: plexi quebrando de leve, funk sujo e aberto, sala
  { name: 'Estilo John Frusciante', make: () => preset('vintage', { gain: 0.45, bass: 0.5, mid: 0.6, treble: 0.6, master: 0.7 }, '4x12v', {
    reverb: [0.3, 0.5, 0.15, 1],
  }) },
  // Mark Knopfler: combo americano limpo, compressão, agudo brilhante e placa
  { name: 'Estilo Mark Knopfler', make: () => preset('deluxe', { gain: 0.3, bass: 0.45, mid: 0.5, treble: 0.65 }, '1x12', {
    comp: [0.55, 0.5],
    reverb: [0.4, 0.5, 0.25, 0.25],
  }) },
  { name: 'Baixo', make: () => preset('bass', { gain: 0.25, bass: 0.55 }, '8x10b', { comp: [0.5, 0.5] }) },
  { name: 'Baixo Rock', make: () => preset('bass', { gain: 0.35, bass: 0.55, mid: 0.55 }, '4x10b', {
    comp: [0.5, 0.5],
    bassdrive: { model: 'bdDi', p: [0.45, 0.65, 0.55, 0.55, 0.5] },
  }) },
  { name: 'Baixo Moderno', make: () => preset('bass', { gain: 0.3, bass: 0.6, mid: 0.45, treble: 0.55 }, '8x10b', {
    gate: [0.35, 0.3],
    comp: [0.55, 0.5],
    bassdrive: { model: 'bdModern', p: [0.65, 0.55, 0.6, 0.6, 0.5] },
  }) },
  // baixo de rock clássico: cabeçote de palco empurrado, caixa 8x10 e compressor segurando
  { name: 'Baixo Rock Clássico', make: () => preset('svt', { gain: 0.5, bass: 0.6, mid: 0.4, treble: 0.5, master: 0.6 }, '8x10b', { comp: [0.5, 0.5] }) },
  // slap: transistorizado com agudos abertos, compressor firme e caixa 4x10 com tweeter
  { name: 'Baixo Slap', make: () => preset('gk', { gain: 0.3, bass: 0.6, mid: 0.35, treble: 0.7, presence: 0.6 }, '4x10t', { comp: [0.65, 0.5] }) },
  // baixo de soul anos 60: combo valvulado pequeno, agudo fechado e caixa de 15"
  { name: 'Baixo Soul Anos 60', make: () => preset('b15', { gain: 0.35, bass: 0.6, mid: 0.55, treble: 0.35 }, '1x15b') },
  // baixo hi-fi: limpo e definido, caixa com tweeter e compressor leve
  { name: 'Baixo Hi-Fi', make: () => preset('hifi', { gain: 0.3, bass: 0.55, mid: 0.5, treble: 0.55 }, '4x10t', { comp: [0.45, 0.5] }) },
  // baixo stoner: valvulado britânico sujo, médios gordos e caixa 8x10
  { name: 'Baixo Stoner', make: () => preset('bassBrit', { gain: 0.6, bass: 0.6, mid: 0.6, treble: 0.45, master: 0.6 }, '8x10b') },
  // baixo metal: canal de drive moderno, gate firme e caixa 4x10 com tweeter
  { name: 'Baixo Metal', make: () => preset('bassDrive', { gain: 0.55, bass: 0.6, mid: 0.45, treble: 0.6 }, '4x10t', { gate: [0.5, 0.2] }) },
  // baixo fusion: transistorizado dos anos 70, médios na frente, compressor leve e um pouco de chorus
  { name: 'Baixo Fusion', make: () => preset('bass70s', { gain: 0.35, bass: 0.5, mid: 0.65, treble: 0.45 }, '1x15b', { comp: [0.45, 0.5], chorus: [0.25, 0.3, 0.35, 0, 1] }) },
  // baixo reggae: grave redondo e gordo, agudo fechado e caixa 2x15
  { name: 'Baixo Reggae', make: () => preset('bass', { gain: 0.25, bass: 0.7, mid: 0.45, treble: 0.3 }, '2x15b', { comp: [0.4, 0.5] }) },
  { name: 'Baixo Funk', make: () => preset('bass', { gain: 0.2, bass: 0.5, treble: 0.6 }, '4x10b', {
    comp: [0.6, 0.5],
    envfilter: [0.55, 0.3, 0.65, 0.85, 0, 0],
  }) },
  { name: 'Baixo Fuzz', make: () => preset('bass', { gain: 0.3 }, '8x10b', { bassdrive: { model: 'bdFuzz', p: [0.7, 0.5, 0.45, 0.5] } }) },
  { name: 'Baixo Synth', make: () => preset('bass', { gain: 0.2, bass: 0.55 }, '8x10b', {
    octave: [0.4, 0.8, 0.3],
    envfilter: [0.6, 0.25, 0.75, 1, 0, 0],
  }) },
  // synth anos 80: o pedal de synth em dente de serra com o filtro abrindo na nota, um pouco do baixo limpo por baixo
  { name: 'Baixo Synth Anos 80', make: () => preset('hifi', { gain: 0.3, bass: 0.55, mid: 0.5, treble: 0.5 }, '4x10t', {
    comp: [0.5, 0.5],
    bassSynth: [0.25, 0.6, 0.6, 0.7, 0.25, 0],
  }) },
  // baixo de palco moderno: pré com contorno, médios em 800 Hz e compressor
  { name: 'Baixo Pré Moderno', make: () => preset('gk', { gain: 0.3, bass: 0.55, mid: 0.45, treble: 0.55 }, '4x10t', {
    comp: [0.55, 0.5],
    bassPre: [0.6, 0.55, 0.6, 0.6, 0.5, 1],
  }) },
  // jazz: combo vintage com agudo fechado, compressor leve e um pouco de sala
  { name: 'Baixo Jazz', make: () => preset('b15', { gain: 0.25, bass: 0.55, mid: 0.5, treble: 0.3 }, '1x15b', { comp: [0.35, 0.5], reverb: [0.3, 0.35, 0.15, 0] }) },
  // punk: britânico com médios na cara e o drive valvulado
  { name: 'Baixo Punk', make: () => preset('bassBrit', { gain: 0.5, bass: 0.55, mid: 0.65, treble: 0.6 }, '4x10b', { bassdrive: { model: 'bdTube', p: [0.5, 0.6, 0.55, 0.5] } }) },
  // funk com wah: auto-wah no tipo Baixo, compressor firme e caixa com tweeter
  { name: 'Baixo Wah Funk', make: () => preset('gk', { gain: 0.3, bass: 0.55, mid: 0.5, treble: 0.6 }, '4x10t', { comp: [0.6, 0.8], wah: [0.3, 0.6, 0.5, 1, 4] }) },
  // psicodélico: fuzz com o limpo por baixo e o pulso do univibe
  { name: 'Baixo Psicodélico', make: () => preset('bass', { gain: 0.3 }, '8x10b', { bassdrive: { model: 'bdFuzz', p: [0.6, 0.5, 0.5, 0.5] }, univibe: [0.3, 0.65, 0.5] }) },
  // dub: grave enorme na 2x15, agudo fechado, eco e sala
  { name: 'Baixo Dub', make: () => preset('bass', { gain: 0.2, bass: 0.7, mid: 0.4, treble: 0.25 }, '2x15b', {
    comp: [0.45, 0.5],
    delay: [0.45, 0.45, 0.25, 0, 0, 0, 0, 0],
    reverb: [0.5, 0.3, 0.2, 0],
  }) },
  // djent: drive moderno apertado, pré com contorno e gate firme
  { name: 'Baixo Djent', make: () => preset('bassDrive', { gain: 0.5, bass: 0.6, mid: 0.45, treble: 0.6 }, '4x10t', {
    gate: [0.55, 0.15],
    bassdrive: { model: 'bdModern', p: [0.55, 0.55, 0.5, 0.6, 0.5] },
    bassPre: [0.55, 0.5, 0.5, 0.6, 0.5, 1],
  }) },
  // ambiente: limpo hi-fi com chorus, eco longo e muita sala, para notas longas e acordes
  { name: 'Baixo Ambiente', make: () => preset('hifi', { gain: 0.25, bass: 0.5, mid: 0.5, treble: 0.55 }, '4x10b', {
    chorus: [0.2, 0.4, 0.4, 0, 1],
    delay: [0.55, 0.45, 0.3, 0, 0, 0, 0, 0],
    reverb: [0.7, 0.4, 0.4, 0],
  }) },
  // gospel: limpo e definido com o rotary lento, como o baixo dobrando o órgão
  { name: 'Baixo Gospel', make: () => preset('hifi', { gain: 0.3, bass: 0.55, mid: 0.55, treble: 0.5 }, '4x10t', { comp: [0.5, 0.5], rotary: [0.1, 0.5, 0.5, 0.5] }) },
], (x) => `rigPreset.${x.name}`, ['name']);

// ---------- Impulse responses das caixas (geradas: filtros aplicados a um impulso) ----------

function biquad(x: Float32Array, type: 'lowpass' | 'highpass' | 'peaking', f: number, sr: number, q = Math.SQRT1_2, db = 0) {
  const w = (2 * Math.PI * Math.min(f, sr * 0.45)) / sr;
  const cos = Math.cos(w), alpha = Math.sin(w) / (2 * q), A = 10 ** (db / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lowpass') [b0, b1, b2, a0, a1, a2] = [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
  else if (type === 'highpass') [b0, b1, b2, a0, a1, a2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
  else [b0, b1, b2, a0, a1, a2] = [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    x[i] = y;
  }
}

const irCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();

export function cabIR(ctx: BaseAudioContext, id: string, mic: MicChoice = DEFAULT_MIC): AudioBuffer | null {
  const spec = CABS.find((c) => c.id === id);
  if (!spec) return null;
  let cache = irCache.get(ctx);
  if (!cache) irCache.set(ctx, (cache = new Map()));
  const ck = `${id}|${micTag(mic)}`;
  const hit = cache.get(ck);
  if (hit) return hit;

  const m = MICS.find((x) => x.id === mic.mic) ?? MICS[0];
  // posição: no centro do cone o som é mais brilhante e com mais presença; na borda, mais escuro e encorpado
  // (no meio, 0,5, não muda nada)
  const c = 0.5 - mic.pos;
  // distância: encostado, o efeito de proximidade engorda o grave; afastando, o grave afina, o agudo amacia e
  // entram as reflexões do chão e da sala (em "perto", 0,25, não muda nada)
  const near = Math.max(0, DEFAULT_MIC.dist - mic.dist) / DEFAULT_MIC.dist; // 0..1
  const far = Math.max(0, mic.dist - DEFAULT_MIC.dist) / (1 - DEFAULT_MIC.dist); // 0..1
  const lp = spec.lp * m.lpMul * 2 ** (c * 0.8) * 2 ** (-far * 0.35);
  const peaks: [number, number, number][] = [
    ...spec.peaks, ...m.peaks, [3500, c * 8, 1.2], [300, -c * 3, 0.9],
    [120, near * 4 * m.prox - far * 3, 0.7],
  ];
  // reflexões: o chão (a primeira, forte) e as paredes, chegando mais tarde quanto mais longe está o mic
  const floorMs = 1.2 + far * 3.5;
  const room: [number, number][] = far
    ? [[floorMs, 0.3 * far], [floorMs * 2.3, 0.18 * far], [floorMs * 3.7, -0.12 * far], [floorMs * 6.1, 0.09 * far], [floorMs * 9.3, 0.06 * far]]
    : [];

  const sr = ctx.sampleRate;
  const len = Math.floor(sr * 0.08);
  const d = new Float32Array(len);
  d[0] = 1;
  for (const [ms, g] of [...spec.taps, ...room]) d[Math.round((ms / 1000) * sr)] += g;
  biquad(d, 'highpass', spec.hp, sr);
  for (const [f, db, q] of peaks) if (db) biquad(d, 'peaking', f, sr, q, db);
  for (let i = 0; i < spec.lpOrder; i++) biquad(d, 'lowpass', lp, sr, 0.6);
  for (let i = Math.floor(len * 0.6); i < len; i++) d[i] *= (len - i) / (len * 0.4); // fim suave
  const buf = ctx.createBuffer(1, len, sr);
  buf.getChannelData(0).set(d);
  cache.set(ck, buf);
  return buf;
}

/** O ConvolverNode exige o IR na mesma taxa do contexto (a exportação roda a 44,1 kHz). */
function fitRate(ctx: BaseAudioContext, b: AudioBuffer): AudioBuffer {
  if (b.sampleRate === ctx.sampleRate) return b;
  const ratio = b.sampleRate / ctx.sampleRate;
  const len = Math.max(1, Math.floor(b.length / ratio));
  const out = ctx.createBuffer(b.numberOfChannels, len, ctx.sampleRate);
  for (let c = 0; c < b.numberOfChannels; c++) {
    const src = b.getChannelData(c), dst = out.getChannelData(c);
    for (let i = 0; i < len; i++) {
      const x = i * ratio, j = Math.floor(x), f = x - j;
      dst[i] = src[j] * (1 - f) + (src[j + 1] ?? 0) * f;
    }
  }
  return out;
}

// ---------- Blocos de áudio ----------

const curves = new Map<Curve, Float32Array<ArrayBuffer>>();
function curve(kind: Curve) {
  let c = curves.get(kind);
  if (!c) curves.set(kind, (c = sampleCurve(curveFn(kind), 4096)));
  return c;
}

/** Um efeito: caminho processado de `in` até `out`; `set` recebe os botões (0..1). */
interface Fx {
  in: AudioNode;
  out: AudioNode;
  set(p: number[]): void;
  oscs?: AudioScheduledSourceNode[];
  /** recebe o andamento da música (BPM) antes do set; só os pedais que sincronizam usam */
  tempo?(bpm: number): void;
  /** recebe o modelo escolhido antes do set; só os pedais com modelos usam */
  model?(id: string | undefined): void;
  /** recebe o tom da música antes do set; só o harmonizador usa */
  musicKey?(k: MusicKey | undefined): void;
}

type Put = (param: AudioParam, v: number) => void;

function filter(ctx: BaseAudioContext, type: BiquadFilterType, f: number, q = Math.SQRT1_2, db = 0) {
  const n = ctx.createBiquadFilter();
  n.type = type;
  n.frequency.value = f;
  n.Q.value = q;
  n.gain.value = db;
  return n;
}

/**
 * Atraso que o oversampling 4x do WaveShaperNode do Chromium introduz (medido: 192 amostras, em qualquer taxa).
 * Onde um caminho com saturação é somado a um caminho limpo, o limpo é atrasado o mesmo tanto para os dois
 * chegarem juntos (senão a soma vira um filtro pente que o circuito real não tem).
 */
const OS4_LATENCY = 192;
function alignDelay(ctx: BaseAudioContext) {
  const d = ctx.createDelay(0.05);
  d.delayTime.value = OS4_LATENCY / ctx.sampleRate;
  return d;
}

function shaper(ctx: BaseAudioContext, kind: Curve) {
  const s = ctx.createWaveShaper();
  s.curve = curve(kind);
  s.oversample = '4x';
  return s;
}

function lfo(ctx: BaseAudioContext) {
  const o = ctx.createOscillator();
  const depth = ctx.createGain();
  o.connect(depth);
  o.start(0);
  return { o, depth };
}


function drivePedal(ctx: BaseAudioContext, put: Put, hp: number, range: number, kind: Curve, toneA: number, toneB: number, outScale: number): Fx {
  const h = filter(ctx, 'highpass', hp);
  const pre = ctx.createGain();
  const sh = shaper(ctx, kind);
  const dc = filter(ctx, 'highpass', 25);
  const tone = filter(ctx, 'lowpass', 3000);
  const out = ctx.createGain();
  h.connect(pre).connect(sh).connect(dc).connect(tone).connect(out);
  return {
    in: h,
    out,
    set: ([drive, t, level]) => {
      put(pre.gain, 1 + drive * range);
      put(tone.frequency, expMap(t, toneA, toneB));
      put(out.gain, outScale * level * 2);
    },
  };
}

/**
 * Noise gate com nós nativos (funciona igual ao vivo e na exportação):
 * sinal → ganho (põe o limiar em ~0,4) → retificador |x| → passa-baixas (envelope) → curva de abertura.
 * A abertura segue por dois caminhos: um rápido (ataque, ~3,5 ms medido em simulação) e um lento (release). A soma, limitada
 * em 1, se comporta como o maior dos dois: abre na hora da palhetada e fecha devagar quando a nota morre.
 */
function noiseGate(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain();
  const vca = ctx.createGain();
  vca.gain.value = 0;
  const pre = ctx.createGain();
  const rect = ctx.createWaveShaper();
  rect.curve = gateCurve('rect');
  const env = filter(ctx, 'lowpass', 150);
  const open = ctx.createWaveShaper();
  open.curve = gateCurve('open');
  const fast = filter(ctx, 'lowpass', 1 / (2 * Math.PI * 0.001));
  const rel = filter(ctx, 'lowpass', 5);
  const sum = ctx.createGain();
  const clamp = ctx.createWaveShaper();
  clamp.curve = gateCurve('clamp');
  // piso (Expansor): ganho = piso + (1 - piso) × abertura
  const span = ctx.createGain();
  const floor = ctx.createConstantSource();
  floor.offset.value = 0;
  floor.start(0);
  inp.connect(vca);
  inp.connect(pre).connect(rect).connect(env).connect(open);
  open.connect(fast).connect(sum);
  open.connect(rel).connect(sum);
  sum.connect(clamp).connect(span).connect(vca.gain);
  floor.connect(vca.gain);
  return {
    in: inp,
    out: vca,
    oscs: [floor],
    set: (p) => {
      // números de cada tipo em gateSettings (rt/pedalMath.ts); no Clássico: limiar de -80 a -30 dB, release de 20 a 400 ms
      const s = gateSettings(p);
      put(pre.gain, s.pre);
      put(rel.frequency, 1 / (2 * Math.PI * s.release));
      put(env.frequency, s.env);
      put(span.gain, 1 - s.floor);
      put(floor.offset, s.floor);
    },
  };
}

const gateCurves = new Map<string, Float32Array<ArrayBuffer>>();
function gateCurve(kind: GateCurve) {
  let c = gateCurves.get(kind);
  if (!c) gateCurves.set(kind, (c = sampleCurve(gateCurveFn(kind), 2048)));
  return c;
}

/** Passa-altas de 1ª ordem (um capacitor + um resistor): gira bem menos a fase que o biquad de 2ª ordem. */
function highpass1(ctx: BaseAudioContext, fc: number) {
  const k = Math.tan((Math.PI * fc) / ctx.sampleRate);
  return ctx.createIIRFilter([1 / (1 + k), -1 / (1 + k)], [1, (k - 1) / (1 + k)]);
}

/**
 * Overdrive com os diodos na realimentação do amplificador operacional (estilo TS808 / SD-1):
 * a saída é o sinal limpo + a parte clipada. Antes de clipar, um passa-altas em ~720 Hz tira os graves
 * só do caminho sujo, o que dá o "calombo" de médios e deixa o grave limpo e firme.
 */
function feedbackDrive(
  ctx: BaseAudioContext,
  put: Put,
  o: { min: number; range: number; curve: Curve; bassCut: number; hump: [number, number]; toneA: number; toneB: number; out: number },
): Fx {
  const inp = ctx.createGain();
  const sum = ctx.createGain();
  const hp = highpass1(ctx, 720);
  const pre = ctx.createGain();
  const sh = shaper(ctx, o.curve);
  const clipLevel = ctx.createGain();
  clipLevel.gain.value = 0.5; // os diodos limitam a parte suja a ~0,5 do sinal cheio
  inp.connect(alignDelay(ctx)).connect(sum); // caminho limpo (alinhado com o atraso da clipagem)
  inp.connect(hp).connect(pre).connect(sh).connect(clipLevel).connect(sum);
  const dc = filter(ctx, 'highpass', 30);
  const bass = filter(ctx, 'lowshelf', 250, 0.7, -o.bassCut); // grave enxuto na saída
  const hump = filter(ctx, 'peaking', o.hump[0], 0.7, o.hump[1]);
  const tone = filter(ctx, 'lowpass', 3000, 0.6);
  const out = ctx.createGain();
  sum.connect(dc).connect(bass).connect(hump).connect(tone).connect(out);
  return {
    in: inp,
    out,
    set: ([drive, t, level]) => {
      put(pre.gain, o.min + drive * o.range);
      put(tone.frequency, expMap(t, o.toneA, o.toneB));
      put(out.gain, o.out * level * 2);
    },
  };
}

/**
 * Overdrive transparente (estilo Klon Centaur): o botão de ganho é duplo, baixa o caminho limpo
 * (banda cheia, graves intactos) enquanto sobe o caminho sujo (diodos de germânio, bem macios).
 * Com pouco ganho funciona quase como um boost limpo.
 */
function transparentDrive(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain();
  const clean = ctx.createGain();
  const hp = highpass1(ctx, 250);
  const pre = ctx.createGain();
  const sh = shaper(ctx, 'germ');
  const lp = filter(ctx, 'lowpass', 6500);
  const dirty = ctx.createGain();
  const sum = ctx.createGain();
  inp.connect(alignDelay(ctx)).connect(clean).connect(sum); // alinhado com o atraso da clipagem
  inp.connect(hp).connect(pre).connect(sh).connect(lp).connect(dirty).connect(sum);
  const mid = filter(ctx, 'peaking', 1000, 0.8, 0.5);
  const treble = filter(ctx, 'highshelf', 1500);
  const dc = filter(ctx, 'highpass', 30);
  const out = ctx.createGain();
  sum.connect(mid).connect(treble).connect(dc).connect(out);
  return {
    in: inp,
    out,
    set: ([gain, tr, level]) => {
      put(clean.gain, 1 - gain * 0.5);
      put(pre.gain, 1 + gain * 50);
      put(dirty.gain, 0.1 + gain * 0.35);
      put(treble.gain, (tr - 0.5) * 20);
      put(out.gain, 0.5 * level * 2);
    },
  };
}

/** Estado de um pedal no rack (convertendo o que foi salvo em formatos antigos). */
export function pedalOf(rig: AmpRig, d: PedalDef): PedalState {
  if (d.models) return rig.pedals[d.id] ?? fromSeparate(rig, d);
  // o Ensemble foi um pedal separado ([Velocidade, Profund., Brilho, Mix, Mono/Estéreo]) antes de virar modo do
  // Chorus. Só converte um Chorus salvo antes da chave de modo (menos de 6 valores): mexer no Chorus grava os 6,
  // então desligá-lo depois não traz o ensemble antigo de volta.
  const ens = rig.pedals.ensemble, cho = rig.pedals.chorus;
  if (d.id === 'chorus' && ens?.on && !cho?.on && (cho?.p.length ?? 0) < 6) {
    const e = ens.p;
    return { on: true, p: [e[0] ?? 0.4, e[1] ?? 0.6, e[3] ?? 0.5, (e[2] ?? 0.45) < 0.5 ? 0 : 1, e[4] ?? 1, 1] };
  }
  const st = rig.pedals[d.id] ?? { on: false, p: pedalDefaults(d) };
  // Mod. do delay desligado (como o som antigo); Velocidade do rotary no meio (as velocidades de antes)
  if (d.id === 'delay') return { ...st, p: insertKnob(st.p, d, 0) };
  // (o Rotary antigo tinha 3 botões e a chave Lento/Rápido: 4 valores; depois veio o menu Tipo no fim)
  if (d.id === 'rotary') return { ...st, p: insertKnob(st.p, d, 0.5, 4) };
  return st;
}

/**
 * Projetos de antes dos pedais com modelos tinham um pedal separado por circuito (e, bem antes, um
 * overdrive genérico 'od', que virou o Verde). O pedal novo fica ligado se algum deles estava, no
 * circuito do primeiro ligado (na ordem dos modelos); os ajustes de todos ficam guardados.
 */
function fromSeparate(rig: AmpRig, d: PedalDef): PedalState {
  const models = d.models!;
  const old = (id: string) => rig.pedals[id] ?? (id === 'odGreen' ? rig.pedals.od : undefined);
  const saved: Record<string, number[]> = {};
  for (const m of models) {
    const o = old(m.id);
    if (o) saved[m.id] = o.p;
  }
  const active = models.find((m) => old(m.id)?.on) ?? models.find((m) => old(m.id)) ?? models[0];
  return { on: models.some((m) => old(m.id)?.on), model: active.id, p: saved[active.id] ?? pedalDefaults(d, active.id), saved };
}

/**
 * Pedal salvo antes de ganhar o 4º botão (o Mod. do delay, a Velocidade do rotary): eram 3 botões e as chaves,
 * então tem menos valores que o pedal hoje. Insere `value` na 4ª posição (as chaves andam uma casa) e completa
 * o resto com os padrões. O resultado sempre tem todos os valores, então nunca é convertido de novo.
 */
function insertKnob(p: number[], d: PedalDef, value: number, oldMax = pedalDefaults(d).length - 1): number[] {
  const full = pedalDefaults(d);
  // `oldMax`: quantos valores o formato antigo tinha no máximo (padrão: um a menos que hoje)
  if (p.length > oldMax) return p;
  const fixed = [...p.slice(0, 3), value, ...p.slice(3)];
  return full.map((v, i) => fixed[i] ?? v);
}

// ---------- Chorus ----------

/**
 * LFO com fase própria: onda de um ciclo (senoide ou quase-triangular) deslocada de `phase` (0..1).
 * Osciladores com a mesma frequência, ligados no mesmo instante, ficam travados com essa defasagem.
 */
function phasedWave(ctx: BaseAudioContext, phase: number, triangle: boolean) {
  const harmonics = lfoHarmonics(triangle);
  const real = new Float32Array(harmonics.length + 1), imag = new Float32Array(harmonics.length + 1);
  harmonics.forEach((a, i) => {
    const k = i + 1, ph = 2 * Math.PI * phase * k;
    real[k] = a * Math.sin(ph);
    imag[k] = a * Math.cos(ph);
  });
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

/**
 * Chorus de três vozes: cada voz é um atraso curto (base diferente para não se alinharem) varrido por um
 * LFO defasado 120° dos outros, então a soma não "pulsa" junto como num chorus de uma voz. Estéreo:
 * uma voz em cada lado e uma no centro, o som direto no meio (o efeito abre sem perder o centro).
 * O Tipo (CHORUS_KINDS em rt/pedalMath.ts) escolhe a forma do LFO, os atrasos, a profundidade e o corte das vozes:
 * Analógico: LFO triangular e vozes escuras (filtro como o dos chips BBD); Digital: LFO senoidal e o agudo inteiro.
 */
function chorusPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), wet = ctx.createGain();
  inp.connect(out); // direto
  wet.connect(out);
  const bases = [0.0072, 0.0094, 0.0118]; // bases diferentes: as vozes nunca se alinham
  const pans = [-1, 1, 0];
  // as duas redes (LFO triangular e senoidal) existem juntas; o tipo escolhe qual soa e ajusta atrasos e corte
  const nets = [true, false].map((analog) => {
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(wet);
    const voices = bases.map((base, k) => {
      const d = ctx.createDelay(0.05);
      d.delayTime.value = base;
      const o = ctx.createOscillator();
      o.setPeriodicWave(phasedWave(ctx, k / 3, analog));
      const depth = ctx.createGain();
      o.connect(depth).connect(d.delayTime);
      o.start(0);
      const tone = filter(ctx, 'lowpass', analog ? 5500 : 16000, 0.6); // analógico: escuro como o BBD
      const pan = ctx.createStereoPanner();
      inp.connect(d).connect(tone).connect(pan).connect(g);
      return { o, depth, pan, d, tone };
    });
    return { g, voices };
  });
  return {
    in: inp,
    out,
    oscs: nets.flatMap((n) => n.voices.map((v) => v.o)),
    set: ([rate, depth, mix, kind, side]) => {
      const ck = chorusKind(kind);
      const stereo = (side ?? 1) >= 0.5;
      const f = expMap(rate ?? 0.3, 0.08, 6) * ck.rate;
      const amt = (0.0004 + (depth ?? 0.5) * 0.0035) * ck.depth;
      nets.forEach((n, i) => {
        put(n.g.gain, (i === 0) === ck.tri ? 0.5 : 0);
        n.voices.forEach((v, k) => {
          put(v.o.frequency, f);
          put(v.depth.gain, amt);
          put(v.d.delayTime, ck.bases[k]);
          put(v.tone.frequency, ck.tone);
          put(v.pan.pan, stereo ? pans[k] : 0);
        });
      });
      put(wet.gain, mix ?? 0.5);
      put(out.gain, 1 / (1 + (mix ?? 0.5) * 0.6));
    },
  };
}

// ---------- Ensemble ----------

/**
 * O pedal de Chorus com nós (o ChorusPedal de rt/post.ts): o chorus comum e o ensemble lado a lado, a 3ª chave
 * troca qual soa (com a suavização do `put`, sem estalo). Os dois têm o direto, e os ganhos somam 1.
 */
function chorusWithEnsemble(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain();
  const fxs = [chorusPedal(ctx, put), ensemblePedal(ctx, put)].map((fx, i) => {
    const g = ctx.createGain();
    g.gain.value = i === 0 ? 1 : 0;
    inp.connect(fx.in);
    fx.out.connect(g).connect(out);
    return { fx, g };
  });
  return {
    in: inp,
    out,
    oscs: fxs.flatMap((x) => x.fx.oscs ?? []),
    set: (p) => {
      const ensemble = (p[5] ?? 0) >= 0.5;
      fxs.forEach((x, i) => {
        x.fx.set(p);
        put(x.g.gain, (i === 1) === ensemble ? 1 : 0);
      });
    },
  };
}

/** Modo Ensemble do Chorus (o Ensemble de rt/post.ts com nós): cada voz tem um LFO lento e um rápido somados no atraso. */
function ensemblePedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), wet = ctx.createGain(), net = ctx.createGain();
  net.gain.value = ENSEMBLE.net;
  inp.connect(out); // direto
  net.connect(wet).connect(out);
  const pans = [-1, 1, 0];
  const voices = ENSEMBLE.bases.map((base, k) => {
    const d = ctx.createDelay(0.05);
    d.delayTime.value = base;
    const lfos = [0, 1].map(() => {
      const o = ctx.createOscillator();
      o.setPeriodicWave(phasedWave(ctx, k / 3, false));
      const depth = ctx.createGain();
      o.connect(depth).connect(d.delayTime);
      o.start(0);
      return { o, depth };
    });
    const tone = filter(ctx, 'lowpass', 7000, 0.6);
    const pan = ctx.createStereoPanner();
    inp.connect(d).connect(tone).connect(pan).connect(net);
    return { lfos, tone, pan };
  });
  return {
    in: inp,
    out,
    oscs: voices.flatMap((v) => v.lfos.map((l) => l.o)),
    set: (p) => {
      const s = ensembleSettings(p);
      voices.forEach((v, k) => {
        const [slow, fast] = v.lfos;
        put(slow.o.frequency, s.slow);
        put(fast.o.frequency, s.fast);
        put(slow.depth.gain, s.slowAmt);
        put(fast.depth.gain, s.fastAmt);
        put(v.tone.frequency, s.tone);
        put(v.pan.pan, s.stereo ? pans[k] : 0);
      });
      put(wet.gain, s.wet);
      put(out.gain, s.out);
    },
  };
}

// ---------- Rotary ----------

/**
 * Rotary (caixa Leslie): pré com leve saturação valvulada → divisor em 800 Hz → corneta (agudos) e tambor
 * (graves). Cada rotor gira: o som se aproxima e se afasta do microfone (efeito Doppler = atraso varrido)
 * e fica mais alto quando aponta para ele (modulação de volume, 90° adiantada em relação ao Doppler).
 * Dois microfones, um de cada lado, captam o rotor em fases diferentes: o estéreo "gira".
 * Trocar Lento/Rápido não pula de velocidade: a corneta acelera em ~1 s e o tambor em ~4 s.
 */
/** Velocidade do rotary vinda da automação: número (≥ 0,5 = rápido) parado no cursor; 'scheduled' = a automação agenda as trocas. */
export type SpeedOverride = number | 'scheduled' | undefined;

interface RotaryFx extends Fx {
  override(v: SpeedOverride): void;
  /** agenda a velocidade: começa indo para `startFast` em `at` e troca em cada instante de `changes` (com a inércia de cada rotor) */
  schedule(startFast: boolean, at: number, changes: { time: number; fast: boolean }[]): void;
  /** congela as rampas onde estão (ao parar a música) */
  hold(now: number): void;
}

function rotaryPedal(ctx: BaseAudioContext, put: Put): RotaryFx {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  inp.connect(dry).connect(out);
  const drive = ctx.createGain();
  const sat = shaper(ctx, 'soft');
  const satOut = ctx.createGain();
  inp.connect(drive).connect(sat).connect(satOut);
  const merge = ctx.createChannelMerger(2);
  merge.connect(wet).connect(out);
  const oscs: OscillatorNode[] = [];
  const rotors = (Object.keys(ROTORS) as (keyof typeof ROTORS)[]).map((name) => {
    const r = ROTORS[name];
    const x1 = filter(ctx, r.xover, 800), x2 = filter(ctx, r.xover, 800); // 24 dB/oitava
    const level = ctx.createGain();
    satOut.connect(x1).connect(x2).connect(level);
    // a corneta não reproduz o agudo extremo
    const hornLp = name === 'horn' ? filter(ctx, 'lowpass', 6500) : null;
    const src: AudioNode = hornLp ? level.connect(hornLp) : level;
    const mod: { dep: GainNode; vca: GainNode; amG: GainNode }[] = [];
    const rotorOscs: OscillatorNode[] = [];
    const osc = (phase: number) => {
      const o = ctx.createOscillator();
      o.setPeriodicWave(phasedWave(ctx, phase, false));
      o.frequency.value = r.slow;
      o.start(0);
      oscs.push(o);
      rotorOscs.push(o);
      return o;
    };
    [0, 1].forEach((side) => {
      const ph = side * r.mics;
      // Doppler: atraso varrido
      const d = ctx.createDelay(0.01);
      d.delayTime.value = 0.002;
      const dep = ctx.createGain();
      dep.gain.value = r.doppler;
      osc(ph).connect(dep).connect(d.delayTime);
      // volume: 1 - am/2 ± am/2, adiantado 90°
      const vca = ctx.createGain();
      vca.gain.value = 1 - r.am / 2;
      const amG = ctx.createGain();
      amG.gain.value = r.am / 2;
      osc(ph + 0.25).connect(amG).connect(vca.gain);
      src.connect(d).connect(vca).connect(merge, 0, side);
      mod.push({ dep, vca, amG });
    });
    return { name, r, level, oscs: rotorOscs, x: [x1, x2], hornLp, mod };
  });
  /** tipo de caixa em uso (ROTARY_KINDS) */
  let kind = ROTARY_KINDS[0];
  const spec = (name: keyof typeof ROTORS) => kind[name];
  /** última velocidade pedida (null = ainda não ajustada; undefined = a automação mexeu, não se sabe) */
  let fast: boolean | null | undefined = null;
  let over: SpeedOverride;
  let last: number[] = [];
  /** multiplicador do botão Velocidade (1 = as velocidades de uma caixa de verdade) */
  let mult = 1;
  /** leva os rotores para a velocidade com a inércia de cada um, a partir de `t` */
  const rampTo = (want: boolean, t: number) => {
    for (const rt of rotors) {
      const s = spec(rt.name);
      const f = (want ? s.fast : s.slow) * mult;
      // todos os osciladores do rotor recebem a mesma curva: continuam travados nas fases deles
      for (const o of rt.oscs) o.frequency.setTargetAtTime(f, t, s.tau);
    }
  };
  const fx: RotaryFx = {
    in: inp,
    out,
    oscs,
    override: (v) => {
      over = v;
      fx.set(last);
    },
    schedule: (startFast, at, changes) => {
      for (const o of oscs) o.frequency.cancelScheduledValues(at);
      rampTo(startFast, at);
      for (const c of changes) rampTo(c.fast, c.time);
      fast = undefined;
    },
    hold: (now) => {
      for (const o of oscs) {
        if (o.frequency.cancelAndHoldAtTime) o.frequency.cancelAndHoldAtTime(now);
        else o.frequency.cancelScheduledValues(now);
      }
      fast = undefined;
    },
    set: (p) => {
      last = p;
      const [drv, bal, mix, speed, knob, type] = p;
      const nextKind = rotaryKind(type);
      const kindChanged = nextKind !== kind;
      kind = nextKind;
      for (const rt of rotors) {
        const s = spec(rt.name);
        for (const x of rt.x) put(x.frequency, s.xf);
        if (rt.hornLp) put(rt.hornLp.frequency, kind.hornLp);
        for (const m of rt.mod) {
          put(m.dep.gain, s.doppler);
          put(m.vca.gain, 1 - s.am / 2);
          put(m.amG.gain, s.am / 2);
        }
      }
      // a curva soft amplifica ~2,5x os sinais baixos: a saída compensa, então o Drive muda o caráter e não o volume
      const dg = 0.4 + (drv ?? 0.2) * 6;
      put(drive.gain, dg);
      put(satOut.gain, 1 / (dg * 2.5));
      const b = bal ?? 0.5;
      for (const rt of rotors) put(rt.level.gain, spec(rt.name).gain * (rt.name === 'horn' ? Math.min(1, 2 * b) : Math.min(1, 2 * (1 - b))));
      const m = mix ?? 1;
      put(dry.gain, 1 - m);
      put(wet.gain, m * 0.9);
      // automação tocando: as trocas já estão agendadas (mexer aqui brigaria com elas)
      const nextMult = rotarySpeed(speed ?? 0.5);
      const multChanged = nextMult !== mult;
      mult = nextMult;
      if (over === 'scheduled') return;
      const want = (typeof over === 'number' ? over : knob ?? 0) >= 0.5;
      // mudou a chave, o botão Velocidade ou o tipo: os rotores vão para a nova velocidade com a inércia deles
      if (want === fast && !multChanged && !kindChanged) return;
      const first = fast === null;
      fast = want;
      if (first) {
        for (const rt of rotors) for (const o of rt.oscs) o.frequency.value = (want ? spec(rt.name).fast : spec(rt.name).slow) * mult;
        return;
      }
      const now = ctx.currentTime;
      for (const o of oscs) {
        o.frequency.cancelScheduledValues(now);
        o.frequency.setValueAtTime(o.frequency.value, now);
      }
      rampTo(want, now);
    },
  };
  return fx;
}

// ---------- Compressor ----------

/**
 * Compressor de pedal com quatro botões e dois caracteres:
 * - Sustain: limiar e razão juntos (mais sustain = comprime mais cedo e mais forte);
 * - Ataque: de 1 a 40 ms; devagar, o começo da nota passa antes da compressão (palhetada com "estalo");
 * - Blend: compressão paralela, mistura o som limpo de volta (dinâmica natural + sustain);
 * - Nível: volume de saída; no meio, uma palhetada sai no mesmo volume que entrou (compensação automática).
 * Pedal (estilo Dyna Comp): razão alta, joelho curto, recuperação rápida e agudo arredondado.
 * Estúdio: razão baixa, joelho largo, recuperação mais lenta, sem mexer no timbre.
 */
function compPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  const c = ctx.createDynamicsCompressor();
  const tone = filter(ctx, 'lowpass', 20000, 0.5);
  // o compressor do navegador atrasa o sinal (pré-atraso de 6 ms): o limpo do Blend é atrasado igual, senão
  // a soma dos dois vira um filtro pente
  const align = ctx.createDelay(0.05);
  align.delayTime.value = Math.floor(0.006 * ctx.sampleRate) / ctx.sampleRate;
  inp.connect(align).connect(dry).connect(out);
  inp.connect(c).connect(tone).connect(wet).connect(out);
  return {
    in: inp,
    out: out,
    set: ([sus, lvl, att, blend, mode]) => {
      const { threshold, ratio, knee, attack, release, tone: toneHz } = compSettings(sus ?? 0.5, att ?? 0.35, mode);
      put(c.threshold, threshold);
      put(c.ratio, ratio);
      put(c.knee, knee);
      put(c.attack, attack);
      put(c.release, release);
      put(tone.frequency, toneHz);
      // compensação: o quanto uma palhetada no nível de referência é reduzida. O compressor do Web Audio já
      // aplica sozinho um ganho de ~60% da redução de um sinal em 0 dBFS; aqui entra só a diferença.
      const slope = 1 - 1 / ratio;
      const reduction = Math.max(0, (COMP_REF - threshold) * slope);
      const builtIn = 0.6 * -threshold * slope;
      const b = blend ?? 0.85;
      put(wet.gain, b * 10 ** ((reduction - builtIn) / 20));
      put(dry.gain, 1 - b);
      put(out.gain, (lvl ?? 0.5) * 2);
    },
  };
}

// ---------- Phaser ----------

/** Phaser do AudioWorklet 'mm-phaser' (ver master.worklet.ts): direto + sinal defasado = os vales que andam. */
/**
 * Univibe (AudioWorklet 'mm-univibe', ver master.worklet.ts) com o pré do circuito original: um pouco de
 * ganho e saturação suave na entrada. Sem os worklets carregados, só passa o som (com o volume).
 */
function univibePedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  const pre = ctx.createGain();
  pre.gain.value = 1.4;
  const sat = shaper(ctx, 'tape');
  inp.connect(pre).connect(sat);
  sat.connect(dry).connect(out);
  const node = workletsReady(ctx)
    ? new AudioWorkletNode(ctx, 'mm-univibe', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
    : null;
  if (node) sat.connect(node).connect(wet).connect(out);
  return {
    in: inp,
    out,
    set: ([rate, depth, vol, kind]) => {
      const k = univibeKind(kind);
      if (node) {
        put(node.parameters.get('rate')!, expMap(rate ?? 0.35, 0.4, 12));
        put(node.parameters.get('depth')!, depth ?? 0.65);
        node.parameters.get('kind')!.value = kind ?? 0;
      }
      // chorus e vibrato juntos: o defasado na frente (a afinação balança) e um pouco do direto somado
      // (vales mais rasos que no chorus puro: o redemoinho fica por baixo); sem worklet: só o direto
      put(dry.gain, node ? k.dry : 1);
      put(wet.gain, k.wet);
      put(out.gain, (((vol ?? 0.5) * 2) / 1.4) * 1.1 * k.gain);
    },
  };
}

function phaserPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), wet = ctx.createGain();
  const node = new AudioWorkletNode(ctx, 'mm-phaser', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2] });
  inp.connect(out);
  inp.connect(node).connect(wet).connect(out);
  const param = (name: string) => node.parameters.get(name)!;
  return {
    in: inp,
    out,
    set: ([rate, depth, amt, fb, stages, side]) => {
      put(param('rate'), expMap(rate ?? 0.25, 0.05, 8));
      put(param('depth'), depth ?? 0.6);
      const feedback = (fb ?? 0.3) * 0.85;
      put(param('feedback'), feedback);
      const pk = phaserKind(stages);
      // estágios e faixa mudam de uma vez (o número de estágios não pode passar por valores intermediários)
      param('stages').value = pk.stages;
      param('fmin').value = pk.fMin;
      param('span').value = pk.span;
      param('stereo').value = (side ?? 1) >= 0.5 ? 1 : 0;
      const m = amt ?? 0.6;
      put(wet.gain, m * (1 - feedback * 0.7)); // a ressonância sobe o volume do defasado: compensa
      put(out.gain, 1 / (1 + m * 0.5));
    },
  };
}

// ---------- Tremolo ----------

const tremCurves = new Map<string, Float32Array<ArrayBuffer>>();
/** Curva que deforma a onda do LFO: passo 0 = sem mudança, passo 20 = quase quadrada (corte seco); `opto`: pulso óptico. */
function tremCurve(step: number, opto = false) {
  const key = `${step}|${opto}`;
  let c = tremCurves.get(key);
  if (!c) {
    c = sampleCurve(tremCurveFn(step, opto), 1024);
    tremCurves.set(key, c);
  }
  return c;
}

/** Onda da rampa do Tremolo (mesmos harmônicos de tremRampTable em rt/pedalMath.ts): `dir` 1 = descendo, -1 = subindo. */
function tremRampWave(ctx: BaseAudioContext, dir: number) {
  const real = new Float32Array(TREM_RAMP_HARMONICS + 1), imag = new Float32Array(TREM_RAMP_HARMONICS + 1);
  for (let k = 1; k <= TREM_RAMP_HARMONICS; k++) imag[k] = dir / k;
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

/**
 * Tremolo: um LFO (senoide deformada pela Forma) mexe no volume. Clássico: o sinal inteiro. Harmônico:
 * o sinal é dividido em 650 Hz e graves e agudos recebem o LFO com fases opostas (um sobe quando o
 * outro desce). Estéreo: o lado direito recebe o LFO invertido, o som passeia entre os lados.
 * Cada "VCA" tem a sua polaridade (+1/-1), então trocar o modo só ajusta ganhos, sem religar nada.
 */
function tremoloPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), merge = ctx.createChannelMerger(2);
  const o = ctx.createOscillator();
  o.start(0);
  const shape = ctx.createWaveShaper();
  shape.curve = tremCurve(3);
  const depth = ctx.createGain();
  o.connect(shape).connect(depth);
  const classic = ctx.createGain(), harm = ctx.createGain();
  inp.connect(classic);
  inp.connect(harm);
  // agudos = sinal - graves (complementares: somados dão o sinal original, sem vale em 650 Hz)
  const lp = filter(ctx, 'lowpass', 650), hp = ctx.createGain(), neg = ctx.createGain();
  neg.gain.value = -1;
  harm.connect(lp);
  harm.connect(hp);
  lp.connect(neg).connect(hp);
  // VCAs: [fonte, canal, banda] → polaridade definida no set
  const vcas = ([
    [classic, 0, 'all'], [classic, 1, 'all'],
    [lp, 0, 'low'], [lp, 1, 'low'],
    [hp, 0, 'high'], [hp, 1, 'high'],
  ] as const).map(([src, ch, band]) => {
    const vca = ctx.createGain();
    const pol = ctx.createGain();
    depth.connect(pol).connect(vca.gain);
    src.connect(vca).connect(merge, 0, ch);
    return { vca, pol, ch, band };
  });
  let step = 3, opto = false, ramp = 0;
  return {
    in: inp,
    out: merge,
    oscs: [o],
    set: ([rate, dep, form, mode, side]) => {
      const tk = tremKind(mode);
      const harmonic = tk.harmonic;
      const stereo = (side ?? 0) >= 0.5;
      const d = dep ?? 0.5;
      put(o.frequency, 1 + (rate ?? 0.4) * 11);
      if (tk.ramp !== ramp) {
        ramp = tk.ramp;
        if (ramp) o.setPeriodicWave(tremRampWave(ctx, ramp));
        else o.type = 'sine';
      }
      const st = Math.round((form ?? 0.15) * 20);
      if (st !== step || tk.opto !== opto) {
        step = st;
        opto = tk.opto;
        shape.curve = tremCurve(st, opto);
      }
      put(depth.gain, d / 2);
      put(classic.gain, harmonic ? 0 : 1);
      put(harm.gain, harmonic ? 1 : 0);
      for (const v of vcas) {
        put(v.vca.gain, 1 - d / 2);
        // agudos ao contrário dos graves; no estéreo, o lado direito ao contrário do esquerdo
        const sign = (v.band === 'high' ? -1 : 1) * (stereo && v.ch === 1 ? -1 : 1);
        put(v.pol.gain, sign);
      }
    },
  };
}

// ---------- Mais distorções ----------

/** Distorção Preta (estilo RAT): op-amp com ganho até ~400x, diodos de silício, filtro passa-baixas na saída. */
function blackDist(ctx: BaseAudioContext, put: Put): Fx {
  const hp = highpass1(ctx, 60);
  const emph = filter(ctx, 'peaking', 1000, 0.6, 3); // o op-amp perde agudos com ganho alto: médios na frente
  const pre = ctx.createGain();
  const sh = shaper(ctx, 'diode');
  const dc = filter(ctx, 'highpass', 30);
  const flt = filter(ctx, 'lowpass', 3000, 0.5);
  const out = ctx.createGain();
  hp.connect(emph).connect(pre).connect(sh).connect(dc).connect(flt).connect(out);
  return {
    in: hp,
    out,
    set: ([dist, f, vol]) => {
      put(pre.gain, 2 + dist ** 2 * 400);
      put(flt.frequency, expMap(1 - f, 600, 14000)); // Filtro para a direita = mais escuro
      put(out.gain, 0.3 * vol * 2);
    },
  };
}

/** Distorção Britânica (estilo amp num pedal): dois estágios assimétricos, como pré-amp valvulado, com médios. */
function britDist(ctx: BaseAudioContext, put: Put): Fx {
  const hp = highpass1(ctx, 90);
  const g1 = ctx.createGain();
  const s1 = shaper(ctx, 'asym');
  const between = filter(ctx, 'lowpass', 5500);
  const g2 = ctx.createGain();
  const s2 = shaper(ctx, 'soft');
  const dc = filter(ctx, 'highpass', 30);
  const mid = filter(ctx, 'peaking', 750, 0.8, 4);
  const tone = filter(ctx, 'highshelf', 2200);
  const cut = filter(ctx, 'lowpass', 7000);
  const out = ctx.createGain();
  hp.connect(g1).connect(s1).connect(between).connect(g2).connect(s2).connect(dc).connect(mid).connect(tone).connect(cut).connect(out);
  return {
    in: hp,
    out,
    set: ([gain, t, level]) => {
      put(g1.gain, 1.5 + gain * 12);
      put(g2.gain, 1 + gain * 6);
      put(tone.gain, (t - 0.5) * 18);
      put(out.gain, 0.32 * level * 2);
    },
  };
}

/** Distorção Metal (estilo MT-2): dois estágios duros em cascata e EQ ativo (grave forte, médios e agudos ajustáveis). */
function metalDist(ctx: BaseAudioContext, put: Put): Fx {
  const hp = highpass1(ctx, 100); // aperta o grave antes de distorcer: palm mute definido
  const g1 = ctx.createGain();
  const s1 = shaper(ctx, 'hard');
  const between = filter(ctx, 'lowpass', 6000);
  const g2 = ctx.createGain();
  const s2 = shaper(ctx, 'diode');
  const dc = filter(ctx, 'highpass', 30);
  const low = filter(ctx, 'lowshelf', 120, 0.7, 6);
  const mid = filter(ctx, 'peaking', 800, 0.9);
  const high = filter(ctx, 'highshelf', 3000);
  const fizz = filter(ctx, 'lowpass', 8000, 0.7); // corta o chiado de cima
  const out = ctx.createGain();
  hp.connect(g1).connect(s1).connect(between).connect(g2).connect(s2).connect(dc).connect(low).connect(mid).connect(high).connect(fizz).connect(out);
  return {
    in: hp,
    out,
    set: ([drive, m, h, level]) => {
      put(g1.gain, 5 + drive * 40);
      put(g2.gain, 2 + drive * 10);
      put(mid.gain, (m - 0.5) * 30); // -15 dB (cavado) a +15 dB
      put(high.gain, (h - 0.5) * 24);
      put(out.gain, 0.22 * (level ?? 0.5) * 2);
    },
  };
}

/**
 * Fuzz Muff (estilo Big Muff): dois estágios de clipagem com passa-baixas entre eles (o sustain longo e
 * liso) e o controle de tom clássico, que mistura um passa-baixas e um passa-altas: no meio os dois
 * se somam com um vale nos médios (~1 kHz).
 */
function muffFuzz(ctx: BaseAudioContext, put: Put): Fx {
  const hp = highpass1(ctx, 80);
  const g1 = ctx.createGain();
  const s1 = shaper(ctx, 'soft');
  const f1 = filter(ctx, 'lowpass', 3500);
  const g2 = ctx.createGain();
  const s2 = shaper(ctx, 'soft');
  const dc = filter(ctx, 'highpass', 30);
  const lp = filter(ctx, 'lowpass', 700, 0.5), hpT = filter(ctx, 'highpass', 1400, 0.5);
  const lg = ctx.createGain(), hg = ctx.createGain();
  const out = ctx.createGain();
  hp.connect(g1).connect(s1).connect(f1).connect(g2).connect(s2).connect(dc);
  dc.connect(lp).connect(lg).connect(out);
  dc.connect(hpT).connect(hg).connect(out);
  return {
    in: hp,
    out,
    set: ([sus, t, vol]) => {
      put(g1.gain, 3 + sus * 30);
      put(g2.gain, 2 + sus * 12);
      put(lg.gain, 1 - t);
      put(hg.gain, t * 1.3);
      put(out.gain, 0.45 * vol * 2);
    },
  };
}

/**
 * Fuzz Germânio (estilo Fuzz Face): um estágio assimétrico de germânio, ganho moderado e quase sem filtro
 * na entrada, então a dinâmica da palhetada aparece: tocando leve o som limpa.
 */
function germFuzz(ctx: BaseAudioContext, put: Put): Fx {
  const hp = highpass1(ctx, 40);
  const pre = ctx.createGain();
  const sh = shaper(ctx, 'germAsym');
  const dc = filter(ctx, 'highpass', 30);
  const warm = filter(ctx, 'lowpass', 4500, 0.6);
  const out = ctx.createGain();
  hp.connect(pre).connect(sh).connect(dc).connect(warm).connect(out);
  return {
    in: hp,
    out,
    set: ([fuzz, vol]) => {
      put(pre.gain, 1 + fuzz * 60);
      put(out.gain, 0.35 * vol * 2);
    },
  };
}

// ---------- Reverb: respostas ao impulso de mola e de sala ----------

/**
 * Mola: o som vai e volta numa mola de aço. A cada ida e volta ele passa por uma cascata de filtros
 * passa-tudo, que atrasam mais os graves que os agudos (dispersão): é isso que produz o "boing" metálico.
 * Duas molas de comprimentos diferentes por canal, como nos tanques reais de 2 e 3 molas.
 */
function springIR(sr: number, seconds: number): Float32Array[] {
  const len = Math.ceil(sr * (seconds + 0.2));
  const springs = [
    { T: 0.0333, a: 0.62 },
    { T: 0.0417, a: 0.58 },
    { T: 0.0291, a: 0.66 },
  ];
  const chans = [[0, 1], [1, 2]].map((ids) => {
    const out = new Float32Array(len);
    for (const id of ids) {
      const { T, a } = springs[id];
      const g = 10 ** ((-3 * T) / seconds); // queda por ida e volta para chegar a -60 dB em `seconds`
      const S = Math.round(0.05 * sr);
      const chirp = new Float32Array(S);
      chirp[0] = 1;
      let amp = 1;
      for (let k = 0; ; k++) {
        // mais um trecho de mola: 24 passa-tudo de 1ª ordem em série
        for (let st = 0; st < 24; st++) {
          let x1 = 0, y1 = 0;
          for (let n = 0; n < S; n++) {
            const x = chirp[n];
            const y = -a * x + x1 + a * y1;
            x1 = x; y1 = y; chirp[n] = y;
          }
        }
        const off = Math.round((0.004 + k * T) * sr);
        if (off >= len || amp < 1e-3) break;
        const sign = k % 2 ? -1 : 1; // a reflexão na ponta da mola inverte a fase
        for (let n = 0; n < S && off + n < len; n++) out[off + n] += sign * amp * chirp[n];
        amp *= g;
      }
    }
    biquad(out, 'highpass', 220, sr);
    biquad(out, 'peaking', 1600, sr, 1.2, 4); // o "brilho" característico do tanque
    biquad(out, 'lowpass', 5200, sr);
    return out;
  });
  return chans;
}

/** Sala (sem mola): reflexões iniciais + cauda de ruído que escurece com o tempo, independente em cada canal. */
function hallIR(sr: number, seconds: number): Float32Array[] {
  const len = Math.ceil(sr * seconds);
  const pre = Math.round(0.014 * sr);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  return [0, 1].map((c) => {
    const bright = new Float32Array(len), dark = new Float32Array(len);
    for (let n = pre; n < len; n++) {
      const t = (n - pre) / sr;
      bright[n] = rnd() * Math.exp((-6.9 * t) / (seconds * 0.45));
      dark[n] = rnd() * Math.exp((-6.9 * t) / seconds);
    }
    biquad(dark, 'lowpass', 2200, sr);
    const out = new Float32Array(len);
    for (let n = 0; n < len; n++) out[n] = 0.6 * bright[n] + dark[n];
    // reflexões iniciais (paredes próximas), diferentes em cada canal
    for (const [ms, g] of c ? [[11, 0.5], [19, -0.35], [31, 0.28], [47, -0.2]] : [[9, 0.55], [23, -0.3], [37, 0.25], [53, 0.18]]) {
      out[Math.round(((pre / sr) + ms / 1000) * sr)] += g * 3;
    }
    biquad(out, 'highpass', 120, sr);
    return out;
  });
}

/** Ruído pseudoaleatório reprodutível (as IRs saem sempre iguais). */
function noiseGen(seed: number) {
  let x = seed;
  return () => ((x = (x * 16807) % 2147483647) / 2147483647) * 2 - 1;
}

/**
 * Placa: uma chapa de aço vibrando. Sem reflexões iniciais (não há paredes), densidade altíssima desde o
 * começo e cauda brilhante que escurece pouco. Canais independentes = estéreo largo.
 */
function plateIR(sr: number, seconds: number): Float32Array[] {
  const len = Math.ceil(sr * seconds);
  const rnd = noiseGen(11);
  return [0, 1].map(() => {
    const bright = new Float32Array(len), body = new Float32Array(len);
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      const attack = 1 - Math.exp(-t / 0.002);
      bright[n] = rnd() * attack * Math.exp((-6.9 * t) / (seconds * 0.8));
      body[n] = rnd() * attack * Math.exp((-6.9 * t) / seconds);
    }
    biquad(body, 'lowpass', 4500, sr);
    const out = new Float32Array(len);
    for (let n = 0; n < len; n++) out[n] = 0.7 * bright[n] + body[n];
    biquad(out, 'highpass', 180, sr);
    biquad(out, 'lowpass', 11000, sr);
    return out;
  });
}

/**
 * Hall (sala de concerto): pré-atraso de ~25 ms, reflexões iniciais esparsas das paredes, cauda que
 * cresce devagar (~40 ms) e escurece com o tempo (o ar e as paredes absorvem os agudos antes dos graves).
 */
function concertIR(sr: number, seconds: number): Float32Array[] {
  const len = Math.ceil(sr * (seconds + 0.05));
  const pre = Math.round(0.025 * sr);
  const rnd = noiseGen(29);
  return [0, 1].map((c) => {
    const hi = new Float32Array(len), mid = new Float32Array(len), lo = new Float32Array(len);
    for (let n = pre; n < len; n++) {
      const t = (n - pre) / sr;
      const build = 1 - Math.exp(-t / 0.04);
      hi[n] = rnd() * build * Math.exp((-6.9 * t) / (seconds * 0.35));
      mid[n] = rnd() * build * Math.exp((-6.9 * t) / (seconds * 0.7));
      lo[n] = rnd() * build * Math.exp((-6.9 * t) / seconds);
    }
    biquad(mid, 'lowpass', 3500, sr);
    biquad(lo, 'lowpass', 900, sr);
    const out = new Float32Array(len);
    for (let n = 0; n < len; n++) out[n] = 0.45 * hi[n] + 0.8 * mid[n] + lo[n];
    const er = c
      ? [[12, 0.45], [21, -0.32], [34, 0.3], [49, -0.22], [63, 0.2], [81, -0.15]]
      : [[10, 0.5], [24, -0.3], [31, 0.28], [52, -0.24], [70, 0.18], [77, -0.14]];
    for (const [ms, g] of er) out[pre + Math.round((ms / 1000) * sr)] += g * 4;
    biquad(out, 'highpass', 90, sr);
    return out;
  });
}

/**
 * Câmara de eco (a sala de azulejos dos estúdios dos anos 50/60, com um alto-falante e um microfone): reflexões
 * densas logo de cara, cauda lisa e o som centrado nos médios (o falante e as paredes duras cortam grave e agudo).
 */
function chamberIR(sr: number, seconds: number): Float32Array[] {
  const len = Math.ceil(sr * (seconds + 0.02));
  const pre = Math.round(0.008 * sr);
  const rnd = noiseGen(41);
  return [0, 1].map((c) => {
    const out = new Float32Array(len);
    for (let n = pre; n < len; n++) {
      const t = (n - pre) / sr;
      out[n] = rnd() * (1 - Math.exp(-t / 0.006)) * Math.exp((-6.9 * t) / seconds);
    }
    const er = c ? [[5, 0.5], [9, -0.4], [14, 0.35], [19, -0.3], [26, 0.22]] : [[4, 0.55], [8, -0.38], [12, 0.33], [17, -0.28], [23, 0.24]];
    for (const [ms, g] of er) out[pre + Math.round((ms / 1000) * sr)] += g * 3;
    biquad(out, 'highpass', 250, sr);
    biquad(out, 'peaking', 1200, sr, 0.8, 4);
    biquad(out, 'lowpass', 6000, sr);
    return out;
  });
}

/**
 * Gated (anos 80): uma sala grande e brilhante cortada por um noise gate. A cauda fica cheia e parada até o
 * fim (`seconds` é o tempo do gate, não o decaimento) e some de uma vez, com 15 ms de fechamento.
 */
function gatedIR(sr: number, seconds: number): Float32Array[] {
  const fall = Math.round(0.015 * sr);
  const len = Math.ceil(sr * seconds) + fall;
  const rnd = noiseGen(53);
  return [0, 1].map(() => {
    const out = new Float32Array(len);
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      const gate = n < len - fall ? 1 : (len - n) / fall;
      // sobe rápido e cai pouco (o gate corta antes da sala decair)
      out[n] = rnd() * (1 - Math.exp(-t / 0.004)) * Math.exp(-t / (seconds * 2.5)) * gate;
    }
    biquad(out, 'highpass', 200, sr);
    biquad(out, 'peaking', 3000, sr, 0.9, 3);
    biquad(out, 'lowpass', 10000, sr);
    return out;
  });
}

/**
 * Catedral: pré-atraso longo (60 ms), poucas reflexões grandes e distantes, cauda que cresce bem devagar e fica
 * escura (pedra e muito ar absorvendo os agudos). Muito longa: boa para notas soltas e ambientes.
 */
function cathedralIR(sr: number, seconds: number): Float32Array[] {
  const len = Math.ceil(sr * (seconds + 0.1));
  const pre = Math.round(0.06 * sr);
  const rnd = noiseGen(67);
  return [0, 1].map((c) => {
    const mid = new Float32Array(len), lo = new Float32Array(len);
    for (let n = pre; n < len; n++) {
      const t = (n - pre) / sr;
      const build = 1 - Math.exp(-t / 0.12);
      mid[n] = rnd() * build * Math.exp((-6.9 * t) / (seconds * 0.5));
      lo[n] = rnd() * build * Math.exp((-6.9 * t) / seconds);
    }
    biquad(mid, 'lowpass', 2500, sr);
    biquad(lo, 'lowpass', 700, sr);
    const out = new Float32Array(len);
    for (let n = 0; n < len; n++) out[n] = 0.7 * mid[n] + lo[n];
    const er = c ? [[28, 0.4], [61, -0.3], [97, 0.25], [140, -0.18]] : [[22, 0.42], [55, -0.32], [104, 0.24], [151, -0.17]];
    for (const [ms, g] of er) out[pre + Math.round((ms / 1000) * sr)] += g * 4;
    biquad(out, 'highpass', 70, sr);
    return out;
  });
}

/**
 * Ambiente: quase só as primeiras reflexões de uma sala pequena e uma cauda curtinha. Não soa como "reverb",
 * só tira o som seco e o abre no estéreo (canais bem diferentes).
 */
function ambienceIR(sr: number, seconds: number): Float32Array[] {
  const len = Math.ceil(sr * (seconds + 0.02));
  const rnd = noiseGen(79);
  return [0, 1].map((c) => {
    const out = new Float32Array(len);
    for (let n = 0; n < len; n++) {
      const t = n / sr;
      out[n] = 0.35 * rnd() * (1 - Math.exp(-t / 0.003)) * Math.exp((-6.9 * t) / seconds);
    }
    const er = c
      ? [[3, 0.7], [7, -0.5], [11, 0.45], [16, -0.35], [22, 0.3], [29, -0.22], [37, 0.15]]
      : [[2, 0.75], [6, -0.48], [9, 0.42], [14, -0.38], [19, 0.28], [25, -0.24], [33, 0.17]];
    for (const [ms, g] of er) out[Math.round((ms / 1000) * sr)] += g * 2;
    biquad(out, 'highpass', 150, sr);
    biquad(out, 'lowpass', 9000, sr);
    return out;
  });
}

const reverbCache = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
/** IR do reverb (em cache): `type` = tipo; `step` = tempo quantizado (0..15) para não recalcular a cada movimento. */
export function reverbIR(ctx: BaseAudioContext, type: ReverbType, step: number): AudioBuffer {
  let cache = reverbCache.get(ctx);
  if (!cache) reverbCache.set(ctx, (cache = new Map()));
  const key = `${type}|${step}`;
  let buf = cache.get(key);
  if (!buf) {
    const spec = REVERB_TYPES.find((r) => r.id === type)!;
    const seconds = spec.min + (step / 15) * (spec.max - spec.min);
    const sr = ctx.sampleRate;
    const chans =
      type === 'spring' ? springIR(sr, seconds)
      : type === 'plate' ? plateIR(sr, seconds)
      : type === 'room' ? hallIR(sr, seconds)
      : type === 'chamber' ? chamberIR(sr, seconds)
      : type === 'gated' ? gatedIR(sr, seconds)
      : type === 'cathedral' ? cathedralIR(sr, seconds)
      : type === 'ambience' ? ambienceIR(sr, seconds)
      : concertIR(sr, seconds); // hall e shimmer (o shimmer soma a oitava acima no laço, ver reverbPedal)
    buf = ctx.createBuffer(2, chans[0].length, ctx.sampleRate);
    chans.forEach((d, c) => buf!.getChannelData(c).set(d));
    cache.set(key, buf);
  }
  return buf;
}

/**
 * Pedal de reverb: troca de IR (tipo/tempo) com crossfade entre dois convolvers, sem estalo.
 * Shimmer: a cauda do hall passa por um pitch shifter (+1 oitava) e volta para a entrada do reverb;
 * cada volta sobe mais uma oitava e vai sumindo, o "brilho" etéreo dos pads de ambiente. O laço tem
 * filtros e um limitador suave, então não dispara mesmo com tempo longo.
 */
function reverbPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), wet = ctx.createGain();
  const hp = filter(ctx, 'highpass', 120);
  const sum = ctx.createGain(); // saída somada dos convolvers
  const tone = filter(ctx, 'lowpass', 5000);
  inp.connect(out); // sinal seco
  inp.connect(hp);
  sum.connect(tone).connect(wet).connect(out);
  // laço do shimmer: reverb → oitava acima → filtros → limitador suave → atraso curto → entrada do reverb
  const shift = pitchPedal(ctx, put);
  shift.set([1, 0.5, 1]); // +12 semitons, só o som transposto
  const loop = ctx.createGain();
  loop.gain.value = 0;
  const loopDelay = ctx.createDelay(0.2);
  loopDelay.delayTime.value = 0.08;
  sum.connect(shift.in);
  shift.out
    .connect(filter(ctx, 'highpass', 400))
    .connect(filter(ctx, 'lowpass', 7000))
    .connect(loop)
    .connect(shaper(ctx, 'tape')) // limitador suave com ganho 1 nos sinais baixos (não aumenta o laço)
    .connect(loopDelay)
    .connect(hp);
  let cur: { conv: ConvolverNode; g: GainNode } | null = null;
  let key = '';
  return {
    in: inp,
    out,
    oscs: shift.oscs,
    set: ([time, t, mix, kind]) => {
      put(tone.frequency, expMap(t, 1500, 9000));
      put(wet.gain, mix * 1.2);
      const type = REVERB_TYPES[reverbType(kind ?? 0)].id;
      put(loop.gain, type === 'shimmer' ? 0.32 : 0);
      const step = reverbStep(time);
      const k = `${type}|${step}`;
      if (k === key) return;
      key = k;
      const conv = ctx.createConvolver();
      conv.buffer = reverbIR(ctx, type, step);
      const g = ctx.createGain();
      hp.connect(conv).connect(g).connect(sum);
      const old = cur;
      cur = { conv, g };
      if (!old) return;
      const now = ctx.currentTime;
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(1, now + 0.08);
      old.g.gain.setValueAtTime(1, now);
      old.g.gain.linearRampToValueAtTime(0, now + 0.08);
      setTimeout(() => { old.conv.disconnect(); old.g.disconnect(); }, 200);
    },
  };
}

// ---------- Delay: fita ou digital, mono ou estéreo (ping-pong) ----------

interface DelayNet {
  input: GainNode;
  output: GainNode;
  oscs: OscillatorNode[];
  /** `seconds` = tempo do eco; `mod` (0..1) = quanto as repetições ondulam */
  set(seconds: number, rep: number, mod: number, put: Put): void;
}

/**
 * Uma rede de delay. Fita: repetições cada vez mais escuras e finas, saturação da fita no laço e
 * variação de velocidade (wow lento + flutter rápido). Digital: repetições limpas e iguais.
 * Estéreo: ping-pong, a 1ª repetição na esquerda, a seguinte na direita e assim por diante.
 */
function delayNet(ctx: BaseAudioContext, kind: DelayKind, stereo: boolean): DelayNet {
  const tape = kind.sat, wow = kind.wow;
  const input = ctx.createGain(), output = ctx.createGain();
  const oscs: OscillatorNode[] = [];
  const line = () => {
    const d = ctx.createDelay(2.5);
    const hp = filter(ctx, 'highpass', kind.hp);
    const lp = filter(ctx, 'lowpass', kind.lp);
    const fb = ctx.createGain();
    let node: AudioNode = d.connect(hp).connect(lp);
    if (tape) node = node.connect(shaper(ctx, 'tape')); // a fita (e o BBD) satura e comprime as repetições
    return { d, out: node, fb };
  };
  const lines = stereo ? [line(), line()] : [line()];
  if (stereo) {
    const [L, R] = lines;
    const merge = ctx.createChannelMerger(2);
    input.connect(L.d);
    L.out.connect(merge, 0, 0);
    R.out.connect(merge, 0, 1);
    L.out.connect(L.fb).connect(R.d); // esquerda → direita
    R.out.connect(R.fb).connect(L.d); // direita → esquerda
    merge.connect(output);
  } else {
    const [M] = lines;
    input.connect(M.d);
    M.out.connect(M.fb).connect(M.d);
    M.out.connect(output);
  }
  // Mod.: um LFO lento (~0,7 Hz) faz as repetições ondularem como num chorus (o delay "analógico")
  const modOsc = ctx.createOscillator(), modDepth = ctx.createGain();
  modOsc.frequency.value = 0.7;
  modOsc.connect(modDepth);
  lines.forEach((l, i) => {
    if (i === 0) modDepth.connect(l.d.delayTime);
    else {
      // no estéreo o outro lado ondula ao contrário: as repetições se abrem
      const inv = ctx.createGain();
      inv.gain.value = -1;
      modDepth.connect(inv).connect(l.d.delayTime);
    }
  });
  modOsc.start(0);
  oscs.push(modOsc);
  // fita: wow (0,5 Hz) e flutter (6 Hz) mexem no tempo do delay → leve oscilação de afinação
  const wowDepth = ctx.createGain(), flutDepth = ctx.createGain();
  if (wow) {
    for (const [f, g] of [[0.5, wowDepth], [6.2, flutDepth]] as const) {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      o.connect(g);
      for (const l of lines) g.connect(l.d.delayTime);
      o.start(0);
      oscs.push(o);
    }
  }
  return {
    input, output, oscs,
    set: (t, rep, mod, put) => {
      put(modDepth.gain, mod * 0.0025); // até ±2,5 ms
      for (const l of lines) {
        put(l.d.delayTime, t);
        put(l.fb.gain, rep * kind.fb); // a saturação segura o laço, então dá para ir mais longe
      }
      if (wow) {
        put(wowDepth.gain, (0.0012 + t * 0.002) * wow);
        put(flutDepth.gain, 0.00015 * wow);
      }
    },
  };
}

/**
 * Delay reverso (AudioWorklet 'mm-reverse', ver master.worklet.ts). Na fita as repetições saem mais
 * escuras e saturadas; no estéreo, abertas (um lado um pouco atrasado). Sem os worklets carregados,
 * cai para o delay comum.
 */
function reverseNet(ctx: BaseAudioContext, tape: boolean, stereo: boolean): DelayNet {
  if (!workletsReady(ctx)) return delayNet(ctx, DELAY_KINDS[tape ? 0 : 1], stereo);
  const input = ctx.createGain(), output = ctx.createGain();
  const node = new AudioWorkletNode(ctx, 'mm-reverse', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  let tail: AudioNode = input.connect(node);
  if (tape) tail = tail.connect(filter(ctx, 'lowpass', 3200)).connect(shaper(ctx, 'tape'));
  if (stereo) {
    // abre o eco: esquerda direto, direita 12 ms depois
    const merge = ctx.createChannelMerger(2);
    const d = ctx.createDelay(0.05);
    d.delayTime.value = 0.012;
    tail.connect(merge, 0, 0);
    tail.connect(d).connect(merge, 0, 1);
    tail = merge;
  }
  tail.connect(output);
  return {
    input, output, oscs: [],
    set: (seconds, rep, _mod, put) => {
      put(node.parameters.get('time')!, Math.min(3, Math.max(0.15, seconds)));
      put(node.parameters.get('feedback')!, rep * 0.85);
    },
  };
}

/** Pedal de delay: troca de tipo/saída/sentido monta outra rede e faz crossfade com a anterior. */
function delayPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), wet = ctx.createGain();
  let bpm = 120;
  inp.connect(out); // sinal seco
  wet.connect(out);
  let cur: { net: DelayNet; g: GainNode } | null = null;
  let key = '';
  const fx: Fx = {
    in: inp,
    out,
    oscs: [],
    tempo: (b) => {
      bpm = b;
    },
    set: ([time, rep, mix, mod, kind, side, dir, sync]) => {
      put(wet.gain, mix);
      const dk = delayKind(kind);
      const stereo = (side ?? 0) >= 0.5;
      const reverse = (dir ?? 0) >= 0.5;
      // no reverso, os tipos que saturam usam a cor da fita
      const k = `${reverse ? dk.sat : dk.id}|${stereo}|${reverse}`;
      if (k !== key) {
        key = k;
        const net = reverse ? reverseNet(ctx, dk.sat, stereo) : delayNet(ctx, dk, stereo);
        const g = ctx.createGain();
        inp.connect(net.input);
        net.output.connect(g).connect(wet);
        const old = cur;
        cur = { net, g };
        fx.oscs = net.oscs;
        if (old) {
          // as repetições antigas morrem aos poucos enquanto as novas entram
          const now = ctx.currentTime;
          inp.disconnect(old.net.input);
          g.gain.setValueAtTime(0, now);
          g.gain.linearRampToValueAtTime(1, now + 0.05);
          old.g.gain.setTargetAtTime(0, now + 0.05, 0.25);
          setTimeout(() => {
            old.g.disconnect();
            old.net.output.disconnect();
            for (const o of old.net.oscs) o.stop();
          }, 2500);
        }
      }
      // sincronizado: a figura no andamento da música (no máximo 2,4 s, o limite da linha de atraso)
      const seconds = delaySeconds(time, (sync ?? 0) >= 0.5, reverse, bpm);
      cur!.net.set(seconds, rep, mod ?? 0, put);
    },
  };
  return fx;
}

// ---------- Pitch shifter ----------

const PITCH_WINDOW = 0.05; // s: janela de cada "grão" (latência ~25 ms; menor = mais metálico, maior = mais eco)
const rampCache = new WeakMap<BaseAudioContext, { saw: AudioBuffer; win: AudioBuffer }>();

/** Ciclo de dente de serra (0→1) e janela sin² (zero nas pontas), tocados em loop como moduladores. */
function pitchRamps(ctx: BaseAudioContext) {
  let r = rampCache.get(ctx);
  if (!r) {
    const n = 4096;
    const saw = ctx.createBuffer(1, n, ctx.sampleRate), win = ctx.createBuffer(1, n, ctx.sampleRate);
    const s = saw.getChannelData(0), w = win.getChannelData(0);
    for (let i = 0; i < n; i++) {
      s[i] = i / n;
      w[i] = Math.sin((Math.PI * i) / n) ** 2;
    }
    rampCache.set(ctx, (r = { saw, win }));
  }
  return r;
}

/**
 * Pitch shifter de linha de atraso (nós nativos: funciona ao vivo e na exportação). Duas vozes leem o
 * sinal com um atraso que cresce ou encolhe em rampa: atraso encolhendo = lê mais rápido = mais agudo.
 * Quando a rampa chega ao fim ela salta de volta; nesse instante a janela daquela voz está em zero e a
 * outra voz (meio ciclo defasada, janela no máximo) cobre o salto. sin² + cos² = 1: volume constante.
 */
/**
 * Pedal de pitch com o pitch shifter WSOLA do AudioWorklet 'mm-pitch' (emendas em fase, sem o tremido;
 * ver master.worklet.ts). Mesmos botões do pitch nativo abaixo, que fica para quando os worklets ainda
 * não carregaram e para o laço do shimmer do reverb.
 */
function pitchPedalHQ(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  const node = new AudioWorkletNode(ctx, 'mm-pitch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
  const tone = filter(ctx, 'lowpass', 9000); // arredonda o chiado que sobe junto na transposição para cima
  const g1 = ctx.createGain();
  inp.connect(dry).connect(out);
  inp.connect(node).connect(g1).connect(tone).connect(wet).connect(out);
  /** segunda voz (Espelho, Dobra, Com Oitava): criada só quando um desses tipos é escolhido */
  let voice2: { node: AudioWorkletNode; gain: GainNode } | null = null;
  return {
    in: inp,
    out,
    set: (p) => {
      const [, , mix] = p;
      const v = pitchVoices(p);
      put(node.parameters.get('ratio')!, v.r1);
      put(g1.gain, v.g1);
      if (v.g2 > 0 && !voice2) {
        const n2 = new AudioWorkletNode(ctx, 'mm-pitch', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
        const g2 = ctx.createGain();
        g2.gain.value = 0;
        inp.connect(n2).connect(g2).connect(tone);
        voice2 = { node: n2, gain: g2 };
      }
      if (voice2) {
        put(voice2.node.parameters.get('ratio')!, v.r2);
        put(voice2.gain.gain, v.g2);
      }
      const m = mix ?? 0.5;
      put(dry.gain, Math.min(1, 2 * (1 - m)));
      put(wet.gain, Math.min(1, 2 * m));
    },
  };
}

function pitchPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain();
  const tone = filter(ctx, 'lowpass', 7000); // o som transposto para cima fica áspero: arredonda
  inp.connect(dry).connect(out);
  tone.connect(wet).connect(out);
  const { saw, win } = pitchRamps(ctx);
  const base = ctx.createConstantSource();
  base.start(0);
  const loops: AudioBufferSourceNode[] = [];
  const depths: GainNode[] = [];
  const looped = (buf: AudioBuffer, offset: number) => {
    const s = ctx.createBufferSource();
    s.buffer = buf;
    s.loop = true;
    s.start(0, offset * buf.duration);
    loops.push(s);
    return s;
  };
  for (const phase of [0, 0.5]) {
    const d = ctx.createDelay(PITCH_WINDOW * 2 + 0.02);
    d.delayTime.value = 0;
    const depth = ctx.createGain();
    looped(saw, phase).connect(depth).connect(d.delayTime);
    base.connect(d.delayTime);
    depths.push(depth);
    const vca = ctx.createGain();
    vca.gain.value = 0;
    looped(win, phase).connect(vca.gain);
    inp.connect(d).connect(vca).connect(tone);
  }
  return {
    in: inp,
    out,
    oscs: [base, ...loops],
    set: (p) => {
      const [, , mix] = p;
      // (sem worklets: só a primeira voz dos tipos de duas vozes)
      const ratio = pitchVoices(p).r1;
      // velocidade da rampa: o atraso muda (1 - ratio) segundos por segundo
      const rate = (saw.duration * Math.abs(1 - ratio)) / PITCH_WINDOW;
      for (const s of loops) put(s.playbackRate, rate);
      // acima: atraso de W até 0 (encolhendo) · abaixo: de 0 até W (crescendo)
      const up = ratio > 1;
      put(base.offset, 0.002 + (up ? PITCH_WINDOW : 0));
      // sem transposição as rampas param: as duas vozes ficam no mesmo atraso (sem filtro de pente)
      const still = Math.abs(1 - ratio) < 1e-4;
      for (const g of depths) put(g.gain, still ? 0 : up ? -PITCH_WINDOW : PITCH_WINDOW);
      const m = mix ?? 0.5;
      put(dry.gain, Math.min(1, 2 * (1 - m)));
      put(wet.gain, Math.min(1, 2 * m));
    },
  };
}

// ---------- Wah ----------

/**
 * Wah: passa-banda ressonante que varre de ~350 Hz (pedal fechado, som "abafado") a ~2,4 kHz (aberto,
 * "quack"). No modo Auto um seguidor de envelope (retificador + passa-baixas, como no noise gate) soma
 * a força do sinal à frequência: a palhetada abre o filtro e ele fecha conforme a nota morre.
 */
/** Frequência do wah (Hz) para uma posição 0..1 do pedal; no modo Auto a posição é só o ponto de partida. */

/** Posição do wah vinda da automação: número = posição fixa (parado no cursor); 'scheduled' = a automação agenda a curva. */
export type WahOverride = number | 'scheduled' | undefined;

interface WahFx extends Fx {
  /** parâmetro (Hz) que a automação agenda e a conversão posição → Hz no modo atual */
  freq: AudioParam;
  toHz(pos: number): number;
  override(v: WahOverride): void;
}

function wahPedal(ctx: BaseAudioContext, put: Put): WahFx {
  const inp = ctx.createGain(), out = ctx.createGain(), wet = ctx.createGain(), dry = ctx.createGain();
  const bp = filter(ctx, 'bandpass', 800, 4);
  bp.frequency.value = 0; // a frequência vem toda das fontes abaixo (base + envelope)
  const base = ctx.createConstantSource();
  base.start(0);
  base.connect(bp.frequency);
  const rect = ctx.createWaveShaper();
  rect.curve = gateCurve('rect');
  const env = filter(ctx, 'lowpass', 9); // abre em ~20 ms e fecha devagar como a nota
  const amount = ctx.createGain();
  inp.connect(rect).connect(env).connect(amount).connect(bp.frequency);
  inp.connect(bp).connect(wet).connect(out);
  inp.connect(dry).connect(out); // um pouco do sinal direto mantém o corpo da nota
  let last: number[] = [];
  let over: WahOverride;
  let autoMode = false;
  let kind: number | undefined;
  const fx: WahFx = {
    in: inp,
    out,
    oscs: [base],
    freq: base.offset,
    toHz: (pos) => wahFreq(pos, autoMode, kind),
    override: (v) => {
      over = v;
      fx.set(last);
    },
    set: (p) => {
      last = p;
      const s = wahSettings(p);
      autoMode = s.auto;
      kind = p[4];
      // automação tocando: a curva agendada manda na frequência (um put aqui brigaria com ela)
      if (over !== 'scheduled') put(base.offset, typeof over === 'number' ? wahFreq(over, s.auto, kind) : s.base);
      put(amount.gain, s.amount);
      put(bp.Q, s.q);
      put(wet.gain, s.wet);
      put(dry.gain, s.dry);
    },
  };
  return fx;
}

// ---------- Baixo ----------

/**
 * Mistura de blend dos drives de baixo: o limpo de banda cheia (alinhado com o atraso da clipagem) somado ao
 * caminho sujo `chain`. `set(blend, escala)`: limpo = 1 - blend, sujo = blend × escala do circuito.
 */
function bassBlend(ctx: BaseAudioContext, put: Put, chain: AudioNode[]) {
  const inp = ctx.createGain(), dry = ctx.createGain(), wet = ctx.createGain(), sum = ctx.createGain();
  inp.connect(alignDelay(ctx)).connect(dry).connect(sum);
  let node: AudioNode = inp;
  for (const x of chain) node = node.connect(x);
  node.connect(wet).connect(sum);
  return {
    in: inp,
    sum,
    set: (blend: number, scale: number) => {
      put(dry.gain, 1 - blend);
      put(wet.gain, blend * scale);
    },
  };
}

/** Drive de baixo com Blend (o BassBlendDrive de rt/pre.ts): [Drive, Blend, Tom, Nível]; números em BassDriveArgs. */
function bassBlendDrive(ctx: BaseAudioContext, put: Put, a: BassDriveArgs): Fx {
  const pre = ctx.createGain(), tone = filter(ctx, 'lowpass', 3000, 0.6);
  const b = bassBlend(ctx, put, [highpass1(ctx, a.hp), pre, shaper(ctx, a.curve), filter(ctx, 'highpass', 30), tone]);
  const out = ctx.createGain();
  b.sum.connect(out);
  return {
    in: b.in,
    out,
    set: ([drive, blend, t, level]) => {
      b.set(blend ?? 0.5, a.scale);
      put(pre.gain, a.min + (drive ?? 0.6) * a.range);
      put(tone.frequency, expMap(t ?? 0.5, a.toneA, a.toneB));
      put(out.gain, (level ?? 0.5) * 2);
    },
  };
}

/**
 * Envelope filter (o EnvFilter de rt/pre.ts com nós): passa-baixas e passa-banda com a mesma frequência,
 * base (fonte constante) + envelope da nota × amount; a chave escolhe qual dos dois soa.
 */
function envFilterPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain();
  const lp = filter(ctx, 'lowpass', 200), bp = filter(ctx, 'bandpass', 200);
  lp.frequency.value = 0; // a frequência vem toda das fontes abaixo
  bp.frequency.value = 0;
  const base = ctx.createConstantSource();
  base.start(0);
  base.connect(lp.frequency);
  base.connect(bp.frequency);
  const rect = ctx.createWaveShaper();
  rect.curve = gateCurve('rect');
  const env = filter(ctx, 'lowpass', 12);
  const amount = ctx.createGain();
  inp.connect(rect).connect(env).connect(amount);
  amount.connect(lp.frequency);
  amount.connect(bp.frequency);
  const lg = ctx.createGain(), bg = ctx.createGain(), dry = ctx.createGain();
  inp.connect(lp).connect(lg).connect(out);
  inp.connect(bp).connect(bg).connect(out);
  inp.connect(dry).connect(out);
  return {
    in: inp,
    out,
    oscs: [base],
    set: (p) => {
      const s = envFilterSettings(p);
      put(base.offset, s.base);
      put(amount.gain, s.amount);
      put(lp.Q, s.qdb);
      put(bp.Q, s.q);
      put(lg.gain, s.lp);
      put(bg.gain, s.bp);
      put(dry.gain, s.dry);
      put(env.frequency, s.env);
    },
  };
}

/** Synth de Baixo: o synth sai do AudioWorklet 'mm-synth' (SynthCore, rt/cores.ts); o direto passa por fora. */
function bassSynthPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain();
  inp.connect(dry).connect(out);
  const node = workletsReady(ctx)
    ? new AudioWorkletNode(ctx, 'mm-synth', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
    : null;
  if (node) inp.connect(node).connect(out);
  return {
    in: inp,
    out,
    set: (p) => {
      const s = bassSynthSettings(p);
      put(dry.gain, s.dry);
      if (!node) return;
      const P = (k: string) => node.parameters.get(k)!;
      P('wave').value = s.wave;
      put(P('cutoff'), s.cutoff);
      put(P('damp'), s.damp);
      put(P('sweep'), s.sweep);
      put(P('gain'), s.gain);
    },
  };
}

/** Pré de Baixo: graves e agudos em prateleira, médios com frequência ajustável e a curva fixa (bassPreSettings). */
function bassPrePedal(ctx: BaseAudioContext, put: Put): Fx {
  const low = filter(ctx, 'lowshelf', BASS_PRE_LOW), mid = filter(ctx, 'peaking', 500, BASS_PRE_MID_Q);
  const high = filter(ctx, 'highshelf', BASS_PRE_HIGH), curve = filter(ctx, 'peaking', 500, 0.7), out = ctx.createGain();
  low.connect(mid).connect(high).connect(curve).connect(out);
  return {
    in: low,
    out,
    set: (p) => {
      const s = bassPreSettings(p);
      put(low.gain, s.low);
      put(mid.gain, s.mid);
      put(mid.frequency, s.midF);
      put(high.gain, s.high);
      put(curve.frequency, s.curve.f);
      put(curve.gain, s.curve.db);
      curve.Q.value = s.curve.q;
      put(out.gain, s.out);
    },
  };
}

// ---------- Harmonizer ----------

/** Harmonizador: a voz de harmonia sai do AudioWorklet 'mm-harmony'; o sinal direto passa por fora. */
function harmonyPedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain();
  inp.connect(out);
  const node = workletsReady(ctx)
    ? new AudioWorkletNode(ctx, 'mm-harmony', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
    : null;
  if (node) inp.connect(node).connect(out);
  let sent = '';
  let song: MusicKey | undefined;
  return {
    in: inp,
    out,
    musicKey: (k) => {
      song = k;
    },
    set: ([key, step, voice, minor, manual]) => {
      if (!node) return;
      put(node.parameters.get('level')!, (voice ?? 0.6) * 1.5);
      // "Da música" com um tom escolhido no projeto: ele manda; senão, o botão Tom e a chave do pedal
      const follow = (manual ?? 0) < 0.5 && song;
      const msg = {
        key: follow ? song!.root : harmonyKey(key ?? 0),
        scale: harmonyScale(minor, follow ? song!.minor : undefined),
        offset: HARMONY_STEPS[harmonyStep(step ?? HARMONY_DEF)].deg,
      };
      const k = JSON.stringify(msg);
      if (k !== sent) {
        sent = k;
        node.port.postMessage(msg);
      }
    },
  };
}

// ---------- Octaver ----------

/**
 * Octaver: as oitavas abaixo saem do AudioWorklet 'mm-octave' (flip-flops, ver master.worklet.ts) e o
 * sinal direto passa por fora. Se os worklets ainda não carregaram, só o direto passa; o mixer remonta o
 * rack quando eles ficam prontos (ver rigKey no mixer).
 */
function octavePedal(ctx: BaseAudioContext, put: Put): Fx {
  const inp = ctx.createGain(), out = ctx.createGain(), dry = ctx.createGain();
  inp.connect(dry).connect(out);
  const node = workletsReady(ctx)
    ? new AudioWorkletNode(ctx, 'mm-octave', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] })
    : null;
  if (node) inp.connect(node).connect(out);
  return {
    in: inp,
    out,
    set: ([direct, sub1, sub2, kind]) => {
      put(dry.gain, (direct ?? 0.7) * 1.4);
      if (!node) return;
      put(node.parameters.get('sub1')!, (sub1 ?? 0.6) * 3);
      put(node.parameters.get('sub2')!, (sub2 ?? 0) * 3);
      node.parameters.get('kind')!.value = kind ?? 0;
    },
  };
}

/**
 * Pedal com vários modelos: cada circuito é montado uma vez, mas só o escolhido recebe sinal (os outros
 * ficam parados, sem gastar processamento). Trocar de modelo faz um crossfade curto, sem estalo.
 */
function modelPedal(ctx: BaseAudioContext, put: Put, d: PedalDef): Fx {
  const inp = ctx.createGain(), out = ctx.createGain();
  const fxs = new Map(
    d.models!.map((m) => {
      const fx = makePedal(ctx, m.id, put);
      const g = ctx.createGain();
      g.gain.value = 0;
      fx.out.connect(g).connect(out);
      return [m.id, { fx, g }] as const;
    }),
  );
  let cur: { fx: Fx; g: GainNode } | null = null;
  let first = true;
  return {
    in: inp,
    out,
    oscs: [...fxs.values()].flatMap((x) => x.fx.oscs ?? []),
    model: (id) => {
      const next = fxs.get(modelOf(d, id)!.id)!;
      if (next === cur) return;
      const old = cur;
      cur = next;
      inp.connect(next.fx.in);
      if (first) {
        next.g.gain.value = 1;
        first = false;
        return;
      }
      const now = ctx.currentTime;
      next.g.gain.setTargetAtTime(1, now, 0.01);
      if (old) {
        old.g.gain.setTargetAtTime(0, now, 0.01);
        // desliga a entrada do antigo depois do crossfade (se ele não tiver voltado a ser o atual)
        setTimeout(() => {
          if (cur !== old) inp.disconnect(old.fx.in);
        }, 150);
      }
    },
    set: (p) => cur?.fx.set(p),
  };
}

function makePedal(ctx: BaseAudioContext, id: string, put: Put): Fx {
  const def = PEDALS.find((x) => x.id === id);
  if (def?.models) return modelPedal(ctx, put, def);
  switch (id) {
    case 'pitch': return workletsReady(ctx) ? pitchPedalHQ(ctx, put) : pitchPedal(ctx, put);
    case 'octave': return octavePedal(ctx, put);
    case 'harmony': return harmonyPedal(ctx, put);
    case 'reverb': return reverbPedal(ctx, put);
    case 'gate': return noiseGate(ctx, put);
    case 'comp': return compPedal(ctx, put);
    case 'wah': return wahPedal(ctx, put);
    case 'envfilter': return envFilterPedal(ctx, put);
    case 'bassSynth': return bassSynthPedal(ctx, put);
    case 'bassPre': return bassPrePedal(ctx, put);
    case 'bdDi': {
      // válvula simulada e simulação de falante no sujo; graves e agudos depois da mistura com o limpo
      const pre = ctx.createGain(), sh = shaper(ctx, 'asym');
      const cab = filter(ctx, 'lowpass', 5000, 0.7);
      const b = bassBlend(ctx, put, [highpass1(ctx, 40), pre, sh, filter(ctx, 'highpass', 25), cab]);
      const low = filter(ctx, 'lowshelf', 90), high = filter(ctx, 'highshelf', 2500), out = ctx.createGain();
      b.sum.connect(low).connect(high).connect(out);
      return {
        in: b.in,
        out,
        set: ([drive, blend, bass, treble, level]) => {
          b.set(blend ?? 0.7, 0.15);
          put(pre.gain, 1 + (drive ?? 0.4) ** 2 * 60);
          put(low.gain, ((bass ?? 0.5) - 0.5) * 24);
          put(high.gain, ((treble ?? 0.5) - 0.5) * 24);
          put(out.gain, (level ?? 0.5) * 2);
        },
      };
    }
    case 'bdModern': {
      // só médios e agudos distorcem (o grave fica no limpo); Grunt antes da distorção, Ataque depois
      const grunt = filter(ctx, 'lowshelf', 250), pre = ctx.createGain(), attack = filter(ctx, 'highshelf', 2500);
      const b = bassBlend(ctx, put, [
        highpass1(ctx, 120), grunt, pre, shaper(ctx, 'diode'), filter(ctx, 'highpass', 30),
        filter(ctx, 'peaking', 500, 0.8, -4), attack, filter(ctx, 'lowpass', 6500, 0.7),
      ]);
      const out = ctx.createGain();
      b.sum.connect(out);
      return {
        in: b.in,
        out,
        set: ([drive, blend, g, a, level]) => {
          b.set(blend ?? 0.6, 0.15);
          put(pre.gain, 1 + (drive ?? 0.5) ** 2 * 150);
          put(grunt.gain, (g ?? 0.5) * 12);
          put(attack.gain, ((a ?? 0.5) - 0.5) * 24);
          put(out.gain, (level ?? 0.5) * 2);
        },
      };
    }
    case 'bdFuzz': return bassBlendDrive(ctx, put, BASS_FUZZ);
    case 'bdTube': return bassBlendDrive(ctx, put, BASS_TUBE);
    case 'bdDiode': return bassBlendDrive(ctx, put, BASS_DIODE);
    case 'bdOctave': return bassBlendDrive(ctx, put, BASS_OCTAVE);
    case 'eq': {
      // uma banda de pico por fader (largura de ~1 oitava, como os EQs gráficos) e o volume no fim
      const bands = EQ_BANDS.map((f) => filter(ctx, 'peaking', f, 1.4));
      // frequências e larguras conforme o tipo (EQ_KINDS em rt/pedalMath.ts)
      const level = ctx.createGain();
      for (let i = 1; i < bands.length; i++) bands[i - 1].connect(bands[i]);
      bands[bands.length - 1].connect(level);
      return {
        in: bands[0],
        out: level,
        set: (p) => {
          const kind = p[EQ_BANDS.length + 1];
          const k = eqKind(kind);
          bands.forEach((b, i) => {
            put(b.frequency, k.bands[i]);
            put(b.Q, k.q);
            put(b.gain, eqDb(p[i], kind));
          });
          put(level.gain, 10 ** ((((p[EQ_BANDS.length] ?? 0.5) - 0.5) * 30) / 20));
        },
      };
    }
    case 'boostClean': {
      // ganho linear (até ~+18 dB) e prateleiras: nenhuma saturação
      const g = ctx.createGain();
      const ls = filter(ctx, 'lowshelf', 120);
      const hs = filter(ctx, 'highshelf', 2500);
      g.connect(ls).connect(hs);
      return {
        in: g,
        out: hs,
        set: ([gain, bright, bass]) => {
          put(g.gain, 1 + gain * 7);
          put(hs.gain, bright * 10);
          put(ls.gain, ((bass ?? 0.5) - 0.5) * 12);
        },
      };
    }
    case 'boostFet': {
      // corta o grave embolado antes, satura de leve no transistor, presença e tom depois
      const hp = highpass1(ctx, 70);
      const pre = ctx.createGain();
      const sh = shaper(ctx, 'fet');
      const dc = filter(ctx, 'highpass', 25);
      const presence = filter(ctx, 'peaking', 2800, 0.8, 3);
      const tone = filter(ctx, 'lowpass', 8000, 0.6);
      const out = ctx.createGain();
      hp.connect(pre).connect(sh).connect(dc).connect(presence).connect(tone).connect(out);
      return {
        in: hp,
        out,
        set: ([gain, t, level]) => {
          const g = 1 + (gain ?? 0.45) * 14;
          put(pre.gain, g);
          put(tone.frequency, expMap(t ?? 0.55, 2500, 14000));
          // a curva amplifica ~1,5x os sinais baixos: compensa, e com o Nível no meio o ganho total é o do botão
          put(out.gain, ((level ?? 0.5) * 2) / 1.49);
        },
      };
    }
    case 'odGreen':
      return feedbackDrive(ctx, put, { min: 12, range: 106, curve: 'soft', bassCut: 9, hump: [720, 4], toneA: 800, toneB: 5000, out: 0.37 });
    case 'odYellow':
      return feedbackDrive(ctx, put, { min: 10, range: 120, curve: 'asym', bassCut: 6, hump: [900, 2], toneA: 1500, toneB: 9000, out: 0.4 });
    case 'odGold':
      return transparentDrive(ctx, put);
    case 'dist': return drivePedal(ctx, put, 120, 250, 'hard', 1200, 9000, 0.25);
    case 'distBlack': return blackDist(ctx, put);
    case 'distBrit': return britDist(ctx, put);
    case 'distMetal': return metalDist(ctx, put);
    case 'fuzzMuff': return muffFuzz(ctx, put);
    case 'fuzzGerm': return germFuzz(ctx, put);
    case 'fuzz': return drivePedal(ctx, put, 60, 600, 'asym', 700, 6000, 0.25);
    // os modelos abaixo reaproveitam circuitos (os mesmos números em rt/pre.ts)
    case 'boostTreble': return drivePedal(ctx, put, ...TREBLE_BOOST);
    case 'boostTape': return drivePedal(ctx, put, ...BOOST_TAPE);
    case 'boostSilicon': return drivePedal(ctx, put, ...BOOST_SILICON);
    case 'boostMid': {
      // ganho limpo e um pico de médios (números em midBoostSettings, rt/pedalMath.ts)
      const g = ctx.createGain();
      const pk = filter(ctx, 'peaking', 800, 0.9);
      g.connect(pk);
      return {
        in: g,
        out: pk,
        set: (p) => {
          const s = midBoostSettings(p);
          put(g.gain, s.gain * s.out);
          put(pk.frequency, s.freq);
          put(pk.gain, s.db);
        },
      };
    }
    case 'odBlue': return feedbackDrive(ctx, put, OD_BLUE);
    case 'odWhite': return feedbackDrive(ctx, put, OD_WHITE);
    case 'odPurple': return feedbackDrive(ctx, put, OD_PURPLE);
    case 'odRed': return feedbackDrive(ctx, put, OD_RED);
    case 'odBrown': return drivePedal(ctx, put, ...OD_BROWN);
    case 'distOrange': return drivePedal(ctx, put, ...DIST_ORANGE);
    case 'distVintage': return drivePedal(ctx, put, ...DIST_VINTAGE);
    case 'distLead': return drivePedal(ctx, put, ...DIST_LEAD);
    case 'distIndustrial': return drivePedal(ctx, put, ...DIST_INDUSTRIAL);
    case 'fuzzBender': return drivePedal(ctx, put, ...FUZZ_BENDER);
    case 'fuzzOctave': return drivePedal(ctx, put, ...FUZZ_OCTAVE);
    case 'fuzzGated': return drivePedal(ctx, put, ...FUZZ_GATED);
    case 'fuzzSquare': return drivePedal(ctx, put, ...FUZZ_SQUARE);
    case 'bdOd': return feedbackDrive(ctx, put, BASS_OD);
    case 'chorus': return chorusWithEnsemble(ctx, put);
    case 'rotary': return rotaryPedal(ctx, put);
    case 'univibe': return univibePedal(ctx, put);
    case 'phaser': {
      if (workletsReady(ctx)) return phaserPedal(ctx, put);
      // sem os worklets (logo ao abrir): phaser simples de nós nativos até o rack ser remontado
      const inp = ctx.createGain(), out = ctx.createGain(), wet = ctx.createGain();
      const l = lfo(ctx);
      let node: AudioNode = inp;
      for (let i = 0; i < 4; i++) {
        const ap = filter(ctx, 'allpass', 1000, 0.5);
        l.depth.connect(ap.frequency);
        node = node.connect(ap);
      }
      node.connect(wet).connect(out);
      inp.connect(out);
      return {
        in: inp, out, oscs: [l.o],
        set: ([rate, depth, amt]) => {
          put(l.o.frequency, 0.05 + rate * 3);
          put(l.depth.gain, 100 + depth * 800);
          put(wet.gain, amt);
          put(out.gain, 1 / (1 + amt * 0.5));
        },
      };
    }
    case 'flanger': {
      // eco de 3 a ~11 ms varrido por um LFO lento; a realimentação reforça os picos do filtro de pente.
      // (num laço o Web Audio não deixa o atraso abaixo de 128 amostras, ~2,7 ms: o piso fica logo acima)
      const inp = ctx.createGain(), out = ctx.createGain(), wet = ctx.createGain(), fb = ctx.createGain();
      const d = ctx.createDelay(0.02);
      const dc = filter(ctx, 'highpass', 30); // o laço de realimentação não acumula grave/DC
      // (o Tipo só muda números: ver FLANGER_KINDS e flangerSettings em rt/pedalMath.ts)
      const l = lfo(ctx);
      l.depth.connect(d.delayTime);
      inp.connect(out);
      inp.connect(d);
      d.connect(wet).connect(out);
      d.connect(dc).connect(fb).connect(d);
      return {
        in: inp, out, oscs: [l.o],
        set: (p) => {
          const s = flangerSettings(p);
          put(l.o.frequency, s.rate);
          put(d.delayTime, s.base);
          put(l.depth.gain, s.sweep); // meia excursão do atraso
          put(fb.gain, s.fb);
          put(wet.gain, 0.8);
          put(out.gain, s.out); // segura o volume quando a realimentação sobe
        },
      };
    }
    case 'vibrato': {
      // atraso varrido por um LFO, 100% molhado: a afinação sobe e desce (números em vibratoSettings,
      // rt/pedalMath.ts). Um atraso por lado: no Estéreo o direito ondula ao contrário. A entrada vira estéreo
      // (um sinal mono vai igual para os dois lados).
      const inp = ctx.createGain();
      inp.channelCount = 2;
      inp.channelCountMode = 'explicit';
      inp.channelInterpretation = 'speakers';
      const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
      const dl = ctx.createDelay(0.06), dr = ctx.createDelay(0.06);
      inp.connect(split);
      split.connect(dl, 0).connect(merge, 0, 0);
      split.connect(dr, 1).connect(merge, 0, 1);
      const main = lfo(ctx), slow = lfo(ctx);
      const polR = ctx.createGain();
      for (const l of [main, slow]) {
        l.depth.connect(dl.delayTime);
        l.depth.connect(polR);
      }
      polR.connect(dr.delayTime);
      let tri = false;
      return {
        in: inp, out: merge, oscs: [main.o, slow.o],
        set: (p) => {
          const s = vibratoSettings(p);
          if (s.kind.tri !== tri) {
            tri = s.kind.tri;
            if (tri) main.o.setPeriodicWave(phasedWave(ctx, 0, true));
            else main.o.type = 'sine';
          }
          put(main.o.frequency, s.f);
          put(slow.o.frequency, s.f2);
          put(main.depth.gain, s.amp1);
          put(slow.depth.gain, s.amp2);
          put(polR.gain, s.kind.stereo ? -1 : 1);
          put(dl.delayTime, s.base);
          put(dr.delayTime, s.base);
        },
      };
    }
    case 'tremolo': return tremoloPedal(ctx, put);
    default: return delayPedal(ctx, put);
  }
}

/** Curvas das válvulas (pré e potência), amostradas uma vez. */
const tubeCurves = new Map<string, Float32Array<ArrayBuffer>>();
function tubeShaper(ctx: BaseAudioContext, kind: StageCurve | 'power') {
  let c = tubeCurves.get(kind);
  if (!c) {
    const n = 4096, fn = kind === 'power' ? powerTube : stageCurveFn(kind);
    c = new Float32Array(n);
    for (let i = 0; i < n; i++) c[i] = fn((i / (n - 1)) * 2 - 1);
    tubeCurves.set(kind, c);
  }
  const s = ctx.createWaveShaper();
  s.curve = c;
  s.oversample = '4x';
  return s;
}

/**
 * Tone stack passivo como filtro IIR de 3ª ordem. O IIRFilterNode não aceita trocar os coeficientes,
 * então cada mudança de botão cria um filtro novo e faz um crossfade curto com o anterior.
 */
class ToneStack {
  input: GainNode;
  output: GainNode;
  private cur: { f: IIRFilterNode; g: GainNode } | null = null;
  private last = '';
  private makeup: number;
  constructor(private ctx: BaseAudioContext, private parts: ToneStackParts) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    // com os botões no meio, 1 kHz passa com ganho 1 (o circuito passivo real perde uns 20 dB)
    const z = toneStackZ(parts, 0.5, 0.5, 0.5, ctx.sampleRate);
    this.makeup = 1 / magnitude(z.b, z.a, 1000, ctx.sampleRate);
    this.output.gain.value = this.makeup;
  }
  set(bass: number, mid: number, treble: number) {
    const key = `${bass}|${mid}|${treble}`;
    if (key === this.last) return;
    this.last = key;
    const z = toneStackZ(this.parts, bass, mid, treble, this.ctx.sampleRate);
    const f = this.ctx.createIIRFilter(z.b, z.a);
    const g = this.ctx.createGain();
    this.input.connect(f).connect(g).connect(this.output);
    const old = this.cur;
    this.cur = { f, g };
    if (!old) return;
    const now = this.ctx.currentTime;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(1, now + 0.03);
    old.g.gain.setValueAtTime(1, now);
    old.g.gain.linearRampToValueAtTime(0, now + 0.03);
    setTimeout(() => { old.f.disconnect(); old.g.disconnect(); }, 100);
  }
}

/** Um triodo de pré: ganho → curva da válvula → capacitor de acoplamento → corte de agudos (Miller). */
function triodeStage(ctx: BaseAudioContext, m: AmpModel, gain: number, curve: StageCurve = 'triode') {
  const g = ctx.createGain();
  g.gain.value = gain;
  const sh = tubeShaper(ctx, curve);
  const hp = highpass1(ctx, m.stageHp);
  const lp = filter(ctx, 'lowpass', m.stageLp);
  g.connect(sh).connect(hp).connect(lp);
  return { in: g, out: lp };
}

/**
 * Amplificador: entrada → 1º triodo → [tone stack, se for "early"] → pot de ganho (+ capacitor bright)
 * → demais triodos → [tone stack, se for "late"] → potência push-pull (master) → presença → saída.
 */
function makeAmp(ctx: BaseAudioContext, m: AmpModel, put: Put) {
  const inHp = highpass1(ctx, m.inHp);
  const v1 = triodeStage(ctx, m, m.v1);
  inHp.connect(v1.in);
  let node: AudioNode = v1.out;
  const stack = new ToneStack(ctx, m.stack);
  if (m.stackPos === 'early') {
    node.connect(stack.input);
    node = stack.output;
  }
  const pot = ctx.createGain();
  const bright = filter(ctx, 'highshelf', 2500);
  node = node.connect(pot).connect(bright);
  for (const [i, g] of m.stages.entries()) {
    const st = triodeStage(ctx, m, g, stageCurve(m, i));
    node.connect(st.in);
    node = st.out;
  }
  if (m.stackPos === 'late') {
    node.connect(stack.input);
    node = stack.output;
  }
  const drive = ctx.createGain();
  const power = tubeShaper(ctx, 'power');
  const presence = filter(ctx, 'highshelf', 3500);
  const out = ctx.createGain();
  node = node.connect(drive).connect(power).connect(presence);
  if (m.postLp) node = node.connect(filter(ctx, 'lowpass', m.postLp));
  node.connect(out);
  return {
    in: inHp,
    out,
    set: (k: AmpRig['knobs']) => {
      stack.set(k.bass, k.mid, k.treble);
      put(pot.gain, gainPot(k.gain));
      put(bright.gain, m.bright * (1 - k.gain));
      put(drive.gain, powerDrive(m, k.master));
      put(presence.gain, (k.presence - 0.5) * 12);
      put(out.gain, outGain(m, k.gain));
    },
  };
}

/** Pedal com chave liga/desliga (true bypass com crossfade curto para não estalar). */
class Slot {
  input: GainNode;
  output: GainNode;
  private dry: GainNode;
  private wet: GainNode;
  constructor(ctx: BaseAudioContext, public fx: Fx) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.dry = ctx.createGain();
    this.wet = ctx.createGain();
    this.input.connect(this.dry).connect(this.output);
    this.input.connect(fx.in);
    fx.out.connect(this.wet).connect(this.output);
  }
  set(on: boolean, p: number[], put: Put) {
    put(this.dry.gain, on ? 0 : 1);
    put(this.wet.gain, on ? 1 : 0);
    this.fx.set(p);
  }
}

/** Identifica a estrutura do rack: se mudar, o rack é remontado; o resto só ajusta parâmetros. */
export const rigKey = (r: AmpRig, hasIr: boolean, hasIrB = false) =>
  `${r.amp}|${r.cab}|${r.cab === 'user' ? `${r.irId}:${hasIr}` : micTag(micOf(r, 'a'))}|${r.cabB ?? 'none'}|${r.cabB === 'user' ? `${r.irB}:${hasIrB}` : micTag(micOf(r, 'b'))}`;

/**
 * IR do usuário pronto para usar: na taxa do contexto, sem o silêncio do começo (dois IRs misturados ficam
 * alinhados, sem cancelar graves), com no máximo 1 s (fade no fim) e com a mesma energia das caixas
 * embutidas — trocar de IR não muda o volume.
 */
const prepCache = new WeakMap<AudioBuffer, AudioBuffer>();

/**
 * Ganho que o ConvolverNode aplica sozinho a um IR com `normalize = true` (o padrão), como no Chromium (o
 * motor do Electron): 1 / RMS do IR, calibrado em -58 dB e pela taxa de amostragem.
 */
export function convolverScale(b: AudioBuffer): number {
  let power = 0;
  for (let c = 0; c < b.numberOfChannels; c++) for (const v of b.getChannelData(c)) power += v * v;
  power = Math.sqrt(power / (b.numberOfChannels * b.length));
  if (!Number.isFinite(power) || power < 0.000125) power = 0.000125;
  return (1 / power) * 10 ** (-58 * 0.05) * (44100 / b.sampleRate);
}

/**
 * Quanto o IR "soa alto" com guitarra: a média do ganho dele (ao quadrado) em frequências espaçadas por
 * oitava de 80 Hz a 6 kHz — a faixa da guitarra e onde o ouvido é sensível. Medir só a energia total
 * deixava IRs mais escuros ou mais brilhantes com volumes bem diferentes.
 */
function irLoudness(b: AudioBuffer): number {
  const sr = b.sampleRate;
  const n = Math.min(b.length, Math.round(sr * 0.25));
  let sum = 0, count = 0;
  for (let k = 0; k <= 24; k++) {
    const f = 80 * (6000 / 80) ** (k / 24);
    const w = (2 * Math.PI * f) / sr;
    for (let c = 0; c < b.numberOfChannels; c++) {
      const d = b.getChannelData(c);
      let re = 0, im = 0;
      for (let i = 0; i < n; i++) {
        re += d[i] * Math.cos(w * i);
        im -= d[i] * Math.sin(w * i);
      }
      sum += re * re + im * im;
      count++;
    }
  }
  return sum / count || 1e-12;
}
export function prepIr(ctx: BaseAudioContext, raw: AudioBuffer): AudioBuffer {
  const hit = prepCache.get(raw);
  if (hit && hit.sampleRate === ctx.sampleRate) return hit;
  const b = fitRate(ctx, raw);
  const chs = Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));
  let peak = 0;
  for (const d of chs) for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  if (peak <= 0) return b;
  let start = 0;
  while (start < b.length && !chs.some((d) => Math.abs(d[start]) > peak * 0.05)) start++;
  start = Math.max(0, start - 16);
  // fim: corta a cauda abaixo de -60 dB do pico, até 1 s
  let end = b.length;
  while (end > start + 64 && !chs.some((d) => Math.abs(d[end - 1]) > peak * 0.001)) end--;
  end = Math.min(end, start + ctx.sampleRate);
  const len = Math.max(64, end - start);
  const out = ctx.createBuffer(b.numberOfChannels, len, ctx.sampleRate);
  const fade = Math.min(len >> 2, Math.round(ctx.sampleRate * 0.01));
  chs.forEach((d, c) => {
    const o = out.getChannelData(c);
    o.set(d.subarray(start, start + len));
    for (let i = 0; i < fade; i++) o[len - 1 - i] *= i / fade;
  });
  // o convolver toca este IR sem a normalização automática (ver Rig): o ganho daqui já deixa o volume igual
  // ao da caixa embutida, que toca com ela
  const ref = cabIR(ctx, '2x12')!;
  const g = Math.sqrt(irLoudness(ref) / irLoudness(out)) * convolverScale(ref);
  for (let c = 0; c < out.numberOfChannels; c++) {
    const o = out.getChannelData(c);
    for (let i = 0; i < len; i++) o[i] *= g;
  }
  prepCache.set(raw, out);
  return out;
}

/**
 * O que o mixer usa de um rack: o de nós do Web Audio (Rig, abaixo) ou o do AudioWorklet (WorkletRig em
 * rigNode.ts, o mesmo código da monitoração de baixa latência).
 */
export interface RigLike {
  key: string;
  input: AudioNode;
  output: AudioNode;
  /** wah: a automação agenda `freq` (Hz) */
  wah: { freq: AudioParam; toHz(pos: number): number; override(v: WahOverride): void };
  rotary: { override(v: SpeedOverride): void; schedule(startFast: boolean, at: number, changes: { time: number; fast: boolean }[]): void; hold(now: number): void };
  update(rig: AmpRig, bpm?: number, song?: MusicKey): void;
  dispose(): void;
}

export class Rig implements RigLike {
  input: GainNode;
  output: GainNode;
  private slots = new Map<string, Slot>();
  private amp: ReturnType<typeof makeAmp> | null = null;
  private cabDry: GainNode | null = null;
  private cabWet: GainNode | null = null;
  private cabA: GainNode | null = null;
  private cabB: GainNode | null = null;
  private cabHp: BiquadFilterNode | null = null;
  private cabLp: BiquadFilterNode | null = null;
  private first = true;
  /** pedal de wah (a posição dele pode ser automatizada) */
  wah: WahFx;
  /** pedal de rotary (a troca lento/rápido pode ser automatizada) */
  rotary: RotaryFx;
  private put: Put = (p, v) => {
    if (this.first) p.value = v;
    else p.setTargetAtTime(v, this.ctx.currentTime, 0.015);
  };

  constructor(
    private ctx: BaseAudioContext,
    public key: string,
    rig: AmpRig,
    userIr?: AudioBuffer,
    bpm = 120,
    song?: MusicKey,
    userIrB?: AudioBuffer,
  ) {
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    for (const p of PEDALS) this.slots.set(p.id, new Slot(ctx, makePedal(ctx, p.id, this.put)));
    this.wah = this.slots.get('wah')!.fx as WahFx;
    this.rotary = this.slots.get('rotary')!.fx as RotaryFx;

    let node: AudioNode = this.input;
    for (const p of PEDALS.filter((x) => !x.post)) {
      const s = this.slots.get(p.id)!;
      node.connect(s.input);
      node = s.output;
    }

    const model = AMPS.find((a) => a.id === rig.amp);
    if (model) {
      this.amp = makeAmp(ctx, model, this.put);
      node.connect(this.amp.in);
      node = this.amp.out;
    }

    // caixa A e (opcional) caixa B, misturadas; depois, os cortes de grave e agudo
    const irOf = (cab: string | undefined, mic: MicChoice, user?: AudioBuffer) =>
      cab === 'user' ? (user ? prepIr(ctx, user) : null) : cab ? cabIR(ctx, cab, mic) : null;
    const irA = irOf(rig.cab, micOf(rig, 'a'), userIr);
    const irB = irOf(rig.cabB, micOf(rig, 'b'), userIrB);
    if (irA || irB) {
      const sum = ctx.createGain();
      const wet = ctx.createGain();
      this.cabDry = ctx.createGain();
      this.cabWet = ctx.createGain();
      this.cabHp = ctx.createBiquadFilter();
      this.cabHp.type = 'highpass';
      this.cabHp.Q.value = 0.707;
      this.cabLp = ctx.createBiquadFilter();
      this.cabLp.type = 'lowpass';
      this.cabLp.Q.value = 0.707;
      for (const [ir, which, user] of [[irA, 'a', rig.cab === 'user'], [irB, 'b', rig.cabB === 'user']] as const) {
        if (!ir) continue;
        const conv = ctx.createConvolver();
        // IR do usuário: o volume já foi igualado em prepIr (a normalização do navegador desfaria isso)
        if (user) conv.normalize = false;
        conv.buffer = ir;
        const g = ctx.createGain();
        node.connect(conv).connect(g).connect(wet);
        if (which === 'a') this.cabA = g;
        else this.cabB = g;
      }
      wet.connect(this.cabHp).connect(this.cabLp).connect(this.cabWet).connect(sum);
      node.connect(this.cabDry).connect(sum);
      node = sum;
    }

    for (const p of PEDALS.filter((x) => x.post)) {
      const s = this.slots.get(p.id)!;
      node.connect(s.input);
      node = s.output;
    }
    node.connect(this.output);
    this.update(rig, bpm, song);
    this.first = false;
  }

  update(rig: AmpRig, bpm = 120, song?: MusicKey) {
    for (const p of PEDALS) {
      const st = pedalOf(rig, p);
      const slot = this.slots.get(p.id)!;
      slot.fx.tempo?.(bpm);
      slot.fx.musicKey?.(song);
      slot.fx.model?.(st.model);
      slot.set(st.on, st.p, this.put);
    }
    this.amp?.set(rig.knobs);
    if (this.cabDry && this.cabWet) {
      this.put(this.cabDry.gain, 1 - rig.cabMix);
      this.put(this.cabWet.gain, rig.cabMix);
      // A/B: mistura de potência constante (o volume não afunda no meio)
      const b = this.cabA && this.cabB ? Math.min(1, Math.max(0, rig.cabBlend ?? 0.5)) : this.cabB ? 1 : 0;
      if (this.cabA) this.put(this.cabA.gain, Math.cos((b * Math.PI) / 2));
      if (this.cabB) this.put(this.cabB.gain, Math.sin((b * Math.PI) / 2));
      const nyq = this.ctx.sampleRate / 2;
      this.put(this.cabHp!.frequency, rig.cabLow ? Math.min(nyq * 0.9, rig.cabLow) : 10);
      this.put(this.cabLp!.frequency, rig.cabHigh ? Math.min(nyq * 0.9, rig.cabHigh) : nyq * 0.95);
    }
  }

  dispose() {
    this.input.disconnect();
    this.output.disconnect();
    for (const s of this.slots.values()) for (const o of s.fx.oscs ?? []) o.stop();
  }
}
