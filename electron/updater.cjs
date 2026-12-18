// Atualização automática a partir das Releases do GitHub.
// - Windows: o electron-updater baixa a versão nova em segundo plano (lê o latest.yml anexado à Release) e, pronta,
//   a interface oferece "Reiniciar e atualizar"; se a pessoa só fechar o app, instala ao sair.
// - Mac: sem certificado pago da Apple o app não pode se substituir sozinho. Só avisa que há versão nova e abre a
//   página de download da Release.
// Só funciona no app instalado (no `npm run dev`/`npm start` não há para onde atualizar).
const { app, BrowserWindow, ipcMain, net, shell } = require('electron');

const OWNER = 'danilloromano';
const REPO = 'musicMaker';
/** primeira verificação depois de abrir (não disputa a carga dos instrumentos) e de quanto em quanto tempo repete */
const FIRST_CHECK_MS = 15_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

/** Último estado (a interface pede ao abrir ou recarregar). */
let status = { state: 'idle' };

function send(next) {
  status = next;
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('app-update', status);
}

/** "0.7.10" > "0.7.9" (só números; sufixos como -beta ficam de fora) */
function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return false;
}

/** Mac: pergunta à API do GitHub qual é a última Release publicada. */
async function checkMac() {
  try {
    const res = await net.fetch(`https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'AlienStudio-Updater' },
    });
    if (!res.ok) return;
    const rel = await res.json();
    const version = String(rel.tag_name ?? '').replace(/^v/, '');
    if (/^\d+\.\d+\.\d+/.test(version) && newer(version, app.getVersion())) send({ state: 'available', version, url: rel.html_url });
  } catch {
    // sem internet: tenta na próxima
  }
}

function setupWindows() {
  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (info) => send({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => {
    if (status.state === 'downloading') send({ ...status, percent: Math.round(p.percent) });
  });
  autoUpdater.on('update-downloaded', (info) => send({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (e) => {
    // sem internet ou Release sem o latest.yml: fica quieto e tenta na próxima
    console.warn('[atualização]', e?.message ?? e);
    if (status.state === 'downloading') send({ state: 'idle' });
  });
  ipcMain.on('app-update-install', () => {
    if (status.state !== 'ready') return;
    app.isQuitting = true;
    // instala sem as telas do instalador e abre o app de novo
    autoUpdater.quitAndInstall(true, true);
  });
  return () => autoUpdater.checkForUpdates().catch(() => {});
}

function setupUpdater() {
  ipcMain.handle('app-update-status', () => ({ ...status, current: app.getVersion() }));
  ipcMain.on('app-update-open', () => {
    if (status.url) void shell.openExternal(status.url);
  });
  if (!app.isPackaged) return;
  let check = null;
  if (process.platform === 'win32') check = setupWindows();
  else if (process.platform === 'darwin') check = checkMac;
  if (!check) return;
  const run = () => {
    // já baixou ou já avisou: não precisa perguntar de novo
    if (status.state === 'ready' || status.state === 'available') return;
    void check();
  };
  setTimeout(run, FIRST_CHECK_MS);
  setInterval(run, EVERY_MS);
}

module.exports = { setupUpdater };
