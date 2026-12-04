#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const fixMode = process.argv.includes('--fix');
const errors = [];
const fixedFiles = [];

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

function fail(msg) {
  errors.push(msg);
}

// 1. Validate manifest.json and version parity with package.json
try {
  const manifest = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  if (manifest.manifest_version !== 3) fail('manifest.json: manifest_version must be 3');
  if (!manifest.name || !manifest.version) fail('manifest.json: name and version are required');
  if (pkg.version !== manifest.version) {
    fail(`Version mismatch: manifest.json (${manifest.version}) !== package.json (${pkg.version})`);
  }
  for (const iconPath of Object.values(manifest.icons || {})) {
    if (!fs.existsSync(iconPath)) fail(`manifest.json: missing icon ${iconPath}`);
  }
  if (!fs.existsSync(manifest.background?.service_worker || '')) {
    fail(`manifest.json: missing service_worker ${manifest.background?.service_worker}`);
  }
  const bgScripts = manifest.background?.scripts;
  if (!Array.isArray(bgScripts) || bgScripts.length === 0 || !bgScripts.every((s) => fs.existsSync(s))) {
    fail('manifest.json: background.scripts must reference existing files for Firefox MV3 compatibility');
  }
  if (!manifest.browser_specific_settings?.gecko?.id) {
    fail('manifest.json: browser_specific_settings.gecko.id is required for Firefox compatibility');
  }
  const geckoAndroid = manifest.browser_specific_settings?.gecko_android;
  if (geckoAndroid !== undefined) {
    if (typeof geckoAndroid.strict_min_version !== 'string' || !geckoAndroid.strict_min_version.trim()) {
      fail('manifest.json: browser_specific_settings.gecko_android.strict_min_version must be a non-empty string');
    }
  }

  // Validate WebExtension _locales & default_locale
  let resolvedDisplayName = manifest.name;
  const msgRefs = new Set();
  for (const m of JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z0-9_@]+)__/g)) {
    msgRefs.add(m[1]);
  }
  if (fs.existsSync('_locales') || manifest.default_locale || msgRefs.size > 0) {
    const defLocale = manifest.default_locale;
    if (!defLocale) {
      fail('manifest.json: default_locale is required when _locales or __MSG_*__ placeholders are used');
    } else {
      const defPath = path.join('_locales', defLocale, 'messages.json');
      if (!fs.existsSync(defPath)) {
        fail(`manifest.json: missing default locale file ${defPath}`);
      }
      const localeDirs = fs.existsSync('_locales')
        ? fs.readdirSync('_locales', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)
        : [];
      for (const loc of localeDirs) {
        if (!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(loc)) {
          fail(`_locales/${loc}: invalid WebExtension locale folder name (expected e.g. "en" or "pt_BR")`);
        }
        const msgFile = path.join('_locales', loc, 'messages.json');
        if (!fs.existsSync(msgFile)) {
          fail(`${msgFile}: missing messages.json`);
          continue;
        }
        try {
          const catalog = JSON.parse(fs.readFileSync(msgFile, 'utf8'));
          for (const key of msgRefs) {
            const val = catalog?.[key]?.message;
            if (typeof val !== 'string' || !val.trim()) {
              fail(`${msgFile}: missing message for __MSG_${key}__`);
            }
          }
          const descMsg = catalog?.extensionDescription?.message;
          if (typeof descMsg === 'string' && descMsg.length > 132) {
            fail(`${msgFile}: extensionDescription exceeds 132 characters (${descMsg.length})`);
          }
          if (loc === defLocale && manifest.name === '__MSG_extensionName__' && catalog?.extensionName?.message) {
            resolvedDisplayName = catalog.extensionName.message;
          }
        } catch (err) {
          fail(`${msgFile}: invalid JSON (${err.message})`);
        }
      }
    }
  }
  console.log(`[OK] manifest.json & package.json: ${resolvedDisplayName} v${manifest.version}`);
} catch (err) {
  fail(`manifest.json error: ${err.message}`);
}

// 2. JS syntax checks across src/, tests/, scripts/, website/assets/js/
const websiteJsPath = path.join('website', 'assets', 'js', 'site.js');
const jsFiles = [
  ...walk('src').filter((f) => f.endsWith('.js') || f.endsWith('.mjs')),
  ...walk('tests').filter((f) => f.endsWith('.js') || f.endsWith('.mjs')),
  ...walk('scripts').filter((f) => f.endsWith('.js') || f.endsWith('.mjs')),
  ...(fs.existsSync(websiteJsPath) ? [websiteJsPath] : [])
];
for (const file of jsFiles) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    fail(`Syntax error in ${file}: ${err.stderr?.toString() || err.message}`);
  }
}
console.log(`[OK] JS syntax checked (${jsFiles.length} files)`);

// 3. MV3 strict CSP check on extension HTML pages
const htmlFiles = walk('src').filter((f) => f.endsWith('.html'));
for (const htmlPath of htmlFiles) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const inlineScripts = html.match(/<script\b(?![^>]*\bsrc=)[^>]*>/gi);
  if (inlineScripts) fail(`MV3 CSP violation (inline <script>) in ${htmlPath}`);
  const inlineEvents = html.match(/<[^>]*\s+on[a-z]+\s*=/gi);
  if (inlineEvents) fail(`MV3 CSP violation (inline on* handler) in ${htmlPath}`);
}
console.log(`[OK] MV3 CSP check (${htmlFiles.length} HTML files)`);

// 4. EPUB container media-type check
const epubBuilderPath = path.join('src', 'core', 'packaging', 'epub-builder.js');
const epubBuilderJs = fs.readFileSync(epubBuilderPath, 'utf8');
if (!epubBuilderJs.includes('application/oebps-package+xml')) {
  fail('src/core/packaging/epub-builder.js must declare media-type="application/oebps-package+xml"');
}
console.log('[OK] EPUB container media-type check');

// 5. Relative markdown links check
const mdFiles = [
  'README.md',
  'README.pt.md',
  'CONTRIBUTING.md',
  'CHANGELOG.md',
  'AGENTS.md',
  'CHROMEWEBSTORE.md',
  '.github/SECURITY.md',
  ...walk('docs').filter((f) => f.endsWith('.md'))
];
for (const md of mdFiles) {
  if (!fs.existsSync(md)) continue;
  const content = fs.readFileSync(md, 'utf8');
  const baseDir = path.dirname(md);
  const rx = /\[[^\]]+\]\(([^)#]+)(?:#[^)]*)?\)/g;
  let m;
  while ((m = rx.exec(content)) !== null) {
    const link = m[1];
    if (/^(https?:|mailto:)/i.test(link)) continue;
    const target = path.normalize(path.join(baseDir, link));
    if (!fs.existsSync(target)) {
      fail(`Broken relative link in ${md}: ${link} -> ${target}`);
    }
  }
}
console.log(`[OK] Markdown relative links (${mdFiles.length} files)`);

// 6. i18n and DOM ID consistency check
try {
  const ptSrc = fs.readFileSync(path.join('src', 'workspace', 'locales', 'pt.js'), 'utf8');
  const enSrc = fs.readFileSync(path.join('src', 'workspace', 'locales', 'en.js'), 'utf8');
  const extractKeys = (src) => [...src.matchAll(/^  ([A-Za-z0-9_]+)\s*:/gm)].map((m) => m[1]);
  const ptList = extractKeys(ptSrc);
  const enList = extractKeys(enSrc);
  if (ptList.length === 0 || enList.length === 0) {
    fail('Could not parse pt/en dictionaries in src/workspace/locales/');
  } else {
    const findDupes = (arr) => arr.filter((k, i) => arr.indexOf(k) !== i);
    const ptDupes = findDupes(ptList);
    const enDupes = findDupes(enList);
    if (ptDupes.length) fail(`locales/pt.js duplicate keys: ${ptDupes.join(', ')}`);
    if (enDupes.length) fail(`locales/en.js duplicate keys: ${enDupes.join(', ')}`);
    const ptKeys = new Set(ptList);
    const enKeys = new Set(enList);
    const missingInEn = [...ptKeys].filter((k) => !enKeys.has(k));
    const missingInPt = [...enKeys].filter((k) => !ptKeys.has(k));
    if (missingInEn.length) fail(`locales/en.js missing keys: ${missingInEn.join(', ')}`);
    if (missingInPt.length) fail(`locales/pt.js missing keys: ${missingInPt.join(', ')}`);

    const wsHtml = fs.readFileSync(path.join('src', 'workspace', 'workspace.html'), 'utf8');
    const wsJsFiles = walk(path.join('src', 'workspace')).filter((f) => f.endsWith('.js'));
    const wsJsAll = wsJsFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n');

    for (const m of wsHtml.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) {
      if (!ptKeys.has(m[1])) fail(`workspace.html references missing i18n key: ${m[1]}`);
    }
    for (const m of wsJsAll.matchAll(/\bt\(\s*['"]([A-Za-z0-9_]+)['"]/g)) {
      if (!ptKeys.has(m[1])) fail(`workspace JS references missing i18n key: ${m[1]}`);
    }

    const htmlIds = new Set([...wsHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
    for (const m of wsJsAll.matchAll(/\$\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      if (!htmlIds.has(m[1])) fail(`workspace JS references missing HTML id: #${m[1]}`);
    }
    console.log(`[OK] i18n (${ptKeys.size} keys) and workspace DOM IDs verified`);
  }
} catch (err) {
  fail(`Consistency check error: ${err.message}`);
}

// 7. Formatting & hygiene lint across src/, tests/, scripts/, website/
const lintableExts = new Set(['.js', '.mjs', '.html', '.css', '.json']);
const textFiles = [
  'manifest.json',
  'package.json',
  ...(fs.existsSync('biome.json') ? ['biome.json'] : []),
  ...walk('_locales'),
  ...walk('src'),
  ...walk('tests').filter((f) => !f.includes(`${path.sep}fixtures${path.sep}`)),
  ...walk('scripts'),
  ...walk('website')
].filter((f) => lintableExts.has(path.extname(f)));

for (const file of textFiles) {
  const raw = fs.readFileSync(file, 'utf8');
  let next = raw;

  if (next.charCodeAt(0) === 0xfeff) {
    if (fixMode) next = next.slice(1);
    else fail(`UTF-8 BOM found in ${file}`);
  }
  if (next.includes('\r\n')) {
    if (fixMode) next = next.replace(/\r\n/g, '\n');
    else fail(`CRLF line endings found in ${file} (expected LF)`);
  }
  if (/[ \t]+$/m.test(next)) {
    if (fixMode) next = next.replace(/[ \t]+$/gm, '');
    else fail(`Trailing whitespace found in ${file}`);
  }
  if (fixMode && next !== raw) {
    fs.writeFileSync(file, next, 'utf8');
    fixedFiles.push(file);
  }

  if (file.startsWith(`src${path.sep}`) && (file.endsWith('.js') || file.endsWith('.mjs'))) {
    if (/\bdebugger\b/.test(next)) fail(`Leftover debugger statement in ${file}`);
    if (/\bconsole\.log\s*\(/.test(next)) fail(`Leftover console.log() in ${file}`);
  }
}

console.log(`[OK] Formatting & hygiene lint (${textFiles.length} files)`);
if (fixedFiles.length > 0) {
  console.log(`Fixed formatting in ${fixedFiles.length} file(s):`, fixedFiles.join(', '));
}

// 8. Official website & SEO static synchronization and verification
if (fs.existsSync(path.join('scripts', 'sync-website.mjs'))) {
  try {
    const syncArgs = [path.join('scripts', 'sync-website.mjs'), ...(fixMode ? [] : ['--check'])];
    execFileSync(process.execPath, syncArgs, {
      encoding: 'utf8',
      stdio: 'pipe'
    });
  } catch (err) {
    fail(err.stderr?.toString().trim() || err.stdout?.toString().trim() || err.message);
  }
}
if (fs.existsSync(path.join('scripts', 'verify-website.mjs'))) {
  try {
    const out = execFileSync(process.execPath, [path.join('scripts', 'verify-website.mjs')], {
      encoding: 'utf8',
      stdio: 'pipe'
    });
    if (out.trim()) console.log(out.trim());
  } catch (err) {
    fail(err.stderr?.toString().trim() || err.stdout?.toString().trim() || err.message);
  }
}

if (errors.length > 0) {
  console.error('\nValidation failed:');
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}
console.log('\nAll checks passed.');
