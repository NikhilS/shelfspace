/**
 * Server-only bootstrap superadmin email.
 * Never imported by client bundles (`src/pages/**`, `src/hooks/**`, `src/components/**`).
 */
export const SUPERADMIN_EMAIL = (
  process.env.SUPERADMIN_EMAIL || 'nikhil.singhal@gmail.com'
)
  .trim()
  .toLowerCase();
