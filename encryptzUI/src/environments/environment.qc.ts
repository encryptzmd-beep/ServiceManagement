// The QC site (https://qc.encryptz.in, build configuration "qc"). It is an application made by the
// Server Manager: its nginx passes /api/<path> to the API as /<path>, so the UI calls /api/api/... and
// /api/hubs/... there. The live site (environment.ts) passes the path unchanged and has no prefix.
export const environment = {
  production: false,
  apiUrl: '/api',
};
