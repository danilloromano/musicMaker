// Faixa de andamento embaixo dos acordes: o BPM do começo e cada mudança de BPM ao longo da música, como
// bandeiras que valem até a próxima. Duplo clique no vazio cria uma mudança no compasso; clique no número edita;
// arrastar move (encaixa no compasso; Alt = no tempo); × apaga. O áudio que segue o andamento vai junto.
import { useState } from 'react';
import { engine } from '../audio/engine';
import { retimeAudio, setTempoChanges } from '../audio/tempo';
import { useStore } from '../store';
import { barBeatLabel, barBeats, bpmAt, projectEnd } from '../types';
import { useT } from '../i18n';

const MIN = 40, MAX = 240;
const clampBpm = (v: number) => Math.max(MIN, Math.min(MAX, Math.round(v * 100) / 100));

/** Cria uma mudança de BPM no começo do compasso de `beat` (com o andamento que já vale ali). */
export function addTempoChange(beat: number): number | null {
  const s = useStore.getState();
  const p = s.project;
  const bb = barBeats(p);
  const at = Math.max(bb, Math.round(beat / bb) * bb);
  if ((p.tempoChanges ?? []).some((c) => Math.abs(c.beat - at) < 1e-6)) return null;
  s.update((q) => setTempoChanges(q, [...(q.tempoChanges ?? []), { beat: at, bpm: bpmAt(q, at) }]));
  return at;
}

export function TempoLane({ ppb, beatAt }: { ppb: number; beatAt: (clientX: number) => number }) {
  const project = useStore((s) => s.project);
  const st = useStore.getState();
  const t = useT();
  /** tempo (da música) da bandeira sendo editada: 0 = o BPM do começo */
  const [editing, setEditing] = useState<number | null>(null);
  const changes = project.tempoChanges ?? [];
  const flags = [{ beat: 0, bpm: project.bpm }, ...changes];
  const end = Math.max(projectEnd(project), ...flags.map((f) => f.beat)) + 8 * barBeats(project);

  const commit = (beat: number, text: string) => {
    setEditing(null);
    const v = +text.replace(',', '.');
    if (!Number.isFinite(v) || v <= 0) return;
    const bpm = clampBpm(v);
    if (beat === 0) {
      if (bpm !== project.bpm) st.update((p) => retimeAudio(p, bpm));
      return;
    }
    st.update((p) => setTempoChanges(p, (p.tempoChanges ?? []).map((c) => (Math.abs(c.beat - beat) < 1e-6 ? { ...c, bpm } : c))));
  };

  const drag = (e: React.PointerEvent, from: number) => {
    if (e.button !== 0 || from === 0 || editing !== null) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    let moved = false;
    let cur = from;
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 4) return;
      if (!moved) {
        st.snapshot();
        moved = true;
      }
      const p = useStore.getState().project;
      const step = ev.altKey ? 1 : barBeats(p);
      const beat = Math.max(step, Math.round(beatAt(ev.clientX) / step) * step);
      const list = p.tempoChanges ?? [];
      if (Math.abs(beat - cur) < 1e-6 || list.some((c) => Math.abs(c.beat - beat) < 1e-6)) return;
      useStore.getState().update((q) => setTempoChanges(q, (q.tempoChanges ?? []).map((c) => (Math.abs(c.beat - cur) < 1e-6 ? { ...c, beat } : c))), false);
      cur = beat;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      if (!moved) engine.seek(from);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, { once: true });
  };

  return (
    <div
      className="tempo-lane"
      onPointerDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        // as bandeiras cobrem a faixa: vale qualquer ponto fora do número e do ×
        if ((e.target as HTMLElement).closest('.tempo-val, .tempo-edit, .tempo-x')) return;
        const at = addTempoChange(beatAt(e.clientX));
        if (at !== null) setEditing(at);
      }}
      title={t.tempo.lane}
    >
      {flags.map((f, i) => {
        const next = flags[i + 1]?.beat ?? end;
        const prev = flags[i - 1]?.bpm;
        const dir = prev === undefined ? '' : f.bpm > prev ? '▲' : f.bpm < prev ? '▼' : '';
        return (
          <div
            key={f.beat}
            className={`tempo-flag ${i === 0 ? 'base' : ''}`}
            style={{ left: f.beat * ppb, width: (next - f.beat) * ppb }}
            onPointerDown={(e) => drag(e, f.beat)}
            title={i === 0 ? t.tempo.baseTitle(f.bpm) : t.tempo.changeTitle(f.bpm, barBeatLabel(project, f.beat).split('.')[0])}
          >
            {editing === f.beat ? (
              <input
                className="tempo-edit"
                autoFocus
                defaultValue={String(f.bpm)}
                inputMode="decimal"
                onPointerDown={(e) => e.stopPropagation()}
                onFocus={(e) => e.currentTarget.select()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') {
                    e.currentTarget.value = String(f.bpm);
                    e.currentTarget.blur();
                  }
                }}
                onBlur={(e) => commit(f.beat, e.currentTarget.value)}
              />
            ) : (
              <span
                className="tempo-val"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => setEditing(f.beat)}
                title={t.tempo.editTitle}
              >
                {dir && <i>{dir}</i>}♩ {t.num(f.bpm, f.bpm % 1 ? 2 : 0)}
              </span>
            )}
            {i > 0 && (
              <button
                className="tempo-x"
                title={t.tempo.remove}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={() => st.update((p) => setTempoChanges(p, (p.tempoChanges ?? []).filter((c) => Math.abs(c.beat - f.beat) > 1e-6)))}
              >
                ×
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
