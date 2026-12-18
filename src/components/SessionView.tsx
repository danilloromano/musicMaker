// Session View: grade de clipes (trilhas × cenas). Cada clipe toca em repetição quando disparado e entra sempre no
// próximo compasso; disparar uma cena toca a linha inteira. Os clipes são regiões guardadas em Project.clips e
// abrem no mesmo Piano Roll da timeline. A reprodução fica no motor (engine.launchClip, launchScene…).
import { Fragment, useEffect, useRef, useState } from 'react';
import { engine } from '../audio/engine';
import { midiTarget } from '../audio/midiMap';
import { fitBeats, guessBars, needsStretch, originalTempo, setOriginalTempo, setRatio } from '../audio/tempo';
import { clearWarp, needsWarp, rebaseWarp } from '../audio/warp';
import { useStore } from '../store';
import { FOLLOW_ACTIONS, FollowAction, FollowActions, Project, Region, Track, barBeats, hasFollow, regionLen, sceneCount, uid } from '../types';
import { useT } from '../i18n';
import { KIND_ICON, useRaf } from './ui';

const LENGTHS = [1, 2, 4, 8];
const NEW_CLIP_BARS = 2;

interface Menu {
  x: number;
  y: number;
  track: Track;
  slot: number;
  clip?: Region;
}

const isMidi = (t: Track) => t.kind === 'instrument' || t.kind === 'drums';

export function SessionView() {
  const project = useStore((s) => s.project);
  const session = useStore((s) => s.session);
  const playing = useStore((s) => s.playing);
  const selectedId = useStore((s) => s.selectedRegionId);
  const selectedTrackId = useStore((s) => s.selectedTrackId);
  const clipRec = useStore((s) => s.clipRec);
  const overdub = useStore((s) => s.overdub);
  const sessionRec = useStore((s) => s.sessionRec);
  const t = useT();
  const [menu, setMenu] = useState<Menu | null>(null);
  /** menu da cena (botão direito no botão da cena) */
  const [sceneMenu, setSceneMenu] = useState<{ x: number; y: number; slot: number } | null>(null);
  const scene = useStore((s) => s.scene);
  const sceneFollow = useStore((s) => s.project.sceneFollow);

  const tracks = project.tracks.filter((x) => x.kind !== 'bus');
  const rows = sceneCount(project);
  const bb = barBeats(project);
  const clips = project.clips ?? [];
  const clipAt = (trackId: string, slot: number) => clips.find((c) => c.trackId === trackId && c.slot === slot);

  // célula gravando: quantos compassos já foram e a barra dentro do compasso
  const recInfo = useRef<HTMLSpanElement>(null);
  const recBar = useRef<HTMLDivElement>(null);
  // barra de progresso de cada clipe tocando (atualizada a cada quadro, sem re-renderizar)
  const bars = useRef(new Map<string, HTMLDivElement>());
  useRaf(() => {
    const cr = useStore.getState().clipRec;
    if (cr && recInfo.current && recBar.current) {
      const b = engine.contBeat() - cr.at;
      const bbNow = barBeats(useStore.getState().project);
      const live = b >= 0 && cr.stopAt === undefined;
      recInfo.current.textContent = live ? t.session.recBars(Math.floor(b / bbNow) + 1) : '';
      recBar.current.style.width = b < 0 ? '0' : `${((b % bbNow) / bbNow) * 100}%`;
      // começou de fato (o compasso chegou): sai do "na fila" sem esperar outra renderização
      const cell = recBar.current.parentElement!;
      if (cr.stopAt === undefined && b >= 0 && cell.classList.contains('queued')) {
        cell.classList.remove('queued');
        cell.querySelector('.sg-name')!.textContent = t.session.recording;
      }
    }
    for (const [id, el] of bars.current) {
      const c = useStore.getState().project.clips?.find((x) => x.id === id);
      const b = engine.clipBeat(id);
      const len = c ? regionLen(c, useStore.getState().project.bpm) : 0;
      el.style.width = b === null || !len ? '0' : `${(b / len) * 100}%`;
    }
  });

  useEffect(() => {
    if (!menu && !sceneMenu) return;
    const close = () => {
      setMenu(null);
      setSceneMenu(null);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('blur', close);
    };
  }, [menu, sceneMenu]);

  const st = useStore.getState();
  const select = (c: Region) => {
    st.set({ selectedRegionId: c.id, selectedTrackId: c.trackId });
    if (c.notes) st.set({ editingRegionId: c.id, bottomTab: 'editor' });
  };
  const addClip = (clip: Omit<Region, 'id'>) => {
    const c = { ...clip, id: uid() };
    st.update((p) => ({ ...p, clips: [...(p.clips ?? []), c] }));
    select(c);
    return c;
  };
  const newMidiClip = (track: Track, slot: number) =>
    addClip({ trackId: track.id, name: t.session.clipName(clips.filter((c) => c.trackId === track.id).length + 1), start: 0, length: NEW_CLIP_BARS * bb, notes: [], slot });
  const freeSlotBelow = (trackId: string, from: number) => {
    let s = from + 1;
    while (clipAt(trackId, s)) s++;
    return s;
  };
  const growScenes = (slot: number) => {
    if (slot + 1 > rows) st.update((p) => ({ ...p, scenes: slot + 1 }), false);
  };

  /** Região da timeline selecionada que pode virar clipe nesta trilha. */
  const pasteable = (track: Track) => project.regions.find((r) => r.id === selectedId && r.trackId === track.id);

  const pasteRegion = (track: Track, slot: number, r: Region) =>
    addClip({ ...r, trackId: track.id, start: 0, slot, take: undefined, notes: r.notes?.map((n) => ({ ...n, id: uid() })) });

  if (!tracks.length) return <div className="session empty-note">{t.session.noTracks}</div>;

  const state = (c: Region) => {
    const p = session[c.trackId];
    if (!p) return '';
    if (p.next && p.next.clip === c.id) return 'queued';
    if (p.clip === c.id) return p.next ? 'playing leaving' : 'playing';
    return '';
  };

  return (
    <div className="session">
      <div className="session-bar">
        <button data-midi={midiTarget.stopAll} onClick={() => engine.stopAllClips()} title={t.session.stopAllTitle} disabled={!playing}>■ {t.session.stopAll}</button>
        <button onClick={() => engine.backToArrangement()} title={t.session.backToArrangeTitle} disabled={!playing}>⤺ {t.session.backToArrange}</button>
        <button
          className={`sg-arrange-rec ${sessionRec ? (playing ? 'on live' : 'on') : ''}`}
          data-midi={midiTarget.sessionRec}
          title={t.session.recArrangeTitle}
          onClick={() => engine.toggleSessionRec()}
        >
          ● {t.session.recArrange}
        </button>
        <span className="session-hint">{t.session.hint}</span>
      </div>
      <div className="session-scroll">
        <div className="session-grid" style={{ gridTemplateColumns: `96px repeat(${tracks.length}, minmax(130px, 170px))` }}>
          <div className="sg-corner" />
          {tracks.map((tr) => (
            <div
              key={tr.id}
              className={`sg-head ${tr.id === selectedTrackId ? 'sel' : ''}`}
              style={{ ['--c' as string]: tr.color }}
              onClick={() => st.set({ selectedTrackId: tr.id })}
              title={tr.name}
            >
              <span>{KIND_ICON[tr.kind]}</span> {tr.name}
            </div>
          ))}

          {Array.from({ length: rows }, (_, slot) => (
            <Fragment key={slot}>
              <button
                className={`sg-scene ${playing && scene === slot ? 'on' : ''}`}
                data-midi={midiTarget.scene(slot)}
                title={t.session.launchScene}
                onClick={() => engine.launchScene(slot)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setMenu(null);
                  setSceneMenu({ x: e.clientX, y: e.clientY, slot });
                }}
              >
                ▶ {t.session.scene(slot + 1)}
                {sceneFollow?.[slot] && hasFollow({ follow: sceneFollow[slot] }) && (
                  <span className="sg-follow" title={t.follow.badge(t.follow.sceneActions[sceneFollow[slot].a], t.follow.sceneActions[sceneFollow[slot].b], Math.round(sceneFollow[slot].chance * 100))}>
                    {' '}↪
                  </span>
                )}
              </button>
              {tracks.map((tr) => {
                const c = clipAt(tr.id, slot);
                if (clipRec?.trackId === tr.id && clipRec.slot === slot) {
                  const phase = clipRec.stopAt !== undefined ? 'stopping' : playing && engine.contBeat() >= clipRec.at ? '' : 'queued';
                  return (
                    <div
                      key={tr.id}
                      className={`sg-cell sg-recording ${phase}`}
                      title={t.session.recStopTitle}
                      onClick={() => engine.stopClipRecord()}
                    >
                      <span className="sg-rec-dot">●</span>
                      <span className="sg-name">
                        {phase === 'stopping' ? t.session.recStopping : phase === 'queued' ? t.session.recQueued : t.session.recording}
                      </span>
                      <span className="sg-rec-bars" ref={recInfo} />
                      <div className="sg-progress" ref={recBar} />
                    </div>
                  );
                }
                if (!c)
                  return (
                    <div
                      key={tr.id}
                      className="sg-cell sg-empty"
                      title={isMidi(tr) ? t.session.emptyMidiHint : t.session.emptyAudioHint}
                      onDoubleClick={() => isMidi(tr) && newMidiClip(tr, slot)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setSceneMenu(null);
                        setMenu({ x: e.clientX, y: e.clientY, track: tr, slot });
                      }}
                    >
                      <button
                        className={`sg-rec ${tr.id === selectedTrackId ? 'armed' : ''}`}
                        data-midi={midiTarget.recClip(tr.id, slot)}
                        title={t.session.record}
                        disabled={!!clipRec}
                        onClick={() => void engine.recordClip(tr.id, slot)}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        ●
                      </button>
                    </div>
                  );
                return (
                  <div
                    key={tr.id}
                    className={`sg-cell clip ${state(c)} ${c.id === selectedId ? 'sel' : ''} ${overdub?.clipId === c.id ? 'dubbing' : ''}`}
                    style={{ ['--c' as string]: tr.color }}
                    onClick={() => select(c)}
                    onDoubleClick={() => engine.launchClip(tr.id, c.id)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      select(c);
                      setSceneMenu(null);
                      setMenu({ x: e.clientX, y: e.clientY, track: tr, slot, clip: c });
                    }}
                  >
                    <button
                      className="sg-launch"
                      data-midi={midiTarget.clip(c.id)}
                      title={t.session.launch}
                      onClick={(e) => {
                        e.stopPropagation();
                        engine.launchClip(tr.id, c.id);
                      }}
                    >
                      ▶
                    </button>
                    <span className="sg-name">{c.name}</span>
                    {hasFollow(c) && (
                      <span className="sg-follow" title={t.follow.badge(t.follow.actions[c.follow!.a], t.follow.actions[c.follow!.b], Math.round(c.follow!.chance * 100))}>
                        ↪
                      </span>
                    )}
                    {(c.notes || c.bufferId) && (
                      <button
                        className={`sg-dub ${overdub?.clipId === c.id ? 'on' : ''}`}
                        data-midi={midiTarget.overdub(c.id)}
                        title={overdub?.clipId === c.id ? t.session.overdubStop : t.session.overdubTitle}
                        disabled={!!clipRec}
                        onClick={(e) => {
                          e.stopPropagation();
                          engine.toggleOverdub(c.id);
                        }}
                        onDoubleClick={(e) => e.stopPropagation()}
                      >
                        ●
                      </button>
                    )}
                    <div
                      className="sg-progress"
                      ref={(el) => {
                        if (el) bars.current.set(c.id, el);
                        else bars.current.delete(c.id);
                      }}
                    />
                  </div>
                );
              })}
            </Fragment>
          ))}

          <button className="sg-scene add" onClick={() => st.update((p) => ({ ...p, scenes: rows + 1 }), false)}>{t.session.addScene}</button>
          {tracks.map((tr) => (
            <button
              key={tr.id}
              className={`sg-stop ${session[tr.id]?.clip ? 'live' : ''}`}
              title={t.session.stopTrack}
              disabled={!playing}
              onClick={() => engine.launchClip(tr.id, null)}
            >
              ■
            </button>
          ))}
        </div>
      </div>

      {sceneMenu && (
        <div className="sg-menu" style={{ left: sceneMenu.x, top: sceneMenu.y }} onPointerDown={(e) => e.stopPropagation()}>
          <button
            onClick={() => {
              engine.launchScene(sceneMenu.slot);
              setSceneMenu(null);
            }}
          >
            ▶ {t.session.launchSceneMenu(sceneMenu.slot + 1)}
          </button>
          <SceneFollowControls slot={sceneMenu.slot} />
        </div>
      )}
      {menu && (
        <div className="sg-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()}>
          {menu.clip ? (
            <ClipMenu
              clip={menu.clip}
              bb={bb}
              close={() => setMenu(null)}
              onDuplicate={() => {
                const slot = freeSlotBelow(menu.track.id, menu.slot);
                growScenes(slot);
                pasteRegion(menu.track, slot, menu.clip!);
              }}
            />
          ) : (
            <>
              <button disabled={!!clipRec} onClick={() => { void engine.recordClip(menu.track.id, menu.slot); setMenu(null); }}>{t.session.recordHere}</button>
              {isMidi(menu.track) && (
                <button onClick={() => { newMidiClip(menu.track, menu.slot); setMenu(null); }}>{t.session.newMidi}</button>
              )}
              {(() => {
                const r = pasteable(menu.track);
                return (
                  <button disabled={!r} onClick={() => { if (r) pasteRegion(menu.track, menu.slot, r); setMenu(null); }}>
                    {t.session.pasteRegion(r?.name ?? '…')}
                  </button>
                );
              })()}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function ClipMenu({ clip, bb, close, onDuplicate }: { clip: Region; bb: number; close: () => void; onDuplicate: () => void }) {
  const t = useT();
  const st = useStore.getState();
  const run = (fn: () => void) => () => {
    fn();
    close();
  };
  return (
    <>
      <button onClick={run(() => engine.launchClip(clip.trackId, clip.id))}>▶ {t.session.launch}</button>
      {(clip.notes || clip.bufferId) && (
        <button onClick={run(() => engine.toggleOverdub(clip.id))}>
          {useStore.getState().overdub?.clipId === clip.id ? t.session.overdubStop : `● ${t.session.overdub}`}
        </button>
      )}
      {clip.notes && <button onClick={run(() => st.set({ editingRegionId: clip.id, bottomTab: 'editor' }))}>{t.session.edit}</button>}
      {clip.bufferId && <WarpControls clipId={clip.id} bb={bb} close={close} />}
      <FollowControls clipId={clip.id} />
      {clip.notes && (
        <div className="sg-menu-row">
          <span>{t.session.length}</span>
          {LENGTHS.map((n) => (
            <button key={n} className={Math.abs(clip.length - n * bb) < 1e-6 ? 'on' : ''} title={t.session.bars(n)} onClick={run(() => st.updateRegion(clip.id, { length: n * bb }))}>
              {n}
            </button>
          ))}
        </div>
      )}
      <button onClick={run(onDuplicate)}>{t.session.duplicate}</button>
      <button
        onClick={run(() => {
          const name = prompt(t.session.renamePrompt, clip.name);
          if (name?.trim()) st.updateRegion(clip.id, { name: name.trim() });
        })}
      >
        {t.session.rename}
      </button>
      <button className="danger" onClick={run(() => st.removeRegion(clip.id))}>{t.session.remove}</button>
    </>
  );
}

/**
 * Warp do clipe de áudio: seguir o andamento do projeto (esticando sem mudar a altura), dizer em que BPM o
 * áudio foi gravado ou encaixá-lo num número de compassos. O áudio esticado é feito em segundo plano.
 */
function WarpControls({ clipId, bb, close }: { clipId: string; bb: number; close: () => void }) {
  const clip = useStore((s) => s.project.clips?.find((c) => c.id === clipId));
  const bpm = useStore((s) => s.project.bpm);
  const t = useT();
  const [text, setText] = useState<string | null>(null);
  if (!clip?.bufferId) return null;
  const warp = !clip.fixedTempo;
  const tempo = originalTempo(clip, bpm);
  const beats = regionLen(clip, bpm);
  const put = (r: Region) => useStore.getState().updateRegion(clip.id, r);
  const applyText = () => {
    const v = parseFloat((text ?? '').replace(',', '.'));
    setText(null);
    if (v > 0 && Math.abs(v - tempo) > 0.01) put(setOriginalTempo(clip, v, bpm));
  };
  return (
    <>
      <label className="sg-menu-row sg-warp" title={t.session.warpTitle}>
        <input
          type="checkbox"
          checked={warp}
          onChange={(e) => (e.target.checked ? put({ ...clip, fixedTempo: undefined }) : put({ ...setRatio(clearWarp(clip, bpm), 1), fixedTempo: true }))}
        />
        <span>{t.session.warp}</span>
        {(needsStretch(clip) || needsWarp(clip, bpm)) && <em>{t.session.stretching}</em>}
      </label>
      {warp && (
        <>
          <div className="sg-menu-row" title={t.session.origTempoTitle}>
            <span>{t.session.origTempo}</span>
            <input
              className="sg-tempo"
              type="number"
              min={10}
              max={999}
              step={0.1}
              value={text ?? tempo.toFixed(1)}
              onChange={(e) => setText(e.target.value)}
              onBlur={applyText}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Enter') e.currentTarget.blur();
                if (e.key === 'Escape') setText(null);
              }}
            />
            <button title={t.session.halfTitle} onClick={() => put(setOriginalTempo(clip, tempo / 2, bpm))}>:2</button>
            <button title={t.session.doubleTitle} onClick={() => put(setOriginalTempo(clip, tempo * 2, bpm))}>×2</button>
          </div>
          <div className="sg-menu-row" title={t.session.fitTitle}>
            <span>{t.session.fit}</span>
            <button title={t.session.fitAutoTitle} onClick={() => put(fitBeats(clip, guessBars(clip, bpm, bb) * bb, bpm))}>{t.session.fitAuto}</button>
            {LENGTHS.map((n) => (
              <button key={n} className={Math.abs(beats - n * bb) < 0.01 ? 'on' : ''} title={t.session.bars(n)} onClick={() => put(fitBeats(clip, n * bb, bpm))}>
                {n}
              </button>
            ))}
          </div>
          <button
            className="sg-warp-open"
            title={t.session.markersTitle}
            onClick={() => {
              put(rebaseWarp(clip, bpm));
              useStore.getState().set({ warpEditId: clip.id });
              close();
            }}
          >
            {clip.warp ? t.session.markersEdit(clip.warp.markers.length) : t.session.markers}
          </button>
        </>
      )}
    </>
  );
}

const FOLLOW_BARS = [1, 2, 4, 8, 16];

/**
 * Follow action do clipe: depois de um tempo (uma volta ou N compassos), sorteia entre a ação A e a B (com a
 * chance da A) e faz: parar, tocar de novo ou passar para outro clipe da mesma trilha.
 */
function FollowControls({ clipId }: { clipId: string }) {
  const t = useT();
  const clip = useStore((s) => s.project.clips?.find((c) => c.id === clipId));
  if (!clip) return null;
  return (
    <FollowEditor
      value={clip.follow}
      onChange={(follow) => useStore.getState().updateRegion(clip.id, { follow })}
      labels={t.follow.actions}
      onTitle={t.follow.onTitle}
      loopTitle={t.follow.loopTitle}
      allLabel={t.follow.allTrack}
      onAll={(f) => useStore.getState().update((p) => ({ ...p, clips: (p.clips ?? []).map((c) => (c.trackId === clip.trackId ? { ...c, follow: { ...f } } : c)) }))}
    />
  );
}

/**
 * Follow action da cena: depois de um tempo (a volta do clipe mais longo dela ou N compassos), sorteia entre a ação
 * A e a B e dispara outra cena, a mesma de novo ou para tudo.
 */
function SceneFollowControls({ slot }: { slot: number }) {
  const t = useT();
  const value = useStore((s) => s.project.sceneFollow?.[slot]);
  const put = (p: Project, k: number, f: FollowActions | undefined) => {
    const next = { ...p.sceneFollow };
    if (f) next[k] = f;
    else delete next[k];
    return { ...p, sceneFollow: Object.keys(next).length ? next : undefined };
  };
  return (
    <FollowEditor
      value={value}
      onChange={(f) => useStore.getState().update((p) => put(p, slot, f))}
      labels={t.follow.sceneActions}
      onTitle={t.follow.sceneOnTitle}
      loopTitle={t.follow.sceneLoopTitle}
      allLabel={t.follow.allScenes}
      onAll={(f) =>
        useStore.getState().update((p) => {
          let q = p;
          for (let k = 0; k < sceneCount(p); k++) q = put(q, k, { ...f });
          return q;
        })
      }
    />
  );
}

/** Controles de uma follow action (do clipe ou da cena): liga, ações A e B, chance da A e depois de quanto tempo. */
function FollowEditor(props: {
  value: FollowActions | undefined;
  onChange: (f: FollowActions | undefined) => void;
  labels: Record<string, string>;
  onTitle: string;
  loopTitle: string;
  allLabel: string;
  onAll: (f: FollowActions) => void;
}) {
  const t = useT();
  const f = props.value;
  const on = !!f && hasFollow({ follow: f });
  const put = (patch: Partial<FollowActions> | null) => props.onChange(patch === null ? undefined : { a: 'next', b: 'none', chance: 1, ...f, ...patch });
  const pick = (k: 'a' | 'b') => (
    <select value={f?.[k] ?? 'none'} onChange={(e) => put({ [k]: e.target.value as FollowAction })}>
      {FOLLOW_ACTIONS.map((a) => (
        <option key={a} value={a}>{props.labels[a]}</option>
      ))}
    </select>
  );
  return (
    <div className="sg-follow-box">
      <label className="sg-menu-row" title={props.onTitle}>
        <input type="checkbox" checked={on} onChange={(e) => put(e.target.checked ? { a: f?.a && f.a !== 'none' ? f.a : 'next' } : null)} />
        <span>↪ {t.follow.title}</span>
      </label>
      {on && f && (
        <>
          <div className="sg-menu-row">
            <span>{t.follow.a}</span>
            {pick('a')}
          </div>
          <div className="sg-menu-row">
            <span>{t.follow.b}</span>
            {pick('b')}
          </div>
          <div className="sg-menu-row" title={t.follow.chanceTitle}>
            <span>{t.follow.chance}</span>
            <input type="range" min={0} max={100} step={5} value={Math.round(f.chance * 100)} onChange={(e) => put({ chance: +e.target.value / 100 })} />
            <em className="sg-follow-pct">{Math.round(f.chance * 100)}%</em>
          </div>
          <div className="sg-menu-row">
            <span>{t.follow.after}</span>
            <button className={!f.bars ? 'on' : ''} title={props.loopTitle} onClick={() => put({ bars: undefined })}>{t.follow.loop}</button>
            {FOLLOW_BARS.map((n) => (
              <button key={n} className={f.bars === n ? 'on' : ''} title={t.session.bars(n)} onClick={() => put({ bars: n })}>
                {n}
              </button>
            ))}
          </div>
          <button className="sg-follow-all" onClick={() => props.onAll(f)}>
            {props.allLabel}
          </button>
        </>
      )}
    </div>
  );
}
