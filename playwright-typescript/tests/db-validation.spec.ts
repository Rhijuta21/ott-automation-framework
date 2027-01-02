import { test, expect } from '@playwright/test';
import { JellyfinApiClient } from '../fixtures/jellyfinApiClient';
import { LoginPage } from '../pages/LoginPage';
import { HomePage } from '../pages/HomePage';
import { randomAccount, randomProfileName } from '../test-data/userFactory';
import * as db from '../../database-validation/db';

/**
 * Database validation layer -- queries Jellyfin's real SQLite DB directly
 * (not through its REST API) to confirm API-level actions actually persist
 * correctly at the storage layer, the same "trust but verify the DB"
 * discipline as the banking project's db.ts suite.
 *
 * Jellyfin's container has no JVM and no sqlite3 CLI (confirmed live) --
 * unlike ParaBank's in-container SqlRunner trick, db.ts copies the live
 * .db/-wal/-shm files out and queries them with Node's built-in
 * node:sqlite. See database-validation/db.ts for the WAL-consistency note.
 */
test.describe('Database Validation', () => {
  test('a newly created user is persisted in the Users table', async () => {
    const admin = await JellyfinApiClient.forAdmin();
    const account = randomAccount();
    let userId: string | undefined;

    try {
      expect(db.userExists(account.username)).toBe(false);
      const created = await admin.createUser(account.username, account.password);
      userId = created.id;
      expect(db.userExists(account.username)).toBe(true);
    } finally {
      if (userId) await admin.deleteUser(userId);
      await admin.dispose();
    }
  });

  test('MaxActiveSessions set via the Policy API is persisted in the Users table', async () => {
    const admin = await JellyfinApiClient.forAdmin();
    const account = randomAccount();
    let userId: string | undefined;

    try {
      const created = await admin.createUser(account.username, account.password);
      userId = created.id;
      expect(db.getUserMaxActiveSessions(account.username)).toBe(0);

      await admin.setMaxActiveSessions(userId, 1);
      expect(db.getUserMaxActiveSessions(account.username)).toBe(1);
    } finally {
      if (userId) await admin.deleteUser(userId);
      await admin.dispose();
    }
  });

  test('a Homestead sub-profile\'s MaxParentalRating is persisted in the Users table', async () => {
    const admin = await JellyfinApiClient.forAdmin();
    const masterAccount = randomAccount();
    const profileName = randomProfileName();
    let masterUserId: string | undefined;
    let subProfileUserId: string | undefined;

    try {
      const created = await admin.createUser(masterAccount.username, masterAccount.password);
      masterUserId = created.id;
      const masterLogin = await admin.loginAs(masterAccount.username, masterAccount.password);
      const moviesLibraryId = await admin.getMoviesLibraryId();

      subProfileUserId = await admin.createHomesteadSubProfile(
        masterLogin.accessToken,
        profileName,
        '0',
        [moviesLibraryId],
      );

      // Homestead sub-profiles are named "<master>_<profileName>" (confirmed
      // live) -- that is the real row in the Users table, not a virtual record.
      expect(db.getUserMaxParentalRatingScore(`${masterAccount.username}_${profileName}`)).toBe(0);
    } finally {
      if (subProfileUserId) await admin.deleteUser(subProfileUserId);
      if (masterUserId) await admin.deleteUser(masterUserId);
      await admin.dispose();
    }
  });

  test('fixture content ratings match what the parental-control workflow depends on', () => {
    expect(db.getItemOfficialRating('QA-Synthetic-Clip')).toBe('G');
    expect(db.getItemOfficialRating('QA-Mature-Clip')).toBe('R');
  });

  test('playing a title records real UserData (PlayCount, LastPlayedDate) in the DB', async ({ page }) => {
    const admin = await JellyfinApiClient.forAdmin();
    const account = randomAccount();
    let userId: string | undefined;

    try {
      const created = await admin.createUser(account.username, account.password);
      userId = created.id;

      const loginPage = new LoginPage(page);
      await loginPage.open();
      await loginPage.login(account.username, account.password);

      const homePage = new HomePage(page);
      await homePage.open();

      expect(db.getPlaybackUserData(account.username, 'QA-Synthetic-Clip')).toBeNull();

      await homePage.playTitle('QA-Synthetic-Clip');

      // A flat sleep here raced Jellyfin's own playback-progress reporting
      // under CI load (confirmed live: the nightly run's retry attempt
      // found a real, non-null row, but playCount was still 0 -- the
      // report had started but not yet incremented the counter). Poll the
      // DB instead of guessing a fixed delay long enough for the worst case.
      await expect
        .poll(() => db.getPlaybackUserData(account.username, 'QA-Synthetic-Clip')?.playCount, {
          timeout: 15_000,
        })
        .toBeGreaterThanOrEqual(1);

      const userData = db.getPlaybackUserData(account.username, 'QA-Synthetic-Clip');
      expect(userData).not.toBeNull();
      expect(userData!.lastPlayedDate).not.toBeNull();
    } finally {
      // Same crash workaround as Workflow 1 -- give Jellyfin's background
      // UserDataChangeNotifier timer time to flush before the user row
      // disappears. 3s wasn't always enough margin under CI load --
      // confirmed live: the Jellyfin container itself segfaulted (exit
      // code 139), not just a slow assertion, matching this project's own
      // already-documented SIGSEGV bug (deleting a user shortly after that
      // user generates a playback event).
      await new Promise((resolve) => setTimeout(resolve, 8_000));
      if (userId) await admin.deleteUser(userId);
      await admin.dispose();
    }
  });
});
