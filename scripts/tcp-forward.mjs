// Forwards 127.0.0.1:<port> to <host>:<port>, so a container on macOS or Windows can reach the local Supabase
// (and Mailpit) on the host at the same addresses the e2e builds were made with. Not needed on Linux, where the
// container shares the host network.
//   node scripts/tcp-forward.mjs host.docker.internal 54321 54324
import net from 'node:net';

const [host, ...ports] = process.argv.slice(2);
for (const port of ports.map(Number)) {
  net
    .createServer((client) => {
      const upstream = net.connect(port, host);
      client.pipe(upstream).pipe(client);
      const close = () => {
        client.destroy();
        upstream.destroy();
      };
      client.on('error', close);
      upstream.on('error', close);
    })
    .listen(port, '127.0.0.1');
}
console.log(`Forwarding 127.0.0.1:{${ports.join(',')}} to ${host}`);
