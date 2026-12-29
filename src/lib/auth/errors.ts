export function isAuthError(err?: string | null): boolean {
  if (!err) return false;
  return (
    err.includes('Unauthorized') ||
    err.includes('Valid session required') ||
    err.includes('signed-in account changed')
  );
}
