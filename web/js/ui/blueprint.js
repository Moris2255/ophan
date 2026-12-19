// ZEICHNUNG: jedes Flugzeugmodell von oben und von der Seite, maßstäblich aus echten Maßen (web/data/flugzeugmasse.json).
// Maße: FAA „Aircraft Characteristics Database“ (gemeinfrei), Hubschrauber, Militär und ein paar kleine Muster von Hand ergänzt.
// Zeile: Typ: [Länge m (Hubschrauber mit drehenden Rotoren), Spannweite oder Rotor m, Höhe m, Antrieb J/T/P/H, Triebwerke, Startgewicht kg]
// Die Form ist aus wenigen Angaben gebaut (Flügel oben/unten, Triebwerke, Leitwerk), Einzelheiten sind vereinfacht.
import { lang, t } from '../i18n.js';

let data = null, loading = null;
const load = () => loading ??= fetch('/data/flugzeugmasse.json').then((r) => r.json()).then((d) => { data = d; }).catch(() => { data = {}; });
export async function size(type) { await load(); return data[type] ?? null; }

// Rumpfbreite in m, wo sie deutlich von der Faustregel abweicht
const WIDTH = [[/^A38/, 7.1], [/^(B74|BLCF)/, 6.5], [/^(A33|A34|A30|A31[0]|A306)/, 5.6], [/^A35/, 6], [/^B77/, 6.2], [/^B78/, 5.8], [/^B76/, 5], [/^(MD11|DC10)/, 6], [/^(A31[89]|A32|A[12]\dN)/, 4], [/^(B7[0235]|B3[789]M|DC87)/, 3.8],
  [/^BCS/, 3.5], [/^E(1[79]|75|29)/, 3], [/^E(135|145|45X)/, 2.3], [/^CRJ/, 2.7], [/^(MD[89]|DC9|B712)/, 3.4], [/^AT[47]/, 2.9], [/^DH8/, 2.7], [/^(A124|C17$|C5M)/, 7], [/^(IL76|C130|C30J)/, 4.6], [/^B46|^RJ/, 3.6]];
const TAIL_JET = /^(CRJ|E135|E145|E45X|E35L|MD[89]|DC9|B712|BA11|F70|F100|IL62)/; // Triebwerke hinten am Rumpf
const TRI = /^(MD11|DC10|L101|B72|R72|F900|FA50|FA7X|FA8X)/;
const HIGH = /^(B52$|C5M|C27J|D228|AT[47]|DH|AN|C130|C30J|A400|C160|CN35|C295|C208|C212|SH3|SC7|D328|D228|DHC|IL76|A124|C17|B46|RJ|J328|AN72|P750|PC6|P68|AC[569]|C1[2578]|C15|C16|C18|C2[0]|C72R|C77R|C82|C162|P212|PA1|PA2[05]|PA20|PA22|HUSK|CH7|BL[18]|M5|KODI|NAVI|S108|LNP|L410|MU2|DHC[267]|A5|COUR|GC1)/;
const LOW_AGAIN = /^(PA2[3478]|P28|C21[0]$|P2(?!10|12))/; // sieht nach Hochdecker aus, ist aber keiner
const T_TAIL = /^(C5M|CRJ|E135|E145|E45X|E35L|MD[89]|DC9|B712|BA11|B72|R72|AT[47]|DH8|A400|IL76|C17$|B46|RJ|J328|D328|B350|BE20|BE30|B190|BE1|LJ|C25|C52|C6[58]|C68|C7|C5[05][0-9B]$|CL|GL|GA|G1|G2|F2TH|E5|PC24|PC12|P180|PRM|H25|HA4|BE40|HDJT|PA38|DA4|DA62|DV20)/;

const n1 = (v) => v.toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { maximumFractionDigits: 1 });
const p = (...a) => a.map((v) => +v.toFixed(2)).join(' ');

export function shape(type, [L, S, H, power, engines]) {
  if (power === 'H') return heli(L, S, H);
  if (FIGHTER[type]) return fighter(L, S, H, engines, FIGHTER[type]);
  const jet = power === 'J', biz = jet && L < 35 && !/^(B|A|E1|E2|E7|CRJ|RJ|SU|DC|MD|F70|F100)/.test(type);
  const W = WIDTH.find(([r]) => r.test(type))?.[1] ?? Math.max(1.05, Math.min(6, L * (power === 'P' ? 0.14 : biz ? 0.115 : 0.1)));
  const high = HIGH.test(type) && !LOW_AGAIN.test(type), tri = TRI.test(type), rear = jet && (TAIL_JET.test(type) || biz || tri && L < 40), tTail = T_TAIL.test(type);
  const single = engines === 1, half = S / 2, r = W / 2;
  // ---------- von oben, Nase links, Mitte y = 0 ----------
  const sweep = jet ? (/^B74|^A38|^A34|^B77|^A35|^B78/.test(type) ? 0.62 : high ? 0.42 : biz ? 0.4 : 0.5) : 0.03; // wie weit die Spitze nach hinten wandert, je m Halbspannweite
  const root = S * (jet ? (biz ? 0.17 : 0.205) : power === 'P' ? 0.145 : 0.105), tip = root * (jet ? 0.28 : power === 'P' ? 0.75 : 0.5);
  const x0 = L * (rear ? 0.42 : jet ? 0.31 : power === 'P' && single ? 0.25 : 0.37), body = [];
  const in0 = high ? 0 : r * 0.6; // Hochdecker: Flügel gehen über den Rumpf
  const wing = (s) => `M${p(x0, s * in0)}L${p(x0 + sweep * half, s * half)}L${p(x0 + sweep * half + tip, s * half)}${jet ? `L${p(x0 + root * 0.98, s * half * 0.36)}` : ''}L${p(x0 + root, s * in0)}Z`;
  const tS = S * (power === 'P' ? 0.16 : 0.17), tR = root * (jet ? 0.5 : 0.62), tX = L - tR - (tTail ? 0 : L * 0.025), tSw = jet ? 0.55 : 0.12;
  const tail = (s) => `M${p(tX - tSw * tS * 0.35, s * r * 0.15)}L${p(Math.min(L - tR * 0.45, tX + tSw * tS * 0.75), s * tS)}L${p(L, s * tS)}L${p(Math.min(L, tX + tR), s * r * 0.15)}Z`;
  const nose = jet ? W * 1.15 : W * (single ? 0.75 : 1.2), cone = L * (power === 'P' ? 0.45 : 0.28);
  const hull = `M0 0C${p(0, -r * 0.6)} ${p(nose * 0.5, -r)} ${p(nose, -r)}L${p(L - cone, -r)}C${p(L - cone * 0.5, -r)} ${p(L - cone * 0.1, -r * 0.25)} ${p(L, -r * 0.08)}L${p(L, r * 0.08)}C${p(L - cone * 0.1, r * 0.25)} ${p(L - cone * 0.5, r)} ${p(L - cone, r)}L${p(nose, r)}C${p(nose * 0.5, r)} ${p(0, r * 0.6)} 0 0Z`;
  // Triebwerke: Jets unter den Flügeln oder hinten, Propeller mit Scheibe
  const pods = [], sidePods = [], props = [], sideProps = [];
  const lead = (y) => x0 + sweep * y, ground = H * (jet ? (rear ? 0.12 : 0.13) : 0.14), hullH = Math.min(W * (/^B74|^A38/.test(type) ? 1.18 : 1.02), H * 0.52), mid = H - ground - hullH / 2;
  const eL = W * (rear ? (biz ? 1.15 : 1.25) : engines === 4 ? 0.85 : 1.15), eR = W * (rear ? (biz ? 0.2 : 0.22) : engines === 4 ? 0.24 : 0.31);
  if (jet && rear) {
    if (!single) for (const s of [-1, 1]) pods.push([L * 0.74, s * (r + eR * 1.1), eL, eR]);
    sidePods.push([L * 0.74, mid - hullH * 0.2, eL, eR]);
  } else if (jet) {
    const at = engines >= 4 ? [0.34, 0.6] : [0.33];
    for (const y of at) { for (const s of [-1, 1]) pods.push([lead(y * half) - eL * 0.62, s * y * half, eL, eR]); sidePods.push([lead(y * half) - eL * 0.62, high ? mid - hullH * 0.25 : H - ground * 0.45 - eR, eL, eR]); }
  } else if (!single) {
    const at = engines >= 4 ? [0.27, 0.52] : [0.28], R = Math.min(S * (power === 'T' ? 0.072 : 0.085), half * 0.28 - r * 0.9 > 0.4 ? half * 0.28 - r * 0.9 : 0.9);
    for (const y of at) for (const s of [-1, 1]) { pods.push([x0 - root * 0.75, s * y * half, root * 1.5, root * 0.17]); props.push([x0 - root * 0.8, s * y * half, R]); }
    const yy = high ? mid - hullH * 0.42 : mid + hullH * 0.25; sidePods.push([x0 - root * 0.75, yy, root * 1.5, root * 0.17]); sideProps.push([x0 - root * 0.8, yy, R]);
  } else { const R = Math.min(S * 0.095, 1.6); props.push([0, 0, R]); sideProps.push([0, mid, R]); }
  if (jet && tri) { pods.push([L * 0.84, 0, eL * 0.9, eR]); sidePods.push([L * 0.82, mid - hullH * 0.62, eL * 1.1, eR]); }
  const pod = ([x, y, l, q]) => `<rect class="part" x="${p(x)}" y="${p(y - q)}" width="${p(l)}" height="${p(2 * q)}" rx="${p(q * 0.6)}"/>`;
  const disc = ([x, y, q]) => `<path class="thin" d="M${p(x, y - q)}V${p(y + q)}"/>`;
  const under = jet && !rear && !high;
  const top = [under ? pods.map(pod).join('') : '', `<path class="part" d="${[-1, 1].map(wing).join('')}"/>`, !high ? `<path class="part" d="${hull}"/>` : '', !under ? pods.map(pod).join('') : '', `<path class="part" d="${[-1, 1].map(tail).join('')}"/>`, props.map(disc).join(''),
    `<path class="thin" d="M${p(L * 0.99, 0)}H${p(tX - root * 0.15)}"/>`].join('');
  const hullFirst = high ? `<path class="part" d="${hull}"/>` : '';
  // ---------- von der Seite, Boden y = H ----------
  const up = mid - hullH / 2, low = mid + hullH / 2, finX = L - Math.max(L * 0.13, root * 0.62), finTop = Math.min(root * 0.4, L * 0.07), wy = high ? up + hullH * 0.06 : low - hullH * 0.16;
  const side = `<path class="part" d="M${p(finX - L * 0.035, up + hullH * 0.04)}L${p(finX, up)}L${p(L - finTop - (jet ? 0 : L * 0.01), 0)}H${p(L)}L${p(L - L * 0.02, up + hullH * 0.28)}Z"/>`
    + `<path class="part" d="M0 ${p(mid + hullH * 0.18)}C${p(0, mid - hullH * 0.05)} ${p(nose * 0.55, up)} ${p(nose * 1.1, up)}L${p(L - cone * 0.35, up)}L${p(L, up + hullH * 0.22)}C${p(L, up + hullH * 0.36)} ${p(L - cone * 0.75, low)} ${p(L - cone * 1.05, low)}L${p(nose, low)}C${p(nose * 0.4, low)} ${p(0, mid + hullH * 0.4)} ${p(0, mid + hullH * 0.18)}Z"/>`
    + (L > 14 ? `<path class="dots" d="M${p(nose * 1.25, mid - hullH * 0.12)}H${p(L - cone)}"/>` : `<path class="thin" d="M${p(nose * 1.1, up + hullH * 0.12)}L${p(nose * 0.9, up + hullH * 0.45)}H${p(L * 0.48)}"/>`)
    + `<path class="part" d="M${p(x0, wy)}L${p(x0 + sweep * half * 0.8, wy - (high ? 0 : hullH * 0.14))}h${p(tip)}L${p(x0 + root, wy + hullH * 0.06)}Z"/>`
    + `<path class="part" d="${tTail ? `M${p(L - finTop * 1.5, 0)}H${p(L + L * 0.012)}l${p(-L * 0.02, H * 0.035)}H${p(L - finTop * 1.4)}Z` : `M${p(L - tR, up + hullH * 0.2)}L${p(L - tR * 0.3, up + hullH * 0.08)}H${p(L)}L${p(L - tR * 0.1, up + hullH * 0.24)}Z`}"/>`
    + sidePods.map(pod).join('') + sideProps.map(disc).join('') + wheels([[L * (L > 14 ? 0.13 : 0.14), ground * 0.42], [x0 + root * (rear ? 0.75 : 0.72), ground * 0.5]], H, low);
  return { top: hullFirst + top, side, L, S, H };
}
const wheels = (list, H, low) => list.map(([x, q]) => `<path class="thin" d="M${p(x, low - 0.02)}V${p(H - q)}"/><circle class="part" cx="${p(x)}" cy="${p(H - q)}" r="${p(q)}"/>`).join('');

// Kampf- und Schulungsjets: [Flügel delta oder trap, Seitenleitwerke, Vorflügel (Canards)]
const FIGHTER = { F16: ['trap', 1], F15: ['trap', 2], F18H: ['trap', 2], F18S: ['trap', 2], F35: ['trap', 2], F22: ['trap', 2], TOR: ['trap', 1], T38: ['trap', 1], F5: ['trap', 1], HAWK: ['trap', 1], M346: ['trap', 1], L39: ['trap', 1],
  EUFI: ['delta', 1, true], RFAL: ['delta', 1, true], SB39: ['delta', 1, true], MIR2: ['delta', 1] };
function fighter(L, S, H, engines, [wing, fins, canard]) {
  const r = L * (engines > 1 ? 0.062 : 0.046), half = S / 2, delta = wing === 'delta', end = L * 0.96;
  const x0 = L * (delta ? 0.4 : 0.42), root = L * (delta ? 0.46 : 0.31), tip = root * (delta ? 0.08 : 0.28), back = delta ? 0 : -root * 0.06;
  const part = (d) => `<path class="part" d="${d}"/>`, thin = (d) => `<path class="thin" d="${d}"/>`;
  const wings = [-1, 1].map((s) => `M${p(x0, s * r * 0.7)}L${p(x0 + root - tip + back, s * half)}L${p(x0 + root + back, s * half)}L${p(x0 + root, s * r * 0.7)}Z`).join('');
  const small = (x, l, w) => [-1, 1].map((s) => `M${p(x, s * r * 0.6)}L${p(x + l * 0.7, s * w)}L${p(x + l, s * w)}L${p(x + l * 0.95, s * r * 0.6)}Z`).join('');
  const hull = `M0 0C${p(L * 0.06, -r * 0.35)} ${p(L * 0.14, -r * 0.6)} ${p(L * 0.24, -r * 0.65)}L${p(L * 0.36, -r)}H${p(L * 0.84)}L${p(end, -r * 0.7)}V${p(r * 0.7)}L${p(L * 0.84, r)}H${p(L * 0.36)}L${p(L * 0.24, r * 0.65)}C${p(L * 0.14, r * 0.6)} ${p(L * 0.06, r * 0.35)} 0 0Z`;
  const top = part(wings) + (delta ? '' : part(small(L * 0.8, L * 0.2, half * 0.56))) + (canard ? part(small(L * 0.2, L * 0.1, half * 0.38)) : '') + part(hull)
    + part(`M${p(L * 0.15, 0)}C${p(L * 0.18, -r * 0.45)} ${p(L * 0.28, -r * 0.45)} ${p(L * 0.33, 0)}C${p(L * 0.28, r * 0.45)} ${p(L * 0.18, r * 0.45)} ${p(L * 0.15, 0)}Z`)
    + (fins > 1 ? [-1, 1].map((s) => thin(`M${p(L * 0.72, s * r * 0.85)}L${p(L * 0.9, s * r * 1.15)}`)).join('') : thin(`M${p(L * 0.7, 0)}H${p(L * 0.97)}`)) + (engines > 1 ? thin(`M${p(L * 0.86, 0)}H${p(end)}`) : '');
  const h = H * 0.3, up = H * 0.45, low = up + h, mid = up + h * 0.5;
  const side = part(`M${p(L * 0.7, up + h * 0.1)}L${p(L * 0.86, 0)}H${p(L * 0.96)}L${p(L * 0.94, up + h * 0.1)}Z`)
    + part(`M0 ${p(mid + h * 0.05)}C${p(L * 0.08, mid - h * 0.28)} ${p(L * 0.12, up + h * 0.12)} ${p(L * 0.16, up + h * 0.08)}H${p(L * 0.4)}L${p(L * 0.8, up)}L${p(end, up + h * 0.2)}V${p(up + h * 0.72)}L${p(L * 0.84, low)}H${p(L * 0.34)}L${p(L * 0.2, low - h * 0.18)}C${p(L * 0.1, low - h * 0.22)} ${p(L * 0.04, mid + h * 0.2)} 0 ${p(mid + h * 0.05)}Z`)
    + part(`M${p(L * 0.15, up + h * 0.1)}C${p(L * 0.19, up - h * 0.42)} ${p(L * 0.27, up - h * 0.42)} ${p(L * 0.36, up + h * 0.06)}Z`)
    + part(`M${p(x0, mid + h * 0.16)}L${p(x0 + root, mid + h * 0.08)}V${p(mid + h * 0.22)}Z`) + (delta ? '' : part(`M${p(L * 0.82, mid)}L${p(L, mid - h * 0.06)}V${p(mid + h * 0.1)}Z`));
  return { top, side: side + wheels([[L * 0.24, H * 0.055], [L * 0.6, H * 0.075]], H, low), L, S, H };
}

// Hubschrauber: L = mit drehenden Rotoren, S = Durchmesser des Hauptrotors
function heli(L, S, H) {
  const c = S / 2, cab = S * 0.47, w = S * 0.085, x = c - cab * 0.52, tr = Math.max(0.6, S * 0.085), end = L - tr, up = H * 0.3, low = H * 0.86, mid = (up + low) / 2;
  const top = `<circle class="disc" cx="${p(c)}" cy="0" r="${p(c)}"/><path class="part" d="M${p(x, 0)}C${p(x, -w)} ${p(x + cab * 0.2, -w)} ${p(x + cab * 0.4, -w)}L${p(x + cab * 0.75, -w)}L${p(x + cab, -w * 0.3)}L${p(end, -w * 0.18)}V${p(w * 0.18)}L${p(x + cab, w * 0.3)}L${p(x + cab * 0.75, w)}L${p(x + cab * 0.4, w)}C${p(x + cab * 0.2, w)} ${p(x, w)} ${p(x, 0)}Z"/>`
    + `<path class="part" d="M${p(end - S * 0.14, -S * 0.11)}h${p(S * 0.05)}V${p(S * 0.11)}h${p(-S * 0.05)}Z"/><path class="thin" d="M${p(end - tr, S * 0.04)}H${p(L)}"/>`
    + [35, 125, 215, 305].map((a) => `<path class="blade" d="M${p(c, 0)}L${p(c + Math.cos(a * Math.PI / 180) * c, Math.sin(a * Math.PI / 180) * c)}"/>`).join('') + `<circle class="part" cx="${p(c)}" cy="0" r="${p(S * 0.018)}"/>`;
  const side = `<path class="thin" d="M${p(c, up)}V${p(H * 0.08)}"/><path class="blade" d="M0 ${p(H * 0.1)}H${p(S)}"/>`
    + `<path class="part" d="M${p(x, mid + (low - mid) * 0.45)}C${p(x + cab * 0.05, mid - (mid - up) * 0.4)} ${p(x + cab * 0.2, up)} ${p(x + cab * 0.42, up)}L${p(x + cab * 0.95, up + H * 0.04)}L${p(end - S * 0.04, up + H * 0.08)}L${p(end - S * 0.01, H * 0.07)}H${p(end + S * 0.045)}L${p(end + S * 0.02, up + H * 0.22)}L${p(x + cab, mid + H * 0.04)}L${p(x + cab * 0.82, low)}H${p(x + cab * 0.2)}C${p(x + cab * 0.06, low)} ${p(x, low - H * 0.05)} ${p(x, mid + (low - mid) * 0.45)}Z"/>`
    + `<path class="thin" d="M${p(x + cab * 0.36, up + H * 0.03)}V${p(mid + H * 0.04)}H${p(x + cab * 0.04)}M${p(x + cab * 0.42, mid + H * 0.04)}H${p(x + cab * 0.66)}V${p(up + H * 0.08)}"/><circle class="disc" cx="${p(end)}" cy="${p(H * 0.25)}" r="${p(Math.min(tr, H * 0.25))}"/>`
    + `<path class="thin" d="M${p(x + cab * 0.02, H * 0.97)}L${p(x + cab * 0.07, H)}H${p(x + cab * 0.95)}M${p(x + cab * 0.3, low)}V${p(H)}M${p(x + cab * 0.72, low)}V${p(H)}"/>`;
  return { top, side, L, S, H, heli: true };
}

// Beide Ansichten im selben Maßstab untereinander, mit Maßlinien
export async function blueprint(type) {
  const d = await size(type);
  if (!d) return null;
  const s = shape(type, d), w = 212, left = 26, right = 30, k = Math.min((w - left - right) / s.L, 150 / s.S);
  const x = left + (w - left - right - s.L * k) / 2, yT = 10 + (s.S * k) / 2, yS = 10 + s.S * k + 16, yE = yS + s.H * k, h = yE + 26, pm = (v) => `${n1(v)} m`;
  const line = (d1) => `<path class="dim" d="${d1}"/>`, word = (tx, ty, text, turn) => `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}"${turn ? ` transform="rotate(-90 ${tx.toFixed(1)} ${ty.toFixed(1)})"` : ''}>${text}</text>`;
  const a = x - 10, b = x + s.L * k, c = b + 10, y0 = 10, y1 = 10 + s.S * k;
  const el = document.createElement('div');
  el.className = 'plan';
  el.innerHTML = `<svg viewBox="0 0 ${w} ${h.toFixed(0)}" role="img"><g transform="translate(${x.toFixed(1)} ${yT.toFixed(1)}) scale(${k.toFixed(3)})">${s.top}</g><g transform="translate(${x.toFixed(1)} ${yS.toFixed(1)}) scale(${k.toFixed(3)})">${s.side}</g>`
    + line(`M${p(a, y0)}V${p(y1)}M${p(a - 3, y0)}h6M${p(a - 3, y1)}h6`) + word(a - 5, yT, pm(s.S), true)
    + line(`M${p(x, yE + 9)}H${p(b)}M${p(x, yE + 6)}v6M${p(b, yE + 6)}v6`) + word((x + b) / 2, yE + 21, pm(s.L))
    + line(`M${p(c, yS)}V${p(yE)}M${p(c - 3, yS)}h6M${p(c - 3, yE)}h6`) + word(c + 11, (yS + yE) / 2, pm(s.H), true)
    + `<path class="floor" d="M${p(x - 4, yE)}H${p(b + 4)}"/></svg>`;
  el.firstChild.setAttribute('aria-label', t('Drawing from above and from the side'));
  return el;
}
// Maße als Zeilen für „Einzelheiten“
export function facts(type) {
  const d = data?.[type];
  if (!d) { load(); return []; }
  const [L, S, H, power, , kg] = d, m = (v) => `${n1(v)} m`;
  return [[t('Length'), power === 'H' ? t('{m} with rotors turning', { m: m(L) }) : m(L)], [power === 'H' ? t('Rotor') : t('Wingspan'), m(S)], [t('Height'), m(H)], kg && [t('Max. take-off weight'), kg >= 10000 ? `${n1(Math.round(kg / 100) / 10)} t` : `${kg.toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB')} kg`]];
}
