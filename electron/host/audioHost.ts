// Processo de áudio de baixa latência (processo filho do Electron rodando como Node).
// Não é um utilityProcess: nele o carregamento da DLL nativa do audify trava no Windows.
//
// O áudio do Chromium no Windows tem ~50 ms só de saída; para tocar guitarra ouvindo a si mesmo isso é
// demais. Aqui a placa é aberta direto pelo driver ASIO (CoreAudio no Mac) via RtAudio (pacote audify), com
// buffers de 64–128 amostras: ~8–10 ms de ida e volta na Fast Track. Roda num processo só para isso, longe da
// interface, para que nada da tela atrase um bloco de áudio.
//
// A entrada passa pelo rack da trilha (pedais de antes do amp, amp e caixa: src/audio/rt/rig.ts, o mesmo
// circuito do app). A gravação continua pelo caminho normal do app (getUserMedia), que funciona ao mesmo tempo
// que o ASIO, e grava o sinal seco.
import type { HostEvent, HostRequest, HostStatus, LowLatencyDevice, RtRig } from '../../src/audio/lowLatencyProtocol';
import { RtRigProcessor, warmupRig } from '../../src/audio/rt/rig';

import { RtAudio } from 'audify';
import { constants, setPriority } from 'node:os';

// valores dos enums do RtAudio (no .d.ts do audify eles são `const enum` e não existem em tempo de execução)
const MACOSX_CORE = 1;
const WINDOWS_ASIO = 6;
const FLOAT32 = 0x10;
const MINIMIZE_LATENCY = 0x2;
const SCHEDULE_REALTIME = 0x8;

const API = process.platform === 'darwin' ? MACOSX_CORE : WINDOWS_ASIO;
const API_NAME = process.platform === 'darwin' ? 'CoreAudio' : 'ASIO';

let rt: RtAudio | null = null;
let status: HostStatus = { running: false, deviceId: null, buffer: 0, rate: 0, latencyMs: 0, error: null };

// parâmetros da monitoração (o callback lê direto destas variáveis)
let channel = 0;
/** ganho de entrada (antes do rack): acerta o nível da guitarra que chega pela placa */
let inGain = 1;
let targetGain = 0;
let gain = 0;

// rack da trilha: o último pedido fica guardado para remontar quando a placa reabre (outra taxa/buffer)
let rig: RtRig | null = null;
let ir: { key: string; a: Float32Array[] | null; b: Float32Array[] | null } | null = null;
let reverb: { key: string; l: Float32Array; r: Float32Array } | null = null;
/** IRs chegando em pedaços (ver 'chunk' no protocolo) */
const parts = new Map<string, Float32Array>();
const take = (id: string | null) => {
  if (!id) return null;
  const a = parts.get(id) ?? null;
  parts.delete(id);
  return a;
};
/** Pedaços de envios do mesmo tipo que a interface abandonou no meio (chegou um mais novo). */
const dropStale = (prefix: string) => {
  for (const k of [...parts.keys()]) if (k.startsWith(prefix)) parts.delete(k);
};
let proc: RtRigProcessor | null = null;
let workL = new Float64Array(0);
let workR = new Float64Array(0);

// medição
let inChannels = 2;
let peak = 0;
let loadSum = 0;
let loadCount = 0;
let loadMax = 0;
let late = 0;
let lastCall = 0;
let budgetMs = 0;
let meterTimer: NodeJS.Timeout | null = null;

const send = (e: HostEvent) => process.send?.(e);

// prioridade alta: o JavaScript que processa cada bloco não pode esperar outros programas
try {
  setPriority(constants.priority.PRIORITY_HIGH);
} catch {
  /* sem permissão: segue na prioridade normal */
}
const sendStatus = () => send({ type: 'status', ...status });

/** Última lista lida com a placa fechada. */
let known: LowLatencyDevice[] = [];

function devices(): { devices: LowLatencyDevice[]; error?: string } {
  // com um stream aberto, o ASIO não deixa outra instância consultar as placas (a lista viria vazia e a
  // interface perderia a placa em uso): devolve a última lista lida
  if (rt) return { devices: known };
  try {
    const r = new RtAudio(API);
    known = r.getDevices().map((d) => ({
      id: d.id,
      name: d.name,
      inputs: d.inputChannels,
      outputs: d.outputChannels,
      rates: d.sampleRates,
      preferredRate: d.preferredSampleRate,
    }));
    return { devices: known };
  } catch (e) {
    return { devices: [], error: String((e as Error).message ?? e) };
  }
}

function stop() {
  if (meterTimer) clearInterval(meterTimer);
  meterTimer = null;
  if (rt) {
    try {
      if (rt.isStreamRunning()) rt.stop();
      if (rt.isStreamOpen()) rt.closeStream();
    } catch {
      /* driver já fechado */
    }
  }
  rt = null;
  proc = null;
  status = { ...status, running: false };
}

function start(req: Extract<HostRequest, { type: 'start' }>) {
  stop();
  const dev = devices().devices.find((d) => d.id === req.deviceId);
  if (!dev) {
    status = { ...status, error: 'not found', errorCode: 'not-found', errorDevice: undefined };
    return sendStatus();
  }
  const rate = dev.rates.includes(req.rate) ? req.rate : dev.preferredRate;
  inChannels = Math.max(1, Math.min(2, dev.inputs));
  const outChannels = Math.max(1, Math.min(2, dev.outputs));
  const r = new RtAudio(API);
  let block = req.buffer;
  try {
    block = r.openStream(
      { deviceId: dev.id, nChannels: outChannels, firstChannel: 0 },
      { deviceId: dev.id, nChannels: inChannels, firstChannel: 0 },
      FLOAT32,
      rate,
      req.buffer,
      'Alien Studio',
      (pcm) => render(pcm, block, outChannels),
      null,
      MINIMIZE_LATENCY | SCHEDULE_REALTIME,
      (type, msg) => {
        if (type <= 1) return; // WARNING / DEBUG_WARNING: avisos do driver, não são falha
        status = { ...status, error: msg, errorCode: undefined, errorDevice: undefined };
        sendStatus();
      },
    );
    // compila o rack antes de tocar (o primeiro bloco de cada circuito sairia lento)
    warmupRig(rate, block);
    // folga: blocos de silêncio na fila de saída absorvem um callback atrasado (custa 1 bloco cada)
    for (let k = 0; k < req.safety; k++) r.write(Buffer.alloc(block * outChannels * 4));
    r.start();
  } catch (e) {
    try {
      r.closeStream();
    } catch {
      /* nada aberto */
    }
    status = { ...status, running: false, error: String((e as Error).message ?? e), errorCode: 'open-failed', errorDevice: dev.name };
    return sendStatus();
  }
  rt = r;
  proc = new RtRigProcessor(rate, block);
  if (ir) proc.setIr(ir.key, ir.a, ir.b);
  proc.setRig(rig);
  if (reverb) proc.setReverbIr(reverb);
  workL = new Float64Array(block);
  workR = new Float64Array(block);
  budgetMs = (block / rate) * 1000;
  late = 0;
  lastCall = 0;
  const latency = r.getStreamLatency() + req.safety * block;
  status = { running: true, deviceId: dev.id, buffer: block, rate, latencyMs: (latency / rate) * 1000, error: null, errorCode: undefined, errorDevice: undefined };
  sendStatus();
  meterTimer = setInterval(() => {
    send({
      type: 'meter',
      peak: Math.min(1, peak),
      loadAvg: loadCount ? loadSum / loadCount : 0,
      loadMax,
      budget: budgetMs,
      late,
    });
    peak = loadSum = loadCount = loadMax = 0;
  }, 100);
}

/** Callback de áudio: um bloco entrelaçado de entrada vira o bloco de saída (no mesmo Buffer). */
function render(pcm: Buffer, block: number, outChannels: number) {
  const t0 = performance.now();
  if (lastCall && t0 - lastCall > 2 * budgetMs) late++;
  lastCall = t0;
  const inp = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength >> 2);
  const out = outChannels === inChannels ? inp : new Float32Array(block * outChannels);
  const ch = inChannels < 2 ? 0 : channel;
  const n = Math.min(block, Math.floor(inp.length / inChannels));
  const w = workL, wr = workR;
  for (let i = 0; i < n; i++) {
    const a = inp[i * inChannels];
    const b = inChannels > 1 ? inp[i * inChannels + 1] : a;
    const x = (ch === 2 ? a + b : ch === 1 ? b : a) * inGain;
    const ax = x < 0 ? -x : x;
    if (ax > peak) peak = ax;
    // ±1e-18 alternado: impede números subnormais (lentos) nos filtros quando a entrada fica em silêncio
    w[i] = x + (i & 1 ? 1e-18 : -1e-18);
  }
  // o rack trabalha em blocos do tamanho combinado com o driver (a convolução da caixa depende disso)
  if (proc && n === w.length) proc.process(w, wr);
  else wr.set(w);
  const clip = (y: number) => (y > 1 ? 1 : y < -1 ? -1 : y);
  for (let i = 0; i < n; i++) {
    // rampa curta no ganho: ligar/desligar a monitoração sem estalo
    gain += (targetGain - gain) * 0.005;
    if (outChannels >= 2) {
      out[i * outChannels] = clip(w[i] * gain);
      out[i * outChannels + 1] = clip(wr[i] * gain);
    } else out[i] = clip(((w[i] + wr[i]) / 2) * gain);
  }
  rt?.write(out === inp ? pcm : Buffer.from(out.buffer));
  const dt = performance.now() - t0;
  loadSum += dt;
  loadCount++;
  if (dt > loadMax) loadMax = dt;
}

function onMessage(m: HostRequest) {
  switch (m.type) {
    case 'list': {
      const r = devices();
      send({ type: 'devices', api: API_NAME, ...r });
      break;
    }
    case 'start':
      start(m);
      break;
    case 'stop':
      stop();
      sendStatus();
      break;
    case 'monitor':
      channel = m.channel;
      inGain = m.input ?? 1;
      targetGain = m.gain;
      break;
    case 'rig':
      rig = m.rig;
      proc?.setRig(rig);
      break;
    case 'chunk': {
      let a = parts.get(m.id);
      if (!a) parts.set(m.id, (a = new Float32Array(m.total)));
      a.set(m.data, m.offset);
      break;
    }
    case 'ir':
      const chans = (ids: string[] | null) => (ids ? ids.map(take).filter((x): x is Float32Array => !!x) : null);
      ir = { key: m.key, a: chans(m.a), b: chans(m.b) };
      dropStale('cab');
      proc?.setIr(ir.key, ir.a, ir.b);
      break;
    case 'reverb': {
      const l = take(m.l), r = take(m.r);
      dropStale('reverb');
      if (!l || !r) break;
      reverb = { key: m.key, l, r };
      proc?.setReverbIr(reverb);
      break;
    }
  }
}

// Mensagens chegam do processo principal (que repassa as da interface). 'reset' = a janela recarregou:
// interface nova, a monitoração para até ela pedir de novo.
process.on('message', (m: HostRequest | { type: 'reset' }) => {
  if (m.type === 'reset') {
    stop();
    targetGain = gain = 0;
    rig = null;
    ir = null;
    reverb = null;
    parts.clear();
    sendStatus();
  } else onMessage(m);
});
// o processo principal fechou (app encerrado): fecha a placa antes de sair
process.on('disconnect', () => {
  stop();
  process.exit(0);
});
