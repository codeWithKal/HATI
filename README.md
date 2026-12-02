# HATI

HATI is a Next.js application backed by MongoDB. Dynamic editorial and business records are stored in the database through `lib/repositories.ts`; static multilingual content is stored in `config/`.

The legacy MySQL/MariaDB schema in `database/schema.sql` and its migration scripts are kept so an existing MySQL installation can be imported with `npm run db:migrate-mongo`.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env`.
3. Set `MONGODB_URI` and `MONGODB_DB`. Use your Atlas connection string, or start the local container with `docker compose up -d mongo` and use `mongodb://127.0.0.1:27017`.
4. Set a random `AUTH_SESSION_SECRET`.
5. To create the first administrator, set `ADMIN_SEED_EMAIL`, `ADMIN_SEED_NAME`, and a unique `ADMIN_SEED_PASSWORD` of at least 12 characters containing a number, then run `npm run db:seed`. The command never overwrites an existing account.
6. Start the app with `npm run dev`.

There is **no built-in default admin username or password**. The only way an account appears is a prior seed (`ADMIN_SEED_*`) or an account created through the admin UI / imported from MySQL.

## Migrating an existing MySQL database

The MongoDB runtime keeps the numeric MySQL ids as document `_id` values, so users, references and review history stay valid. Child tables are embedded:

| MySQL table | MongoDB destination |
| --- | --- |
| `product_images` | `products.images[]` |
| `career_requirements` | `careers.requirements[]` |
| `application_documents` | `job_applications.documents[]` |
| `application_status_history` | `job_applications.status_history[]` |
| `application_notes` | `job_applications.notes[]` |
| `content_features` | `content_features` with `_id = "<section>:<id>"` |
| all other tables | same-named collections |

Take a MySQL dump first, then point the importer at both databases:

```sh
umask 077
docker exec hati-mysql sh -c 'mariadb-dump --user=root --password="$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers --events --databases hati_db' > /tmp/hati_db_before_mongodb.sql
test -s /tmp/hati_db_before_mongodb.sql

# DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME select the MySQL source.
# MONGODB_URI/MONGODB_DB select the target.
npm run db:migrate-mongo
```

The import is idempotent (documents are replaced by `_id`) and verifies row/document counts and embedded relationships before reporting success. To clear the target first:

```sh
npm run db:migrate-mongo -- --drop --yes
```

`--drop` only touches the HATI collections in `MONGODB_DB`; it never writes to MySQL. Replace the `<db_password>` placeholder in `MONGODB_URI` before running.

## Admin accounts and security

Super Admins can manage all accounts and roles. Admins can manage Editor/Staff accounts but cannot grant elevated roles. Editors can reach only modules in their stored `permissions` array; write APIs enforce those permissions. Deactivating an account or resetting a password increments `auth_version`, invalidating existing sessions. The last active Super Admin cannot be demoted, deactivated, or deleted. Avatars are stored under `public/uploads/avatars/`.

## Recruitment applications

Applications, private document metadata, status history and internal notes live in the `job_applications` collection. Candidate CVs and supporting files remain outside `public/` under `storage/private/applications/` and must be on persistent storage with backups; they are not copied by the database migration. The project has no configured mail transport; candidate notifications beyond the on-page reference receipt require an SMTP/provider integration and a verified sender address.

## Validation

- `npm run db:test` checks the MongoDB collections, product pricing/stock, embedded image relationships, bcrypt hashes, roles, an active Super Admin, and product insert/delete.
- `npm run test:api` checks public endpoints, authentication, and admin CRUD routes. It creates and removes a temporary admin and temporary records; run it while the app is available at `http://127.0.0.1:3000`.
- `npm run test:user-management` exercises account creation, role/module limits, profile and avatar handling, password changes and resets, session invalidation, deactivation, deletion, and audit events.
- `npm run test:recruitment` exercises vacancy and application flows.
- `npm run build` creates a production build.

Production deployments must set `MONGODB_URI` and a random `AUTH_SESSION_SECRET`; the app refuses to start in production without `MONGODB_URI`.
