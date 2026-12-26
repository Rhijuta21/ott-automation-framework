import { test, expect } from '../fixtures/apiClient';

/**
 * Library/Items read surface. These two fixture titles are permanent,
 * real catalogued content (confirmed live, generated with the container's
 * own jellyfin-ffmpeg) tagged with explicit OfficialRating values via the
 * Items metadata API, used across the Workflow 3 (parental controls) and
 * Workflow 5 (playback failure) UI suites -- this spec locks down their
 * contract at the API level independently of any UI flow.
 */
test.describe('REST: Library and Items', () => {
  test('GET /Library/VirtualFolders lists the real Movies library', async ({ adminApi }) => {
    const res = await adminApi.get('/Library/VirtualFolders');
    expect(res.status()).toBe(200);
    const folders = await res.json();
    const movies = folders.find((f: any) => f.Name === 'Movies');
    expect(movies).toBeTruthy();
    expect(movies.CollectionType).toBe('movies');
    expect(movies.ItemId).toBeTruthy();
  });

  test('GET /Items finds the fixture clips with their tagged ratings', async ({ adminApi }) => {
    const res = await adminApi.get('/Items?searchTerm=QA&IncludeItemTypes=Movie&Recursive=true&Fields=OfficialRating');
    expect(res.status()).toBe(200);
    const body = await res.json();
    const byName = Object.fromEntries(body.Items.map((i: any) => [i.Name, i]));

    expect(byName['QA-Synthetic-Clip']).toBeTruthy();
    expect(byName['QA-Synthetic-Clip'].OfficialRating).toBe('G');
    expect(byName['QA-Mature-Clip']).toBeTruthy();
    expect(byName['QA-Mature-Clip'].OfficialRating).toBe('R');
  });

  test('GET /Items for a search term with no matches returns an empty, not erroring, result', async ({ adminApi }) => {
    const res = await adminApi.get('/Items?searchTerm=NoSuchTitleAtAll&IncludeItemTypes=Movie&Recursive=true');
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body.Items).toEqual([]);
    expect(body.TotalRecordCount).toBe(0);
  });

  test('POST /Library/Refresh triggers a real scan', async ({ adminApi }) => {
    const res = await adminApi.post('/Library/Refresh');
    expect(res.status()).toBe(204);
  });
});
