import { test as base, APIRequestContext } from '@playwright/test';

// Set by setup-jellyfin's composite action in CI, or by exporting the
// value provision-jellyfin.mjs prints for a local Jellyfin instance.
export const ADMIN_API_KEY = process.env.JELLYFIN_ADMIN_API_KEY ?? '';

/**
 * Jellyfin 12.4 rejects both the legacy `X-Emby-Token` header and `api_key`
 * query param on this install (confirmed live) -- every call, including
 * login itself, must carry a MediaBrowser-scheme Authorization header;
 * only the Token attribute differs between an API-key call and a
 * logged-in user call. Device/DeviceId are required even for calls that
 * don't otherwise care who's asking (confirmed live: omitting them 400s).
 */
export function mediaBrowserHeader(opts: { token?: string; deviceId?: string } = {}): string {
  const deviceId = opts.deviceId ?? 'qa-api-runner-001';
  const base = `MediaBrowser Client="ott-api-tests", Device="qa-api-runner", DeviceId="${deviceId}", Version="1.0.0"`;
  return opts.token ? `${base}, Token="${opts.token}"` : base;
}

type Fixtures = {
  /** A fresh API context authenticated as the server admin (via the static API key). */
  adminApi: APIRequestContext;
};

export const test = base.extend<Fixtures>({
  adminApi: async ({ playwright, baseURL }, use) => {
    const context = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { Authorization: mediaBrowserHeader({ token: ADMIN_API_KEY }) },
    });
    await use(context);
    await context.dispose();
  },
});

export { expect } from '@playwright/test';

let counter = 0;

export function randomUsername(): string {
  counter += 1;
  return `qa_api_user_${Date.now()}_${counter}`;
}

export async function createUser(adminApi: APIRequestContext, name: string, password: string): Promise<string> {
  const createRes = await adminApi.post('/Users/New', { data: { Name: name } });
  if (!createRes.ok()) throw new Error(`POST /Users/New failed: ${createRes.status()}`);
  const user = await createRes.json();
  const pwRes = await adminApi.post(`/Users/${user.Id}/Password`, {
    data: { ResetPassword: false, CurrentPw: '', NewPw: password },
  });
  if (!pwRes.ok()) throw new Error(`POST /Users/${user.Id}/Password failed: ${pwRes.status()}`);
  return user.Id as string;
}

export async function deleteUser(adminApi: APIRequestContext, userId: string): Promise<void> {
  await adminApi.delete(`/Users/${userId}`);
}
