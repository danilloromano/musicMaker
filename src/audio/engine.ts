import { tr } from '../i18n';
import { ClipPlay, pref, savePref, useStore } from '../store';
import { MasterSettings, barBeats, barClicks, meterOf, Note, Project, Region, Track, freezeKey, projectEnd, regionGainAt, regionLen, uid, hasFollow, followTarget, followScenes, Tempo, beatAt, beatAfter, bpmAt, secAt } from '../types';
import { PRESETS, Voice, loadInstruments, playDrum, startVoice, triggerNote } from './instruments';
import { loadDrumSamples, warmDrumKit } from './drumKit';
import { DEFAULT_MASTER, ensureWorklets, masterOf } from './master';
import { Analysis, analyze } from './analysis';
import { ExportReport, encodeExport, finishMaster } from './export';
import { Mixer } from './mixer';
import { audibleSet } from './routing';
import { makeZip } from './zip';
import { saveBufferLocal, saveProjectLocal } from './persist';
import { Recorder } from './recorder';
import { Held, arpStep, playedNotes } from './arp';
import { withLoading } from '../loading';
import { addRecordedTakes, trackTakes } from './takes';
import { SessionMute, SessionSeg, writeSessionTake } from './sessionRecord';
import { applyWarped, needsWarp, renderWarp, warpId } from './warp';
import { fxLanes, isRigParam } from './fxAuto';
import { IrEntry, addIrFiles, loadIrBuffer } from './irLibrary';
import { applyStretched, needsStretch, regionTempo, retimeAudio, retimeTo, stretchBuffer, stretchedId } from './tempo';
import { micSettingsPath } from '../platform';
import { lowLatencyActive, setLowLatencyMuted } from './lowLatency';

/** Cliques da contagem antes de gravar (um por tempo). */
const COUNT_IN_CLICKS = 4;

const LOOKAHEAD = 0.2; // s de antecedência com que as notas são agendadas (folga para a interface ocupada)
const TICK_MS = 25;

export const RATES = [44100, 48000] as const;

/**
 * Taxa em que o app deve rodar: a escolhida pelo usuário ou, no automático, a da placa de entrada usada por
 * último. undefined = a do sistema (a da saída padrão).
 */
export function wantedRate(setting = useStore.getState().rateSetting): number | undefined {
  if (setting !== 'auto') return +setting;
  const r = +(pref('mm.deviceRate') ?? 0);
  return (RATES as readonly number[]).includes(r) ? r : undefined;
}

class Engine {
  ctx!: AudioContext;
  mixer!: Mixer;
  ready = false;
  buffers = new Map<string, AudioBuffer>();

  private playing = false;
  private position = 0; // em tempos, quando parado
  private startTime = 0;
  private startBeat = 0;
  private scheduledUntil = 0;
  private timer = 0;
  /** BPM do começo da música (Session View e conversões sem posição) */
  private bpm = 120;
  /** andamento da música (com as mudanças ao longo dela): é por ele que tempo da música vira segundo */
  private tempo: Tempo = 120;
  private sources: AudioBufferSourceNode[] = [];
  private live = new Map<string, Voice>();
  private preview: GainNode | null = null;
  /** A/B: saída da mix e da referência (só uma fica aberta) */
  private mixOut!: GainNode;
  private refOut!: GainNode;
  /** ganho da referência para igualar o volume ao da mix */
  private refTrim!: GainNode;

  private recorder: Recorder | null = null;
  private recNotes: Note[] = [];
  /** gravação de áudio em loop: início (relógio e tempo) de cada volta depois da primeira */
  private recPasses: { t: number; beat: number }[] = [];
  private recHeld = new Map<number, { start: number; vel: number }>();
  /**
   * Punch-in: a trilha que está sendo regravada fica muda dentro do trecho (o take antigo some enquanto o
   * novo é tocado). Áudio passa por `punchDuck` (ganho que fecha no trecho); notas no trecho não são tocadas.
   */
  private punchMute: { trackId: string; start: number; end: number } | null = null;
  private punchDuck: GainNode | null = null;

  /** Cria o contexto de áudio na primeira interação do usuário. */
  ensure() {
    if (!this.ready) {
      // roda na mesma taxa da placa (44100 ou 48000): sem conversão no caminho, menos atraso ao monitorar
      const sampleRate = wantedRate();
      try {
        this.ctx = new AudioContext({ latencyHint: 'interactive', ...(sampleRate ? { sampleRate } : {}) });
      } catch {
        this.ctx = new AudioContext({ latencyHint: 'interactive' });
      }
      useStore.getState().set({ appRate: this.ctx.sampleRate });
      if (useStore.getState().outputDeviceId) queueMicrotask(() => void this.applyOutput());
      this.mixOut = this.ctx.createGain();
      this.mixOut.connect(this.ctx.destination);
      this.refOut = this.ctx.createGain();
      this.refOut.gain.value = 0;
      this.refTrim = this.ctx.createGain();
      this.refTrim.connect(this.refOut).connect(this.ctx.destination);
      warmDrumKit(this.ctx);
      void loadInstruments(this.ctx, useStore.getState().project.tracks.map((t) => t.instrument));
      this.mixer = new Mixer(this.ctx, this.mixOut, (id) => this.buffers.get(id));
      const p = useStore.getState().project;
      this.bpm = p.bpm;
      this.tempo = { bpm: p.bpm, tempoChanges: p.tempoChanges };
      this.mixer.sync(p);
      this.mixer.chain.update(masterOf(p.master));

      // entrada de áudio: tudo que chega da placa passa por inputBus (mono)
      this.inputBus = this.ctx.createGain();
      this.inputAnalyser = this.ctx.createAnalyser();
      this.inputAnalyser.fftSize = 1024;
      this.monitorGain = this.ctx.createGain();
      this.inputBus.connect(this.inputAnalyser);
      this.inputBus.connect(this.monitorGain);
      // afinador: janela de ~170 ms (cobre alguns períodos até do Si grave do baixo de 5 cordas)
      this.tunerAnalyser = this.ctx.createAnalyser();
      this.tunerAnalyser.fftSize = 8192;
      this.inputBus.connect(this.tunerAnalyser);

      useStore.subscribe((s, prev) => {
        const a = s.project, b = prev.project;
        if (a.bpm !== b.bpm || a.tempoChanges !== b.tempoChanges) this.retime(a);
        // instrumento novo numa trilha: carrega as gravações dele
        if (a.tracks !== b.tracks) void loadInstruments(this.ctx, a.tracks.map((t) => t.instrument));
        if (a.tracks !== b.tracks || a.bpm !== b.bpm || a.tempoChanges !== b.tempoChanges || a.sends !== b.sends || a.key !== b.key) {
          this.mixer.sync(a);
          // tocando: reagenda a automação (curva editada, trilha ligada/desligada, andamento)
          if (this.playing) this.mixer.automate(a, this.getBeat(), this.ctx.currentTime, (beat) => this.timeAt(beat));
        }
        // trilha que passou a tocar congelada ou ao vivo (congelou, descongelou, mudou depois de congelar):
        // remonta o rack e, tocando, recomeça no mesmo ponto para trocar o que está agendado
        const frozen = this.frozenSig(a);
        if (frozen !== this.lastFrozen) {
          this.lastFrozen = frozen;
          this.mixer.sync(a);
          queueMicrotask(() => this.restartPlayback());
        }
        if (a.master !== b.master) this.mixer.chain.update(masterOf(a.master));
        if (a.regions !== b.regions || a.takes !== b.takes || a.clips !== b.clips) this.queueStretch();
        if (s.abRef !== prev.abRef || s.abMatch !== prev.abMatch || s.refAnalysis !== prev.refAnalysis || s.mixAnalysis !== prev.mixAnalysis) this.applyAB();
        this.routeMonitor();
      });
      this.ready = true;
      this.queueStretch();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Andamento mudou (BPM do começo ou mudanças ao longo da música): tocando, continua do ponto em que está. */
  private retime(p: Project) {
    if (this.playing) {
      const now = this.ctx.currentTime;
      if (now >= this.startTime) {
        this.startBeat = this.beatAtTime(now);
        this.startTime = now;
      }
    }
    this.bpm = p.bpm;
    this.tempo = { bpm: p.bpm, tempoChanges: p.tempoChanges };
  }

  getBeat(): number {
    if (!this.playing) return this.position;
    const now = this.ctx.currentTime;
    // volta do loop já agendada mas ainda não alcançada: continua no trecho anterior
    const seg = this.prevSeg && now < this.startTime ? this.prevSeg : { t: this.startTime, b: this.startBeat };
    return Math.max(0, beatAt(this.tempo, secAt(this.tempo, seg.b) + now - seg.t));
  }

  /** Andamento no ponto que está tocando agora. */
  bpmNow(): number {
    return bpmAt(this.tempo, this.getBeat());
  }

  private timeAt(beat: number) {
    return this.startTime + secAt(this.tempo, beat) - secAt(this.tempo, this.startBeat);
  }

  /** Tempo da música que toca no instante `t` do áudio (no trecho de reprodução atual). */
  private beatAtTime(t: number) {
    return beatAt(this.tempo, secAt(this.tempo, this.startBeat) + t - this.startTime);
  }

  /** Trecho de reprodução anterior à última volta do loop (até a volta acontecer de fato). */
  private prevSeg: { t: number; b: number } | null = null;

  // ---------- Áudio seguindo o andamento (ver audio/tempo.ts) ----------

  private stretchTimer = 0;
  private stretchJobs = new Map<string, Promise<void>>();

  /** Agenda a verificação (mudanças seguidas de BPM, como digitar 1-2-0, viram uma só). */
  private queueStretch() {
    clearTimeout(this.stretchTimer);
    this.stretchTimer = window.setTimeout(() => this.syncStretch(), 250);
  }

  /** Estica, em segundo plano, o áudio das regiões que não está na proporção pedida pelo andamento. */
  private syncStretch() {
    const p = useStore.getState().project;
    // música com mudanças de BPM: região movida para um trecho de outro andamento é esticada para ele
    const fitted = retimeTo(p, {});
    if (fitted !== p) {
      useStore.getState().update(() => fitted, false);
      return; // a mudança chama esta verificação de novo
    }
    const todo = new Map<string, { src: string; ratio: number }>();
    for (const r of [...p.regions, ...(p.takes ?? []), ...(p.clips ?? [])]) {
      if (!needsStretch(r)) continue;
      const id = stretchedId(r.src!.bufferId, r.src!.ratio);
      todo.set(id, { src: r.src!.bufferId, ratio: r.src!.ratio });
    }
    const fresh: Promise<void>[] = [];
    for (const [id, { src, ratio }] of todo) {
      const apply = () => useStore.getState().update((pr) => applyStretched(pr, src, ratio, id), false);
      if (this.buffers.has(id)) {
        apply();
        continue;
      }
      if (this.stretchJobs.has(id)) continue;
      const orig = this.buffers.get(src);
      if (!orig) continue;
      const job = stretchBuffer(orig, ratio)
        .then((buf) => {
          this.buffers.set(id, buf);
          void saveBufferLocal(id, buf);
          apply();
        })
        .catch((e) => console.warn('Não foi possível ajustar o áudio ao andamento', e))
        .finally(() => this.stretchJobs.delete(id));
      this.stretchJobs.set(id, job);
      fresh.push(job);
    }
    // regiões e clipes com marcadores de warp: o áudio é renderizado trecho a trecho a partir do original
    const warped = new Set<string>();
    for (const r of [...p.regions, ...(p.takes ?? []), ...(p.clips ?? [])]) {
      const rt = regionTempo(p, r);
      if (!r.warp || !needsWarp(r, rt)) continue;
      const id = warpId(r.warp, rt);
      if (warped.has(id)) continue; // pedaços da mesma região dividida usam o mesmo áudio
      warped.add(id);
      const apply = () => useStore.getState().update((pr) => applyWarped(pr, id), false);
      if (this.buffers.has(id)) {
        apply();
        continue;
      }
      const orig = this.buffers.get(r.warp.src);
      if (this.stretchJobs.has(id) || !orig) continue;
      const job = renderWarp(orig, r.warp.markers, rt)
        .then((buf) => {
          this.buffers.set(id, buf);
          void saveBufferLocal(id, buf);
          apply();
        })
        .catch((e) => console.warn('Não foi possível aplicar os marcadores de warp', e))
        .finally(() => this.stretchJobs.delete(id));
      this.stretchJobs.set(id, job);
      fresh.push(job);
    }
    // a nave só aparece se demorar
    if (fresh.length) {
      const all = Promise.all(fresh);
      const slow = setTimeout(() => void withLoading(tr().engine.retiming, () => all), 300);
      void all.then(() => clearTimeout(slow));
    }
  }

  /** Espera o áudio terminar de se ajustar ao andamento (antes de exportar ou congelar). */
  async whenStretched() {
    if (!this.ready) return;
    clearTimeout(this.stretchTimer);
    this.syncStretch();
    while (this.stretchJobs.size) await Promise.all([...this.stretchJobs.values()]);
  }

  /** Instrumentos (e bateria gravada) já carregados para o conjunto atual de trilhas. */
  private loadedSig = '';
  /** Play pedido enquanto os sons carregavam (o número muda se o usuário parar antes). */
  private pendingPlay = 0;

  /**
   * Garante que as gravações dos instrumentos do projeto estão prontas antes de tocar. Devolve null se já
   * estão; senão, a promessa do carregamento. Começar a tocar com elas carregando fazia a música engasgar
   * (a decodificação disputa o processador com o agendamento das notas) e as primeiras notas saírem com o
   * timbre de reserva.
   */
  private preload(): Promise<unknown> | null {
    const tracks = useStore.getState().project.tracks;
    const drums = tracks.some((t) => t.kind === 'drums');
    const sig = (drums ? 'd|' : '') + [...new Set(tracks.map((t) => t.instrument))].sort().join(',');
    if (sig === this.loadedSig) return null;
    return Promise.all([drums ? loadDrumSamples(this.ctx) : null, loadInstruments(this.ctx, tracks.map((t) => t.instrument))]).finally(() => {
      this.loadedSig = sig; // se falhou, toca com o timbre de reserva (não fica tentando a cada play)
    });
  }

  /** Começa a tocar do cursor. `delay` = segundos até o início (a contagem antes de gravar usa um compasso). */
  play(delay = 0.06) {
    this.ensure();
    if (this.playing) return;
    const wait = this.preload();
    if (wait) {
      const id = ++this.pendingPlay;
      const done = wait.catch(() => {});
      // a nave de carregamento só aparece se demorar (o mais comum é já estar quase pronto)
      const slow = setTimeout(() => void withLoading(tr().engine.loadingInstruments, () => done), 250);
      void done.then(() => {
        clearTimeout(slow);
        if (id === this.pendingPlay && !this.playing) this.play(delay);
      });
      return;
    }
    this.stopPreview();
    this.startBeat = this.position;
    this.startTime = this.ctx.currentTime + delay;
    this.prevSeg = null;
    this.scheduledUntil = this.startBeat;
    this.playing = true;
    this.startSession();
    this.mixer.chain.reset(); // o LUFS integrado mede a partir daqui
    this.mixer.automate(useStore.getState().project, this.startBeat, this.startTime, (b) => this.timeAt(b));
    this.startAudioRegions(this.startTime);
    // treino de velocidade: começa do andamento atual (mover o cursor no meio do treino não o reinicia)
    if (!this.seeking) this.trainBase = useStore.getState().metro.trainer.on ? useStore.getState().project.bpm : null;
    if (!this.seeking) this.trainAcc = 0;
    this.trainLast = this.startTime;
    this.timer = window.setInterval(() => this.tick(), TICK_MS);
    this.tick();
    useStore.getState().set({ playing: true });
  }

  // ---------- Treino de velocidade ----------

  /** andamento em que o treino começou (null = sem treino) */
  private trainBase: number | null = null;
  private trainAcc = 0; // tempos tocados desde o último aumento
  private trainLast = 0;
  private seeking = false;

  /** A cada N compassos tocados, sobe o andamento (até o limite). */
  private trainTick() {
    const s = useStore.getState();
    if (this.trainBase === null || s.recording) return;
    const tr = s.metro.trainer;
    const now = this.ctx.currentTime;
    if (now <= this.trainLast) return;
    this.trainAcc += ((now - this.trainLast) * this.bpm) / 60;
    this.trainLast = now;
    const need = Math.max(1, tr.every) * barBeats(s.project);
    if (this.trainAcc < need) return;
    this.trainAcc -= need;
    const next = Math.min(Math.max(tr.max, this.trainBase), s.project.bpm + tr.step);
    if (next > s.project.bpm) s.update((p) => retimeAudio(p, next), false);
  }

  /** Fim do treino: volta ao andamento em que começou. */
  private endTraining() {
    const base = this.trainBase;
    this.trainBase = null;
    if (base !== null && useStore.getState().project.bpm !== base) useStore.getState().update((p) => retimeAudio(p, base), false);
  }

  stop() {
    this.pendingPlay++; // cancela um play que esperava os sons carregarem
    this.stopOverdub();
    if (useStore.getState().clipRec) {
      if (this.playing) this.finishClipRecord();
      else this.cancelClipRecord();
    }
    // depois do overdub e do clipe gravando: a timeline recebe o áudio/as notas finais deles
    if (this.sessRec && this.playing) this.finishSessionRec();
    this.sessRec = null;
    if (useStore.getState().recording) this.finishRecording();
    if (!this.playing) {
      // clipes pedidos com o transporte parado (esperando o play) são cancelados
      if (Object.keys(useStore.getState().session).length) useStore.getState().set({ session: {} });
      return;
    }
    this.position = this.getBeat();
    this.playing = false;
    clearInterval(this.timer);
    this.mixer.stopAutomation(useStore.getState().project, this.position);
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* já terminou */
      }
    }
    this.sources = [];
    this.stopSession();
    this.punchMute = null;
    this.punchDuck?.disconnect();
    this.punchDuck = null;
    if (!this.seeking) this.endTraining();
    useStore.getState().set({ playing: false });
  }

  toggle() {
    if (this.playing) this.stop();
    else this.play();
  }

  seek(beat: number) {
    if (useStore.getState().recording) return;
    const was = this.playing;
    this.seeking = true;
    if (was) this.stop();
    this.position = Math.max(0, beat);
    if (was) this.play();
    this.seeking = false;
    if (!was && this.ready) {
      // parado: os parâmetros automatizados assumem o valor da curva no cursor
      this.mixer.cursor = this.position;
      this.mixer.sync(useStore.getState().project);
    }
  }

  /** A/B: abre a saída da mix ou da referência (transição curta) e ajusta o volume da referência. */
  private applyAB() {
    if (!this.ready) return;
    const s = useStore.getState();
    const now = this.ctx.currentTime;
    const ref = s.abRef && !!s.project.reference;
    this.mixOut.gain.setTargetAtTime(ref ? 0 : 1, now, 0.01);
    this.refOut.gain.setTargetAtTime(ref ? 1 : 0, now, 0.01);
    // igualar volume: a referência fica no loudness da mix (medido na análise ou, sem ela, ao vivo)
    const mixL = s.mixAnalysis?.lufs ?? this.mixer.chain.reading?.integrated;
    const refL = s.refAnalysis?.lufs;
    const trim = s.abMatch && mixL !== undefined && refL !== undefined && Number.isFinite(mixL) && Number.isFinite(refL) ? 10 ** ((mixL - refL) / 20) : 1;
    this.refTrim.gain.setTargetAtTime(Math.min(4, trim), now, 0.01);
  }

  /** Carrega uma música de referência (A/B): guarda o áudio, analisa e liga ao projeto. */
  async importReference(file: File) {
    this.ensure();
    const buf = await withLoading(tr().engine.loadingReference, async () => this.ctx.decodeAudioData(await file.arrayBuffer()));
    const bufferId = uid();
    this.buffers.set(bufferId, buf);
    void saveBufferLocal(bufferId, buf);
    const s = useStore.getState();
    s.update((p) => ({ ...p, reference: { bufferId, name: file.name.replace(/.[^.]+$/, '') } }));
    s.set({ refAnalysis: null });
    await this.analyzeReference();
  }

  /** Analisa a referência carregada (se ainda não foi analisada). */
  async analyzeReference() {
    const s = useStore.getState();
    const buf = s.project.reference && this.buffers.get(s.project.reference.bufferId);
    if (!buf) return;
    const r = buf.numberOfChannels > 1 ? buf.getChannelData(1) : buf.getChannelData(0);
    const a = await analyze(buf.getChannelData(0), r, buf.sampleRate);
    useStore.getState().set({ refAnalysis: a });
  }

  /** Agenda as regiões de áudio a partir do instante `ref` (o início da reprodução ou de uma volta do loop). */
  private startAudioRegions(ref: number) {
    const { project } = useStore.getState();
    // referência (A/B): toca junto, alinhada ao começo da música
    const refBuf = project.reference && this.buffers.get(project.reference.bufferId);
    if (refBuf) {
      const at = this.timeAt(0);
      const late = Math.max(0, ref - at);
      const src = playAudioRegion(this.ctx, this.refTrim, { id: 'ref', trackId: '', name: '', start: 0, length: 0, offset: 0, duration: refBuf.duration }, refBuf, Math.max(at, ref), late);
      if (src) this.sources.push(src);
      this.applyAB();
    }
    const frozen = new Set<string>();
    this.arrSrc = [];
    for (const t of project.tracks) {
      const buf = this.mixer.frozenOf(project, t);
      const strip = this.mixer.strips.get(t.id);
      if (!buf || !strip || this.override.has(t.id)) continue;
      frozen.add(t.id);
      const at = this.timeAt(0);
      const src = playAudioRegion(this.ctx, strip.input, frozenRegion(t, buf), buf, Math.max(at, ref), Math.max(0, ref - at));
      if (src) {
        this.sources.push(src);
        this.arrSrc.push({ trackId: t.id, src });
      }
    }
    for (const r of project.regions) {
      const buf = r.bufferId && this.buffers.get(r.bufferId);
      const strip = this.mixer.strips.get(r.trackId);
      // trilha tocando clipes da Session View: o arranjo dela fica mudo
      if (!buf || !strip || frozen.has(r.trackId) || this.override.has(r.trackId)) continue;
      const at = this.timeAt(r.start);
      const late = Math.max(0, ref - at);
      const dest = this.punchDuck && this.punchMute?.trackId === r.trackId ? this.punchDuck : strip.input;
      const src = playAudioRegion(this.ctx, dest, r, buf, Math.max(at, ref), late);
      if (src) {
        this.sources.push(src);
        this.arrSrc.push({ trackId: r.trackId, src });
      }
    }
  }

  /** Loop ativo para a reprodução atual (não vale durante a gravação nem se a música começou depois do trecho). */
  private activeLoop() {
    const s = useStore.getState();
    const l = s.project.loop;
    // gravando: o loop só vale para áudio sem punch-in (cada volta vira um take); MIDI e punch tocam reto
    if (!l?.on || (s.sessionRec && this.playing) || (s.recording && (s.recording.punch || !this.recorder)) || l.end - l.start < 0.25 || this.startBeat >= l.end) return null;
    return l;
  }

  private tick() {
    this.trainTick();
    // automação dos efeitos (EQ, compressor, amp, pedais): aplicada aos poucos, no ponto que está tocando
    if (this.playing) this.mixer.tickAuto(useStore.getState().project, this.getBeat());
    // fim do trecho de punch-in: encerra a gravação (a música continua tocando). Espera a latência da placa e
    // um pouco mais passar do fim, para o áudio do finzinho do trecho já ter chegado ao gravador.
    const punch = useStore.getState().recording?.punch;
    const tail = ((this.ctx.baseLatency + (this.ctx.outputLatency || 0) + 0.15) * this.bpmNow()) / 60;
    if (punch && this.getBeat() >= punch.end + tail) this.finishRecording();
    // fim da gravação do clipe (no áudio, espera a latência para o finzinho chegar ao gravador)
    const cr = useStore.getState().clipRec;
    if (cr?.stopAt !== undefined && this.contBeat() >= cr.stopAt + (this.clipRecorder ? tail : 0)) this.finishClipRecord();
    this.dubTick(tail);
    let loop = this.activeLoop();
    let until = this.beatAtTime(this.ctx.currentTime + LOOKAHEAD);
    // agenda até o fim do trecho e já emenda a próxima volta, sem buraco no som
    for (let guard = 0; loop && until >= loop.end && guard < 8; guard++) {
      this.schedule(this.scheduledUntil, loop.end);
      const wrap = Math.max(this.timeAt(loop.end), this.ctx.currentTime + 0.02);
      for (const s of this.sources) {
        try {
          s.stop(wrap);
        } catch {
          /* já terminou */
        }
      }
      this.sources = [];
      this.prevSeg = { t: this.startTime, b: this.startBeat };
      // o tempo contínuo da sessão segue em frente: os clipes não voltam junto com o loop
      this.prevOff = this.contOff;
      this.contOff += loop.end - loop.start;
      if (this.recorder && useStore.getState().recording) this.recPasses.push({ t: wrap, beat: loop.start });
      this.startTime = wrap;
      this.startBeat = loop.start;
      this.scheduledUntil = loop.start;
      this.mixer.automate(useStore.getState().project, loop.start, wrap, (b) => this.timeAt(b));
      this.startAudioRegions(wrap);
      until = this.beatAtTime(this.ctx.currentTime + LOOKAHEAD);
      loop = this.activeLoop();
    }
    this.schedule(this.scheduledUntil, until);
  }

  /** Agenda notas e cliques do metrônomo no intervalo [from, until) em tempos. */
  private schedule(from: number, until: number) {
    if (until <= from) return;
    const { project } = useStore.getState();
    const tracks = new Map(project.tracks.map((t) => [t.id, t]));
    // antes do arranjo: um clipe que começa neste trecho já tira a trilha do arranjo
    this.scheduleSession(from + this.contOff, until + this.contOff);

    for (const r of project.regions) {
      if (!r.notes || r.start >= until || r.start + r.length <= from) continue;
      const track = tracks.get(r.trackId);
      const strip = this.mixer.strips.get(r.trackId);
      if (!track || !strip || this.mixer.frozenOf(project, track)) continue;
      const muteFrom = this.override.get(r.trackId);
      for (const n of playedNotes(r, track, bpmAt(this.tempo, r.start), project.chords)) {
        const abs = r.start + n.start;
        if (abs < from || abs >= until || n.start >= r.length) continue;
        if (muteFrom !== undefined && abs + this.contOff >= muteFrom) continue;
        const pm = this.punchMute;
        if (pm && pm.trackId === r.trackId && abs >= pm.start && abs < pm.end) continue;
        const at = this.timeAt(abs);
        const dur = this.timeAt(abs + Math.min(n.duration, r.length - n.start)) - at;
        triggerNote(this.ctx, strip.input, track.kind, track.instrument, n.pitch, at, dur, n.velocity);
      }
    }

    if (project.metronome) {
      // cliques do compasso (acento no "um", tempos fortes de cada grupo e subdivisões)
      const bb = barBeats(project);
      const clicks = barClicks(meterOf(project), useStore.getState().metro.sub);
      for (let bar = Math.floor(from / bb); bar * bb < until; bar++) {
        for (const c of clicks) {
          const b = bar * bb + c.at;
          if (b >= from - 1e-9 && b < until - 1e-9) this.click(this.timeAt(b), c.level);
        }
      }
    }
    this.scheduledUntil = until;
  }

  /** Um clique do metrônomo: 0 = o "um" do compasso, 1 = tempo, 2 = subdivisão (mais baixo). */
  private click(t: number, level: 0 | 1 | 2) {
    const osc = this.ctx.createOscillator();
    osc.frequency.value = [1600, 1000, 760][level];
    const g = this.ctx.createGain();
    const vol = useStore.getState().metro.vol * 1.25;
    g.gain.setValueAtTime([0.25, 0.2, 0.09][level] * vol + 1e-4, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  // ---------- Session View (clipes disparados) ----------

  /** tempo contínuo = tempo da timeline + contOff (cresce a cada volta do loop; prevOff vale até a volta chegar) */
  private contOff = 0;
  private prevOff = 0;
  /** trilhas que tocaram clipe nesta reprodução: o arranjo delas fica mudo a partir deste tempo contínuo */
  private override = new Map<string, number>();
  /** fontes de áudio do arranjo (por trilha) e dos clipes de áudio, para cortar na troca */
  private arrSrc: { trackId: string; src: AudioBufferSourceNode }[] = [];
  private clipSrc = new Map<string, AudioBufferSourceNode[]>();

  /** Tempo contínuo da reprodução agora (não volta no loop da timeline): é nele que os clipes contam as voltas. */
  contBeat(): number {
    if (!this.playing) return this.position;
    const pending = this.prevSeg && this.ctx.currentTime < this.startTime;
    return this.getBeat() + (pending ? this.prevOff : this.contOff);
  }

  /** Posição (em tempos) dentro do clipe, se ele está tocando agora; senão null. */
  clipBeat(clipId: string): number | null {
    if (!this.playing) return null;
    const s = useStore.getState();
    const clip = s.project.clips?.find((c) => c.id === clipId);
    const st = clip && s.session[clip.trackId];
    if (!clip || !st || st.clip !== clipId) return null;
    const len = regionLen(clip, s.project.bpm);
    const b = this.contBeat() - st.at;
    return b < 0 || len <= 0 ? null : b % len;
  }

  /** Dispara um clipe (null = para a trilha) no próximo compasso. Parado: começa a tocar com ele já no início. */
  launchClip(trackId: string, clipId: string | null) {
    this.setScene(null); // disparo avulso: a follow action de cena deixa de valer
    this.launch({ [trackId]: clipId });
  }

  /** Dispara a cena (linha) `slot`: cada trilha toca o clipe dela nessa linha; as que não têm param. */
  launchScene(slot: number) {
    const p = useStore.getState().project;
    const want: Record<string, string | null> = {};
    for (const t of p.tracks) if (t.kind !== 'bus') want[t.id] = p.clips?.find((c) => c.trackId === t.id && c.slot === slot)?.id ?? null;
    // parado, a cena começa junto com o play (startSession troca o -1 pelo tempo do começo)
    this.setScene(this.playing ? { slot, at: this.nextBar() } : { slot, at: -1 });
    this.launch(want);
  }

  /** cena que está valendo (follow actions de cena): a linha e o tempo contínuo em que ela entrou */
  private sceneNow: { slot: number; at: number } | null = null;
  /** o `at` da cena cuja follow action já foi decidida */
  private sceneDone: number | null = null;

  private setScene(sc: { slot: number; at: number } | null) {
    this.sceneNow = sc;
    this.sceneDone = null;
    const slot = sc?.slot ?? null;
    if (useStore.getState().scene !== slot) useStore.getState().set({ scene: slot });
  }

  /**
   * Follow action da cena que está valendo, se o tempo dela vence em [cf, cu): sorteia a ação A ou B e pede a troca
   * de todas as trilhas (a outra cena, ou parar tudo) para o tempo em que venceu.
   */
  private sceneFollow(cf: number, cu: number) {
    const sc = this.sceneNow;
    if (!sc || sc.at < 0 || this.sceneDone === sc.at) return;
    const s = useStore.getState();
    const f = s.project.sceneFollow?.[sc.slot];
    if (!f || (f.a === 'none' && f.b === 'none') || s.clipRec || s.overdub) return;
    const inScene = (s.project.clips ?? []).filter((c) => c.slot === sc.slot);
    const after = f.bars ? f.bars * barBeats(s.project) : Math.max(barBeats(s.project), ...inScene.map((c) => regionLen(c, this.bpm)));
    const at = sc.at + Math.max(1, Math.ceil((cf - sc.at - 1e-9) / after)) * after;
    if (at >= cu) return;
    this.sceneDone = sc.at;
    const action = Math.random() < f.chance ? f.a : f.b;
    if (action === 'none') return;
    const list = followScenes(s.project, sc.slot).map((n) => ({ id: String(n) }) as Region);
    const target = followTarget(action, { id: String(sc.slot) } as Region, list);
    const session = { ...s.session };
    for (const t of s.project.tracks) {
      if (t.kind === 'bus') continue;
      const clip = target === null ? null : (s.project.clips?.find((c) => c.trackId === t.id && c.slot === +target)?.id ?? null);
      const cur = session[t.id];
      if (!cur?.clip && !clip) continue;
      session[t.id] = { clip: cur?.clip ?? null, at: cur?.at ?? 0, next: { clip, at } };
    }
    s.set({ session });
    this.sceneNow = target === null ? null : { slot: +target, at };
    this.sceneDone = null;
    s.set({ scene: target === null ? null : +target });
  }

  /** Para todos os clipes no próximo compasso (as trilhas ficam em silêncio até voltar ao arranjo). */
  stopAllClips() {
    this.setScene(null);
    this.launch(Object.fromEntries(Object.keys(useStore.getState().session).map((id) => [id, null])));
  }

  /** Volta ao arranjo: os clipes param e todas as trilhas voltam a tocar a timeline, do mesmo ponto. */
  backToArrangement() {
    if (this.playing) this.seek(this.getBeat());
  }

  private launch(want: Record<string, string | null>) {
    this.ensure();
    const s = useStore.getState();
    const session = { ...s.session };
    if (!this.playing) {
      for (const [id, clip] of Object.entries(want)) session[id] = { clip: null, at: 0, next: { clip, at: -1 } };
      s.set({ session });
      if (Object.values(want).some(Boolean)) this.play();
      return;
    }
    const q = this.nextBar();
    for (const [id, clip] of Object.entries(want)) {
      const cur = session[id];
      if (!cur?.clip && !clip) {
        if (cur?.next) session[id] = { ...cur, next: undefined };
        continue;
      }
      session[id] = { clip: cur?.clip ?? null, at: cur?.at ?? 0, next: { clip, at: q } };
    }
    s.set({ session });
  }

  /** Começo da reprodução: os clipes pedidos com o transporte parado entram já no primeiro tempo. */
  private startSession() {
    if (this.sceneNow?.at === -1) this.sceneNow = { ...this.sceneNow, at: this.startBeat };
    else if (this.sceneNow) this.setScene(null);
    this.contOff = 0;
    this.followDone.clear();
    this.prevOff = 0;
    this.override.clear();
    this.clipSrc.clear();
    this.arrSrc = [];
    const s = useStore.getState();
    const session: Record<string, ClipPlay> = {};
    for (const [id, st] of Object.entries(s.session)) {
      if (st.next?.at !== -1 || !st.next.clip) continue;
      session[id] = { clip: st.next.clip, at: this.startBeat };
      this.override.set(id, this.startBeat);
    }
    s.set({ session });
    if (s.sessionRec) this.beginSessionRec(this.startBeat);
  }

  private stopSession() {
    this.setScene(null);
    for (const list of this.clipSrc.values()) for (const src of list) stopAt(src);
    this.clipSrc.clear();
    this.override.clear();
    this.arrSrc = [];
    if (Object.keys(useStore.getState().session).length) useStore.getState().set({ session: {} });
  }

  /** Agenda os clipes no trecho [cf, cu) do tempo contínuo, fazendo as trocas pedidas que caem nele. */
  private scheduleSession(cf: number, cu: number) {
    this.sceneFollow(cf, cu);
    const s = useStore.getState();
    const entries = Object.entries(s.session);
    if (!entries.length || cu <= cf) return;
    let session: Record<string, ClipPlay> | null = null;
    for (const [id, st] of entries) {
      const track = s.project.tracks.find((t) => t.id === id);
      const strip = this.mixer.strips.get(id);
      if (!track || !strip) continue;
      // sem troca pedida: a follow action do clipe que vence neste trecho vira a troca
      const next = st.next ?? (st.clip ? this.followNext(id, st, cf, cu) : null);
      if (next && next.at >= 0 && next.at < cu) {
        if (st.clip) this.playClip(track, strip.input, st.clip, st.at, cf, next.at);
        this.cutClip(id, next.at);
        if (next.clip && !this.override.has(id)) {
          // primeira vez que a trilha toca clipe: o arranjo dela sai de cena
          this.override.set(id, next.at);
          for (const a of this.arrSrc) if (a.trackId === id) stopAt(a.src, this.timeAt(next.at - this.contOff));
        }
        (session ??= { ...s.session })[id] = { clip: next.clip, at: next.at };
        this.sessSwitch(id, next.clip, next.at);
        if (next.clip) this.playClip(track, strip.input, next.clip, next.at, Math.max(cf, next.at), cu);
      } else if (st.clip) this.playClip(track, strip.input, st.clip, st.at, cf, cu);
    }
    if (session) s.set({ session });
  }

  /** trilha → o `at` do clipe cuja follow action já foi decidida (decide uma vez por vez que o clipe começa) */
  private followDone = new Map<string, number>();

  /**
   * Follow action do clipe que a trilha toca, se o tempo dela vence em [cf, cu): sorteia a ação A ou B e devolve a
   * troca (o clipe para onde ir, ou null = parar) no tempo em que venceu. Gravando ou fazendo overdub, não age.
   */
  private followNext(trackId: string, st: ClipPlay, cf: number, cu: number): { clip: string | null; at: number } | null {
    const s = useStore.getState();
    const clip = s.project.clips?.find((c) => c.id === st.clip);
    if (!clip?.follow || !hasFollow(clip) || this.followDone.get(trackId) === st.at) return null;
    if (s.overdub?.clipId === clip.id || s.clipRec?.trackId === trackId) return null;
    const f = clip.follow;
    const after = f.bars ? f.bars * barBeats(s.project) : regionLen(clip, this.bpm);
    if (after < 0.05) return null;
    // o primeiro vencimento que ainda não passou (mudou a follow action com o clipe tocando: o próximo)
    const at = st.at + Math.max(1, Math.ceil((cf - st.at - 1e-9) / after)) * after;
    if (at >= cu) return null;
    this.followDone.set(trackId, st.at);
    const action = Math.random() < f.chance ? f.a : f.b;
    if (action === 'none') return null;
    const list = (s.project.clips ?? []).filter((c) => c.trackId === trackId).sort((x, y) => (x.slot ?? 0) - (y.slot ?? 0));
    return { clip: followTarget(action, clip, list), at };
  }

  /** Agenda as voltas do clipe que começou em `at` (tempo contínuo) que caem em [cf, cu). */
  private playClip(track: Track, dest: AudioNode, clipId: string, at: number, cf: number, cu: number, resume = false) {
    const clip = useStore.getState().project.clips?.find((c) => c.id === clipId);
    if (!clip || cu <= cf) return;
    const len = regionLen(clip, this.bpm);
    if (len < 0.05) return;
    const spb = 60 / this.bpm;
    const off = this.contOff;
    for (let k = Math.max(0, Math.floor((cf - at) / len)); at + k * len < cu; k++) {
      const base = at + k * len;
      if (clip.notes) {
        // clipes não seguem a trilha de acordes (não têm posição na música)
        for (const n of playedNotes(clip, track, this.bpm)) {
          const abs = base + n.start;
          if (abs < cf || abs >= cu || n.start >= len) continue;
          triggerNote(this.ctx, dest, track.kind, track.instrument, n.pitch, this.timeAt(abs - off), Math.min(n.duration, len - n.start) * spb, n.velocity);
        }
      } else if (clip.bufferId && (base >= cf || (resume && base + len > cf))) {
        // resume: a volta que já começou entra no meio (clipe recém-gravado que precisa tocar na hora)
        const buf = this.buffers.get(clip.bufferId);
        const src = buf && playAudioRegion(this.ctx, dest, clip, buf, this.timeAt(Math.max(base, cf) - off), Math.max(0, cf - base) * spb);
        if (src) this.clipSrc.set(track.id, [...(this.clipSrc.get(track.id) ?? []), src]);
      }
    }
  }

  /** Corta o áudio do clipe que a trilha está tocando no tempo contínuo `at`. */
  private cutClip(trackId: string, at: number) {
    for (const src of this.clipSrc.get(trackId) ?? []) stopAt(src, this.timeAt(at - this.contOff));
    this.clipSrc.delete(trackId);
  }

  // ---------- Gravar num clipe (Session View) ----------

  private clipRecNotes: Note[] = [];
  /** notas seguradas na gravação do clipe: começo (em tempos desde o início do clipe) e força */
  private clipRecHeld = new Map<number, { start: number; vel: number }>();
  private clipRecorder: Recorder | null = null;

  /** Tempo contínuo → instante no relógio do áudio (o tempo contínuo não volta no loop, então é uma reta). */
  private contTime(c: number) {
    // pelo mapa de tempo, a partir do ponto que está tocando (o tempo contínuo anda junto com o da timeline)
    const b = this.getBeat();
    return this.ctx.currentTime + secAt(this.tempo, b + c - this.contBeat()) - secAt(this.tempo, b);
  }

  /** Próximo compasso (no tempo contínuo) que ainda não foi agendado. */
  private nextBar() {
    const bb = barBeats(useStore.getState().project);
    const done = this.scheduledUntil + this.contOff;
    let q = Math.ceil(this.contBeat() / bb - 1e-6) * bb;
    while (q < done - 1e-9) q += bb;
    return q;
  }

  /** A trilha deixa de tocar o arranjo a partir do tempo contínuo `at` (como quando dispara um clipe). */
  private muteArrangement(trackId: string, at: number) {
    if (this.override.has(trackId)) return;
    this.override.set(trackId, at);
    for (const a of this.arrSrc) if (a.trackId === trackId) stopAt(a.src, Math.max(this.ctx.currentTime, this.contTime(at)));
  }

  /**
   * Grava um clipe novo na célula vazia (trilha × cena): tocando, começa no próximo compasso; parado, começa a
   * tocar (com a contagem, se ligada). Chamar de novo na mesma célula pede o fim (ver stopClipRecord).
   */
  async recordClip(trackId: string, slot: number) {
    const s = useStore.getState();
    const cr = s.clipRec;
    if (cr) {
      if (cr.trackId === trackId && cr.slot === slot) this.stopClipRecord();
      return; // um clipe gravando por vez
    }
    if (s.recording) return;
    const track = s.project.tracks.find((t) => t.id === trackId);
    if (!track || track.kind === 'bus') return;
    this.stopOverdub();
    // a célula já tem clipe (ex.: o mesmo botão do controlador de novo): dispara o clipe
    const has = s.project.clips?.find((c) => c.trackId === trackId && c.slot === slot);
    if (has) return this.launchClip(trackId, has.id);
    this.ensure();
    if (this.mixer.frozenOf(s.project, track)) {
      alert(tr().engine.frozenNoRecord);
      return;
    }
    const loading = this.preload();
    if (loading) await withLoading(tr().engine.loadingInstruments, () => loading.catch(() => {}));
    let rec: Recorder | null = null;
    if (track.kind === 'audio') {
      if (!useStore.getState().inputOpen && !(await this.openInput())) return;
      rec = new Recorder(this.ctx, this.inputBus);
      try {
        await rec.start();
      } catch (e) {
        alert(tr().engine.recordFailed((e as Error).message));
        return;
      }
    }
    // enquanto esperava o microfone/os sons, outra gravação pode ter começado
    if (useStore.getState().clipRec || useStore.getState().recording) {
      rec?.stop();
      return;
    }
    this.clipRecorder = rec;
    this.clipRecNotes = [];
    this.clipRecHeld.clear();
    let at: number;
    if (this.playing) {
      at = this.nextBar();
      // o clipe que a trilha tocava para quando a gravação começa
      const session = { ...useStore.getState().session };
      const cur = session[trackId];
      if (cur?.clip) {
        session[trackId] = { ...cur, next: { clip: null, at } };
        useStore.getState().set({ session });
      }
    } else {
      if (s.countIn) {
        const spb = 60 / this.bpm;
        const t0 = this.ctx.currentTime + 0.1;
        for (let i = 0; i < COUNT_IN_CLICKS; i++) this.click(t0 + i * spb, i === 0 ? 0 : 1);
        this.play(0.1 + COUNT_IN_CLICKS * spb);
      } else this.play();
      at = this.startBeat + this.contOff;
    }
    this.muteArrangement(trackId, at);
    // o teclado do PC, o da tela e o controlador MIDI tocam na trilha que está gravando
    useStore.getState().set({ clipRec: { trackId, slot, at }, selectedTrackId: trackId });
  }

  /** Pede o fim da gravação do clipe: termina no próximo compasso (no mínimo um compasso de clipe). */
  stopClipRecord() {
    const s = useStore.getState();
    const cr = s.clipRec;
    if (!cr || cr.stopAt !== undefined) return;
    if (!this.playing || this.contBeat() < cr.at) return this.cancelClipRecord();
    // fecha em compassos inteiros contados do começo do clipe (que pode ter começado no meio de um compasso,
    // quando a gravação deu o play), no primeiro ponto ainda não agendado
    const bb = barBeats(s.project);
    const done = Math.max(this.contBeat(), this.scheduledUntil + this.contOff);
    const bars = Math.max(1, Math.ceil((done - cr.at) / bb - 1e-6));
    s.set({ clipRec: { ...cr, stopAt: cr.at + bars * bb } });
  }

  /** Desiste da gravação que ainda não começou (esperando o compasso). */
  private cancelClipRecord() {
    this.clipRecorder?.stop();
    this.clipRecorder = null;
    this.clipRecNotes = [];
    this.clipRecHeld.clear();
    useStore.getState().set({ clipRec: null });
  }

  /** Tempo (desde o começo do clipe) de uma nota tocada agora na trilha que grava clipe; null = fora da gravação. */
  private clipRecBeat(trackId: string): number | null {
    const cr = useStore.getState().clipRec;
    if (!cr || cr.trackId !== trackId || !this.playing) return null;
    // contagem antes de começar a tocar: as notas ainda não entram (o cursor fica parado no começo)
    if (!this.prevSeg && this.ctx.currentTime < this.startTime - (0.25 * 60) / this.bpm) return null;
    const now = this.contBeat();
    // uma nota um pouquinho antes do compasso conta como no começo
    if (now < cr.at - 0.25 || (cr.stopAt !== undefined && now >= cr.stopAt)) return null;
    return Math.max(0, now - cr.at);
  }

  /**
   * Fecha a gravação: vira um clipe na célula. Quando acabou no compasso pedido, o clipe já entra tocando em loop
   * dali; se o transporte parou no meio, o clipe fica com o que foi gravado (arredondado para compassos inteiros).
   */
  private finishClipRecord() {
    const s = useStore.getState();
    const cr = s.clipRec;
    if (!cr) return;
    const now = this.contBeat();
    if (now < cr.at) return this.cancelClipRecord();
    s.set({ clipRec: null });
    const bb = barBeats(s.project);
    const end = cr.stopAt ?? cr.at + Math.max(bb, Math.ceil((now - cr.at) / bb - 1e-6) * bb);
    const len = end - cr.at;
    const spb = 60 / this.bpm;
    const count = (s.project.clips ?? []).filter((c) => c.trackId === cr.trackId).length;
    const base = { trackId: cr.trackId, name: tr().session.clipName(count + 1), start: 0, slot: cr.slot };
    let clip: Region | null = null;

    if (this.clipRecorder) {
      const from = this.contTime(cr.at);
      const got = this.clipRecorder.stop(from, from + len * spb);
      this.clipRecorder = null;
      if (got) {
        // parou antes do fim do compasso: completa com silêncio, para o loop ficar no compasso
        const buf = new AudioBuffer({ length: Math.round(len * spb * got.sampleRate), numberOfChannels: 1, sampleRate: got.sampleRate });
        buf.getChannelData(0).set(got.getChannelData(0).subarray(0, buf.length));
        const bufferId = uid();
        this.buffers.set(bufferId, buf);
        void saveBufferLocal(bufferId, buf);
        clip = { ...base, id: uid(), length: 0, bufferId, offset: 0, duration: buf.duration };
      }
    } else {
      for (const [pitch, h] of this.clipRecHeld) {
        this.clipRecNotes.push({ id: uid(), pitch, start: h.start, duration: Math.max(0.05, Math.min(now, end) - cr.at - h.start), velocity: h.vel });
      }
      const notes = this.clipRecNotes
        .filter((n) => n.start < len)
        .map((n) => ({ ...n, duration: Math.min(n.duration, len - n.start) }));
      if (notes.length) clip = { ...base, id: uid(), length: len, notes };
    }
    this.clipRecNotes = [];
    this.clipRecHeld.clear();
    if (!clip) return;
    const made = clip;
    s.update((p) => ({ ...p, clips: [...(p.clips ?? []), made] }));
    s.set({ selectedRegionId: made.id, editingRegionId: made.notes ? made.id : useStore.getState().editingRegionId });

    // acabou no compasso pedido e continua tocando: o clipe entra em loop logo ali, sem buraco
    const track = useStore.getState().project.tracks.find((t) => t.id === cr.trackId);
    const strip = this.mixer.strips.get(cr.trackId);
    if (cr.stopAt === undefined || !this.playing || !track || !strip) return;
    const cur = useStore.getState().session[cr.trackId];
    if (cur?.next && cur.next.at > cr.stopAt) return; // já pediram outro clipe para depois
    useStore.getState().set({ session: { ...useStore.getState().session, [cr.trackId]: { clip: made.id, at: cr.stopAt } } });
    this.sessSwitch(cr.trackId, made.id, cr.stopAt);
    const done = this.scheduledUntil + this.contOff;
    const cf = Math.max(cr.stopAt, this.contBeat() + 0.02);
    if (done > cf) this.playClip(track, strip.input, made.id, cr.stopAt, cf, done, true);
  }

  // ---------- Gravar a Session na timeline ----------

  /** gravando: começo (tempo contínuo), trechos já fechados e o clipe aberto de cada trilha */
  private sessRec: { from: number; segs: SessionSeg[]; open: Map<string, { clipId: string; at: number; from: number }> } | null = null;

  /** Liga/desliga a gravação da Session na timeline. Tocando, começa/fecha na hora; parado, vale no próximo play. */
  toggleSessionRec() {
    const s = useStore.getState();
    if (s.sessionRec) {
      if (this.playing) this.finishSessionRec();
      useStore.getState().set({ sessionRec: false });
      return;
    }
    useStore.getState().set({ sessionRec: true });
    if (this.playing) this.beginSessionRec(this.contBeat());
  }

  private beginSessionRec(from: number) {
    this.sessRec = { from, segs: [], open: new Map() };
    for (const [id, st] of Object.entries(useStore.getState().session)) {
      if (st.clip) this.sessRec.open.set(id, { clipId: st.clip, at: st.at, from: Math.max(from, st.at) });
    }
  }

  /** A trilha troca de clipe (ou para) no tempo contínuo `at`. */
  private sessSwitch(trackId: string, clipId: string | null, at: number) {
    const r = this.sessRec;
    if (!r) return;
    const o = r.open.get(trackId);
    if (o) r.segs.push({ trackId, ...o, to: at });
    r.open.delete(trackId);
    if (clipId) r.open.set(trackId, { clipId, at, from: Math.max(at, r.from) });
  }

  /** Fecha a gravação no ponto atual e escreve a performance na timeline (uma etapa de desfazer). */
  private finishSessionRec() {
    const r = this.sessRec;
    this.sessRec = null;
    if (!r) return;
    const end = this.contBeat();
    const segs = [...r.segs, ...[...r.open].map(([trackId, o]) => ({ trackId, ...o, to: end }))]
      .map((sg) => ({ ...sg, to: Math.min(sg.to, end) }))
      .filter((sg) => sg.to - sg.from > 0.01);
    // onde o arranjo das trilhas ficou mudo (tocaram clipes), a timeline também fica: como foi ouvido
    const mutes: SessionMute[] = [...this.override].map(([trackId, at]) => ({ trackId, from: Math.max(at, r.from), to: end }));
    if (!segs.length && !mutes.some((m) => m.to > m.from)) return;
    const off = this.contOff;
    useStore.getState().update((p) => writeSessionTake(p, segs, mutes, off));
  }

  // ---------- Overdub num clipe MIDI (Session View) ----------

  /** notas seguradas no overdub: posição no clipe, tempo contínuo em que começaram e força */
  private dubHeld = new Map<number, { pos: number; cont: number; vel: number }>();
  /** o overdub já guardou o "antes" no desfazer (só na primeira nota: overdub sem nota não vira passo) */
  private dubSnapped = false;

  /**
   * Liga/desliga o overdub no clipe MIDI: as notas tocadas entram nele enquanto ele toca em loop (cada volta
   * soma por cima). Se o clipe não está tocando, ele é disparado e o overdub vale quando ele entrar.
   */
  toggleOverdub(clipId: string) {
    const s = useStore.getState();
    const clip = s.project.clips?.find((c) => c.id === clipId);
    if (!clip || (!clip.notes && !clip.bufferId)) return;
    if (s.overdub?.clipId === clipId) return this.stopOverdub();
    if (s.clipRec) return;
    this.stopOverdub();
    if (clip.bufferId) return void this.startAudioDub(clip);
    this.launchForDub(clip);
    this.dubSnapped = false;
    useStore.getState().set({ overdub: { clipId }, selectedTrackId: clip.trackId, selectedRegionId: clipId, editingRegionId: clipId });
  }

  /** Dispara o clipe do overdub se ele não está tocando (ou está de saída). */
  private launchForDub(clip: Region) {
    const p = useStore.getState().session[clip.trackId];
    if (!this.playing || p?.clip !== clip.id || (p.next && p.next.clip !== clip.id)) this.launchClip(clip.trackId, clip.id);
  }

  // ---------- Overdub de áudio ----------

  private dubRec: Recorder | null = null;
  /** tempo contínuo até onde o que foi gravado já entrou no clipe (null = o clipe ainda não começou) */
  private dubFrom: number | null = null;
  /** tempo contínuo em que a gravação do overdub começou (parado: -Infinity, vale o começo do clipe) */
  private dubStart = -Infinity;
  /** início (tempo contínuo) da vez em que o clipe foi disparado: as voltas contam a partir dele */
  private dubAt = 0;

  /** Overdub num clipe de áudio: grava a entrada e, a cada volta, soma o que foi tocado ao áudio do clipe. */
  private async startAudioDub(clip: Region) {
    const track = useStore.getState().project.tracks.find((t) => t.id === clip.trackId);
    if (!track || track.kind !== 'audio' || !clip.bufferId || !this.buffers.get(clip.bufferId)) return;
    this.ensure();
    if (!useStore.getState().inputOpen && !(await this.openInput())) return;
    const rec = new Recorder(this.ctx, this.inputBus);
    try {
      await rec.start();
    } catch (e) {
      alert(tr().engine.recordFailed((e as Error).message));
      return;
    }
    // enquanto o microfone abria, outra gravação pode ter começado
    const s = useStore.getState();
    if (s.overdub || s.clipRec || s.recording) {
      rec.stop();
      return;
    }
    this.dubRec = rec;
    this.dubFrom = null;
    this.dubStart = this.playing ? this.contBeat() : -Infinity;
    this.dubSnapped = false;
    this.launchForDub(clip);
    useStore.getState().set({ overdub: { clipId: clip.id }, selectedTrackId: clip.trackId, selectedRegionId: clip.id });
  }

  /**
   * Relógio do overdub de áudio (a cada tick): quando uma volta do clipe termina (e o finzinho já chegou ao
   * gravador), soma o que foi gravado nela ao clipe. Se o clipe saiu (outro clipe, parar a trilha), fecha ali.
   */
  private dubTick(tail: number) {
    const s = useStore.getState();
    const od = s.overdub;
    if (!od || !this.dubRec) return;
    const clip = s.project.clips?.find((c) => c.id === od.clipId);
    if (!clip?.bufferId) return this.stopOverdub();
    const st = s.session[clip.trackId];
    const now = this.contBeat();
    let leaving = Infinity;
    if (st?.clip === clip.id) {
      if (this.dubFrom === null) {
        this.dubAt = st.at;
        if (now < st.at) return;
        this.dubFrom = Math.max(st.at, this.dubStart);
      }
      this.dubAt = st.at;
      if (st.next && st.next.clip !== clip.id) leaving = st.next.at;
    } else if (this.dubFrom === null) {
      // ainda esperando o clipe entrar (pedido no próximo compasso ou esperando o play)
      if (st?.next?.clip === clip.id) return;
      return this.stopOverdub();
    } else leaving = st?.at ?? now; // o clipe já saiu da trilha: a troca foi em st.at
    const len = regionLen(clip, this.bpm);
    if (len <= 0) return this.stopOverdub();
    const lapEnd = this.dubAt + (Math.floor((this.dubFrom - this.dubAt) / len + 1e-9) + 1) * len;
    const end = Math.min(lapEnd, leaving);
    if (now < end + tail) return;
    this.commitDub(clip, this.dubFrom, end);
    this.dubFrom = end;
    if (end >= leaving) this.stopOverdub();
  }

  /** Soma ao clipe o que foi gravado no trecho [from, to) do tempo contínuo (dentro de uma volta dele). */
  private commitDub(clip: Region, from: number, to: number) {
    const rec = this.dubRec;
    const cur = clip.bufferId ? this.buffers.get(clip.bufferId) : undefined;
    if (!rec || !cur || to - from < 0.01) return;
    const t0 = this.contTime(from);
    const got = rec.peek(t0, this.contTime(to));
    rec.dropBefore(t0);
    if (!got) return;
    const sr = cur.sampleRate;
    const off = Math.round((clip.offset ?? 0) * sr);
    const n = Math.max(1, Math.min(cur.length - off, Math.round((clip.duration ?? cur.duration) * sr)));
    const out = new AudioBuffer({ length: n, numberOfChannels: cur.numberOfChannels, sampleRate: sr });
    const len = regionLen(clip, this.bpm);
    const pos = (((from - this.dubAt) % len) + len) % len;
    const start = Math.round(((pos * 60) / this.bpm) * sr);
    const src = got.getChannelData(0);
    const ratio = got.sampleRate / sr; // a gravação está no relógio do áudio; o clipe pode ter outra taxa
    const count = Math.min(n, Math.floor(src.length / ratio));
    for (let ch = 0; ch < out.numberOfChannels; ch++) {
      const o = out.getChannelData(ch);
      o.set(cur.getChannelData(ch).subarray(off, off + n));
      for (let i = 0; i < count; i++) o[(start + i) % n] += src[Math.floor(i * ratio)];
    }
    const s = useStore.getState();
    if (!this.dubSnapped) {
      s.snapshot(); // o overdub inteiro vira uma única etapa de desfazer (volta para o áudio de antes)
      this.dubSnapped = true;
    }
    const bufferId = uid();
    this.buffers.set(bufferId, out);
    void saveBufferLocal(bufferId, out);
    // o áudio somado passa a ser o original do clipe (no andamento atual): um BPM novo estica a partir dele
    s.updateRegion(clip.id, { bufferId, offset: 0, duration: n / sr, src: undefined, bufRatio: undefined, warp: undefined }, false);

    // a volta que já está tocando passa para o áudio novo no mesmo ponto: a camada nova já toca nela
    const st = useStore.getState().session[clip.trackId];
    const track = useStore.getState().project.tracks.find((t) => t.id === clip.trackId);
    const strip = this.mixer.strips.get(clip.trackId);
    if (!this.playing || st?.clip !== clip.id || !track || !strip) return;
    const cf = this.contBeat() + 0.02;
    const done = this.scheduledUntil + this.contOff;
    const until = st.next ? Math.min(done, st.next.at) : done;
    if (until <= cf) return;
    this.cutClip(clip.trackId, cf);
    this.playClip(track, strip.input, clip.id, st.at, cf, until, true);
  }

  stopOverdub() {
    const od = useStore.getState().overdub;
    if (!od) return;
    if (this.dubRec) {
      // o que já chegou ao gravador (até agora menos a latência) entra no clipe
      const clip = useStore.getState().project.clips?.find((c) => c.id === od.clipId);
      if (clip && this.dubFrom !== null && this.playing) {
        const lat = ((this.ctx.baseLatency + (this.ctx.outputLatency || 0) + 0.05) * this.bpmNow()) / 60;
        const len = regionLen(clip, this.bpm);
        const lapEnd = this.dubAt + (Math.floor((this.dubFrom - this.dubAt) / len + 1e-9) + 1) * len;
        const end = Math.min(lapEnd, this.contBeat() - lat);
        if (end > this.dubFrom) this.commitDub(clip, this.dubFrom, end);
      }
      this.dubRec.stop();
      this.dubRec = null;
      this.dubFrom = null;
    }
    for (const pitch of [...this.dubHeld.keys()]) this.closeDubNote(pitch);
    this.dubHeld.clear();
    useStore.getState().set({ overdub: null });
  }

  /** Posição (em tempos, dentro do clipe) de uma nota tocada agora na trilha do overdub; null = fora dele. */
  private dubPos(trackId: string): number | null {
    const s = useStore.getState();
    const clip = s.overdub && s.project.clips?.find((c) => c.id === s.overdub!.clipId);
    if (!clip || clip.trackId !== trackId) return null;
    return this.clipBeat(clip.id);
  }

  private addDubNote(n: Omit<Note, 'id'>) {
    const s = useStore.getState();
    const clip = s.overdub && s.project.clips?.find((c) => c.id === s.overdub!.clipId);
    if (!clip?.notes) return;
    if (!this.dubSnapped) {
      s.snapshot(); // o overdub inteiro vira uma única etapa de desfazer
      this.dubSnapped = true;
    }
    const len = clip.length;
    s.updateRegion(clip.id, { notes: [...clip.notes, { ...n, id: uid(), duration: Math.max(0.05, Math.min(n.duration, len)) }] }, false);
  }

  private closeDubNote(pitch: number) {
    const h = this.dubHeld.get(pitch);
    if (!h) return;
    this.dubHeld.delete(pitch);
    this.addDubNote({ pitch, start: h.pos, duration: this.contBeat() - h.cont, velocity: h.vel });
  }

  // ---------- Tocar ao vivo (teclado do PC, teclado na tela, MIDI) ----------

  noteOn(pitch: number, vel = 100, trackId = useStore.getState().selectedTrackId) {
    const s = useStore.getState();
    const track = s.project.tracks.find((t) => t.id === trackId);
    if (!track || track.kind === 'audio' || track.kind === 'bus') return;
    this.ensure();
    const strip = this.mixer.strips.get(track.id);
    if (!strip) return;
    const now = this.ctx.currentTime;
    const key = `${track.id}:${pitch}`;
    this.live.get(key)?.release(now);
    const recHere = s.recording?.trackId === track.id;
    const clipAt = this.clipRecBeat(track.id);
    const dub = this.dubPos(track.id);

    if (track.kind === 'drums') {
      playDrum(this.ctx, strip.input, pitch, now, vel);
      if (recHere) this.recNotes.push({ id: uid(), pitch, start: this.getBeat(), duration: 0.25, velocity: vel });
      if (clipAt !== null) this.clipRecNotes.push({ id: uid(), pitch, start: clipAt, duration: 0.25, velocity: vel });
      if (dub !== null) this.addDubNote({ pitch, start: dub, duration: 0.25, velocity: vel });
      return;
    }
    if (recHere) this.recHeld.set(pitch, { start: this.getBeat(), vel });
    if (clipAt !== null) this.clipRecHeld.set(pitch, { start: clipAt, vel });
    if (dub !== null) this.dubHeld.set(pitch, { pos: dub, cont: this.contBeat(), vel });
    // arpejador ligado: a nota entra no acorde segurado e quem toca é o relógio do arpejo
    if (track.kind === 'instrument' && track.arp?.on) {
      if (this.arpTrack !== track.id) this.stopArp();
      this.arpTrack = track.id;
      this.arpHeld.set(pitch, { pitch, vel, order: this.arpOrder++ });
      if (!this.arpTimer) this.startArp();
      return;
    }
    this.live.set(key, startVoice(this.ctx, strip.input, PRESETS[track.instrument] ?? PRESETS.epiano, pitch, now, vel));
  }

  // ---------- Arpejador ao vivo (teclado do PC, teclado na tela, MIDI) ----------

  private arpHeld = new Map<number, Held>();
  private arpTrack: string | null = null;
  private arpOrder = 0;
  private arpTimer = 0;
  private arpCount = 0;
  private arpStepN = 0;
  /** próximo passo: instante (relógio do áudio) e, tocando, o tempo da música em que ele cai */
  private arpNext = 0;
  private arpBeat = 0;
  private arpSynced = false;

  /**
   * Relógio do arpejo: parado, o primeiro passo sai na hora e os outros seguem o andamento; tocando, os
   * passos caem na grade da música (o arpejo fica no tempo da bateria).
   */
  private startArp() {
    this.arpCount = 0;
    this.arpNext = this.ctx.currentTime + 0.005;
    this.arpSynced = false;
    this.arpTimer = window.setInterval(() => this.arpTick(), 15);
    this.arpTick();
  }

  private stopArp() {
    clearInterval(this.arpTimer);
    this.arpTimer = 0;
    this.arpHeld.clear();
    this.arpCount = 0;
  }

  private arpTick() {
    const s = useStore.getState();
    const track = s.project.tracks.find((t) => t.id === this.arpTrack);
    const strip = track && this.mixer.strips.get(track.id);
    const arp = track?.arp;
    if (!track || !strip || !arp?.on || !this.arpHeld.size) return this.stopArp();
    const step = Math.max(1 / 16, arp.rate);
    const spb = 60 / this.bpmNow();
    const horizon = this.ctx.currentTime + 0.06;
    // começou ou parou de tocar: reancora o relógio (tocando, no próximo passo da grade)
    // (e também se o cursor pulou: seek, volta do loop — o passo previsto ficou longe de agora)
    const now = this.ctx.currentTime;
    const lost = this.arpSynced && this.playing && (this.arpNext < now - 0.03 || this.arpNext > now + step * spb + 0.1);
    if (this.playing !== this.arpSynced || lost) {
      this.arpSynced = this.playing;
      if (this.playing) {
        this.arpBeat = Math.ceil((this.getBeat() - 1e-3) / step) * step;
        this.arpNext = this.timeAt(this.arpBeat);
      }
    }
    for (let guard = 0; this.arpNext < horizon && guard < 16; guard++) {
      const at = Math.max(this.arpNext, this.ctx.currentTime);
      const dur = step * spb * Math.max(0.05, Math.min(1, arp.gate));
      for (const n of arpStep([...this.arpHeld.values()], arp, this.arpCount, this.arpStepN++)) {
        triggerNote(this.ctx, strip.input, 'instrument', track.instrument, n.pitch, at, dur, n.vel);
      }
      this.arpCount++;
      if (this.arpSynced) {
        this.arpBeat += step;
        this.arpNext = this.timeAt(this.arpBeat);
      } else this.arpNext += step * spb;
    }
  }

  noteOff(pitch: number, trackId = useStore.getState().selectedTrackId) {
    if (!this.ready) return;
    if (trackId === this.arpTrack && this.arpHeld.delete(pitch) && !this.arpHeld.size) this.stopArp();
    const key = `${trackId}:${pitch}`;
    this.live.get(key)?.release(this.ctx.currentTime);
    this.live.delete(key);
    if (this.dubHeld.has(pitch) && useStore.getState().overdub) this.closeDubNote(pitch);
    const ch = this.clipRecHeld.get(pitch);
    const cr = useStore.getState().clipRec;
    if (ch && cr && trackId === cr.trackId) {
      this.clipRecHeld.delete(pitch);
      this.clipRecNotes.push({ id: uid(), pitch, start: ch.start, duration: Math.max(0.05, this.contBeat() - cr.at - ch.start), velocity: ch.vel });
    }
    const held = this.recHeld.get(pitch);
    if (held) {
      this.recHeld.delete(pitch);
      this.recNotes.push({
        id: uid(),
        pitch,
        start: held.start,
        duration: Math.max(0.05, this.getBeat() - held.start),
        velocity: held.vel,
      });
    }
  }

  // ---------- Congelar trilha ----------

  private lastFrozen = '';
  /** Quais trilhas estão tocando congeladas agora (para perceber quando isso muda). */
  private frozenSig(p: Project) {
    return p.tracks.filter((t) => this.mixer.frozenOf(p, t)).map((t) => t.id).join();
  }

  /** Congela a trilha (ou recongela, se ela mudou): renderiza instrumento + rack em áudio. */
  async freezeTrack(trackId: string) {
    await this.whenStretched();
    this.ensure();
    const s = useStore.getState();
    const t = s.project.tracks.find((x) => x.id === trackId);
    if (!t || t.kind === 'bus') return;
    if (s.recording?.trackId === trackId) return;
    const project = s.project;
    const buf = await withLoading(tr().engine.freezing(t.name), () => renderFrozen(project, trackId, this.buffers, this.ctx.sampleRate));
    if (!buf) {
      alert(tr().engine.nothingToFreeze);
      return;
    }
    const bufferId = uid();
    this.buffers.set(bufferId, buf);
    void saveBufferLocal(bufferId, buf);
    // a impressão digital é do projeto como estava ao começar a renderizar: se algo mudou no meio, fica desatualizado
    const cur = useStore.getState().project.tracks.find((x) => x.id === trackId);
    if (cur) useStore.getState().updateTrack(trackId, { frozen: { bufferId, key: freezeKey(project, t) } }, false);
  }

  unfreezeTrack(trackId: string) {
    useStore.getState().updateTrack(trackId, { frozen: undefined }, false);
  }

  /** Recomeça a reprodução no mesmo ponto (a trilha passou a tocar congelada ou ao vivo). */
  restartPlayback() {
    if (!this.playing || useStore.getState().recording) return;
    this.seek(this.getBeat());
  }

  // ---------- Gravação ----------

  async toggleRecord() {
    const s = useStore.getState();
    if (s.recording) return this.stop();
    if (s.clipRec) return this.stopClipRecord();
    this.stopOverdub();
    const track = s.project.tracks.find((t) => t.id === s.selectedTrackId);
    if (!track) return;
    if (track.kind === 'bus') {
      alert(tr().engine.busNoRecord);
      return;
    }
    this.ensure();
    if (this.mixer.frozenOf(s.project, track)) {
      alert(tr().engine.frozenNoRecord);
      return;
    }
    // a gravação começa a tocar na hora (a contagem já está agendada): os sons precisam estar prontos antes
    const loading = this.preload();
    if (loading) await withLoading(tr().engine.loadingInstruments, () => loading.catch(() => {}));
    // punch-in: grava só dentro do trecho (se já está tocando e passou do começo, a partir de agora)
    const pr = s.project.punch;
    let punch: { start: number; end: number } | undefined;
    if (pr?.on && pr.end - pr.start >= 0.25) {
      punch = { start: this.playing ? Math.max(pr.start, this.getBeat()) : pr.start, end: pr.end };
      if (punch.start >= punch.end - 0.05) {
        alert(tr().engine.pastPunch);
        return;
      }
    }
    if (track.kind === 'audio') {
      if (!s.inputOpen && !(await this.openInput())) return;
      const rec = new Recorder(this.ctx, this.inputBus);
      try {
        await rec.start();
      } catch (e) {
        alert(tr().engine.recordFailed((e as Error).message));
        return;
      }
      this.recorder = rec;
    }
    this.recNotes = [];
    this.recHeld.clear();
    this.recPasses = [];
    const startBeat = punch ? punch.start : this.getBeat();
    s.set({ recording: { trackId: track.id, startBeat, punch } });
    if (this.playing) {
      // já tocando: grava a partir de agora
      this.recFrom = this.ctx.currentTime;
      return;
    }
    if (punch) {
      // pré-roll: começa um compasso antes do trecho (ou do cursor, se ele está antes disso)
      const bb = barBeats(s.project);
      if (this.position > punch.start - bb) this.position = Math.max(0, punch.start - bb);
      this.punchMute = { trackId: track.id, ...punch };
      const strip = this.mixer.strips.get(track.id);
      if (strip) {
        this.punchDuck = this.ctx.createGain();
        this.punchDuck.connect(strip.input);
      }
    }
    if (s.countIn) {
      // contagem: 4 cliques, um por tempo (o 1º acentuado), antes de a música e a gravação começarem
      const spb = 60 / bpmAt(this.tempo, this.position);
      const t0 = this.ctx.currentTime + 0.1;
      for (let i = 0; i < COUNT_IN_CLICKS; i++) this.click(t0 + i * spb, i === 0 ? 0 : 1);
      this.play(0.1 + COUNT_IN_CLICKS * spb);
    } else this.play();
    this.recFrom = this.startTime;
    if (punch && this.punchDuck) {
      // o take antigo fecha (10 ms) na entrada do trecho e volta na saída
      const g = this.punchDuck.gain;
      const a = this.timeAt(punch.start), b = this.timeAt(punch.end);
      g.setValueAtTime(1, Math.max(this.ctx.currentTime, a - 0.01));
      g.linearRampToValueAtTime(0, a);
      g.setValueAtTime(0, b);
      g.linearRampToValueAtTime(1, b + 0.01);
    }
  }

  /** Instante (relógio do AudioContext) em que a gravação começa de fato. */
  private recFrom = 0;

  private finishRecording() {
    const s = useStore.getState();
    const rec = s.recording;
    if (!rec) return;
    const punch = rec.punch;
    const end = punch ? Math.min(this.getBeat(), punch.end) : this.getBeat();
    for (const pitch of [...this.recHeld.keys()]) this.noteOff(pitch, rec.trackId);
    s.set({ recording: null });
    if (punch) return this.finishPunch(rec.trackId, punch.start, end);

    if (this.recorder) {
      // uma passada por volta do loop (sem loop, uma só); a última pode ter ficado pela metade
      const passes = [{ t: this.recFrom, beat: rec.startBeat }, ...this.recPasses];
      this.recPasses = [];
      const bufs = this.recorder.stopRanges(passes.map((ps, i) => [ps.t, passes[i + 1]?.t]));
      this.recorder = null;
      const recs: Region[] = [];
      bufs.forEach((buf, i) => {
        // sobra curta no fim (parou logo depois de o loop voltar): descarta
        if (!buf || (i > 0 && i === bufs.length - 1 && beatAfter(this.tempo, passes[i].beat, buf.duration) - passes[i].beat < 1)) return;
        const bufferId = uid();
        this.buffers.set(bufferId, buf);
        void saveBufferLocal(bufferId, buf);
        recs.push({ id: '', trackId: rec.trackId, name: tr().engine.recording, start: passes[i].beat, length: 0, bufferId, offset: 0, duration: buf.duration });
      });
      if (!recs.length) return;
      s.update((p) => addRecordedTakes(p, rec.trackId, recs));
      const p = useStore.getState().project;
      const last = p.regions.find((r) => r.trackId === rec.trackId && r.take === Math.max(...trackTakes(p, rec.trackId)));
      // mais de uma passada (ou gravou por cima de outra): abre as faixas de takes para escolher
      const many = trackTakes(p, rec.trackId).length > 1;
      if (many) s.updateTrack(rec.trackId, { takesView: true }, false);
      s.set({ selectedRegionId: last?.id ?? null });
      return;
    }
    if (this.recNotes.length) {
      const bb = barBeats(s.project);
      const start = Math.floor(rec.startBeat / bb + 1e-6) * bb;
      const length = Math.max(bb, Math.ceil((end - start) / bb - 1e-6) * bb);
      const notes = this.recNotes.map((n) => ({ ...n, start: Math.max(0, n.start - start) }));
      const r = s.addRegion({ trackId: rec.trackId, name: tr().engine.recording, start, length, notes });
      s.set({ selectedRegionId: r.id, editingRegionId: r.id });
    }
    this.recNotes = [];
  }

  /**
   * Fim do punch-in: o que foi gravado entre `start` e `end` substitui o que havia nesse trecho da trilha
   * (o resto do take antigo fica intacto). Tudo vira um único passo de desfazer. Sem nada gravado, nada muda.
   */
  private finishPunch(trackId: string, start: number, end: number) {
    const s = useStore.getState();
    const before = s.past.length;
    const mergeHistory = () => useStore.setState((st) => ({ past: st.past.slice(0, before + 1) }));

    if (this.recorder) {
      const buf = this.recorder.stop(this.timeAt(start), this.timeAt(Math.max(start, end)));
      this.recorder = null;
      if (!buf) return;
      const bufferId = uid();
      this.buffers.set(bufferId, buf);
      void saveBufferLocal(bufferId, buf);
      s.deleteAudioRange(trackId, start, beatAfter(this.tempo, start, buf.duration));
      const r = s.addRegion({ trackId, name: tr().engine.punch, start, length: 0, bufferId, offset: 0, duration: buf.duration });
      mergeHistory();
      useStore.getState().set({ selectedRegionId: r.id, audioEditId: r.id });
      return;
    }

    const notes = this.recNotes.filter((n) => n.start >= start && n.start < end);
    this.recNotes = [];
    if (!notes.length) return;
    // tira as notas antigas que começavam no trecho e põe as novas numa região do tamanho dele
    s.update((p) => ({
      ...p,
      regions: p.regions.map((r) =>
        r.trackId === trackId && r.notes
          ? { ...r, notes: r.notes.filter((n) => r.start + n.start < start || r.start + n.start >= end) }
          : r,
      ),
    }));
    const r = s.addRegion({
      trackId,
      name: tr().engine.punch,
      start,
      length: end - start,
      notes: notes.map((n) => ({ ...n, start: n.start - start, duration: Math.min(n.duration, end - n.start) })),
    });
    mergeHistory();
    useStore.getState().set({ selectedRegionId: r.id });
  }

  // ---------- Entrada de áudio (placa de áudio, guitarra, microfone) ----------

  private inputBus!: GainNode;
  private inputAnalyser!: AnalyserNode;
  private monitorGain!: GainNode;
  private monitorTarget: string | null = null;
  private tunerAnalyser!: AnalyserNode;
  private inStream: MediaStream | null = null;
  private inNodes: AudioNode[] = [];

  /** Atualiza a lista de dispositivos de entrada (os nomes só aparecem depois da permissão de uso). */
  async refreshInputs() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const list = (kind: MediaDeviceKind, name: (n: number) => string) =>
        devices
          .filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
          .map((d, i) => ({ id: d.deviceId, label: d.label || name(i + 1), group: d.groupId }));
      // "default" é o dispositivo padrão do sistema: o groupId dele diz qual placa física é
      const dflt = (kind: MediaDeviceKind) =>
        devices.find((d) => d.kind === kind && d.deviceId === 'default')?.groupId ?? '';
      useStore.getState().set({
        inputs: list('audioinput', tr().engine.inputN),
        outputs: list('audiooutput', tr().engine.outputN),
        defaultGroups: { input: dflt('audioinput'), output: dflt('audiooutput') },
      });
    } catch {
      /* sem acesso a dispositivos */
    }
  }

  /**
   * Manda o som do app para a saída escolhida (null = padrão do sistema). Com entrada e saída na mesma placa
   * o sistema não precisa compensar dois relógios diferentes, e a monitoração da guitarra atrasa bem menos.
   */
  async applyOutput(): Promise<boolean> {
    if (!this.ready) return true;
    const ctx = this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> };
    if (!ctx.setSinkId) return false;
    const id = useStore.getState().outputDeviceId ?? '';
    try {
      await ctx.setSinkId(id);
      return true;
    } catch {
      // saída escolhida desconectada: volta para a padrão em vez de ficar mudo
      if (id) await ctx.setSinkId('').catch(() => {});
      return false;
    }
  }

  /**
   * A taxa de um contexto de áudio não muda depois de criado: para trocar, guarda o projeto e recarrega a
   * janela (os áudios já ficam salvos no IndexedDB assim que são criados). Não roda gravando.
   */
  async restartAudio() {
    if (useStore.getState().recording) return;
    this.stop();
    this.closeInput();
    await saveProjectLocal(useStore.getState().project).catch(console.warn);
    location.reload();
  }

  /** Abre o dispositivo escolhido e liga o canal selecionado ao barramento de entrada. */
  async openInput(): Promise<boolean> {
    this.ensure();
    this.closeInput();
    const s = useStore.getState();
    try {
      this.inStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // sem nenhum tratamento de voz: o sinal do instrumento tem que chegar cru
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
          ...(s.inputDeviceId ? { deviceId: { exact: s.inputDeviceId } } : {}),
        },
      });
    } catch (e) {
      const err = e as DOMException;
      alert(
        err.name === 'OverconstrainedError' || err.name === 'NotFoundError'
          ? tr().engine.deviceNotFound
          : err.name === 'NotAllowedError'
            ? tr().engine.micBlocked(micSettingsPath())
            : tr().engine.inputFailed(err.message),
      );
      void this.refreshInputs();
      return false;
    }
    const track = this.inStream.getAudioTracks()[0];
    const channels = track.getSettings().channelCount ?? 1;
    const src = this.ctx.createMediaStreamSource(this.inStream);
    const split = this.ctx.createChannelSplitter(2);
    src.connect(split);
    // numa placa de 2 entradas a guitarra está só num dos canais; "2" (mix) soma os dois
    if (channels < 2) split.connect(this.inputBus, 0);
    else if (s.inputChannel === 2) {
      split.connect(this.inputBus, 0);
      split.connect(this.inputBus, 1);
    } else split.connect(this.inputBus, s.inputChannel);
    this.inNodes = [src, split];

    track.onended = () => {
      // placa desconectada
      this.closeInput();
      void this.refreshInputs();
    };
    // "muted" = o sistema não está entregando sinal (dispositivo no mudo nas configurações de som ou na tecla do notebook)
    const reportMuted = () => useStore.getState().set({ inputMuted: track.muted });
    track.onmute = track.onunmute = reportMuted;
    const inputRate = track.getSettings().sampleRate ?? null;
    // lembra a taxa da placa: no modo automático o app abre nela da próxima vez (ou ao reiniciar o áudio)
    if (inputRate) savePref('mm.deviceRate', String(inputRate));
    s.set({ inputOpen: true, inputChannels: channels, inputMuted: track.muted, inputRate });
    await this.refreshInputs();
    return true;
  }

  closeInput() {
    if (!this.inStream) return;
    for (const t of this.inStream.getTracks()) {
      t.onended = t.onmute = t.onunmute = null;
      t.stop();
    }
    this.inNodes.forEach((n) => n.disconnect());
    this.inNodes = [];
    this.inStream = null;
    useStore.getState().set({ inputOpen: false, inputMuted: false, inputRate: null });
  }

  /** O sinal da entrada (antes de qualquer efeito) para o afinador, ou undefined se a entrada está fechada. */
  tunerInput(): AnalyserNode | undefined {
    return this.ready && this.inStream ? this.tunerAnalyser : undefined;
  }

  /** Afinador aberto no modo mudo: a monitoração fica em silêncio (afina sem soltar som na caixa). */
  muteMonitor(mute: boolean) {
    setLowLatencyMuted(mute);
    if (!this.ready) return;
    this.monitorGain.gain.setTargetAtTime(mute ? 0 : 1, this.ctx.currentTime, 0.01);
  }

  /** Monitoração: manda a entrada para o canal da trilha de áudio selecionada (passa pelos efeitos dela). */
  private routeMonitor() {
    const s = useStore.getState();
    const t = s.project.tracks.find((x) => x.id === s.selectedTrackId);
    // com a monitoração de baixa latência (ASIO) rodando, a guitarra já sai por lá: aqui não monitora
    const target =
      s.monitor && s.inputOpen && !lowLatencyActive() && t?.kind === 'audio' && this.mixer.strips.has(t.id) ? t.id : null;
    if (target === this.monitorTarget) return;
    this.monitorGain.disconnect();
    if (target) this.monitorGain.connect(this.mixer.strips.get(target)!.input);
    this.monitorTarget = target;
  }

  inputLevel(): number {
    if (!this.ready || !this.inStream) return 0;
    this.inputAnalyser.getFloatTimeDomainData(this.meterBuf);
    let peak = 0;
    for (let i = 0; i < this.meterBuf.length; i++) peak = Math.max(peak, Math.abs(this.meterBuf[i]));
    return Math.min(1, peak);
  }

  // ---------- Importar áudio ----------

  async importAudio(file: File, beat = 0, trackId?: string) {
    this.ensure();
    let buf: AudioBuffer;
    try {
      buf = await this.ctx.decodeAudioData(await file.arrayBuffer());
    } catch {
      alert(tr().engine.notAudio(file.name));
      return;
    }
    const s = useStore.getState();
    const name = file.name.replace(/\.[^.]+$/, '');
    const target = s.project.tracks.find((t) => t.id === trackId && t.kind === 'audio') ?? s.addTrack('audio', { name });
    const bufferId = uid();
    this.buffers.set(bufferId, buf);
    void saveBufferLocal(bufferId, buf);
    useStore.getState().addRegion({ trackId: target.id, name, start: beat, length: 0, bufferId, offset: 0, duration: buf.duration });
  }

  /**
   * Carrega arquivos de impulse response (.wav de caixa/microfone) para a biblioteca de IRs e, se `trackId`
   * for dado, usa o primeiro na caixa A ou B do rack da trilha.
   */
  async loadIr(files: File[], trackId?: string, slot: 'a' | 'b' = 'a') {
    this.ensure();
    const { added, errors } = await withLoading(tr().engine.loadingIr, () => addIrFiles(this.ctx, files, this.buffers));
    if (errors.length) alert(errors.join('\n'));
    if (trackId && added[0]) await this.useIr(trackId, added[0], slot);
    return added;
  }

  /** Usa um IR da biblioteca na caixa A ou B do rack da trilha. */
  async useIr(trackId: string, ir: IrEntry, slot: 'a' | 'b' = 'a') {
    if (!(await loadIrBuffer(ir.id, this.buffers))) {
      alert(tr().engine.irNotFound(ir.name));
      return;
    }
    // o projeto guarda uma cópia (continua funcionando mesmo se o IR sair da biblioteca)
    void saveBufferLocal(ir.id, this.buffers.get(ir.id)!);
    const s = useStore.getState();
    const t = s.project.tracks.find((x) => x.id === trackId);
    if (!t?.amp) return;
    const amp =
      slot === 'a'
        ? { ...t.amp, cab: 'user', irId: ir.id, irName: ir.name }
        : { ...t.amp, cabB: 'user', irB: ir.id, irBName: ir.name, cabBlend: t.amp.cabBlend ?? 0.5 };
    s.updateTrack(trackId, { amp });
  }

  // ---------- Prévia de loops ----------

  stopPreview() {
    this.preview?.disconnect();
    this.preview = null;
  }

  async previewNotes(kind: string, instrument: string, notes: Omit<Note, 'id'>[]) {
    this.ensure();
    this.stopPreview();
    // a primeira prévia de um instrumento espera as gravações dele carregarem (não toca o sintetizado)
    await loadInstruments(this.ctx, [instrument]);
    this.stopPreview();
    const g = this.ctx.createGain();
    g.gain.value = 0.8;
    g.connect(this.mixer.master);
    this.preview = g;
    const t0 = this.ctx.currentTime + 0.05;
    const spb = 60 / this.bpm;
    for (const n of notes) triggerNote(this.ctx, g, kind, instrument, n.pitch, t0 + n.start * spb, n.duration * spb, n.velocity);
  }

  /** Nível de pico (0..1) do retorno de um efeito de envio. */
  returnLevel(id: string): number {
    const an = this.ready ? this.mixer.returnAnalysers.get(id) : undefined;
    if (!an) return 0;
    an.getFloatTimeDomainData(this.meterBuf);
    let peak = 0;
    for (let i = 0; i < this.meterBuf.length; i++) peak = Math.max(peak, Math.abs(this.meterBuf[i]));
    return Math.min(1, peak);
  }

  /** Ganho atual do sidechain de uma trilha (1 = sem redução). */
  duckLevel(trackId: string): number {
    return this.ready ? this.mixer.duckLevel(trackId) : 1;
  }

  /** Nível de pico (0..1) de uma trilha ou do master, para os medidores. */
  private meterBuf = new Float32Array(256);
  level(trackId?: string): number {
    if (!this.ready) return 0;
    const an = trackId ? this.mixer.strips.get(trackId)?.analyser : this.mixer.analyser;
    if (!an) return 0;
    an.getFloatTimeDomainData(this.meterBuf);
    let peak = 0;
    for (let i = 0; i < this.meterBuf.length; i++) peak = Math.max(peak, Math.abs(this.meterBuf[i]));
    return Math.min(1, peak);
  }

  /** Preenche `out` com o espectro (0..255 por faixa) de uma trilha ou do master. Devolve false se não há áudio ainda. */
  spectrum(out: Uint8Array<ArrayBuffer>, trackId?: string): boolean {
    if (!this.ready) return false;
    const an = trackId ? this.mixer.strips.get(trackId)?.analyser : this.mixer.analyser;
    if (!an) return false;
    an.getByteFrequencyData(out);
    return true;
  }
}

export const engine = new Engine();

/** Número de faixas de frequência devolvidas por `engine.spectrum` (fftSize / 2). */
export const SPECTRUM_BINS = 1024;

// ---------- Regiões de áudio (ganho e fades) ----------

const EDGE_FADE = 0.003; // micro-fade nas bordas de toda região: evita estalos em cortes fora do zero

/** Para uma fonte de áudio (já parada ou terminada: nada a fazer). */
function stopAt(src: AudioBufferSourceNode, when?: number) {
  try {
    src.stop(when);
  } catch {
    /* já terminou */
  }
}

/** Toca uma região de áudio em `when`, começando `late` segundos dentro dela, com ganho e fades. */
export function playAudioRegion(
  ctx: BaseAudioContext,
  dest: AudioNode,
  r: Region,
  buf: AudioBuffer,
  when: number,
  late = 0,
): AudioBufferSourceNode | null {
  const d = Math.min(r.duration ?? buf.duration, buf.duration - (r.offset ?? 0));
  if (late >= d || d <= 0) return null;
  const fi = Math.min(Math.max(r.fadeIn ?? 0, EDGE_FADE), d / 2);
  const fo = Math.min(Math.max(r.fadeOut ?? 0, EDGE_FADE), d - fi);
  const env = { ...r, duration: d, fadeIn: fi, fadeOut: fo };
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const g = ctx.createGain();
  const p = g.gain;
  p.setValueAtTime(regionGainAt(env, late), when);
  if (fi > late) p.linearRampToValueAtTime(regionGainAt(env, fi), when + fi - late);
  const foStart = d - fo;
  if (foStart > late) p.setValueAtTime(regionGainAt(env, foStart), when + foStart - late);
  p.linearRampToValueAtTime(0, when + d - late);
  src.connect(g).connect(dest);
  src.start(when, (r.offset ?? 0) + late, d - late);
  return src;
}

// ---------- Exportação (mixdown offline para WAV) ----------

/**
 * Mixdown offline com o master (EQ, compressor, saturação) e, depois, o limitador e o alvo de loudness.
 * `onProgress` (0..1): a renderização ocupa os primeiros 60%, a finalização do master o resto.
 */
export async function renderWav(
  project: Project,
  buffers: Map<string, AudioBuffer>,
  onProgress?: (p: number) => void,
): Promise<{ blob: Blob; ext: string; report: ExportReport }> {
  const master = masterOf(project.master);
  const rendered = await renderMix(project, buffers, master, (p) => onProgress?.(p * 0.6));
  const { channels, report } = await finishMaster(rendered, master, (p) => onProgress?.(0.6 + p * 0.3));
  const { blob, ext } = await encodeExport(channels, rendered.sampleRate, master, (p) => onProgress?.(0.9 + p * 0.1));
  onProgress?.(1);
  return { blob, ext, report };
}

/** Master neutro (sem EQ, compressão, saturação, multibanda nem limitador): a mix "crua". */
const NEUTRAL_MASTER = { ...DEFAULT_MASTER, limiter: { ...DEFAULT_MASTER.limiter, on: false }, exportTarget: 'none' as const };

/**
 * Analisa a música: 'raw' = a mix sem nada no master (para o master automático decidir o que fazer);
 * 'mastered' = como sairia na exportação (master + limitador + alvo de loudness).
 */
export async function analyzeProject(
  project: Project,
  buffers: Map<string, AudioBuffer>,
  mode: 'raw' | 'mastered',
  onProgress?: (p: number) => void,
): Promise<Analysis> {
  const master = mode === 'raw' ? NEUTRAL_MASTER : masterOf(project.master);
  const rendered = await renderMix(project, buffers, master, (p) => onProgress?.(p * 0.6));
  let [l, r]: Float32Array[] = [rendered.getChannelData(0), rendered.getChannelData(1)];
  if (mode === 'mastered') [l, r] = (await finishMaster(rendered, master, (p) => onProgress?.(0.6 + p * 0.2))).channels;
  return analyze(l, r, rendered.sampleRate, (p) => onProgress?.(0.8 + p * 0.2));
}

/**
 * Stems: uma faixa de áudio por trilha, todas do mesmo tamanho e começando no tempo 0, para abrir em outro
 * programa e mixar lá. Cada uma é a trilha sozinha como soa na mix (EQ, compressor, volume, pan, automação,
 * o grupo para onde ela vai e os efeitos de envio dela), sem o master: somando os stems dá a mix crua.
 * Só entram as trilhas que tocam na mix agora (mudo/solo valem) e que têm alguma região. Devolve um .zip.
 */
export async function renderStems(
  project: Project,
  buffers: Map<string, AudioBuffer>,
  onProgress?: (p: number) => void,
): Promise<{ blob: Blob; count: number }> {
  const master = masterOf(project.master);
  const audible = audibleSet(project.tracks);
  const tracks = project.tracks.filter((t) => t.kind !== 'bus' && audible.has(t.id) && project.regions.some((r) => r.trackId === t.id));
  const files: { name: string; blob: Blob }[] = [];
  const clean = (n: string) => n.replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Trilha';
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    const step = (p: number) => onProgress?.((i + p) / tracks.length);
    // só esta trilha soando: as outras no mudo (continuam alimentando o sidechain, que vem antes do volume)
    const solo: Project = {
      ...project,
      tracks: project.tracks.map((x) => (x.kind === 'bus' ? { ...x, solo: false } : { ...x, solo: false, mute: x.id !== t.id })),
    };
    const rendered = await renderMix(solo, buffers, NEUTRAL_MASTER, (p) => step(p * 0.8));
    const chans = [rendered.getChannelData(0), rendered.getChannelData(1)];
    const { blob, ext } = await encodeExport(chans, rendered.sampleRate, master, (p) => step(0.8 + p * 0.2));
    files.push({ name: `${String(i + 1).padStart(2, '0')} ${clean(t.name)}.${ext}`, blob });
  }
  const blob = await makeZip(files);
  onProgress?.(1);
  return { blob, count: files.length };
}

/** Região "de mentira" que toca o áudio congelado de uma trilha inteiro, a partir do tempo 0. */
function frozenRegion(t: Track, buf: AudioBuffer): Region {
  return { id: `frozen:${t.id}`, trackId: t.id, name: '', start: 0, length: 0, offset: 0, duration: buf.duration };
}

/** Agenda tudo (offline, do tempo 0): o áudio congelado das trilhas congeladas, regiões e notas das outras. */
/** Uma nota a criar na renderização offline (no instante `t`, em segundos). */
type NoteJob = { t: number; run: () => void };

/**
 * Agenda o áudio (regiões e trilhas congeladas) e devolve as notas como tarefas: elas são criadas aos
 * poucos durante a renderização (ver renderProgressive).
 */
function scheduleAll(off: BaseAudioContext, mixer: Mixer, project: Project, buffers: Map<string, AudioBuffer>): NoteJob[] {
  const jobs: NoteJob[] = [];
  const tracks = new Map(project.tracks.map((t) => [t.id, t]));
  const frozen = new Set<string>();
  for (const t of project.tracks) {
    const buf = mixer.frozenOf(project, t);
    const strip = mixer.strips.get(t.id);
    if (!buf || !strip) continue;
    frozen.add(t.id);
    playAudioRegion(off, strip.input, frozenRegion(t, buf), buf, 0);
  }
  for (const r of project.regions) {
    const track = tracks.get(r.trackId);
    const strip = mixer.strips.get(r.trackId);
    if (!track || !strip || frozen.has(r.trackId)) continue;
    const buf = r.bufferId && buffers.get(r.bufferId);
    if (buf) playAudioRegion(off, strip.input, r, buf, secAt(project, r.start));
    for (const n of playedNotes(r, track, bpmAt(project, r.start), project.chords)) {
      if (n.start >= r.length) continue;
      const t = secAt(project, r.start + n.start);
      const dur = secAt(project, r.start + n.start + Math.min(n.duration, r.length - n.start)) - t;
      jobs.push({ t, run: () => triggerNote(off, strip.input, track.kind, track.instrument, n.pitch, t, dur, n.velocity) });
    }
  }
  return jobs;
}

/**
 * Renderiza criando as notas aos poucos: a renderização pausa a cada 2 s de música e cria só as notas do
 * trecho seguinte. Criar a música inteira de uma vez deixava milhares de nós (de notas que ainda não
 * começaram ou já acabaram) ligados à saída, e o navegador processa todos a cada bloco de áudio — o tempo
 * crescia com notas × duração (uma música de 3 min podia levar minutos para exportar).
 */
async function renderProgressive(
  off: OfflineAudioContext,
  jobs: NoteJob[],
  onProgress?: (p: number) => void,
  auto?: (sec: number) => void,
): Promise<AudioBuffer> {
  jobs.sort((a, b) => a.t - b.t);
  const W = 2;
  const dur = off.length / off.sampleRate;
  let i = 0;
  const upTo = (t: number) => {
    while (i < jobs.length && jobs[i].t < t) jobs[i++].run();
  };
  upTo(W);
  // com automação de efeitos, pausas curtas (a curva é aplicada a cada AUTO_STEP); senão, uma a cada trecho
  const step = auto ? AUTO_STEP : W;
  for (let k = 1; k * step - 0.05 < dur - 0.05; k++) {
    // pausa um pouco antes do trecho, para as notas dele serem criadas ainda no futuro
    const at = auto ? k * step : k * W - 0.05;
    void off.suspend(at).then(() => {
      upTo(at + W + 0.05);
      auto?.(at);
      onProgress?.(at / dur);
      void off.resume();
    });
  }
  return off.startRendering();
}

/** De quanto em quanto tempo (s) a automação dos efeitos é aplicada na renderização offline. */
const AUTO_STEP = 0.025;

/** Segundos de "rabo" depois da última nota no congelamento (reverb e delay dos pedais terminarem). */
const FREEZE_TAIL = 6;

/**
 * Congela uma trilha: renderiza offline o instrumento (ou o áudio) dela passando pelo rack de amp e pedais,
 * do tempo 0 até o fim da última região mais o rabo, e corta o silêncio do fim. O que vem depois do rack
 * (EQ, compressor, volume, pan, envios, automação de volume) continua ao vivo.
 */
export async function renderFrozen(project: Project, trackId: string, buffers: Map<string, AudioBuffer>, sampleRate: number): Promise<AudioBuffer | null> {
  const t = project.tracks.find((x) => x.id === trackId);
  if (!t || t.kind === 'bus') return null;
  const regions = project.regions.filter((r) => r.trackId === trackId);
  if (!regions.length) return null;
  const end = Math.max(...regions.map((r) => r.start + regionLen(r, project)));
  const length = Math.ceil((secAt(project, end) + FREEZE_TAIL) * sampleRate);
  const off = new OfflineAudioContext(2, length, sampleRate);
  await Promise.all([loadDrumSamples(off), loadInstruments(off, project.tracks.map((t) => t.instrument)), ensureWorklets(off).catch(() => {})]);
  // só esta trilha, ao vivo (sem o congelamento antigo), audível e indo para o master
  const solo: Project = {
    ...project,
    tracks: [{ ...t, frozen: undefined, mute: false, solo: false, output: undefined }],
    regions,
  };
  const mixer = new Mixer(off, off.destination, (id) => buffers.get(id), false);
  mixer.sync(solo);
  mixer.automate(solo, 0, 0, (b) => secAt(solo, b));
  const strip = mixer.strips.get(t.id)!;
  // a saída do rack (ou a entrada do canal, sem rack) vai direto para o resultado
  const tap: AudioNode = strip.rig?.output ?? strip.input;
  tap.disconnect();
  tap.connect(off.destination);
  const auto = solo.tracks.some((x) => fxLanes(x).some((l) => isRigParam(l.param))) ? (sec: number) => mixer.tickAuto(solo, beatAt(solo, sec)) : undefined;
  const out = await renderProgressive(off, scheduleAll(off, mixer, solo, buffers), undefined, auto);
  // corta o silêncio depois do fim (mantém pelo menos o fim da última região)
  const L = out.getChannelData(0), R = out.getChannelData(1);
  let last = Math.ceil(secAt(project, end) * sampleRate);
  for (let i = length - 1; i > last; i--) {
    if (Math.abs(L[i]) > 1e-4 || Math.abs(R[i]) > 1e-4) {
      last = i;
      break;
    }
  }
  const n = Math.min(length, last + Math.round(0.05 * sampleRate));
  const buf = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate });
  buf.copyToChannel(L.subarray(0, n), 0);
  buf.copyToChannel(R.subarray(0, n), 1);
  return buf;
}

/** Renderiza o projeto inteiro offline com o master dado, até a entrada do limitador. */
async function renderMix(project: Project, buffers: Map<string, AudioBuffer>, master: MasterSettings, onProgress?: (p: number) => void): Promise<AudioBuffer> {
  const sr = 44100;
  const seconds = secAt(project, projectEnd(project)) + 3;
  const off = new OfflineAudioContext(2, Math.ceil(seconds * sr), sr);
  await Promise.all([loadDrumSamples(off), loadInstruments(off, project.tracks.map((t) => t.instrument)), ensureWorklets(off).catch(() => {})]);
  const mixer = new Mixer(off, off.destination, (id) => buffers.get(id), false);
  mixer.sync(project);
  mixer.automate(project, 0, 0, (b) => secAt(project, b));
  mixer.chain.update(master);
  const auto = project.tracks.some((x) => fxLanes(x).length) ? (sec: number) => mixer.tickAuto(project, beatAt(project, sec)) : undefined;
  return renderProgressive(off, scheduleAll(off, mixer, project, buffers), onProgress, auto);
}

