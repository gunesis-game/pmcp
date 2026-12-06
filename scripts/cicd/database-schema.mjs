import {loadConfig} from './cloudflare-api.mjs';
import {KnowledgeSchema} from '../../src/storage/KnowledgeSchema.ts';
import {TursoKnowledgeDatabase} from '../../src/storage/TursoKnowledgeDatabase.ts';
import {TursoSessionClient} from '../../src/storage/TursoSessionClient.ts';

// Applies the bundled knowledge schema to one stage's Turso database (#24 deploy):
// an empty database is initialized; an existing one must match the bundled
// schema exactly, or the deploy stops. Never prints credentials or data.
// With verify (rollback) it only compares, in a read transaction, and never
// initializes.
//   node scripts/cicd/database-schema.mjs <stage> [verify]
const stage = process.argv[2];
const verify = process.argv[3] === 'verify';
try {
  const settings = loadConfig().stages[stage];
  if (!settings) throw Error(`unknown stage: ${stage}`);
  const authToken = process.env.TURSO_AUTH_TOKEN, readOnlyAuthToken = process.env.TURSO_READ_ONLY_AUTH_TOKEN;
  if (!authToken || !readOnlyAuthToken) throw Error('TURSO_AUTH_TOKEN and TURSO_READ_ONLY_AUTH_TOKEN are required');
  const database = new TursoKnowledgeDatabase(new TursoSessionClient({url: settings.database, authToken, readOnlyAuthToken}, 15000));
  if (process.argv.length > 3 && !verify) throw Error('usage: database-schema.mjs <stage> [verify]');
  const schema = new KnowledgeSchema();
  await (verify ? schema.verifyExisting(database, AbortSignal.timeout(60000)) : schema.initialize(database, AbortSignal.timeout(60000)));
  console.log(`Schema ok for ${stage} (${new URL(settings.database).hostname})`);
  process.exit(0); // do not wait for idle provider connections
} catch (error) {
  console.error(`::error::schema for ${stage} failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  if (error instanceof Error && /credential/i.test(error.message)) {
    // Claim names only, never their values, so a credential mismatch can be diagnosed.
    for (const name of ['TURSO_AUTH_TOKEN', 'TURSO_READ_ONLY_AUTH_TOKEN']) {
      let names = 'not a JWT';
      try { names = Object.keys(JSON.parse(Buffer.from(String(process.env[name]).split('.')[1], 'base64url').toString('utf8'))).sort().join(', '); } catch {}
      console.error(`${name} claim names: ${names}`);
    }
  }
  process.exit(1);
}
