export class Frames {
  constructor() { this.buf = new Uint8Array(0); this.from = 0; }
  push(chunk) {
    const b = new Uint8Array(this.buf.length + chunk.length), out = [];
    b.set(this.buf); b.set(chunk, this.buf.length);
    const mark = (i, v) => { while ((i = b.indexOf(0xff, i)) >= 0 && i + 1 < b.length) { if (b[i + 1] === v) return i; i++; } return -1; };
    let start = mark(0, 0xd8), look = Math.max(start + 2, this.from);
    while (start >= 0) {
      const end = mark(look, 0xd9);
      if (end < 0) break;
      out.push(b.slice(start, end + 2));
      start = mark(end + 2, 0xd8); look = start + 2;
      if (start < 0) { this.buf = b.slice(end + 2).slice(-1); this.from = 0; return out; }
    }
    this.buf = start < 0 ? b.slice(-1) : b.slice(start);
    if (this.buf.length > 8e6) this.buf = new Uint8Array(0);
    this.from = start < 0 ? 0 : Math.max(2, this.buf.length - 1);
    return out;
  }
}

export class Mjpeg {
  constructor() { this.fns = new Set(); this.stop = new AbortController(); this.canvas = document.createElement('canvas'); this.frames = 0; }
  on(_, fn) { this.fns.add(fn); }
  off(_, fn) { this.fns.delete(fn); }
  loadSource(url) { this.url = url; }
  attachMedia(video) { this.video = video; this.run(); }
  fail(code, details) {
    if (this.stop.signal.aborted) return;
    this.destroy();
    for (const fn of [...this.fns]) fn('error', { fatal: true, details, response: { code } });
  }
  alive() { clearTimeout(this.timer); this.timer = setTimeout(() => this.fail(0, 'no new picture'), 20000); }
  async run() {
    const split = new Frames();
    this.alive();
    try {
      const r = await fetch(this.url, { signal: this.stop.signal, cache: 'no-store' });
      if (!r.ok) return this.fail(r.status, `HTTP ${r.status}`);
      const reader = r.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return this.fail(0, 'stream ended');
        for (const jpg of split.push(value).slice(-6)) await this.show(jpg);
      }
    } catch (err) { this.fail(0, err.message); }
  }
  async show(jpg) {
    const pic = await createImageBitmap(new Blob([jpg], { type: 'image/jpeg' })).catch(() => null);
    if (!pic) return;
    if (this.stop.signal.aborted) { pic.close(); return; }
    const c = this.canvas;
    if (c.width !== pic.width || c.height !== pic.height) { c.width = pic.width; c.height = pic.height; }
    c.getContext('2d', { alpha: false }).drawImage(pic, 0, 0);
    pic.close();
    if (!this.media) {
      this.media = c.captureStream(0);
      this.track = this.media.getVideoTracks()[0];
      this.video.srcObject = this.media;
      this.video.play().catch(() => {});
    }
    this.track.requestFrame();
    this.frames++;
    this.alive();
  }
  destroy() {
    clearTimeout(this.timer);
    this.stop.abort();
    this.track?.stop();
    if (this.media && this.video?.srcObject === this.media) this.video.srcObject = null;
  }
}
