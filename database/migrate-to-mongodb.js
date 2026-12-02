#!/usr/bin/env node
/**
 * One-time MySQL (MariaDB) -> MongoDB migration for HATI.
 *
 * Usage:
 *   npm run db:migrate-mongo
 *   npm run db:migrate-mongo -- --drop          # wipe target collections first
 *   npm run db:migrate-mongo -- --drop --yes    # required confirmation for --drop
 *
 * Source connection: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
 * Target connection: MONGODB_URI, MONGODB_DB
 *
 * The target model keeps the numeric MySQL ids as `_id` values, embeds the
 * child tables (product images, career requirements, application documents,
 * status history and notes) and converts DATE columns to UTC midnight.
 */
require('@next/env').loadEnvConfig(process.cwd());
const mysql = require('mysql2/promise');
const { MongoClient } = require('mongodb');
const { ensureIndexes } = require('./indexes');

const args = process.argv.slice(2);
const hasFlag = (name) => args.includes(name);

const drop = hasFlag('--drop');
if (drop && !hasFlag('--yes')) {
  console.error('Refusing to drop target collections without --yes.');
  process.exit(1);
}

const SOURCE_TABLES = [
  'users', 'admin_audit_log', 'products', 'product_images', 'services', 'projects',
  'careers', 'career_requirements', 'job_applications', 'application_documents',
  'application_status_history', 'application_notes', 'certifications', 'gallery',
  'contacts', 'business_hours', 'staff', 'tenders', 'content_features', 'news',
  'schema_migrations',
];

const TARGET_COLLECTIONS = [
  'users', 'admin_audit_log', 'products', 'services', 'projects', 'careers',
  'job_applications', 'certifications', 'gallery', 'contacts', 'business_hours',
  'staff', 'tenders', 'content_features', 'news', 'schema_migrations', 'counters',
];

const BOOLEAN_COLUMNS = {
  users: ['is_active'],
  products: [],
  services: ['is_active'],
  projects: ['is_active'],
  careers: ['is_active'],
  certifications: [],
  gallery: [],
  contacts: ['is_active'],
  business_hours: ['is_open'],
  staff: ['is_active'],
  tenders: ['is_active'],
  news: ['is_active', 'featured'],
};

const NUMBER_COLUMNS = {
  products: ['price_etb', 'stock_m3', 'sort_order'],
  product_images: ['sort_order'],
  certifications: ['year', 'sort_order'],
  gallery: ['sort_order'],
  contacts: ['sort_order'],
  business_hours: ['sort_order'],
  staff: ['sort_order'],
  tenders: ['budget'],
  content_features: ['id', 'sort_order'],
  career_requirements: ['sort_order'],
  careers: ['vacancies'],
  job_applications: ['experience_years', 'career_id', 'assigned_reviewer_id'],
  application_documents: ['file_size', 'application_id'],
  application_status_history: ['application_id', 'actor_user_id'],
  application_notes: ['application_id', 'author_user_id'],
  users: ['auth_version'],
  admin_audit_log: ['actor_user_id', 'target_user_id'],
};

const JSON_COLUMNS = {
  users: ['permissions'],
  admin_audit_log: ['details'],
};

const DATE_COLUMNS = {
  projects: ['start_date', 'end_date'],
  careers: ['posted', 'application_deadline'],
  tenders: ['deadline'],
  news: ['date'],
};

function parseJson(value) {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return value;
  try { return JSON.parse(value); } catch { return value; }
}

function toUtcDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value;
  const text = /^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00.000Z` : String(value);
  const parsed = new Date(text);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
}

function transformRow(table, row, { keepId = true } = {}) {
  const doc = {};
  for (const [key, value] of Object.entries(row)) {
    if (keepId && key === 'id') continue;
    doc[key] = value;
  }
  if (keepId) doc._id = Number(row.id);
  for (const column of BOOLEAN_COLUMNS[table] || []) {
    if (column in doc) doc[column] = doc[column] === null || doc[column] === undefined ? null : Boolean(doc[column]);
  }
  for (const column of NUMBER_COLUMNS[table] || []) {
    if (column in doc) doc[column] = doc[column] === null || doc[column] === undefined ? null : Number(doc[column]);
  }
  for (const column of JSON_COLUMNS[table] || []) {
    if (column in doc) doc[column] = parseJson(doc[column]);
  }
  for (const column of DATE_COLUMNS[table] || []) {
    if (column in doc) doc[column] = toUtcDate(doc[column]);
  }
  return doc;
}

function groupBy(rows, key) {
  const map = new Map();
  for (const row of rows) {
    const group = map.get(row[key]) || [];
    group.push(row);
    map.set(row[key], group);
  }
  return map;
}

function byOrder(a, b) {
  return Number(a.sort_order || 0) - Number(b.sort_order || 0) || Number(a.id || 0) - Number(b.id || 0);
}

function byId(a, b) {
  return Number(a.id || 0) - Number(b.id || 0);
}

async function tableExists(connection, table) {
  const [rows] = await connection.execute(
    'SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ? LIMIT 1',
    [table],
  );
  return rows.length > 0;
}

async function readTable(connection, table, warnings) {
  if (!(await tableExists(connection, table))) {
    warnings.push(`Source table "${table}" does not exist; skipped.`);
    return null;
  }
  const [rows] = await connection.execute(`SELECT * FROM \`${table}\``);
  return rows;
}

async function writeCollection(db, name, docs) {
  const collection = db.collection(name);
  if (!docs.length) return 0;
  const operations = docs.map((doc) => ({
    replaceOne: { filter: { _id: doc._id }, replacement: doc, upsert: true },
  }));
  const result = await collection.bulkWrite(operations, { ordered: false });
  return result.upsertedCount + result.modifiedCount + result.matchedCount;
}

async function setCounter(db, name, value) {
  // Never move an existing counter backwards: app-created documents may have
  // ids above the current MySQL maximum.
  const top = await db.collection(name).find({}, { projection: { _id: 1 } }).sort({ _id: -1 }).limit(1).toArray();
  const targetMax = top[0] && typeof top[0]._id === 'number' ? top[0]._id : 0;
  await db.collection('counters').updateOne(
    { _id: name },
    { $max: { seq: Math.max(0, Number(value) || 0, targetMax) } },
    { upsert: true },
  );
}

function maxId(rows) {
  return rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0);
}

async function migrate() {
  const warnings = [];
  const counts = {};
  const source = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'hati_db',
    dateStrings: ['DATE'],
  });
  const mongo = new MongoClient(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017', {
    serverSelectionTimeoutMS: 15000,
  });

  try {
    await mongo.connect();
    const db = mongo.db(process.env.MONGODB_DB || 'hati_db');

    if (drop) {
      console.log('Dropping target collections (--drop)...');
      const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name));
      for (const name of TARGET_COLLECTIONS) {
        if (existing.has(name)) await db.collection(name).drop();
      }
    }

    console.log('Reading MySQL source...');
    const data = {};
    for (const table of SOURCE_TABLES) {
      data[table] = await readTable(source, table, warnings);
      const label = data[table] === null ? 'missing' : `${data[table].length} rows`;
      console.log(`  ${table}: ${label}`);
    }

    const get = (table) => data[table] || [];
    const now = new Date();

    const imagesByProduct = groupBy(get('product_images'), 'product_id');
    const products = get('products').map((row) => {
      const doc = transformRow('products', row);
      doc.images = (imagesByProduct.get(doc._id) || [])
        .sort(byOrder)
        .map((image) => ({
          id: Number(image.id),
          image_url: image.image_url,
          sort_order: Number(image.sort_order || 0),
        }));
      return doc;
    });

    const requirementsByCareer = groupBy(get('career_requirements'), 'career_id');
    const careers = get('careers').map((row) => {
      const doc = transformRow('careers', row);
      doc.requirements = (requirementsByCareer.get(doc._id) || [])
        .sort(byOrder)
        .map((requirement) => ({
          id: Number(requirement.id),
          requirement_en: requirement.requirement_en,
          requirement_am: requirement.requirement_am,
          requirement_om: requirement.requirement_om,
          sort_order: Number(requirement.sort_order || 0),
        }));
      return doc;
    });

    const documentsByApplication = groupBy(get('application_documents'), 'application_id');
    const historyByApplication = groupBy(get('application_status_history'), 'application_id');
    const notesByApplication = groupBy(get('application_notes'), 'application_id');
    const applications = get('job_applications').map((row) => {
      const doc = transformRow('job_applications', row);
      doc.documents = (documentsByApplication.get(doc._id) || []).sort(byId).map((entry) => ({
        id: Number(entry.id),
        document_type: entry.document_type,
        original_name: entry.original_name,
        storage_name: entry.storage_name,
        mime_type: entry.mime_type,
        file_size: Number(entry.file_size || 0),
        created_at: entry.created_at,
      }));
      doc.status_history = (historyByApplication.get(doc._id) || []).sort(byOrder).map((entry) => ({
        id: Number(entry.id),
        previous_status: entry.previous_status,
        new_status: entry.new_status,
        actor_user_id: entry.actor_user_id === null ? null : Number(entry.actor_user_id),
        actor_name: entry.actor_name,
        note: entry.note,
        created_at: entry.created_at,
      }));
      doc.notes = (notesByApplication.get(doc._id) || []).sort(byId).map((entry) => ({
        id: Number(entry.id),
        author_user_id: entry.author_user_id === null ? null : Number(entry.author_user_id),
        author_name: entry.author_name,
        body: entry.body,
        created_at: entry.created_at,
        updated_at: entry.updated_at,
      }));
      return doc;
    });

    const contentFeatures = get('content_features').map((row) => {
      const doc = transformRow('content_features', row, { keepId: false });
      doc._id = `${row.section}:${row.id}`;
      return doc;
    });

    const schemaMigrations = get('schema_migrations').map((row) => ({
      _id: row.version,
      applied_at: row.applied_at,
    }));

    const collections = {
      users: get('users').map((row) => transformRow('users', row)),
      admin_audit_log: get('admin_audit_log').map((row) => transformRow('admin_audit_log', row)),
      products,
      services: get('services').map((row) => transformRow('services', row)),
      projects: get('projects').map((row) => transformRow('projects', row)),
      careers,
      job_applications: applications,
      certifications: get('certifications').map((row) => transformRow('certifications', row)),
      gallery: get('gallery').map((row) => transformRow('gallery', row)),
      contacts: get('contacts').map((row) => transformRow('contacts', row)),
      business_hours: get('business_hours').map((row) => transformRow('business_hours', row)),
      staff: get('staff').map((row) => transformRow('staff', row)),
      tenders: get('tenders').map((row) => transformRow('tenders', row)),
      content_features: contentFeatures,
      news: get('news').map((row) => transformRow('news', row)),
      schema_migrations: schemaMigrations,
    };

    console.log('Writing MongoDB collections...');
    for (const [name, docs] of Object.entries(collections)) {
      counts[name] = await writeCollection(db, name, docs);
      console.log(`  ${name}: ${docs.length} documents`);
    }

    // Keep the id allocator ahead of every migrated table.
    await setCounter(db, 'users', maxId(get('users')));
    await setCounter(db, 'admin_audit_log', maxId(get('admin_audit_log')));
    await setCounter(db, 'products', maxId(get('products')));
    await setCounter(db, 'product_images', maxId(get('product_images')));
    await setCounter(db, 'services', maxId(get('services')));
    await setCounter(db, 'projects', maxId(get('projects')));
    await setCounter(db, 'careers', maxId(get('careers')));
    await setCounter(db, 'career_requirements', maxId(get('career_requirements')));
    await setCounter(db, 'job_applications', maxId(get('job_applications')));
    await setCounter(db, 'application_documents', maxId(get('application_documents')));
    await setCounter(db, 'application_status_history', maxId(get('application_status_history')));
    await setCounter(db, 'application_notes', maxId(get('application_notes')));
    await setCounter(db, 'gallery', maxId(get('gallery')));
    await setCounter(db, 'contacts', maxId(get('contacts')));
    await setCounter(db, 'staff', maxId(get('staff')));
    await setCounter(db, 'tenders', maxId(get('tenders')));
    await setCounter(db, 'news', maxId(get('news')));

    await ensureIndexes(db);
    console.log('Indexes created.');

    console.log('Verifying migration...');
    const checks = [];
    const expect = (label, actual, expected) => {
      checks.push({ label, actual, expected, ok: actual === expected });
    };
    const idsOf = (table) => get(table).map((row) => Number(row.id));
    const expectSourcePresent = async (label, collectionName, table) => {
      const ids = idsOf(table);
      const present = ids.length ? await db.collection(collectionName).countDocuments({ _id: { $in: ids } }) : 0;
      expect(label, present, ids.length);
    };
    await expectSourcePresent('users', 'users', 'users');
    await expectSourcePresent('products', 'products', 'products');
    await expectSourcePresent('services', 'services', 'services');
    await expectSourcePresent('projects', 'projects', 'projects');
    await expectSourcePresent('careers', 'careers', 'careers');
    await expectSourcePresent('job applications', 'job_applications', 'job_applications');
    await expectSourcePresent('gallery', 'gallery', 'gallery');
    await expectSourcePresent('news', 'news', 'news');

    if (data.product_images) {
      const embedded = await db.collection('products').aggregate([
        { $match: { _id: { $in: idsOf('products') } } },
        { $project: { total: { $size: { $ifNull: ['$images', []] } } } },
        { $group: { _id: null, total: { $sum: '$total' } } },
      ]).toArray();
      expect('product images', embedded[0]?.total || 0, get('product_images').length);
    }
    if (data.career_requirements) {
      const embedded = await db.collection('careers').aggregate([
        { $match: { _id: { $in: idsOf('careers') } } },
        { $project: { total: { $size: { $ifNull: ['$requirements', []] } } } },
        { $group: { _id: null, total: { $sum: '$total' } } },
      ]).toArray();
      expect('career requirements', embedded[0]?.total || 0, get('career_requirements').length);
    }
    for (const [name, field] of [['application_documents', 'documents'], ['application_status_history', 'status_history'], ['application_notes', 'notes']]) {
      if (data[name]) {
        const embedded = await db.collection('job_applications').aggregate([
          { $match: { _id: { $in: idsOf('job_applications') } } },
          { $project: { total: { $size: { $ifNull: [`$${field}`, []] } } } },
          { $group: { _id: null, total: { $sum: '$total' } } },
        ]).toArray();
        expect(name, embedded[0]?.total || 0, get(name).length);
      }
    }

    const careerIds = new Set(get('careers').map((row) => Number(row.id)));
    const orphanApplications = get('job_applications').filter((row) => !careerIds.has(Number(row.career_id)));
    checks.push({ label: 'applications with valid career', actual: orphanApplications.length, expected: 0, ok: orphanApplications.length === 0 });

    const failed = checks.filter((check) => !check.ok);
    for (const check of checks) {
      console.log(`  ${check.ok ? 'OK ' : 'FAIL'} ${check.label}: ${check.actual}${check.ok ? '' : ` (expected ${check.expected})`}`);
    }
    for (const warning of warnings) console.warn(`  WARN ${warning}`);
    if (failed.length) throw new Error(`${failed.length} verification check(s) failed.`);

    console.log(`Migration complete: ${Object.values(counts).reduce((sum, value) => sum + value, 0)} document writes.`);
    console.log(`Target database: ${db.databaseName}`);
  } finally {
    await source.end().catch(() => undefined);
    await mongo.close().catch(() => undefined);
  }
}

migrate().catch((error) => {
  console.error('MySQL -> MongoDB migration failed:', error.message);
  process.exitCode = 1;
});
