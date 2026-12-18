// Atualização automática a partir das Releases do GitHub.
// - Windows: o electron-updater baixa a versão nova em segundo plano (lê o latest.yml anexado à Release) e, pronta,
//   a interface oferece "Reiniciar e atualizar"; se a pessoa só fechar o app, instala ao sair.
// - Mac: sem certificado da Apple o electron-updater não serve; o próprio app baixa o .zip da Release, confere e se
//   troca ao reiniciar (electron/macUpdate.cjs). Se não der para trocar (app aberto do .dmg, sem permissão na pasta,
//   Release antiga sem o latest-mac.yml), só avisa e abre a página de download.
// Só funciona no app instalado (no `npm run dev`/`npm start` não há para onde atualizar).
const { app, BrowserWindow, ipcMain, net, shell } = require('electron');
const path = require('path');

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

/** Mac, quando não dá para trocar sozinho: pergunta à API do GitHub qual é a última Release publicada. */
async function checkMacNotify() {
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

function setupMac() {
  const mu = require('./macUpdate.cjs');
  const dir = path.join(app.getPath('userData'), 'updates');
  const bundle = mu.appBundlePath(process.execPath);
  /** app novo já baixado e conferido, esperando a troca */
  let next = null;
  let swapping = false;
  mu.cleanup(dir, null);

  const swap = (relaunch) => {
    if (!next || swapping) return;
    swapping = true;
    mu.scheduleSwap({ pid: process.pid, bundle, next, relaunch });
  };
  ipcMain.on('app-update-install', () => {
    if (status.state !== 'ready') return;
    swap(true);
    app.isQuitting = true;
    app.quit();
  });
  // baixou e a pessoa só fechou o app: troca ao sair (abre na versão nova da próxima vez)
  app.on('will-quit', () => swap(false));

  return async () => {
    try {
      const res = await net.fetch(`https://github.com/${OWNER}/${REPO}/releases/latest/download/latest-mac.yml`, {
        headers: { 'User-Agent': 'AlienStudio-Updater' },
      });
      // Release sem o latest-mac.yml (anteriores à 0.7.4): só avisa
      if (!res.ok) return checkMacNotify();
      const info = mu.parseLatestYml(await res.text());
      if (!info.version || !/^\d+\.\d+\.\d+/.test(info.version) || !newer(info.version, app.getVersion())) return;
      const page = `https://github.com/${OWNER}/${REPO}/releases/tag/v${info.version}`;
      const file = mu.pickFile(info.files, process.arch);
      if (!file || !mu.canReplace(bundle)) return send({ state: 'available', version: info.version, url: page });
      send({ state: 'downloading', version: info.version, percent: 0 });
      mu.cleanup(dir, info.version);
      next = await mu.prepare({
        url: `https://github.com/${OWNER}/${REPO}/releases/download/v${info.version}/${file.url}`,
        file,
        version: info.version,
        dir,
        fetchFn: net.fetch,
        onProgress: (percent) => status.state === 'downloading' && send({ ...status, percent }),
      });
      send({ state: 'ready', version: info.version });
    } catch (e) {
      // sem internet, download cortado ou arquivo que não confere: tenta na próxima verificação
      console.warn('[atualização]', e?.message ?? e);
      next = null;
      if (status.state === 'downloading') send({ state: 'idle' });
    }
  };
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
  else if (process.platform === 'darwin') check = setupMac();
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
