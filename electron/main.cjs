const { app, BrowserWindow, Menu, ipcMain, session, systemPreferences } = require('electron');
const { fork } = require('child_process');
const path = require('path');
const { setupUpdater } = require('./updater.cjs');
const { setupErrors, reportError } = require('./errors.cjs');

// antes de tudo: um erro já na abertura também entra no relato
setupErrors();

// O app se chamava MusicMaker e os projetos salvos (IndexedDB) moram na pasta de dados com esse nome.
// Mantém a pasta antiga para ninguém perder o que já fez depois da troca de nome para Alien Studio.
app.setPath('userData', path.join(app.getPath('appData'), 'MusicMaker'));

// Buffer de captura menor: no Windows a entrada (guitarra) passa de ~10 ms para ~3 ms de atraso.
app.commandLine.appendSwitch('audio-buffer-size', '128');

/**
 * Processo de áudio de baixa latência (dist-host/audio-host.cjs, compilado de electron/host/audioHost.ts):
 * abre a placa pelo ASIO (CoreAudio no Mac) para a monitoração. Fica num processo próprio para que nada da
 * tela atrase um bloco de áudio. É um processo filho comum (o Electron rodando como Node): no utilityProcess
 * a DLL nativa do audify trava ao carregar no Windows. As mensagens vão e voltam pelo processo principal.
 */
let audioHost = null;
function startAudioHost() {
  const file = path.join(__dirname, '..', 'dist-host', 'audio-host.cjs');
  audioHost = fork(file, [], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    // 'advanced' = clone estruturado: os IRs das caixas (Float32Array) passam inteiros, sem virar JSON
    serialization: 'advanced',
  });
  audioHost.on('message', (m) => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('audio-host', m);
  });
  audioHost.on('exit', (code) => {
    audioHost = null;
    if (app.isQuitting) return;
    reportError('host', `O processo de áudio parou (código ${code})`);
    // caiu (driver travou, placa arrancada no meio): sobe de novo e avisa a interface
    for (const w of BrowserWindow.getAllWindows()) {
      w.webContents.send('audio-host', { type: 'status', running: false, deviceId: null, buffer: 0, rate: 0, latencyMs: 0, error: `O processo de áudio parou (código ${code}). Ligue a monitoração de novo.` });
    }
    setTimeout(startAudioHost, 1000);
  });
}

ipcMain.on('audio-host', (_e, m) => audioHost?.connected && audioHost.send(m));

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#2b2e32',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    autoHideMenuBar: true,
    title: 'Alien Studio',
    webPreferences: {
      contextIsolation: true,
      // o agendador de áudio usa timers; não pode ser desacelerado em segundo plano
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  // cada carregamento (inclusive recarregar) é uma interface nova: a monitoração antiga para
  win.webContents.on('did-finish-load', () => audioHost?.connected && audioHost.send({ type: 'reset' }));

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
}

/** Textos do menu do Mac nos idiomas da interface. */
const MENU_TEXT = {
  pt: {
    about: 'Sobre o Alien Studio', hide: 'Ocultar o Alien Studio', hideOthers: 'Ocultar os outros', unhide: 'Mostrar tudo',
    quit: 'Sair do Alien Studio', edit: 'Editar', cut: 'Recortar', copy: 'Copiar', paste: 'Colar', selectAll: 'Selecionar tudo',
    window: 'Janela', minimize: 'Minimizar', zoom: 'Zoom', fullscreen: 'Tela cheia', front: 'Trazer tudo para a frente',
  },
  en: {
    about: 'About Alien Studio', hide: 'Hide Alien Studio', hideOthers: 'Hide Others', unhide: 'Show All',
    quit: 'Quit Alien Studio', edit: 'Edit', cut: 'Cut', copy: 'Copy', paste: 'Paste', selectAll: 'Select All',
    window: 'Window', minimize: 'Minimize', zoom: 'Zoom', fullscreen: 'Enter Full Screen', front: 'Bring All to Front',
  },
  es: {
    about: 'Acerca de Alien Studio', hide: 'Ocultar Alien Studio', hideOthers: 'Ocultar otros', unhide: 'Mostrar todo',
    quit: 'Salir de Alien Studio', edit: 'Editar', cut: 'Cortar', copy: 'Copiar', paste: 'Pegar', selectAll: 'Seleccionar todo',
    window: 'Ventana', minimize: 'Minimizar', zoom: 'Zoom', fullscreen: 'Pantalla completa', front: 'Traer todo al frente',
  },
};

/** Idioma do sistema até a interface avisar o escolhido (português, espanhol ou, para os demais, inglês). */
function systemLang() {
  const l = (app.getLocale() || 'en').toLowerCase().split('-')[0];
  return l === 'pt' || l === 'es' ? l : 'en';
}

/**
 * Menu do Mac. O menu padrão do Electron tem Editar › Desfazer (⌘Z), que captura o atalho antes do app
 * e desfaria só o texto de um campo. Aqui o ⌘Z/⌘⇧Z ficam com o Alien Studio; copiar/colar continuam nos campos.
 */
function macMenu(lang) {
  const t = MENU_TEXT[lang] ?? MENU_TEXT.en;
  return Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about', label: t.about },
        { type: 'separator' },
        { role: 'hide', label: t.hide },
        { role: 'hideOthers', label: t.hideOthers },
        { role: 'unhide', label: t.unhide },
        { type: 'separator' },
        { role: 'quit', label: t.quit },
      ],
    },
    {
      label: t.edit,
      submenu: [
        { role: 'cut', label: t.cut },
        { role: 'copy', label: t.copy },
        { role: 'paste', label: t.paste },
        { role: 'selectAll', label: t.selectAll },
      ],
    },
    {
      label: t.window,
      submenu: [
        { role: 'minimize', label: t.minimize },
        { role: 'zoom', label: t.zoom },
        { role: 'togglefullscreen', label: t.fullscreen },
        { type: 'separator' },
        { role: 'front', label: t.front },
      ],
    },
  ]);
}

/** A interface avisa o idioma escolhido (e na abertura): refaz o menu do Mac nele. */
ipcMain.on('app-lang', (_e, lang) => {
  if (process.platform === 'darwin' && MENU_TEXT[lang]) Menu.setApplicationMenu(macMenu(lang));
});

app.whenReady().then(() => {
  if (process.platform === 'darwin') Menu.setApplicationMenu(macMenu(systemLang()));
  // microfone (gravação) e MIDI (teclado controlador); nada além disso
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
    if (permission === 'media' && process.platform === 'darwin') {
      // no Mac o sistema também precisa autorizar: mostra a pergunta do macOS na primeira vez
      systemPreferences.askForMediaAccess('microphone').then(cb, () => cb(false));
      return;
    }
    cb(permission === 'media' || permission === 'midi');
  });
  startAudioHost();
  createWindow();
  setupUpdater();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  app.isQuitting = true;
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
