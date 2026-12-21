// Parse a bash cURL command (e.g. Chrome DevTools → Copy as cURL (bash))
// into { method, url, headers: [{ key, value }], body, warnings }.

const ANSI_C_ESCAPES = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };

// Split a shell command into arguments, following bash quoting rules.
export function tokenize(input) {
  const tokens = [];
  let current = '';
  let inToken = false;
  let i = 0;
  const s = input;

  const push = () => {
    if (inToken) tokens.push(current);
    current = '';
    inToken = false;
  };

  while (i < s.length) {
    const c = s[i];

    // Line continuation: backslash + newline
    if (c === '\\' && (s[i + 1] === '\n' || (s[i + 1] === '\r' && s[i + 2] === '\n'))) {
      i += s[i + 1] === '\r' ? 3 : 2;
      continue;
    }
    if (/\s/.test(c)) {
      push();
      i++;
      continue;
    }
    inToken = true;

    // $'...' ANSI-C quoting (Chrome uses it when the body has special characters)
    if (c === '$' && s[i + 1] === "'") {
      i += 2;
      while (i < s.length && s[i] !== "'") {
        if (s[i] === '\\' && i + 1 < s.length) {
          const n = s[i + 1];
          if (n in ANSI_C_ESCAPES) {
            current += ANSI_C_ESCAPES[n];
            i += 2;
          } else if (n === 'x') {
            const hex = (s.slice(i + 2).match(/^[0-9a-fA-F]{1,2}/) || [''])[0];
            current += hex ? String.fromCharCode(parseInt(hex, 16)) : '\\x';
            i += 2 + hex.length;
          } else if (n === 'u' || n === 'U') {
            const hex = (s.slice(i + 2).match(n === 'u' ? /^[0-9a-fA-F]{1,4}/ : /^[0-9a-fA-F]{1,8}/) || [''])[0];
            current += hex ? String.fromCodePoint(parseInt(hex, 16)) : '\\' + n;
            i += 2 + hex.length;
          } else if (/[0-7]/.test(n)) {
            const oct = s.slice(i + 1).match(/^[0-7]{1,3}/)[0];
            current += String.fromCharCode(parseInt(oct, 8));
            i += 1 + oct.length;
          } else {
            current += '\\' + n;
            i += 2;
          }
        } else {
          current += s[i++];
        }
      }
      i++; // closing quote
      continue;
    }

    // '...' — everything literal
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      if (end === -1) throw new Error('Unclosed single quote');
      current += s.slice(i + 1, end);
      i = end + 1;
      continue;
    }

    // "..." — backslash escapes only $ ` " \ and newline
    if (c === '"') {
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length) {
          const n = s[i + 1];
          if (n === '\n') { i += 2; continue; }
          current += '$`"\\'.includes(n) ? n : '\\' + n;
          i += 2;
        } else {
          current += s[i++];
        }
      }
      if (i >= s.length) throw new Error('Unclosed double quote');
      i++;
      continue;
    }

    // Unquoted backslash escapes the next character
    if (c === '\\' && i + 1 < s.length) {
      current += s[i + 1];
      i += 2;
      continue;
    }

    current += c;
    i++;
  }
  push();
  return tokens;
}

const DATA_FLAGS = ['-d', '--data', '--data-raw', '--data-binary', '--data-ascii', '--data-urlencode', '--json'];
const VALUE_FLAGS_IGNORED = [
  '-o', '--output', '-m', '--max-time', '--connect-timeout', '-w', '--write-out',
  '--proxy', '-x', '--retry', '--cacert', '--cert', '--key', '-E', '-T', '--upload-file',
  '--resolve', '--limit-rate', '--max-redirs',
];

export function parseCurl(command) {
  const text = command.trim();
  if (/\^"/.test(text) || /\^\s*\r?\n/.test(text)) {
    throw new Error('This looks like "Copy as cURL (cmd)". In Chrome, use "Copy as cURL (bash)" instead.');
  }

  const args = tokenize(text);
  if (args[0] !== 'curl') throw new Error('The command must start with "curl"');

  let method = null;
  let url = null;
  let forceGet = false;
  const headers = [];
  const data = [];
  const warnings = [];
  const ignored = new Set();

  const addHeader = (raw) => {
    const idx = raw.indexOf(':');
    if (idx === -1) {
      // "-H 'X-Foo;'" sends an empty header in curl
      if (raw.endsWith(';')) headers.push({ key: raw.slice(0, -1).trim(), value: '' });
      return;
    }
    const value = raw.slice(idx + 1).trim();
    if (value === '') return; // "-H 'X-Foo:'" removes a header in curl
    headers.push({ key: raw.slice(0, idx).trim(), value });
  };

  for (let i = 1; i < args.length; i++) {
    let arg = args[i];
    let inlineValue = null;

    // --flag=value
    if (arg.startsWith('--') && arg.includes('=')) {
      inlineValue = arg.slice(arg.indexOf('=') + 1);
      arg = arg.slice(0, arg.indexOf('='));
    }
    // -XPOST, -H'...' (short flag with attached value)
    else if (/^-[XHdbAeuF]./.test(arg)) {
      inlineValue = arg.slice(2);
      arg = arg.slice(0, 2);
    }
    const next = () => (inlineValue !== null ? inlineValue : args[++i]);

    if (arg === '-X' || arg === '--request') method = String(next()).toUpperCase();
    else if (arg === '-H' || arg === '--header') addHeader(next());
    else if (DATA_FLAGS.includes(arg)) {
      let value = next();
      if (value?.startsWith('@') && arg !== '--data-raw') {
        warnings.push(`Body from file (${value}) cannot be imported`);
        continue;
      }
      if (arg === '--data-urlencode') {
        const eq = value.indexOf('=');
        value = eq === -1 ? encodeURIComponent(value) : value.slice(0, eq + 1) + encodeURIComponent(value.slice(eq + 1));
      }
      if (arg === '--json') {
        headers.push({ key: 'Content-Type', value: 'application/json' });
        headers.push({ key: 'Accept', value: 'application/json' });
      }
      data.push(value);
    }
    else if (arg === '-b' || arg === '--cookie') {
      const value = next();
      if (value.includes('=')) headers.push({ key: 'Cookie', value });
      else warnings.push(`Cookie file (${value}) cannot be imported`);
    }
    else if (arg === '-A' || arg === '--user-agent') headers.push({ key: 'User-Agent', value: next() });
    else if (arg === '-e' || arg === '--referer') headers.push({ key: 'Referer', value: next() });
    else if (arg === '-u' || arg === '--user') {
      headers.push({ key: 'Authorization', value: 'Basic ' + btoa(unescape(encodeURIComponent(next()))) });
    }
    else if (arg === '-F' || arg === '--form' || arg === '--form-string') {
      next();
      warnings.push('Multipart form fields (-F) are not supported and were skipped');
    }
    else if (arg === '-G' || arg === '--get') forceGet = true;
    else if (arg === '-I' || arg === '--head') method = 'HEAD';
    else if (arg === '--url') url = next();
    else if (VALUE_FLAGS_IGNORED.includes(arg)) { next(); ignored.add(arg); }
    else if (arg.startsWith('-')) ignored.add(arg); // --compressed, -k, -L, -s, -v, ...
    else if (!url) url = arg;
  }

  if (!url) throw new Error('No URL found in the cURL command');
  if (!/^https?:\/\//i.test(url)) url = 'http://' + url;

  let body = data.length ? data.join('&') : '';
  if (forceGet && body) {
    url += (url.includes('?') ? '&' : '?') + body;
    body = '';
  }
  if (!method) method = body ? 'POST' : 'GET';
  if (forceGet) method = 'GET';

  // curl sends form encoding by default when there is a body and no Content-Type
  if (body && !headers.some(h => h.key.toLowerCase() === 'content-type')) {
    headers.push({ key: 'Content-Type', value: 'application/x-www-form-urlencoded' });
  }

  return { method, url, headers, body, warnings, ignoredFlags: [...ignored] };
}

// Build a bash cURL command from the client's current request.
export function toCurl({ method, url, headers = [], body }) {
  const quote = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;
  const lines = [`curl ${quote(url)}`];
  if (method && method !== 'GET') lines.push(`  -X ${method}`);
  for (const { key, value } of headers) lines.push(`  -H ${quote(`${key}: ${value}`)}`);
  if (body) lines.push(`  --data-raw ${quote(body)}`);
  return lines.join(' \\\n');
}
