import {loadConfig} from './cloudflare-api.mjs';
import {KnowledgeSchema} from '../../src/storage/KnowledgeSchema.ts';
import {TursoKnowledgeDatabase} from '../../src/storage/TursoKnowledgeDatabase.ts';
import {TursoSessionClient} from '../../src/storage/TursoSessionClient.ts';

// Applies the bundled knowledge schema to one stage's Turso database (#24 deploy):
// an empty database is initialized; an existing one must match the bundled
// schema exactly, or the deploy stops. Never prints credentials or data.
//   node scripts/cicd/database-schema.mjs <stage>
const stage = process.argv[2];
try {
  const settings = loadConfig().stages[stage];
  if (!settings) throw Error(`unknown stage: ${stage}`);
  const authToken = process.env.TURSO_AUTH_TOKEN, readOnlyAuthToken = process.env.TURSO_READ_ONLY_AUTH_TOKEN;
  if (!authToken || !readOnlyAuthToken) throw Error('TURSO_AUTH_TOKEN and TURSO_READ_ONLY_AUTH_TOKEN are required');
  const database = new TursoKnowledgeDatabase(new TursoSessionClient({url: settings.database, authToken, readOnlyAuthToken}, 15000));
  await new KnowledgeSchema().initialize(database, AbortSignal.timeout(60000));
  console.log(`Schema ok for ${stage} (${new URL(settings.database).hostname})`);
  process.exit(0); // do not wait for idle provider connections
} catch (error) {
  console.error(`::error::schema for ${stage} failed: ${error instanceof Error ? error.message : 'unknown error'}`);
  process.exit(1);
}
