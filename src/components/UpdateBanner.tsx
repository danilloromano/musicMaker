// Aviso de versão nova do app (só no app instalado; ver electron/updater.cjs). No Windows e no Mac a versão é
// baixada sozinha e o aviso oferece reiniciar para instalar; quando o Mac não consegue se trocar (app aberto do
// .dmg, sem permissão na pasta), o aviso abre a página de download.
import { useEffect, useState } from 'react';
import { useT } from '../i18n';

type UpdateStatus =
  | { state: 'idle' }
  | { state: 'downloading'; version: string; percent: number }
  | { state: 'ready'; version: string }
  | { state: 'available'; version: string; url: string };

interface UpdateBridge {
  status: () => Promise<UpdateStatus>;
  onStatus: (cb: (s: UpdateStatus) => void) => () => void;
  install: () => void;
  open: () => void;
}

const bridge = (globalThis as { appUpdate?: UpdateBridge }).appUpdate;

export function UpdateBanner() {
  const t = useT();
  const [s, setS] = useState<UpdateStatus>({ state: 'idle' });
  /** versão que a pessoa mandou "depois": some até aparecer outra */
  const [later, setLater] = useState<string | null>(null);

  useEffect(() => {
    if (!bridge) return;
    void bridge.status().then(setS);
    return bridge.onStatus(setS);
  }, []);

  if (s.state === 'idle' || s.version === later) return null;
  // baixando: só um aviso discreto; a pessoa não precisa fazer nada
  if (s.state === 'downloading')
    return (
      <div className="update-banner quiet" title={t.update.downloadingTitle}>
        ⬇ {t.update.downloading(s.version, s.percent)}
      </div>
    );
  return (
    <div className="update-banner">
      <span>✨ {s.state === 'ready' ? t.update.ready(s.version) : t.update.available(s.version)}</span>
      {s.state === 'ready' ? (
        <button className="primary" onClick={() => bridge?.install()} title={t.update.installTitle}>
          {t.update.install}
        </button>
      ) : (
        <button className="primary" onClick={() => bridge?.open()}>
          {t.update.download}
        </button>
      )}
      <button onClick={() => setLater(s.version)} title={s.state === 'ready' ? t.update.laterReadyTitle : undefined}>
        {t.update.later}
      </button>
    </div>
  );
}
