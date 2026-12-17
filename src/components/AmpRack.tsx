import { useState } from 'react';
import { PEDALS, PedalDef, RIG_PRESETS, defaultRig, guessInstrument, modelOf, paramsOf, pedalDefaults, pedalFor, pedalOf, rigInstrument, switchInstrument } from '../audio/amp';
import { engine } from '../audio/engine';
import { midiTarget } from '../audio/midiMap';
import { useStore } from '../store';
import { AmpRig, RigInstrument, Track } from '../types';
import { AmpHead, CabView } from './AmpVisuals';
import { RotaryKnob } from './RotaryKnob';
import { IrLibraryModal } from './IrLibraryModal';
import { applyUserPreset, deleteUserPreset, loadUserPresets, saveUserPreset } from '../audio/userPresets';
import { useT } from '../i18n';

/** Pedaleira + amplificador + caixa (impulse response) da trilha selecionada. */
export function AmpRack({ track: t }: { track: Track }) {
  const st = useStore.getState();
  const [irLib, setIrLib] = useState(false);
  const [mine, setMine] = useState(loadUserPresets);
  /** nome do timbre sendo salvo (null = campo fechado) */
  const [saving, setSaving] = useState<string | null>(null);
  const T = useT();
  const rig = t.amp;

  if (!rig) {
    return (
      <div className="empty">
        <p>
          {t.kind === 'audio'
            ? T.rack.emptyAudio
            : T.rack.emptyInstrument}
        </p>
        <button className="primary" onClick={() => st.updateTrack(t.id, { amp: defaultRig(guessInstrument(t)) })}>{T.rack.turnOn}</button>
      </div>
    );
  }

  // sempre parte do estado mais recente da loja (não do render): mexer rápido em dois controles não perde nenhum
  const current = () => useStore.getState().project.tracks.find((x) => x.id === t.id)?.amp ?? rig;
  const set = (patch: Partial<AmpRig>, history = false) => st.updateTrack(t.id, { amp: { ...current(), ...patch } }, history);
  // projetos antigos podem não ter um pedal novo (ex.: noise gate): parte dos valores padrão
  const pedalState = (d: PedalDef) => pedalOf(rig, d);
  const setPedal = (d: PedalDef, patch: { on?: boolean; p?: number[] }, history = false) => {
    const cur = current();
    set({ pedals: { ...cur.pedals, [d.id]: { ...pedalOf(cur, d), ...patch } } }, history);
  };
  /** troca o circuito de um pedal com modelos: guarda os botões do atual e recupera os do novo */
  const setModel = (d: PedalDef, id: string) => {
    const cur = current();
    const ps = pedalOf(cur, d);
    const saved = { ...ps.saved, [modelOf(d, ps.model)!.id]: ps.p };
    set({ pedals: { ...cur.pedals, [d.id]: { ...ps, model: id, p: saved[id] ?? pedalDefaults(d, id), saved } } }, true);
  };

  const inst = rigInstrument(rig);
  // pedais do instrumento; um do outro que esteja ligado (projeto antigo) continua aparecendo, para dar para desligar
  const shown = (d: PedalDef) => pedalFor(d, inst) || pedalState(d).on;
  const presets = RIG_PRESETS.filter((p) => rigInstrument(p.make()) === inst);
  const myPresets = mine.filter((p) => p.instrument === inst);
  const savePreset = () => {
    const name = (saving ?? '').trim();
    if (!name) return;
    if (myPresets.some((p) => p.name === name) && !confirm(T.rack.presetOverwrite(name))) return;
    setMine(saveUserPreset(name, current()));
    setSaving(null);
  };
  const chooseInstrument = (i: RigInstrument) => {
    if (i !== inst) set(switchInstrument(current(), i), true);
  };

  const pedal = (d: PedalDef) => {
    const ps = pedalState(d);
    const model = modelOf(d, ps.model);
    const params = paramsOf(d, ps.model);
    const knobCount = params.filter((x) => !x.options).length;
    // os valores salvos podem ter menos posições que o pedal tem hoje (botão novo): completa com os padrões
    const withValue = (i: number, v: number) => pedalDefaults(d, ps.model).map((def, j) => (j === i ? v : ps.p[j] ?? def));
    return (
      <div key={d.id} className={`stomp ${ps.on ? 'on' : ''}`} style={{ ['--c' as string]: model?.color ?? d.color }} title={model?.desc ?? d.desc}>
        <i className="screw tl" /><i className="screw tr" /><i className="screw bl" /><i className="screw br" />
        <i className="jack in" title={T.rack.input} /><i className="jack out" title={T.rack.output} />
        {d.faders ? (
          <div className="stomp-faders">
            {params.map((x, i) => {
              const v = ps.p[i] ?? x.def;
              const text = x.fmt ? x.fmt(v, ps.p) : (v * 10).toFixed(1);
              // nome que muda com os outros valores (ex.: frequência do fader conforme o tipo do Equalizador)
              const short = x.shortOf ? x.shortOf(ps.p) : x.short ?? x.label;
              const label = x.shortOf ? short : x.label;
              return (
                <label key={x.label} className="stomp-fader" title={T.rack.faderTitle(label, text)}>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={v}
                    aria-label={`${label}: ${text}`}
                    data-midi={midiTarget.pedal(t.id, d.id, i)}
                    onPointerDown={() => useStore.getState().snapshot()}
                    onKeyDown={(e) => e.stopPropagation()}
                    onChange={(e) => setPedal(d, { p: withValue(i, +e.target.value) })}
                    onDoubleClick={() => {
                      useStore.getState().snapshot();
                      setPedal(d, { p: withValue(i, x.def) });
                    }}
                  />
                  <span>{short}</span>
                </label>
              );
            })}
          </div>
        ) : (
        <>
        <div className="stomp-knobs">
          {params.map((x, i) => !x.options && (
            <RotaryKnob
              key={`${model?.id ?? ''}${x.label}`}
              midi={midiTarget.pedal(t.id, d.id, i)}
              label={x.label}
              size={knobCount > 3 ? 28 : knobCount > 2 ? 32 : 36}
              value={ps.p[i] ?? x.def}
              reset={x.def}
              fmt={x.fmt && ((v: number) => x.fmt!(v, ps.p))}
              onChange={(v) => setPedal(d, { p: withValue(i, v) })}
            />
          ))}
        </div>
        {params.some((x) => x.options) && (
          <div className="stomp-options">
            {params.map((x, i) => {
              if (!x.options) return null;
              const opts = x.options();
              const last = Math.max(1, opts.length - 1);
              const sel = Math.min(opts.length - 1, Math.round((ps.p[i] ?? x.def) * last));
              return (
                <select
                  key={`${model?.id ?? ''}${x.label}`}
                  className="stomp-model stomp-option"
                  value={sel}
                  title={x.label}
                  aria-label={`${d.name}: ${x.label}`}
                  onChange={(e) => {
                    setPedal(d, { p: withValue(i, +e.target.value / last) }, true);
                    e.currentTarget.blur();
                  }}
                >
                  {opts.map((o, k) => <option key={k} value={k}>{o}</option>)}
                </select>
              );
            })}
          </div>
        )}
        </>
        )}
        {d.toggles && (
          <div className={d.dropdowns ? "stomp-options" : "stomp-toggles"}>
            {d.toggles.map((tg, ti) => {
              const idx = params.length + ti;
              const side = (ps.p[idx] ?? tg.def) >= 0.5 ? 1 : 0;
              if (d.dropdowns || tg.menu) {
                // menu: guarda o índice da opção (0/1 nas chaves de dois lados)
                const sel = Math.min(tg.labels.length - 1, Math.max(0, Math.round(ps.p[idx] ?? tg.def)));
                return (
                  <select
                    key={tg.labels.join()}
                    className="stomp-model stomp-option"
                    value={sel}
                    title={tg.titles[sel]}
                    aria-label={`${d.name}: ${tg.labels.join(T.rack.or)}`}
                    onChange={(e) => {
                      setPedal(d, { p: withValue(idx, +e.target.value) }, true);
                      e.currentTarget.blur();
                    }}
                  >
                    {tg.labels.map((label, k) => (
                      <option key={label} value={k} title={tg.titles[k]}>{label}</option>
                    ))}
                  </select>
                );
              }
              return (
                <button
                  key={tg.labels.join()}
                  className="stomp-toggle"
                  role="switch"
                  aria-checked={side === 1}
                  aria-label={T.rack.switchAria(tg.titles[side], tg.labels[1 - side])}
                  title={T.rack.switchTitle(tg.titles[side])}
                  onClick={() => {
                    const p = [...ps.p];
                    const defs = pedalDefaults(d);
                    while (p.length <= idx) p.push(defs[p.length]);
                    p[idx] = 1 - side;
                    setPedal(d, { p }, true);
                  }}
                >
                  <span className={side === 0 ? 'on' : ''}>{tg.labels[0]}</span>
                  <i className={`lever ${side ? 'right' : 'left'}`} />
                  <span className={side === 1 ? 'on' : ''}>{tg.labels[1]}</span>
                </button>
              );
            })}
          </div>
        )}
        {d.models && model && (
          <select
            className="stomp-model"
            value={model.id}
            title={T.rack.circuit}
            aria-label={T.rack.circuitAria(d.name)}
            onChange={(e) => {
              setModel(d, e.target.value);
              e.currentTarget.blur();
            }}
          >
            {d.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        )}
        <i className="stomp-led" />
        <span className="stomp-name">{d.name}</span>
        <button
          className="stomp-switch"
          data-midi={midiTarget.pedalOn(t.id, d.id)}
          aria-pressed={ps.on}
          aria-label={T.rack.stateAria(d.name, ps.on)}
          title={ps.on ? T.rack.stompOff : T.rack.stompOn}
          onClick={() => setPedal(d, { on: !ps.on }, true)}
        />
      </div>
    );
  };

  return (
    <div className={`rack ${rig.on ? '' : 'off'}`}>
      <div className="rack-bar">
        <button className={rig.on ? 'toggle on' : 'toggle'} onClick={() => set({ on: !rig.on }, true)} title={T.rack.rackToggle}>
          ⏻ {rig.on ? T.rack.rackOn : T.rack.rackOff}
        </button>
        <div className="seg rack-inst" role="radiogroup" aria-label={T.rack.instrument} title={T.rack.instrumentTitle}>
          {(['guitar', 'bass'] as const).map((i) => (
            <button key={i} role="radio" aria-checked={inst === i} className={inst === i ? 'on' : ''} onClick={() => chooseInstrument(i)}>
              {i === 'guitar' ? T.rack.guitar : T.rack.bass}
            </button>
          ))}
        </div>
        {myPresets.length > 0 && (
          <>
            <span className="rack-lbl">{T.rack.myPresets}</span>
            <div className="presets my-presets">
              {myPresets.map((p) => (
                <span key={p.name} className="my-preset">
                  <button onClick={() => st.updateTrack(t.id, { amp: applyUserPreset(p, current()) })} title={T.rack.myPresetTitle(p.name)}>
                    {p.name}
                  </button>
                  <button
                    className="my-preset-del"
                    title={T.rack.presetDelete(p.name)}
                    aria-label={T.rack.presetDelete(p.name)}
                    onClick={() => confirm(T.rack.presetDeleteConfirm(p.name)) && setMine(deleteUserPreset(p.name, inst))}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          </>
        )}
        {saving === null ? (
          <button className="preset-save" onClick={() => setSaving('')} title={T.rack.presetSaveTitle}>
            {T.rack.presetSave}
          </button>
        ) : (
          <form
            className="preset-save-form"
            onSubmit={(e) => {
              e.preventDefault();
              savePreset();
            }}
          >
            <input
              autoFocus
              maxLength={40}
              value={saving}
              placeholder={T.rack.presetName}
              aria-label={T.rack.presetName}
              onChange={(e) => setSaving(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') setSaving(null);
              }}
            />
            <button type="submit" className="primary" disabled={!saving.trim()}>{T.rack.save}</button>
            <button type="button" onClick={() => setSaving(null)}>{T.rack.cancel}</button>
          </form>
        )}
        <span className="rack-lbl">{T.rack.presets}</span>
        <div className="presets">
          {presets.map((p) => (
            <button key={p.name} onClick={() => st.updateTrack(t.id, { amp: { ...p.make(), irId: rig.irId, irName: rig.irName, irB: rig.irB, irBName: rig.irBName } })}>
              {p.name}
            </button>
          ))}
        </div>
        <span className="hint">{T.rack.cleanHint}</span>
      </div>

      <div className="rack-chain">
        {PEDALS.filter((d) => !d.post && shown(d)).map(pedal)}

        <AmpHead rig={rig} power={rig.on} set={set} trackId={t.id} />
        <CabView
          rig={rig}
          set={set}
          onLibrary={() => setIrLib(true)}
          irMissing={(rig.cab === 'user' && !!rig.irId && !engine.buffers.has(rig.irId)) || (rig.cabB === 'user' && !!rig.irB && !engine.buffers.has(rig.irB))}
        />
        {irLib && <IrLibraryModal trackId={t.id} onClose={() => setIrLib(false)} />}

        {PEDALS.filter((d) => d.post && shown(d)).map(pedal)}
      </div>
    </div>
  );
}
