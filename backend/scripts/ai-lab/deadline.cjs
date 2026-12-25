// Lab-only reverse proxy. Fixed local upstream, no credential forwarding outside the fixture.
const http = require('node:http');
function proxy(ms = 10000, send = http.request) {
  return http.createServer((req, res) => {
    const upstream = send({hostname:'fixture', port:8080, path:req.url, method:req.method, headers:req.headers}, reply => {
      res.writeHead(reply.statusCode, reply.headers);
      reply.pipe(res);
    });
    const timer = setTimeout(() => {
      console.log('LAB_DEADLINE', ms);
      if (!res.headersSent) {
        res.writeHead(504, {'content-type':'application/json'});
        res.end(JSON.stringify({error:{code:504,message:'Gemini timeout'}}));
      } else res.destroy();
      upstream.destroy();
    }, ms);
    res.on('close', () => { clearTimeout(timer); upstream.destroy(); });
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      if (!res.writableEnded) res.end();
    });
    req.pipe(upstream);
  });
}
if (require.main === module) proxy().listen(8080);
module.exports = proxy;
