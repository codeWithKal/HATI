import { collection, nextId } from './db';
import homeConfig from '@/config/home.json';
import statsConfig from '@/config/stats.json';
import careerBenefits from '@/config/career-benefits.json';
import tenderInfoConfig from '@/config/tender-info.json';
import bcrypt from 'bcryptjs';

const tVal = (obj: any, lang: string, fallback = '') => {
  if (!obj) return fallback;
  if (typeof obj === 'string') return obj;
  return obj[lang] !== undefined ? obj[lang] : (obj.en || fallback);
};

const formatDate = (date: any): string => {
  if (!date) return '';
  if (typeof date === 'string') return date.split('T')[0];
  if (date instanceof Date) return date.toISOString().split('T')[0];
  return String(date);
};

const toDate = (value: any): Date | null => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value;
  const text = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T00:00:00.000Z`
    : value;
  const parsed = new Date(text);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
};

const numericId = (value: string | number): number | null => {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
};

type StatsSection = 'home' | 'projects' | 'gallery' | 'staff';
const getSectionStats = (section: StatsSection, includeIcon = true) =>
  statsConfig[section].map((stat) => ({
    ...stat,
    id: String(stat.id),
    ...(!includeIcon ? { icon: undefined } : {}),
  }));

const productImages = async (images: unknown): Promise<{ id: number; image_url: string; sort_order: number }[]> => {
  if (!Array.isArray(images)) return [];
  const docs = [];
  let order = 0;
  for (const imageUrl of images) {
    docs.push({ id: await nextId('product_images'), image_url: String(imageUrl), sort_order: order++ });
  }
  return docs;
};

const sortImages = (images: any[] | undefined) =>
  [...(images || [])].sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0) || Number(a.id || 0) - Number(b.id || 0));

// ---------------- PRODUCTS ----------------
export async function getProducts() {
  const products = await collection('products').find({}).sort({ _id: 1 }).toArray();

  return products.map((p) => {
    const images = sortImages(p.images).map((img) => img.image_url);
    return {
      id: String(p._id),
      name: { en: p.name_en, am: p.name_am, om: p.name_om },
      description: { en: p.description_en, am: p.description_am, om: p.description_om },
      category: p.category,
      image: p.image,
      images: images.length ? images : (p.image ? [p.image] : []),
      priceEtb: p.price_etb === null || p.price_etb === undefined ? null : Number(p.price_etb),
      stockM3: p.stock_m3 === null || p.stock_m3 === undefined ? null : Number(p.stock_m3),
    };
  });
}

export async function getProductById(id: string | number) {
  const productId = numericId(id);
  if (!productId) return null;
  const p = await collection('products').findOne({ _id: productId });
  if (!p) return null;

  const images = sortImages(p.images).map((img) => img.image_url);
  return {
    id: String(p._id),
    name: { en: p.name_en, am: p.name_am, om: p.name_om },
    description: { en: p.description_en, am: p.description_am, om: p.description_om },
    category: p.category,
    image: p.image,
    images: images.length ? images : (p.image ? [p.image] : []),
    priceEtb: p.price_etb === null || p.price_etb === undefined ? null : Number(p.price_etb),
    stockM3: p.stock_m3 === null || p.stock_m3 === undefined ? null : Number(p.stock_m3),
  };
}

export async function saveProduct(product: any) {
  const name_en = tVal(product.name, 'en');
  const name_am = tVal(product.name, 'am');
  const name_om = tVal(product.name, 'om');
  const description_en = tVal(product.description, 'en');
  const description_am = tVal(product.description, 'am');
  const description_om = tVal(product.description, 'om');
  const category = product.category || 'materials';
  const image = product.image || (Array.isArray(product.images) && product.images[0]) || '';
  const priceEtb = product.priceEtb == null || product.priceEtb === '' ? null : Number(product.priceEtb);
  const stockM3 = product.stockM3 == null || product.stockM3 === '' ? null : Number(product.stockM3);

  let productId = Number(product.id);
  const fields: Record<string, any> = {
    name_en, name_am, name_om, description_en, description_am, description_om, category, image,
  };
  if (Object.hasOwn(product, 'priceEtb')) fields.price_etb = priceEtb;
  if (Object.hasOwn(product, 'stockM3')) fields.stock_m3 = stockM3;
  if (Array.isArray(product.images)) fields.images = await productImages(product.images);

  if (productId) {
    await collection('products').updateOne(
      { _id: productId },
      { $set: { ...fields, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    productId = await nextId('products');
    await collection('products').insertOne({
      _id: productId,
      ...fields,
      sort_order: 0,
      created_at: new Date(),
      updated_at: new Date(),
    });
  }

  return getProductById(productId);
}

export async function deleteProduct(id: string | number) {
  const productId = numericId(id);
  if (productId) await collection('products').deleteOne({ _id: productId });
  return { success: true };
}

export async function getProductGalleryImages(productId: string | number) {
  const product = await collection('products').findOne({ _id: numericId(productId)! }, { projection: { images: 1 } });
  return product ? sortImages(product.images).map((img) => img.image_url) : [];
}

// ---------------- SERVICES ----------------
export async function getServices() {
  const services = await collection('services').find({}).sort({ _id: 1 }).toArray();
  return services.map((s) => ({
    id: String(s._id),
    name: { en: s.name_en, am: s.name_am, om: s.name_om },
    description: { en: s.description_en, am: s.description_am, om: s.description_om },
    isActive: Boolean(s.is_active),
  }));
}

export async function saveService(service: any) {
  const name_en = tVal(service.name, 'en');
  const name_am = tVal(service.name, 'am');
  const name_om = tVal(service.name, 'om');
  const description_en = tVal(service.description, 'en');
  const description_am = tVal(service.description, 'am');
  const description_om = tVal(service.description, 'om');
  const isActive = service.isActive !== false;

  let serviceId = Number(service.id);
  const fields = { name_en, name_am, name_om, description_en, description_am, description_om, is_active: isActive };
  if (serviceId) {
    await collection('services').updateOne(
      { _id: serviceId },
      { $set: { ...fields, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    serviceId = await nextId('services');
    await collection('services').insertOne({ _id: serviceId, ...fields, created_at: new Date(), updated_at: new Date() });
  }

  return { id: String(serviceId), name: service.name, description: service.description, isActive };
}

export async function deleteService(id: string | number) {
  const serviceId = numericId(id);
  if (serviceId) await collection('services').deleteOne({ _id: serviceId });
  return { success: true };
}

// ---------------- PROJECTS & STATS ----------------
export async function getProjects() {
  const projects = await collection('projects').find({}).sort({ _id: 1 }).toArray();
  return projects.map((p) => ({
    id: String(p._id),
    title: { en: p.title_en, am: p.title_am, om: p.title_om },
    description: { en: p.description_en, am: p.description_am, om: p.description_om },
    location: { en: p.location_en, am: p.location_am, om: p.location_om },
    startDate: formatDate(p.start_date),
    endDate: p.end_date ? formatDate(p.end_date) : null,
    status: p.status,
    image: p.image,
    isActive: Boolean(p.is_active),
  }));
}

export async function getProjectStats() {
  return getSectionStats('projects');
}

export async function saveProject(project: any) {
  const title_en = tVal(project.title, 'en');
  const title_am = tVal(project.title, 'am');
  const title_om = tVal(project.title, 'om');
  const description_en = tVal(project.description, 'en');
  const description_am = tVal(project.description, 'am');
  const description_om = tVal(project.description, 'om');
  const location_en = tVal(project.location, 'en');
  const location_am = tVal(project.location, 'am');
  const location_om = tVal(project.location, 'om');
  const startDate = toDate(project.startDate);
  const endDate = toDate(project.endDate);
  const status = project.status || 'ongoing';
  const image = project.image || '🏗️';
  const isActive = project.isActive !== false;

  let projectId = Number(project.id);
  const fields = {
    title_en, title_am, title_om, description_en, description_am, description_om,
    location_en, location_am, location_om, start_date: startDate, end_date: endDate,
    status, image, is_active: isActive,
  };
  if (projectId) {
    await collection('projects').updateOne(
      { _id: projectId },
      { $set: { ...fields, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    projectId = await nextId('projects');
    await collection('projects').insertOne({ _id: projectId, ...fields, created_at: new Date(), updated_at: new Date() });
  }

  return { id: String(projectId), ...project };
}

export async function deleteProject(id: string | number) {
  const projectId = numericId(id);
  if (projectId) await collection('projects').deleteOne({ _id: projectId });
  return { success: true };
}

// ---------------- CAREERS & BENEFITS ----------------
export async function getCareers() {
  const careers = await collection('careers').find({}).sort({ _id: 1 }).toArray();
  const counts = await collection('job_applications')
    .aggregate([{ $group: { _id: '$career_id', total: { $sum: 1 } } }])
    .toArray();
  const countMap = new Map(counts.map((row) => [Number(row._id), Number(row.total)]));

  return careers.map((c) => {
    const requirements = [...(c.requirements || [])].sort(
      (a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0) || Number(a.id || 0) - Number(b.id || 0),
    );
    const reqs = { en: [] as string[], am: [] as string[], om: [] as string[] };
    for (const r of requirements) {
      if (r.requirement_en) reqs.en.push(r.requirement_en);
      if (r.requirement_am) reqs.am.push(r.requirement_am);
      if (r.requirement_om) reqs.om.push(r.requirement_om);
    }

    return {
      id: String(c._id),
      title: { en: c.title_en, am: c.title_am, om: c.title_om },
      location: { en: c.location_en, am: c.location_am, om: c.location_om },
      type: { en: c.type_en, am: c.type_am, om: c.type_om },
      department: { en: c.department_en, am: c.department_am, om: c.department_om },
      experience: { en: c.experience_en, am: c.experience_am, om: c.experience_om },
      posted: formatDate(c.posted),
      isActive: Boolean(c.is_active),
      description: { en: c.description_en, am: c.description_am, om: c.description_om },
      responsibilities: { en: c.responsibilities_en || '', am: c.responsibilities_am || '', om: c.responsibilities_om || '' },
      qualifications: { en: c.qualifications_en || '', am: c.qualifications_am || '', om: c.qualifications_om || '' },
      skills: { en: c.skills_en || '', am: c.skills_am || '', om: c.skills_om || '' },
      applicationDeadline: formatDate(c.application_deadline) || null,
      vacancies: Number(c.vacancies || 1), vacancyStatus: c.vacancy_status || 'open',
      applicationCount: countMap.get(Number(c._id)) || 0,
      requirements: reqs,
    };
  });
}

export async function getBenefits() {
  return careerBenefits;
}

export async function saveCareer(career: any) {
  const title_en = tVal(career.title, 'en');
  const title_am = tVal(career.title, 'am');
  const title_om = tVal(career.title, 'om');
  const location_en = tVal(career.location, 'en');
  const location_am = tVal(career.location, 'am');
  const location_om = tVal(career.location, 'om');
  const type_en = tVal(career.type, 'en');
  const type_am = tVal(career.type, 'am');
  const type_om = tVal(career.type, 'om');
  const department_en = tVal(career.department, 'en');
  const department_am = tVal(career.department, 'am');
  const department_om = tVal(career.department, 'om');
  const experience_en = tVal(career.experience, 'en');
  const experience_am = tVal(career.experience, 'am');
  const experience_om = tVal(career.experience, 'om');
  const posted = toDate(career.posted) || new Date();
  const isActive = career.isActive !== false;
  const description_en = tVal(career.description, 'en');
  const description_am = tVal(career.description, 'am');
  const description_om = tVal(career.description, 'om');
  const responsibilities_en = tVal(career.responsibilities, 'en');
  const responsibilities_am = tVal(career.responsibilities, 'am');
  const responsibilities_om = tVal(career.responsibilities, 'om');
  const qualifications_en = tVal(career.qualifications, 'en');
  const qualifications_am = tVal(career.qualifications, 'am');
  const qualifications_om = tVal(career.qualifications, 'om');
  const skills_en = tVal(career.skills, 'en');
  const skills_am = tVal(career.skills, 'am');
  const skills_om = tVal(career.skills, 'om');
  const applicationDeadline = toDate(career.applicationDeadline);
  const vacancies = Math.min(999, Math.max(1, Number(career.vacancies) || 1));
  const vacancyStatus = career.vacancyStatus === 'closed' ? 'closed' : 'open';

  let careerId = Number(career.id);
  const fields: Record<string, any> = {
    title_en, title_am, title_om, location_en, location_am, location_om,
    type_en, type_am, type_om, department_en, department_am, department_om,
    experience_en, experience_am, experience_om, posted, is_active: isActive,
    description_en, description_am, description_om,
    responsibilities_en, responsibilities_am, responsibilities_om,
    qualifications_en, qualifications_am, qualifications_om,
    skills_en, skills_am, skills_om, application_deadline: applicationDeadline,
    vacancies, vacancy_status: vacancyStatus,
  };

  if (career.requirements) {
    const reqEn = career.requirements.en || [];
    const reqAm = career.requirements.am || [];
    const reqOm = career.requirements.om || [];
    const maxLen = Math.max(reqEn.length, reqAm.length, reqOm.length);
    const requirements = [];
    for (let i = 0; i < maxLen; i++) {
      requirements.push({
        id: await nextId('career_requirements'),
        requirement_en: reqEn[i] || '',
        requirement_am: reqAm[i] || '',
        requirement_om: reqOm[i] || '',
        sort_order: i,
      });
    }
    fields.requirements = requirements;
  }

  if (careerId) {
    await collection('careers').updateOne(
      { _id: careerId },
      { $set: { ...fields, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    careerId = await nextId('careers');
    await collection('careers').insertOne({ _id: careerId, ...fields, created_at: new Date(), updated_at: new Date() });
  }

  return { id: String(careerId), ...career };
}

export async function deleteCareer(id: string | number) {
  const careerId = numericId(id);
  if (!careerId) return { success: true };
  const applications = await collection('job_applications').countDocuments({ career_id: careerId });
  if (applications > 0) throw new Error('This vacancy has applications. Close or unpublish it to preserve the application history.');
  await collection('careers').deleteOne({ _id: careerId });
  return { success: true };
}

// ---------------- CERTIFICATIONS ----------------
export async function getCertifications() {
  const certs = await collection('certifications').find({}).sort({ sort_order: 1, _id: 1 }).toArray();
  return certs.map((c) => ({
    id: Number(c._id),
    title: { en: c.title_en, am: c.title_am, om: c.title_om },
    issuer: { en: c.issuer_en, am: c.issuer_am, om: c.issuer_om },
    year: Number(c.year),
    image: c.image,
  }));
}

// ---------------- GALLERY & STATS ----------------
export async function getGallery() {
  const gallery = await collection('gallery').find({}).sort({ sort_order: 1, _id: 1 }).toArray();
  return gallery.map((g) => ({
    id: Number(g._id),
    image: g.image,
    category: g.category,
  }));
}

export async function getGalleryItem(id: string | number) {
  const galleryId = numericId(id);
  if (!galleryId) return null;
  const item = await collection('gallery').findOne({ _id: galleryId });
  return item ? { image: item.image, category: item.category } : null;
}

export async function countGalleryImageReferences(image: string) {
  return collection('gallery').countDocuments({ image });
}

export async function getGalleryStats() {
  return getSectionStats('gallery');
}

export async function saveGalleryItem(item: any) {
  let id = Number(item.id);
  const category = item.category || 'projects';
  if (id) {
    await collection('gallery').updateOne(
      { _id: id },
      { $set: { image: item.image, category } },
      { upsert: true },
    );
  } else {
    id = await nextId('gallery');
    await collection('gallery').insertOne({ _id: id, image: item.image, category, sort_order: 0 });
  }
  return { id, image: item.image, category };
}

export async function deleteGalleryItem(id: string | number) {
  const galleryId = numericId(id);
  if (galleryId) await collection('gallery').deleteOne({ _id: galleryId });
  return { success: true };
}

// ---------------- CONTACTS & BUSINESS HOURS ----------------
export async function getContacts() {
  const contacts = await collection('contacts').find({}).sort({ sort_order: 1, _id: 1 }).toArray();
  return contacts.map((c) => ({
    id: String(c._id),
    type: c.type,
    icon: c.icon,
    title: { en: c.title_en, am: c.title_am, om: c.title_om },
    details: { en: c.details_en, am: c.details_am, om: c.details_om },
    badge: { en: c.badge_en, am: c.badge_am, om: c.badge_om },
    badgeIcon: c.badge_icon,
    isActive: Boolean(c.is_active),
  }));
}

export async function getBusinessHours() {
  const hours = await collection('business_hours').find({}).sort({ sort_order: 1, _id: 1 }).toArray();
  return hours.map((h) => ({
    id: String(h._id),
    day: { en: h.day_en, am: h.day_am, om: h.day_om },
    hours: { en: h.hours_en, am: h.hours_am, om: h.hours_om },
    isOpen: Boolean(h.is_open),
  }));
}

export async function saveContact(contact: any) {
  const title_en = tVal(contact.title, 'en');
  const title_am = tVal(contact.title, 'am');
  const title_om = tVal(contact.title, 'om');
  const details_en = tVal(contact.details, 'en');
  const details_am = tVal(contact.details, 'am');
  const details_om = tVal(contact.details, 'om');
  const badge_en = tVal(contact.badge, 'en');
  const badge_am = tVal(contact.badge, 'am');
  const badge_om = tVal(contact.badge, 'om');
  const type = contact.type || 'general';
  const icon = contact.icon || 'MapPin';
  const badgeIcon = contact.badgeIcon || '';
  const isActive = contact.isActive !== false;

  let contactId = Number(contact.id);
  const fields = {
    type, icon, title_en, title_am, title_om, details_en, details_am, details_om,
    badge_en, badge_am, badge_om, badge_icon: badgeIcon, is_active: isActive,
  };
  if (contactId) {
    await collection('contacts').updateOne(
      { _id: contactId },
      { $set: { ...fields, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    contactId = await nextId('contacts');
    await collection('contacts').insertOne({
      _id: contactId, ...fields, sort_order: 0, created_at: new Date(), updated_at: new Date(),
    });
  }

  return { id: String(contactId), ...contact };
}

export async function deleteContact(id: string | number) {
  const contactId = numericId(id);
  if (contactId) await collection('contacts').deleteOne({ _id: contactId });
  return { success: true };
}

// ---------------- STAFF & STATS ----------------
export async function getStaff() {
  const staff = await collection('staff').find({}).sort({ sort_order: 1, _id: 1 }).toArray();
  return staff.map((s) => ({
    id: String(s._id),
    name: { en: s.name_en, am: s.name_am, om: s.name_om },
    position: { en: s.position_en, am: s.position_am, om: s.position_om },
    department: { en: s.department_en, am: s.department_am, om: s.department_om },
    bio: { en: s.bio_en, am: s.bio_am, om: s.bio_om },
    experience: s.experience,
    avatar: s.avatar,
    email: s.email,
    phone: s.phone,
    image: s.image,
    isActive: Boolean(s.is_active),
  }));
}

export async function getStaffStats() {
  return getSectionStats('staff');
}

export async function saveStaff(member: any) {
  const name_en = tVal(member.name, 'en');
  const name_am = tVal(member.name, 'am');
  const name_om = tVal(member.name, 'om');
  const position_en = tVal(member.position, 'en');
  const position_am = tVal(member.position, 'am');
  const position_om = tVal(member.position, 'om');
  const department_en = tVal(member.department, 'en');
  const department_am = tVal(member.department, 'am');
  const department_om = tVal(member.department, 'om');
  const bio_en = tVal(member.bio, 'en');
  const bio_am = tVal(member.bio, 'am');
  const bio_om = tVal(member.bio, 'om');
  const experience = String(member.experience || '');
  const avatar = member.avatar || '';
  const email = member.email || '';
  const phone = member.phone || '';
  const image = member.image || '';
  const isActive = member.isActive !== false;

  let memberId = Number(member.id);
  const fields: Record<string, any> = {
    name_en, name_am, name_om, position_en, position_am, position_om,
    department_en, department_am, department_om, bio_en, bio_am, bio_om,
    experience, avatar, email, phone, is_active: isActive,
  };
  if (Object.hasOwn(member, 'image')) fields.image = image;

  if (memberId) {
    await collection('staff').updateOne(
      { _id: memberId },
      { $set: { ...fields, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    memberId = await nextId('staff');
    await collection('staff').insertOne({
      _id: memberId, ...fields, image, sort_order: 0, created_at: new Date(), updated_at: new Date(),
    });
  }

  return { id: String(memberId), ...member };
}

export async function deleteStaff(id: string | number) {
  const memberId = numericId(id);
  if (memberId) await collection('staff').deleteOne({ _id: memberId });
  return { success: true };
}

// ---------------- TENDERS & INFO ----------------
export async function getTenders() {
  const tenders = await collection('tenders').find({}).sort({ _id: 1 }).toArray();
  return tenders.map((t) => ({
    id: String(t._id),
    title: { en: t.title_en, am: t.title_am, om: t.title_om },
    description: { en: t.description_en, am: t.description_am, om: t.description_om },
    budget: Number(t.budget),
    deadline: formatDate(t.deadline),
    status: t.status,
    isActive: Boolean(t.is_active),
  }));
}

export async function getTenderInfo() {
  return tenderInfoConfig;
}

export async function saveTender(tender: any) {
  const title_en = tVal(tender.title, 'en');
  const title_am = tVal(tender.title, 'am');
  const title_om = tVal(tender.title, 'om');
  const description_en = tVal(tender.description, 'en');
  const description_am = tVal(tender.description, 'am');
  const description_om = tVal(tender.description, 'om');
  const budget = Number(tender.budget) || 0;
  const deadline = toDate(tender.deadline);
  const status = tender.status || 'open';
  const isActive = tender.isActive !== false;

  let tenderId = Number(tender.id);
  const fields = {
    title_en, title_am, title_om, description_en, description_am, description_om,
    budget, deadline, status, is_active: isActive,
  };
  if (tenderId) {
    await collection('tenders').updateOne(
      { _id: tenderId },
      { $set: { ...fields, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    tenderId = await nextId('tenders');
    await collection('tenders').insertOne({ _id: tenderId, ...fields, created_at: new Date(), updated_at: new Date() });
  }

  return { id: String(tenderId), ...tender };
}

export async function deleteTender(id: string | number) {
  const tenderId = numericId(id);
  if (tenderId) await collection('tenders').deleteOne({ _id: tenderId });
  return { success: true };
}

// ---------------- INVENTORY ----------------
export async function getInventory() {
  const items = await collection('products')
    .find({ $or: [{ price_etb: { $ne: null } }, { stock_m3: { $ne: null } }] })
    .sort({ sort_order: 1, _id: 1 })
    .toArray();
  return items.map((inv) => ({
    id: Number(inv._id),
    materialName: { en: inv.name_en, am: inv.name_am, om: inv.name_om },
    price_in_m3: { en: `${Number(inv.price_etb || 0).toLocaleString('en-US')} ETB`, am: `${Number(inv.price_etb || 0).toLocaleString('en-US')} ብር`, om: `Qarshii ${Number(inv.price_etb || 0).toLocaleString('en-US')}` },
    stokeRemaining_in_m3: { en: `${Number(inv.stock_m3 || 0).toLocaleString('en-US')} m³`, am: `${Number(inv.stock_m3 || 0).toLocaleString('en-US')} ሜ³`, om: `${Number(inv.stock_m3 || 0).toLocaleString('en-US')} m³` },
  }));
}

export async function saveInventory(item: any) {
  const numeric = (value: any) => {
    const parsed = Number(String(value ?? '').replace(/[^0-9.]/g, ''));
    if (!Number.isFinite(parsed) || parsed < 0) throw new Error('Price and stock must be non-negative numbers');
    return parsed;
  };
  const price = numeric(tVal(item.price_in_m3, 'en'));
  const stock = numeric(tVal(item.stokeRemaining_in_m3, 'en'));
  let id = Number(item.id);
  const name = {
    name_en: tVal(item.materialName, 'en'),
    name_am: tVal(item.materialName, 'am'),
    name_om: tVal(item.materialName, 'om'),
  };
  if (id) {
    await collection('products').updateOne(
      { _id: id },
      { $set: { ...name, price_etb: price, stock_m3: stock, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    id = await nextId('products');
    await collection('products').insertOne({
      _id: id, ...name, description_en: '', description_am: '', description_om: '',
      category: 'materials', image: '', price_etb: price, stock_m3: stock,
      sort_order: 0, images: [], created_at: new Date(), updated_at: new Date(),
    });
  }

  return { id, ...(await getInventory()).find((row) => row.id === id) };
}

export async function deleteInventory(id: string | number) {
  const productId = numericId(id);
  if (productId) {
    await collection('products').updateOne(
      { _id: productId },
      { $set: { price_etb: null, stock_m3: null, updated_at: new Date() } },
    );
  }
  return { success: true };
}

// ---------------- NEWS ----------------
export async function getNews() {
  const news = await collection('news').find({}).sort({ date: -1, _id: -1 }).toArray();
  return news.map((n) => ({
    id: String(n._id),
    title: { en: n.title_en, am: n.title_am, om: n.title_om },
    excerpt: { en: n.excerpt_en, am: n.excerpt_am, om: n.excerpt_om },
    content: { en: n.content_en, am: n.content_am, om: n.content_om },
    author: n.author,
    date: formatDate(n.date),
    category: n.category,
    image: typeof n.image === 'string' && n.image.startsWith('📰') ? '' : n.image,
    readTime: n.read_time,
    isActive: Boolean(n.is_active),
    featured: Boolean(n.featured),
  }));
}

export async function saveNews(article: any) {
  const title_en = tVal(article.title, 'en');
  const title_am = tVal(article.title, 'am');
  const title_om = tVal(article.title, 'om');
  const excerpt_en = tVal(article.excerpt, 'en');
  const excerpt_am = tVal(article.excerpt, 'am');
  const excerpt_om = tVal(article.excerpt, 'om');
  const content_en = tVal(article.content, 'en');
  const content_am = tVal(article.content, 'am');
  const content_om = tVal(article.content, 'om');
  const author = article.author || 'Admin';
  const date = toDate(article.date) || new Date();
  const category = article.category || 'company';
  const image = article.image || '';
  const readTime = article.readTime || '3 min read';
  const isActive = article.isActive !== false;
  const featured = Boolean(article.featured);

  let id = Number(article.id);
  const fields = {
    title_en, title_am, title_om, excerpt_en, excerpt_am, excerpt_om,
    content_en, content_am, content_om, author, date, category,
    image, read_time: readTime, is_active: isActive, featured,
  };
  if (id) {
    await collection('news').updateOne(
      { _id: id },
      { $set: { ...fields, updated_at: new Date() } },
      { upsert: true },
    );
  } else {
    id = await nextId('news');
    await collection('news').insertOne({ _id: id, ...fields, created_at: new Date(), updated_at: new Date() });
  }

  return { id: String(id), ...article };
}

export async function deleteNews(id: string | number) {
  const newsId = numericId(id);
  if (newsId) await collection('news').deleteOne({ _id: newsId });
  return { success: true };
}

// ---------------- HOME CONTENT ----------------
export async function getHomeData() {
  const [whyRows, products, inventory] = await Promise.all([
    collection('content_features')
      .find({ section: 'home' })
      .sort({ sort_order: 1, _id: 1 })
      .toArray(),
    getProducts(),
    getInventory(),
  ]);
  const whyChoose = whyRows.map((w) => ({
    id: String(w.id ?? w._id),
    icon: w.icon,
    title: { en: w.title_en, am: w.title_am, om: w.title_om },
    description: { en: w.description_en, am: w.description_am, om: w.description_om },
  }));

  return {
    hero: homeConfig.hero,
    stats: getSectionStats('home', false),
    whyChoose,
    cta: homeConfig.cta,
    learnMore: homeConfig.learnMore,
    products,
    inventory,
  };
}

// ---------------- AUTH ----------------
export async function authenticateUser(email: string, password: string) {
  const user = await collection('users').findOne({ email, is_active: true });
  if (!user) return null;
  if (!(await bcrypt.compare(password, user.password_hash))) return null;
  await collection('users').updateOne({ _id: user._id }, { $set: { last_login: new Date() } });

  let permissions = user.permissions || [];
  if (typeof permissions === 'string') permissions = JSON.parse(permissions);
  return {
    id: String(user._id),
    email: user.email,
    name: user.name,
    role: user.role,
    profileImage: user.profile_image || null,
    permissions: Array.isArray(permissions) ? permissions : [],
    authVersion: Number(user.auth_version),
  };
}
