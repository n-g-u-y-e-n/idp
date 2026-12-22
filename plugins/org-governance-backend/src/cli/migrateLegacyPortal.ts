import knex from 'knex';
import { GovernanceCipher } from '../crypto';
import { LegacyPortalMigrator } from '../legacyMigration';
import { OrgGovernanceStore } from '../store';

async function main(): Promise<void> {
  const host = process.env.POSTGRES_HOST ?? '127.0.0.1';
  const port = Number(process.env.POSTGRES_PORT ?? 5432);
  const user = process.env.POSTGRES_USER ?? 'postgres';
  const password = process.env.POSTGRES_PASSWORD ?? '';
  const database = process.env.POSTGRES_DB ?? 'backstage';
  const targetSchema =
    process.env.ORG_GOVERNANCE_SCHEMA ?? 'backstage_plugin_org-governance';
  const sourceSchema = process.env.LEGACY_SOURCE_SCHEMA ?? 'public';
  const force = process.argv.includes('--force');

  const encryptionSecret =
    process.env.ORG_GOVERNANCE_ENCRYPTION_KEY ??
    process.env.BACKEND_SECRET ??
    'idp-org-governance-default-dev-key';
  const legacyEncryptionKey = process.env.LEGACY_PORTAL_ENCRYPTION_KEY;

  const sourceDb = knex({
    client: 'pg',
    connection: { host, port, user, password, database },
  });

  await sourceDb.raw(`CREATE SCHEMA IF NOT EXISTS ??`, [targetSchema]);

  const targetDb = knex({
    client: 'pg',
    connection: { host, port, user, password, database },
    searchPath: [targetSchema],
  });

  try {
    const cipher = new GovernanceCipher(encryptionSecret);
    const store = new OrgGovernanceStore(targetDb, cipher);
    const migrator = new LegacyPortalMigrator({
      sourceDb,
      sourceSchema,
      store,
      legacyEncryptionKey,
      force,
      logger: {
        info: (msg, meta) =>
          process.stdout.write(`${msg} ${meta ? JSON.stringify(meta) : ''}\n`),
        warn: (msg, meta) =>
          process.stderr.write(`${msg} ${meta ? JSON.stringify(meta) : ''}\n`),
      },
    });

    const summary = await migrator.run();
    process.stdout.write(
      `Migration ${summary.status} (runId=${summary.runId}, checksum=${summary.checksum})\n`,
    );
    process.stdout.write(`${JSON.stringify(summary.tableCounts, null, 2)}\n`);
  } finally {
    await Promise.all([sourceDb.destroy(), targetDb.destroy()]);
  }
}

if (require.main === module) {
  main().catch(err => {
    process.stderr.write(
      `Legacy portal migration failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`,
    );
    process.exitCode = 1;
  });
}
