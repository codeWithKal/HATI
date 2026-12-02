require('@next/env').loadEnvConfig(process.cwd());
const { MongoClient } = require('mongodb');
const bcrypt = require('bcryptjs');
const { ensureIndexes } = require('./indexes');

async function nextId(db, name) {
  const result = await db.collection('counters').findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  );
  return result.seq;
}

async function seed() {
  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
  const databaseName = process.env.MONGODB_DB || 'hati_db';
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    const db = client.db(databaseName);
    await ensureIndexes(db);
    console.log(`MongoDB indexes ensured on ${databaseName}.`);

    const { ADMIN_SEED_EMAIL: email, ADMIN_SEED_NAME: name, ADMIN_SEED_PASSWORD: password } = process.env;
    if (!email && !name && !password) {
      console.log('No admin bootstrap credentials supplied; existing database users and content were left unchanged.');
      return;
    }
    if (!email || !name || !password || password.length < 12) {
      throw new Error('Set ADMIN_SEED_EMAIL, ADMIN_SEED_NAME, and ADMIN_SEED_PASSWORD (at least 12 characters).');
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await db.collection('users').findOne({ email: normalizedEmail });
    if (existing) {
      console.log('Admin bootstrap checked. Existing accounts were not overwritten.');
      return;
    }
    const now = new Date();
    await db.collection('users').insertOne({
      _id: await nextId(db, 'users'),
      email: normalizedEmail,
      name: String(name).trim(),
      password_hash: await bcrypt.hash(password, 12),
      role: 'super_admin',
      profile_image: null,
      is_active: true,
      permissions: [],
      auth_version: 1,
      last_login: null,
      created_at: now,
      updated_at: now,
    });
    console.log('Admin bootstrap account created.');
  } finally {
    await client.close();
  }
}

seed().catch((error) => {
  console.error('Admin bootstrap failed:', error.message);
  process.exitCode = 1;
});
