import { app, BrowserWindow, dialog, ipcMain, powerMonitor, safeStorage, session, shell } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

if (app.isPackaged) delete process.env.OPHAN_TEST;
if (process.env.OPHAN_TEST) app.setPath('userData', process.env.OPHAN_TEST_PROFILE || fs.mkdtempSync(path.join(app.getPath('temp'), 'ophan-test-')));

if (app.isPackaged) {
  app.setAppUserModelId('com.moris2255.ophan');
  process.env.OPHAN_DATA = path.join(app.getPath('userData'), 'daten');
  process.env.OPHAN_SETTINGS = path.join(app.getPath('userData'), 'einstellungen.json');
}
const NET = /abort|timeout|ECONNRESET|EPIPE|ETIMEDOUT|ENOTFOUND|ECONNREFUSED|premature close|socket|terminated|fetch failed/i;
const note = (err) => { const m = `${err?.name ?? ''} ${err?.code ?? ''} ${err?.message ?? err}`; console.error(NET.test(m) ? '[net]' : '[error]', m); };
process.on('unhandledRejection', note);
process.on('uncaughtException', note);
const { start } = await import('./server/server.js');
const lock = await import('./server/lock.js');
const { readMemory, writeMemory } = await import('./server/memory.js');

const first = app.requestSingleInstanceLock();
if (!first) app.quit();
let win, recording = false;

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
const memoryFile = path.join(app.getPath('userData'), 'speicher.json');
const fromOphan = (e) => /^http:\/\/127\.0\.0\.1:\d+\//.test(e.senderFrame?.url ?? '');
ipcMain.on('ophan:memory-read', (e) => { e.returnValue = fromOphan(e) ? readMemory(memoryFile) : null; });
ipcMain.on('ophan:memory-write', (e, d) => { if (fromOphan(e)) try { writeMemory(memoryFile, d); } catch (err) { note(err); } });
ipcMain.on('ophan:recording', (e, on) => { if (!fromOphan(e) || !win) return; recording = !!on; win.webContents.setBackgroundThrottling(!recording); });
const finish = async () => { if (recording) await Promise.race([win.webContents.executeJavaScript('window.ophanSaveAll?.()').catch(() => {}), new Promise((r) => setTimeout(r, 5000))]); };
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

app.whenReady().then(async () => {
  if (!first) return;
  try { if (await safeStorage.isAsyncEncryptionAvailable()) await (await import('./server/util.js')).useVault(safeStorage); } catch (err) { note(err); }
  const { port } = await start(4173, hooks).catch(() => start(0, hooks));
  const home = `http://127.0.0.1:${port}`;
  win = new BrowserWindow({
    width: 1600, height: 950, minWidth: 900, minHeight: 560, backgroundColor: '#111418', show: false,
    icon: path.join(import.meta.dirname, 'web/img/logo.png'), autoHideMenuBar: true,
    webPreferences: { preload: path.join(import.meta.dirname, 'preload.cjs'), webviewTag: true },
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#1c2127', symbolColor: '#abb3bf', height: 45 },
  });
  win.setMenuBarVisibility(false);
  const outside = (url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); };
  win.webContents.setWindowOpenHandler(({ url }) => { outside(url); return { action: 'deny' }; });
  const broadcast = /^https:\/\/x\.com\/i\/broadcasts\/\w+$/;
  const castSession = session.fromPartition('launch');
  castSession.setPermissionRequestHandler((_, name, done) => done(false));
  castSession.setPermissionCheckHandler(() => false);
  castSession.on('will-download', (e) => e.preventDefault());
  win.webContents.on('will-attach-webview', (e, prefs, params) => {
    if (!broadcast.test(params.src) || params.partition !== 'launch') return e.preventDefault();
    delete prefs.preload;
    Object.assign(prefs, { nodeIntegration: false, nodeIntegrationInSubFrames: false, contextIsolation: true, sandbox: true, webSecurity: true });
  });
  win.webContents.on('did-attach-webview', (_, guest) => {
    guest.setAudioMuted(true);
    guest.setWindowOpenHandler(() => ({ action: 'deny' }));
    guest.on('will-navigate', (e, url) => { if (!broadcast.test(url)) e.preventDefault(); });
  });
  const lockHome = `http://localhost:${port}`;
  win.webContents.on('will-navigate', (e, url) => { const o = new URL(url).origin; if (o !== home && o !== lockHome) { e.preventDefault(); outside(url); } });
  let locking = false;
  const lockWin = async (why) => {
    if (locking) return;
    locking = true;
    await finish();
    locking = false;
    if (onLockPage() || !lock.lockNow(why)) return;
    win.webContents.executeJavaScript(`localStorage.getItem('ophan.lang')`).catch(() => null)
      .then((v) => { try { return JSON.parse(v) || 'en'; } catch { return 'en'; } })
      .then((lng) => win.loadURL(`${lockHome}/sperre.html?lang=${lng}`));
  };
  const isLockPage = (url) => url.startsWith(lockHome) && !new URL(url).searchParams.get('setup');
  const onLockPage = () => isLockPage(win.webContents.getURL());
  win.on('close', (e) => {
    if (!recording) return;
    e.preventDefault();
    finish().then(() => { recording = false; if (!win.isDestroyed()) win.close(); });
  });
  win.webContents.on('did-navigate', () => { if (!recording) return; recording = false; win.webContents.setBackgroundThrottling(true); });
  win.webContents.on('did-navigate', (_, url) => { if (lock.enabled() && isLockPage(url)) win.webContents.navigationHistory.clear(); });
  let looked = Date.now(), idleThen = 0;
  const autoLock = () => {
    const { autoMin } = lock.settings(), gap = (Date.now() - looked) / 1000, slept = gap > 60 ? idleThen + gap : 0;
    looked = Date.now(); idleThen = powerMonitor.getSystemIdleTime();
    const idle = Math.max(idleThen, slept);
    if (!lock.enabled() || !autoMin || onLockPage() || idle < autoMin * 60) return;
    if (recording && !slept && idle < autoMin * 60 + 660) return;
    lockWin('auto-locked');
  };
  setInterval(autoLock, 20_000).unref();
  powerMonitor.on('resume', autoLock);
  powerMonitor.on('lock-screen', () => { if (lock.enabled() && lock.settings().onWinLock && !onLockPage()) lockWin('windows-locked'); });
  win.webContents.session.setPermissionRequestHandler((_, name, done) => done(['fullscreen', 'clipboard-sanitized-write'].includes(name)));
  win.once('ready-to-show', () => { if (!process.env.OPHAN_TEST) win.show(); });
  await win.loadURL(home);
  if (process.env.OPHAN_TEST) { const { run } = await import(process.env.OPHAN_TEST); await run(win, app); }
});
app.on('window-all-closed', () => app.quit());
const stopAi = () => import('./server/ai.js').then((m) => m.stopEngine()).catch(() => {});
app.on('will-quit', stopAi);
