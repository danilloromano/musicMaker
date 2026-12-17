import { AMPS, CABS, DEFAULT_MIC, MICS, MIC_STEPS, activeMicSetup, ampsFor, applyMicSetup, cabsFor, micOf, micSetupsFor, micsFor, rigInstrument } from '../audio/amp';
import { AmpRig } from '../types';
import { AMP_ART, ArtSvg, CAB_ART } from './AmpArt';
import { RotaryKnob } from './RotaryKnob';
import { midiTarget } from '../audio/midiMap';
import { useT } from '../i18n';


const KNOBS = [
  ['gain', 0.3],
  ['bass', 0.5],
  ['mid', 0.5],
  ['treble', 0.5],
  ['presence', 0.5],
  ['master', 0.5],
] as const;

function cycle<T>(list: T[], cur: T, dir: 1 | -1): T {
  const i = list.indexOf(cur);
  return list[(i + dir + list.length) % list.length];
}

function Picker({ label, name, onPrev, onNext }: { label: string; name: string; onPrev: () => void; onNext: () => void }) {
  const t = useT();
  return (
    <div className="picker" aria-label={label}>
      <button title={t.rack.prev(label)} onClick={onPrev}>‹</button>
      <span>{name}</span>
      <button title={t.rack.next(label)} onClick={onNext}>›</button>
    </div>
  );
}

/** Cabeçote do amplificador: ilustração própria de cada modelo, com o painel de controles por cima. */
export function AmpHead({ rig, power, set, trackId }: { rig: AmpRig; power: boolean; set: (p: Partial<AmpRig>, history?: boolean) => void; trackId?: string }) {
  const model = AMPS.find((a) => a.id === rig.amp);
  const art = AMP_ART[rig.amp] ?? AMP_ART.none;
  // ordem de escolha nos seletores (‹ ›): os amps do instrumento do rack e "sem amp"
  const ids = [...ampsFor(rigInstrument(rig)).map((a) => a.id), 'none'];
  const choose = (dir: 1 | -1) => set({ amp: cycle(ids, rig.amp, dir) }, true);
  const lit = power && !!model;
  const t = useT();
  return (
    <div className="amp-wrap">
      <div className={`amphead m-${model ? rig.amp : 'none'}`} title={model?.desc}>
        <ArtSvg w={art.w} h={art.h} draw={art.draw} lit={lit} />
        {/* o desenho tem 6 px de margem à esquerda e 2 px em cima (viewBox) */}
        <div className="amphead-panel" style={{ left: art.panel.x + 6, top: art.panel.y + 2, width: art.panel.w, height: art.panel.h }}>
          <span className="amphead-model">{model?.name ?? t.rack.noAmp}</span>
          {model ? (
            <div className="amphead-knobs">
              {KNOBS.map(([k, def]) => (
                <RotaryKnob key={k} midi={trackId && midiTarget.amp(trackId, k)} label={t.rack.knobs[k]} size={32} value={rig.knobs[k]} reset={def} onChange={(v) => set({ knobs: { ...rig.knobs, [k]: v } })} />
              ))}
            </div>
          ) : (
            <div className="amphead-bypass">{t.rack.bypass}</div>
          )}
          <div className="amphead-power">
            <i className={`jewel ${lit ? 'on' : ''}`} title={power ? t.rack.powerOn : t.rack.powerOff} />
            <small>{t.rack.power}</small>
          </div>
        </div>
      </div>
      <Picker label={t.rack.amp} name={model?.desc ?? t.rack.ampNone} onPrev={() => choose(-1)} onNext={() => choose(1)} />
    </div>
  );
}

// cortes depois da caixa: botão 0..1 ↔ Hz (nas pontas, desligado)
const LOW_A = 30, LOW_B = 400, HIGH_A = 2000, HIGH_B = 16000;
const lowHz = (v: number) => (v <= 0.01 ? 0 : Math.round(LOW_A * (LOW_B / LOW_A) ** v));
const lowV = (hz?: number) => (hz ? Math.log(hz / LOW_A) / Math.log(LOW_B / LOW_A) : 0);
const highHz = (v: number) => (v >= 0.99 ? 0 : Math.round(HIGH_A * (HIGH_B / HIGH_A) ** v));
const highV = (hz?: number) => (hz ? Math.log(hz / HIGH_A) / Math.log(HIGH_B / HIGH_A) : 1);
const fmtHz = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toFixed(1)}k` : `${hz}`);

// o mic só vale nas caixas embutidas (o IR do usuário já tem o mic gravado nele)
const builtin = (cab: string | undefined) => CABS.some((c) => c.id === cab);

/** Microfone de uma caixa (A ou B): o modelo e a posição, do centro do cone à borda. */
function MicControls({ rig, set, which }: { rig: AmpRig; set: (p: Partial<AmpRig>, history?: boolean) => void; which: 'a' | 'b' }) {
  const t = useT();
  const mic = micOf(rig, which);
  const spec = MICS.find((m) => m.id === mic.mic)!;
  const label = which === 'a' ? t.rack.micA : t.rack.micB;
  const choose = (dir: 1 | -1) => {
    const id = cycle(micsFor(which === 'a' ? rig.cab : rig.cabB).map((m) => m.id), mic.mic, dir);
    set(which === 'a' ? { micA: id } : { micB: id }, true);
  };
  const pos = (which === 'a' ? rig.micPosA : rig.micPosB) ?? DEFAULT_MIC.pos;
  const dist = (which === 'a' ? rig.micDistA : rig.micDistB) ?? DEFAULT_MIC.dist;
  return (
    <div className="cab-tools">
      <div title={`${label}: ${spec.desc}`}>
        <Picker label={label} name={`${label}: ${spec.name}`} onPrev={() => choose(-1)} onNext={() => choose(1)} />
      </div>
      <div className="cab-mix" title={t.rack.micPosTitle}>
        <RotaryKnob
          label={t.rack.micPos}
          size={26}
          value={pos}
          reset={DEFAULT_MIC.pos}
          fmt={(v) => t.rack.micPositions[Math.round(v * MIC_STEPS)]}
          onChange={(v) => set(which === 'a' ? { micPosA: v } : { micPosB: v })}
        />
      </div>
      <div className="cab-mix" title={t.rack.micDistTitle}>
        <RotaryKnob
          label={t.rack.micDist}
          size={26}
          value={dist}
          reset={DEFAULT_MIC.dist}
          fmt={(v) => t.rack.micDistances[Math.round(v * MIC_STEPS)]}
          onChange={(v) => set(which === 'a' ? { micDistA: v } : { micDistB: v })}
        />
      </div>
    </div>
  );
}

/** Combinações prontas de mics para a caixa (só troca os mics; a caixa, o amp e os pedais ficam). */
function MicSetups({ rig, set }: { rig: AmpRig; set: (p: Partial<AmpRig>, history?: boolean) => void }) {
  const t = useT();
  const list = micSetupsFor(rig);
  const active = activeMicSetup(rig);
  return (
    <div className="cab-tools">
      <select
        className="cab-setups"
        value={active ? list.indexOf(active) : -1}
        title={active ? `${active.name}: ${active.desc}` : t.rack.micSetupsTitle}
        aria-label={t.rack.micSetups}
        onChange={(e) => {
          const s = list[+e.target.value];
          if (s) set(applyMicSetup(rig, s), true);
          e.currentTarget.blur();
        }}
      >
        <option value={-1} disabled>{t.rack.micSetupsPick}</option>
        {list.map((s, i) => <option key={s.name} value={i} title={s.desc}>{s.name}</option>)}
      </select>
    </div>
  );
}

/** Gabinete com grade de tecido e falantes; abaixo, as caixas A e B, a biblioteca de IRs, o mix e os cortes. */
export function CabView({
  rig, set, onLibrary, irMissing,
}: { rig: AmpRig; set: (p: Partial<AmpRig>, history?: boolean) => void; onLibrary: () => void; irMissing: boolean }) {
  // só as caixas do instrumento do rack (os IRs do usuário valem para os dois)
  const cabs = cabsFor(rigInstrument(rig));
  const ids = [...cabs.map((c) => c.id), ...(rig.irId ? ['user'] : []), 'none'];
  const choose = (dir: 1 | -1) => set({ cab: cycle(ids, rig.cab, dir) }, true);
  const idsB = ['none', ...cabs.map((c) => c.id), ...(rig.irB ? ['user'] : [])];
  const chooseB = (dir: 1 | -1) => {
    const cabB = cycle(idsB, rig.cabB ?? 'none', dir);
    set({ cabB: cabB === 'none' ? undefined : cabB, cabBlend: rig.cabBlend ?? 0.5 }, true);
  };
  const t = useT();
  const nameB = rig.cabB === 'user' ? `IR: ${rig.irBName}` : CABS.find((c) => c.id === rig.cabB)?.name ?? t.rack.cabBNone;
  const spec = CABS.find((c) => c.id === rig.cab);
  const name = rig.cab === 'user' ? `IR: ${rig.irName}` : rig.cab === 'none' ? t.rack.cabNone : spec?.name ?? rig.cab;
  const art = CAB_ART[rig.cab] ?? CAB_ART.none;
  return (
    <div className="cab-wrap">
      <div className="cabinet" title={name}>
        <ArtSvg w={art.w} h={art.h} draw={art.draw} />
        {rig.cab === 'user' && <span className="cabinet-tag">IR</span>}
      </div>
      <div className="cab-tools">
        <Picker label={t.rack.cab} name={name} onPrev={() => choose(-1)} onNext={() => choose(1)} />
        <button onClick={onLibrary} title={t.rack.irsTitle}>{t.rack.irs}</button>
        <div className="cab-mix"><RotaryKnob label={t.rack.mix} size={26} value={rig.cabMix} reset={1} onChange={(v) => set({ cabMix: v })} /></div>
      </div>
      <div className="cab-tools">
        <Picker label={t.rack.cabB} name={nameB} onPrev={() => chooseB(-1)} onNext={() => chooseB(1)} />
        {rig.cabB && (
          <div className="cab-mix" title={t.rack.blendTitle}>
            <RotaryKnob label="A / B" size={26} value={rig.cabBlend ?? 0.5} reset={0.5} fmt={(v) => `${Math.round((1 - v) * 100)}/${Math.round(v * 100)}`} onChange={(v) => set({ cabBlend: v })} />
          </div>
        )}
        <div className="cab-mix" title={t.rack.lowCutTitle}>
          <RotaryKnob label={t.rack.lowCut} size={26} value={lowV(rig.cabLow)} reset={0} fmt={(v) => (lowHz(v) ? `${fmtHz(lowHz(v))} Hz` : t.rack.off)} onChange={(v) => set({ cabLow: lowHz(v) || undefined })} />
        </div>
        <div className="cab-mix" title={t.rack.highCutTitle}>
          <RotaryKnob label={t.rack.highCut} size={26} value={highV(rig.cabHigh)} reset={1} fmt={(v) => (highHz(v) ? `${fmtHz(highHz(v))} Hz` : t.rack.off)} onChange={(v) => set({ cabHigh: highHz(v) || undefined })} />
        </div>
      </div>
      {builtin(rig.cab) && <MicSetups rig={rig} set={set} />}
      {builtin(rig.cab) && <MicControls rig={rig} set={set} which="a" />}
      {builtin(rig.cabB) && <MicControls rig={rig} set={set} which="b" />}
      {irMissing && <small className="warn">{t.rack.irMissing}</small>}
    </div>
  );
}
