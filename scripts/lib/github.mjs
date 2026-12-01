// GitHub enrichment for the nightly data job: stars, last push, archived flag, and open
// issue/PR titles that mention IPC, SWIG or KiCad 11. Uses the search API in batches so
// it also works without a token (10 searches/min); with GITHUB_TOKEN it is faster.
// Issue titles are only shown as links. They never change a plugin's status.

const API = 'https://api.github.com';
// Each request is abandoned after this long; a timeout is retried like a server error.
const REQUEST_TIMEOUT_MS = 30_000;
const UA = 'swig-cliff-data (+https://github.com/larcx-idea/swig-cliff)';

// "IPC" but not IPC-2581 / IPC-D-356 / IPC-7351 style standard numbers.
export const ISSUE_TITLE_RE = /(\bIPC\b(?!\s*-?\s*(?:D-?)?\d))|\bSWIG\b|\bkicad\s*-?\s*(?:v\s*)?11\b|\bv11\b/i;

export function repoKey(r) {
  return `${r.owner}/${r.name}`.toLowerCase();
}

function chunk(list, n) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

// Errors after which enrichment stops early: the index data is still written, with the
// GitHub values of repos not refreshed carried over and the run marked incomplete.
class StopEarly extends Error {}
class RateLimited extends StopEarly {}

export function createClient({ fetchFn = globalThis.fetch, token = null, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {}, minInterval } = {}) {
  const interval = minInterval ?? (token ? 2200 : 6500);
  let last = 0;
  async function get(path, params = {}, { search = true } = {}) {
    const url = new URL(API + path);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    for (let attempt = 0; attempt < 3; attempt++) {
      if (search) {
        const wait = last + interval - Date.now();
        if (wait > 0) await sleep(wait);
        last = Date.now();
      }
      const headers = { Accept: 'application/vnd.github+json', 'User-Agent': UA, 'X-GitHub-Api-Version': '2022-11-28' };
      if (token) headers.Authorization = `Bearer ${token}`;
      let res;
      try {
        res = await fetchFn(url.href, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      } catch (e) {
        const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError';
        if (attempt < 2) {
          log(timedOut ? `GitHub request timed out after ${REQUEST_TIMEOUT_MS / 1000} s; retrying` : `GitHub request failed (${e?.message || e}); retrying`);
          if (!timedOut) await sleep(3000);
          continue;
        }
        // A timeout or a network error (ECONNRESET, DNS) three times: stop GitHub enrichment,
        // still write the index data, and mark the GitHub numbers as not fully refreshed.
        throw new StopEarly(timedOut ? `GitHub API timed out ${attempt + 1} times for ${url.pathname}` : `GitHub API network error ${attempt + 1} times for ${url.pathname}: ${e?.message || e}`);
      }
      if (res.status === 200) return res.json();
      if (res.status === 403 || res.status === 429) {
        const reset = Number(res.headers.get('x-ratelimit-reset'));
        const retryAfter = Number(res.headers.get('retry-after'));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Number.isFinite(reset) ? reset * 1000 - Date.now() + 1000 : 61000;
        if (waitMs > 0 && waitMs <= 70000 && attempt < 2) {
          log(`rate limited; waiting ${Math.ceil(waitMs / 1000)} s`);
          await sleep(waitMs);
          continue;
        }
        throw new RateLimited(`GitHub rate limit (${res.status})`);
      }
      if (res.status === 404 || res.status === 422) return { __status: res.status };
      if (res.status >= 500 && attempt < 2) {
        await sleep(3000);
        continue;
      }
      // A server error three times (a GitHub outage) stops enrichment early, like a timeout.
      if (res.status >= 500) throw new StopEarly(`GitHub API ${res.status} ${attempt + 1} times for ${url.pathname}`);
      throw new Error(`GitHub API ${res.status} for ${url.pathname}`);
    }
    throw new Error('GitHub API: retries exhausted');
  }
  return { get };
}

/**
 * Fetch metadata and open issues/PRs whose titles mention IPC, SWIG or KiCad 11 for a list of { owner, name } repos.
 * Returns { results: Map(key -> data), complete: boolean, errors: string[] }.
 */
export async function enrichGithub(repos, opts = {}) {
  const client = opts.client || createClient(opts);
  const log = opts.log || (() => {});
  const now = opts.now || new Date().toISOString();
  const maxRestFallback = opts.maxRestFallback ?? 15;
  const unique = [...new Map(repos.map((r) => [repoKey(r), r])).values()];
  const results = new Map();
  const errors = [];
  let complete = true;

  try {
    // 1. Repository metadata, 10 repos per search.
    for (const batch of chunk(unique, 10)) {
      const q = `${batch.map((r) => `repo:${r.owner}/${r.name}`).join(' ')} fork:true`;
      const data = await client.get('/search/repositories', { q, per_page: 100 });
      if (data.__status) {
        errors.push(`repo search returned ${data.__status} for ${batch.map(repoKey).join(', ')}`);
        continue;
      }
      for (const item of data.items || []) {
        const key = String(item.full_name).toLowerCase();
        results.set(key, {
          full_name: item.full_name,
          url: item.html_url,
          stars: item.stargazers_count,
          pushed_at: item.pushed_at,
          archived: !!item.archived,
          fork: !!item.fork,
          fetched_at: now,
          issues: [],
        });
      }
    }
    // 2. Repos the search did not return (renamed, moved, deleted): one REST call each.
    const missing = unique.filter((r) => !results.has(repoKey(r)));
    for (const r of missing.slice(0, maxRestFallback)) {
      const data = await client.get(`/repos/${r.owner}/${r.name}`, {}, { search: false });
      if (data.__status) {
        results.set(repoKey(r), { not_found: true, fetched_at: now, issues: [] });
        continue;
      }
      results.set(repoKey(r), {
        full_name: data.full_name,
        url: data.html_url,
        stars: data.stargazers_count,
        pushed_at: data.pushed_at,
        archived: !!data.archived,
        fork: !!data.fork,
        fetched_at: now,
        moved_from: data.full_name.toLowerCase() !== repoKey(r) ? `${r.owner}/${r.name}` : undefined,
        issues: [],
      });
    }
    if (missing.length > maxRestFallback) complete = false;

    // 3. Open issues and PRs whose titles mention IPC / SWIG / KiCad 11.
    const searchable = unique.filter((r) => {
      const d = results.get(repoKey(r));
      return d && !d.not_found;
    });
    for (const batch of chunk(searchable, 8)) {
      const names = batch.map((r) => results.get(repoKey(r)).full_name || `${r.owner}/${r.name}`);
      const q = `${names.map((n) => `repo:${n}`).join(' ')} is:open in:title IPC OR SWIG OR "kicad 11" OR kicad11 OR v11`;
      let page = 1;
      for (;;) {
        const data = await client.get('/search/issues', { q, per_page: 100, page });
        if (data.__status) {
          // These repos keep issues_fetched_at unset, so their earlier issue lists are carried
          // over; the run is marked incomplete so the page does not call them freshly fetched.
          complete = false;
          errors.push(`issue search returned ${data.__status} for ${names.join(', ')}`);
          break;
        }
        for (const it of data.items || []) {
          if (!ISSUE_TITLE_RE.test(it.title || '')) continue;
          const m = /repos\/([^/]+\/[^/]+)$/.exec(it.repository_url || '');
          if (!m) continue;
          const full = m[1].toLowerCase();
          const target = [...results.entries()].find(([k, v]) => k === full || String(v.full_name || '').toLowerCase() === full);
          if (!target || target[1].issues.some((x) => x.number === it.number)) continue;
          target[1].issues.push({ number: it.number, title: String(it.title).slice(0, 200), url: it.html_url, is_pr: !!it.pull_request });
        }
        if ((data.items || []).length < 100 || page >= 5) {
          for (const r of batch) {
            const d = results.get(repoKey(r));
            d.issues.sort((a, b) => b.number - a.number);
            d.issues_fetched_at = now;
          }
          break;
        }
        page += 1;
      }
    }
  } catch (e) {
    if (e instanceof StopEarly) {
      complete = false;
      errors.push(e.message);
      log(`stopping GitHub enrichment early: ${e.message}`);
    } else {
      throw e;
    }
  }
  // A repo whose issues were never searched keeps issues_fetched_at unset so the caller
  // can carry the previous list forward instead of showing an empty one.
  return { results, complete, errors };
}
