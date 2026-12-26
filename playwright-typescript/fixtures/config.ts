// No real credential defaults are committed here -- CI gets every value
// from setup-jellyfin's composite action (which exports what
// provision-jellyfin.mjs actually set up that run into $GITHUB_ENV);
// local dev gets them the same way by exporting the same env vars after
// running `node docker/provision-jellyfin.mjs` once (see README).
export const config = {
  baseUrl: process.env.JELLYFIN_BASE_URL ?? 'http://localhost:8096',
  adminUsername: process.env.JELLYFIN_ADMIN_USER ?? 'admin',
  adminPassword: process.env.JELLYFIN_ADMIN_PASSWORD ?? '',
  adminApiKey: process.env.JELLYFIN_ADMIN_API_KEY ?? '',
  moviesLibraryName: 'Movies',
};
