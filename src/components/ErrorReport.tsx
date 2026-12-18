// Relato de erros: aviso "Algo deu errado" no canto, janela do relato (a pessoa escreve o que fazia, vê tudo o que
// vai junto e escolhe abrir no GitHub, copiar ou salvar) e a tela de erro quando a interface quebra.
import { Component, ReactNode, useMemo, useState } from 'react';
import { download } from '../audio/persist';
import { buildReport, clearErrors, issueUrl, logError, openReport, useErrors } from '../errorLog';
import { tr, useT } from '../i18n';

/** Aviso no canto quando acontece um erro. */
export function ErrorToast() {
  const t = useT();
  const toast = useErrors((s) => s.toast);
  if (!toast) return null;
  return (
    <div className="err-toast" role="alert">
      <span className="err-toast-msg">
        ⚠ <b>{t.report.toast}</b>
        <small>{toast.msg.length > 110 ? toast.msg.slice(0, 110) + '…' : toast.msg}</small>
      </span>
      <button className="primary" onClick={openReport}>{t.report.report}</button>
      <button title={t.report.dismiss} onClick={() => useErrors.setState({ toast: null })}>×</button>
    </div>
  );
}

/** Janela do relato. */
export function ReportDialog() {
  const t = useT();
  const open = useErrors((s) => s.open);
  const entries = useErrors((s) => s.entries);
  const [note, setNote] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const labels = { what: t.report.what, system: t.report.system, errors: t.report.errors, none: t.report.noErrors };
  // o que aparece para revisar é exatamente o que vai
  const body = useMemo(() => (open ? buildReport(note, labels) : ''), [open, note, entries, t]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  const close = () => {
    useErrors.setState({ open: false });
    setDone(null);
  };
  const title = () => {
    const first = note.trim().split('\n')[0].slice(0, 80);
    const last = entries[entries.length - 1];
    return first || (last ? last.msg.slice(0, 80) : t.report.defaultTitle);
  };
  return (
    <div className="err-back" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="err-dialog" role="dialog" aria-label={t.report.title} onKeyDown={(e) => e.stopPropagation()}>
        <h3>🐞 {t.report.title}</h3>
        <p className="err-hint">{t.report.intro}</p>
        <label className="err-label">{t.report.notePlaceholderLabel}</label>
        <textarea autoFocus rows={4} value={note} placeholder={t.report.notePlaceholder} onChange={(e) => setNote(e.target.value)} />
        <details>
          <summary>{t.report.preview(entries.length)}</summary>
          <pre className="err-pre">{body}</pre>
        </details>
        <p className="err-hint small">{t.report.privacy}</p>
        <div className="err-actions">
          <button
            className="primary"
            title={t.report.githubTitle}
            onClick={() => {
              window.open(issueUrl(title(), body), '_blank', 'noopener');
              setDone(t.report.githubDone);
            }}
          >
            {t.report.github}
          </button>
          <button
            onClick={() => {
              void navigator.clipboard.writeText(body).then(() => setDone(t.report.copied), () => setDone(t.report.copyFailed));
            }}
          >
            {t.report.copy}
          </button>
          <button
            onClick={() => {
              download(new Blob([body], { type: 'text/markdown' }), `alien-studio-relato-${new Date().toISOString().slice(0, 10)}.md`);
              setDone(t.report.saved);
            }}
          >
            {t.report.save}
          </button>
          <span className="err-done">{done}</span>
          <button className="err-clear" title={t.report.clearTitle} disabled={!entries.length} onClick={clearErrors}>
            {t.report.clear}
          </button>
          <button onClick={close}>{t.report.close}</button>
        </div>
      </div>
    </div>
  );
}

/** Se a interface quebrar ao desenhar, mostra isto (com o relato) em vez de uma tela vazia. */
export class CrashScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    const e = new Error(error.message);
    e.name = error.name;
    e.stack = `${error.stack ?? ''}\n${info.componentStack ?? ''}`;
    logError('ui', e, false);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const t = tr();
    return (
      <div className="crash">
        <div className="crash-box">
          <div className="crash-ico">👽💥</div>
          <h2>{t.report.crashTitle}</h2>
          <p>{t.report.crashText}</p>
          <div className="err-actions center">
            <button className="primary" onClick={openReport}>{t.report.report}</button>
            <button onClick={() => location.reload()}>{t.report.reload}</button>
          </div>
        </div>
        <ReportDialog />
      </div>
    );
  }
}
