import dns from 'node:dns';

let configured = false;

/**
 * Some routers, hotspots, and corporate DNS servers do not answer SRV/TXT
 * queries. Node's resolver (c-ares) uses them directly, so `mongodb+srv://`
 * fails with `querySrv ETIMEOUT` / `queryTxt ETIMEOUT` even though the OS
 * resolver appears to work.
 *
 * Setting `DNS_SERVERS` to a comma-separated list of resolvers that support
 * SRV/TXT (for example `1.1.1.1,8.8.8.8`) makes SRV-based MongoDB URIs work.
 * This is opt-in; when unset, Node keeps using the system resolvers.
 */
export function configureMongoDns(servers: string | undefined = process.env.DNS_SERVERS): void {
  if (configured || !servers) return;

  const list = servers
    .split(',')
    .map((server) => server.trim())
    .filter(Boolean);

  if (list.length === 0) return;

  dns.setServers(list);
  configured = true;
}
