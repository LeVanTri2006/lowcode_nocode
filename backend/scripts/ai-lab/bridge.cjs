// Internal network to one private Unix socket. No external route in this container.
const net=require('node:net');
net.createServer(client=>{
  const host=net.connect('/socket/gemini.sock');
  client.on('error',()=>host.destroy());
  host.on('error',()=>client.destroy());
  client.pipe(host).pipe(client);
}).listen(8080);
