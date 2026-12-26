import { test, expect, mediaBrowserHeader, createUser, deleteUser, randomUsername } from '../fixtures/apiClient';

/**
 * Homestead plugin API contract. Confirmed live this session:
 *   - Its endpoints require a real logged-in user's session token, not the
 *     admin API key (401 with the key, even for an admin account).
 *   - MaxParentalRating on /plugins/homestead/create takes the rating's
 *     numeric SCORE as a string ("0" for G/TV-G/Approved, "10" for
 *     PG/TV-PG, per GET /plugins/homestead/ratings), not the label itself
 *     -- "G" 400s with "That isn't an age limit."
 *   - Sub-profiles it creates are real, separate Jellyfin user accounts
 *     named "<master>_<profileName>", not virtual records.
 */
test.describe('REST: Homestead Plugin', () => {
  test('GET /plugins/homestead/ratings exposes the score-to-label mapping', async ({ adminApi, request, baseURL }) => {
    const username = randomUsername();
    const password = 'QaApiHomestead123!';
    const userId = await createUser(adminApi, username, password);

    try {
      const loginRes = await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader() },
        data: { Username: username, Pw: password },
      });
      const token = (await loginRes.json()).AccessToken;

      const res = await request.get(`${baseURL}/plugins/homestead/ratings`, {
        headers: { Authorization: mediaBrowserHeader({ token }) },
      });
      expect(res.status()).toBe(200);
      const body = await res.json();
      const gRating = body.Ratings.find((r: any) => r.Labels.includes('G'));
      expect(gRating.Score).toBe(0);
    } finally {
      await deleteUser(adminApi, userId);
    }
  });

  test('admin API key alone is rejected by Homestead endpoints', async ({ adminApi }) => {
    const res = await adminApi.get('/plugins/homestead/list');
    expect(res.status()).toBe(401);
  });

  test('creating a sub-profile with a rating label instead of a score is rejected', async ({
    adminApi,
    request,
    baseURL,
  }) => {
    const username = randomUsername();
    const password = 'QaApiHomestead123!';
    const userId = await createUser(adminApi, username, password);

    try {
      const loginRes = await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader() },
        data: { Username: username, Pw: password },
      });
      const token = (await loginRes.json()).AccessToken;

      const res = await request.post(`${baseURL}/plugins/homestead/create`, {
        headers: { Authorization: mediaBrowserHeader({ token }) },
        data: { ProfileName: 'InvalidRatingProfile', ProfileType: 'Restricted', MaxParentalRating: 'G' },
      });
      expect(res.status()).toBe(400);
    } finally {
      await deleteUser(adminApi, userId);
    }
  });

  test('a sub-profile created via the plugin is a real, separate Users row', async ({ adminApi, request, baseURL }) => {
    const username = randomUsername();
    const password = 'QaApiHomestead123!';
    const profileName = `KidProfile_${Date.now()}`;
    const userId = await createUser(adminApi, username, password);
    let subProfileId: string | undefined;

    try {
      const loginRes = await request.post(`${baseURL}/Users/AuthenticateByName`, {
        headers: { Authorization: mediaBrowserHeader() },
        data: { Username: username, Pw: password },
      });
      const token = (await loginRes.json()).AccessToken;

      const createRes = await request.post(`${baseURL}/plugins/homestead/create`, {
        headers: { Authorization: mediaBrowserHeader({ token }) },
        data: { ProfileName: profileName, ProfileType: 'Restricted', MaxParentalRating: '0' },
      });
      expect(createRes.status()).toBe(200);
      subProfileId = (await createRes.json()).ProfileUserId;

      const getRes = await adminApi.get(`/Users/${subProfileId}`);
      expect(getRes.status()).toBe(200);
      const subProfileUser = await getRes.json();
      expect(subProfileUser.Name).toBe(`${username}_${profileName}`);
    } finally {
      if (subProfileId) await deleteUser(adminApi, subProfileId);
      await deleteUser(adminApi, userId);
    }
  });
});
