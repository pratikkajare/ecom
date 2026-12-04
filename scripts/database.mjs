import { readdir, readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, resolve } from 'node:path';

const directory = process.cwd();
const service = basename(directory);
const schemas = new Map([
  ['catalog-service', 'catalog'],
  ['inventory-service', 'inventory'],
  ['order-service', 'orders'],
  ['payment-service', 'payments'],
  ['identity-service', 'identity'],
  ['notification-service', 'notifications'],
]);
const schema = schemas.get(service);
const action = process.argv[2];
const databasePrefix = service.replace(/-service$/, '').toUpperCase();

async function run() {
  if (!schema || !['migrate', 'seed', 'promote'].includes(action) || (action === 'promote' && schema !== 'identity')) {
    throw new Error('Run a database script from the owning service package');
  }

  const override = `${databasePrefix}_DATABASE_URL`;
  const connectionString = process.env[override] || process.env.DATABASE_URL;
  const url = URL.parse(connectionString || '');
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol)) {
    throw new Error(`Set a valid PostgreSQL URL in DATABASE_URL or ${override}`);
  }

  const require = createRequire(resolve(directory, 'package.json'));
  const { Client } = require('pg');
  const client = new Client({ connectionString, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`ecom:${schema}:database`]);
      if (action === 'migrate') {
        await migrate(client);
      } else if (action === 'seed') {
        await client.query(await readFile(resolve(directory, 'db/seed.sql'), 'utf8'));
      } else {
        const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
        if (!email) throw new Error('Set ADMIN_EMAIL to an existing account');
        const { rowCount } = await client.query("UPDATE identity.users SET role = 'admin' WHERE email = $1", [email]);
        if (!rowCount) throw new Error('Register the admin account before promoting it');
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    }
    console.log(`${service}: ${action} complete`);
  } finally {
    await client.end();
  }
}

async function migrate(client) {
  await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
  await client.query(`
    CREATE TABLE IF NOT EXISTS ${schema}.migrations (
      name text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  const { rows } = await client.query(`SELECT name FROM ${schema}.migrations`);
  const applied = new Set(rows.map(({ name }) => name));
  const directoryPath = resolve(directory, 'db/migrations');
  const files = (await readdir(directoryPath)).filter((name) => /^\d+_.+\.sql$/.test(name)).sort();
  for (const name of files) {
    if (applied.has(name)) continue;
    await client.query(await readFile(resolve(directoryPath, name), 'utf8'));
    await client.query(`INSERT INTO ${schema}.migrations (name) VALUES ($1)`, [name]);
  }
}

run().catch((error) => {
  if (typeof error.code === 'string') {
    console.error(`${service}: ${action} failed (${error.code}). Check database connectivity and schema permissions.`);
  } else {
    console.error(`${service}: ${error.message}`);
  }
  process.exitCode = 1;
});
