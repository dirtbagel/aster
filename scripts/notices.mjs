// Writes src-tauri/THIRD-PARTY-NOTICES.txt: the licence of everything bundled
// into Aster (Rust crates through cargo-about, the npm packages and fonts the page
// ships, and the PawnIO add-on). Run it before each release:
//   cargo install cargo-about --locked --features cli
//   node scripts/notices.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const out = [];
const rule = '='.repeat(80);

out.push(`Aster third-party notices

Aster is MIT licensed (LICENSE). It includes the software below, each under its
own licence, reproduced here as those licences ask.
`);

// The page: runtime npm packages and what they pull in
const seen = new Set();
function walk(name) {
  if (seen.has(name)) return;
  seen.add(name);
  const dir = join(root, 'node_modules', name);
  const j = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const lic = readdirSync(dir).find((f) => /^(licen[cs]e|copying)/i.test(f));
  out.push(`${rule}\n${name} ${j.version} (${j.license ?? 'see licence'})\n${j.homepage ?? ''}\n${'-'.repeat(80)}\n${lic ? readFileSync(join(dir, lic), 'utf8').trim() : 'No licence file in the package.'}\n`);
  for (const d of Object.keys(j.dependencies ?? {})) walk(d);
}
for (const d of Object.keys(pkg.dependencies ?? {})) walk(d);

// The PC sensors add-on
out.push(`${rule}
PawnIO (https://pawnio.eu)
--------------------------------------------------------------------------------
The installer offers PawnIO_setup.exe 2.2.0, redistributed unmodified as its
author allows. PawnIO itself is installed and updated by its own setup.

Aster includes the IntelMSR and AMDFamily17 modules from PawnIO.Modules
release 0.2.11, unmodified, under the GNU Lesser General Public License 2.1.
Their source is at https://github.com/namazso/PawnIO.Modules (release 0.2.11),
and the licence is in pawnio/COPYING.modules beside Aster.
`);

// The app: Rust crates
const rust = execFileSync('cargo', ['about', 'generate', '-c', 'about.toml', 'about.hbs'], { cwd: join(root, 'src-tauri'), encoding: 'utf8', maxBuffer: 64 << 20 });
out.push(`${rule}\nRust crates in Aster.exe\n${rule}\n${rust.trim()}\n`);

writeFileSync(join(root, 'src-tauri', 'THIRD-PARTY-NOTICES.txt'), out.join('\n').replace(/\r\n/g, '\n'));
console.log('wrote src-tauri/THIRD-PARTY-NOTICES.txt');
