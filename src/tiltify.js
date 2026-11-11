// The Tiltify donation total and incentives, read from Tiltify's public API (v5) with an app's
// client credentials. Settings are kept in data/tiltify.json; the client secret and the access
// token never leave the server.

import path from 'node:path';
import fs from 'node:fs';
import { cleanText } from '../public/shared/model.js';
import { readJson, writeJsonAtomic } from './store.js';

export const TILTIFY_API = 'https://v5api.tiltify.com';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class TiltifyError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

// A campaign's Tiltify link or ID, as { id } or { kind: 'campaign'|'team', owner, slug }.
// Personal campaigns are tiltify.com/@user/slug; team campaigns are tiltify.com/+team/slug.
export function parseCampaign(input) {
  const text = cleanText(input, 300);
  if (!text) return null;
  if (UUID.test(text)) return { id: text.toLowerCase() };
  const address = text.replace(/^https?:\/\//i, '').replace(/^(?:www\.|app\.)?tiltify\.com\//i, '');
  const match = /^([@+])([^/?#\s]+)\/([^/?#\s]+)/.exec(address);
  if (!match) throw new TiltifyError('Paste the campaign\'s Tiltify link, like https://tiltify.com/@name/campaign, or its ID.');
  return { kind: match[1] === '+' ? 'team' : 'campaign', owner: match[2], slug: match[3] };
}

const amount = (money) => {
  const n = Number(money?.value);
  return Number.isFinite(n) ? n : 0;
};

export function createTiltify({ dataDir, config = {} }) {
  const file = path.join(dataDir, 'tiltify.json');
  const apiBase = config.apiBase ?? TILTIFY_API;

  let saved = readJson(file, {}) ?? {};
  let token = null;       // { value, expiresAt }
  let incentives = [];    // active targets and polls, as tickerItems() takes them
  let error = null;
  let updatedAt = null;
  // An amount typed in to see how it looks, shown in place of the real total until cleared. It
  // isn't saved, so a restart always goes back to the real total, and it never passes milestones.
  let testTotal = null;

  const clientId = () => saved.clientId || config.clientId || '';
  const clientSecret = () => saved.clientSecret || config.clientSecret || '';
  const campaignInput = () => saved.campaign || config.campaignId || '';
  const persist = () => writeJsonAtomic(file, saved);

  async function call(url, init = {}) {
    let res;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(15000) });
    } catch (err) {
      throw new TiltifyError(err.name === 'TimeoutError' ? 'Tiltify didn\'t respond within 15 seconds.' : `Couldn't reach Tiltify (${err.cause?.code ?? err.message}).`);
    }
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const message = body?.error?.message ?? body?.errors?.[0]?.message ?? body?.message;
      throw new TiltifyError(message ? `Tiltify: ${message}` : `Tiltify replied with an error (${res.status}).`, res.status);
    }
    return body;
  }

  async function accessToken() {
    if (token && Date.now() < token.expiresAt - 60_000) return token.value;
    const body = JSON.stringify({ client_id: clientId(), client_secret: clientSecret(), grant_type: 'client_credentials', scope: 'public' });
    let reply;
    try {
      reply = await call(`${apiBase}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    } catch (err) {
      throw new TiltifyError(err.status === 401 || err.status === 400 ? 'Tiltify didn\'t accept the Client ID and Secret. Check them in Settings.' : err.message, err.status);
    }
    token = { value: reply.access_token, expiresAt: Date.now() + (reply.expires_in ?? 7200) * 1000 };
    return token.value;
  }

  // A public API call, getting a new token once if the old one stopped working.
  async function api(pathAndQuery) {
    const send = async () => call(`${apiBase}/api/public${pathAndQuery}`, { headers: { Authorization: `Bearer ${await accessToken()}` } });
    try {
      return await send();
    } catch (err) {
      if (err.status !== 401) throw err;
      token = null;
      return send();
    }
  }

  // Finds the campaign from its link or ID: { kind, id, name }.
  async function resolveCampaign() {
    const input = campaignInput();
    if (saved.resolved?.input === input) return saved.resolved;
    const parsed = parseCampaign(input);
    let kind;
    let data;
    if (parsed.id) {
      try {
        ({ data } = await api(`/campaigns/${parsed.id}`));
        kind = 'campaign';
      } catch (err) {
        if (err.status !== 404) throw err;
        ({ data } = await api(`/team_campaigns/${parsed.id}`));
        kind = 'team';
      }
    } else {
      kind = parsed.kind;
      const base = kind === 'team' ? 'team_campaigns' : 'campaigns';
      try {
        ({ data } = await api(`/${base}/by/slugs/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.slug)}`));
      } catch (err) {
        throw new TiltifyError(err.status === 404 ? 'Tiltify couldn\'t find that campaign. Check the link in Settings.' : err.message, err.status);
      }
    }
    if (!data?.id) throw new TiltifyError('Tiltify didn\'t return the campaign.');
    saved = { ...saved, resolved: { input, kind, id: data.id, name: cleanText(data.name, 120) } };
    persist();
    return saved.resolved;
  }

  async function readIncentives(campaign) {
    const base = `/${campaign.kind === 'team' ? 'team_campaigns' : 'campaigns'}/${campaign.id}`;
    const list = async (what) => {
      try {
        return (await api(`${base}/${what}?limit=100`))?.data ?? [];
      } catch (err) {
        if (err.status === 404) return [];
        throw err;
      }
    };
    const [targets, polls] = await Promise.all([list('targets'), list('polls')]);
    const now = Date.now();
    return [
      ...targets
        .filter((t) => t.active !== false && !(t.ends_at && Date.parse(t.ends_at) < now))
        .map((t) => ({ kind: 'target', id: String(t.id), name: cleanText(t.name, 120), raised: amount(t.amount_raised), goal: amount(t.amount) })),
      ...polls
        .filter((p) => p.active !== false)
        .map((p) => ({
          kind: 'poll',
          id: String(p.id),
          name: cleanText(p.name, 120),
          options: (p.options ?? []).map((o) => ({ name: cleanText(o.name, 80), raised: amount(o.amount_raised) })).sort((a, b) => b.raised - a.raised),
        })),
    ].filter((i) => i.name);
  }

  return {
    // What the dashboard and graphics may see: never the secret or the token.
    status() {
      return {
        configured: Boolean(clientId() && clientSecret() && campaignInput()),
        clientId: clientId(),
        hasSecret: Boolean(clientSecret()),
        campaign: campaignInput(),
        campaignName: saved.resolved?.input === campaignInput() ? saved.resolved.name : '',
        // What the graphics show: the test amount, while there is one.
        total: testTotal === null ? saved.total ?? null : { value: testTotal, currency: saved.total?.currency || 'USD' },
        realTotal: saved.total ?? null,
        testTotal,
        incentives,
        error,
        updatedAt,
      };
    },

    // The last total read from Tiltify (never the test amount), as { value, currency }, or null.
    // Kept across restarts, so milestones passed while the app was closed are still celebrated.
    total() {
      return saved.total ?? null;
    },

    // Shows a test amount in place of the total, or with null, the real total again.
    setTestTotal(value) {
      if (value === null || value === undefined || value === '') {
        testTotal = null;
        return;
      }
      const n = Number(value);
      if (!Number.isFinite(n) || n < 0) throw new TiltifyError('Type an amount of 0 or more.');
      if (n > 1e9) throw new TiltifyError('That amount is too big to show.');
      testTotal = Math.round(n * 100) / 100;
    },

    saveSettings({ clientId: id, clientSecret: secret, campaign }) {
      const input = cleanText(campaign, 300);
      parseCampaign(input);
      const newId = cleanText(id, 100);
      if (newId !== clientId()) token = null;
      saved = {
        ...saved,
        clientId: newId,
        // A blank secret field keeps the saved secret.
        clientSecret: cleanText(secret, 200) || saved.clientSecret || '',
        campaign: input,
      };
      if (saved.resolved?.input !== input) {
        incentives = [];
        delete saved.total;
      }
      error = null;
      persist();
    },

    // Reads the total and, with withIncentives, the active incentives and bid wars.
    async refresh({ withIncentives = true } = {}) {
      if (!clientId() || !clientSecret() || !campaignInput()) return;
      try {
        const campaign = await resolveCampaign();
        const { data } = await api(`/${campaign.kind === 'team' ? 'team_campaigns' : 'campaigns'}/${campaign.id}`);
        const money = data?.total_amount_raised ?? data?.amount_raised;
        saved = { ...saved, total: { value: amount(money), currency: money?.currency || 'USD' } };
        persist();
        if (withIncentives) incentives = await readIncentives(campaign);
        error = null;
        updatedAt = Date.now();
      } catch (err) {
        error = err.message;
      }
    },

    // Forgets the credentials and campaign.
    reset() {
      saved = {};
      token = null;
      incentives = [];
      error = null;
      updatedAt = null;
      testTotal = null;
      fs.rmSync(file, { force: true });
    },
    file,
  };
}
