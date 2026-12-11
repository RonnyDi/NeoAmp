/* The song an internet radio station plays now: its ICY "StreamTitle" (same as the Android app's
   StreamTitle.java). Asks for the stream with "Icy-MetaData: 1", reads the first title, hangs up. */
const net = require('net'), tls = require('tls');

function once(address, hop = 0) {
  return new Promise((resolve, reject) => {
    const u = new URL(address);
    const secure = u.protocol === 'https:', port = +u.port || (secure ? 443 : 80);
    const sock = secure ? tls.connect({ host: u.hostname, port, servername: u.hostname }) : net.connect({ host: u.hostname, port });
    sock.setTimeout(8000, () => { sock.destroy(); reject(new Error('timeout')); });
    sock.on('error', reject);
    sock.on(secure ? 'secureConnect' : 'connect', () => {
      sock.write(`GET ${u.pathname || '/'}${u.search} HTTP/1.0\r\nHost: ${u.host}\r\nIcy-MetaData: 1\r\nUser-Agent: NeoAmp/1.0\r\nAccept: */*\r\nConnection: close\r\n\r\n`);
    });
    let buf = Buffer.alloc(0), head = null, metaint = 0, blocks = 0;
    const done = (v, e) => { sock.destroy(); e ? reject(e) : resolve(v); };
    sock.on('data', d => {
      buf = Buffer.concat([buf, d]);
      if (!head) {
        const end = buf.indexOf('\r\n\r\n'); if (end < 0) { if (buf.length > 16384) done('', null); return; }
        head = buf.subarray(0, end).toString('latin1').split('\r\n');
        buf = buf.subarray(end + 4);
        const code = +(head[0].split(' ')[1] || 0), h = {};
        for (const l of head.slice(1)) { const c = l.indexOf(':'); if (c > 0) h[l.slice(0, c).trim().toLowerCase()] = l.slice(c + 1).trim(); }
        if (code >= 300 && code < 400 && h.location) {
          if (hop > 4) return done(null, new Error('too many redirects'));
          sock.destroy(); return once(new URL(h.location, u).href, hop + 1).then(resolve, reject);
        }
        if (code >= 400) return done(null, new Error('HTTP ' + code));
        metaint = +h['icy-metaint'] || 0;
        if (!metaint) return done('');
      }
      while (buf.length > metaint) {
        const len = buf[metaint] * 16;
        if (buf.length < metaint + 1 + len) return;
        const meta = buf.subarray(metaint + 1, metaint + 1 + len);
        buf = buf.subarray(metaint + 1 + len);
        if (!len) { if (++blocks >= 3) return done(''); continue; }
        let t = new TextDecoder('utf-8', { fatal: false }).decode(meta);
        if (t.includes('�')) t = meta.toString('latin1');
        const m = /StreamTitle='(.*?)';/s.exec(t.replace(/\0/g, ''));
        return done(m ? m[1].trim() : '');
      }
    });
    sock.on('end', () => done(''));
  });
}
module.exports = url => {
  if (!/^https?:\/\//i.test(String(url))) return Promise.reject(new Error('not a web address'));
  return once(String(url));
};
