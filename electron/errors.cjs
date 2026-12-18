// Erros do processo principal, do processo de áudio e das partes do Chromium: ficam guardados aqui (a interface
// pede ao abrir, então nem uma queda da tela se perde) e vão para a interface na hora, que mostra o aviso e monta o
// relato. Nada é enviado para lugar nenhum: o relato só sai se a pessoa clicar para abrir, copiar ou salvar.
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const os = require('os');

const MAX = 30;
/** erros desta execução (o mais novo no fim) */
const log = [];

/** Guarda e avisa a interface. `src`: main (processo principal), host (áudio de baixa latência) ou chromium. */
function reportError(src, err, toast = true) {
  const msg = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  const e = { t: Date.now(), src, msg, stack: err instanceof Error ? err.stack : undefined, toast };
  log.push(e);
  if (log.length > MAX) log.shift();
  console.error(`[${src}]`, msg);
  for (const w of BrowserWindow.getAllWindows()) if (!w.webContents.isDestroyed()) w.webContents.send('app-error', e);
}

function setupErrors() {
  // sem isto o Electron mostra uma caixa de erro e o app pode ficar num estado estranho; aqui o erro vira relato
  process.on('uncaughtException', (e) => reportError('main', e));
  process.on('unhandledRejection', (e) => reportError('main', e instanceof Error ? e : new Error(String(e))));

  // partes do Chromium que caem (GPU, áudio do sistema, utilitários)
  app.on('child-process-gone', (_e, d) => {
    if (d.reason === 'clean-exit') return;
    reportError('chromium', `${d.type}${d.name ? ` (${d.name})` : ''} parou: ${d.reason} (código ${d.exitCode})`);
  });

  app.on('web-contents-created', (_e, wc) => {
    // a tela caiu: guarda o motivo e recarrega (o relato aparece quando ela voltar)
    wc.on('render-process-gone', (_ev, d) => {
      if (d.reason === 'clean-exit') return;
      reportError('chromium', `A tela parou: ${d.reason} (código ${d.exitCode})`);
      setTimeout(() => !wc.isDestroyed() && wc.reload(), 500);
    });
    // links externos (abrir o relato no GitHub, páginas de download) vão para o navegador
    wc.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//.test(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
  });

  ipcMain.handle('app-errors', () => log);
  ipcMain.handle('app-info', () => ({
    version: app.getVersion(),
    os: `${process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : process.platform} ${os.release()}`,
    arch: process.arch,
    electron: process.versions.electron,
    packaged: app.isPackaged,
  }));
}

module.exports = { setupErrors, reportError };
