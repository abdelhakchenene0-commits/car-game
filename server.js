// تشغيل: node server.js  (بدون أي مكتبات). يقدّم اللعبة نفسها + سيرفر الغرف ws://<IP>:8080
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 8080, ROOT = __dirname;
const MIME = { '.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.glb': 'model/gltf-binary', '.mp3': 'audio/mpeg', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(ROOT, path.normalize(p));
  if (!f.startsWith(ROOT) || /server\.js$/.test(f)) { res.writeHead(403); return res.end(); }
  fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end('404'); } res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(d); });
});
function parse(b) {
  if (b.length < 2) return null;
  const op = b[0] & 15, masked = b[1] & 128; let n = b[1] & 127, o = 2;
  if (n === 126) { if (b.length < 4) return null; n = b.readUInt16BE(2); o = 4; }
  else if (n === 127) { if (b.length < 10) return null; n = Number(b.readBigUInt64BE(2)); o = 10; }
  const mk = masked ? 4 : 0; if (b.length < o + mk + n) return null;
  let d = Buffer.from(b.subarray(o + mk, o + mk + n));
  if (masked) for (let i = 0; i < n; i++) d[i] ^= b[o + (i & 3)];
  return { op, data: d, len: o + mk + n };
}
function frame(data, op = 1) {
  const p = Buffer.isBuffer(data) ? data : Buffer.from(data), n = p.length; let h;
  if (n < 126) h = Buffer.from([128 | op, n]);
  else if (n < 65536) h = Buffer.from([128 | op, 126, n >> 8, n & 255]);
  else { h = Buffer.alloc(10); h[0] = 128 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
  return Buffer.concat([h, p]);
}
const rooms = new Map();
const send = (c, o) => { if (!c.sock.destroyed) c.sock.write(frame(JSON.stringify(o))); };
const pub = c => c ? { id: c.id, name: c.name, carId: c.carId, driverId: c.driverId } : null;
const all = r => r.teams.flatMap(t => [t.p1, t.p2]).filter(Boolean);
const bc = (r, o, except) => all(r).forEach(c => c !== except && send(c, o));
const snap = r => ({ type: 'room_state', code: r.code, stage: r.stage, eventId: r.eventId, lobbyVoice: r.lobbyVoice,
  teams: r.teams.map((t, i) => ({ teamIdx: i, teamName: (t.p1 || t.p2)?.teamName || 'فريق ' + (i + 1), p1: pub(t.p1), p2: pub(t.p2) })) });
const prof = (c, m) => { c.name = String(m.name || 'لاعب').slice(0, 20); c.teamName = String(m.teamName || '').slice(0, 24) || 'فريق'; c.carId = m.carId; c.driverId = m.driverId; };
function seat(r, c, i, sl) { r.teams[i][sl] = c; c.room = r; c.teamIdx = i; c.slot = sl; }
function freeSlot(r) {
  for (let i = 0; i < 4; i++) if (r.teams[i].p1 && !r.teams[i].p2) return [i, 'p2'];
  for (let i = 0; i < 4; i++) if (!r.teams[i].p1) return [i, 'p1'];
  for (let i = 0; i < 4; i++) if (!r.teams[i].p2) return [i, 'p2'];
  return null;
}
function joined(c) { send(c, { type: 'joined', clientId: c.id, code: c.room.code, teamIdx: c.teamIdx, slot: c.slot }); bc(c.room, snap(c.room)); }
function leave(c) {
  const r = c.room; if (!r) return;
  if (r.teams[c.teamIdx][c.slot] === c) r.teams[c.teamIdx][c.slot] = null;
  c.room = null;
  const rest = all(r);
  if (!rest.length) rooms.delete(r.code); else { if (r.host === c) r.host = rest[0]; bc(r, snap(r)); }
}
function onMsg(c, s) {
  let m; try { m = JSON.parse(s); } catch { return; }
  const r = c.room;
  switch (m.type) {
    case 'ping': return send(c, { type: 'pong', ts: m.ts });
    case 'create_room': {
      leave(c); let code; do code = Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ'[Math.random() * 24 | 0]).join(''); while (rooms.has(code));
      const room = { code, host: c, stage: m.stage | 0, eventId: m.eventId, lobbyVoice: false, teams: [0, 1, 2, 3].map(() => ({ p1: null, p2: null })) };
      rooms.set(code, room); prof(c, m); seat(room, c, 0, 'p1'); return joined(c);
    }
    case 'join_room': {
      leave(c); const rm = rooms.get(String(m.code || '').toUpperCase());
      if (!rm) return send(c, { type: 'error', message: 'الغرفة غير موجودة' });
      const f = freeSlot(rm); if (!f) return send(c, { type: 'error', message: 'الغرفة ممتلئة' });
      prof(c, m); seat(rm, c, f[0], f[1]); return joined(c);
    }
    case 'switch_slot': {
      if (!r) return; const t = r.teams[m.teamIdx];
      if (!t || !['p1', 'p2'].includes(m.slot) || t[m.slot]) return;
      r.teams[c.teamIdx][c.slot] = null; seat(r, c, m.teamIdx, m.slot); return joined(c);
    }
    case 'room_config': {
      if (!r) return;
      if (c === r.host) { if (m.stage != null) r.stage = m.stage | 0; if (m.eventId) r.eventId = m.eventId; }
      if (m.lobbyVoice != null) r.lobbyVoice = !!m.lobbyVoice;
      return bc(r, snap(r));
    }
    case 'start_race': if (r && c === r.host) bc(r, { type: 'race_start', stage: r.stage, eventId: r.eventId }, c); return;
    case 'team_input': { if (!r || c.slot !== 'p2') return; const p1 = r.teams[c.teamIdx].p1; if (p1) send(p1, m); return; }
    case 'car_state': if (r) bc(r, { type: 'car_state', teamIdx: c.teamIdx, teamName: c.teamName, st: m.st }, c); return;
    case 'rtc_signal': { if (!r) return; const t = all(r).find(x => x.id === m.targetId); if (t) send(t, { type: 'rtc_signal', fromId: c.id, signal: m.signal }); return; }
  }
}
server.on('upgrade', (req, sock) => {
  const key = req.headers['sec-websocket-key']; if (!key) return sock.destroy();
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  const c = { sock, id: crypto.randomBytes(4).toString('hex'), room: null }; let buf = Buffer.alloc(0);
  sock.on('data', d => {
    buf = Buffer.concat([buf, d]); let f;
    while ((f = parse(buf))) {
      buf = buf.subarray(f.len);
      if (f.op === 8) return sock.end();
      if (f.op === 9) sock.write(frame(f.data, 10)); else if (f.op === 1) onMsg(c, f.data.toString());
    }
    if (buf.length > 1e6) sock.destroy();
  });
  sock.on('close', () => leave(c)); sock.on('error', () => sock.destroy());
});
server.listen(PORT, () => console.log('Game + rooms on http://0.0.0.0:' + PORT));
