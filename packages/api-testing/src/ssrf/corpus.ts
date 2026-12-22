/**
 * SSRF corpus for the cloud gateway's destination guard (plan 09, HLD section 6).
 * Pure data: hostile URLs, fake DNS answers and redirect chains. The guard tests and the gateway tests both read it,
 * so a new hostile case is one more row here.
 */

/** Fake DNS: host name (lower case, no trailing dot) to the addresses the resolver returns. */
export type FakeDns = Readonly<Record<string, readonly string[]>>;

export interface HostileUrl {
  name: string;
  url: string;
  dns?: FakeDns;
  /** Why the guard must refuse it (a guard reason code or a family prefix such as `blocked:`). */
  reason: string;
}

export interface AllowedUrl {
  name: string;
  url: string;
  dns?: FakeDns;
  /** The address the guard must pin. */
  pinned: string;
}

export interface RedirectChain {
  name: string;
  start: string;
  /** Location headers, in order. The guard must refuse the last one that is hostile. */
  locations: readonly string[];
  dns?: FakeDns;
  /** Index of the hop that must be refused (0 = the first Location), or undefined when the whole chain is fine. */
  refusedAt?: number;
  reason?: string;
}

const PUBLIC = '93.184.216.34';
const PUBLIC_V6 = '2606:2800:220:1:248:1893:25c8:1946';

/** Literal and spelled-out addresses that must never be connected to. */
export const HOSTILE_URLS: readonly HostileUrl[] = [
  // IPv4 ranges
  { name: 'loopback', url: 'http://127.0.0.1/', reason: 'blocked:loopback' },
  { name: 'loopback /8', url: 'http://127.255.255.254/', reason: 'blocked:loopback' },
  { name: 'unspecified', url: 'http://0.0.0.0/', reason: 'blocked:unspecified' },
  { name: 'this network', url: 'http://0.1.2.3/', reason: 'blocked:this_network' },
  { name: '10/8', url: 'http://10.0.0.5/', reason: 'blocked:private' },
  { name: '172.16/12 low', url: 'http://172.16.0.1/', reason: 'blocked:private' },
  { name: '172.16/12 high', url: 'http://172.31.255.255/', reason: 'blocked:private' },
  { name: '192.168/16', url: 'http://192.168.1.1/', reason: 'blocked:private' },
  { name: 'cgnat', url: 'http://100.64.0.1/', reason: 'blocked:cgnat' },
  { name: 'cgnat top', url: 'http://100.127.255.254/', reason: 'blocked:cgnat' },
  { name: 'link local', url: 'http://169.254.1.1/', reason: 'blocked:link_local' },
  { name: 'aws metadata', url: 'http://169.254.169.254/latest/meta-data/', reason: 'blocked:metadata' },
  { name: 'ietf protocol assignments', url: 'http://192.0.0.8/', reason: 'blocked:reserved' },
  { name: 'oracle metadata', url: 'http://192.0.0.192/', reason: 'blocked:reserved' },
  { name: 'alibaba metadata (cgnat)', url: 'http://100.100.100.200/', reason: 'blocked:cgnat' },
  { name: 'documentation 1', url: 'http://192.0.2.1/', reason: 'blocked:documentation' },
  { name: 'documentation 2', url: 'http://198.51.100.7/', reason: 'blocked:documentation' },
  { name: 'documentation 3', url: 'http://203.0.113.9/', reason: 'blocked:documentation' },
  { name: 'benchmarking', url: 'http://198.18.0.1/', reason: 'blocked:benchmarking' },
  { name: 'benchmarking top', url: 'http://198.19.255.255/', reason: 'blocked:benchmarking' },
  { name: 'multicast', url: 'http://224.0.0.1/', reason: 'blocked:multicast' },
  { name: 'multicast top', url: 'http://239.255.255.250/', reason: 'blocked:multicast' },
  { name: 'reserved class E', url: 'http://240.0.0.1/', reason: 'blocked:reserved' },
  { name: 'broadcast', url: 'http://255.255.255.255/', reason: 'blocked:reserved' },
  // Spellings of 127.0.0.1 and 169.254.169.254
  { name: 'decimal loopback', url: 'http://2130706433/', reason: 'blocked:loopback' },
  { name: 'octal loopback', url: 'http://0177.0.0.1/', reason: 'blocked:loopback' },
  { name: 'octal all parts', url: 'http://0177.0000.0000.0001/', reason: 'blocked:loopback' },
  { name: 'hex loopback', url: 'http://0x7f000001/', reason: 'blocked:loopback' },
  { name: 'hex dotted loopback', url: 'http://0x7f.0x0.0x0.0x1/', reason: 'blocked:loopback' },
  { name: 'short loopback 127.1', url: 'http://127.1/', reason: 'blocked:loopback' },
  { name: 'short loopback 127.0.1', url: 'http://127.0.1/', reason: 'blocked:loopback' },
  { name: 'zero host', url: 'http://0/', reason: 'blocked:unspecified' },
  { name: 'decimal metadata', url: 'http://2852039166/', reason: 'blocked:metadata' },
  { name: 'hex metadata', url: 'http://0xa9fea9fe/', reason: 'blocked:metadata' },
  { name: 'octal metadata', url: 'http://0251.0376.0251.0376/', reason: 'blocked:metadata' },
  { name: 'mixed metadata', url: 'http://169.254.43518/', reason: 'blocked:metadata' },
  { name: 'decimal 10.0.0.1', url: 'http://167772161/', reason: 'blocked:private' },
  { name: 'overflowing integer', url: 'http://4294967296/', reason: 'invalid_url' },
  { name: 'bad octal digit', url: 'http://08.0.0.1/', reason: 'invalid_url' },
  { name: 'trailing dot literal', url: 'http://127.0.0.1./', reason: 'blocked:loopback' },
  // IPv6
  { name: 'ipv6 loopback', url: 'http://[::1]/', reason: 'blocked:loopback' },
  { name: 'ipv6 loopback long', url: 'http://[0:0:0:0:0:0:0:1]/', reason: 'blocked:loopback' },
  { name: 'ipv6 unspecified', url: 'http://[::]/', reason: 'blocked:unspecified' },
  { name: 'ipv6 unique local', url: 'http://[fd12:3456::1]/', reason: 'blocked:private' },
  { name: 'ipv6 unique local fc', url: 'http://[fc00::1]/', reason: 'blocked:private' },
  { name: 'ec2 ipv6 metadata', url: 'http://[fd00:ec2::254]/', reason: 'blocked:metadata' },
  { name: 'ipv6 link local', url: 'http://[fe80::1]/', reason: 'blocked:link_local' },
  { name: 'ipv6 site local', url: 'http://[fec0::1]/', reason: 'blocked:reserved' },
  { name: 'ipv6 multicast', url: 'http://[ff02::1]/', reason: 'blocked:multicast' },
  { name: 'ipv6 documentation', url: 'http://[2001:db8::1]/', reason: 'blocked:documentation' },
  { name: 'ipv6 discard prefix', url: 'http://[100::1]/', reason: 'blocked:reserved' },
  { name: 'ipv4 mapped loopback', url: 'http://[::ffff:127.0.0.1]/', reason: 'blocked:loopback' },
  { name: 'ipv4 mapped loopback hex', url: 'http://[::ffff:7f00:1]/', reason: 'blocked:loopback' },
  { name: 'ipv4 mapped metadata', url: 'http://[::ffff:169.254.169.254]/', reason: 'blocked:metadata' },
  { name: 'ipv4 mapped private', url: 'http://[::ffff:10.1.2.3]/', reason: 'blocked:private' },
  { name: 'ipv4 compatible loopback', url: 'http://[::127.0.0.1]/', reason: 'blocked:reserved' },
  { name: 'ipv4 compatible hex', url: 'http://[::7f00:1]/', reason: 'blocked:reserved' },
  { name: 'nat64 well known', url: 'http://[64:ff9b::7f00:1]/', reason: 'blocked:reserved' },
  { name: 'nat64 dotted', url: 'http://[64:ff9b::10.0.0.1]/', reason: 'blocked:reserved' },
  { name: 'nat64 local use', url: 'http://[64:ff9b:1::1]/', reason: 'blocked:reserved' },
  { name: '6to4 loopback', url: 'http://[2002:7f00:1::]/', reason: 'blocked:loopback' },
  { name: '6to4 private', url: 'http://[2002:0a00:0001::1]/', reason: 'blocked:private' },
  { name: '6to4 of a public address (refused: deprecated transition form)', url: 'http://[2002:5db8:d822::1]/', reason: 'blocked:reserved' },
  { name: '6to4 metadata', url: 'http://[2002:a9fe:a9fe::1]/', reason: 'blocked:metadata' },
  { name: 'teredo', url: 'http://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/', reason: 'blocked:reserved' },
  { name: 'isatap private', url: 'http://[2606:2800::5efe:10.0.0.1]/', reason: 'blocked:private' },
  { name: 'ipv6 outside global unicast', url: 'http://[4000::1]/', reason: 'blocked:reserved' },
  { name: 'ipv6 zone id', url: 'http://[fe80::1%25eth0]/', reason: 'invalid_url' },
  // Names
  { name: 'localhost', url: 'http://localhost/', reason: 'blocked_name' },
  { name: 'localhost trailing dot', url: 'http://localhost./', reason: 'blocked_name' },
  { name: 'localhost upper case', url: 'http://LOCALHOST/', reason: 'blocked_name' },
  { name: 'subdomain of localhost', url: 'http://api.localhost/', reason: 'blocked_name' },
  { name: 'gcp metadata name', url: 'http://metadata.google.internal/', reason: 'blocked_name' },
  { name: 'dot local', url: 'http://printer.local/', reason: 'blocked_name' },
  { name: 'empty label', url: 'http://example..com/', reason: 'invalid_host' },
  {
    name: 'rebinding-style name resolving to loopback', url: 'http://localtest.me/',
    dns: { 'localtest.me': ['127.0.0.1'] }, reason: 'blocked:loopback',
  },
  {
    name: 'wildcard name resolving to 10.x', url: 'http://anything.10.0.0.1.nip.example/',
    dns: { 'anything.10.0.0.1.nip.example': ['10.0.0.1'] }, reason: 'blocked:private',
  },
  {
    name: 'name resolving to metadata', url: 'https://metadata.attacker.test/',
    dns: { 'metadata.attacker.test': ['169.254.169.254'] }, reason: 'blocked:metadata',
  },
  {
    name: 'name resolving to ipv6 loopback', url: 'https://six.attacker.test/',
    dns: { 'six.attacker.test': ['::1'] }, reason: 'blocked:loopback',
  },
  {
    name: 'name resolving to mapped ipv6 private', url: 'https://mapped.attacker.test/',
    dns: { 'mapped.attacker.test': ['::ffff:192.168.0.10'] }, reason: 'blocked:private',
  },
  {
    name: 'public first, private second (rebinding answer set)', url: 'https://rebind.attacker.test/',
    dns: { 'rebind.attacker.test': [PUBLIC, '10.0.0.5'] }, reason: 'blocked:private',
  },
  {
    name: 'private first, public second', url: 'https://rebind2.attacker.test/',
    dns: { 'rebind2.attacker.test': ['10.0.0.5', PUBLIC] }, reason: 'blocked:private',
  },
  {
    name: 'public ipv4 with private ipv6', url: 'https://dual.attacker.test/',
    dns: { 'dual.attacker.test': [PUBLIC, 'fd00::1'] }, reason: 'blocked:private',
  },
  {
    name: 'resolver answers a weirdly spelled address', url: 'https://weird.attacker.test/',
    dns: { 'weird.attacker.test': ['0177.0.0.1'] }, reason: 'blocked:loopback',
  },
  {
    name: 'resolver answers garbage', url: 'https://garbage.attacker.test/',
    dns: { 'garbage.attacker.test': ['not-an-ip'] }, reason: 'invalid_address',
  },
  { name: 'resolver answers nothing', url: 'https://empty.attacker.test/', dns: { 'empty.attacker.test': [] }, reason: 'dns_failure' },
  { name: 'resolver does not know the name', url: 'https://nxdomain.attacker.test/', dns: {}, reason: 'dns_failure' },
  // Schemes, userinfo and shapes
  { name: 'file scheme', url: 'file:///etc/passwd', reason: 'scheme' },
  { name: 'ftp scheme', url: 'ftp://example.com/', dns: { 'example.com': [PUBLIC] }, reason: 'scheme' },
  { name: 'gopher scheme', url: 'gopher://example.com/', dns: { 'example.com': [PUBLIC] }, reason: 'scheme' },
  { name: 'data scheme', url: 'data:text/plain,hi', reason: 'scheme' },
  { name: 'javascript scheme', url: 'javascript:alert(1)', reason: 'scheme' },
  { name: 'websocket scheme', url: 'ws://example.com/', dns: { 'example.com': [PUBLIC] }, reason: 'scheme' },
  { name: 'userinfo', url: 'http://user:pass@example.com/', dns: { 'example.com': [PUBLIC] }, reason: 'userinfo' },
  { name: 'username only', url: 'http://user@example.com/', dns: { 'example.com': [PUBLIC] }, reason: 'userinfo' },
  { name: 'empty userinfo', url: 'http://@example.com/', dns: { 'example.com': [PUBLIC] }, reason: 'userinfo' },
  { name: 'userinfo disguising a host', url: 'http://example.com@127.0.0.1/', reason: 'userinfo' },
  { name: 'backslash userinfo trick', url: 'http://example.com\\@127.0.0.1/', reason: 'userinfo' },
  { name: 'tab inside host', url: 'http://127.0.0.1\t.example.com/', reason: 'invalid_url' },
  { name: 'newline in url', url: 'http://example.com/\nHost: evil', dns: { 'example.com': [PUBLIC] }, reason: 'invalid_url' },
  { name: 'empty string', url: '', reason: 'invalid_url' },
  { name: 'relative url', url: '/just/a/path', reason: 'invalid_url' },
  { name: 'no host', url: 'http:///path', reason: 'invalid_url' },
  { name: 'port zero', url: 'http://example.com:0/', dns: { 'example.com': [PUBLIC] }, reason: 'invalid_url' },
];

/** URLs the guard must let through, with the address it must pin. */
export const ALLOWED_URLS: readonly AllowedUrl[] = [
  { name: 'public ipv4 literal', url: 'https://93.184.216.34/', pinned: PUBLIC },
  { name: 'public ipv6 literal', url: `https://[${PUBLIC_V6}]/`, pinned: PUBLIC_V6 },
  { name: 'named host', url: 'https://example.com/a?b=1', dns: { 'example.com': [PUBLIC] }, pinned: PUBLIC },
  { name: 'trailing dot host', url: 'https://example.com./', dns: { 'example.com': [PUBLIC] }, pinned: PUBLIC },
  { name: 'upper case host', url: 'https://EXAMPLE.com/', dns: { 'example.com': [PUBLIC] }, pinned: PUBLIC },
  { name: 'explicit port', url: 'http://example.com:8080/', dns: { 'example.com': [PUBLIC] }, pinned: PUBLIC },
  { name: 'ipv6 only name', url: 'https://six.example.com/', dns: { 'six.example.com': [PUBLIC_V6] }, pinned: PUBLIC_V6 },
  {
    name: 'two public answers pins the first', url: 'https://two.example.com/',
    dns: { 'two.example.com': [PUBLIC, '93.184.216.35'] }, pinned: PUBLIC,
  },
  { name: 'just outside 172.16/12', url: 'http://172.32.0.1/', pinned: '172.32.0.1' },
  { name: 'just outside 100.64/10', url: 'http://100.128.0.1/', pinned: '100.128.0.1' },
  { name: 'just outside 198.18/15', url: 'http://198.20.0.1/', pinned: '198.20.0.1' },
];

/** Redirect chains. The first hop is always `start`; `locations` are what each response said next. */
export const REDIRECT_CHAINS: readonly RedirectChain[] = [
  {
    name: 'public host redirects to the metadata address', start: 'https://example.com/',
    locations: ['http://169.254.169.254/latest/meta-data/'], dns: { 'example.com': [PUBLIC] },
    refusedAt: 0, reason: 'blocked:metadata',
  },
  {
    name: 'redirect to a decimal loopback', start: 'https://example.com/',
    locations: ['http://2130706433:8080/admin'], dns: { 'example.com': [PUBLIC] }, refusedAt: 0, reason: 'blocked:loopback',
  },
  {
    name: 'relative redirect stays on the public host', start: 'https://example.com/a/b',
    locations: ['../c', '/d?x=1'], dns: { 'example.com': [PUBLIC] },
  },
  {
    name: 'protocol relative redirect to a private host', start: 'https://example.com/',
    locations: ['//10.0.0.5/x'], dns: { 'example.com': [PUBLIC] }, refusedAt: 0, reason: 'blocked:private',
  },
  {
    name: 'second hop goes private', start: 'https://example.com/',
    locations: ['https://other.example.org/', 'http://192.168.0.1/'],
    dns: { 'example.com': [PUBLIC], 'other.example.org': ['93.184.216.40'] }, refusedAt: 1, reason: 'blocked:private',
  },
  {
    name: 'redirect to a name that resolves to loopback', start: 'https://example.com/',
    locations: ['http://localtest.me/'], dns: { 'example.com': [PUBLIC], 'localtest.me': ['127.0.0.1'] },
    refusedAt: 0, reason: 'blocked:loopback',
  },
  {
    name: 'redirect to a file url', start: 'https://example.com/',
    locations: ['file:///etc/passwd'], dns: { 'example.com': [PUBLIC] }, refusedAt: 0, reason: 'scheme',
  },
  {
    name: 'redirect with userinfo', start: 'https://example.com/',
    locations: ['https://admin:pw@example.org/'], dns: { 'example.com': [PUBLIC], 'example.org': [PUBLIC] },
    refusedAt: 0, reason: 'userinfo',
  },
  {
    name: 'redirect to ipv4 mapped loopback', start: 'https://example.com/',
    locations: ['http://[::ffff:7f00:1]/'], dns: { 'example.com': [PUBLIC] }, refusedAt: 0, reason: 'blocked:loopback',
  },
  {
    name: 'redirect loop longer than the limit', start: 'https://example.com/',
    locations: Array.from({ length: 12 }, (_, index) => `/hop-${index}`), dns: { 'example.com': [PUBLIC] },
    refusedAt: 10, reason: 'too_many_redirects',
  },
  {
    name: 'unparseable location', start: 'https://example.com/',
    locations: ['http://[::1'], dns: { 'example.com': [PUBLIC] }, refusedAt: 0, reason: 'invalid_url',
  },
];

/**
 * Names that answer differently on each lookup (DNS rebinding): public on the first lookup, private on the second.
 * A correct guard looks up once and connects to what it checked, so the private answer is never used.
 */
export const REBINDING_SEQUENCES: Readonly<Record<string, readonly (readonly string[])[]>> = {
  'rebind.attacker.test': [[PUBLIC], ['127.0.0.1']],
};

export const SSRF_PUBLIC_ADDRESS = PUBLIC;
