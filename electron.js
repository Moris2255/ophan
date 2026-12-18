// Das App-Fenster. Startet den lokalen Server und zeigt die Oberfläche an.
import { app, BrowserWindow, dialog, shell } from 'electron';
import path from 'node:path';

// In der fertigen EXE liegen Schlüssel und Zwischenspeicher in %APPDATA%\Orbis.
if (app.isPackaged) {
  process.env.ORBIS_DATA ||= path.join(app.getPath('userData'), 'daten');
  process.env.ORBIS_SETTINGS ||= path.join(app.getPath('userData'), 'einstellungen.json');
}
const { start } = await import('./server/server.js');

const first = app.requestSingleInstanceLock();
if (!first) app.quit();
let win;

// Was eigene Programme am PC auslösen dürfen: öffnen und auswählen
const hooks = {
  open: (target) => (/^https?:\/\//.test(target) ? shell.openExternal(target).then(() => '') : shell.openPath(target)),
  async pick() {
    const r = await dialog.showOpenDialog(win, {
      title: 'Programm hinzufügen', properties: ['openFile', 'dontAddToRecent', 'noResolveAliases'],
      filters: [{ name: 'Programme und Webseiten', extensions: ['exe', 'bat', 'cmd', 'lnk', 'py', 'html', 'htm'] }, { name: 'Alle Dateien', extensions: ['*'] }],
    });
    return r.filePaths[0];
  },
};
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(async () => {
  if (!first) return;
  // Fester Port, damit sich die App deine Auswahl merkt. Belegt? Dann irgendein freier.
  const { port } = await start(4173, hooks).catch(() => start(0, hooks));
  const home = `http://127.0.0.1:${port}`;
  win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 900, minHeight: 560, backgroundColor: '#111418', show: false,
    icon: path.join(import.meta.dirname, 'web/img/logo.png'), autoHideMenuBar: true,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#1c2127', symbolColor: '#abb3bf', height: 35 },
  });
  win.setMenuBarVisibility(false);
  // Fremde Links im normalen Browser öffnen, nie im App-Fenster.
  const outside = (url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (new URL(url).origin !== home) { e.preventDefault(); outside(url); } });
  win.webContents.session.setPermissionRequestHandler((_, name, done) => done(['fullscreen', 'clipboard-sanitized-write'].includes(name)));
  win.once('ready-to-show', () => { if (!process.env.ORBIS_TEST) win.show(); });
  await win.loadURL(home);
  if (process.env.ORBIS_TEST) { const { run } = await import(process.env.ORBIS_TEST); await run(win, app); }
});
app.on('window-all-closed', () => app.quit());
