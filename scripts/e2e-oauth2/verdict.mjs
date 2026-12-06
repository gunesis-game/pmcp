import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

// The checks each e2e-oauth2 mode must show in its evidence note (#24: every
// check observed). The normal run covers the Gmail claim, the MCP calls, S1 and
// S3–S5; the S2 drill covers the Gmail claim and S2 (operator decision
// 2026-12-06: both runs on every release candidate). S6 is the note itself.
const claim = 'Gmail email claim (Access application token): gmail-email-claim';
export const required = {
  normal:['outcome: pass', claim, 'MCP calls (tools/list, tools/call search_guide): mcp-calls-passed',
    'S1: observed', 'S3: observed', 'S4: observed', 'S5: observed', 'S6: recorded'],
  's2-drill':[claim, 'drill: ambiguous-issuance (exchanged grant discarded unused)',
    'S2: observed (induced by the drill)', 'S6: recorded'],
};

export function missing(mode, note) {
  if (!Object.hasOwn(required, mode)) throw Error(`unknown mode: ${mode}`);
  const lines = new Set(String(note).replace(/\r\n/g, '\n').split('\n'));
  return required[mode].filter(line => !lines.has(line));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, file] = process.argv.slice(2);
  try {
    const absent = missing(mode, readFileSync(file, 'utf8'));
    if (absent.length) {
      for (const line of absent) console.error(`::error::not observed: ${line}`);
      process.exit(1);
    }
    console.log(`Every ${mode} check observed.`);
  } catch (error) {
    console.error(`::error::${error.message}`);
    process.exit(1);
  }
}
