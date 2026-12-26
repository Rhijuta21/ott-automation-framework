import { request, APIRequestContext } from '@playwright/test';
import { config } from './config';

// Jellyfin 12.4 rejects both the legacy `X-Emby-Token` header and `api_key`
// query param for this install -- confirmed live. Every call, including the
// initial login itself, must carry a MediaBrowser-scheme Authorization
// header; only the Token attribute differs between an API-key call and a
// logged-in user call.
function authHeader(token: string): string {
  return `MediaBrowser Client="ott-automation-framework", Device="qa-runner", DeviceId="qa-runner-001", Version="1.0.0", Token="${token}"`;
}

export interface JellyfinUser {
  id: string;
  name: string;
  accessToken: string;
}

export class JellyfinApiClient {
  private constructor(private readonly ctx: APIRequestContext, private readonly token: string) {}

  static async forAdmin(): Promise<JellyfinApiClient> {
    const ctx = await request.newContext({ baseURL: config.baseUrl });
    return new JellyfinApiClient(ctx, config.adminApiKey);
  }

  private headers() {
    return { Authorization: authHeader(this.token), 'Content-Type': 'application/json' };
  }

  async getMoviesLibraryId(): Promise<string> {
    const res = await this.ctx.get('/Library/VirtualFolders', { headers: this.headers() });
    if (!res.ok()) throw new Error(`GET /Library/VirtualFolders failed: ${res.status()}`);
    const folders = await res.json();
    const movies = folders.find((f: any) => f.Name === config.moviesLibraryName);
    if (!movies) throw new Error(`Library "${config.moviesLibraryName}" not found`);
    return movies.ItemId as string;
  }

  /** The real scan a production server runs on a schedule or admin trigger -- confirmed live to both add newly-dropped files and remove catalogue entries for files that disappeared. */
  async refreshLibrary(): Promise<void> {
    const res = await this.ctx.post('/Library/Refresh', { headers: this.headers() });
    if (!res.ok()) throw new Error(`POST /Library/Refresh failed: ${res.status()}`);
  }

  async movieExists(name: string): Promise<boolean> {
    const res = await this.ctx.get(
      `/Items?searchTerm=${encodeURIComponent(name)}&IncludeItemTypes=Movie&Recursive=true`,
      { headers: this.headers() },
    );
    if (!res.ok()) throw new Error(`GET /Items failed: ${res.status()}`);
    const body = await res.json();
    return (body.Items ?? []).some((i: any) => i.Name === name);
  }

  async findMovieByName(name: string): Promise<{ id: string; runTimeTicks: number }> {
    const res = await this.ctx.get(
      `/Items?searchTerm=${encodeURIComponent(name)}&IncludeItemTypes=Movie&Recursive=true`,
      { headers: this.headers() },
    );
    if (!res.ok()) throw new Error(`GET /Items failed: ${res.status()}`);
    const body = await res.json();
    const item = body.Items?.[0];
    if (!item) throw new Error(`Movie "${name}" not found in library`);
    return { id: item.Id, runTimeTicks: item.RunTimeTicks };
  }

  /** Admin-provisions a new account -- Jellyfin has no self-service registration (confirmed live, no public signup route exists). */
  async createUser(name: string, password: string): Promise<{ id: string }> {
    const createRes = await this.ctx.post('/Users/New', {
      headers: this.headers(),
      data: { Name: name },
    });
    if (!createRes.ok()) throw new Error(`POST /Users/New failed: ${createRes.status()}`);
    const user = await createRes.json();

    // Admin can set a brand-new user's password without supplying CurrentPw -- confirmed live (204).
    const pwRes = await this.ctx.post(`/Users/${user.Id}/Password`, {
      headers: this.headers(),
      data: { ResetPassword: false, CurrentPw: '', NewPw: password },
    });
    if (!pwRes.ok()) throw new Error(`POST /Users/${user.Id}/Password failed: ${pwRes.status()}`);

    return { id: user.Id };
  }

  async loginAs(username: string, password: string, deviceId = 'qa-runner-001'): Promise<JellyfinUser> {
    const ctx = await request.newContext({ baseURL: config.baseUrl });
    const res = await ctx.post('/Users/AuthenticateByName', {
      headers: {
        Authorization: `MediaBrowser Client="ott-automation-framework", Device="qa-runner", DeviceId="${deviceId}", Version="1.0.0"`,
        'Content-Type': 'application/json',
      },
      data: { Username: username, Pw: password },
    });
    const status = res.status();
    const body = res.ok() ? await res.json() : null;
    await ctx.dispose();
    if (!res.ok()) {
      const err = new Error(`POST /Users/AuthenticateByName failed: ${status}`) as Error & { status: number };
      err.status = status;
      throw err;
    }
    return { id: body.User.Id, name: body.User.Name, accessToken: body.AccessToken };
  }

  /**
   * Ends a session explicitly -- the counterpart to MaxActiveSessions: a
   * session only frees its slot on logout, not merely by going idle
   * (confirmed live: a second device's login attempt kept 403ing until the
   * first device's token called this).
   */
  async logout(token: string, deviceId = 'qa-runner-001'): Promise<void> {
    await this.ctx.post('/Sessions/Logout', {
      headers: {
        Authorization: `MediaBrowser Client="ott-automation-framework", Device="qa-runner", DeviceId="${deviceId}", Version="1.0.0", Token="${token}"`,
      },
    });
  }

  /**
   * Jellyfin enforces this natively and for real: a second device's login
   * attempt while the limit is already met returns a genuine 403 (confirmed
   * live), not merely a UI-level warning. 0 means unlimited (confirmed live:
   * new users default to 0, and multiple concurrent loginAs() calls in
   * other workflows never tripped a limit).
   */
  async setMaxActiveSessions(userId: string, max: number): Promise<void> {
    const getRes = await this.ctx.get(`/Users/${userId}`, { headers: this.headers() });
    if (!getRes.ok()) throw new Error(`GET /Users/${userId} failed: ${getRes.status()}`);
    const user = await getRes.json();
    const policy = { ...user.Policy, MaxActiveSessions: max };
    const res = await this.ctx.post(`/Users/${userId}/Policy`, { headers: this.headers(), data: policy });
    if (!res.ok()) throw new Error(`POST /Users/${userId}/Policy failed: ${res.status()}`);
  }

  /**
   * Jellyfin has no concept of a paid plan -- this models what a real
   * billing webhook would do on subscribe/cancel: flip the user's real
   * library-access policy. `/Users/{id}/Policy` validates the FULL policy
   * object and 400s if AuthenticationProviderId / PasswordResetProviderId
   * are omitted (confirmed live), so callers must pass the policy read
   * back from GET /Users/{id}, not a partial patch.
   */
  async setLibraryAccess(userId: string, enabledFolderIds: string[]): Promise<void> {
    const getRes = await this.ctx.get(`/Users/${userId}`, { headers: this.headers() });
    if (!getRes.ok()) throw new Error(`GET /Users/${userId} failed: ${getRes.status()}`);
    const user = await getRes.json();
    const policy = {
      ...user.Policy,
      EnableAllFolders: false,
      EnabledFolders: enabledFolderIds,
    };
    const res = await this.ctx.post(`/Users/${userId}/Policy`, {
      headers: this.headers(),
      data: policy,
    });
    if (!res.ok()) throw new Error(`POST /Users/${userId}/Policy failed: ${res.status()}`);
  }

  async getVisibleLibraries(user: JellyfinUser): Promise<string[]> {
    const ctx = await request.newContext({ baseURL: config.baseUrl });
    const res = await ctx.get(`/Users/${user.id}/Views`, {
      headers: { Authorization: authHeader(user.accessToken) },
    });
    if (!res.ok()) {
      await ctx.dispose();
      throw new Error(`GET /Users/${user.id}/Views failed: ${res.status()}`);
    }
    const body = await res.json();
    await ctx.dispose();
    return (body.Items ?? []).map((i: any) => i.Name as string);
  }

  async getSessionsForUser(userId: string): Promise<any[]> {
    const res = await this.ctx.get('/Sessions', { headers: this.headers() });
    if (!res.ok()) throw new Error(`GET /Sessions failed: ${res.status()}`);
    const sessions = await res.json();
    return sessions.filter((s: any) => s.UserId === userId);
  }

  async deleteUser(userId: string): Promise<void> {
    await this.ctx.delete(`/Users/${userId}`, { headers: this.headers() });
  }

  /**
   * Homestead sub-profiles are real, separate Jellyfin users (confirmed
   * live via GET /Users/{profileUserId} returning a normal user record named
   * "<master>_<profileName>"), with native Policy.MaxParentalRating /
   * BlockUnratedItems actually enforced by Jellyfin itself -- not a
   * Homestead-only cosmetic filter. `maxParentalRatingScore` must be the
   * rating's numeric score as a string (e.g. "0" for G/TV-G, "10" for
   * PG/TV-PG) -- the label itself ("G", "PG") 400s with "That isn't an age
   * limit." (confirmed live); GET /plugins/homestead/ratings lists the
   * score-to-label mapping. Homestead's own endpoints require a real user's
   * session token, not the admin API key (confirmed live: 401 with the key).
   */
  async createHomesteadSubProfile(
    masterToken: string,
    profileName: string,
    maxParentalRatingScore: string,
    enabledFolderIds: string[],
  ): Promise<string> {
    const res = await this.ctx.post('/plugins/homestead/create', {
      headers: { Authorization: authHeader(masterToken), 'Content-Type': 'application/json' },
      data: {
        ProfileName: profileName,
        ProfileType: 'Restricted',
        MaxParentalRating: maxParentalRatingScore,
        EnabledFolders: enabledFolderIds,
      },
    });
    if (!res.ok()) throw new Error(`POST /plugins/homestead/create failed: ${res.status()} ${await res.text()}`);
    const body = await res.json();
    return body.ProfileUserId as string;
  }

  /**
   * Mirrors the real UI's User Menu -> "Switch Profile" -> click a profile
   * card flow (confirmed live), returning a fresh access token scoped to
   * that profile rather than the master's.
   */
  async switchHomesteadProfile(masterToken: string, profileId: string): Promise<string> {
    const res = await this.ctx.post('/plugins/homestead/switch', {
      headers: { Authorization: authHeader(masterToken), 'Content-Type': 'application/json' },
      data: { ProfileId: profileId },
    });
    if (!res.ok()) throw new Error(`POST /plugins/homestead/switch failed: ${res.status()}`);
    const body = await res.json();
    return body.ActiveProfileToken as string;
  }

  async getVisibleMovieNames(token: string): Promise<string[]> {
    const res = await this.ctx.get('/Items?IncludeItemTypes=Movie&Recursive=true', {
      headers: { Authorization: authHeader(token) },
    });
    if (!res.ok()) throw new Error(`GET /Items failed: ${res.status()}`);
    const body = await res.json();
    return (body.Items ?? []).map((i: any) => i.Name as string);
  }

  async dispose(): Promise<void> {
    await this.ctx.dispose();
  }
}
