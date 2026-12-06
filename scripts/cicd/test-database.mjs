import {pathToFileURL} from 'node:url';
import {loadConfig} from './cloudflare-api.mjs';

// The one Turso database tests may use (#24): the release candidate's. The
// production database is never used by tests, so every live test script takes
// its host from here and refuses any other.
//   reset   drops every object in the release candidate database (#24: reset on
//           each release-candidate run, before the deploy applies the schema)
//   url     prints the release candidate database URL (not a secret)

export function testDatabaseHost(config = loadConfig()) {
  const rc = new URL(config.stages.rc.database).hostname;
  const production = new URL(config.stages.production.database).hostname;
  if (!rc || rc === production) throw Error('the release candidate database must differ from production');
  return rc;
}

// Objects to drop, children first. SQLite and provider internals are left alone.
export function dropStatements(objects) {
  const order = {trigger: 0, view: 1, index: 2, table: 3};
  const quote = name => '"' + name.replaceAll('"', '""') + '"';
  return objects
    .filter(o => o.type in order && !/^(sqlite_|_litestream|libsql_|_cf_|__turso_internal_)/.test(o.name))
    .filter(o => !(o.type === 'index' && o.auto))
    .sort((a, b) => order[a.type] - order[b.type] || a.name.localeCompare(b.name))
    .map(o => `DROP ${o.type.toUpperCase()} IF EXISTS ${quote(o.name)}`);
}

async function reset() {
  const config = loadConfig();
  const host = testDatabaseHost(config);
  const url = 'https://' + host; // the SDK takes an HTTPS origin
  const authToken = process.env.TURSO_AUTH_TOKEN;
  if (!authToken) throw Error('TURSO_AUTH_TOKEN is required');
  const {Session} = await import('@tursodatabase/serverless');
  const session = new Session({url, authToken, defaultQueryTimeout: 15000});
  const list = async () => (await session.execute(
    "SELECT type, name, sql IS NULL AS auto FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%'", [])).rows
    .map(row => ({type: row.type ?? row[0], name: row.name ?? row[1], auto: Boolean(row.auto ?? row[2])}));
  try {
    const statements = dropStatements(await list());
    if (statements.length) await session.sequence(['PRAGMA foreign_keys=OFF', ...statements].join(';\n'));
    const left = dropStatements(await list());
    if (left.length) throw Error(`${left.length} object(s) left after the reset`);
    console.log(`Reset ${host}: dropped ${statements.length} object(s); the database is empty`);
  } finally { await session.close(); }
}

async function main([command]) {
  if (command === 'reset') return reset();
  if (command === 'url') return console.log(loadConfig().stages.rc.database);
  throw Error('usage: test-database.mjs reset | url');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).then(() => process.exit(0), error => {
    console.error(`::error::${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
