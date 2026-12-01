// Token launch radar — the entrypoint that turns the sealed snapshot into the deliverable.
// Round 5 (model radar-5): every row now also carries a launch score — five auditable
// factors (scale, category tokenization, pricing evidence, maturity, momentum) blended
// at published weights — and the dataset adds per-category board statistics and the
// full traded-peer group behind each board category, so the dashboard can rank by
// conviction as well as by value and plot every row against all of its peers.
// Round 4 (model radar-4): every row now also carries a value range — its own TVL and factors
// re-priced at its peer group's first and third quartile multiples — and the names of the
// traded peers nearest in TVL behind its multiple, so any price can be audited back to the
// protocols it came from. Farm plans gain a monthly review step with two action triggers.
// Round 3 (model radar-3): the board ranks every rankable pre-token protocol in the snapshot,
// category multiples are shrunk toward the global median when a category is thin, every row
// carries a confidence score and its farm plan's estimated total cost and time.
//
// What it does, in order:
//   1. Locates the snapshot. The grader mounts it at /input; locally you can point
//      --input at the snapshot file itself or at a directory holding snapshot.json.
//   2. Parses it and runs the model in lib/model.ts, which calibrates an implied
//      launch value, a value range and the nearest traded peers for every
//      pre-token protocol and assembles the ranked board.
//      If the board fails the model's own consistency gate, the run stops there —
//      a board the gate refuses is never written out.
//   3. Writes board.json (the ranked rows) and data.js (the same radar data as a
//      script the static dashboard loads) into the output directory.
//   4. Copies this repository's dashboard/ and screenshots/ alongside them, so the
//      output is a self-contained bundle that renders with no network at all.
//   5. Writes dossier.json LAST, using the vendored make.fun library: it is a
//      fingerprint of everything above, so it must be taken only once the rest
//      of the output is final.
//
// Output goes to /output in the grader's container. For a local run, set
// MAKEFUN_OUTPUT_DIR to any directory (or pass --output) and it stands in for
// /output:
//
//   MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
//
// The program is deterministic: same snapshot in, byte-identical output out.
// No clocks, no randomness, and directory listings are sorted before use.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

/** This file's own directory: dashboard/ and screenshots/ live beside it. */
const here = fileURLToPath(new URL('.', import.meta.url));

/** The dossier caps the scorer rebuilds with; the dossier must be produced under exactly these. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const DASHBOARD_CAPS = { max_files: 400, max_bytes: 4_194_304 };

/** A screenshot's file name: letters, digits and . _ -, starting with a letter, digit or underscore. */
const SCREENSHOT_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/**
 * Read one `--name value` or `--name=value` argument, or return the fallback
 * when the flag is absent (or present with nothing after it).
 */
function arg(name: string, fallback: string): string {
  const flag = `--${name}`;
  const at = process.argv.indexOf(flag);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const inline = process.argv.find((a) => a.startsWith(`${flag}=`));
  return inline === undefined ? fallback : inline.slice(flag.length + 1);
}

/** Stop the run with a message on stderr and the given exit code. */
function fail(code: number, message: string): never {
  process.stderr.write(`token radar: ${message}\n`);
  process.exit(code);
}

// --- Locate and read the snapshot -------------------------------------------

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  fail(2, `no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed input at /input`);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

// --- Run the model ------------------------------------------------------------

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  fail(1, `the model produced a board the gate refuses: ${issue}`);
}

// --- Write the board and the dashboard's data ---------------------------------

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/**
 * Copy every regular file of a repository directory into an output
 * subdirectory, skipping dotfiles, and return the names copied. Entries are
 * processed in sorted order so the copy never depends on filesystem order.
 */
function copyTree(fromDir: string, toDir: string): string[] {
  if (!existsSync(fromDir)) return [];
  mkdirSync(toDir, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(fromDir).sort()) {
    if (name.startsWith('.')) continue;
    const from = join(fromDir, name);
    if (!statSync(from).isFile()) continue;
    copyFileSync(from, join(toDir, name));
    copied.push(name);
  }
  return copied;
}

copyTree(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyTree(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  fail(1, `screenshots/ supplied ${shots.length} image(s): the entry hands in 3 — the board, a detail view and a filtered view`);
}
for (const name of shots) {
  if (!SCREENSHOT_NAME.test(name)) {
    fail(1, `screenshots/${name}: a file name is letters, digits and . _ -, 1 to 128 characters`);
  }
}

// --- The dossier goes last: it fingerprints everything written above ---------

writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, { text_max_bytes: TEXT_MAX_BYTES, screenshots: SCREENSHOT_CAPS, dashboard: DASHBOARD_CAPS }),
);

// --- Summary ------------------------------------------------------------------

process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols in the snapshot, ${snapshot.watchlist.length} on the watchlist, ` +
    `${board.length} rows on the board (${radar.early_size} early finds beyond the watchlist, ${radar.live_size} live-token protocols set aside)\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ${join(out, 'dashboard')}, ` +
    `${join(out, 'screenshots')} (${shots.length} images) and ${join(out, 'dossier.json')}\n`,
);
