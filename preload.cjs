const { ipcRenderer } = require('electron');

if (location.protocol === 'http:' && location.hostname === '127.0.0.1') {
  const all = () => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)]));
  const own = () => Object.keys(localStorage).some((k) => k.startsWith('ophan.'));
  let unsure = false;
  try {
    const saved = ipcRenderer.sendSync('ophan:memory-read');
    unsure = saved ? saved.unsure && location.port !== '4173' : location.port !== '4173';
    if (saved && saved.origin !== location.origin && !(saved.unsure && own())) {
      localStorage.clear();
      for (const [k, v] of Object.entries(saved.data)) localStorage.setItem(k, v);
    }
  } catch (err) { console.warn('Memory:', err.message); }
  let last = '';
  const keep = () => {
    const data = all(), now = JSON.stringify(data);
    if (now === last) return;
    last = now;
    ipcRenderer.send('ophan:memory-write', { origin: location.origin, unsure, data });
  };
  setInterval(keep, 3000);
  addEventListener('pagehide', keep);
  addEventListener('ophan:recording', () => ipcRenderer.send('ophan:recording', true));
  addEventListener('ophan:recorded', () => ipcRenderer.send('ophan:recording', false));
}
