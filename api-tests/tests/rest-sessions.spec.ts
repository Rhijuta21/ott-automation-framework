import { test, expect, mediaBrowserHeader, createUser, deleteUser, randomUsername } from '../fixtures/apiClient';

/**
 * Policy.MaxActiveSessions enforcement. Confirmed live: Jellyfin enforces
 * this for real at login time -- a second device's AuthenticateByName
 * attempt gets a genuine 403 while the limit is already reached, and the
 * slot only frees on an explicit /Sessions/Logout, not merely by going
 * idle. This is session-level enforcement (login rejected), not a separate
 * "concurrent streams" cap -- Jellyfin has no such distinct limit.
 */
test.describe('REST: Sessions and MaxActiveSessions', () => {
  test('a second device is rejected with 403 while the session limit is reached, and freed on logout', async ({
    adminApi,
    request,
    baseURL,
  }) => {
    const username = randomUsername();
    const password = 'QaApiSession123!';
    const userId = await createUser(adminApi, username, password);

    try {
      const policyRes = await adminApi.get(`/Users/${userId}`);
      const user = await policyRes.json();
      const setMaxRes = await adminApi.post(`/Users/${userId}/Policy`, {
        data: { ...user.Policy, MaxActiveSessions: 1 },
      });
      expect(setMaxRes.status()).toBe(204);

      const loginA = await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader({ deviceId: 'qa-device-a' }) },
        data: { Username: username, Pw: password },
      });
      expect(loginA.status()).toBe(200);
      const tokenA = (await loginA.json()).AccessToken;

      const loginB = await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader({ deviceId: 'qa-device-b' }) },
        data: { Username: username, Pw: password },
      });
      expect(loginB.status()).toBe(403);

      const logoutRes = await request.post(`${baseURL}/Sessions/Logout`, {
        headers: { Authorization: mediaBrowserHeader({ token: tokenA, deviceId: 'qa-device-a' }) },
      });
      expect(logoutRes.status()).toBe(204);

      const loginBRetry = await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader({ deviceId: 'qa-device-b' }) },
        data: { Username: username, Pw: password },
      });
      expect(loginBRetry.status()).toBe(200);
    } finally {
      await deleteUser(adminApi, userId);
    }
  });

  test('GET /Sessions lists only genuinely active sessions for a given user', async ({ adminApi, request, baseURL }) => {
    const username = randomUsername();
    const password = 'QaApiSession123!';
    const userId = await createUser(adminApi, username, password);

    try {
      const sessionsBefore = await adminApi.get('/Sessions');
      const beforeCount = (await sessionsBefore.json()).filter((s: any) => s.UserId === userId).length;
      expect(beforeCount).toBe(0);

      await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader({ deviceId: 'qa-device-sessioncheck' }) },
        data: { Username: username, Pw: password },
      });

      const sessionsAfter = await adminApi.get('/Sessions');
      const afterCount = (await sessionsAfter.json()).filter((s: any) => s.UserId === userId).length;
      expect(afterCount).toBeGreaterThanOrEqual(1);
    } finally {
      await deleteUser(adminApi, userId);
    }
  });
});
