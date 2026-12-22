'use strict';
// Builds api/_site.js from src/index.html (same as Elevare's dev/build-site.js). Run `npm run site` after any change to
// src/index.html, then commit api/_site.js with it (`npm run check` fails while it's out of date).
//
//   full    the whole site, for signed-in members
//   public  the sign-in screens only, for everyone else: the members' area (<section id="portal-view">) is left out,
//           so it never leaves the server for someone who isn't signed in
//
// Both are minified, and the page scripts are obfuscated so they can't be read back or fed to a tool to rebuild the site.
// api/page.js serves them (vercel.json sends "/" there).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const csso = require('csso');
const { minify } = require('html-minifier-terser');
const JO = require('javascript-obfuscator');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'index.html');
const OUT = path.join(ROOT, 'api', '_site.js');

const hashOf = (t) => crypto.createHash('sha256').update(t).digest('hex').slice(0, 16);

// the members' area: <section id="portal-view" …> up to its matching </section>
function appRange(html) {
  const start = html.indexOf('<section id="portal-view"');
  if (start < 0) throw new Error('no <section id="portal-view"> in src/index.html');
  const re = /<section\b|<\/section>/g;
  re.lastIndex = start;
  let depth = 0, m;
  while ((m = re.exec(html))) {
    depth += m[0] === '</section>' ? -1 : 1;
    if (depth === 0) return [start, m.index + m[0].length];
  }
  throw new Error('unbalanced <section id="portal-view">');
}

const OBF = {
  compact: true, target: 'browser', seed: 20261222,
  identifierNamesGenerator: 'hexadecimal', renameGlobals: false,
  stringArray: true, stringArrayEncoding: ['base64'], stringArrayThreshold: 0.8,
  stringArrayRotate: true, stringArrayShuffle: true, stringArrayWrappersCount: 2, stringArrayWrappersType: 'function',
  splitStrings: false,
  // these cost speed at run time; the page stays smooth without them
  controlFlowFlattening: false, deadCodeInjection: false, selfDefending: false, debugProtection: false,
  transformObjectKeys: false, unicodeEscapeSequence: false,
};

async function build() {
  const src = fs.readFileSync(SRC, 'utf8');
  // every inline script (not JSON data), obfuscated once
  const scripts = [];
  let marked = src.replace(/<script>([\s\S]*?)<\/script>/g, (all, js) => {
    scripts.push(process.env.NO_OBF ? js : JO.obfuscate(js, OBF).getObfuscatedCode());
    return '<script>/*JS' + (scripts.length - 1) + '*/</script>';
  });
  // every stylesheet, minified (structure kept: later rules still win)
  marked = marked.replace(/<style>([\s\S]*?)<\/style>/g, (all, css) => '<style>' + csso.minify(css, { restructure: false }).css + '</style>');

  async function page(html) {
    let h = await minify(html, {
      collapseWhitespace: true, conservativeCollapse: true, removeComments: true,
      minifyCSS: false, minifyJS: false, keepClosingSlash: true, removeAttributeQuotes: false, sortAttributes: false,
    });
    // put the obfuscated scripts back after minifying (a function, so "$&"-style patterns in them are left alone)
    return h.replace(/<script>\/\*JS(\d+)\*\/<\/script>/g, (all, i) => '<script>' + scripts[+i] + '</script>');
  }
  const [a, b] = appRange(marked);
  const full = await page(marked);
  // visitors get an empty skeleton: the same element ids (so the page script runs), no text, no layout, no content
  const skeleton = [];
  marked.slice(a, b).replace(/<(\w+)\b[^>]*\bid="([^"]+)"[^>]*>/g, (all, tag, id) => {
    if (id === 'portal-view') return all;
    const t = /^(input|textarea|select|button|img|video|a|nav|main|section|aside)$/i.test(tag) ? tag.toLowerCase() : 'div';
    const type = tag.toLowerCase() === 'input' ? (/\btype="([^"]+)"/.exec(all) || [])[1] : '';
    skeleton.push(t === 'input' ? '<input id="' + id + '"' + (type ? ' type="' + type + '"' : '') + ' hidden>' : t === 'img' ? '<img id="' + id + '" alt="" hidden>' : '<' + t + ' id="' + id + '" hidden></' + t + '>');
    return all;
  });
  const publicPage = await page(marked.slice(0, a) + '<section id="portal-view" class="portal" data-skeleton hidden>' + skeleton.join('') + '</section>' + marked.slice(b));
  const out = '// Built by dev/build-site.js from src/index.html. Do not edit: run `npm run site`.\n' +
    'module.exports = ' + JSON.stringify({ src: hashOf(src), full, public: publicPage }) + ';\n';
  if (process.env.NO_OBF) { fs.writeFileSync('/tmp/public-readable.html', publicPage); return; }
  fs.writeFileSync(OUT, out);
  console.log('api/_site.js: full ' + Math.round(full.length / 1024) + ' KB, public ' + Math.round(publicPage.length / 1024) + ' KB (from ' + Math.round(src.length / 1024) + ' KB)');
}

module.exports = { build, hashOf, SRC, OUT };
if (require.main === module) build().catch((e) => { console.error(e); process.exit(1); });
