export const DEFAULT_SUPER_ADMIN_EMAIL = 'bassirousikirou59@gmail.com';

export function getSuperAdminEmail(): string {
  return (process.env.SUPER_ADMIN_EMAIL || DEFAULT_SUPER_ADMIN_EMAIL).trim().toLowerCase();
}

export function isSuperAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return email.trim().toLowerCase() === getSuperAdminEmail();
}
