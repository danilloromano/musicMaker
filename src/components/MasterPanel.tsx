// Aba "Master": medidores de loudness (LUFS, pico real, correlação), presets e a cadeia do master
// (EQ, compressor de cola, saturação, limitador) e o alvo de loudness da exportação.
import { useEffect, useRef, useState } from 'react';
import { analyzeProject, engine, renderStems } from '../audio/engine';
import { download } from '../audio/persist';
import { Analysis, BANDS, SPEC_MAX, SPEC_MIN, SPEC_POINTS } from '../audio/analysis';
import { Suggestion, suggestMaster } from '../audio/autoMaster';
import { withLoading } from '../loading';
import { DEFAULT_MASTER, DEFAULT_MULTIBAND, DEFAULT_STEREO, EXPORT_TARGETS, MASTER_GROUPS, MASTER_PRESETS, activePreset, applyPreset, masterOf } from '../audio/master';
import { MAX_AUTO_GAIN } from '../audio/export';
import { PLATFORMS, Verdict, onPlatform } from '../audio/platforms';
import { useStore } from '../store';
import { MasterSettings } from '../types';
import { Reduction, Slider, Spectrum, useRaf } from './ui';
import { tr, useT } from '../i18n';

const fmt = (v: number | undefined, digits = 1) => (v === undefined || !Number.isFinite(v) ? '–∞' : tr().num(v, digits));
const signed = (v: number, unit: string) => `${v > 0 ? '+' : ''}${fmt(v)} ${unit}`;

/** Muda o master do projeto (sliders: o próprio Slider já marca o desfazer; botões: `history`). */
function setMaster(fn: (m: MasterSettings) => MasterSettings, history = false) {
  useStore.getState().update((p) => ({ ...p, master: fn(masterOf(p.master)) }), history);
}

/** Exporta os stems (uma faixa por trilha) num .zip. */
async function exportStems() {
  const project = useStore.getState().project;
  try {
    const { blob, count } = await withLoading(tr().master.exportingStems, (progress) => renderStems(project, engine.buffers, progress));
    if (!count) {
      alert(tr().master.noStems);
      return;
    }
    download(blob, tr().master.stemsFile(project.name || tr().transport.defaultFileName));
  } catch (e) {
    alert(tr().master.stemsFailed((e as Error).message));
  }
}

export function MasterPanel() {
  const raw = useStore((s) => s.project.master);
  const m = masterOf(raw);
  const last = useStore((s) => s.lastExport);
  const target = EXPORT_TARGETS.find((t) => t.id === m.exportTarget)!;
  const active = activePreset(m);
  const eq = (k: keyof MasterSettings['eq']) => (v: number) => setMaster((x) => ({ ...x, eq: { ...x.eq, [k]: v } }));
  const comp = (k: keyof MasterSettings['comp']) => (v: number | boolean) => setMaster((x) => ({ ...x, comp: { ...x.comp, [k]: v } }), typeof v === 'boolean');
  const t = useT();
  const lim = (k: keyof MasterSettings['limiter']) => (v: number | boolean) => setMaster((x) => ({ ...x, limiter: { ...x.limiter, [k]: v } }), typeof v === 'boolean');

  return (
    <div className="fx master">
      <div className="fx-card wide">
        <h4>{t.master.preset}</h4>
        <div className="preset-selects">
          {MASTER_GROUPS.map((g) => {
            const inGroup = active && g.ids.includes(active.id) ? active.id : '';
            return (
              <label key={g.group} className={inGroup ? 'preset-group on' : 'preset-group'}>
                <small>{g.group}</small>
                <select
                  value={inGroup}
                  onChange={(e) => {
                    const p = MASTER_PRESETS.find((x) => x.id === e.target.value);
                    if (p) setMaster((x) => applyPreset(x, p.s), true);
                  }}
                >
                  <option value="" disabled>—</option>
                  {g.ids.map((id) => MASTER_PRESETS.find((p) => p.id === id)!).map((p) => (
                    <option key={p.id} value={p.id} title={p.desc}>{p.name}</option>
                  ))}
                </select>
              </label>
            );
          })}
        </div>
        {active && <p className="hint preset-desc">{active.desc}</p>}
      </div>

      <AutoMasterCard />
      <Meters target={target.lufs} ceiling={m.limiter.ceiling} />
      <ReferenceCard />

      <div className="fx-card wide">
        <h4>{t.master.spectrum}</h4>
        <Spectrum color="#00d455" points={160} labels className="big" />
      </div>

      <div className="fx-card">
        <h4>{t.master.eq}</h4>
        <Row label={t.master.eqLow} v={m.eq.low} unit="dB" min={-12} max={12} step={0.5} reset={0} onChange={eq('low')} />
        <Row label={t.master.eqLowMid} v={m.eq.lowMid} unit="dB" min={-12} max={12} step={0.5} reset={0} onChange={eq('lowMid')} />
        <Row label={t.master.eqHighMid} v={m.eq.highMid} unit="dB" min={-12} max={12} step={0.5} reset={0} onChange={eq('highMid')} />
        <Row label={t.master.eqHigh} v={m.eq.high} unit="dB" min={-12} max={12} step={0.5} reset={0} onChange={eq('high')} />
      </div>

      <div className="fx-card">
        <h4>{t.master.comp}</h4>
        <button className={m.comp.on ? 'toggle on' : 'toggle'} onClick={() => comp('on')(!m.comp.on)}>{m.comp.on ? t.master.on : t.master.off}</button>
        <Row label={t.master.threshold} v={m.comp.threshold} unit="dB" min={-40} max={0} step={0.5} reset={DEFAULT_MASTER.comp.threshold} onChange={comp('threshold')} />
        <Row label={t.master.ratio} v={m.comp.ratio} unit=": 1" min={1} max={10} step={0.1} reset={DEFAULT_MASTER.comp.ratio} onChange={comp('ratio')} />
        <Row label={t.master.attack} v={m.comp.attack} unit="ms" min={1} max={100} step={1} reset={DEFAULT_MASTER.comp.attack} onChange={comp('attack')} />
        <Row label={t.master.release} v={m.comp.release} unit="ms" min={30} max={1000} step={10} reset={DEFAULT_MASTER.comp.release} onChange={comp('release')} />
        <Row label={t.master.makeup} v={m.comp.makeup} unit="dB" min={0} max={12} step={0.5} reset={0} onChange={comp('makeup')} />
        <Reduction get={() => engine.ready ? engine.mixer.chain.compReduction() : 0} />
      </div>

      <div className="fx-card">
        <h4>{t.master.saturation}</h4>
        <Row label={t.master.warmth} v={m.saturation * 100} unit="%" min={0} max={100} step={1} reset={0} onChange={(v) => setMaster((x) => ({ ...x, saturation: v / 100 }))} />
        <small className="hint">{t.master.saturationHint}</small>
      </div>

      <div className="fx-card">
        <h4>{t.master.limiter}</h4>
        <button className={m.limiter.on ? 'toggle on' : 'toggle'} onClick={() => lim('on')(!m.limiter.on)}>{m.limiter.on ? t.master.on : t.master.off}</button>
        <Row label={t.master.gain} v={m.limiter.gain} unit="dB" min={0} max={20} step={0.5} reset={0} onChange={lim('gain')} />
        <Row label={t.master.ceiling} v={m.limiter.ceiling} unit="dBTP" min={-3} max={-0.1} step={0.1} reset={-1} onChange={lim('ceiling')} />
        <Row label={t.master.release} v={m.limiter.release} unit="ms" min={10} max={500} step={5} reset={120} onChange={lim('release')} />
        <Reduction get={() => (engine.ready ? engine.mixer.chain.reading?.reduction ?? 0 : 0)} />
      </div>

      <MultibandCard m={m} />
      <StereoCard m={m} />

      <div className="fx-card export">
        <h4>{t.master.exportTitle}</h4>
        <label className="hint">{t.master.loudnessTarget}</label>
        <select value={m.exportTarget} onChange={(e) => setMaster((x) => ({ ...x, exportTarget: e.target.value as MasterSettings['exportTarget'] }), true)}>
          {EXPORT_TARGETS.map((x) => (
            <option key={x.id} value={x.id}>{x.label}</option>
          ))}
        </select>
        <label className="hint">{t.master.format}</label>
        <div className="presets">
          {([['wav', 'WAV'], ['flac', 'FLAC'], ['mp3', 'MP3']] as const).map(([f, name]) => (
            <button key={f} className={m.exportFormat === f ? 'on' : ''} onClick={() => setMaster((x) => ({ ...x, exportFormat: f }), true)}
              title={f === 'wav' ? t.master.wavTitle : f === 'flac' ? t.master.flacTitle : t.master.mp3Title}>
              {name}
            </button>
          ))}
        </div>
        {m.exportFormat === 'mp3' ? (
          <div className="presets">
            {([320, 256, 192, 128] as const).map((k) => (
              <button key={k} className={m.exportKbps === k ? 'on' : ''} title={k >= 256 ? t.master.kbpsHigh : k === 192 ? t.master.kbpsGood : t.master.kbpsSmall} onClick={() => setMaster((x) => ({ ...x, exportKbps: k }), true)}>
                {k} kbps
              </button>
            ))}
          </div>
        ) : (
          <div className="presets">
            {([24, 16] as const).map((b) => (
              <button key={b} className={m.exportBits === b ? 'on' : ''} onClick={() => setMaster((x) => ({ ...x, exportBits: b }), true)}>
                {t.master.bits(b)}
              </button>
            ))}
          </div>
        )}
        <small className="hint">
          {target.lufs !== null
            ? t.master.autoGain(target.lufs, fmt(m.limiter.ceiling))
            : t.master.manualGain}
          {m.exportFormat === 'mp3'
            ? t.master.mp3Note
            : m.exportBits === 16
              ? t.master.ditherNote
              : ''}
        </small>
        <button
          className="stems-btn"
          title={t.master.stemsTitle}
          onClick={() => void exportStems()}
        >
          {t.master.stems}
        </button>
        {last && (
          <div className="last-export">
            {t.master.lastExport} <b>{fmt(last.lufs)} LUFS</b> · {t.master.truePeak} <b>{fmt(last.truePeak)} dBTP</b>
            {last.target !== null ? t.master.targetShort(last.target) : ''} · {t.master.limiterShort} {signed(last.gain, 'dB')}
            {last.target !== null && last.lufs < last.target - 0.5 && (
              <div className="warn">
                {t.master.missedTarget(MAX_AUTO_GAIN)}
              </div>
            )}
          </div>
        )}
      </div>
      <PlatformCard />
    </div>
  );
}

/**
 * Nas plataformas: com a música medida como sai na exportação, mostra como ela vai tocar em cada serviço
 * (quanto ele abaixa ou aumenta, se o pico está seguro, se vai ficar mais baixa que as outras).
 */
function PlatformCard() {
  const mixA = useStore((s) => s.mixAnalysis);
  const last = useStore((s) => s.lastExport);
  const exportTarget = useStore((s) => masterOf(s.project.master).exportTarget);
  const t = useT();
  // a medição mais recente: a análise da mix ou, sem ela, a última exportação
  const m = mixA ? { lufs: mixA.lufs, truePeak: mixA.truePeak, from: t.master.fromMeasure } : last ? { lufs: last.lufs, truePeak: last.truePeak, from: t.master.fromExport } : null;
  const measure = async () => {
    const p = useStore.getState().project;
    const a = await withLoading(t.master.measuring, (progress) => analyzeProject(p, engine.buffers, 'mastered', progress));
    useStore.getState().set({ mixAnalysis: a });
  };
  const results = m ? PLATFORMS.map((p) => ({ p, r: onPlatform(m.lufs, m.truePeak, p) })) : [];
  const quietOnStreaming = results.some(({ p, r }) => p.id === 'youtube' && r.verdict === 'quieter');
  const ICON: Record<Verdict, string> = { ok: '✓', quieter: '↓', 'turned-down': 'ℹ', peak: '⚠' };
  return (
    <div className="fx-card wide platforms">
      <div className="eq-head">
        <h4>{t.master.platforms}</h4>
        <button onClick={() => void measure()} title={t.master.measureTitle}>
          {m ? t.master.measureAgain : t.master.measure}
        </button>
        {m && (
          <small className="eq-tip">
            {t.master.yourSong(m.from)} <b>{fmt(m.lufs)} LUFS</b> · {t.master.truePeak} <b>{fmt(m.truePeak)} dBTP</b>. {t.master.remeasure}
          </small>
        )}
      </div>
      {!m ? (
        <small className="hint">{t.master.measureHint}</small>
      ) : (
        <>
          <table className="plat-table">
            <thead>
              <tr><th>{t.master.colPlatform}</th><th>{t.master.colReference}</th><th>{t.master.colAdjust}</th><th>{t.master.colPlays}</th><th>{t.master.colStatus}</th></tr>
            </thead>
            <tbody>
              {results.map(({ p, r }) => (
                <tr key={p.id} className={r.verdict} title={p.note}>
                  <td>{p.name}</td>
                  <td>{p.target === null ? t.master.noNormalize : `${p.target} LUFS`}</td>
                  <td>{Math.abs(r.gain) < 0.05 ? '—' : signed(r.gain, 'dB')}</td>
                  <td>{fmt(r.playedLufs)} LUFS</td>
                  <td><span className="plat-icon">{ICON[r.verdict]}</span> {r.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {quietOnStreaming && exportTarget !== 'streaming' && (
            <div className="plat-tip">
              {t.master.quietTip}
              <button onClick={() => useStore.getState().update((p) => ({ ...p, master: { ...masterOf(p.master), exportTarget: 'streaming' } }))}>
                {t.master.useStreaming}
              </button>
            </div>
          )}
          <small className="hint">{t.master.platformsHint}</small>
        </>
      )}
    </div>
  );
}

function Row({ label, v, unit, min, max, step, reset, onChange }: {
  label: string; v: number; unit: string; min: number; max: number; step: number; reset: number; onChange: (v: number) => void;
}) {
  return (
    <div className="m-row">
      <span className="m-label">{label}</span>
      <Slider min={min} max={max} step={step} value={v} reset={reset} onChange={onChange} />
      <span className="fx-val">{unit === 'dB' ? signed(v, unit) : `${fmt(v, step < 1 ? 1 : 0)} ${unit}`}</span>
    </div>
  );
}

/** Leituras de loudness do master, atualizadas a cada quadro. */
function Meters({ target, ceiling }: { target: number | null; ceiling: number }) {
  const refs = {
    m: useRef<HTMLSpanElement>(null),
    s: useRef<HTMLSpanElement>(null),
    i: useRef<HTMLSpanElement>(null),
    tp: useRef<HTMLSpanElement>(null),
    corr: useRef<HTMLDivElement>(null),
    corrTxt: useRef<HTMLSpanElement>(null),
  };
  const t = useT();
  useRaf(() => {
    const chain = engine.ready ? engine.mixer.chain : null;
    const r = chain?.reading;
    const put = (el: HTMLElement | null, v: number | undefined) => el && (el.textContent = fmt(v));
    // abaixo de -70 LUFS é silêncio para o padrão (comporta absoluta)
    const lu = (v: number | undefined) => (v !== undefined && v > -70 ? v : undefined);
    put(refs.m.current, lu(r?.momentary));
    put(refs.s.current, lu(r?.shortTerm));
    put(refs.i.current, lu(r?.integrated));
    put(refs.tp.current, chain?.maxTruePeak);
    refs.tp.current?.classList.toggle('over', (chain?.maxTruePeak ?? -Infinity) > ceiling + 0.05);
    const c = r?.correlation ?? 0;
    if (refs.corr.current) {
      refs.corr.current.style.left = `${((c + 1) / 2) * 100}%`;
      refs.corr.current.classList.toggle('bad', c < 0);
    }
    if (refs.corrTxt.current) refs.corrTxt.current.textContent = fmt(c, 2);
  });
  return (
    <div className="fx-card wide m-meters">
      <h4>{t.master.loudness}</h4>
      <div className="m-readouts">
        <div><small>{t.master.momentary}</small><span ref={refs.m} /><em>LUFS</em></div>
        <div><small>{t.master.shortTerm}</small><span ref={refs.s} /><em>LUFS</em></div>
        <div className="main">
          <small>{t.master.integrated} {target !== null ? t.master.integratedTarget(target) : ''}</small>
          <span ref={refs.i} />
          <em>LUFS</em>
        </div>
        <div>
          <small>{t.master.maxTruePeak}</small>
          <span ref={refs.tp} className="tp" title={t.master.clickReset} onClick={() => engine.ready && (engine.mixer.chain.maxTruePeak = -Infinity)} />
          <em>dBTP</em>
        </div>
        <div className="m-corr">
          <small>{t.master.phase}</small>
          <div className="m-corr-track"><div className="m-corr-dot" ref={refs.corr} /></div>
          <span ref={refs.corrTxt} className="small" />
        </div>
      </div>
      <small className="hint">
        {t.master.metersHint}
      </small>
    </div>
  );
}

/** Frequência em Hz/kHz. */
const hz = (f: number) => (f >= 1000 ? `${fmt(f / 1000, 1)} kHz` : `${Math.round(f)} Hz`);

/** Slider de frequência em escala logarítmica. */
function FreqRow({ label, v, min, max, reset, onChange }: { label: string; v: number; min: number; max: number; reset: number; onChange: (f: number) => void }) {
  const to = (f: number) => (Math.log(f / min) / Math.log(max / min)) * 1000;
  const from = (x: number) => Math.round(min * (max / min) ** (x / 1000));
  return (
    <div className="m-row">
      <span className="m-label">{label}</span>
      <Slider min={0} max={1000} step={1} value={to(v)} reset={to(reset)} onChange={(x) => onChange(from(x))} />
      <span className="fx-val">{hz(v)}</span>
    </div>
  );
}

/** Compressor multibanda: graves, médios e agudos comprimidos separadamente. */
function MultibandCard({ m }: { m: Required<MasterSettings> }) {
  const mb = m.multiband;
  const set = (fn: (x: typeof mb) => typeof mb, history = false) => setMaster((x) => ({ ...x, multiband: fn(masterOf(x).multiband) }), history);
  const band = (i: number, k: 'threshold' | 'ratio' | 'gain') => (v: number) =>
    set((x) => ({ ...x, bands: x.bands.map((b, j) => (j === i ? { ...b, [k]: v } : b)) }));
  const t = useT();
  return (
    <div className="fx-card mb-card">
      <div className="eq-head">
        <h4>{t.master.multiband}</h4>
        <button className={mb.on ? 'toggle on' : 'toggle'} onClick={() => set((x) => ({ ...x, on: !x.on }), true)}>{mb.on ? t.master.on : t.master.off}</button>
      </div>
      <small className="hint">{t.master.multibandHint}</small>
      <FreqRow label={t.master.lowMidSplit} v={mb.lowFreq} min={60} max={500} reset={DEFAULT_MULTIBAND.lowFreq} onChange={(f) => set((x) => ({ ...x, lowFreq: Math.min(f, x.highFreq / 2) }))} />
      <FreqRow label={t.master.midHighSplit} v={mb.highFreq} min={1000} max={10000} reset={DEFAULT_MULTIBAND.highFreq} onChange={(f) => set((x) => ({ ...x, highFreq: Math.max(f, x.lowFreq * 2) }))} />
      <div className="mb-bands">
        {mb.bands.map((b, i) => (
          <div key={i} className="mb-band">
            <b>{t.master.bands[i]}</b>
            <Row label={t.master.threshold} v={b.threshold} unit="dB" min={-48} max={0} step={0.5} reset={DEFAULT_MULTIBAND.bands[i].threshold} onChange={band(i, 'threshold')} />
            <Row label={t.master.ratio} v={b.ratio} unit=": 1" min={1} max={10} step={0.1} reset={DEFAULT_MULTIBAND.bands[i].ratio} onChange={band(i, 'ratio')} />
            <Row label={t.master.gain} v={b.gain} unit="dB" min={-12} max={12} step={0.5} reset={0} onChange={band(i, 'gain')} />
            <Reduction get={() => (engine.ready ? engine.mixer.chain.multiband.reductions()[i] : 0)} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Imagem estéreo: largura e graves em mono. */
function StereoCard({ m }: { m: Required<MasterSettings> }) {
  const st = m.stereo;
  const set = (patch: Partial<typeof st>, history = false) => setMaster((x) => ({ ...x, stereo: { ...masterOf(x).stereo, ...patch } }), history);
  const t = useT();
  return (
    <div className="fx-card">
      <h4>{t.master.stereo}</h4>
      <Row label={t.master.width} v={st.width * 100} unit="%" min={0} max={200} step={1} reset={100} onChange={(v) => set({ width: v / 100 })} />
      <small className="hint">{t.master.widthHint}</small>
      <button className={st.monoBass ? 'toggle on' : 'toggle'} onClick={() => set({ monoBass: !st.monoBass }, true)}>
        {t.master.monoBass(st.monoBass)}
      </button>
      {st.monoBass && <FreqRow label={t.master.below} v={st.monoFreq} min={40} max={300} reset={DEFAULT_STEREO.monoFreq} onChange={(f) => set({ monoFreq: f })} />}
      <small className="hint">{t.master.monoBassHint}</small>
    </div>
  );
}

// ---------- Referência (A/B) e master automático ----------

const ANALYSIS_ROWS: { id: 'loudness' | 'truePeak' | 'plr' | 'lra' | 'correlation'; get: (a: Analysis) => number; unit: string; digits?: number }[] = [
  { id: 'loudness', get: (a) => a.lufs, unit: 'LUFS' },
  { id: 'truePeak', get: (a) => a.truePeak, unit: 'dBTP' },
  { id: 'plr', get: (a) => a.plr, unit: 'dB' },
  { id: 'lra', get: (a) => a.lra, unit: 'LU' },
  { id: 'correlation', get: (a) => a.correlation, unit: '', digits: 2 },
];

/** Espectros médios sobrepostos (mix e referência). */
function SpectrumCompare({ mix, refA }: { mix: Analysis | null; refA: Analysis | null }) {
  const line = (a: Analysis) =>
    a.spectrum.map((v, i) => `${((i / (SPEC_POINTS - 1)) * 1000).toFixed(1)},${(Math.min(1, -v / 60) * 100).toFixed(1)}`).join(' ');
  const t = useT();
  return (
    <div className="ab-spec">
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
        {[100, 1000, 10000].map((f) => {
          const x = (Math.log(f / SPEC_MIN) / Math.log(SPEC_MAX / SPEC_MIN)) * 1000;
          return <line key={f} x1={x} x2={x} y1={0} y2={100} className="eq-grid" />;
        })}
        {refA && <polyline points={line(refA)} className="ab-ref" />}
        {mix && <polyline points={line(mix)} className="ab-mix" />}
      </svg>
      <div className="ab-legend">
        <span className="mix">{t.master.yourMix}</span> <span className="ref">{t.master.referenceLegend}</span> <small>{t.master.gridLines}</small>
      </div>
    </div>
  );
}

function ReferenceCard() {
  const reference = useStore((s) => s.project.reference);
  const abRef = useStore((s) => s.abRef);
  const abMatch = useStore((s) => s.abMatch);
  const refA = useStore((s) => s.refAnalysis);
  const mixA = useStore((s) => s.mixAnalysis);
  const st = useStore.getState();
  const file = useRef<HTMLInputElement>(null);
  const t = useT();

  // projeto aberto com referência: analisa de novo (as análises não são salvas)
  useEffect(() => {
    if (reference && !useStore.getState().refAnalysis) void engine.analyzeReference();
  }, [reference?.bufferId]);

  const analyzeMix = async () => {
    const p = useStore.getState().project;
    const a = await withLoading(tr().master.analyzingMix, (progress) => analyzeProject(p, engine.buffers, 'mastered', progress));
    useStore.getState().set({ mixAnalysis: a });
  };

  return (
    <div className="fx-card wide ab-card">
      <div className="eq-head">
        <h4>{t.master.reference}</h4>
        <input
          ref={file}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void engine.importReference(f).catch((err) => alert(tr().master.refFailed((err as Error).message)));
          }}
        />
        <button onClick={() => file.current?.click()}>{reference ? t.master.swapRef : t.master.loadRef}</button>
        {reference && (
          <button
            onClick={() => {
              st.update((p) => ({ ...p, reference: undefined }));
              st.set({ refAnalysis: null, abRef: false });
            }}
          >
            {t.master.remove}
          </button>
        )}
        <small className="eq-tip">{reference ? `♪ ${reference.name}` : t.master.refHint}</small>
      </div>
      {reference && (
        <>
          <div className="ab-switch">
            <button className={!abRef ? 'on' : ''} onClick={() => st.set({ abRef: false })}>{t.master.aMix}</button>
            <button className={abRef ? 'on' : ''} onClick={() => st.set({ abRef: true })}>{t.master.bRef}</button>
            <button
              className={abMatch ? 'toggle on' : 'toggle'}
              title={t.master.matchTitle}
              onClick={() => st.set({ abMatch: !abMatch })}
            >
              {t.master.match(abMatch)}
            </button>
            <button onClick={() => void analyzeMix()} title={t.master.analyzeMixTitle}>{t.master.analyzeMix}</button>
          </div>
          <div className="ab-body">
            <table className="ab-table">
              <thead>
                <tr><th /><th>{t.master.colMix}</th><th>{t.master.colRef}</th></tr>
              </thead>
              <tbody>
                {ANALYSIS_ROWS.map((r) => (
                  <tr key={r.id} title={t.master.rows[r.id][1]}>
                    <td>{t.master.rows[r.id][0]}</td>
                    <td>{mixA ? `${fmt(r.get(mixA), r.digits ?? 1)} ${r.unit}` : '—'}</td>
                    <td>{refA ? `${fmt(r.get(refA), r.digits ?? 1)} ${r.unit}` : '…'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="ab-bands">
              {BANDS.map((b, i) => {
                const d = mixA && refA ? mixA.bands[i] - refA.bands[i] : null;
                return (
                  <div key={b.name} className="ab-band" title={`${b.lo}–${b.hi} Hz`}>
                    <span>{b.name}</span>
                    <div className="ab-bar">
                      {d !== null && (
                        <div className={`ab-fill ${d > 0 ? 'pos' : 'neg'}`} style={{ width: `${Math.min(50, (Math.abs(d) / 12) * 50)}%`, [d > 0 ? 'left' : 'right']: '50%' }} />
                      )}
                    </div>
                    <span className="ab-d">{d === null ? '—' : `${d > 0 ? '+' : ''}${fmt(d)} dB`}</span>
                  </div>
                );
              })}
              <small className="hint">{t.master.bandsHint}</small>
            </div>
            <SpectrumCompare mix={mixA} refA={refA} />
          </div>
          {!mixA && <small className="hint">{t.master.analyzeHint}</small>}
        </>
      )}
    </div>
  );
}

function AutoMasterCard() {
  const refA = useStore((s) => s.refAnalysis);
  const [result, setResult] = useState<{ notes: Suggestion[]; settings: MasterSettings } | null>(null);
  const t = useT();
  const run = async () => {
    const p = useStore.getState().project;
    const raw = await withLoading(t.master.analyzingMix, (progress) => analyzeProject(p, engine.buffers, 'raw', progress));
    setResult(suggestMaster(raw, useStore.getState().refAnalysis, p.master));
  };
  return (
    <div className="fx-card wide auto-card">
      <div className="eq-head">
        <h4>{t.master.auto}</h4>
        <button onClick={() => void run()}>{t.master.autoRun}</button>
        {result && (
          <button
            className="primary"
            onClick={() => {
              setMaster(() => result.settings, true);
              setResult(null);
            }}
          >
            {t.master.autoApply}
          </button>
        )}
        <small className="eq-tip">{refA ? t.master.autoWithRef : t.master.autoNoRef}</small>
      </div>
      {result && (
        <ul className="auto-notes">
          {result.notes.map((n, i) => (
            <li key={i} className={n.kind}>
              {n.kind === 'fix' ? '✔' : n.kind === 'warn' ? '⚠' : '•'} {n.text}
            </li>
          ))}
        </ul>
      )}
      {result && <small className="hint">{t.master.autoHint}</small>}
    </div>
  );
}
