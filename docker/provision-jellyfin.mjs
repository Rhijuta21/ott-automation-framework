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
 * calls. No browser automation is needed anywhere in this script.
 *
 * An earlier attempt at the raw /Startup/User route hit an intermittent
 * 404 (and, separately, a 503 reproduced locally against a genuinely fresh
 * container) that looked at first like a stale-container artifact. It
 * isn't: /health reporting 200 does not mean Jellyfin's real API routing
 * layer is ready yet, and this script's very first real call
 * (/Startup/User, via completeStartupWizard) was racing that gap on a
 * container's first boot specifically -- confirmed by reproducing the
 * failure on a from-scratch `docker compose down -v` + `up` cycle.
 * waitForHealth() now confirms /System/Info/Public itself responds before
 * returning, not just /health, closing the actual race rather than
 * guessing at a fixed extra sleep.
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
      if (res.ok) break;
    } catch {
      // Not up yet.
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  if (Date.now() >= deadline) throw new Error('Jellyfin never became healthy within 120s');
  log('Jellyfin is healthy.');

  // /health reporting 200 does NOT mean the real API routing layer
  // (/System/Info/Public, /Startup/*) is ready yet -- confirmed live, this
  // exact race produced a 404 on GitHub Actions' runner and a 503 locally
  // on a genuinely fresh container, both on the very first /Startup/User
  // call right after /health passed. Waiting for /System/Info/Public
  // itself to respond -- the actual endpoint the startup flow depends on
  // next -- rather than guessing at a fixed extra sleep, confirms the real
  // dependency is ready, not just the lightweight healthcheck.
  log('Confirming the API routing layer is ready...');
  const apiDeadline = Date.now() + 30_000;
  while (Date.now() < apiDeadline) {
    try {
      const res = await fetch(`${BASE_URL}/System/Info/Public`);
      if (res.ok) {
        log('API routing layer is ready.');
        return;
      }
    } catch {
      // Not ready yet.
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error('Jellyfin API routing layer never became ready within 30s of /health passing');
}

async function getPublicInfo() {
  const res = await fetch(`${BASE_URL}/System/Info/Public`);
  if (!res.ok) throw new Error(`GET /System/Info/Public failed: ${res.status}`);
  return res.json();
}

/**
 * Jellyfin's web host is confirmed live to be genuinely unstable for a
 * short window right after boot, independent of /health and general GET
 * routes (e.g. /System/Info/Public) already responding normally: /Startup/*
 * can return a 503 "still starting up" HTML placeholder, or a reset
 * connection (a socket error, not even an HTTP response). Retrying across
 * both is the robust fix for that part, not a longer fixed sleep.
 *
 * /Startup/User specifically has a SEPARATE, confirmed-live quirk on top of
 * that: retrying ONLY the POST, with no other request in between, can 404
 * indefinitely -- reproduced continuously for over 5 minutes of POST-only
 * retries on one fresh container with no sign of resolving on its own. A
 * single bare GET to the SAME path immediately before the POST reliably
 * unblocks it every time, including on that same long-404ing container,
 * strongly suggesting a route/cache warm-up quirk specific to this
 * controller action rather than a plain timing race. `warmUpGet` issues
 * that GET (ignoring its own transient failures) right before each POST
 * attempt.
 */
async function postStartupWithRetry(path, body, { warmUpGet = false } = {}) {
  const deadline = Date.now() + 180_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      if (warmUpGet) {
        await fetch(`${BASE_URL}${path}`, { headers: { Authorization: bareAuthHeader() } }).catch(() => {});
      }
      const res = await fetch(`${BASE_URL}${path}`, {
        method: 'POST',
        headers: { Authorization: bareAuthHeader(), 'Content-Type': 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (res.ok) return res;
      if (res.status !== 503 && res.status !== 404) {
        throw new Error(`POST ${path} failed: ${res.status} ${await res.text()}`);
      }
      lastError = new Error(`POST ${path} failed: ${res.status} (still starting up)`);
    } catch (err) {
      lastError = err;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw lastError;
}

async function completeStartupWizard() {
  const info = await getPublicInfo();
  if (info.StartupWizardCompleted) {
    log('Startup wizard already completed -- skipping.');
    return;
  }

  log('Creating admin account via /Startup/User...');
  await postStartupWithRetry(
    '/Startup/User',
    { Name: ADMIN_USERNAME, Password: ADMIN_PASSWORD },
    { warmUpGet: true },
  );

  log('Setting remote access via /Startup/RemoteAccess...');
  await postStartupWithRetry('/Startup/RemoteAccess', { EnableRemoteAccess: true, EnableAutomaticPortMapping: false });

  log('Completing the wizard via /Startup/Complete...');
  await postStartupWithRetry('/Startup/Complete');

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

    // Cataloguing an item and generating its primary thumbnail are two
    // separate steps -- the first confirms up above, the second can still
    // be running in the background on a freshly provisioned container.
    // Nightly's scheduled runs always start from a genuinely fresh
    // container (unlike a manually re-triggered run against one that's
    // already been provisioned once today), which is exactly when this
    // gap is widest -- confirmed live as the difference between scheduled
    // runs intermittently timing out waiting for the home page's card to
    // render and manually re-triggered runs passing cleanly.
    const imageDeadline = Date.now() + 30_000;
    let imageReady = false;
    while (Date.now() < imageDeadline) {
      const imgRes = await fetch(`${BASE_URL}/Items/${item.Id}/Images/Primary`, {
        headers: { Authorization: authHeader(token) },
      });
      if (imgRes.ok) {
        imageReady = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    if (!imageReady) {
      log(`Warning: "${fixture.name}" has no primary image ready yet after 30s -- continuing anyway.`);
    }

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
