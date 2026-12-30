// The words a reader sees on a page, from its storage format (Confluence's XHTML): tags, macro
// parameters, task bookkeeping, editor placeholders and attribute values are left out, entities
// decoded and whitespace collapsed. Three things a reader sees are kept in attributes or settings
// and are read from there: a date (as stored, year-month-day), a status label, and the title of a
// linked page or blog post when the link has no text of its own. A mention stores only an account
// ID, so it adds nothing, and a link shown as a card holds only its address, which a reader
// doesn't see.

/** Elements that start a new line or cell, so their words don't run into their neighbors'. */
const blocks = new Set([
  'p',
  'br',
  'div',
  'li',
  'ul',
  'ol',
  'tr',
  'td',
  'th',
  'table',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'blockquote',
  'pre',
  'hr',
  'ac:task',
  'ac:task-body',
  'ac:layout-cell',
  'ac:layout-section',
  'ac:structured-macro',
  'ac:rich-text-body',
  'ac:plain-text-body',
  'ac:adf-content',
]);

/**
 * Elements whose content a reader never sees on the page: macro settings, a task's id and status,
 * an editor-only placeholder, a new-editor node's attributes, and the fallback copy Confluence
 * keeps beside a new-editor node's content (searching both would count it twice).
 */
const hidden = new Set([
  'ac:parameter',
  'ac:task-id',
  'ac:task-uuid',
  'ac:task-status',
  'ac:placeholder',
  'ac:adf-attribute',
  'ac:adf-fallback',
]);

/** The XHTML 1.0 named entities (all an XHTML document can name), as name:hex code point. */
const named = new Map(
  (
    'AElig:c6 Aacute:c1 Acirc:c2 Agrave:c0 Alpha:391 Aring:c5 Atilde:c3 Auml:c4 Beta:392 ' +
    'Ccedil:c7 Chi:3a7 Dagger:2021 Delta:394 ETH:d0 Eacute:c9 Ecirc:ca Egrave:c8 Epsilon:395 ' +
    'Eta:397 Euml:cb Gamma:393 Iacute:cd Icirc:ce Igrave:cc Iota:399 Iuml:cf Kappa:39a ' +
    'Lambda:39b Mu:39c Ntilde:d1 Nu:39d OElig:152 Oacute:d3 Ocirc:d4 Ograve:d2 Omega:3a9 ' +
    'Omicron:39f Oslash:d8 Otilde:d5 Ouml:d6 Phi:3a6 Pi:3a0 Prime:2033 Psi:3a8 Rho:3a1 ' +
    'Scaron:160 Sigma:3a3 THORN:de Tau:3a4 Theta:398 Uacute:da Ucirc:db Ugrave:d9 Upsilon:3a5 ' +
    'Uuml:dc Xi:39e Yacute:dd Yuml:178 Zeta:396 aacute:e1 acirc:e2 acute:b4 aelig:e6 agrave:e0 ' +
    'alefsym:2135 alpha:3b1 amp:26 and:2227 ang:2220 aring:e5 asymp:2248 atilde:e3 auml:e4 ' +
    'bdquo:201e beta:3b2 brvbar:a6 bull:2022 cap:2229 ccedil:e7 cedil:b8 cent:a2 chi:3c7 ' +
    'circ:2c6 clubs:2663 cong:2245 copy:a9 crarr:21b5 cup:222a curren:a4 dArr:21d3 dagger:2020 ' +
    'darr:2193 deg:b0 delta:3b4 diams:2666 divide:f7 eacute:e9 ecirc:ea egrave:e8 empty:2205 ' +
    'emsp:2003 ensp:2002 epsilon:3b5 equiv:2261 eta:3b7 eth:f0 euml:eb euro:20ac exist:2203 ' +
    'fnof:192 forall:2200 frac12:bd frac14:bc frac34:be frasl:2044 gamma:3b3 ge:2265 gt:3e ' +
    'hArr:21d4 harr:2194 hearts:2665 hellip:2026 iacute:ed icirc:ee iexcl:a1 igrave:ec ' +
    'image:2111 infin:221e int:222b iota:3b9 iquest:bf isin:2208 iuml:ef kappa:3ba lArr:21d0 ' +
    'lambda:3bb lang:2329 laquo:ab larr:2190 lceil:2308 ldquo:201c le:2264 lfloor:230a ' +
    'lowast:2217 loz:25ca lrm:200e lsaquo:2039 lsquo:2018 lt:3c macr:af mdash:2014 micro:b5 ' +
    'middot:b7 minus:2212 mu:3bc nabla:2207 nbsp:a0 ndash:2013 ne:2260 ni:220b not:ac ' +
    'notin:2209 nsub:2284 ntilde:f1 nu:3bd oacute:f3 ocirc:f4 oelig:153 ograve:f2 oline:203e ' +
    'omega:3c9 omicron:3bf oplus:2295 or:2228 ordf:aa ordm:ba oslash:f8 otilde:f5 otimes:2297 ' +
    'ouml:f6 para:b6 part:2202 permil:2030 perp:22a5 phi:3c6 pi:3c0 piv:3d6 plusmn:b1 pound:a3 ' +
    'prime:2032 prod:220f prop:221d psi:3c8 quot:22 rArr:21d2 radic:221a rang:232a raquo:bb ' +
    'rarr:2192 rceil:2309 rdquo:201d real:211c reg:ae rfloor:230b rho:3c1 rlm:200f rsaquo:203a ' +
    'rsquo:2019 sbquo:201a scaron:161 sdot:22c5 sect:a7 shy:ad sigma:3c3 sigmaf:3c2 sim:223c ' +
    'spades:2660 sub:2282 sube:2286 sum:2211 sup:2283 sup1:b9 sup2:b2 sup3:b3 supe:2287 ' +
    'szlig:df tau:3c4 there4:2234 theta:3b8 thetasym:3d1 thinsp:2009 thorn:fe tilde:2dc ' +
    'times:d7 trade:2122 uArr:21d1 uacute:fa uarr:2191 ucirc:fb ugrave:f9 uml:a8 upsih:3d2 ' +
    'upsilon:3c5 uuml:fc weierp:2118 xi:3be yacute:fd yen:a5 yuml:ff zeta:3b6 zwj:200d ' +
    'zwnj:200c apos:27'
  )
    .split(' ')
    .map((pair) => {
      const [name = '', hex = '0'] = pair.split(':');
      return [name, String.fromCodePoint(parseInt(hex, 16))];
    }),
);

// A soft hyphen only marks where a word may break: it is no character of the word.
named.set('shy', '');

function decode(text: string) {
  return text.replace(
    /&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z][a-z0-9]{1,31});/gi,
    (whole, ref: string) => {
      if (ref[0] !== '#') return named.get(ref) ?? whole;
      const code =
        ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : whole;
    },
  );
}

/** Where the tag opened at `from` ends: the first `>` outside a quoted attribute value. */
function tagEnd(storage: string, from: number) {
  let quote = '';
  for (let at = from + 1; at < storage.length; at++) {
    const c = storage[at];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '>') return at;
  }
  return -1;
}

/** The decoded value of attribute `name` in a tag's text, if it has one. */
function attribute(tag: string, name: string) {
  const match = new RegExp(
    `\\s${name.replace(':', '\\:')}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
    'i',
  ).exec(tag);
  return match ? decode(match[1] ?? match[2] ?? '') : undefined;
}

/** A status macro's label: its `title` parameter. */
const statusTitle = /<ac:parameter\s+ac:name\s*=\s*["']title["']\s*>([\s\S]*?)<\/ac:parameter>/i;

/**
 * The content of the element opened before `at`, up to its first closing tag: for elements that
 * never nest (a link, a status macro). Undefined when it isn't closed, so reading goes on as usual.
 */
function flat(storage: string, name: string, at: number) {
  // Searched as stored, for the name as its opening tag wrote it (a closing tag repeats it
  // exactly): a lower-cased copy can differ in length, and costs a pass per element.
  const close = storage.indexOf(`</${name}>`, at);
  return close === -1
    ? undefined
    : { inner: storage.slice(at, close), end: close + name.length + 3 };
}

/**
 * What an element shows from its attributes or settings, and where reading goes on. `name` is the
 * element's name in lower case, `written` the name as its tag wrote it.
 */
function shown(storage: string, name: string, written: string, tag: string, at: number) {
  const empty = tag.endsWith('/');
  // A date as stored; a time element with text of its own shows that text instead.
  if (name === 'time') {
    const date = attribute(tag, 'datetime');
    return date && empty ? { text: ` ${date} `, at } : undefined;
  }
  if (empty) return undefined;
  if (name === 'ac:structured-macro' && attribute(tag, 'ac:name')?.toLowerCase() === 'status') {
    const element = flat(storage, written, at);
    if (!element) return undefined;
    const label = statusTitle.exec(element.inner)?.[1] ?? '';
    return { text: ` ${decode(label.split(/<[^>]*>/).join(''))} `, at: element.end };
  }
  // A link shown as a card (a smart link) holds only its address.
  if (name === 'a' && attribute(tag, 'data-card-appearance') !== undefined) {
    const element = flat(storage, written, at);
    return element ? { text: '', at: element.end } : undefined;
  }
  if (name === 'ac:link') {
    const element = flat(storage, written, at);
    if (!element) return undefined;
    // A link with its own text shows that text, read as usual.
    if (/<ac:(?:plain-text-)?link-body[\s>]/i.test(element.inner)) return undefined;
    // The link's own target, its first element: a page in an attachment link is the file's owner.
    const target = /^\s*<ri:(?:page|blog-post)(?=[\s/>])/i.exec(element.inner);
    const end = target ? tagEnd(element.inner, target[0].length - 1) : -1;
    const title =
      end === -1 ? undefined : attribute(element.inner.slice(0, end), 'ri:content-title');
    return { text: title ?? '', at: element.end };
  }
  return undefined;
}

/** Skips past the element named `name` that opened before `from`, nested ones included. */
function skipElement(storage: string, name: string, from: number) {
  const open = new RegExp(`<${name.replace(':', '\\:')}(?=[\\s/>])`, 'gi');
  const close = `</${name}>`;
  let depth = 1;
  let at = from;
  while (depth > 0) {
    const end = storage.indexOf(close, at);
    if (end === -1) return storage.length;
    open.lastIndex = at;
    let nested = open.exec(storage);
    while (nested && nested.index < end) {
      const closing = tagEnd(storage, nested.index);
      if (closing !== -1 && storage[closing - 1] !== '/') depth++;
      nested = open.exec(storage);
    }
    depth--;
    at = end + close.length;
    if (depth > 0) open.lastIndex = at;
  }
  return at;
}

/** Plain text of a storage-format body, one space between words. */
export function storageText(storage: string): string {
  let out = '';
  let at = 0;
  while (at < storage.length) {
    const open = storage.indexOf('<', at);
    if (open === -1) {
      out += decode(storage.slice(at));
      break;
    }
    out += decode(storage.slice(at, open));
    if (storage.startsWith('<![CDATA[', open)) {
      // A code or plain-text macro's body: shown on the page as written.
      const end = storage.indexOf(']]>', open + 9);
      out += ` ${storage.slice(open + 9, end === -1 ? storage.length : end)} `;
      at = end === -1 ? storage.length : end + 3;
      continue;
    }
    if (storage.startsWith('<!--', open)) {
      const end = storage.indexOf('-->', open + 4);
      at = end === -1 ? storage.length : end + 3;
      continue;
    }
    const close = tagEnd(storage, open);
    if (close === -1) break;
    const tag = storage.slice(open + 1, close);
    const written = /^\/?\s*([\w:-]+)/.exec(tag)?.[1] ?? '';
    const name = written.toLowerCase();
    at = close + 1;
    const opening = tag[0] !== '/';
    const read = opening ? shown(storage, name, written, tag, at) : undefined;
    if (read) {
      out += read.text;
      at = read.at;
      continue;
    }
    if (hidden.has(name) && opening && !tag.endsWith('/')) {
      at = skipElement(storage, name, at);
      out += ' ';
      continue;
    }
    if (blocks.has(name)) out += ' ';
  }
  // A soft hyphen only marks where a word may break, written as a character or an entity.
  return out
    .replace(/\u00ad/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .normalize('NFC');
}
