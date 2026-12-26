#!/usr/bin/env node
/**
 * One-shot provisioning for a freshly-booted Jellyfin container: completes
 * the startup wizard, creates the Movies library, generates and tags the
 * two fixture clips this entire test suite depends on, installs the
 * Homestead plugin, and issues the static admin API key every test config
 * references.
 *
 * Confirmed live: the ENTIRE flow -- wizard completion, admin creation,
 * library setup, plugin repository + install -- works via pure REST API
 * calls. No browser automation is needed anywhere in this script; an
 * earlier attempt at the raw /Startup/User route during manual exploration
 * hit an unexplained 404 and was worked around via the browser UI instead
 * -- re-tested from a genuinely fresh container with the fully-correct
 * MediaBrowser Authorization header, it returns 204 cleanly. That earlier
 * 404 was never root-caused and remains an open, unexplained finding from
 * that session, not a real limitation of this route.
 *
 * Idempotent: if the server already reports StartupWizardCompleted, the
 * wizard steps are skipped and only the library/fixtures/plugin/API-key
 * steps run (each individually checked before acting), so this is safe to
 * re-run against an already-provisioned instance.
 *
 * Usage: node docker/provision-jellyfin.mjs
 * Env vars: JELLYFIN_BASE_URL (default http://localhost:8096),
 *           JELLYFIN_CONTAINER_NAME (default ott-qa-jellyfin)
 */

import { execSync } from 'node:child_process';

const BASE_URL = process.env.JELLYFIN_BASE_URL ?? 'http://localhost:8096';
const CONTAINER_NAME = process.env.JELLYFIN_CONTAINER_NAME ?? 'ott-qa-jellyfin';
const ADMIN_USERNAME = 'admin';
const ADMIN_PASSWORD = 'QaAdmin123!';
const API_KEY_APP_NAME = 'ott-automation-framework';
const HOMESTEAD_MANIFEST_URL = 'https://starker3.github.io/Homestead/manifest.json';

function log(message) {
  console.log(`[provision-jellyfin] ${message}`);
}

function bareAuthHeader() {
  return 'MediaBrowser Client="provision", Device="provision", DeviceId="provision-script-001", Version="1.0.0"';
}

function authHeader(token) {
  return `${bareAuthHeader()}, Token="${token}"`;
}

async function waitForHealth() {
  log('Waiting for Jellyfin health endpoint...');
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/health`);
      if (res.ok) {
        log('Jellyfin is healthy.');
        return;
      }
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error('Jellyfin never became healthy within 120s');
}

async function getPublicInfo() {
  const res = await fetch(`${BASE_URL}/System/Info/Public`);
  if (!res.ok) throw new Error(`GET /System/Info/Public failed: ${res.status}`);
  return res.json();
}

async function completeStartupWizard() {
  const info = await getPublicInfo();
  if (info.StartupWizardCompleted) {
    log('Startup wizard already completed -- skipping.');
    return;
  }

  log('Creating admin account via /Startup/User...');
  const userRes = await fetch(`${BASE_URL}/Startup/User`, {
    method: 'POST',
    headers: { Authorization: bareAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ Name: ADMIN_USERNAME, Password: ADMIN_PASSWORD }),
  });
  if (!userRes.ok) throw new Error(`POST /Startup/User failed: ${userRes.status} ${await userRes.text()}`);

  log('Setting remote access via /Startup/RemoteAccess...');
  const remoteRes = await fetch(`${BASE_URL}/Startup/RemoteAccess`, {
    method: 'POST',
    headers: { Authorization: bareAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ EnableRemoteAccess: true, EnableAutomaticPortMapping: false }),
  });
  if (!remoteRes.ok) throw new Error(`POST /Startup/RemoteAccess failed: ${remoteRes.status}`);

  log('Completing the wizard via /Startup/Complete...');
  const completeRes = await fetch(`${BASE_URL}/Startup/Complete`, {
    method: 'POST',
    headers: { Authorization: bareAuthHeader() },
  });
  if (!completeRes.ok) throw new Error(`POST /Startup/Complete failed: ${completeRes.status}`);

  log('Startup wizard completed.');
}

async function loginAsAdmin() {
  const res = await fetch(`${BASE_URL}/Users/AuthenticateByName`, {
    method: 'POST',
    headers: { Authorization: bareAuthHeader(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ Username: ADMIN_USERNAME, Pw: ADMIN_PASSWORD }),
  });
  if (!res.ok) throw new Error(`Admin login failed: ${res.status}`);
  const body = await res.json();
  return { userId: body.User.Id, token: body.AccessToken };
}

async function ensureMoviesLibrary(token) {
  const res = await fetch(`${BASE_URL}/Library/VirtualFolders`, { headers: { Authorization: authHeader(token) } });
  const folders = await res.json();
  if (folders.some((f) => f.Name === 'Movies')) {
    log('Movies library already exists -- skipping.');
    return;
  }

  log('Creating /media/movies directory in the container...');
  execSync(`docker exec ${CONTAINER_NAME} mkdir -p /media/movies`);

  log('Creating the Movies library...');
  const createRes = await fetch(
    `${BASE_URL}/Library/VirtualFolders?name=Movies&collectionType=movies&refreshLibrary=true`,
    {
      method: 'POST',
      headers: { Authorization: authHeader(token), 'Content-Type': 'application/json' },
      body: JSON.stringify({ LibraryOptions: { PathInfos: [{ Path: '/media/movies' }] } }),
    },
  );
  if (!createRes.ok) throw new Error(`POST /Library/VirtualFolders failed: ${createRes.status}`);
}

function generateFixtureClip(folderName, fileName, durationSeconds, toneHz) {
  const folder = `/media/movies/${folderName}`;
  execSync(`docker exec ${CONTAINER_NAME} mkdir -p "${folder}"`);
  execSync(
    `docker exec ${CONTAINER_NAME} /usr/lib/jellyfin-ffmpeg/ffmpeg -y ` +
      `-f lavfi -i "testsrc=size=640x360:rate=24:duration=${durationSeconds}" ` +
      `-f lavfi -i "sine=frequency=${toneHz}:duration=${durationSeconds}" ` +
      `-c:v libx264 -pix_fmt yuv420p -c:a aac -shortest "${folder}/${fileName}"`,
    { stdio: 'pipe' },
  );
}

async function ensureFixtureClips(token, adminUserId) {
  const fixtures = [
    { folder: 'QA-Synthetic-Clip', file: 'QA Synthetic Clip (2026).mp4', name: 'QA-Synthetic-Clip', duration: 30, tone: 440, rating: 'G' },
    { folder: 'QA-Mature-Clip', file: 'QA Mature Clip (2026).mp4', name: 'QA-Mature-Clip', duration: 20, tone: 220, rating: 'R' },
  ];

  for (const fixture of fixtures) {
    const existsRes = await fetch(
      `${BASE_URL}/Items?searchTerm=${encodeURIComponent(fixture.name)}&IncludeItemTypes=Movie&Recursive=true`,
      { headers: { Authorization: authHeader(token) } },
    );
    const existing = await existsRes.json();
    if (existing.Items?.some((i) => i.Name === fixture.name)) {
      log(`Fixture "${fixture.name}" already exists -- skipping generation.`);
      continue;
    }

    log(`Generating fixture clip "${fixture.name}" (${fixture.duration}s, ${fixture.tone}Hz tone)...`);
    generateFixtureClip(fixture.folder, fixture.file, fixture.duration, fixture.tone);
  }

  log('Triggering a library scan to catalogue the new fixture(s)...');
  await fetch(`${BASE_URL}/Library/Refresh`, { method: 'POST', headers: { Authorization: authHeader(token) } });

  for (const fixture of fixtures) {
    const deadline = Date.now() + 30_000;
    let item = null;
    while (Date.now() < deadline) {
      const res = await fetch(
        `${BASE_URL}/Items?searchTerm=${encodeURIComponent(fixture.name)}&IncludeItemTypes=Movie&Recursive=true&Fields=OfficialRating`,
        { headers: { Authorization: authHeader(token) } },
      );
      const body = await res.json();
      item = body.Items?.find((i) => i.Name === fixture.name);
      if (item) break;
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (!item) throw new Error(`Fixture "${fixture.name}" was never catalogued after the scan`);

    if (item.OfficialRating === fixture.rating) {
      log(`Fixture "${fixture.name}" already tagged "${fixture.rating}" -- skipping.`);
      continue;
    }

    log(`Tagging "${fixture.name}" with OfficialRating "${fixture.rating}"...`);
    const getRes = await fetch(`${BASE_URL}/Users/${adminUserId}/Items/${item.Id}`, {
      headers: { Authorization: authHeader(token) },
    });
    const fullItem = await getRes.json();
    fullItem.OfficialRating = fixture.rating;
    const updateRes = await fetch(`${BASE_URL}/Items/${item.Id}`, {
      method: 'POST',
      headers: { Authorization: authHeader(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(fullItem),
    });
    if (!updateRes.ok) throw new Error(`Tagging "${fixture.name}" failed: ${updateRes.status}`);
  }
}

async function ensureHomesteadPlugin(token) {
  const reposRes = await fetch(`${BASE_URL}/Repositories`, { headers: { Authorization: authHeader(token) } });
  const repos = await reposRes.json();

  if (!repos.some((r) => r.Name === 'Homestead')) {
    log('Adding the Homestead plugin repository...');
    const newRepos = [...repos, { Name: 'Homestead', Url: HOMESTEAD_MANIFEST_URL, Enabled: true }];
    const setRes = await fetch(`${BASE_URL}/Repositories`, {
      method: 'POST',
      headers: { Authorization: authHeader(token), 'Content-Type': 'application/json' },
      body: JSON.stringify(newRepos),
    });
    if (!setRes.ok) throw new Error(`POST /Repositories failed: ${setRes.status}`);
  } else {
    log('Homestead repository already registered -- skipping.');
  }

  const infoRes = await fetch(`${BASE_URL}/System/Info`, { headers: { Authorization: authHeader(token) } });
  const info = await infoRes.json();
  const alreadyInstalled = (info.Plugins ?? []).some?.((p) => p.Name === 'Homestead');

  // /System/Info doesn't reliably list plugins on every Jellyfin version --
  // the container log line is the ground truth already confirmed live for
  // this install, so check that instead of trusting the field above.
  const logs = execSync(`docker logs ${CONTAINER_NAME} 2>&1`).toString();
  if (logs.includes('Loaded plugin: Homestead')) {
    log('Homestead plugin already installed and loaded -- skipping install.');
    return false;
  }

  log('Installing the Homestead plugin...');
  const installRes = await fetch(
    `${BASE_URL}/Packages/Installed/Homestead?repositoryUrl=${encodeURIComponent(HOMESTEAD_MANIFEST_URL)}`,
    { method: 'POST', headers: { Authorization: authHeader(token) } },
  );
  if (!installRes.ok) throw new Error(`POST /Packages/Installed/Homestead failed: ${installRes.status}`);
  return true; // A restart is required to load it.
}

async function restartAndWait() {
  log('Restarting the Jellyfin container to load the newly installed plugin...');
  execSync(`docker restart ${CONTAINER_NAME}`);
  await waitForHealth();
  // The health endpoint can return 200 slightly before the web server is
  // fully ready to accept API calls (confirmed live earlier this project) --
  // a short grace period avoids a spurious connection-refused on the very
  // next request.
  await new Promise((r) => setTimeout(r, 5000));
}

async function ensureApiKey(token) {
  const listRes = await fetch(`${BASE_URL}/Auth/Keys`, { headers: { Authorization: authHeader(token) } });
  const keys = await listRes.json();
  const existing = keys.Items?.find((k) => k.AppName === API_KEY_APP_NAME);
  if (existing) {
    log(`API key for "${API_KEY_APP_NAME}" already exists.`);
    return existing.AccessToken;
  }

  log(`Issuing a new API key for "${API_KEY_APP_NAME}"...`);
  const createRes = await fetch(`${BASE_URL}/Auth/Keys?app=${encodeURIComponent(API_KEY_APP_NAME)}`, {
    method: 'POST',
    headers: { Authorization: authHeader(token) },
  });
  if (!createRes.ok) throw new Error(`POST /Auth/Keys failed: ${createRes.status}`);

  const listRes2 = await fetch(`${BASE_URL}/Auth/Keys`, { headers: { Authorization: authHeader(token) } });
  const keys2 = await listRes2.json();
  const created = keys2.Items?.find((k) => k.AppName === API_KEY_APP_NAME);
  if (!created) throw new Error('Newly created API key not found in /Auth/Keys listing');
  return created.AccessToken;
}

async function main() {
  await waitForHealth();
  await completeStartupWizard();

  let { userId, token } = await loginAsAdmin();

  await ensureMoviesLibrary(token);
  await ensureFixtureClips(token, userId);

  const needsRestart = await ensureHomesteadPlugin(token);
  if (needsRestart) {
    await restartAndWait();
    ({ userId, token } = await loginAsAdmin());
  }

  const apiKey = await ensureApiKey(token);

  log('');
  log('Provisioning complete.');
  log(`  Admin: ${ADMIN_USERNAME} / ${ADMIN_PASSWORD}`);
  log(`  API key: ${apiKey}`);
  log('');
  console.log(`JELLYFIN_ADMIN_API_KEY=${apiKey}`);
}

main().catch((err) => {
  console.error('[provision-jellyfin] FAILED:', err);
  process.exit(1);
});
