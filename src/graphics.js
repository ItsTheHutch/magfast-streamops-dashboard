// Broadcast graphics settings: the theme (a preset from themes/, with colors and fonts changed in
// Settings) and the Omnibar (ticker messages, logos, milestones). Kept in data/graphics.json, with
// uploaded logos and fonts in data/graphics/.

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readJson, writeJsonAtomic } from './store.js';
import { FONT_TYPES, checkFontUpload } from './timerFont.js';
import { cleanText } from '../public/shared/model.js';
import {
  COLOR_ROLES,
  DEFAULT_LABELS,
  FONT_ROLES,
  MAX_LOGOS,
  crossedMilestones,
  normalizeOmnibar,
  normalizeThemeChoice,
} from '../public/shared/graphics.js';

export const IMAGE_TYPES = {
  png: { contentType: 'image/png', test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  jpg: { contentType: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  jpeg: { contentType: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  webp: { contentType: 'image/webp', test: (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' },
  gif: { contentType: 'image/gif', test: (b) => b.subarray(0, 4).toString() === 'GIF8' },
  svg: { contentType: 'image/svg+xml', test: (b) => /<svg[\s>]/i.test(b.subarray(0, 4096).toString('utf8')) },
};
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// Checks an upload is really an image of the type its name says. Returns its extension.
export function checkImageUpload(fileName, bytes) {
  const ext = path.extname(fileName).slice(1).toLowerCase();
  const type = IMAGE_TYPES[ext];
  if (!type) throw new Error('Upload a .png, .jpg, .webp, .gif or .svg image.');
  if (!bytes.length) throw new Error('That file is empty.');
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('Images can be up to 5 MB.');
  if (!type.test(bytes)) throw new Error(`That file isn't a valid .${ext} image.`);
  return ext === 'jpeg' ? 'jpg' : ext;
}

// The theme presets in themes/<id>/theme.json, by id.
export function readPresets(themesDir) {
  const presets = new Map();
  if (!fs.existsSync(themesDir)) return presets;
  for (const id of fs.readdirSync(themesDir).sort()) {
    const file = path.join(themesDir, id, 'theme.json');
    if (!/^[\w-]+$/.test(id) || !fs.existsSync(file)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      presets.set(id, {
        id,
        name: cleanText(raw.name, 80) || id,
        event: cleanText(raw.event, 80),
        colors: normalizeThemeChoice({ colors: raw.colors }).colors,
        panelOpacity: normalizeThemeChoice({ panelOpacity: raw.panelOpacity }).panelOpacity ?? 0.85,
        fonts: Object.fromEntries(FONT_ROLES.map(({ key }) => [key, cleanText(raw.fonts?.[key], 80)])),
        labels: { ...DEFAULT_LABELS, ...Object.fromEntries(Object.keys(DEFAULT_LABELS).map((k) => [k, cleanText(raw.labels?.[k], 80)]).filter(([, v]) => v)) },
        hasCss: fs.existsSync(path.join(themesDir, id, 'theme.css')),
        // Images in the theme's folder, by what they're for (total, celebrate).
        icons: Object.fromEntries(Object.entries(raw.icons ?? {})
          .filter(([key, name]) => /^\w+$/.test(key) && typeof name === 'string' && /^[\w.-]+\.(?:svg|png|webp)$/.test(name) && fs.existsSync(path.join(themesDir, id, name)))
          .map(([key, name]) => [key, `/themes/${id}/${name}`])),
      });
    } catch (err) {
      console.warn(`Skipping theme ${id}: ${err.message}`);
    }
  }
  return presets;
}

// An uploaded file as kept in graphics.json: { id?, name, ext, version }.
function normalizeUpload(raw, types) {
  if (!raw || !types[raw.ext]) return null;
  const id = cleanText(raw.id, 64);
  return { ...(id ? { id } : {}), name: cleanText(raw.name, 200) || raw.ext, ext: raw.ext, version: Number(raw.version) || 0 };
}

export function createGraphics({ dataDir, themesDir }) {
  const file = path.join(dataDir, 'graphics.json');
  const uploadsDir = path.join(dataDir, 'graphics');
  const presets = readPresets(themesDir);
  const firstPreset = () => presets.keys().next().value ?? '';

  const stored = readJson(file, {}) ?? {};
  let theme = normalizeThemeChoice(stored.theme);
  let fonts = Object.fromEntries(FONT_ROLES.map(({ key }) => [key, normalizeUpload(stored.fonts?.[key], FONT_TYPES)]));
  let logos = (Array.isArray(stored.logos) ? stored.logos : []).map((l) => normalizeUpload(l, IMAGE_TYPES)).filter((l) => l?.id);
  let omnibar = normalizeOmnibar(stored.omnibar);

  const persist = () => writeJsonAtomic(file, { theme, fonts, logos, omnibar });
  const preset = () => presets.get(theme.preset) ?? presets.get(firstPreset()) ?? null;
  const fontFile = (role, ext) => path.join(uploadsDir, `font-${role}.${ext}`);
  const logoFile = (logo) => path.join(uploadsDir, `logo-${logo.id}.${logo.ext}`);

  function writeUpload(target, bytes) {
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(`${target}.tmp`, bytes);
    fs.renameSync(`${target}.tmp`, target);
  }

  return {
    uploadsDir,

    // What graphics pages and the dashboard see: the theme with the preset filled in.
    status() {
      const p = preset();
      return {
        presets: [...presets.values()].map(({ id, name, event }) => ({ id, name, event })),
        theme: {
          preset: p?.id ?? '',
          name: p?.name ?? '',
          event: p?.event ?? '',
          css: p?.hasCss ? `/themes/${p.id}/theme.css` : null,
          colors: { ...(p?.colors ?? {}), ...theme.colors },
          presetColors: p?.colors ?? {},
          panelOpacity: theme.panelOpacity ?? p?.panelOpacity ?? 0.85,
          labels: p?.labels ?? DEFAULT_LABELS,
          icons: p?.icons ?? {},
          fonts: Object.fromEntries(FONT_ROLES.map(({ key }) => [key, fonts[key]
            ? { uploaded: true, name: fonts[key].name, url: `/graphics-assets/font/${key}?v=${fonts[key].version}`, version: fonts[key].version }
            : { uploaded: false, family: p?.fonts[key] ?? '' }])),
        },
        logos: logos.map((l) => ({ id: l.id, name: l.name, url: `/graphics-assets/logo/${l.id}?v=${l.version}` })),
        omnibar,
      };
    },

    saveTheme(raw) {
      const next = normalizeThemeChoice(raw);
      if (next.preset && !presets.has(next.preset)) throw new Error('That theme isn\'t installed.');
      // Colors the same as the preset's aren't changes, so a new preset version can update them.
      const base = presets.get(next.preset || theme.preset)?.colors ?? {};
      for (const { key } of COLOR_ROLES) if (next.colors[key] === base[key]) delete next.colors[key];
      theme = { ...next, preset: next.preset || theme.preset };
      persist();
    },

    resetThemeColors() {
      theme = { ...theme, colors: {}, panelOpacity: null };
      persist();
    },

    setFont(role, fileName, bytes) {
      if (!FONT_ROLES.some((r) => r.key === role)) throw new Error('There\'s no font of that kind.');
      const ext = checkFontUpload(fileName, bytes);
      this.clearFont(role, { save: false });
      writeUpload(fontFile(role, ext), bytes);
      fonts = { ...fonts, [role]: { name: path.basename(fileName), ext, version: Date.now() } };
      persist();
      return fonts[role];
    },

    clearFont(role, { save = true } = {}) {
      for (const ext of Object.keys(FONT_TYPES)) fs.rmSync(fontFile(role, ext), { force: true });
      fonts = { ...fonts, [role]: null };
      if (save) persist();
    },

    // { path, contentType } for serving an uploaded font, or null.
    fontAsset(role) {
      const font = fonts[role];
      return font ? { path: fontFile(role, font.ext), contentType: FONT_TYPES[font.ext].contentType } : null;
    },

    addLogo(fileName, bytes) {
      if (logos.length >= MAX_LOGOS) throw new Error(`The Omnibar can rotate up to ${MAX_LOGOS} logos.`);
      const ext = checkImageUpload(fileName, bytes);
      const logo = { id: randomUUID(), name: path.basename(fileName).replace(/\.[^.]+$/, ''), ext, version: Date.now() };
      writeUpload(logoFile(logo), bytes);
      logos = [...logos, logo];
      persist();
      return logo;
    },

    // The logos in a new order (by id). Logos left out are deleted.
    setLogos(ids) {
      const wanted = (Array.isArray(ids) ? ids : []).map(String);
      for (const logo of logos.filter((l) => !wanted.includes(l.id))) fs.rmSync(logoFile(logo), { force: true });
      logos = wanted.map((id) => logos.find((l) => l.id === id)).filter(Boolean);
      persist();
    },

    logoAsset(id) {
      const logo = logos.find((l) => l.id === id);
      return logo ? { path: logoFile(logo), contentType: IMAGE_TYPES[logo.ext].contentType } : null;
    },

    // Saves the Omnibar settings. New milestones the total has already passed count as reached, so
    // adding last year's total mid-marathon doesn't celebrate it straight away.
    saveOmnibar(raw, total = null) {
      const next = normalizeOmnibar({ ...omnibar, ...(raw ?? {}) });
      for (const m of next.milestones) {
        const before = omnibar.milestones.find((o) => o.id === m.id);
        const unchanged = before && before.amount === m.amount;
        m.reached = unchanged ? before.reached : total !== null && total >= m.amount;
      }
      omnibar = next;
      persist();
      return omnibar;
    },

    // Called with each donation total read. Marks milestones passed, and returns the highest one
    // newly passed (celebrate, or null) and whether any changed. With no earlier total (the first
    // ever read), nothing is celebrated.
    passMilestones(before, after) {
      const crossed = before === null ? [] : crossedMilestones(omnibar.milestones, before, after);
      // Milestones at or below the total that were never celebrated (the total was first read
      // above them) are marked reached quietly.
      let changed = false;
      for (const m of omnibar.milestones) {
        if (!m.reached && m.amount <= after) {
          m.reached = true;
          changed = true;
        }
      }
      if (changed) persist();
      return { celebrate: crossed.at(-1) ?? null, changed };
    },

    milestone(id) {
      return omnibar.milestones.find((m) => m.id === id) ?? null;
    },

    // For the nuclear reset.
    reset() {
      theme = normalizeThemeChoice({});
      fonts = Object.fromEntries(FONT_ROLES.map(({ key }) => [key, null]));
      logos = [];
      omnibar = normalizeOmnibar({});
      fs.rmSync(uploadsDir, { recursive: true, force: true });
      fs.rmSync(file, { force: true });
    },
    file,
  };
}
