import { MongoClient, type Collection, type Db, type Document } from 'mongodb';

const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017';
const databaseName = process.env.MONGODB_DB || 'hati_db';

if (process.env.NODE_ENV === 'production' && !process.env.MONGODB_URI) {
  throw new Error('MONGODB_URI must be configured in production.');
}

declare global {
  // eslint-disable-next-line no-var
  var mongoClient: MongoClient | undefined;
  // eslint-disable-next-line no-var
  var mongoClientUri: string | undefined;
}

const previousClient = global.mongoClient;
const previousClientIsUsable = previousClient
  && global.mongoClientUri === uri
  && !(previousClient as MongoClient & { topology?: { isDestroyed?: () => boolean } }).topology?.isDestroyed?.();

const client: MongoClient = previousClientIsUsable
  ? previousClient
  : new MongoClient(uri, {
      maxPoolSize: 10,
      minPoolSize: 0,
      // Fail quickly when Atlas is paused, unreachable, or has no primary.
      // Requests should return an actionable error instead of hanging for 15s.
      serverSelectionTimeoutMS: 5_000,
      connectTimeoutMS: 5_000,
      socketTimeoutMS: 10_000,
      retryWrites: true,
    });

if (process.env.NODE_ENV !== 'production') {
  global.mongoClient = client;
  global.mongoClientUri = uri;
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
