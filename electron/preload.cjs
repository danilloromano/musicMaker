// Ponte entre a página e o processo de áudio de baixa latência (ASIO/CoreAudio), via processo principal.
// Com contextIsolation a página não enxerga o ipcRenderer: só estas funções.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('audioHost', {
  send: (m) => ipcRenderer.send('audio-host', m),
  onMessage: (cb) => {
    const h = (_e, m) => cb(m);
    ipcRenderer.on('audio-host', h);
    return () => ipcRenderer.off('audio-host', h);
  },
});

// Idioma escolhido na interface: o processo principal traduz o menu do Mac.
contextBridge.exposeInMainWorld('appLang', {
  set: (lang) => ipcRenderer.send('app-lang', String(lang)),
});

// Atualização automática (ver updater.cjs): estado, instalar a versão baixada (Windows) ou abrir o download (Mac).
contextBridge.exposeInMainWorld('appUpdate', {
  status: () => ipcRenderer.invoke('app-update-status'),
  onStatus: (cb) => {
    const h = (_e, s) => cb(s);
    ipcRenderer.on('app-update', h);
    return () => ipcRenderer.off('app-update', h);
  },
  install: () => ipcRenderer.send('app-update-install'),
  open: () => ipcRenderer.send('app-update-open'),
});

// Relato de erros (ver errors.cjs): erros do processo principal e do áudio, e dados do app para o relato.
contextBridge.exposeInMainWorld('appErrors', {
  list: () => ipcRenderer.invoke('app-errors'),
  info: () => ipcRenderer.invoke('app-info'),
  onError: (cb) => {
    const h = (_e, err) => cb(err);
    ipcRenderer.on('app-error', h);
    return () => ipcRenderer.off('app-error', h);
  },
});
