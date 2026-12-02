import bcrypt from 'bcryptjs';
import { collection, nextId } from '@/lib/db';
import type { AdminRole, AdminUser } from '@/lib/auth';
import { USER_MODULES, type UserModule } from '@/lib/user-permissions';

export type ManagedUser = {
  id: string; name: string; email: string; role: AdminRole; profileImage: string | null;
  isActive: boolean; permissions: string[]; createdAt: string; updatedAt: string; lastLogin: string | null;
};

function parsePermissions(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).filter((entry) => USER_MODULES.includes(entry as UserModule));
  if (typeof value === 'string') {
    try { return parsePermissions(JSON.parse(value)); } catch { return []; }
  }
  return [];
}

function dateString(value: unknown): string {
  if (!value) return '';
  return value instanceof Date ? value.toISOString() : String(value);
}

function parseId(value: number | string): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function duplicateEmailError() {
  const error: any = new Error('An account with this email already exists.');
  error.code = 'ER_DUP_ENTRY';
  return error;
}

function serializeUser(row: any): ManagedUser {
  return {
    id: String(row._id), name: row.name, email: row.email, role: row.role,
    profileImage: row.profile_image || null, isActive: Boolean(row.is_active),
    permissions: parsePermissions(row.permissions), createdAt: dateString(row.created_at),
    updatedAt: dateString(row.updated_at), lastLogin: row.last_login ? dateString(row.last_login) : null,
  };
}

export async function listUsers(): Promise<ManagedUser[]> {
  const rows = await collection('users').find({}).sort({ created_at: -1, _id: -1 }).toArray();
  return rows.map(serializeUser);
}

export async function findUser(id: number | string): Promise<ManagedUser | null> {
  const userId = parseId(id);
  if (!userId) return null;
  const row = await collection('users').findOne({ _id: userId });
  return row ? serializeUser(row) : null;
}

function assertRoleAllowed(actor: AdminUser, role: AdminRole) {
  if (!['super_admin', 'admin', 'editor'].includes(role)) throw new Error('Invalid role.');
  if (actor.role === 'admin' && role !== 'editor') throw new Error('Admins may only assign the Editor/Staff role.');
  if (actor.role !== 'super_admin' && actor.role !== 'admin') throw new Error('You cannot manage user roles.');
}

function validateIdentity(name: unknown, email: unknown) {
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (cleanName.length < 2 || cleanName.length > 255) throw new Error('Name must be between 2 and 255 characters.');
  if (cleanEmail.length > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) throw new Error('Enter a valid email address.');
  return { name: cleanName, email: cleanEmail };
}

function validatePermissions(role: AdminRole, raw: unknown, actor: AdminUser): string[] {
  const requested = parsePermissions(raw);
  if (role !== 'editor') {
    if (requested.length) throw new Error('Module permissions apply to Editor/Staff accounts only.');
    return [];
  }
  if (actor.role !== 'super_admin' && actor.role !== 'admin') throw new Error('You cannot assign module permissions.');
  if (Array.isArray(raw) && raw.some((entry) => !USER_MODULES.includes(String(entry) as UserModule))) throw new Error('One or more module permissions are invalid.');
  return [...new Set(requested)];
}

async function audit(actor: AdminUser, target: { id?: number | string; name: string; email: string }, action: string, details: Record<string, unknown> = {}) {
  await collection('admin_audit_log').insertOne({
    _id: await nextId('admin_audit_log'),
    actor_user_id: parseId(actor.id),
    actor_name: actor.name,
    actor_email: actor.email,
    target_user_id: target.id ? parseId(target.id) : null,
    target_name: target.name,
    target_email: target.email,
    action,
    details,
    created_at: new Date(),
  });
}

async function assertSuperAdminRemains(target: any) {
  if (target.role !== 'super_admin' || !target.is_active) return;
  const active = await collection('users').countDocuments({ role: 'super_admin', is_active: true });
  if (active <= 1) throw new Error('The last active Super Admin cannot be deactivated, demoted, or deleted.');
}

export async function createUser(actor: AdminUser, input: any) {
  const { name, email } = validateIdentity(input.name, input.email);
  const role = String(input.role || 'editor') as AdminRole;
  assertRoleAllowed(actor, role);
  const permissions = validatePermissions(role, input.permissions, actor);
  const password = String(input.password || '');
  if (password.length < 12 || !/[a-z]/i.test(password) || !/\d/.test(password)) throw new Error('Password must be at least 12 characters and include a number.');
  const hash = await bcrypt.hash(password, 12);
  if (await collection('users').findOne({ email })) throw duplicateEmailError();

  const userId = await nextId('users');
  const now = new Date();
  try {
    await collection('users').insertOne({
      _id: userId, name, email, password_hash: hash, role, profile_image: null,
      is_active: input.isActive !== false, permissions, auth_version: 1,
      last_login: null, created_at: now, updated_at: now,
    });
  } catch (error: any) {
    if (error?.code === 11000) throw duplicateEmailError();
    throw error;
  }
  await audit(actor, { id: userId, name, email }, 'user.created', { role, isActive: input.isActive !== false });
  return findUser(userId);
}

export async function updateUser(actor: AdminUser, id: number | string, input: any) {
  const userId = parseId(id);
  if (!userId) throw new Error('User not found.');
  const current = await collection('users').findOne({ _id: userId });
  if (!current) throw new Error('User not found.');
  if (String(actor.id) === String(id) && input.role !== undefined) throw new Error('Change your own role through another Super Admin.');
  if (String(actor.id) === String(id) && input.isActive === false) throw new Error('You cannot deactivate your own account.');
  if (actor.role === 'admin' && current.role !== 'editor') throw new Error('Admins may only manage Editor/Staff accounts.');
  const name = input.name === undefined ? current.name : validateIdentity(input.name, current.email).name;
  const email = input.email === undefined ? current.email : validateIdentity(current.name, input.email).email;
  const role = input.role === undefined ? current.role as AdminRole : String(input.role) as AdminRole;
  assertRoleAllowed(actor, role);
  if (actor.role === 'admin' && role !== 'editor') throw new Error('Admins may not grant elevated roles.');
  const permissions = input.permissions === undefined ? undefined : validatePermissions(role, input.permissions, actor);
  const isActive = input.isActive === undefined ? Boolean(current.is_active) : Boolean(input.isActive);
  if (current.role === 'super_admin' && (role !== 'super_admin' || !isActive)) await assertSuperAdminRemains(current);
  const roleChanged = role !== current.role;
  const statusChanged = isActive !== Boolean(current.is_active);

  if (email !== current.email && await collection('users').findOne({ email, _id: { $ne: userId } })) {
    throw duplicateEmailError();
  }

  const update: Record<string, any> = { name, email, role, is_active: isActive, updated_at: new Date() };
  if (permissions !== undefined) update.permissions = permissions;
  else if (role !== 'editor') update.permissions = [];

  const changes: Record<string, any> = { $set: update };
  if (roleChanged || statusChanged) changes.$inc = { auth_version: 1 };
  try {
    await collection('users').updateOne({ _id: userId }, changes);
  } catch (error: any) {
    if (error?.code === 11000) throw duplicateEmailError();
    throw error;
  }

  const target = { id, name, email };
  if (roleChanged) await audit(actor, target, 'user.role_changed', { from: current.role, to: role });
  if (statusChanged) await audit(actor, target, isActive ? 'user.activated' : 'user.deactivated');
  if (name !== current.name || email !== current.email || (permissions !== undefined && !roleChanged)) {
    await audit(actor, target, 'user.profile_updated', { fields: [
      ...(name !== current.name ? ['name'] : []), ...(email !== current.email ? ['email'] : []), ...(permissions !== undefined ? ['permissions'] : []),
    ] });
  }
  return findUser(userId);
}

export async function removeUser(actor: AdminUser, id: number | string) {
  if (actor.role !== 'super_admin') throw new Error('Only a Super Admin may permanently delete accounts.');
  if (String(actor.id) === String(id)) throw new Error('You cannot delete your own account.');
  const userId = parseId(id);
  if (!userId) throw new Error('User not found.');
  const current = await collection('users').findOne({ _id: userId });
  if (!current) throw new Error('User not found.');
  await assertSuperAdminRemains(current);
  await audit(actor, { id, name: current.name, email: current.email }, 'user.deleted');
  await collection('users').deleteOne({ _id: userId });
  await collection('admin_audit_log').updateMany({ actor_user_id: userId }, { $set: { actor_user_id: null } });
  await collection('admin_audit_log').updateMany({ target_user_id: userId }, { $set: { target_user_id: null } });
}

export async function resetUserPassword(actor: AdminUser, id: number | string, password: string) {
  if (String(actor.id) === String(id)) throw new Error('Use your account settings to change your own password.');
  if (password.length < 12 || !/[a-z]/i.test(password) || !/\d/.test(password)) throw new Error('Password must be at least 12 characters and include a number.');
  const userId = parseId(id);
  if (!userId) throw new Error('User not found.');
  const current = await collection('users').findOne({ _id: userId });
  if (!current) throw new Error('User not found.');
  if (actor.role === 'admin' && current.role !== 'editor') throw new Error('Admins may only reset Editor/Staff passwords.');
  const hash = await bcrypt.hash(password, 12);
  await collection('users').updateOne(
    { _id: userId },
    { $set: { password_hash: hash, updated_at: new Date() }, $inc: { auth_version: 1 } },
  );
  await audit(actor, { id, name: current.name, email: current.email }, 'user.password_reset');
}

export async function updateOwnProfile(actor: AdminUser, input: any) {
  const { name, email } = validateIdentity(input.name, input.email);
  const userId = parseId(actor.id);
  if (!userId) throw new Error('User not found.');
  if (await collection('users').findOne({ email, _id: { $ne: userId } })) throw duplicateEmailError();
  await collection('users').updateOne({ _id: userId }, { $set: { name, email, updated_at: new Date() } });
  await audit(actor, { id: actor.id, name, email }, 'user.profile_updated', { fields: ['name', 'email'] });
  return findUser(userId);
}

export async function changeOwnPassword(actor: AdminUser, currentPassword: string, newPassword: string) {
  if (newPassword.length < 12 || !/[a-z]/i.test(newPassword) || !/\d/.test(newPassword)) throw new Error('New password must be at least 12 characters and include a number.');
  const userId = parseId(actor.id);
  if (!userId) throw new Error('User not found.');
  const current = await collection('users').findOne({ _id: userId });
  if (!current || !(await bcrypt.compare(currentPassword, current.password_hash))) throw new Error('Current password is incorrect.');
  const hash = await bcrypt.hash(newPassword, 12);
  await collection('users').updateOne(
    { _id: userId },
    { $set: { password_hash: hash, updated_at: new Date() }, $inc: { auth_version: 1 } },
  );
  await audit(actor, { id: actor.id, name: actor.name, email: actor.email }, 'user.password_changed');
  const updated = await findUser(userId);
  if (!updated) throw new Error('Account no longer exists.');
  return { ...updated, authVersion: Number(current.auth_version || 1) + 1 };
}

export async function setUserImage(actor: AdminUser, id: number | string, profileImage: string | null) {
  const userId = parseId(id);
  if (!userId) throw new Error('User not found.');
  const current = await collection('users').findOne({ _id: userId });
  if (!current) throw new Error('User not found.');
  if (actor.role === 'editor' && String(actor.id) !== String(id)) throw new Error('You may only update your own profile picture.');
  if (actor.role === 'admin' && current.role !== 'editor' && String(actor.id) !== String(id)) throw new Error('Admins may only manage Editor/Staff profile images.');
  await collection('users').updateOne({ _id: userId }, { $set: { profile_image: profileImage, updated_at: new Date() } });
  await audit(actor, { id, name: current.name, email: current.email }, profileImage ? 'user.picture_changed' : 'user.picture_removed');
  return current.profile_image as string | null;
}

function normalizeDetails(details: unknown) {
  if (typeof details === 'string') {
    try { return JSON.parse(details); } catch { return {}; }
  }
  return details || {};
}

export async function listAuditEvents(limit = 100) {
  const rows = await collection('admin_audit_log')
    .find({})
    .sort({ created_at: -1, _id: -1 })
    .limit(Math.min(Math.max(limit, 1), 200))
    .toArray();
  return rows.map((row) => ({
    id: row._id,
    actorName: row.actor_name,
    actorEmail: row.actor_email,
    targetName: row.target_name,
    targetEmail: row.target_email,
    action: row.action,
    details: normalizeDetails(row.details),
    createdAt: row.created_at,
  }));
}

export async function listOwnAuditEvents(userId: string | number, limit = 12) {
  const actorId = parseId(userId);
  if (!actorId) return [];
  const rows = await collection('admin_audit_log')
    .find({ actor_user_id: actorId })
    .sort({ created_at: -1, _id: -1 })
    .limit(Math.min(Math.max(limit, 1), 50))
    .toArray();
  return rows.map((row) => ({
    id: row._id,
    targetName: row.target_name,
    targetEmail: row.target_email,
    action: row.action,
    details: normalizeDetails(row.details),
    createdAt: row.created_at,
  }));
}
