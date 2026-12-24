'use strict';

const HEX32 = /^[0-9a-f]{32}$/i;
const DD_SECRET = /^dd([0-9a-f]{32})$/i;
const EE_SECRET = /^ee([0-9a-f]{32})([0-9a-f]+)$/i;

function validateHost(value) {
  let host = String(value ?? '').trim();
  if (host.startsWith('[') && host.endsWith(']') && host.includes(':')) host = host.slice(1, -1);
  if (!host || host.length > 253) throw new Error('Host/IP is required and must be at most 253 characters');
  if (/\s/.test(host) || /[\/?#@&=]/.test(host) || !/^[A-Za-z0-9._:-]+$/.test(host)) {
    throw new Error('Host/IP must be a hostname, IPv4 address, or IPv6 address without a scheme or path');
  }
  if (host.includes(':')) {
    try { new URL('http://['+host+']/'); } catch { throw Error('Invalid IPv6 host'); }
  } else if (host.split('.').some(label=>!label || label.length>63 || label.startsWith('-') || label.endsWith('-')) ||
    (/^[0-9.]+$/.test(host) && (host.split('.').length!==4 || host.split('.').some(n=>+n>255 || String(+n)!==n)))) {
    throw Error('Invalid hostname or IPv4 address');
  }
  return host;
}

function validateWebHost(value) {
  const host = validateHost(value).toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2 || /^(?:[0-9]+|0x[0-9a-f]+)$/.test(labels.at(-1)) ||
      labels.some(label => label.length > 63 || label.startsWith('-') || label.endsWith('-') || !/^[a-z0-9-]+$/.test(label))) {
    throw new Error('WEB requires a fully qualified hostname without a port');
  }
  return host;
}

function checkBasePath(path) {
  if (path.length > 128 || path.split('/').some(part => !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(part))) {
    throw new Error('Invalid WEB base_path');
  }
}

// Telemt format_web_proxy_link uses a marked, unpadded base64url secret only with a path.
function markedSecret(raw, dd) {
  const bytes = (dd ? '70dd' : '70') + raw;
  return btoa(String.fromCharCode(...bytes.match(/../g).map(pair => parseInt(pair,16))))
    .replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}

function validatePort(value) {
  const port = Number(value);
  if (!/^\d+$/.test(String(value)) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Port must be an integer from 1 to 65535');
  }
  return port;
}

function classifySecret(rawValue) {
  const raw = String(rawValue ?? '').trim();
  if (HEX32.test(raw)) return { rawSecret: raw, baseSecret: raw, secretMode: 'plain' };
  const dd = raw.match(DD_SECRET);
  if (dd) return { rawSecret: raw, baseSecret: dd[1], secretMode: 'dd' };
  const ee = raw.match(EE_SECRET);
  if (ee && ee[2].length % 2 === 0) return { rawSecret: raw, baseSecret: ee[1], secretMode: 'ee' };
  throw new Error('Secret is not a supported Telemt proxy secret');
}

function normalizeBaseSecret(rawValue) {
  return classifySecret(rawValue).baseSecret;
}

function parseConnectionLink(link) {
  let parsed;
  try { parsed = new URL(String(link)); }
  catch { throw new Error('Connection link is not a valid tg:// URL'); }
  if (parsed.protocol !== 'tg:' || !['proxy', 'webproxy'].includes(parsed.hostname)) {
    throw new Error('Connection link must use tg://proxy or tg://webproxy');
  }
  const isWeb = parsed.hostname === 'webproxy';
  const keys = isWeb ? ['server','secret'] : ['server','secret','port'];
  if (typeof link!=='string' || !link.startsWith('tg://'+parsed.hostname+'?') ||
      /[\s#]/.test(link) || parsed.searchParams.size!==keys.length ||
      keys.some(key=>!parsed.searchParams.get(key) || /\s/.test(parsed.searchParams.get(key)))) {
    throw Error('Invalid or incomplete proxy link');
  }
  const server = parsed.searchParams.get('server') || '';
  const raw = parsed.searchParams.get('secret');
  if (isWeb && server.includes('/')) {
    const [name, ...parts] = server.split('/');
    const basePath = parts.join('/');
    checkBasePath(basePath);
    if (!/^[a-zA-Z0-9_-]{23,24}$/.test(raw)) throw new Error('Invalid WEB path secret');
    const bytes = atob(raw.replaceAll('-','+').replaceAll('_','/'));
    const dd = bytes.length === 18;
    const baseSecret = Array.from(bytes.slice(-16), c => c.charCodeAt(0).toString(16).padStart(2,'0')).join('');
    if (markedSecret(baseSecret,dd) !== raw) throw new Error('Invalid WEB path secret');
    return {scheme:'webproxy', host:validateWebHost(name), port:443, basePath,
      rawSecret:raw, baseSecret, secretMode:dd?'dd':'plain'};
  }
  const host = isWeb ? validateWebHost(server) : validateHost(server);
  const secret = classifySecret(raw);
  if (isWeb && secret.secretMode === 'ee') throw new Error('Invalid WEB secret');
  const port = isWeb ? 443 : validatePort(parsed.searchParams.get('port'));
  return {
    scheme: isWeb ? 'webproxy' : 'proxy',
    host,
    port,
    ...secret,
  };
}

function buildConnectionLink({ kind, host, port, secret, basePath = '' }) {
  const web = kind === 'web-plain' || kind === 'web-dd';
  const safeHost = web ? validateWebHost(host) : validateHost(host);
  const encodedHost = encodeURIComponent(safeHost);
  const raw = String(secret ?? '').trim();

  if (kind === 'tls') {
    const parsedSecret = classifySecret(raw);
    if (parsedSecret.secretMode !== 'ee') throw new Error('TLS mode requires an existing ee FakeTLS secret');
    const safePort = validatePort(port);
    return `tg://proxy?server=${encodedHost}&port=${safePort}&secret=${raw}`;
  }

  if (!HEX32.test(raw)) throw new Error('Secret must be exactly 32 hex characters for this mode');

  if (web && basePath) {
    checkBasePath(basePath);
    return 'tg://webproxy?server=' + encodeURIComponent(safeHost + '/' + basePath)
      + '&secret=' + markedSecret(raw, kind === 'web-dd');
  }
  if (kind === 'web-plain') return `tg://webproxy?server=${encodedHost}&secret=${raw}`;
  if (kind === 'web-dd') return `tg://webproxy?server=${encodedHost}&secret=dd${raw}`;

  const safePort = validatePort(port);
  if (kind === 'classic') return `tg://proxy?server=${encodedHost}&port=${safePort}&secret=${raw}`;
  if (kind === 'secure') return `tg://proxy?server=${encodedHost}&port=${safePort}&secret=dd${raw}`;
  throw new Error(`Unsupported connection link kind: ${kind}`);
}

function buildGeneralLinksPatch(host, port) {
  return {
    general: {
      links: {
        public_host: validateHost(host),
        public_port: validatePort(port),
      },
    },
  };
}

// Only advertised endpoints belong in a public link. Never infer one from the
// panel's origin, the API URL, TLS masking domain, or a WEB backend address.
function publicHost(value) {
  try {
    if (typeof value !== 'string') return '';
    const host = validateHost(value);
    if (host.includes(':')) {
      const canonical = new URL('http://[' + host + ']/').hostname;
      return /^\[[23][0-9a-f]{3}:/.test(canonical) ? host : '';
    }
    if (/^[0-9.]+$/.test(host)) {
      const [a,b] = host.split('.').map(Number);
      if ([0,10,127].includes(a) || a >= 224 || (a === 100 && b >= 64 && b < 128) ||
          (a === 169 && b === 254) || (a === 172 && b >= 16 && b < 32) ||
          (a === 192 && b === 168) || (a === 198 && [18,19].includes(b))) return '';
      return host;
    }
    const name = validateWebHost(host);
    if (/\.(localhost|internal|local|lan|home|invalid|home\.arpa)$/.test(name)) return '';
    return new URL('https://' + name).hostname === name ? name : '';
  } catch { return ''; }
}

function resolveEndpoint(config, parsed = {}) {
  const links = config?.general?.links || {};
  const listeners = Array.isArray(config?.server?.listeners) ? config.server.listeners : [];
  const listener = listeners.length === 1 ? listeners[0] : null;
  const advertised = listener?.announce?.trim() || listener?.announce_ip;
  // With multiple listeners only the supplied template identifies its endpoint.
  const host = publicHost(links.public_host?.trim() || advertised || parsed.host);
  const port = links.public_port ?? listeners[0]?.port ?? config?.server?.port ?? parsed.port;
  try { return {host,port:validatePort(port)}; }
  catch { return {host,port:''}; }
}

function webTarget(vhosts, username, selection) {
  const matches = vhosts.map((v,i)=>v.profiles?.some(p=>p.user===username) ? i : -1).filter(i=>i>=0);
  const index = selection === undefined ? (matches.length === 1 ? matches[0] : null) : selection;
  const target = vhosts[index];
  const host = target?.hosts ? '' : publicHost(target?.host);
  return {index, host: host && !/^[0-9.]+$|:/.test(host) ? host : ''};
}

module.exports = {
  publicHost, resolveEndpoint, webTarget,
  validateHost,
  validateWebHost,
  validatePort,
  classifySecret,
  normalizeBaseSecret,
  parseConnectionLink,
  buildConnectionLink,
  buildGeneralLinksPatch,
};
