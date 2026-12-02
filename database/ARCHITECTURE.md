# Database architecture

## Runtime model

The runtime database is MongoDB (`MONGODB_URI`, default database `MONGODB_DB=hati_db`). Documents keep the historical numeric MySQL ids as `_id` so migrated routes, references and deep links remain valid. New ids come from the `counters` collection.

| Collection | Purpose |
| --- | --- |
| `users` | Admin identities with bcrypt `password_hash`, profile image, active status, role, module permissions, login timestamps, and session version. Unique index on `email`. |
| `admin_audit_log` | Actor/target snapshots and non-sensitive details for account, role, status, picture, password, note and application events. |
| `products` | Multilingual products plus `price_etb`, `stock_m3`, and embedded ordered `images[]` (`id`, `image_url`, `sort_order`). |
| `services` | Independent multilingual service catalog. |
| `projects` | Independent multilingual projects and lifecycle fields. |
| `careers` | Career posts plus embedded ordered `requirements[]` (`id`, localized requirement, `sort_order`). |
| `job_applications` | Candidate profile, workflow status, reviewer, interview fields, and embedded `documents[]`, `status_history[]`, and `notes[]`. |
| `certifications` | Independent certification records. |
| `gallery` | General gallery images, categories, and ordering. |
| `contacts` | Contact methods and localized details. |
| `business_hours` | Localized opening schedule. |
| `staff` | Staff profiles. |
| `tenders` | Tender opportunities with numeric `budget`. |
| `content_features` | Localized features keyed by `_id = "<section>:<id>"`; current section is `home`. |
| `news` | Multilingual news articles. |
| `schema_migrations` | Imported legacy migration versions (`_id = version`). |

Indexes are declared in `database/indexes.js` and created by both `npm run db:seed` and `npm run db:migrate-mongo`. Unique indexes enforce account emails and `reference_no`, plus one application per `(career_id, email)`.

## Migration from MySQL

`npm run db:migrate-mongo` reads the MySQL tables listed in `database/schema.sql`, converts `DATE` values to UTC midnight, converts MySQL `TINYINT` booleans and `DECIMAL` strings, and writes collections with `replaceOne`/`upsert` by `_id`.

Embedded relationships:

| Previous MySQL table | MongoDB destination |
| --- | --- |
| `product_images` | `products.images[]` |
| `career_requirements` | `careers.requirements[]` |
| `application_documents` | `job_applications.documents[]` |
| `application_status_history` | `job_applications.status_history[]` |
| `application_notes` | `job_applications.notes[]` |
| `content_features` (`section`,`id`) | `content_features._id = "<section>:<id>"` |

The importer updates `counters` to the maximum migrated id per collection, creates indexes, then verifies counts (including embedded child totals) and that every application references an existing career. Existing private application files in `storage/private/applications/` are not copied and must be moved separately.

### Restore / rollback

The MySQL source is never modified. Keep the pre-migration dump until the MongoDB site is accepted:

```sh
docker exec -i hati-mysql sh -c 'mariadb --user=root --password="$MYSQL_ROOT_PASSWORD"' < /tmp/hati_db_before_mongodb.sql
```

To re-run the import into a clean target, use `npm run db:migrate-mongo -- --drop --yes`. Dropping removes only the HATI collections in `MONGODB_DB`.

## Security

Set `MONGODB_URI` and a random `AUTH_SESSION_SECRET` in the deployment environment. Admin sessions use a signed, HttpOnly, SameSite=Lax cookie and are checked against the current active user and session version on every protected request. Deactivating or resetting a password increments `auth_version`, invalidating existing sessions. The last active Super Admin cannot be demoted, deactivated, or deleted. Validated avatars are stored under `public/uploads/avatars/`.

Recruitment documents are stored under `storage/private/applications/` and served only through an authorized route. Status transitions, reviewer changes, internal notes, and note edits are recorded in the embedded application history or the admin audit log.
