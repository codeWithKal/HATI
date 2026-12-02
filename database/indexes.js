/**
 * MongoDB indexes for the HATI document schema.
 * Run from `database/migrate-to-mongodb.js` and `database/seed.js`.
 */
async function ensureIndexes(db) {
  await Promise.all([
    db.collection('users').createIndex({ email: 1 }, { unique: true, name: 'uq_users_email' }),
    db.collection('users').createIndex({ role: 1, is_active: 1, _id: 1 }, { name: 'idx_users_role_active' }),

    db.collection('admin_audit_log').createIndex({ created_at: -1, _id: -1 }, { name: 'idx_admin_audit_created' }),
    db.collection('admin_audit_log').createIndex({ target_user_id: 1, created_at: -1 }, { name: 'idx_admin_audit_target' }),
    db.collection('admin_audit_log').createIndex({ actor_user_id: 1, created_at: -1 }, { name: 'idx_admin_audit_actor' }),

    db.collection('products').createIndex({ sort_order: 1, _id: 1 }, { name: 'idx_products_sort' }),

    db.collection('job_applications').createIndex({ reference_no: 1 }, { unique: true, name: 'uq_job_application_reference' }),
    db.collection('job_applications').createIndex({ career_id: 1, email: 1 }, { unique: true, name: 'uq_job_application_candidate' }),
    db.collection('job_applications').createIndex({ career_id: 1, submitted_at: -1, _id: -1 }, { name: 'idx_job_applications_career_submitted' }),
    db.collection('job_applications').createIndex({ status: 1, submitted_at: -1, _id: -1 }, { name: 'idx_job_applications_status_submitted' }),
    db.collection('job_applications').createIndex({ assigned_reviewer_id: 1, status: 1, submitted_at: -1 }, { name: 'idx_job_applications_reviewer_status' }),

    db.collection('careers').createIndex({ posted: -1, _id: -1 }, { name: 'idx_careers_posted' }),
    db.collection('certifications').createIndex({ sort_order: 1, _id: 1 }, { name: 'idx_certifications_sort' }),
    db.collection('gallery').createIndex({ sort_order: 1, _id: 1 }, { name: 'idx_gallery_sort' }),
    db.collection('contacts').createIndex({ sort_order: 1, _id: 1 }, { name: 'idx_contacts_sort' }),
    db.collection('business_hours').createIndex({ sort_order: 1, _id: 1 }, { name: 'idx_business_hours_sort' }),
    db.collection('staff').createIndex({ sort_order: 1, _id: 1 }, { name: 'idx_staff_sort' }),
    db.collection('content_features').createIndex({ section: 1, sort_order: 1, id: 1 }, { name: 'idx_content_features_order' }),
    db.collection('news').createIndex({ date: -1, _id: -1 }, { name: 'idx_news_date_id' }),
  ]);
}

module.exports = { ensureIndexes };
