// Monitoração de baixa latência: a interface fala com o processo de áudio (electron/host/audioHost.ts), que
// abre a placa pelo ASIO (Windows) ou CoreAudio (Mac) com buffers pequenos (~10 ms de ida e volta, contra
// ~70 ms pelo áudio do Chromium).
//
// O som monitorado passa pelo rack da trilha selecionada (pedais de antes do amp, amp e caixa), processado lá
// com o mesmo circuito do app (rt/rig.ts). Só a monitoração passa por lá: a gravação, o medidor e o afinador continuam pela entrada normal do app
// (getUserMedia), que funciona ao mesmo tempo. Com a monitoração de baixa latência rodando, o engine não
// manda mais a entrada para o canal da trilha (senão a guitarra tocaria duas vezes).
import { savePref, useStore } from '../store';
import type { Track } from '../types';
import { PEDALS, modelOf, pedalOf } from './amp';
import { cabIrs, reverbIrData, reverbKeyOf, toRtRig } from './rtBridge';
import { engine } from './engine';
import { faderGain } from './mixer';
import type { HostEvent, HostRequest } from './lowLatencyProtocol';
import { RT_PEDALS, RT_POST } from './rt/rig';

interface Bridge {
  send(m: HostRequest): void;
  onMessage(cb: (m: HostEvent) => void): () => void;
}
const bridge = (globalThis as { audioHost?: Bridge }).audioHost;

const send = (m: HostRequest) => bridge?.send(m);

/** afinador no modo mudo: a monitoração fica em silêncio */
let muted = false;
/** o stream está aberto com estas configurações (para reabrir quando mudarem) */
let openKey = '';
/** último canal/ganho enviado (só manda de novo quando muda) */
let lastMonitor = '';
/** último rack e IRs enviados */
let lastRig = '';
let lastIr = '';
let lastReverb = '';

export function initLowLatency() {
  if (!bridge) return;
  useStore.getState().set({ llAvailable: true });
  bridge.onMessage((m) => {
    const set = useStore.getState().set;
    if (m.type === 'devices') {
      set({ llApi: m.api, llDevices: m.devices });
      // primeira vez: escolhe a única placa (ou a primeira) sozinho
      const s = useStore.getState();
      if (m.devices.length && !m.devices.some((d) => d.id === s.llDeviceId)) set({ llDeviceId: m.devices[0].id });
      sync();
    } else if (m.type === 'status') {
      const { type: _t, ...status } = m;
      // fechou (pedido, erro ou processo reiniciado): da próxima vez reabre e reenvia o ganho
      if (!status.running) openKey = lastMonitor = lastRig = lastIr = lastReverb = '';
      set({ llStatus: status, ...(status.running ? {} : { llMeter: null }) });
      sync();
    } else if (m.type === 'meter') {
      const { type: _t, ...meter } = m;
      set({ llMeter: meter });
    }
  });
  send({ type: 'list' });
  useStore.subscribe(sync);
}

export const refreshLowLatencyDevices = () => send({ type: 'list' });

export function setLowLatencyMuted(mute: boolean) {
  muted = mute;
  sync();
}

/** Escolhas do usuário (salvas como preferência do computador). */
export function setLowLatency(patch: { monitorEngine?: 'system' | 'low'; llDeviceId?: number; llBuffer?: number; llSafe?: boolean; llInGain?: number }) {
  useStore.getState().set(patch);
  if (patch.monitorEngine) savePref('mm.monitorEngine', patch.monitorEngine);
  if (patch.llDeviceId !== undefined) savePref('mm.llDevice', String(patch.llDeviceId));
  if (patch.llBuffer) savePref('mm.llBuffer', String(patch.llBuffer));
  if (patch.llSafe !== undefined) savePref('mm.llSafe', patch.llSafe ? '1' : '0');
  if (patch.llInGain !== undefined) savePref('mm.llInGain', String(patch.llInGain));
}

/** Abre/fecha a placa e ajusta a monitoração conforme o estado do app. */
function sync() {
  const s = useStore.getState();
  // aberta enquanto a entrada do app está ligada e o motor de baixa latência está escolhido
  const want = s.llAvailable && s.monitorEngine === 'low' && s.inputOpen && s.llDeviceId !== null;
  // taxa: a mesma em que a entrada do app (Windows/WDM) está rodando. O ASIO muda a taxa da placa inteira; numa
  // taxa diferente, a entrada normal do sistema (por onde o app grava) para de funcionar
  const dev0 = s.llDevices.find((d) => d.id === s.llDeviceId);
  const sysRate = s.inputRate ?? s.appRate ?? 0;
  const rate = dev0 && dev0.rates.includes(sysRate) ? sysRate : dev0?.preferredRate ?? 0;
  const key = want ? `${s.llDeviceId}:${s.llBuffer}:${s.llSafe}:${rate}` : '';
  if (key !== openKey) {
    if (key) {
      // placa fora da lista (ainda não listada): abre quando ela aparecer, mas segue ajustando ganho e rack abaixo
      if (dev0) {
        openKey = key;
        send({ type: 'start', deviceId: dev0.id, buffer: s.llBuffer, safety: s.llSafe ? 1 : 0, rate });
      }
    } else {
      openKey = '';
      if (s.llStatus.running) send({ type: 'stop' });
    }
  }
  // ganho: o mesmo que a monitoração normal respeitaria (trilha de áudio selecionada, volume e mudo dela)
  const t = s.project.tracks.find((x) => x.id === s.selectedTrackId);
  const on = want && s.monitor && !muted && t?.kind === 'audio' && !t.mute;
  const gain = on ? faderGain(t.volume) : 0;
  if (s.llStatus.running) syncRig(t, s.llStatus.rate);
  const input = 10 ** (s.llInGain / 20);
  const m = `${s.inputChannel}:${input.toFixed(5)}:${gain.toFixed(4)}`;
  if (m !== lastMonitor) {
    lastMonitor = m;
    send({ type: 'monitor', channel: s.inputChannel, input, gain });
  }
}

/**
 * Fila de envio dos IRs em pedaços: um pedaço a cada CHUNK_MS (o processo de áudio desserializa cada um sem
 * atrasar o callback). Um envio novo do mesmo tipo (caixa ou reverb) descarta o que sobrou do anterior.
 */
const CHUNK = 16384;
const CHUNK_MS = 4;
const queues = new Map<string, HostRequest[]>();
let pump = 0;
let nextId = 0;
function sendIr(kind: 'cab' | 'reverb', arrays: (Float32Array | null)[], done: (ids: (string | null)[]) => HostRequest) {
  const q: HostRequest[] = [];
  const ids = arrays.map((a) => {
    if (!a) return null;
    const id = `${kind}${nextId++}`;
    for (let o = 0; o < a.length; o += CHUNK) q.push({ type: 'chunk', id, offset: o, total: a.length, data: a.slice(o, o + CHUNK) });
    return id;
  });
  q.push(done(ids));
  queues.set(kind, q);
  if (!pump) pump = window.setInterval(() => {
    let left = false;
    for (const q of queues.values()) {
      const m = q.shift();
      if (m) send(m);
      left ||= q.length > 0;
    }
    if (!left) {
      clearInterval(pump);
      pump = 0;
    }
  }, CHUNK_MS);
}

/** Manda o rack (e os IRs, se mudaram) da trilha monitorada. */
function syncRig(t: Track | undefined, rate: number) {
  const a = t?.kind === 'audio' && t.amp?.on ? t.amp : null;
  const p = useStore.getState().project;
  const get = (id: string) => engine.buffers.get(id);
  const r = a ? toRtRig(a, rate, p.bpm, p.key, get) : null;
  if (a && r?.cab && r.cab.irKey !== lastIr) {
    lastIr = r.cab.irKey;
    const key = lastIr;
    const irs = cabIrs(a, rate, get);
    const na = irs.a?.length ?? 0;
    sendIr('cab', [...(irs.a ?? []), ...(irs.b ?? [])], (ids) => ({
      type: 'ir',
      key,
      a: irs.a ? (ids.slice(0, na) as string[]) : null,
      b: irs.b ? (ids.slice(na) as string[]) : null,
    }));
  }
  // reverb ligado: a IR do tipo/tempo escolhidos (gerada aqui, como no rack do app), com a normalização do
  // ConvolverNode; a chave é a mesma que o pedal calcula lá (taxa|tipo|passo do tempo)
  const rk = r && reverbKeyOf(r, rate);
  if (rk && rk !== lastReverb) {
    lastReverb = rk;
    const ir = reverbIrData(rk);
    sendIr('reverb', [ir.l, ir.r], ([l, rr]) => ({ type: 'reverb', key: rk, l: l!, r: rr! }));
  }
  const key = JSON.stringify(r);
  if (key !== lastRig) {
    lastRig = key;
    send({ type: 'rig', rig: r });
  }
}

/** Nomes dos efeitos ligados na trilha que a monitoração de baixa latência ainda não processa. */
export function lowLatencyMissing(t: Track | undefined): string[] {
  const a = t?.kind === 'audio' && t.amp?.on ? t.amp : null;
  if (!a) return [];
  return PEDALS.filter((d) => {
    const st = pedalOf(a, d);
    if (!st.on) return false;
    const id = d.models ? modelOf(d, st.model)!.id : d.id;
    return !(d.post ? RT_POST : RT_PEDALS).has(id);
  }).map((d) => d.name);
}

/** A monitoração está saindo pelo motor de baixa latência (o engine então não monitora pelo Chromium). */
export const lowLatencyActive = () => {
  const s = useStore.getState();
  return s.monitorEngine === 'low' && s.llStatus.running;
};
