import { MongoClient, type Collection, type Db, type Document } from 'mongodb';

const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const databaseName = process.env.MONGODB_DB || 'hati_db';

if (process.env.NODE_ENV === 'production' && !process.env.MONGODB_URI) {
  throw new Error('MONGODB_URI must be configured in production.');
}

declare global {
  // eslint-disable-next-line no-var
  var mongoClient: MongoClient | undefined;
}

const client: MongoClient =
  global.mongoClient ||
  new MongoClient(uri, {
    maxPoolSize: 10,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 15_000,
    retryWrites: true,
  });

if (process.env.NODE_ENV !== 'production') {
  global.mongoClient = client;
}

export const mongoClient = client;
export const db: Db = client.db(databaseName);

export function collection<T extends Document = any>(name: string): Collection<T> {
  return db.collection<T>(name);
}

/**
 * Legacy MySQL tables used AUTO_INCREMENT integers. The MongoDB schema keeps
 * numeric `_id` values (so migrated ids and relationships stay valid) and
 * allocates new ids from a `counters` collection.
 */
export async function nextId(name: string): Promise<number> {
  const result = await collection<{ _id: string; seq: number }>('counters').findOneAndUpdate(
    { _id: name },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' },
  );
  if (!result) throw new Error(`Unable to allocate an id for ${name}.`);
  return result.seq;
}

export default client;
