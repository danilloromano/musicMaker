import { useEffect, useRef, useState } from 'react';
import { engine, renderWav } from '../audio/engine';
import { masterOf } from '../audio/master';
import { download, openProjectFile, saveProjectFile } from '../audio/persist';
import { defaultProject, savePref, setView, useStore } from '../store';
import { KEY_LETTERS, barBeatLabel, barBeats, bpmAt, keyLabel, secAt } from '../types';
import { LANGS, Lang, useLang, useT } from '../i18n';
import { importFiles } from '../audio/importFiles';
import { withLoading } from '../loading';
import { Meter, useRaf } from './ui';
import { TunerModal } from './TunerModal';
import { MetronomeMenu } from './MetronomeMenu';
import { exportMidi } from '../audio/midiProject';
import { SongGenModal } from './SongGenModal';
import { redoShortcut, shortcut } from '../platform';
import { setTempoAt } from '../audio/tempo';
import { openReport, useErrors } from '../errorLog';
import { midiTarget } from '../audio/midiMap';

export function saveProject() {
  saveProjectFile(useStore.getState().project, engine.buffers);
}

export function Transport() {
  const project = useStore((s) => s.project);
  const playing = useStore((s) => s.playing);
  const recording = useStore((s) => s.recording);
  const ppb = useStore((s) => s.ppb);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const countIn = useStore((s) => s.countIn);
  const loopOn = useStore((s) => !!s.project.loop?.on);
  const lyricsOpen = useStore((s) => s.lyricsOpen);
  const view = useStore((s) => s.view);
  const midiLearn = useStore((s) => s.midiLearn.on);
  const st = useStore.getState();
  const t = useT();
  const lang = useLang((s) => s.lang);
  const errCount = useErrors((s) => s.entries.length);

  const lcd = useRef<HTMLSpanElement>(null);
  const clock = useRef<HTMLSpanElement>(null);
  useRaf(() => {
    const b = engine.getBeat();
    const sec = secAt(project, b);
    if (lcd.current) lcd.current.textContent = barBeatLabel(project, b);
    if (clock.current) {
      clock.current.textContent = `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;
    }
    // BPM do trecho que está tocando (com mudanças de BPM ao longo da música, ele muda com o cursor)
    const now = bpmAt(project, b);
    if (!bpmFocus.current && String(now) !== bpmShown.current) {
      bpmShown.current = String(now);
      setBpmText(String(now));
    }
  });

  const [bpmText, setBpmText] = useState(String(project.bpm));
  const bpmShown = useRef(String(project.bpm));
  const bpmFocus = useRef(false);
  /** tempo da música onde o cursor estava ao começar a editar (é o trecho que muda) */
  const bpmBeat = useRef(0);
  const commitBpm = () => {
    bpmFocus.current = false;
    const v = Math.round(+bpmText);
    const p = useStore.getState().project;
    const cur = bpmAt(p, bpmBeat.current);
    // o áudio vai junto: as regiões continuam na grade (e são esticadas sem mudar a altura)
    if (v >= 40 && v <= 240 && v !== cur) st.update((q) => setTempoAt(q, bpmBeat.current, v));
    else setBpmText(String(cur));
    bpmShown.current = ''; // o próximo quadro mostra o valor certo
  };

  const openRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const [exporting, setExporting] = useState(false);
  const [tuner, setTuner] = useState(false);
  const [gen, setGen] = useState(false);

  const exportWav = async () => {
    setExporting(true);
    try {
      await engine.whenStretched();
      const project = useStore.getState().project;
      const fmt = (masterOf(project.master).exportFormat ?? 'wav').toUpperCase();
      const { blob, ext, report } = await withLoading(t.transport.exportingFmt(fmt), (progress) => renderWav(project, engine.buffers, progress));
      download(blob, `${project.name || t.transport.defaultFileName}.${ext}`);
      st.set({ lastExport: report });
    } catch (e) {
      alert(t.transport.exportFailed((e as Error).message));
    }
    setExporting(false);
  };

  const newProject = () => {
    if (!confirm(t.transport.newProjectConfirm)) return;
    engine.stop();
    engine.seek(0);
    st.loadProject(defaultProject());
  };

  return (
    <header className="transport">
      <input
        className="proj-name"
        value={project.name}
        title={t.transport.projectName}
        onChange={(e) => st.update((p) => ({ ...p, name: e.target.value }), false)}
      />
      <div className="group">
        <button className="tbtn" title={t.transport.toStart} onClick={() => engine.seek(0)}>⏮</button>
        <button data-midi={midiTarget.play} className={`tbtn ${playing ? 'on' : ''}`} title={t.transport.playStop} onClick={() => engine.toggle()}>
          {playing ? '■' : '▶'}
        </button>
        <button
          className={`tbtn rec ${recording ? 'on' : ''}`}
          data-midi={midiTarget.record}
          title={t.transport.record}
          onClick={() => void engine.toggleRecord()}
        >
          ●
        </button>
      </div>
      <div className="group view-switch" title={t.session.viewTitle}>
        <button className={view === 'arrange' ? 'on' : ''} onClick={() => setView('arrange')}>{t.session.arrange}</button>
        <button className={view === 'session' ? 'on' : ''} onClick={() => setView('session')}>{t.session.session}</button>
      </div>
      <div className="lcd">
        <div><span className="lcd-big" ref={lcd}>1.1</span><small>{t.transport.bar}</small></div>
        <div><span className="lcd-big" ref={clock}>0:00.0</span><small>{t.transport.time}</small></div>
        <div>
          <input
            className="lcd-big bpm"
            value={bpmText}
            onChange={(e) => setBpmText(e.target.value.replace(/\D/g, ''))}
            onBlur={commitBpm}
            onFocus={() => {
              bpmFocus.current = true;
              bpmBeat.current = engine.getBeat();
            }}
            title={t.tempo.transportTitle}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <small>{t.transport.bpm}</small>
        </div>
      </div>
      <button
        className={project.metronome ? 'toggle on' : 'toggle'}
        data-midi={midiTarget.metronome}
        title={t.transport.metronomeTitle}
        onClick={() => st.update((p) => ({ ...p, metronome: !p.metronome }), false)}
      >
        <span className="ico">♩</span><span className="lbl"> {t.transport.metronome}</span>
      </button>
      <MetronomeMenu />
      <button
        className={countIn ? 'toggle on' : 'toggle'}
        title={t.transport.countInTitle}
        onClick={() => {
          st.set({ countIn: !countIn });
          savePref('mm.countIn', countIn ? '0' : '1');
        }}
      >
        <span className="ico">①</span><span className="lbl"> {t.transport.countIn}</span>
      </button>
      <button
        className={project.punch?.on ? 'toggle on punch' : 'toggle'}
        title={t.transport.punchTitle}
        onClick={() => st.togglePunch(engine.getBeat())}
      >
        <span className="ico">⤓</span><span className="lbl"> {t.transport.punch}</span>
      </button>
      <button
        className={loopOn ? 'toggle on' : 'toggle'}
        data-midi={midiTarget.loop}
        title={t.transport.loopTitle}
        onClick={() => st.toggleLoop(engine.getBeat())}
      >
        <span className="ico">🔁</span><span className="lbl"> {t.transport.loop}</span>
      </button>
      <button className={tuner ? 'toggle on' : 'toggle'} title={t.transport.tunerTitle} onClick={() => setTuner(true)}>
        <span className="ico">♮</span><span className="lbl"> {t.transport.tuner}</span>
      </button>
      <button
        className={lyricsOpen ? 'toggle on' : 'toggle'}
        title={t.transport.lyricsTitle}
        onClick={() => {
          savePref('mm.lyricsOpen', lyricsOpen ? '0' : '1');
          st.set({ lyricsOpen: !lyricsOpen });
        }}
      >
        <span className="ico">📝</span><span className="lbl"> {t.transport.lyrics}</span>
      </button>
      <button
        className={midiLearn ? 'toggle on' : 'toggle'}
        title={t.midiLearn.buttonTitle}
        onClick={() => st.set({ midiLearn: { on: !midiLearn, target: null } })}
      >
        <span className="ico">🎛</span><span className="lbl"> {t.midiLearn.button}</span>
      </button>
      {tuner &&<TunerModal onClose={() => setTuner(false)} />}
      {gen && <SongGenModal onClose={() => setGen(false)} />}
      <select
        className="key-select"
        value={project.key ? `${project.key.root}:${project.key.minor ? 1 : 0}` : ''}
        title={project.key ? t.transport.keyTitleSet(t.keys.name(project.key)) : t.transport.keyTitleUnset}
        aria-label={t.transport.keyAria}
        onChange={(e) => {
          const v = e.target.value;
          st.update((p) => ({ ...p, key: v ? { root: +v.split(':')[0], minor: v.endsWith(':1') } : undefined }));
          e.currentTarget.blur();
        }}
      >
        <option value="">{t.transport.key}</option>
        <optgroup label={t.keys.major}>
          {KEY_LETTERS.map((_, i) => <option key={i} value={`${i}:0`}>{keyLabel({ root: i, minor: false })}</option>)}
        </optgroup>
        <optgroup label={t.keys.minor}>
          {KEY_LETTERS.map((_, i) => <option key={i} value={`${i}:1`}>{keyLabel({ root: i, minor: true })}</option>)}
        </optgroup>
      </select>

      <div className="spacer" />

      <div className="group">
        <button title={t.transport.undo(shortcut('Z'))} disabled={!canUndo} onClick={st.undo}>↶</button>
        <button title={t.transport.redo(redoShortcut())} disabled={!canRedo} onClick={st.redo}>↷</button>
      </div>
      <div className="group">
        <button className="gen-btn" title={t.transport.generateTitle} onClick={() => setGen(true)}>{t.transport.generate}</button>
        <button title={t.transport.newProjectTitle} onClick={newProject}>{t.transport.newProject}</button>
        <button title={t.transport.openTitle} onClick={() => openRef.current?.click()}>{t.transport.open}</button>
        <button title={t.transport.saveTitle(shortcut('S'))} onClick={saveProject}>{t.transport.save}</button>
      </div>
      <label className="zoom" title={t.transport.zoom}>
        🔍
        <input type="range" min={8} max={80} step={1} value={ppb} onChange={(e) => st.set({ ppb: +e.target.value })} />
      </label>
      <Meter className="master" />
      <select
        className="lang-select"
        value={lang}
        title={t.lang.title}
        aria-label={t.lang.label}
        onChange={(e) => {
          useLang.getState().setLang(e.target.value as Lang);
          e.currentTarget.blur();
        }}
      >
        {LANGS.map((l) => <option key={l.id} value={l.id}>🌐 {l.name}</option>)}
      </select>
      <button className="report-btn" title={t.report.buttonTitle} onClick={openReport}>
        🐞{errCount > 0 && <i>{errCount}</i>}
      </button>
      <div className="group">
        <button title={t.transport.importTitle} onClick={() => importRef.current?.click()}>
          {t.transport.import}
        </button>
        <button
          title={t.transport.midiTitle}
          onClick={() => exportMidi() || alert(t.transport.midiEmpty)}
        >
          {t.transport.midi}
        </button>
        <button className="primary" disabled={exporting} title={t.transport.exportTitle} onClick={() => void exportWav()}>
          {exporting ? t.transport.exporting : t.transport.export((masterOf(project.master).exportFormat ?? 'wav').toUpperCase())}
        </button>
      </div>

      <input
        ref={openRef}
        type="file"
        accept=".mmproj,application/json"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          try {
            engine.stop();
            st.loadProject(await withLoading(t.transport.opening, () => openProjectFile(f, engine.buffers)));
            engine.seek(0);
          } catch (err) {
            alert(t.transport.openFailed((err as Error).message));
          }
        }}
      />
      <input
        ref={importRef}
        type="file"
        accept="audio/*,.mid,.midi,.kar,audio/midi"
        multiple
        hidden
        onChange={async (e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          const bb = barBeats(useStore.getState().project);
          const at = Math.floor(engine.getBeat() / bb) * bb;
          await importFiles(files, at);
        }}
      />
    </header>
  );
}
