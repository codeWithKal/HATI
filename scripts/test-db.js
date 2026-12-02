require('@next/env').loadEnvConfig(process.cwd());
const { MongoClient } = require('mongodb');

const EXPECTED_COLLECTIONS = [
  'users', 'admin_audit_log', 'products', 'services', 'projects', 'careers',
  'job_applications', 'certifications', 'gallery', 'contacts', 'business_hours',
  'staff', 'tenders', 'content_features', 'news',
];

async function nextId(db, name) {
  const result = await db.collection('counters').findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  );
  return result.seq;
}

async function testDatabase() {
  const client = new MongoClient(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017', {
    serverSelectionTimeoutMS: 15000,
  });
  try {
    await client.connect();
    const db = client.db(process.env.MONGODB_DB || 'hati_db');
    const existing = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((entry) => entry.name));
    const missing = EXPECTED_COLLECTIONS.filter((name) => !existing.has(name));
    if (missing.length) throw new Error(`Missing expected collections: ${missing.join(', ')}`);
    const obsolete = ['inventory', 'benefits', 'section_stats', 'home_hero', 'home_cta', 'home_learn_more', 'home_why_choose', 'tender_info', 'tender_info_paragraphs'].filter((name) => existing.has(name));
    if (obsolete.length) throw new Error(`Legacy collections remain after migration: ${obsolete.join(', ')}`);

    const products = await db.collection('products').find({}).sort({ sort_order: 1, _id: 1 }).toArray();
    if (products.some((product) => (product.price_etb != null && Number(product.price_etb) < 0) || (product.stock_m3 != null && Number(product.stock_m3) < 0))) {
      throw new Error('Found a negative product price or stock quantity.');
    }
    const productIds = new Set(products.map((product) => Number(product._id)));
    for (const product of products) {
      if (product.price_etb === undefined || product.stock_m3 === undefined) throw new Error('A product is missing its price or stock fields.');
      for (const image of product.images || []) {
        if (!image.image_url) throw new Error('An embedded product image is missing its URL.');
        if (!productIds.has(Number(product._id))) throw new Error('Orphaned product image relationship found.');
      }
    }

    const features = await db.collection('content_features').countDocuments({ section: 'home' });
    if (!features) throw new Error('Home features were not preserved.');

    const userRows = await db.collection('users').find({}).toArray();
    if (userRows.some((row) => !/^\$2[aby]\$/.test(String(row.password_hash)))) throw new Error('A user password is not stored as a bcrypt hash.');
    if (userRows.some((row) => !['super_admin', 'admin', 'editor'].includes(row.role) || Number(row.auth_version) < 1)) throw new Error('User role or session version is invalid.');
    if (!userRows.some((row) => row.role === 'super_admin' && Boolean(row.is_active))) throw new Error('At least one active Super Admin must remain.');

    const tempId = await nextId(db, 'products');
    try {
      await db.collection('products').insertOne({
        _id: tempId, name_en: 'Architecture test', description_en: 'Temporary verification row',
        category: 'test', image: '/test.jpg', price_etb: 12.5, stock_m3: 3.125,
        sort_order: 0, images: [{ id: await nextId(db, 'product_images'), image_url: '/test-1.jpg', sort_order: 0 }],
        created_at: new Date(), updated_at: new Date(),
      });
      const created = await db.collection('products').findOne({ _id: tempId });
      if (!created || Number(created.price_etb) !== 12.5 || Number(created.stock_m3) !== 3.125) throw new Error('Product pricing or stock CRUD failed.');
      if (!created.images?.[0]?.image_url) throw new Error('Product image relationship CRUD failed.');
    } finally {
      await db.collection('products').deleteOne({ _id: tempId });
    }

    console.log(`MongoDB architecture verified: ${products.length} products, ${userRows.length} bcrypt accounts, ${features} home features.`);
  } finally {
    await client.close();
  }
}

testDatabase().catch((error) => {
  console.error('Database validation failed:', error.message);
  process.exitCode = 1;
});
