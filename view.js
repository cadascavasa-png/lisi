// หน้าผู้รับ: ตรวจลายเซ็นในลิงก์ แล้วให้ลิซี่พูดข้อความ ทุกอย่างทำในเครื่องผู้รับ ไม่ส่งข้อความไปที่ใด
'use strict';
(async () => {
const $ = s => document.querySelector(s), title = $('#title'), said = $('#said'), play = $('#play'), note = $('#note'), lisi = window.lisi ?? { setState() {}, wave() {}, setMouth() {}, setLevel() {} };
const stop = (t, n = '') => { title.textContent = t; note.textContent = n; play.hidden = said.hidden = $('#lock').hidden = true; };
addEventListener('hashchange', () => location.reload());
const raw = location.hash.slice(1); if (!raw) return stop('ลิซี่รอส่งข้อความอยู่ค่ะ', 'เปิดจากลิงก์ที่ได้รับเพื่อฟังข้อความ');
const BAD = ['ลิงก์นี้ไม่สมบูรณ์หรือไม่ได้มาจากเจ้าของลิซี่', 'คัดลอกลิงก์มาให้ครบ หรือขอลิงก์ใหม่จากคนส่ง'];
if (!window.isSecureContext || !crypto.subtle || typeof DecompressionStream === 'undefined') return stop('เบราว์เซอร์นี้เก่าเกินไป', 'เปิดลิงก์นี้ใน Chrome, Edge หรือ Safari รุ่นใหม่');

let pack;
try {
  const b = Uint8Array.from(atob(raw.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); pack = b.slice(64);
  const key = await crypto.subtle.importKey('jwk', window.LISI_KEY, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (!pack.length || !await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, b.slice(0, 64), pack)) throw Error();
} catch { return stop(...BAD); }

let body = pack.slice(1);
if (pack[0] === 1) {
  title.textContent = 'ข้อความนี้มีรหัส'; $('#lock').hidden = false; $('#code').focus(); const sealed = body;
  body = await new Promise(ok => { $('#lock').onsubmit = async e => {
    e.preventDefault(); note.textContent = 'กำลังเปิด';
    try {
      const pin = await crypto.subtle.importKey('raw', new TextEncoder().encode($('#code').value.trim()), 'PBKDF2', false, ['deriveKey']);
      const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sealed.slice(0, 16), iterations: 600000 }, pin, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
      ok(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(16, 28) }, key, sealed.slice(28)))); note.textContent = ''; $('#lock').hidden = true;
    } catch { note.textContent = 'รหัสไม่ถูกต้อง'; $('#code').value = ''; $('#code').focus(); }
  }; });
}
let to, from, text, made; const parts = [];
try {
  const d = new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()), n = d[0] | d[1] << 8;
  [to, from, text, made] = JSON.parse(new TextDecoder().decode(d.subarray(2, 2 + n))); let cur = []; for (const v of d.subarray(2 + n)) if (v === 255) { parts.push(cur); cur = []; } else cur.push(v);
} catch { return stop(...BAD); }

title.textContent = `ถึง ${to} มีข้อความฝากจาก${from || 'เจ้าของลิซี่'}`; lisi.wave(4);
const when = new Date(made * 60000).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
play.hidden = false; play.disabled = true; note.textContent = 'ลิซี่กำลังเตรียมเสียง';

// ---------- เสียง: สร้างในตัวช่วยแยก ภาพจึงไม่สะดุด ----------
const waves = parts.map(() => { let ok, no; const p = new Promise((a, b) => { ok = a; no = b; }); p.catch(() => {}); return { p, ok, no }; });
const broken = e => { for (const w of waves) w.no(e); };
try {
  const w = new Worker('voice-worker.js'); w.onerror = () => broken(Error('worker'));
  w.onmessage = ({ data: m }) => { if (m.progress !== undefined) note.textContent = `ลิซี่กำลังเตรียมเสียง ${m.progress}%`; else if (m.error) broken(Error(m.error)); else waves[m.i].ok(m.wave); };
  w.postMessage(parts);
} catch (e) { broken(e); }
const ready = await Promise.race([waves[0]?.p.then(() => true, () => false), new Promise(r => setTimeout(r, 90000, false))]) === true;
note.textContent = `ฝากเมื่อ ${when}`; play.disabled = false; if (!ready) { play.textContent = 'อ่านข้อความ'; note.textContent = 'เครื่องนี้สร้างเสียงลิซี่ไม่ได้ แต่อ่านข้อความได้'; }

let ac = null, busy = false;
play.onclick = async () => {
  if (busy) return; busy = true; play.hidden = true; said.textContent = text; said.hidden = false; lisi.wave(2.4);
  if (ready) {
    try {
      ac ??= new AudioContext(); await ac.resume(); const an = ac.createAnalyser(), lv = new Float32Array(1024); an.fftSize = 1024; an.connect(ac.destination);
      let on = true, at = ac.currentTime + .15; lisi.setState('speaking');
      const lips = () => { if (!on) return; an.getFloatTimeDomainData(lv); let e = 0; for (const v of lv) e += v * v; const loud = Math.min(1, Math.sqrt(e / lv.length) * 5); lisi.setMouth(loud); lisi.setLevel(loud * .8); requestAnimationFrame(lips); }; lips();
      try {
        for (const w of waves) { const d = await w.p, b = ac.createBuffer(1, d.length, 24000), s = ac.createBufferSource(); b.copyToChannel(d, 0); s.buffer = b; s.connect(an); at = Math.max(at, ac.currentTime + .05); s.start(at); at += b.duration + .12; }
        await new Promise(r => setTimeout(r, Math.max(0, at - ac.currentTime) * 1000));
      } finally { on = false; lisi.setMouth(null); lisi.setLevel(null); lisi.setState('idle'); }
    } catch { note.textContent = 'เล่นเสียงไม่สำเร็จ อ่านข้อความด้านบนได้'; }
    play.textContent = 'ฟังอีกครั้ง'; play.hidden = false;
  }
  busy = false;
};
})();
