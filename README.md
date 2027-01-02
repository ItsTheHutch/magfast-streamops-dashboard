# magFAST StreamOps Dashboard

A browser-based dashboard for running the [magFAST](https://horaro.net/magfast) charity speedrun marathon stream. It runs on the stream PC and is opened in a web browser on that same PC.

What it does (✅ done, 🚧 planned):

- ✅ Edit the current segment, up to 4 performers, and the next segment, writing them to text files that OBS text sources read
- ✅ Performer directory: pronouns and socials saved once and filled in automatically by name
- ✅ Import performers from an Excel workbook, CSV or tab-separated file
- ✅ Speedrun timer on the Dashboard, with a finish button per runner for races of up to 4, and an uploadable timer font
- ✅ The timer as an OBS Browser source
- ✅ Import the run order from Horaro, show it on Schedule, and fill the Segment tab from it
- ✅ Omnibar browser source: rotating logos, an info ticker, the Tiltify donation total and milestone celebrations
- ✅ Broadcast themes: each year's look as a theme, with colors, fonts and icons changeable on the Graphics tab
- 🚧 Scene graphics: Intro, Outro, Host, 16:9 and 4:3 Game, Race, Donations & Dragons, Juggleshow, Coming up next, Child's Play Info
- ✅ Update the Twitch stream title and category from the Dashboard

## Requirements

- [Node.js](https://nodejs.org/) 26 or newer

## Getting started

```bash
npm install
npm start
```

Then open <http://localhost:3000> on the same PC. Only that PC can reach it (see [Security](#security)).

`npm run dev` restarts the server automatically when files change. `npm test` runs the tests.

## Configuration

The defaults live in `config/config.example.json`. To change any of them, copy that file to `config/config.json` and edit the copy. `config/config.json` is gitignored because it holds API secrets, and it only needs the keys you're changing.

| Key | Purpose |
|---|---|
| `port`, `host` | Where the server listens. The default, `127.0.0.1:3000`, means only this PC can open the dashboard. `0.0.0.0` lets other computers on the network open it too, by the PC's IP address. There's no password, so only do that on a network you trust. |
| `outputDir` | Folder that OBS text files are written to. Relative paths are resolved from the project folder. |
| `dataDir` | Folder for saved state, the performer directory, logos and tokens |
| `horaro` | Default Horaro schedule (`magfast` / `2027`), hidden-column key and column names. The Settings tab overrides these. |
| `tiltify` | Campaign ID and API credentials for the donation total and incentives |
| `twitch` | Optional default Twitch app credentials (`clientId`, `clientSecret`) and `redirectUri`. Usually entered on the Settings tab instead. |

## Using the dashboard

**Dashboard tab.** Opens by default. On the left is the saved Live Segment, meaning what's on stream rather than unsaved edits, with a compact list of its performers (only the slots that are filled in). The saved Next Segment is shown the same way underneath. On the right is the speedrun timer.

- **Promoting from the Dashboard:** tick **Next Segment is ready to go live** to enable **Move to Live**. It does the same as the button on the Segment tab: it saves straight away, the first future run moves up into Next Segment, and **Undo move** works from either tab. Afterwards the checkbox clears.
- **When the checkbox is unavailable:** it's disabled, with the reason shown, while the Segment tab has unsaved changes or Next Segment isn't ready. A tick clears if Next Segment changes after you ticked it.

- **Timer controls:** **Start**, **Pause**, **Resume** and **Reset**. Reset asks first.
- **Finishing a run:** the timer's own **Finish** button stops it, and **Undo finish** carries on as though it never stopped.
- **Race Mode** appears when the Live Segment has two or more performers, and it's off by default. A single performer is never a race, and co-op runs can leave it off. Turning it on swaps the timer's Finish button for one **Finish** button per runner. Each runner's time and placing are recorded, with placings shown in gold, silver, bronze and steel blue, and the timer stops when the last runner finishes. **Undo finish** reopens a runner.
- **Locking and reset:** Race Mode can't be switched while any finish time is recorded. **Reset** turns it back off.
- **Shared and saved:** every open dashboard shows the same timer, and it's saved in `data/state.json`, so it survives a server restart.
- **Moving to a new segment** doesn't reset the timer. Reset it when the next run starts.

**Twitch (on the Dashboard, under the timer).** Shows the channel's current stream title and category as Twitch has them, checked every minute. Until the channel's account is connected, it's a single line pointing to Settings.

- **Changing them:** edit the title (up to 140 characters), search for a category and pick it from the list, and click **Update Twitch**. Clear the category box to remove the category.
- **Use Live Segment:** fills the title from the Live Segment using the title template in Settings, tagging performers as `@` and their social handle. For a Core Content segment it also looks up the game as the category.
- **Reminder:** when the Live Segment changes in a way a title could show (name, category, estimate, type, or performers and their socials), the box turns amber and asks you to update Twitch. This happens whether the change was saved from the Segment tab or moved to Live from the Dashboard. It clears when you click **Update Twitch** or **Dismiss**.
- **Before it works:** connect the channel's account in Settings.

**On stream (on the Dashboard, under Twitch).** The donation total as the Omnibar shows it, and whether Tiltify is being read. While a test amount is on stream, the amount turns amber and a warning says so, with **Back to the real total**. **Omnibar settings** opens the Graphics tab.

**Segment tab.** The tab has three parts:

- **Live Segment** is what's on stream now.
- **Next Segment** is where you set up the next segment while the live one runs.
- **Future runs** lists the four runs after that. They're shown on the break scene.

Every segment and future run needs a **Segment type**, either **Core Content** or **Host/Interstitial**, before it can be saved. The Live Segment panel is tinted teal for Core Content or lavender for Host/Interstitial, and both segments show their type in the top-right corner.

Changed fields are marked in amber until you click **Save** (or press Ctrl+S). Saving rewrites the OBS text files and updates every open dashboard. **Revert** discards unsaved edits. If another operator saves while you're editing, only the fields you haven't touched update.

**Move Next Segment to Live** asks you to confirm, then saves straight away:

- Next Segment goes live.
- The first future run moves into Next Segment. Its performer names are split on `vs`, `,`, `&`, `+` and `and`, then looked up in the directory.
- The other future runs move up a row.

**Undo move** puts everything back as it was, including any unsaved edits you had. It stays available until the next save.

Estimates are always saved as `H:MM:SS`. They're typed left to right like a date: `1`, `3`, `0` gives `1:30:00`. The cursor skips the colons, typing `:` jumps to the next part, and a minutes or seconds digit over 5 becomes `0X` (`1`, `7` gives `1:07:00`). Backspace zeroes the digit before the cursor.

A segment can have one to four performers. Unused slots stay empty, with Social set to **Not set**. Pasting a Twitch, YouTube or Kick profile link into **Handle or URL** sets the platform for you.

Typing or picking a name that's in the performer directory fills in that performer's pronouns and socials. Names that aren't in the directory get a **Not in directory** badge, and **Save to directory** adds them.

**Schedule tab.** Shows the imported Horaro schedule, grouped by day.

- **Top of the page:** when the schedule was last checked, when it last changed on Horaro, and when the next check is. **Refresh schedule** checks straight away. If a check fails, the last good copy stays on screen with the error above it.
- **Cancelled runs** (names containing `[CANCELLED]`) are struck through and skipped when the Segment tab is filled.
- **Load as Next** on a run puts it in Next Segment and the four runs after it in Future runs, saved straight away. From then on the Segment tab follows the schedule.
- **While following:** moving a segment to Live pulls the next run into the last Future runs row. When Horaro changes, Next Segment and Future runs rows you haven't edited by hand update. Rows you've edited are kept, and the Live Segment is never changed. The rows on the Segment tab are marked Live, Next and Future run 1–4.
- **Stop following** leaves the rows as they are.

**Performers tab.** Add, edit and delete directory entries. Handles can be pasted as `@name` or as a full profile URL; they're cleaned up to just the handle. The stream title tags each performer with their social handle, whatever the platform, unless it's a link such as a website. While the directory is empty, the tab offers a spreadsheet import instead, with **Add a performer by hand** for adding one at a time.

**Performer import** (on the empty Performers tab, and in Settings). Drop or choose an Excel workbook (`.xlsx`), CSV or tab-separated file; from Google Sheets, use File › Download. The first row holds column headings, in any order:

| Column | Notes |
|---|---|
| **Name** (required) | `Runner`, `Performer` or `Display name` work too. Existing performers are matched by name, ignoring case. |
| Pronouns | As written, e.g. `they/them`. |
| Social | A profile link (`twitch.tv/…`, `youtube.com/@…`, `kick.com/…` or a website), or a handle with a **Platform** column beside it. |
| Twitch, YouTube, Kick, Website | Instead of Social: one column per site. The first one filled in is used. |

Before anything is saved, a preview lists every row as **New**, **Updates pronouns/social**, **Already up to date** or **Skipped** (no name, or the same name as an earlier row). Performers already in the directory can be updated from the file or kept as they are, and blank cells never erase anything. Only the first visible sheet of a workbook is read. CSV files saved by Excel in Windows-1252 or with semicolons work as well. A backup of the directory goes to `data/backups` before each import. Settings has a template to download.

**Settings tab: Horaro schedule.**

- **Address and hidden key:** the schedule's address, like `https://horaro.net/magfast/2027`, and the hidden-column key if the schedule has hidden columns.
- **Columns:** which Horaro column holds the start time, segment name, category, performers, estimate and segment type.
- **Start (optional):** left blank (or set to `When`), the Schedule's Start column shows Horaro's own start time. Name another column to show its text instead. Days are still grouped by Horaro's start time.
- **Estimate (optional):** the run estimate, from the `Estimate` column by default. It's what Next Segment and Future runs get. Left blank, or if the schedule has no such column, Horaro's Duration is used instead.
- **Duration:** the Schedule tab also shows Horaro's own length for each item, which is the run plus its setup.
- **Segment type (optional):** left blank, every run is Core Content. With a column chosen, a segment is Host/Interstitial when that column contains a word you choose, `Interstitial` by default, and Core Content otherwise.
- **Categories:** an option removes the `Speedrun - ` and `Interstitial - ` prefixes from categories.
- **Checks:** how often to check for changes, every 5 minutes by default.
- **Where it's kept:** the last imported schedule is saved in `data/schedule.json`, so it's still there after a restart or without internet.
- **Reset schedule data** (red) deletes the imported schedule and puts these settings back to their defaults. The Segment tab stops following the schedule but keeps its rows.

**Settings tab: Twitch.**

1. Register an application at [dev.twitch.tv/console/apps](https://dev.twitch.tv/console/apps): Category *Broadcaster Suite*, Client Type *Confidential*, with the OAuth Redirect URL shown in Settings (`http://localhost:3000/auth/twitch/callback` by default).
2. Enter its Client ID and Client Secret in Settings and save.
3. On the OBS PC, click **Connect Twitch account** and sign in as **the channel's own account**. Only the channel owner can change its title and category.

How it works:
- **Signing in:** Twitch only returns the sign-in to the registered address, which uses `localhost`, so connecting has to be done on the OBS PC.
- **What's stored:** the secret and sign-in tokens stay on the server in `data/twitch.json`. They're never sent to the browser, and are renewed automatically when they expire.
- **Settings:** the title template uses `{name}`, `{category}`, `{estimate}` and `{performers}` (`{@performers}` works too, and capitalization doesn't matter). `{performers}` becomes `@BlazeBops & @kirara`, using each performer's social handle, or their name if they have no handle or it's a website. Settings shows a preview of the title for the current Live Segment, and won't save a template with an unrecognized placeholder. **Disconnect** signs the account out and keeps the Client ID and Secret.

**Graphics tab.** Everything on the stream's broadcast graphics. A list on the left picks the page: **Omnibar** and **Up Next** (nothing to set up yet), then **Broadcast theme** and **Timer font**. The page is part of the address, like `#graphics/theme`, so a reload or bookmark opens it. On a narrow window the list becomes a row above the page.

**Graphics tab: Omnibar.** The bar's content and look. A live preview of the bar stays at the top as you scroll, so each change shows as you make it. What changes during the show comes first (donation total, ticker, milestones), then what's set up once (bar look, total icons, logos, and the address to add to OBS).

- **Omnibar:** the bar along the bottom of every scene. In OBS, add a **Browser** source of 1920×1080 covering the whole canvas, above everything else, with the address shown (`http://localhost:3000/graphics/omnibar`). Put it in each scene with **Paste (Reference)** so the ticker and logos keep running through scene changes. If scrolling looks choppy in OBS, check the source's frame rate matches the canvas (60 fps).
- **Long ticker lines:** a line too long for the bar is typed until it reaches the edge, then crawls left smoothly. **Scroll speed** on the Ticker card sets how fast (170 pixels a second by default; changes apply straight away, even to a line already moving). The item stays up until the whole line has been shown, even past its usual time.
- **Donation total:** from Tiltify, checked every 15 seconds, and counted up on stream when it rises. The line under it ("raised for Child's Play") can be changed here. The total takes the room it needs, so the ticker narrows a little as digits are added; while counting up it takes the final amount's width at once, so the bar shifts once rather than at each new digit.
- **Bar look:** the Omnibar's background, the line along its top and the separators between the logos, ticker and total can each have their own color. Until one is picked, the background follows the theme's panel color, the separators its frame color, and the top line (a single line along the top edge) is black. **Top line thickness** sets how thick that line is, from 0 (no line) to 12 pixels (2 by default); the bar's content keeps its height, so a thicker line grows upward. How see-through the background is still comes from the theme's panel see-through. Separators can be a line with a diamond (the default), just a line, or none.
- **Total icons:** a different icon in front of the donation total for each range of totals, such as a green rupee to start, blue from $1,000 and red from $5,000. Each icon shows from its amount until the next one's; below the lowest, the theme's own icon shows. When the total passes into a new range, even partway through counting up, the old icon breaks up into pixels and the new one resolves out of them. Amounts can be changed and images replaced at any time; a test amount is the easiest way to see each one. Kept in `data/graphics/`.
- **Test amount:** shows an amount you type on every Omnibar, OBS included, in place of the real total, to see how it looks. The card says so while it's on, with **Back to the real total**. It isn't saved (a restart goes back to the real total), and milestones aren't passed or celebrated for it.
- **Ticker:** your messages, upcoming runs (Next Segment and Future runs) and Tiltify incentives and bid wars take turns, each written out like in-game dialogue. Messages can be turned off, edited and reordered; changes show on stream as soon as you leave a field.
- **Message titles and images:** each message has its own title, shown before it (the theme's, "Hey! Listen!", to start with; empty for none), and can have an image, shown before the title. With an image and no title, the image shows alone.
- **Upcoming runs:** Next Segment is titled "UP NEXT" and each of the Future runs "COMING LATER"; both titles can be changed (or left empty for none). **Runs to include** sets how many take turns in the ticker: Next Segment only, or Next Segment and up to all 4 Future runs (the default). Under the title, the ticker can show how long until the run starts: "IN 25 MIN", "IN 30 HR 15 MIN", or "STARTING SOON" once it's due. **Show the time in** can add days instead ("IN 1 DAY 6 HR 15 MIN"). **Count down from** chooses where the time comes from:
  - **The timer** (the default) starts from when the Live Segment's timer started, allowing for pauses, and adds each segment's Horaro Duration (its run plus setup), or its estimate if it isn't on the schedule. So it follows the event running ahead or behind. Until the timer has been started, or if a segment's length isn't known, Horaro's start times are used.
  - **Horaro's start times** counts down to each run's start time on the imported schedule.
- **Incentives to include:** all of Tiltify's active incentives and bid wars take turns (the default), or just the first few, in Tiltify's order: targets first, then bid wars.
- **Milestones:** amounts like previous marathon totals. When the total passes one, every Omnibar plays a celebration in the middle of the bar, where the ticker is: the icon and title rise into the center and hold for two seconds, then slide left as the milestone's amount, with its message under it, slides out to the right from behind a thin rule in the separator color (hidden when separators are off). A message too long for the space crawls, like a ticker line. The ticker carries on afterwards. Each celebrates once; one added below the current total counts as already passed. **Preview** plays it in the dashboard's preview only, and **Play on stream** (after asking) plays it live. **Celebration title** is the line above its message and amount ("MILESTONE ACHIEVED" by default, or empty for none).
- **Logos:** shown one at a time, in the order set here. PNG, JPG, WebP, GIF or SVG, up to 5 MB, kept in `data/graphics/`.

**Graphics tab: broadcast theme.** The look of the stream's graphics. The dashboard keeps its own look.

- **Changing it:** colors (panel, frame, text, accent, donation total and sparkle) and how see-through the panels are apply on stream as you change them. Fonts for headings and text can be uploaded (`.woff2`, `.woff`, `.ttf` or `.otf`, up to 10 MB), and so can icons: the one next to the donation total, and the one in milestone celebrations (PNG, SVG, WebP, GIF or JPG, up to 5 MB). Anything changed from the theme's own is marked in amber, and **Undo changes** puts it all back.
- **Built-in themes** (from `themes/`) never change. **Save as new theme** keeps the colors, see-through, fonts and icons you have under a new name, with copies of any uploaded files, and switches to it.
- **Saved themes** can be changed and then saved again with **Save changes to…**, or deleted (the graphics go back to the built-in theme they were based on). They're kept in `data/graphics.json`, with their fonts and icons in `data/graphics/themes/`.
- **Switching themes** asks first when there are unsaved changes, since they'd be lost.

**Graphics tab: timer font.** Upload a `.woff2`, `.woff`, `.ttf` or `.otf` file of up to 10 MB to use for the timer. The file is kept in `data/fonts/`. **Use default font** switches back.

**Graphics tab: timer for OBS.** The Timer font page also shows the timer page's address with a **Copy** button. In OBS, add a **Browser** source with that address, for example `http://localhost:3000/overlay/timer.html` on the OBS PC.

- **What it shows:** just the clock, on a transparent background, in the timer font. It fills whatever size you give the source and stays in step with the Dashboard.
- **Changing its look:** use the Browser source's **Custom CSS**, for example `.clock { color: gold; text-align: left; }`.
- **Status:** the page's `body` has `data-status="stopped|running|paused|finished"`, so you can style each state.

**Settings tab: Tiltify.**

1. In Tiltify's [developer hub](https://app.tiltify.com/developers), create an application. Its Redirect URI isn't used, so set it to `http://localhost`.
2. In Settings, enter its Client ID and Client Secret and the campaign's Tiltify link (`https://tiltify.com/@user/campaign`, or `https://tiltify.com/+team/campaign` for a team campaign) or ID, and save.

How it works:
- **What's read:** the campaign's total and its active incentives (targets) and bid wars (polls), through Tiltify's public API.
- **What's stored:** the settings and last total are in `data/tiltify.json`. The secret and access token are never sent to the browser.
- **Restarts:** the last total is kept, so a milestone passed while the app was closed still celebrates when it's back.

**Settings tab: Stream Deck.** Run the timer from a Stream Deck or any tool that can send a web request.

- **Setting up a button:** use the **Website** action, paste the action's address from Settings, and tick **Access in background**.
- **Addresses:** each looks like `http://localhost:3000/api/macro/timer-toggle?key=…` and accepts GET or POST.

| Action | Address ends in | Notes |
|---|---|---|
| Start / Pause / Resume | `timer-toggle` | One button for all three |
| Start, Pause, Resume | `timer-start`, `timer-pause`, `timer-resume` | |
| Finish | `timer-finish` | Ends the run. In Race Mode, use the runner actions. |
| Finish runner 1–4 | `finish-runner-1` … `finish-runner-4` | Race Mode only |
| Undo finish | `timer-undo-finish` | In Race Mode, undoes the most recent finish |
| Reset | `timer-reset` | Press twice within 3 seconds. The first press replies `202` and every dashboard shows a reminder. |
| Race Mode on/off | `race-mode` | Same rules as the switch |

- **Replies:** `200` when an action worked, `409` when the timer can't do it right now (with the reason), and `403` for a wrong key.
- **The key:** it stops other websites from triggering these. It's kept in `data/settings.json`, and **Generate new key** in Settings replaces it, as does the NUCLEAR RESET.

**Settings tab: OBS text files.** Sets where each OBS text file is written, grouped the same way as the Segment tab.

- **Output folder:** leave it blank to use `outputDir` from the config.
- **File locations:** each field's location can be a file name, a path relative to the output folder, or a full path, and must end in `.txt`. Fields that repeat per performer or future run use `{n}` for the number.
- **When you save:** the files are written to their new locations straight away, and files at the old locations are left alone.
- **Where settings are kept:** `data/settings.json`.

**Settings tab: NUCLEAR RESET.** **Reset All Data** (at the very bottom) erases all data and settings, back to a fresh install.

- **Erased:** every performer, the Live Segment, Next Segment, Future runs, the timer, the imported schedule, the Horaro settings, the Twitch connection and app credentials, the Tiltify settings, the broadcast theme's colors, fonts, icons and saved themes, the Omnibar's messages, milestones, logos, bar colors and total icons, the output folder, the file locations and the uploaded timer font.
- **Blanked:** every OBS text file, Core and Host alike, at both the old and the default locations.

**Backups for both resets:** they ask for confirmation first, with Cancel selected by default. They copy the data files, and the uploaded fonts and logos, into `data/backups/<date-time>-<reason>/` before changing anything. To undo a reset, stop the server, copy the files from that folder back into `data/`, and start it again.

The section's background photo is the 1954 Castle Bravo test, a public-domain US Department of Energy photo from [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Castle_Bravo_Blast.jpg).

## Security

The dashboard is meant to be used only on the stream PC, so it has no password and no HTTPS. Instead:

- **Only this PC can connect.** By default the server listens on `127.0.0.1`, so other computers on the network can't connect at all.
- **Only the dashboard's own pages can use it.** Websites open in a browser on the stream PC, including OBS browser sources, could otherwise send it commands, such as changing the stream title or resetting data. The server refuses live connections and changes that come from any page that isn't its own.
- **Only real local addresses are accepted.** Requests must be addressed to `localhost` or `127.0.0.1`, or to an IP address when LAN access is on. This blocks "DNS rebinding", where an outside website disguises its own domain as a local one.
- **Secrets stay on the server.** The Twitch client secret and sign-in tokens are never sent to the browser.

## OBS text files

These are the default file names. You can change them on the **Settings** tab. The files are rewritten on every save, and unused fields are written as empty files, so OBS shows nothing.

| File | Contents |
|---|---|
| `current_name.txt`, `current_category.txt`, `current_estimate.txt` | Live Segment, when it's Core Content |
| `performer1_name.txt` … `performer4_name.txt` | Performer names, when the Live Segment is Core Content |
| `performerN_pronouns.txt` | Pronouns |
| `performerN_social.txt` | Social with its site, e.g. `twitch.tv/BlazeBops`, `youtube.com/@name` |
| `performerN_handle.txt` | Just the handle (`BlazeBops`, `@name`), for layouts with a platform icon |
| `host_name.txt`, `host_category.txt`, `host_estimate.txt`, `hostN_name.txt`, `hostN_pronouns.txt`, `hostN_social.txt`, `hostN_handle.txt` | The same files for a Host/Interstitial Live Segment |
| `next_name.txt`, `next_category.txt`, `next_estimate.txt`, `next_performers.txt` | Next Segment (performer names joined with commas) |
| `future1_*.txt` … `future4_*.txt` | Future runs, with the same four files each, for the break scene |

The Live Segment only writes its own type's files. While a Host/Interstitial segment is live, the `current_*` and `performerN_*` files keep their last Core Content values, and the other way round.

## Running on the OBS PC (Windows)

Clone the repo on Windows, run `npm install` and `npm start` in PowerShell, and point OBS at it:

- **Text sources:** Text (GDI+) → *Read from file* → a file in `outputDir`
- **Browser sources:** `http://localhost:3000/overlay/...`

## Broadcast themes

Each year's look is a theme: a folder in `themes/`, picked on the Graphics tab's Broadcast theme page. This year's is `themes/oot-2026/` (*Ocarina of Time*).

| File | What it's for |
|---|---|
| `theme.json` | The theme's name and event, its default colors and panel see-through, its font names (`display` for headings, `body` for text), the ticker's labels (`message`, `incentive`, `poll`; the upcoming runs' titles are set on the Omnibar page), and its icons (`total` next to the donation total, `celebrate` for milestones) |
| `theme.css` | The theme's own styling on top of each graphic's layout, and `@font-face` rules for its fonts |
| `fonts/`, images | Files `theme.css` and `theme.json` refer to |

Graphics use the colors as `--g-panel`, `--g-frame`, `--g-text`, `--g-accent`, `--g-money` and `--g-sparkle` (plus `--g-<name>-rgb` for see-through versions), the fonts as `--g-font-display` and `--g-font-body`, and the panel see-through as `--g-panel-opacity`. On the Omnibar, the background, top line and separators use `--ob-bg-rgb`, `--ob-line` and `--ob-sep` (and `--ob-sep-rgb`): the theme's panel color, black and the theme's frame color unless colors are picked on the Graphics tab. For next year, copy the folder, rename it, and change what's in it; colors and fonts changed on the Graphics tab apply on top.

OBS's Browser sources use an older Chromium than desktop Chrome, so graphics and themes avoid newer CSS such as `:has()`, container queries, `color-mix()` and nesting.

Art from games is its owners' property. Keep licensed artwork in a theme's `art/` folder, which git ignores, so it isn't published with the code. The Cinzel and Nunito fonts are under the SIL Open Font License (see `themes/oot-2026/fonts/`).

## Project layout

```
config/          configuration (example + your local overrides)
src/             server code
public/dashboard dashboard web UI
public/overlay   OBS timer browser source
public/graphics  broadcast graphics browser sources (the Omnibar, and scenes to come)
themes/          broadcast themes, one folder each
test/            node:test unit tests
data/, output/   created at runtime (gitignored)
```
