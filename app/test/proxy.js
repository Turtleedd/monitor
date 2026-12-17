// A minimal forward proxy for the tests (plain HTTP requests and HTTPS CONNECT), with optional Basic sign-in.
const http = require('http');
const net = require('net');

function start({ user, pass } = {}) {
  const stats = { requests: 0, denied: 0 };
  const authOk = req => !user || req.headers['proxy-authorization'] === 'Basic ' + Buffer.from(user + ':' + pass).toString('base64');
  const deny = s => { stats.denied++; s.writeHead(407, { 'proxy-authenticate': 'Basic realm="test"' }); s.end(); };
  const server = http.createServer((req, res) => {
    if (!authOk(req)) return deny(res);
    stats.requests++;
    const u = new URL(req.url);
    const headers = { ...req.headers }; delete headers['proxy-authorization']; delete headers['proxy-connection'];
    const up = http.request({ host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  server.on('connect', (req, sock, head) => {
    if (!authOk(req)) { stats.denied++; sock.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="test"\r\n\r\n'); return; }
    stats.requests++;
    const [h, p] = req.url.split(':');
    const up = net.connect(+p || 443, h, () => { sock.write('HTTP/1.1 200 Connection Established\r\n\r\n'); up.write(head); up.pipe(sock); sock.pipe(up); });
    up.on('error', () => sock.end()); sock.on('error', () => up.destroy());
  });
  const socks = new Set(); server.on('connection', c => { socks.add(c); c.on('close', () => socks.delete(c)); });
  const close = () => { server.close(); socks.forEach(c => c.destroy()); };
  return new Promise(res => server.listen(0, '127.0.0.1', () => res({ server, stats, close, port: server.address().port })));
}
module.exports = { start };
