// Das App-Fenster. Startet den lokalen Server und zeigt die Oberfläche an.
import { app, BrowserWindow, dialog, powerMonitor, safeStorage, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

// Tests bekommen einen eigenen Ordner und lassen die echten Daten in Ruhe. In der fertigen EXE gibt es keinen Test-Haken,
// sonst könnte jemand am PC damit eigenen Code in Ophan starten und die Sperre umgehen.
if (app.isPackaged) delete process.env.OPHAN_TEST;
if (process.env.OPHAN_TEST) app.setPath('userData', process.env.OPHAN_TEST_PROFILE || fs.mkdtempSync(path.join(app.getPath('temp'), 'ophan-test-')));

// In der fertigen EXE liegen Schlüssel und Zwischenspeicher in %APPDATA%\Ophan.
// Früher hieß die App Orbis: Schlüssel, Zwischenspeicher und gemerkte Auswahl einmalig mitnehmen.
const old = path.join(app.getPath('appData'), 'Orbis'), now = app.getPath('userData');
if (!process.env.OPHAN_TEST && path.resolve(old).toLowerCase() !== path.resolve(now).toLowerCase() && fs.existsSync(old) && !fs.existsSync(now)) {
  for (const f of ['daten', 'einstellungen.json', 'Local Storage']) {
    try { if (fs.existsSync(path.join(old, f))) fs.cpSync(path.join(old, f), path.join(now, f), { recursive: true }); } catch { /* nicht schlimm */ }
  }
}
if (app.isPackaged) {
  // fest, nicht von außen umbiegbar (sonst startet Ophan mit leerem Ordner ohne Sperre)
  process.env.OPHAN_DATA = path.join(app.getPath('userData'), 'daten');
  process.env.OPHAN_SETTINGS = path.join(app.getPath('userData'), 'einstellungen.json');
}
// Sicherheitsnetz: ein hängender Abruf (Kamera, Datenquelle) darf nie ein Fehlerfenster auslösen oder die App anhalten.
// Netzfehler werden nur notiert, die App läuft weiter.
const NET = /abort|timeout|ECONNRESET|EPIPE|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|premature close|socket|terminated|fetch failed/i;
const note = (err) => { const m = `${err?.name ?? ''} ${err?.code ?? ''} ${err?.message ?? err}`; console.error(NET.test(m) ? '[net]' : '[error]', m); };
process.on('unhandledRejection', note);
process.on('uncaughtException', note);
const { start } = await import('./server/server.js');
const lock = await import('./server/lock.js');

const first = app.requestSingleInstanceLock();
if (!first) app.quit();
let win;

// Was eigene Programme am PC auslösen dürfen: öffnen und auswählen
const hooks = {
  open: (target) => (/^https?:\/\//.test(target) ? shell.openExternal(target).then(() => '') : shell.openPath(target)),
  async pick() {
    const r = await dialog.showOpenDialog(win, {
      title: 'Add program', properties: ['openFile', 'dontAddToRecent', 'noResolveAliases'],
      filters: [{ name: 'Programs and websites', extensions: ['exe', 'bat', 'cmd', 'lnk', 'py', 'html', 'htm'] }, { name: 'All files', extensions: ['*'] }],
    });
    return r.filePaths[0];
  },
};
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(async () => {
  if (!first) return;
  // Schlüssel in einstellungen.json mit Windows verschlüsseln (DPAPI): kopiert auf einen anderen PC sind sie wertlos
  try { if (await safeStorage.isAsyncEncryptionAvailable()) await (await import('./server/util.js')).useVault(safeStorage); } catch (err) { note(err); }
  // Fester Port, damit sich die App deine Auswahl merkt. Belegt? Dann irgendein freier.
  const { port } = await start(4173, hooks).catch(() => start(0, hooks));
  const home = `http://127.0.0.1:${port}`;
  win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 900, minHeight: 560, backgroundColor: '#111418', show: false,
    icon: path.join(import.meta.dirname, 'web/img/logo.png'), autoHideMenuBar: true,
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#1c2127', symbolColor: '#abb3bf', height: 45 },
  });
  win.setMenuBarVisibility(false);
  // Fremde Links im normalen Browser öffnen, nie im App-Fenster.
  const outside = (url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  // Der Sperrbildschirm läuft unter localhost (Sicherheitsschlüssel und Windows Hello brauchen einen Namen statt einer IP).
  const lockHome = `http://localhost:${port}`;
  win.webContents.on('will-navigate', (e, url) => { const o = new URL(url).origin; if (o !== home && o !== lockHome) { e.preventDefault(); outside(url); } });
  // Auto-Sperre: nach X Minuten ohne Eingabe am PC und wenn Windows gesperrt wird.
  const lockWin = (why) => {
    if (!lock.lockNow(why)) return;
    win.webContents.executeJavaScript(`localStorage.getItem('ophan.lang')`).catch(() => null)
      .then((v) => { try { return JSON.parse(v) || 'en'; } catch { return 'en'; } })
      .then((lng) => win.loadURL(`${lockHome}/sperre.html?lang=${lng}`));
  };
  const onLockPage = () => win.webContents.getURL().startsWith(lockHome);
  setInterval(() => {
    const { autoMin } = lock.settings();
    if (lock.enabled() && autoMin && !onLockPage() && powerMonitor.getSystemIdleTime() >= autoMin * 60) lockWin('auto-locked');
  }, 20_000).unref();
  powerMonitor.on('lock-screen', () => { if (lock.enabled() && lock.settings().onWinLock && !onLockPage()) lockWin('windows-locked'); });
  win.webContents.session.setPermissionRequestHandler((_, name, done) => done(['fullscreen', 'clipboard-sanitized-write'].includes(name)));
  win.once('ready-to-show', () => { if (!process.env.OPHAN_TEST) win.show(); });
  await win.loadURL(home);
  if (process.env.OPHAN_TEST) { const { run } = await import(process.env.OPHAN_TEST); await run(win, app); }
});
app.on('window-all-closed', () => app.quit());
// Eingebaute KI-Engine (server/ai.js) sofort mit beenden, nicht erst durch den Wächter.
const stopAi = () => import('./server/ai.js').then((m) => m.stopEngine()).catch(() => {});
app.on('will-quit', stopAi);
