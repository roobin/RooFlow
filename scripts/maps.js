// A map per project: <notebook>/<mapsDir>/<project>.md, at most about 40 lines. The verified commit at the top, a pointer to
// the project's own CLAUDE.md for build, test and run, topic -> path, and traps. A scout (a cheap subagent) reads the map
// before it looks in the code, so a lookup costs little. Agents write the maps; the first run in a project without one builds
// it from templates/map.md. mapsDir is "maps" by default (rooflow.json "mapsDir", e.g. a notebook that already has "kartor").
//
//   node scripts/maps.js path <project>    the map's path (whether or not it exists)
//   node scripts/maps.js missing           the projects in state now or next that have no map, one per line
'use strict';

const fs = require('fs');
const path = require('path');
const { requireRoot, loadConfig } = require('./root');
const fmt = require('./format');
const register = require('./register');

function mapsFolder(root, config = loadConfig(root).config) {
  return path.resolve(root, config.mapsDir || 'maps');
}

// The map of a project, found without regard to case ("Alpha.md" or "alpha.md").
function mapFile(root, project, config = loadConfig(root).config) {
  const dir = mapsFolder(root, config);
  const want = `${String(project).toLowerCase()}.md`;
  try {
    const hit = fs.readdirSync(dir).find((f) => f.toLowerCase() === want);
    if (hit) return path.join(dir, hit);
  } catch { /* no folder yet */ }
  return path.join(dir, want);
}

// The projects in state now or next (not on another machine, not hidden) without a map: [slug].
function missing(root) {
  const config = loadConfig(root).config;
  let text = '';
  try { text = fs.readFileSync(path.join(root, fmt.filnamn(root, 'projektregister')), 'utf8'); } catch { return []; }
  return register.registerRows(text, config.categories)
    .filter((p) => ['nu', 'nästa'].includes(p.lage) && !p.kategori.machine && !p.kategori.hidden)
    .filter((p) => !fs.existsSync(mapFile(root, p.slug, config)))
    .map((p) => p.slug);
}

module.exports = { mapsFolder, mapFile, missing };

if (require.main === module) {
  const [cmd, project] = process.argv.slice(2);
  const root = requireRoot();
  if (cmd === 'path' && project) console.log(mapFile(root, project));
  else if (cmd === 'missing') for (const s of missing(root)) console.log(s);
  else {
    console.error('Usage: maps.js path <project> | missing');
    process.exit(2);
  }
}
