import { randomUUID } from 'node:crypto';
import { collection, nextId } from '@/lib/db';
import type { AdminUser } from '@/lib/auth';

export const APPLICATION_STATUSES = ['new', 'under_review', 'shortlisted', 'interview_scheduled', 'accepted', 'rejected', 'withdrawn'] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export type StoredApplicationDocument = {
  documentType: 'resume' | 'supporting' | 'certificate';
  originalName: string;
  storageName: string;
  mimeType: string;
  fileSize: number;
};

function parseId(value: number | string): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function auditApplication(actor: AdminUser, application: any, action: string, details: Record<string, unknown>) {
  await collection('admin_audit_log').insertOne({
    _id: await nextId('admin_audit_log'),
    actor_user_id: parseId(actor.id),
    actor_name: actor.name,
    actor_email: actor.email,
    target_user_id: null,
    target_name: application.full_name,
    target_email: application.email,
    action,
    details: { referenceNo: application.reference_no, ...details },
    created_at: new Date(),
  });
}

const sortByCreatedAsc = (a: any, b: any) =>
  new Date(a.created_at || 0).valueOf() - new Date(b.created_at || 0).valueOf() || Number(a.id || 0) - Number(b.id || 0);
const sortByCreatedDesc = (a: any, b: any) =>
  new Date(b.created_at || 0).valueOf() - new Date(a.created_at || 0).valueOf() || Number(b.id || 0) - Number(a.id || 0);

export async function createApplication(input: Record<string, string>, documents: StoredApplicationDocument[]) {
  const email = input.email.trim().toLowerCase();
  const careerId = parseId(input.careerId);
  if (!careerId) throw new Error('This vacancy is no longer accepting applications.');

  const career = await collection('careers').findOne({ _id: careerId, is_active: true, vacancy_status: 'open' });
  const deadline = career?.application_deadline ? new Date(career.application_deadline) : null;
  if (!career || (deadline && deadline.valueOf() < new Date(new Date().toISOString().slice(0, 10)).valueOf())) {
    throw new Error('This vacancy is no longer accepting applications.');
  }
  if (await collection('job_applications').findOne({ career_id: careerId, email })) {
    throw new Error('An application from this email already exists for this vacancy.');
  }

  const year = new Date().getFullYear();
  const now = new Date();
  const applicationId = await nextId('job_applications');
  const documentDocs = [];
  for (const document of documents) {
    documentDocs.push({
      id: await nextId('application_documents'),
      document_type: document.documentType,
      original_name: document.originalName,
      storage_name: document.storageName,
      mime_type: document.mimeType,
      file_size: document.fileSize,
      created_at: now,
    });
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const reference = `HATI-${year}-${randomUUID().replaceAll('-', '').slice(0, 10).toUpperCase()}`;
    try {
      await collection('job_applications').insertOne({
        _id: applicationId,
        reference_no: reference,
        career_id: careerId,
        full_name: input.fullName,
        email,
        phone: input.phone,
        address: input.address,
        portfolio_url: input.portfolioUrl || null,
        education: input.education,
        field_of_study: input.fieldOfStudy,
        experience_years: Number(input.experienceYears),
        previous_employer: input.previousEmployer || null,
        cover_letter: input.coverLetter,
        status: 'new',
        assigned_reviewer_id: null,
        interview_at: null,
        interview_feedback: null,
        submitted_at: now,
        updated_at: now,
        documents: documentDocs,
        status_history: [{
          id: await nextId('application_status_history'),
          previous_status: null,
          new_status: 'new',
          actor_user_id: null,
          actor_name: 'Candidate',
          note: 'Application submitted',
          created_at: now,
        }],
        notes: [],
      });
      return { id: String(applicationId), referenceNo: reference };
    } catch (error: any) {
      if (error?.code === 11000) {
        if (error.keyPattern?.career_id || error.keyPattern?.email) {
          const duplicate: any = new Error('An application from this email already exists for this vacancy.');
          duplicate.code = 'ER_DUP_ENTRY';
          throw duplicate;
        }
        if (attempt < 2) continue;
      }
      throw error;
    }
  }
  throw new Error('Unable to create a unique application reference. Please retry.');
}

export async function listApplications(filters: URLSearchParams) {
  const where: Record<string, any>[] = [];
  const search = filters.get('search')?.trim();
  if (search) {
    const pattern = new RegExp(escapeRegex(search), 'i');
    where.push({ $or: [
      { reference_no: pattern }, { full_name: pattern }, { email: pattern }, { phone: pattern },
    ] });
  }
  const careerId = filters.get('careerId');
  if (careerId && /^\d+$/.test(careerId)) where.push({ career_id: Number(careerId) });
  const status = filters.get('status');
  if (status && status !== 'all' && APPLICATION_STATUSES.includes(status as ApplicationStatus)) where.push({ status });
  const reviewer = filters.get('reviewerId');
  if (reviewer === 'unassigned') where.push({ assigned_reviewer_id: null });
  else if (reviewer && /^\d+$/.test(reviewer)) where.push({ assigned_reviewer_id: Number(reviewer) });
  const from = filters.get('from');
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) where.push({ submitted_at: { $gte: new Date(`${from}T00:00:00.000Z`) } });
  const to = filters.get('to');
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) {
    const end = new Date(`${to}T00:00:00.000Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    where.push({ submitted_at: { $lt: end } });
  }
  const clause = where.length ? { $and: where } : {};
  const page = Math.max(1, Number(filters.get('page')) || 1);
  const pageSize = Math.min(50, Math.max(5, Number(filters.get('pageSize')) || 20));

  const [total, rows, statusRows, careers, reviewers] = await Promise.all([
    collection('job_applications').countDocuments(clause),
    collection('job_applications').find(clause).sort({ submitted_at: -1, _id: -1 })
      .skip((page - 1) * pageSize).limit(pageSize).toArray(),
    collection('job_applications').aggregate([{ $group: { _id: '$status', total: { $sum: 1 } } }]).toArray(),
    collection('careers').find({}, { projection: { title_en: 1 } }).sort({ title_en: 1 }).toArray(),
    collection('users').find({ is_active: true, role: { $in: ['super_admin', 'admin', 'editor'] } }).sort({ name: 1 }).toArray(),
  ]);

  const careerMap = new Map(careers.map((career) => [Number(career._id), career]));
  const reviewerMap = new Map(reviewers.map((user) => [Number(user._id), user]));
  const applications = rows.map((row) => {
    const career = careerMap.get(Number(row.career_id));
    const reviewerDoc = row.assigned_reviewer_id ? reviewerMap.get(Number(row.assigned_reviewer_id)) : null;
    return {
      id: row._id,
      referenceNo: row.reference_no,
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
      status: row.status,
      submittedAt: row.submitted_at,
      assignedReviewerId: row.assigned_reviewer_id ?? null,
      interviewAt: row.interview_at ?? null,
      careerId: row.career_id,
      positionTitle: career?.title_en,
      department: career?.department_en,
      reviewerName: reviewerDoc?.name || null,
    };
  });

  const stats = Object.fromEntries(APPLICATION_STATUSES.map((entry) => [entry, 0])) as Record<ApplicationStatus, number>;
  let statTotal = 0;
  for (const row of statusRows) {
    stats[row._id as ApplicationStatus] = Number(row.total);
    statTotal += Number(row.total);
  }

  return {
    applications,
    total,
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
    stats: { total: statTotal, ...stats },
    careers: careers.map((career) => ({ id: career._id, title: career.title_en })),
    reviewers: reviewers.map((user) => ({ id: user._id, name: user.name, email: user.email, role: user.role })),
  };
}

export async function getApplication(id: string | number) {
  const applicationId = parseId(id);
  if (!applicationId) return null;
  const application = await collection('job_applications').findOne({ _id: applicationId });
  if (!application) return null;
  const career = await collection('careers').findOne({ _id: Number(application.career_id) });
  const reviewer = application.assigned_reviewer_id
    ? await collection('users').findOne({ _id: Number(application.assigned_reviewer_id) })
    : null;

  const documents = [...(application.documents || [])]
    .sort((a, b) => Number(a.id || 0) - Number(b.id || 0))
    .map((doc) => ({
      id: doc.id, documentType: doc.document_type, originalName: doc.original_name,
      mimeType: doc.mime_type, fileSize: doc.file_size, createdAt: doc.created_at,
    }));
  const history = [...(application.status_history || [])].sort(sortByCreatedAsc).map((row) => ({
    id: row.id, previousStatus: row.previous_status, newStatus: row.new_status,
    actorName: row.actor_name, note: row.note, createdAt: row.created_at,
  }));
  const notes = [...(application.notes || [])].sort(sortByCreatedDesc).map((row) => ({
    id: row.id, authorName: row.author_name, body: row.body,
    createdAt: row.created_at, updatedAt: row.updated_at,
  }));

  return {
    id: application._id,
    referenceNo: application.reference_no,
    fullName: application.full_name,
    email: application.email,
    phone: application.phone,
    status: application.status,
    submittedAt: application.submitted_at,
    assignedReviewerId: application.assigned_reviewer_id ?? null,
    reviewerName: reviewer?.name || null,
    address: application.address,
    portfolioUrl: application.portfolio_url,
    education: application.education,
    fieldOfStudy: application.field_of_study,
    experienceYears: application.experience_years,
    previousEmployer: application.previous_employer,
    coverLetter: application.cover_letter,
    interviewFeedback: application.interview_feedback,
    updatedAt: application.updated_at,
    interviewAt: application.interview_at ?? null,
    positionTitle: career?.title_en,
    positionTitleAm: career?.title_am,
    positionTitleOm: career?.title_om,
    location: career?.location_en,
    employmentType: career?.type_en,
    jobDescription: career?.description_en,
    applicationDeadline: career?.application_deadline || null,
    documents,
    history,
    notes,
  };
}

export async function getApplicationDocument(applicationId: string | number, documentId: string | number) {
  const appId = parseId(applicationId);
  const docId = parseId(documentId);
  if (!appId || !docId) return null;
  const application = await collection('job_applications').findOne(
    { _id: appId, 'documents.id': docId },
    { projection: { 'documents.$': 1 } },
  );
  const doc = application?.documents?.[0];
  return doc ? { original_name: doc.original_name, storage_name: doc.storage_name, mime_type: doc.mime_type } : null;
}

export async function updateApplication(actor: AdminUser, id: string | number, input: any) {
  const applicationId = parseId(id);
  if (!applicationId) throw new Error('Application not found.');
  const current = await collection('job_applications').findOne({ _id: applicationId });
  if (!current) throw new Error('Application not found.');

  const previous = current.status as ApplicationStatus;
  const status = input.status === undefined ? previous : String(input.status) as ApplicationStatus;
  if (!APPLICATION_STATUSES.includes(status)) throw new Error('Select a valid application status.');

  let reviewerId: number | null | undefined;
  if (input.assignedReviewerId !== undefined) {
    reviewerId = input.assignedReviewerId === null || input.assignedReviewerId === '' ? null : Number(input.assignedReviewerId);
    if (reviewerId !== null) {
      if (!Number.isInteger(reviewerId) || reviewerId < 1) throw new Error('Select a valid reviewer.');
      const reviewer = await collection('users').findOne({ _id: reviewerId, is_active: true });
      if (!reviewer) throw new Error('Reviewer account is inactive or unavailable.');
    }
  }
  const interviewAt = input.interviewAt === undefined ? undefined : input.interviewAt ? new Date(input.interviewAt) : null;
  if (interviewAt instanceof Date && Number.isNaN(interviewAt.valueOf())) throw new Error('Enter a valid interview date and time.');
  const interviewFeedback = input.interviewFeedback === undefined ? undefined : String(input.interviewFeedback).slice(0, 20000);
  const changedFields = [status !== previous ? 'status' : null, reviewerId !== undefined ? 'assignedReviewer' : null,
    input.interviewAt !== undefined ? 'interviewAt' : null, interviewFeedback !== undefined ? 'interviewFeedback' : null].filter(Boolean);
  let noteBody: string | undefined;
  if (input.note !== undefined) {
    noteBody = String(input.note).trim();
    if (noteBody.length < 2 || noteBody.length > 10000) throw new Error('Internal notes must be between 2 and 10,000 characters.');
  }

  const now = new Date();
  const update: Record<string, any> = { status, updated_at: now };
  if (reviewerId !== undefined) update.assigned_reviewer_id = reviewerId;
  if (interviewAt !== undefined) update.interview_at = interviewAt;
  if (interviewFeedback !== undefined) update.interview_feedback = interviewFeedback;
  await collection('job_applications').updateOne({ _id: applicationId }, { $set: update });

  if (status !== previous) {
    await collection('job_applications').updateOne(
      { _id: applicationId },
      { $push: { status_history: {
        id: await nextId('application_status_history'),
        previous_status: previous,
        new_status: status,
        actor_user_id: parseId(actor.id),
        actor_name: actor.name,
        note: String(input.statusNote || '').trim().slice(0, 2000) || null,
        created_at: now,
      } } } as any,
    );
  }
  if (changedFields.length) await auditApplication(actor, current, 'job_application.review_updated', { fields: changedFields });
  if (noteBody !== undefined) {
    await collection('job_applications').updateOne(
      { _id: applicationId },
      { $push: { notes: {
        id: await nextId('application_notes'),
        author_user_id: parseId(actor.id),
        author_name: actor.name,
        body: noteBody,
        created_at: now,
        updated_at: now,
      } } } as any,
    );
    await auditApplication(actor, current, 'job_application.note_added', {});
  }
  return getApplication(applicationId);
}

export async function addApplicationNote(actor: AdminUser, applicationId: string | number, body: string) {
  const note = body.trim();
  if (note.length < 2 || note.length > 10000) throw new Error('Internal notes must be between 2 and 10,000 characters.');
  const appId = parseId(applicationId);
  if (!appId) throw new Error('Application not found.');
  const application = await collection('job_applications').findOne({ _id: appId });
  if (!application) throw new Error('Application not found.');
  const now = new Date();
  await collection('job_applications').updateOne(
    { _id: appId },
    { $push: { notes: {
      id: await nextId('application_notes'),
      author_user_id: parseId(actor.id),
      author_name: actor.name,
      body: note,
      created_at: now,
      updated_at: now,
    } } } as any,
  );
  await auditApplication(actor, application, 'job_application.note_added', {});
}

export async function updateApplicationNote(actor: AdminUser, applicationId: string | number, noteId: string | number, body: string) {
  const note = body.trim();
  if (note.length < 2 || note.length > 10000) throw new Error('Internal notes must be between 2 and 10,000 characters.');
  const appId = parseId(applicationId);
  const nId = parseId(noteId);
  if (!appId || !nId) throw new Error('Note not found or you are not allowed to edit it.');
  const application = await collection('job_applications').findOne({ _id: appId, 'notes.id': nId });
  if (!application) throw new Error('Note not found or you are not allowed to edit it.');
  const existing = (application.notes || []).find((entry: any) => Number(entry.id) === nId);
  const canEdit = Number(existing?.author_user_id) === Number(actor.id) || ['admin', 'super_admin'].includes(actor.role);
  if (!existing || !canEdit) throw new Error('Note not found or you are not allowed to edit it.');
  await collection('job_applications').updateOne(
    { _id: appId, 'notes.id': nId },
    { $set: { 'notes.$.body': note, 'notes.$.updated_at': new Date() } },
  );
  await auditApplication(actor, application, 'job_application.note_updated', {});
}
