import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const publicDir = new URL('../public/', import.meta.url);
const htmlPath = new URL('../public/index.html', import.meta.url);
const stylesPath = new URL('../public/styles.css', import.meta.url);
const sitemapPath = new URL('../public/sitemap.xml', import.meta.url);
const publicPath = resolve(fileURLToPath(publicDir));

const html = () => readFileSync(htmlPath, 'utf8');
const css = () => readFileSync(stylesPath, 'utf8');

function publicFile(relative) {
  return new URL(relative.replace(/^\.\//, ''), publicDir);
}

function parseAttributes(source) {
  const attributes = {};
  const pattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match;
  while ((match = pattern.exec(source))) {
    attributes[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
  }
  return attributes;
}

function htmlTags(source) {
  return [...source.matchAll(/<([a-z][\w:-]*)\b([^>]*)>/gi)].map((match) => ({
    name: match[1].toLowerCase(),
    attributes: parseAttributes(match[2]),
  }));
}

function urlCandidates(value, attribute) {
  if (attribute !== 'srcset') return [value.trim()];
  return value.split(',').map((candidate) => candidate.trim().split(/\s+/)[0]).filter(Boolean);
}

function htmlURLReferences(source) {
  const references = [];
  for (const tag of htmlTags(source)) {
    for (const attribute of ['src', 'href', 'srcset']) {
      const value = tag.attributes[attribute];
      if (value === undefined) continue;
      for (const candidate of urlCandidates(value, attribute)) {
        references.push({ tag: tag.name, attribute, value: candidate, attributes: tag.attributes });
      }
    }
  }
  return references;
}

function cssURLReferences(source) {
  return [...source.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)]
    .map((match) => ({ tag: 'css', attribute: 'url()', value: (match[1] ?? match[2] ?? match[3]).trim() }));
}

function resourceReferences(page, styles) {
  const htmlReferences = htmlURLReferences(page).filter(({ tag, attribute, value, attributes }) => {
    if (attribute === 'href' && tag === 'a') return false;
    if (attribute === 'href' && tag === 'link' && attributes.rel?.toLowerCase().split(/\s+/).includes('canonical')) return false;
    if (attribute === 'href' && value.startsWith('#')) return false;
    return true;
  });
  return [...htmlReferences, ...cssURLReferences(styles)];
}

function assertResourcesStayLocal(page, styles) {
  for (const reference of resourceReferences(page, styles)) {
    const label = `<${reference.tag}> ${reference.attribute}=${reference.value}`;
    assert.ok(!reference.value.startsWith('//'), `${label} must not use a protocol-relative URL`);
    assert.ok(!reference.value.startsWith('/'), `${label} must use a path inside public/`);
    assert.ok(!/^[a-z][a-z\d+.-]*:/i.test(reference.value), `${label} must use a local URL`);
  }
}

function assertLocalReferencesExist(page, styles) {
  const references = [...htmlURLReferences(page), ...cssURLReferences(styles)];
  for (const reference of references) {
    const value = reference.value;
    if (value.startsWith('#') || /^[a-z][a-z\d+.-]*:/i.test(value)) continue;
    assert.ok(!value.startsWith('//'), `${value} must not use a protocol-relative URL`);

    const target = resolve(fileURLToPath(new URL(value, publicDir)));
    const label = `${reference.attribute} ${value}`;
    assert.ok(target === publicPath || target.startsWith(`${publicPath}${sep}`), `${label} stays inside public/`);
    assert.ok(existsSync(target), `${label} resolves to a file in public/`);
  }
}

function assertImagesHaveAlt(page) {
  for (const image of htmlTags(page).filter(({ name }) => name === 'img')) {
    assert.ok(Object.hasOwn(image.attributes, 'alt'), '<img> has an alt attribute');
  }
}

function assertInPageLinksResolve(page) {
  const ids = new Set(htmlTags(page).map(({ attributes }) => attributes.id).filter((id) => id !== undefined));
  const links = htmlURLReferences(page).filter(({ attribute, value }) => attribute === 'href' && value.startsWith('#'));
  for (const { tag, value } of links) {
    const id = decodeURIComponent(value.slice(1).split(/[?#]/, 1)[0]);
    assert.ok(ids.has(id), `<${tag}> href="${value}" points to an id on the page`);
  }
}

function mediaBlocks(source, query) {
  const expected = query.replace(/\s+/g, '').toLowerCase();
  const blocks = [];
  const pattern = /@media\s*\(([^)]*)\)\s*\{/gi;
  let match;
  while ((match = pattern.exec(source))) {
    if (match[1].replace(/\s+/g, '').toLowerCase() !== expected) continue;
    const open = source.indexOf('{', match.index);
    let depth = 0;
    for (let index = open; index < source.length; index += 1) {
      if (source[index] === '{') depth += 1;
      if (source[index] === '}') depth -= 1;
      if (depth === 0) {
        blocks.push(source.slice(open + 1, index));
        break;
      }
    }
  }
  return blocks;
}

function publicFiles(dir = publicDir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const next = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
    return entry.isDirectory() ? publicFiles(next) : [next];
  });
}

function publicTextFiles() {
  return publicFiles().filter((file) => /\.(html|css|svg|xml|txt)$/.test(file.pathname));
}

function relativeName(file) {
  return fileURLToPath(file).slice(publicPath.length + 1).split(sep).join('/');
}

function showcase(page) {
  const [section] = page.match(/<section class="showcase"[\s\S]*?<\/section>/) ?? [];
  assert.ok(section, 'the product visual section exists');
  return section;
}

// Tags go first, so that a decoded "<" never reads as markup. \s covers every decoded space.
function pageText(source) {
  return source
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(x[\da-f]+|\d+);?/gi, (reference, code) => String.fromCodePoint(Number(`0${code}`)))
    .replace(/&(nbsp;?|(NonBreakingSpace|ensp|emsp|emsp1[34]|numsp|puncsp|thinsp|ThinSpace|hairsp|VeryThinSpace|MediumSpace|ThickSpace|Tab|NewLine);)/g, ' ')
    .replace(/\s+/g, ' ');
}

// Checks the source for attributes and metadata, and the text for phrases that markup or line breaks split.
function assertNeverSays(source, pattern, label) {
  assert.doesNotMatch(source, pattern, label);
  assert.doesNotMatch(pageText(source), pattern, label);
}

function pngDimensions(path) {
  const image = readFileSync(path);
  assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${path} is a PNG`);
  return { width: image.readUInt32BE(16), height: image.readUInt32BE(20) };
}

test('the page leads with the three ideas in order and offers Teagram Web and the Mac app', () => {
  const page = html();
  assert.match(page, /<h1 id="hero-title"><span>Host it yourself\.<\/span> <span>Keep it private\.<\/span> <span>Just a username\.<\/span><\/h1>/);
  assert.match(page, /Sign up with a username and a password: no phone number, no email\./);
  assert.match(page, /<a class="btn btn-primary" href="https:\/\/web\.teagram\.io\/">Open Teagram Web<\/a>\s*<a class="btn btn-secondary" href="https:\/\/github\.com\/teagramhq\/teagram-desktop\/releases">Download for macOS<\/a>/);
  assert.match(page, /Free\. New accounts on Teagram Web need <a href="#faq-account">an invite<\/a>\. The Mac app needs Apple silicon and macOS 13 or later\./);
  assert.match(page, /The app installs its own updates\./);
  assert.match(page, /New accounts need an invite\. <a href="#faq-account">How to get an account<\/a>/);
  assert.match(page, /By default a server keeps no IP address with a session and no email; its operator can turn either on\./);
});

test('the page keeps its sections, anchors and FAQ answers in the spec order', () => {
  const page = html();
  const order = [
    'class="hero"',
    'class="showcase"',
    'id="why"',
    'id="get"',
    'id="faq"',
    'class="site-footer"',
  ];
  let last = -1;
  for (const marker of order) {
    const at = page.indexOf(marker);
    assert.ok(at > last, `${marker} follows the previous section`);
    last = at;
  }
  for (const id of ['faq-what', 'faq-telegram', 'faq-privacy', 'faq-data', 'faq-cost', 'faq-account', 'faq-open', 'faq-platforms']) {
    assert.match(page, new RegExp(`id="${id}"`));
  }
  assert.match(page, /<h2 id="why-title">Why Teagram<\/h2>/);
  assert.match(page, /<h2 id="get-title">Get Teagram<\/h2>/);
  assert.match(page, /<h2 id="faq-title">Frequently asked questions<\/h2>/);
});

test('the footer keeps the not-affiliated and licence notes', () => {
  const page = html();
  assert.match(page, /Teagram is not affiliated with Telegram\./);
  assert.match(page, /href="https:\/\/www\.gnu\.org\/licenses\/gpl-3\.0\.html">GPL-3\.0</);
  assert.match(page, /href="https:\/\/www\.gnu\.org\/licenses\/agpl-3\.0\.html">AGPL-3\.0</);
  assert.match(page, /aria-label="Source code"/);
});

test('the page provides accessible metadata and a skip link', () => {
  const page = html();
  assert.match(page, /<html lang="en">/);
  assert.match(page, /<meta name="description" content="Teagram is a messenger you can host yourself/);
  assert.match(page, /<meta name="color-scheme" content="light dark">/);
  assert.match(page, /<meta name="theme-color" content="#F7FAF8" media="\(prefers-color-scheme: light\)">/);
  assert.match(page, /<meta name="theme-color" content="#0A0F1A" media="\(prefers-color-scheme: dark\)">/);
  assert.match(page, /<a class="skip-link" href="#main">Skip to content<\/a>/);
  assert.match(page, /<main id="main">/);
  assert.match(page, /<nav class="site-nav" aria-label="Main">/);
  assert.match(page, /<section class="showcase" aria-label="Teagram on Mac and on the web">/);
  assert.match(page, /<svg class="stage-tail" viewBox="0 0 136 112" aria-hidden="true" focusable="false">/);
});

test('canonical, og and twitter metadata use the production domain', () => {
  const page = html();
  assert.match(page, /<link rel="canonical" href="https:\/\/teagram\.io\/">/);
  assert.match(page, /<meta property="og:url" content="https:\/\/teagram\.io\/">/);
  assert.match(page, /<meta property="og:image" content="https:\/\/teagram\.io\/assets\/teagram-social\.png">/);
  assert.match(page, /<meta name="twitter:image" content="https:\/\/teagram\.io\/assets\/teagram-social\.png">/);
  assert.match(page, /<meta property="og:image:width" content="1200">/);
  assert.match(page, /<meta property="og:image:height" content="630">/);
  assert.match(page, /<meta name="twitter:card" content="summary_large_image">/);
  assert.doesNotMatch(page, /github\.io/i);

  const socialImage = publicFile('assets/teagram-social.png');
  assert.ok(existsSync(socialImage), 'the social image exists at the metadata URL');
  assert.deepEqual(pngDimensions(socialImage), { width: 1200, height: 630 });

  assert.ok(existsSync(sitemapPath), 'sitemap.xml is deployed with the site');
  assert.match(readFileSync(sitemapPath, 'utf8'), /<loc>https:\/\/teagram\.io\/<\/loc>/);
});

test('every local file the page loads exists in public/', () => {
  const page = html();
  assertLocalReferencesExist(page, css());
  assertImagesHaveAlt(page);
  assertInPageLinksResolve(page);
});

test('the page loads nothing from another origin and runs no script', () => {
  const page = html();
  assert.doesNotMatch(page, /<script\b/i);
  assertResourcesStayLocal(page, css());
  assert.doesNotMatch(css(), /@import|url\(\s*["']?https?:/i);
  assert.doesNotMatch(page, /https?:\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.)/i);
});

test('reference checks catch reordered attributes, protocol-relative URLs and quoted local paths', () => {
  assert.throws(
    () => assertResourcesStayLocal('<link rel="stylesheet" href="https://other.example/x.css">', ''),
    /must use a local URL/,
  );
  assert.throws(
    () => assertResourcesStayLocal('<img src="//host.example/image.png" alt="">', ''),
    /protocol-relative/,
  );
  assert.throws(
    () => assertResourcesStayLocal('<source srcset="./local.webp 1x, //host.example/remote.webp 2x">', ''),
    /protocol-relative/,
  );
  assert.throws(
    () => assertResourcesStayLocal('', 'body { background: url(\'//host.example/image.png\'); }'),
    /protocol-relative/,
  );
  assert.throws(
    () => assertLocalReferencesExist('<img src="assets/missing.webp" alt="">', ''),
    /assets\/missing\.webp resolves to a file/,
  );
  assert.throws(
    () => assertLocalReferencesExist('', "@font-face { src: url('./assets/fonts/missing.woff2'); }"),
    /\.\/assets\/fonts\/missing\.woff2 resolves to a file/,
  );
  assert.throws(() => assertImagesHaveAlt('<img src="./assets/brand/t-primary-64.png">'), /alt attribute/);
  assert.throws(() => assertInPageLinksResolve('<a href="#missing">FAQ</a>'), /points to an id/);
});

test('claim checks read through links, line breaks and the drawn windows', () => {
  for (const source of [
    '<p>Anyone can <a href="#faq-account">create an account</a></p>',
    '<div class="win mac"><div class="b-text">Anyone can\n  <b>create</b> an&nbsp;account</div></div>',
    '<meta name="description" content="Anyone can create an account">',
    '<p>Anyone can&#32;create&#x20;an&#X9;account</p>',
    '<p>Anyone&#160can&nbsp create&ensp;an&NewLine;account</p>',
    '<p>Anyone can&ThickSpace;create an account</p>',
  ]) {
    assert.throws(() => assertNeverSays(source, /Anyone can create an account/i, 'retired claim'), /retired claim/, source);
  }
});

test('each drawn window has one text alternative and nothing in it takes the focus', () => {
  const stage = showcase(html());
  const windows = htmlTags(stage).filter(({ attributes }) => attributes.role === 'img');
  assert.deepEqual(windows.map(({ attributes }) => attributes['aria-label']), [
    'Teagram for Mac with the group chat Tea club open.',
    'Teagram Web in a phone-sized browser window, showing the same group chat.',
  ]);
  assert.match(stage, /class="shot shot-desktop" role="img"[^>]*>\s*<div class="win mac" aria-hidden="true">/);
  assert.match(stage, /class="shot shot-web" role="img"[^>]*>\s*<div class="win web" aria-hidden="true">/);
  assert.doesNotMatch(stage, /<(a|button|input|textarea|select|details)\b|\btabindex\b|\bcontenteditable\b/i);
  for (const svg of htmlTags(stage).filter(({ name }) => name === 'svg')) {
    assert.equal(svg.attributes.focusable, 'false', 'every <svg> in the stage is focusable="false"');
  }
});

test('the windows show only their fictional content', () => {
  const text = pageText(showcase(html()));
  assert.match(text, /Tea club/);
  assert.doesNotMatch(text, /telegram/i);
  assert.doesNotMatch(text, /\+?\d[\d ()-]{6,}\d/, 'no phone number');
  assert.doesNotMatch(text, /[a-z\d-]+\.(com|io|net|org|app|dev|me)\b/i, 'no server address');
  assert.doesNotMatch(text, /@[a-z\d_]{3,}/i, 'no handle');
});

test('no captured app picture, mug or script is on the site', () => {
  const page = html();
  const marks = [16, 32, 64, 256].map((size) => `assets/brand/t-primary-${size}.png`);
  const rasters = publicFiles()
    .map(relativeName)
    .filter((name) => /\.(a?png|jpe?g|webp|gif|avif|bmp|tiff?|heic|mp4|webm|mov)$/i.test(name));
  assert.deepEqual(rasters.sort(), [...marks, 'assets/teagram-social.png'].sort(), 'the only pictures are the T and the social image');

  assert.doesNotMatch(page, /<(picture|source|video|image|canvas|iframe|object|embed)\b/i);
  assert.doesNotMatch(page + css(), /data:/i);
  for (const image of htmlTags(page).filter(({ name }) => name === 'img')) {
    assert.ok(marks.includes(image.attributes.src.replace(/^\.\//, '')), `<img src="${image.attributes.src}"> is the T`);
  }
  assert.equal(
    page.match(/<img class="get-icon" src="\.\/assets\/brand\/t-primary-256\.png"/g)?.length,
    2,
    'both cards show the T',
  );

  for (const name of publicFiles().map(relativeName)) assert.doesNotMatch(name, /mug/i);
  for (const file of publicTextFiles()) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /mug/i, `${relativeName(file)} does not mention the mug`);
    assert.doesNotMatch(text, /<script\b|javascript:|<[^>]*\son[a-z]+\s*=/i, `${relativeName(file)} runs no script`);
    assertNeverSays(text, /coming soon|Anyone can create an account/i, `${relativeName(file)} has no retired copy`);
  }
});

test('the brand, font and pattern files are self-hosted and the licences ship with the fonts', () => {
  for (const font of ['besley-500', 'open-sans-400', 'open-sans-600', 'roboto-400', 'roboto-500']) {
    assert.ok(existsSync(publicFile(`assets/fonts/${font}.woff2`)), `${font} is self-hosted`);
    assert.ok(css().includes(`url("./assets/fonts/${font}.woff2")`), `${font} is declared`);
  }
  assert.match(readFileSync(publicFile('assets/fonts/OFL.txt'), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(readFileSync(publicFile('assets/fonts/Apache-2.0.txt'), 'utf8'), /Apache License\s+Version 2\.0/);
  for (const pattern of ['doodles', 'doodles-night']) {
    assert.ok(existsSync(publicFile(`assets/app/${pattern}.svg`)), `${pattern}.svg is self-hosted`);
    assert.ok(css().includes(`url("./assets/app/${pattern}.svg")`), `${pattern}.svg is used`);
  }
  assert.match(html(), /<link rel="preload" href="\.\/assets\/fonts\/besley-500\.woff2" as="font" type="font\/woff2" crossorigin>/);
  assert.equal(css().match(/@font-face\s*{[^}]*font-display:\s*swap/g)?.length, 5);
  assert.ok(existsSync(publicFile('assets/brand/t-primary-64.png')), 'header mark is t-primary');
});

test('the page with everything it loads stays under 190 KB', () => {
  const referenced = resourceReferences(html(), css()).map(({ value }) => publicFile(value));
  const loaded = new Set([htmlPath, stylesPath, ...referenced].map((url) => url.href));
  const bytes = [...loaded].reduce((total, href) => total + statSync(new URL(href)).size, 0);
  assert.ok(bytes <= 190_000, `the page loads ${bytes} bytes`);
});

test('the stylesheet covers dark mode, the phone breakpoints, focus and reduced motion', () => {
  const styles = css();
  const [darkMode] = mediaBlocks(styles, 'prefers-color-scheme: dark');
  const [phone] = mediaBlocks(styles, 'max-width: 419px');
  const [wide] = mediaBlocks(styles, 'min-width: 640px');
  const [reducedMotion] = mediaBlocks(styles, 'prefers-reduced-motion: reduce');
  assert.ok(darkMode, 'dark mode media rule exists');
  assert.ok(phone, 'phone breakpoint exists');
  assert.ok(wide, 'wide viewport breakpoint exists');
  assert.ok(reducedMotion, 'reduced-motion media rule exists');
  assert.match(darkMode, /--page\s*:\s*#0a0f1a\s*;/i);
  assert.match(phone, /\.actions\s+\.btn\s*,\s*\.get-action\s+\.btn\s*{[^}]*width\s*:\s*100%\s*;/s);
  assert.match(wide, /--gutter\s*:\s*32px\s*;/i);
  assert.match(reducedMotion, /html\s*{[^}]*scroll-behavior\s*:\s*auto\s*;/s);
  assert.match(reducedMotion, /\.btn\s*{[^}]*transition\s*:\s*none\s*;/s);
  assert.match(styles, /:focus-visible\s*{[^}]*outline\s*:\s*3px solid var\(--accent\)/s);
  assert.doesNotMatch(styles, /outline:\s*none/);
});

test('the page holds no personal data, private hostnames or banned claims', () => {
  const page = html();
  const styles = css();
  assert.doesNotMatch(page + styles, /\.ts\.net/i);
  assert.doesNotMatch(page, /[\w.+-]+@[\w-]+\.[\w.]+/, 'no email address');
  assert.doesNotMatch(page, /\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, 'no IP address');
  for (const phrase of [
    'nothing identifiable',
    'anonymous',
    'untraceable',
    'no logs',
    'from us',
    'zero-knowledge',
    'fully private',
    'completely private',
    'early development',
    'no public sign-up or downloads yet',
    'coming soon',
    'Anyone can create an account',
    'where anyone can sign up',
  ]) {
    assertNeverSays(page, new RegExp(phrase, 'i'), `page does not say "${phrase}"`);
  }
});

test('every shipped text file avoids personal handles and private addresses', () => {
  for (const file of publicTextFiles()) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /\.ts\.net|tailaa4918/i, `${file.pathname} has no private hostname`);
  }
});
