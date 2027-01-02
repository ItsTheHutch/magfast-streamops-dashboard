// Broadcast graphics settings: the theme (a preset from themes/, with colors, fonts and icons
// changed in Settings) and the Omnibar (ticker messages, logos, milestones, colors and the
// donation total's icons for each range of totals). Kept in
// data/graphics.json, with uploaded logos, fonts and icons in data/graphics/.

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
  ICON_ROLES,
  MAX_LOGOS,
  MAX_SAVED_THEMES,
  MAX_TOTAL_ICONS,
  crossedMilestones,
  formatMoney,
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

// What a theme has its own of, which Settings can replace with uploads.
const ASSETS = {
  fonts: { prefix: 'font', roles: FONT_ROLES, types: FONT_TYPES, check: checkFontUpload },
  icons: { prefix: 'icon', roles: ICON_ROLES, types: IMAGE_TYPES, check: checkImageUpload },
};
const ASSET_KINDS = Object.keys(ASSETS);
const eachRole = (fn) => ASSET_KINDS.flatMap((kind) => ASSETS[kind].roles.map(({ key }) => fn(kind, key)));
// { fonts: { display, body }, icons: { total, celebrate } }, each an upload or null.
const readAssets = (raw) => Object.fromEntries(ASSET_KINDS.map((kind) => [kind, Object.fromEntries(ASSETS[kind].roles
  .map(({ key }) => [key, normalizeUpload(raw?.[kind]?.[key], ASSETS[kind].types)]))]));
function checkRole(kind, role) {
  if (!ASSETS[kind]?.roles.some((r) => r.key === role)) throw new Error(`There's no ${kind === 'icons' ? 'icon' : 'font'} of that kind.`);
}

// A donation amount: dollars and cents, never below zero.
const cleanAmount = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(Math.min(1e9, Math.max(0, n)) * 100) / 100 : 0;
};

export function createGraphics({ dataDir, themesDir }) {
  const file = path.join(dataDir, 'graphics.json');
  const uploadsDir = path.join(dataDir, 'graphics');
  const presets = readPresets(themesDir);
  const firstPreset = () => presets.keys().next().value ?? '';

  const stored = readJson(file, {}) ?? {};
  let theme = normalizeThemeChoice(stored.theme);
  // The fonts and icons uploaded or copied from a saved theme, in use now.
  let uploads = readAssets(stored);
  let logos = (Array.isArray(stored.logos) ? stored.logos : []).map((l) => normalizeUpload(l, IMAGE_TYPES)).filter((l) => l?.id);
  let omnibar = normalizeOmnibar(stored.omnibar);
  // Icons for the donation total, each shown from its amount up to the next one's:
  // { id, name, ext, version, from }, lowest first.
  let totalIcons = (Array.isArray(stored.totalIcons) ? stored.totalIcons : [])
    .map((icon) => {
      const upload = normalizeUpload(icon, IMAGE_TYPES);
      return upload?.id ? { ...upload, from: cleanAmount(icon.from) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.from - b.from);
  // Images shown before a ticker message's title: { id (the message's), name, ext, version }.
  let messageImages = (Array.isArray(stored.messageImages) ? stored.messageImages : [])
    .map((image) => normalizeUpload(image, IMAGE_TYPES))
    .filter((image) => image?.id && omnibar.messages.some((m) => m.id === image.id));
  // Themes saved from Settings: { id, name, preset, colors, panelOpacity, fonts, icons }. Their
  // fonts and icons are copies, kept in data/graphics/themes/<id>/.
  let savedThemes = (Array.isArray(stored.savedThemes) ? stored.savedThemes : [])
    .map((t) => ({
      id: cleanText(t?.id, 64),
      name: cleanText(t?.name, 60),
      preset: cleanText(t?.preset, 64),
      colors: normalizeThemeChoice({ colors: t?.colors }).colors,
      panelOpacity: normalizeThemeChoice({ panelOpacity: t?.panelOpacity }).panelOpacity,
      ...readAssets(t),
    }))
    .filter((t) => t.id && t.name && presets.has(t.preset));

  const persist = () => writeJsonAtomic(file, { theme, ...uploads, logos, omnibar, totalIcons, messageImages, savedThemes });
  const savedTheme = () => savedThemes.find((t) => t.id === theme.saved) ?? null;
  const preset = () => presets.get(savedTheme()?.preset ?? theme.preset) ?? presets.get(firstPreset()) ?? null;
  const activeFile = (kind, role, ext) => path.join(uploadsDir, `${ASSETS[kind].prefix}-${role}.${ext}`);
  const savedFile = (id, kind, role, ext) => path.join(uploadsDir, 'themes', id, `${ASSETS[kind].prefix}-${role}.${ext}`);

  // The theme the working copy is based on: a saved theme, or a built-in one (whose fonts and
  // icons are its own).
  function base() {
    const saved = savedTheme();
    if (saved) return saved;
    const p = preset();
    return { preset: p?.id ?? '', colors: p?.colors ?? {}, panelOpacity: p?.panelOpacity ?? 0.85, ...readAssets({}) };
  }
  const resolvedColors = () => ({ ...(preset()?.colors ?? {}), ...base().colors, ...theme.colors });
  const resolvedOpacity = () => theme.panelOpacity ?? base().panelOpacity ?? 0.85;
  const sameUpload = (a, b) => (a?.version ?? null) === (b?.version ?? null);
  const fromTheme = (kind, role) => sameUpload(uploads[kind][role], base()[kind][role]);
  const changed = () => Object.keys(theme.colors).length > 0 || theme.panelOpacity !== null
    || eachRole(fromTheme).includes(false);

  function removeActive(kind, role) {
    for (const ext of Object.keys(ASSETS[kind].types)) fs.rmSync(activeFile(kind, role, ext), { force: true });
    uploads = { ...uploads, [kind]: { ...uploads[kind], [role]: null } };
  }

  // Puts a theme's own font or icon back in use: a saved theme's copy, or none (the preset's).
  function useBase(kind, role) {
    removeActive(kind, role);
    const upload = base()[kind][role];
    if (!upload) return;
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.copyFileSync(savedFile(base().id, kind, role, upload.ext), activeFile(kind, role, upload.ext));
    uploads = { ...uploads, [kind]: { ...uploads[kind], [role]: { ...upload } } };
  }
  const useBaseForAll = () => eachRole(useBase);

  // Copies the fonts and icons in use into a saved theme's folder, replacing what was there.
  // Returns them as { fonts, icons }.
  function snapshotUploads(id) {
    const dir = path.join(uploadsDir, 'themes', id);
    fs.rmSync(dir, { recursive: true, force: true });
    const kept = readAssets({});
    eachRole((kind, role) => {
      const upload = uploads[kind][role];
      if (!upload) return;
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(activeFile(kind, role, upload.ext), savedFile(id, kind, role, upload.ext));
      kept[kind][role] = { ...upload };
    });
    return kept;
  }

  function setUpload(kind, role, fileName, bytes) {
    checkRole(kind, role);
    const ext = ASSETS[kind].check(fileName, bytes);
    removeActive(kind, role);
    writeUpload(activeFile(kind, role, ext), bytes);
    const upload = { name: path.basename(fileName), ext, version: Date.now() };
    uploads = { ...uploads, [kind]: { ...uploads[kind], [role]: upload } };
    persist();
    return upload;
  }

  function revertUpload(kind, role) {
    checkRole(kind, role);
    useBase(kind, role);
    persist();
  }

  // { path, contentType } for serving an uploaded font or icon, or null.
  function asset(kind, role) {
    const upload = ASSETS[kind] && Object.hasOwn(uploads[kind], role) ? uploads[kind][role] : null;
    return upload ? { path: activeFile(kind, role, upload.ext), contentType: ASSETS[kind].types[upload.ext].contentType } : null;
  }

  function checkThemeName(raw, exceptId = null) {
    const name = cleanText(raw, 60);
    if (!name) throw new Error('Give the theme a name.');
    const taken = [...presets.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())
      || savedThemes.some((t) => t.id !== exceptId && t.name.toLowerCase() === name.toLowerCase());
    if (taken) throw new Error(`There's already a theme called "${name}".`);
    return name;
  }
  const logoFile = (logo) => path.join(uploadsDir, `logo-${logo.id}.${logo.ext}`);
  const totalIconFile = (icon) => path.join(uploadsDir, `total-${icon.id}.${icon.ext}`);
  const messageImageFile = (image) => path.join(uploadsDir, `message-${image.id}.${image.ext}`);
  const findTotalIcon = (id) => {
    const icon = totalIcons.find((i) => i.id === id);
    if (!icon) throw new Error('That icon was deleted.');
    return icon;
  };
  function checkStartsUnique(list) {
    const seen = new Set();
    for (const icon of list) {
      if (seen.has(icon.from)) throw new Error(`Two icons start at ${formatMoney(icon.from)}. Give each its own amount.`);
      seen.add(icon.from);
    }
  }

  function writeUpload(target, bytes) {
    fs.mkdirSync(uploadsDir, { recursive: true });
    fs.writeFileSync(`${target}.tmp`, bytes);
    fs.renameSync(`${target}.tmp`, target);
  }

  return {
    uploadsDir,

    // What graphics pages and the dashboard see: the theme in use, with everything filled in.
    status() {
      const p = preset();
      const saved = savedTheme();
      return {
        themes: [
          ...[...presets.values()].map(({ id, name, event }) => ({ kind: 'built-in', id, name, event })),
          ...savedThemes.map(({ id, name, preset: from }) => ({ kind: 'saved', id, name, basedOn: presets.get(from)?.name ?? '' })),
        ],
        theme: {
          preset: p?.id ?? '',
          saved: saved?.id ?? null,
          // The name of the theme in use: a saved theme's, or the built-in one's.
          name: saved?.name ?? p?.name ?? '',
          presetName: p?.name ?? '',
          event: p?.event ?? '',
          css: p?.hasCss ? `/themes/${p.id}/theme.css` : null,
          colors: resolvedColors(),
          baseColors: { ...(p?.colors ?? {}), ...base().colors },
          panelOpacity: resolvedOpacity(),
          basePanelOpacity: base().panelOpacity ?? 0.85,
          changed: changed(),
          labels: p?.labels ?? DEFAULT_LABELS,
          fonts: Object.fromEntries(FONT_ROLES.map(({ key }) => [key, uploads.fonts[key]
            ? {
              uploaded: true,
              fromTheme: fromTheme('fonts', key),
              name: uploads.fonts[key].name,
              url: `/graphics-assets/font/${key}?v=${uploads.fonts[key].version}`,
              version: uploads.fonts[key].version,
            }
            : { uploaded: false, family: p?.fonts[key] ?? '' }])),
          // Each icon's address (or null for none), and where it came from.
          icons: Object.fromEntries(ICON_ROLES.map(({ key }) => [key, uploads.icons[key]
            ? {
              uploaded: true,
              fromTheme: fromTheme('icons', key),
              name: uploads.icons[key].name,
              url: `/graphics-assets/icon/${key}?v=${uploads.icons[key].version}`,
            }
            : { uploaded: false, url: p?.icons[key] ?? null }])),
        },
        logos: logos.map((l) => ({ id: l.id, name: l.name, url: `/graphics-assets/logo/${l.id}?v=${l.version}` })),
        totalIcons: totalIcons.map((i) => ({ id: i.id, name: i.name, from: i.from, url: `/graphics-assets/total/${i.id}?v=${i.version}` })),
        // Each ticker message's image address, by message id.
        messageImages: Object.fromEntries(messageImages.map((i) => [i.id, `/graphics-assets/message/${i.id}?v=${i.version}`])),
        omnibar,
      };
    },

    // Colors and see-through changed in Settings. Values the same as the theme's own aren't changes.
    saveTheme(raw) {
      const next = normalizeThemeChoice(raw);
      const own = { ...(preset()?.colors ?? {}), ...base().colors };
      for (const { key } of COLOR_ROLES) if (next.colors[key] === own[key]) delete next.colors[key];
      const opacity = next.panelOpacity === null || next.panelOpacity === base().panelOpacity ? null : next.panelOpacity;
      theme = { ...theme, colors: next.colors, panelOpacity: opacity };
      persist();
    },

    // Switches to a built-in or saved theme. Unsaved changes are dropped.
    selectTheme({ kind, id } = {}) {
      if (kind === 'saved') {
        const saved = savedThemes.find((t) => t.id === id);
        if (!saved) throw new Error('That theme was deleted.');
        theme = { preset: saved.preset, saved: saved.id, colors: {}, panelOpacity: null };
      } else {
        if (!presets.has(id)) throw new Error('That theme isn\'t installed.');
        theme = { preset: id, saved: null, colors: {}, panelOpacity: null };
      }
      useBaseForAll();
      persist();
    },

    // Puts the theme in use back as it was: its own colors, see-through, fonts and icons.
    revertTheme() {
      theme = { ...theme, colors: {}, panelOpacity: null };
      useBaseForAll();
      persist();
    },

    // Saves the look in use as a new theme, which then becomes the one in use. Built-in themes
    // are never changed.
    saveThemeAs(rawName) {
      const name = checkThemeName(rawName);
      if (savedThemes.length >= MAX_SAVED_THEMES) throw new Error(`There can be up to ${MAX_SAVED_THEMES} saved themes. Delete one first.`);
      const id = randomUUID();
      const saved = { id, name, preset: preset().id, colors: resolvedColors(), panelOpacity: resolvedOpacity(), ...snapshotUploads(id) };
      savedThemes = [...savedThemes, saved];
      theme = { preset: saved.preset, saved: id, colors: {}, panelOpacity: null };
      persist();
      return saved;
    },

    // Saves the changes into the saved theme in use.
    updateSavedTheme() {
      const saved = savedTheme();
      if (!saved) throw new Error('Built-in themes can\'t be changed. Save as a new theme instead.');
      Object.assign(saved, { colors: resolvedColors(), panelOpacity: resolvedOpacity(), ...snapshotUploads(saved.id) });
      theme = { ...theme, colors: {}, panelOpacity: null };
      persist();
      return saved;
    },

    // Deletes a saved theme. If it's in use, the theme it was based on takes over.
    deleteSavedTheme(id) {
      const saved = savedThemes.find((t) => t.id === id);
      if (!saved) throw new Error('That theme was already deleted.');
      const inUse = theme.saved === id;
      savedThemes = savedThemes.filter((t) => t.id !== id);
      fs.rmSync(path.join(uploadsDir, 'themes', id), { recursive: true, force: true });
      if (inUse) {
        theme = { preset: saved.preset, saved: null, colors: {}, panelOpacity: null };
        useBaseForAll();
      }
      persist();
    },

    setFont: (role, fileName, bytes) => setUpload('fonts', role, fileName, bytes),
    setIcon: (role, fileName, bytes) => setUpload('icons', role, fileName, bytes),
    // Go back to the theme's own font or icon.
    revertFont: (role) => revertUpload('fonts', role),
    revertIcon: (role) => revertUpload('icons', role),
    fontAsset: (role) => asset('fonts', role),
    iconAsset: (role) => asset('icons', role),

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

    // A new icon for the donation total, shown once the total reaches `from`.
    addTotalIcon(fileName, bytes, from) {
      if (totalIcons.length >= MAX_TOTAL_ICONS) throw new Error(`There can be up to ${MAX_TOTAL_ICONS} icons for the total.`);
      const icon = { id: randomUUID(), name: path.basename(fileName).replace(/\.[^.]+$/, ''), ext: '', version: Date.now(), from: cleanAmount(from) };
      checkStartsUnique([...totalIcons, icon]);
      icon.ext = checkImageUpload(fileName, bytes);
      writeUpload(totalIconFile(icon), bytes);
      totalIcons = [...totalIcons, icon].sort((a, b) => a.from - b.from);
      persist();
      return icon;
    },

    // A different image for one of the total's icons, keeping its amount.
    replaceTotalIcon(id, fileName, bytes) {
      const icon = findTotalIcon(id);
      const ext = checkImageUpload(fileName, bytes);
      fs.rmSync(totalIconFile(icon), { force: true });
      Object.assign(icon, { name: path.basename(fileName).replace(/\.[^.]+$/, ''), ext, version: Date.now() });
      writeUpload(totalIconFile(icon), bytes);
      persist();
      return icon;
    },

    // The total's icons with new starting amounts ([{ id, from }]). Icons left out are deleted.
    setTotalIcons(list) {
      const wanted = (Array.isArray(list) ? list : []).map((item) => ({ ...findTotalIcon(String(item?.id)), from: cleanAmount(item?.from) }));
      checkStartsUnique(wanted);
      for (const icon of totalIcons.filter((i) => !wanted.some((w) => w.id === i.id))) fs.rmSync(totalIconFile(icon), { force: true });
      totalIcons = wanted.sort((a, b) => a.from - b.from);
      persist();
    },

    totalIconAsset(id) {
      const icon = totalIcons.find((i) => i.id === id);
      return icon ? { path: totalIconFile(icon), contentType: IMAGE_TYPES[icon.ext].contentType } : null;
    },

    // An image for a ticker message, shown before its title (or alone, with no title).
    setMessageImage(id, fileName, bytes) {
      if (!omnibar.messages.some((m) => m.id === id)) throw new Error('That message was deleted.');
      const ext = checkImageUpload(fileName, bytes);
      const old = messageImages.find((i) => i.id === id);
      if (old) fs.rmSync(messageImageFile(old), { force: true });
      const image = { id, name: path.basename(fileName).replace(/\.[^.]+$/, ''), ext, version: Date.now() };
      writeUpload(messageImageFile(image), bytes);
      messageImages = [...messageImages.filter((i) => i.id !== id), image];
      persist();
      return image;
    },

    removeMessageImage(id) {
      const image = messageImages.find((i) => i.id === id);
      if (!image) return;
      fs.rmSync(messageImageFile(image), { force: true });
      messageImages = messageImages.filter((i) => i.id !== id);
      persist();
    },

    messageImageAsset(id) {
      const image = messageImages.find((i) => i.id === id);
      return image ? { path: messageImageFile(image), contentType: IMAGE_TYPES[image.ext].contentType } : null;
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
      // A deleted message's image goes with it.
      for (const image of messageImages.filter((i) => !omnibar.messages.some((m) => m.id === i.id))) {
        fs.rmSync(messageImageFile(image), { force: true });
      }
      messageImages = messageImages.filter((i) => omnibar.messages.some((m) => m.id === i.id));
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
      uploads = readAssets({});
      logos = [];
      totalIcons = [];
      messageImages = [];
      omnibar = normalizeOmnibar({});
      savedThemes = [];
      fs.rmSync(uploadsDir, { recursive: true, force: true });
      fs.rmSync(file, { force: true });
    },
    file,
  };
}
