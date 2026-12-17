// MIDI learn: botões, knobs e faders de um controlador MIDI ligados a parâmetros do app. Cada mapeamento aponta
// para um parâmetro (o "alvo", ex.: volume da trilha X), não para um elemento da tela: funciona com o painel fechado
// e fica salvo no projeto (Project.midiMap). Os controles da tela marcam o alvo deles com o atributo `data-midi`.
import { useStore } from '../store';
import { MidiBinding } from '../types';
import { PEDALS, pedalDefaults, pedalOf } from './amp';
import { engine } from './engine';

/** Ids dos alvos (os mesmos dos atributos `data-midi` dos controles). */
export const midiTarget = {
  play: 'transport:play',
  record: 'transport:record',
  loop: 'transport:loop',
  metronome: 'transport:metronome',
  volume: (track: string) => `track:${track}:volume`,
  pan: (track: string) => `track:${track}:pan`,
  mute: (track: string) => `track:${track}:mute`,
  solo: (track: string) => `track:${track}:solo`,
  send: (track: string, send: string) => `send:${track}:${send}`,
  amp: (track: string, knob: string) => `amp:${track}:${knob}`,
  pedalOn: (track: string, pedal: string) => `pedalOn:${track}:${pedal}`,
  pedal: (track: string, pedal: string, i: number) => `pedal:${track}:${pedal}:${i}`,
  clip: (clip: string) => `clip:${clip}`,
  scene: (slot: number) => `scene:${slot}`,
  recClip: (track: string, slot: number) => `rec:${track}:${slot}`,
  overdub: (clip: string) => `dub:${clip}`,
  stopAll: 'session:stop',
  sessionRec: 'session:rec',
};

/** 'range' = valor contínuo (knob, fader); 'trigger' = ação a cada aperto (play, mute, disparar clipe). */
export function targetKind(target: string): 'range' | 'trigger' {
  const [kind, , what] = target.split(':');
  if (kind === 'send' || kind === 'amp' || kind === 'pedal') return 'range';
  if (kind === 'track') return what === 'volume' || what === 'pan' ? 'range' : 'trigger';
  return 'trigger';
}

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** Rótulo curto de um mapeamento: "CC 21" ou "C3" (com o canal se não for o 1). */
export function bindingLabel(b: MidiBinding) {
  const what = b.type === 'cc' ? `CC ${b.num}` : `${NOTE_NAMES[b.num % 12]}${Math.floor(b.num / 12) - 1}`;
  return b.ch ? `${what} ·${b.ch + 1}` : what;
}

// ---------- Aplicar ----------

/** Último valor de cada CC (para disparar ações só na subida, quando o botão passa da metade). */
const lastCc = new Map<string, number>();
/** Valores contínuos esperando para entrar no projeto (um por alvo, juntados a cada ~16 ms). */
const pending = new Map<string, number>();
let flushTimer = 0;
/** Último movimento de cada alvo: um gesto contínuo no controlador vira uma única etapa de desfazer. */
const lastMove = new Map<string, number>();

function setRange(target: string, v: number) {
  const now = performance.now();
  if (now - (lastMove.get(target) ?? 0) > 400) useStore.getState().snapshot();
  lastMove.set(target, now);
  pending.set(target, v);
  if (!flushTimer) flushTimer = window.setTimeout(flush, 16);
}

function flush() {
  flushTimer = 0;
  const all = [...pending];
  pending.clear();
  for (const [target, v] of all) applyRange(target, v);
}

function applyRange(target: string, v: number) {
  const [kind, id, what, extra] = target.split(':');
  const s = useStore.getState();
  const track = s.project.tracks.find((t) => t.id === id);
  if (!track) return;
  if (kind === 'track') {
    if (what === 'volume') s.updateTrack(id, { volume: v }, false);
    else if (what === 'pan') s.updateTrack(id, { pan: Math.round((v * 2 - 1) * 100) / 100 }, false);
  } else if (kind === 'send') {
    s.updateTrack(id, { sends: { ...track.sends, [what]: v } }, false);
  } else if (kind === 'amp' && track.amp) {
    s.updateTrack(id, { amp: { ...track.amp, knobs: { ...track.amp.knobs, [what]: v } } }, false);
  } else if (kind === 'pedal' && track.amp) {
    const d = PEDALS.find((x) => x.id === what);
    if (!d) return;
    const ps = pedalOf(track.amp, d);
    const i = +extra;
    const p = pedalDefaults(d, ps.model).map((def, j) => (j === i ? v : ps.p[j] ?? def));
    s.updateTrack(id, { amp: { ...track.amp, pedals: { ...track.amp.pedals, [what]: { ...ps, p } } } }, false);
  }
}

function trigger(target: string) {
  const [kind, id, what] = target.split(':');
  const s = useStore.getState();
  if (kind === 'transport') {
    if (id === 'play') engine.toggle();
    else if (id === 'record') void engine.toggleRecord();
    else if (id === 'loop') s.toggleLoop(engine.getBeat());
    else if (id === 'metronome') s.update((p) => ({ ...p, metronome: !p.metronome }), false);
  } else if (kind === 'track') {
    const t = s.project.tracks.find((x) => x.id === id);
    if (t && what === 'mute') s.updateTrack(id, { mute: !t.mute });
    else if (t && what === 'solo') s.updateTrack(id, { solo: !t.solo });
  } else if (kind === 'pedalOn') {
    const t = s.project.tracks.find((x) => x.id === id);
    const d = PEDALS.find((x) => x.id === what);
    if (!t?.amp || !d) return;
    const ps = pedalOf(t.amp, d);
    s.updateTrack(id, { amp: { ...t.amp, pedals: { ...t.amp.pedals, [what]: { ...ps, on: !ps.on } } } });
  } else if (kind === 'clip') {
    const c = s.project.clips?.find((x) => x.id === id);
    if (c) engine.launchClip(c.trackId, c.id);
  } else if (kind === 'rec') void engine.recordClip(id, +what);
  else if (kind === 'dub') engine.toggleOverdub(id);
  else if (kind === 'scene') engine.launchScene(+id);
  else if (kind === 'session') {
    if (id === 'rec') engine.toggleSessionRec();
    else engine.stopAllClips();
  }
}

// ---------- Mensagens do controlador ----------

/**
 * Trata uma mensagem MIDI recebida: no MIDI learn, liga o controle ao alvo escolhido; fora dele, aplica os
 * mapeamentos. Devolve true se a mensagem foi usada (aí a nota não toca o instrumento).
 */
export function handleMidi(data: Uint8Array): boolean {
  const [status, num, val] = data;
  const cmd = status & 0xf0, ch = status & 0x0f;
  let type: 'cc' | 'note';
  let value: number;
  if (cmd === 0xb0) [type, value] = ['cc', val];
  else if (cmd === 0x90 || cmd === 0x80) [type, value] = ['note', cmd === 0x90 ? val : 0];
  else return false;
  const key = `${type}:${ch}:${num}`;
  const prevCc = lastCc.get(key) ?? 0;
  if (type === 'cc') lastCc.set(key, value);

  const s = useStore.getState();
  const learn = s.midiLearn;
  if (learn.on && learn.target) {
    // a nota solta (ou o CC voltando a zero) logo depois de ligar não conta como outro aperto
    if (type === 'note' && value === 0) return true;
    bind({ target: learn.target, type, ch, num });
    s.set({ midiLearn: { on: true, target: null } });
    return true;
  }

  const b = s.project.midiMap?.find((m) => m.type === type && m.ch === ch && m.num === num);
  if (!b) return false;
  if (targetKind(b.target) === 'range') {
    if (type === 'cc' || value > 0) setRange(b.target, value / 127);
  } else if (type === 'note' ? value > 0 : value >= 64 && prevCc < 64) trigger(b.target);
  return true;
}

/** Liga o controle ao alvo (o controle e o alvo deixam de ter outros mapeamentos). */
export function bind(b: MidiBinding) {
  useStore.getState().update((p) => ({
    ...p,
    midiMap: [...(p.midiMap ?? []).filter((m) => m.target !== b.target && !(m.type === b.type && m.ch === b.ch && m.num === b.num)), b],
  }));
}

export function unbind(target: string) {
  useStore.getState().update((p) => ({ ...p, midiMap: (p.midiMap ?? []).filter((m) => m.target !== target) }));
}

export function clearBindings() {
  useStore.getState().update((p) => ({ ...p, midiMap: [] }));
}
