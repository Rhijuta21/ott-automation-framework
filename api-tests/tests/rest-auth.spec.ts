import { test, expect, mediaBrowserHeader, ADMIN_API_KEY, createUser, deleteUser } from '../fixtures/apiClient';

/**
 * POST /Users/AuthenticateByName and the Authorization header contract.
 * Confirmed live this session: both the legacy `X-Emby-Token` header and
 * the `api_key` query-string param (both valid in older Jellyfin/Emby docs)
 * are rejected by this 12.4 install -- the MediaBrowser-scheme Authorization
 * header is the only thing that works, for every call including login.
 */
test.describe('REST: Authentication', () => {
  test('a legacy X-Emby-Token header is rejected even with a valid key', async ({ request, baseURL }) => {
    const res = await request.get(`${baseURL}/System/Info`, {
      headers: { 'X-Emby-Token': ADMIN_API_KEY },
    });
    expect(res.status()).toBe(401);
  });

  test('a legacy api_key query param is rejected even with a valid key', async ({ request, baseURL }) => {
    const res = await request.get(`${baseURL}/System/Info?api_key=${ADMIN_API_KEY}`);
    expect(res.status()).toBe(401);
  });

  test('the MediaBrowser Authorization header with a valid API key succeeds', async ({ request, baseURL }) => {
    const res = await request.get(`${baseURL}/System/Info`, {
      headers: { Authorization: mediaBrowserHeader({ token: ADMIN_API_KEY }) },
    });
    expect(res.status()).toBe(200);
  });

  test('AuthenticateByName requires the Client/Device/DeviceId/Version attributes even for login itself', async ({
    request,
    baseURL,
  }) => {
    // No Authorization header at all.
    const res = await request.post(`${baseURL}/Users/AuthenticateByName`, {
      data: { Username: 'admin', Pw: 'wrong' },
    });
    expect(res.status()).toBe(400);
  });

  test('AuthenticateByName with a correct password succeeds and returns a usable AccessToken', async ({
    adminApi,
    request,
    baseURL,
  }) => {
    const username = `qa_api_authcheck_${Date.now()}`;
    const password = 'QaApiAuth123!';
    const userId = await createUser(adminApi, username, password);

    try {
      const res = await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader() },
        data: { Username: username, Pw: password },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      expect(body.AccessToken).toBeTruthy();
      expect(body.User.Name).toBe(username);

      const verifyRes = await request.get(`${baseURL}/System/Info`, {
        headers: { Authorization: mediaBrowserHeader({ token: body.AccessToken }) },
      });
      expect(verifyRes.status()).toBe(200);
    } finally {
      await deleteUser(adminApi, userId);
    }
  });

  test('AuthenticateByName with a wrong password is rejected', async ({ adminApi, request, baseURL }) => {
    const username = `qa_api_authfail_${Date.now()}`;
    const userId = await createUser(adminApi, username, 'CorrectPassword123!');

    try {
      const res = await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader() },
        data: { Username: username, Pw: 'WrongPassword123!' },
      });
      expect(res.status()).toBe(401);
    } finally {
      await deleteUser(adminApi, userId);
    }
  });
});
