export function isProductionEnv(): boolean {
  if (process.env.NODE_ENV === 'production') return true;
  if (typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.PROD)) {
    // Allow local test runner (`node --test`) where NODE_ENV is not 'production'
    if (process.env.NODE_ENV === 'test') return false;
    return true;
  }
  return false;
}
