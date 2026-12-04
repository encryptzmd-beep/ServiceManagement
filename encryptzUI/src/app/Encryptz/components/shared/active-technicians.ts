/**
 * The technicians a job can be assigned to: an inactive one (Technicians > Deactivate, or
 * Edit > Status "Inactive") is left out. The API refuses such an assignment too.
 */
export function activeOnly<T = any>(technicians: T[]): T[] {
  return (technicians ?? []).filter(t => (t as { isActive?: boolean | null })?.isActive !== false);
}
