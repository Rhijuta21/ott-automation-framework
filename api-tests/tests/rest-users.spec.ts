import { test, expect, createUser, deleteUser, randomUsername } from '../fixtures/apiClient';

/**
 * /Users/* CRUD contract. Jellyfin has no self-service registration
 * (confirmed live: no such route exists anywhere in its OpenAPI spec) --
 * /Users/New is the real, admin-only equivalent a signup form's backend
 * would call.
 */
test.describe('REST: Users', () => {
  test('POST /Users/New creates a user with sane defaults', async ({ adminApi }) => {
    const username = randomUsername();
    const createRes = await adminApi.post('/Users/New', { data: { Name: username } });
    expect(createRes.status()).toBe(200);
    const user = await createRes.json();

    try {
      expect(user.Name).toBe(username);
      // Brand-new users default to full, unrestricted access (confirmed
      // live) -- any lockdown has to be applied explicitly afterward.
      expect(user.Policy.EnableAllFolders).toBe(true);
      expect(user.Policy.MaxActiveSessions).toBe(0);
      expect(user.Policy.IsAdministrator).toBe(false);
    } finally {
      await deleteUser(adminApi, user.Id);
    }
  });

  test('creating a second user with the same name is rejected', async ({ adminApi }) => {
    const username = randomUsername();
    const first = await adminApi.post('/Users/New', { data: { Name: username } });
    expect(first.status()).toBe(200);
    const firstUser = await first.json();

    try {
      const second = await adminApi.post('/Users/New', { data: { Name: username } });
      expect(second.status()).toBe(400);
    } finally {
      await deleteUser(adminApi, firstUser.Id);
    }
  });

  test('GET /Users/{id} for a well-formed but nonexistent id returns 404', async ({ adminApi }) => {
    const res = await adminApi.get('/Users/ffffffffffffffffffffffffffffffff');
    expect(res.status()).toBe(404);
  });

  test('admin can set a brand-new user\'s password without supplying the current one', async ({ adminApi }) => {
    const username = randomUsername();
    const createRes = await adminApi.post('/Users/New', { data: { Name: username } });
    const user = await createRes.json();

    try {
      const pwRes = await adminApi.post(`/Users/${user.Id}/Password`, {
        data: { ResetPassword: false, CurrentPw: '', NewPw: 'QaApiPass123!' },
      });
      expect(pwRes.status()).toBe(204);
    } finally {
      await deleteUser(adminApi, user.Id);
    }
  });

  test('POST /Users/{id}/Policy rejects an incomplete policy object', async ({ adminApi }) => {
    const username = randomUsername();
    const userId = await createUser(adminApi, username, 'QaApiPass123!');

    try {
      // Missing AuthenticationProviderId / PasswordResetProviderId -- confirmed
      // live this 400s with "...field is required" rather than silently
      // defaulting them.
      const res = await adminApi.post(`/Users/${userId}/Policy`, {
        data: { IsAdministrator: false, EnableAllFolders: true },
      });
      expect(res.status()).toBe(400);
    } finally {
      await deleteUser(adminApi, userId);
    }
  });

  test('DELETE /Users/{id} actually removes the user', async ({ adminApi }) => {
    const username = randomUsername();
    const userId = await createUser(adminApi, username, 'QaApiPass123!');

    const deleteRes = await adminApi.delete(`/Users/${userId}`);
    expect(deleteRes.status()).toBe(204);

    const getRes = await adminApi.get(`/Users/${userId}`);
    expect(getRes.status()).toBe(404);
  });
});
