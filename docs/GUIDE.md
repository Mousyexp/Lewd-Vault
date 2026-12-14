# Lewd Vault: the guide

Everything the app does, how your files are kept, and how the code is put together.
The short version is in the [README](../README.md).

- [Where your vault lives](#where-your-vault-lives)
- [Adding and tagging](#adding-and-tagging)
- [The Library](#the-library)
- [The Browser](#the-browser)
- [Slideshow, Videos and Comics](#slideshow-videos-and-comics)
- [Privacy](#privacy)
- [You, Stats and the coach](#you-stats-and-the-coach)
- [Backups, health and updates](#backups-health-and-updates)
- [The vault folder](#the-vault-folder)
- [Building it](#building-it)
- [How the code is organised](#how-the-code-is-organised)
- [Credits](#credits)

## Where your vault lives

On first start the app asks where your library should live. Change it later in
**Settings → Storage → Change where it lives…**; your library can be copied to the new place.

| Choice | What it means |
| --- | --- |
| **This PC** | A plain folder: next to the app (portable) or `Documents\Image Vault data` (installed). |
| **Google Drive, OneDrive, Dropbox, iCloud Drive** | The app makes its own folder, `Image Vault Desktop`, inside that service's synced folder; the service's own app uploads it. Everything still opens from your disk, so it is fast and works offline. |
| **Google Drive in your browser** | For PCs where Google Drive's app can't be installed (it needs an administrator). The vault lives on this PC, or Untraceable, and the app syncs it with Drive itself. See below. |
| **Untraceable** | The vault encrypted in a hidden folder, with nothing left anywhere else on the PC. See [Privacy](#privacy). |
| **Another folder…** | A USB stick, a NAS, any folder. |

Use the vault on one computer at a time. If two change it at once and a cloud service keeps both
copies of `index.csv` (`index (1).csv`), the app merges the copy back in by itself.

### Google Drive in your browser

**Settings → Storage → Google Drive over the web**, or the welcome screen's card.

1. **A Google key.** Google only lets an app into Drive with an "OAuth client". A release build can
   carry one (the repository secrets `LEWD_VAULT_GOOGLE_CLIENT_ID` and
   `LEWD_VAULT_GOOGLE_CLIENT_SECRET`). Otherwise press **Add your key…** and make your own, free:
   1. Open [console.cloud.google.com](https://console.cloud.google.com/apis/credentials) and make a project.
   2. **APIs & Services → Library → Google Drive API → Enable.**
   3. **Google Auth Platform**: any app name, audience **External**. Add your Google address as a
      test user, or press **Publish app** (in "Testing", Google signs you out after 7 days).
   4. **Clients → Create client → Desktop app.** Paste its Client ID and secret into the app.
2. **Sign in with Google.** Your browser opens Google's own page. The app can only reach the files
   it made itself (the `drive.file` scope), never the rest of your Drive.
3. The vault then syncs both ways with a **Lewd Vault** folder in your Drive: on sign-in, every
   10 minutes, and on **Sync now**.

Safety: a file is deleted on one side only if it was synced before and hasn't changed since, and it
goes to the Recycle Bin or Drive's trash. Nothing is deleted on a first sync, and a sync that would
delete more than half of either side stops. If both sides changed a file, this PC's copy wins and
Drive's is kept beside it as `<name> (from Drive)`. Use the same key on every PC.

## Adding and tagging

Drop files on **Add** (or paste links, one per line). Each one gets a category, an NSFW level
(1–10), a rating (1–3 stars), and as many tags as you like. A glass panel over the picture asks one
thing at a time: **Category** (squares with a picture each, or type a new one), **Tags**, **Level** and
**Stars**; the dots at its top jump to any of them, and **Save** works at any step. Keys: 1–9 pick a
category square, ← → move between questions, Enter keeps the category already picked. With many
files, a strip along the top shows them, the ones done ticked. Pictures are stored as WebP; videos keep
their codec when it plays everywhere, and get a short preview clip.

**PS Vita** (beside the drop area): on the Vita, open Settings → Wi-Fi Transfer; Find fills in its
address (it answers on the network), then type the pair code it shows. The card shows what a sync
would do before it's done: items each way, items deleted on one side since the last sync (deleted on
the other: Recycle Bin here, `_trash` on the Vita), details changed (the later change wins), views and
time (the larger), places in videos (the later), and the Vita's favourites, which the card lists.
Sync now does it all. An item on both (added at the same time, under the same name) is never copied
twice. Check the Vita lists files missing from its memory card, items without a thumbnail and items in
twice. With an Untraceable vault on either side the card says files travel unencrypted over the
Wi-Fi (`src-tauri/src/vita.rs`).

Tags are booru-style: `blue_hair`, and typed ones with a prefix, `artist:`, `character:`,
`series:`, `meta:` (or `a:`, `c:`, `s:`, `m:`). The app suggests tags you used before and the popular
ones in the chosen category.

## The Library

- **Search** by tags: `blue_hair -sketch ~cat ~dog artist:*` (all of, none of, any of, wildcard).
- **The top row**: the title with how many items are shown, the **category pill** (click it: every
  category pops open as a square with its pictures) and the search.
- **Refine** (the right pane, over the tags): sort (including a "For you" order), type, NSFW up to,
  rating, layout (rows, even grid, masonry, big cards, list), the picture size and **Colour** (dots
  that find pictures by their main colour; worked out once, the first time a dot is used). A dot on
  its folded tab means a filter is on.
- **The sidebar's foot**: **Continue** shows the last three things you opened (a video where you
  stopped, a book on its page); a click picks up there. **Keep in Continue** (right-click) pins an item
  there. **Today** is one picture from your vault, a new one each day. Under it, a small pill shows
  only what's going on: Google Drive, downloads, a slideshow session, unread chats.
- **The Tags panel** shows what you're filtering by at the top (click one to drop it), then artists, characters, series, tags and meta as folds of pills sized by how often they appear. Click a pill to show only items with it, right-click it (or its small –) to leave it out, and use **Find a tag** to search the pane. **Tag all shown** is folded at the bottom.
- **Many at once**: Ctrl/Shift-click to select, or drag across cards to pick them all, then re-rate,
  re-tag, move or bin them together.
- **Deleting** shows **Undo** for five seconds before the items go to the Recycle Bin.
- **Right-click** a tile for everything else: edit the picture, change category or level, find the
  source (SauceNAO, IQDB), collections.
- **Clean up** finds what you never open, exact duplicates and look-alikes, and can compact videos. Picked items get a floating bar with Clear and Move to trash.
- **The full view** gives the picture the whole window. Scroll down (or **Details**, or **I**) and the
  details rise from below while the picture shrinks into the space above, as in Photos; scroll up for
  the whole picture again. **Double-click** a picture to zoom in where you clicked (the wheel zooms
  further, a drag moves it); double-click again or **Escape** to see it whole.
- **Themes** (Settings → Look): each has two accents of its own, seen in the background's glow, the
  buttons, the sidebar and Chat. Besides the first ones: Ocean, Sunset, Matcha, Cyber, Vaporwave,
  Honey, Noir, Galaxy, and the light Latte, Lilac, Sorbet and Cloud, or Custom.

## The Browser

Browse boorus (the booru.org boards too), 4chan's /h/, Reddit, and video and comic sites in tabs inside the app, and save with one click:
the post's tags and source come along. Hover a tile for a second to see its top tags; the search
remembers your last searches. **Sources** adds sites (most Danbooru-, Gelbooru-, Moebooru-,
e621-, Philomena- and Shimmie-style sites work) and holds the keys some of them need. A filter list
that can't be turned off keeps out content involving minors on every source. The first time the
Browser opens, a small window asks, in four steps, for the site to start with for pictures, videos and
comics, and the order pictures come in (Latest, Hot, Top or Random). Anime and hentai sites come first in the tabs,
and until you choose otherwise the Browser opens on an anime site and Videos on HentaiCity.

On the pictures page the controls float as one glass dock at the bottom: the site pill (click it for
every site and **Sources**), the search, Sort, the site's ratings, and **⋯** for the tile size and more.
Back and forward stay at the top, next to the series.

## Slideshow, Videos and Comics

- **Slideshow**: timed stages that climb through your NSFW levels (how long each lasts, how fast the
  slides go, what happens at the end), with motion effects, sound and true full screen.
- **Videos**: long videos get their own section, with Continue watching, your own sites and
  Watch later. The player has A–B loop, speed, frame stepping and keyboard shortcuts. Sites include
  Eporner, Rule34Video, HentaiCity, HentaiMama, HentaiWorld, Hentai Moon, HentaiCloud and Hentaigasm
  (full episodes), Hypnotube and Pornhub.
- **Comics**: your books (collections in a comic category) with the page you were on, and E-Hentai,
  nhentai, ComicPorn and MangaDex (erotica) to browse. A site behind a bot check (nhentai) shows a card that opens
  it in a small window: tick its box once and the app reads the site as that browser did. In the Library a comic is one book card with how far you read;
  a click opens the reader. The reader shows one page, two pages side by side, or one long column,
  turns pages with a slide (click either side, ← →, or the wheel), and fetches every page ahead.
  **Save to the vault** opens a small window (name, the site's tags, your own tags, NSFW level and
  stars) and saves the book as one collection in the background.

## Privacy

- **Discreet names** (Settings → Storage): every file in one neutral folder, `Media`, named by number
  only. Categories, scores and dates stay inside the app.
- **PIN lock** (five pad styles in Settings → Privacy → PIN pad style: Glass, Neon, Minimal, Phone, Retro): covers the app on start, after you've been away, and on Ctrl+L. It is a screen, not
  encryption. It can look like a PIN pad, a lock screen with a big clock, or a calculator that really
  calculates (the PIN, then =, opens it). A **decoy PIN** opens the app onto an empty Library, with
  the Browser, Chat, Slideshow and Stats out of sight, until the real PIN is typed.
- **The emergency key** (Ctrl+Shift+Space by default, works from any app): everything pauses and the
  app becomes a screensaver (a clock on soft colours), a cat video (or a video you pick), or
  disappears from the screen and taskbar. Press it again to come back.
- **Untraceable**: for a PC that isn't only yours. The vault lives in a hidden `data.temp` folder
  (next to the portable app, in Documents for the installed one, or a place you pick) and **every
  file in it is encrypted** with a key made from your password. Caches, unfinished uploads and the
  built-in browser's own data go in there too, deleted items go to the vault's own `_trash`, and the
  window is called "Notes" on the taskbar. The password is asked on a plain screen at every start;
  **if you forget it, nothing can bring the vault back.**

  What it can't hide: that a program ran (Windows remembers program names, so the renamed portable
  app leaves the least behind), the size of `data.temp`, and anything monitoring software records. It
  hides the files from someone looking at the disk; it is not protection from your employer's IT.
  The encryption is ChaCha20 with a PBKDF2-SHA256 key (`src-tauri/src/crypt.rs`); it keeps files
  unreadable, it does not detect tampering.

## Settings

Five groups, picked with the pills at the top: **Look**, **Vault & privacy**, **Sync**, **Browser** and
**Advanced**. Each group first shows the settings you change most; **More** shows the rest. The search
box looks through all of them. **Look → Sounds** adds soft clicks and pops (off unless turned on).

## You, Stats and the coach

**You** is your profile: your picture (any item from your vault, your most loved by default), name, level, an About list, your four most loved items pinned, a calendar of your time, what you added month by month, and badges. **Stats** charts
your viewing. **Share packs** (folded at the bottom of You) bundle a collection into one `.zip` with a preview card, and open
packs from friends, and Chat's + menu sends a pack straight to a contact, who adds it to their
vault in one click. **The coach** is a small companion for Kegel workouts and JOI sessions (text
lines and an optional beat click).

## Backups, health and updates

In Settings: **Back up** copies the vault to a drive or folder (after the first time, only what
changed), **Health check** finds missing files and broken previews and fixes them, and **Updates**
installs a newer release in one click. The app also keeps 14 days of `index.csv`, `views.csv` and
settings in `_app/backups`. **Export to Excel** writes the library as a spreadsheet.

## Fun features

Appreciating (the ♥ button and its counts), star ratings and NSFW levels are the "fun features". The
welcome screen asks about them once, on a page of its own with a moving preview of each; keeping them
is recommended. Without them the app is plainer: no hearts, stars or levels anywhere, a slideshow
that simply plays, and new things saved with neutral values (level 5, two stars) so the vault is
the same either way. **Settings → Look → Fun features** turns them on or off at any time.

## Chat

**Chat** (in the sidebar) is private messages, pictures from your vault and
rooms with other Lewd Vault users, with no account. The first time, it asks for a nickname and
for you to confirm you're 18 or over; nothing connects before that. Double-click a message to send a ♥ back.

- **Your code** (`lvchat:` and 64 letters, also as a QR) is how someone adds you: they paste it into
  **New chat → Add someone**. Someone who writes to you first shows up with Accept and Block.
- **Profiles**: click someone's picture (in the list or a chat's header) or their name in a room to
  see their profile: picture, name, title, level, their numbers and best badges. Yours goes, end to
  end encrypted, to each person whose private chat you open (again only when it changes), with a
  112 px copy of your You picture. No files or other items go with it.
- **Rooms** are `#name` (and a password if you like): everyone who knows both is in it. Messages
  in a room last a week.
- **Pictures** come from the vault (the **+** in a chat) or from the device, are made smaller
  (1280 px) before they leave, and can be **View once**. A picture you receive is saved into your
  vault only when you choose **Save to my vault**. Long-press (right-click) a message for
  reactions, reply, copy and delete; a double tap hearts it.
- **Voice notes**: with nothing typed, the button beside the message field records (up to two
  minutes); they travel like pictures.
- **Videos and big files** (private chats, **+ → Videos & big files**): full size, straight from
  your device to theirs over a direct link (WebRTC), not through the relays. They tap **Get it**
  while both apps are open; each side sees the other's internet address. Up to 2 GB.
- **Disappearing messages** (a chat's ⋯ menu): new messages vanish from both sides after 5
  minutes, an hour, a day or a week, and the relays are asked to drop them too.
- **Safety numbers** (a chat's ⋯ menu): eight pictures and twelve numbers to compare with the
  person; the same on both sides means nobody is in between. Mark them verified (a green shield).
- Every message is padded to a fixed size before it is sealed, so its length says little.
- Pictures show a blurred preview and a progress ring while they arrive. What you were typing stays
  as a draft when you leave a chat. Swipe a message right to reply; double-tap to heart it.
- **Read receipts** and **"typing…"** are off until you turn them on in Chat settings (you see
  other people's if they send them).
- **How it travels**: over the internet, through free public Nostr relays. Chat keeps the five
  fastest that work linked and switches by itself when one is slow, down or refuses messages: it
  knows a built-in set plus the public lists of working relays it fetches daily, and measures each
  relay itself (a background test tries the ones it hasn't used). Two of the five are always big
  "core" relays, and each user announces where they read, so two people never lose each other when
  their choices differ. Chat settings → Relays shows the live links, or takes your own list instead. Everything is end-to-end encrypted on the device first. The design comes
  from [bitchat](https://github.com/permissionlesstech/bitchat) (public domain), but Lewd Vault
  Chat is a network of its own and doesn't talk to bitchat.
- **Erase Chat** (Chat settings) deletes your identity, contacts, rooms and every message on this
  device.
- **Where it lives**: Chat (your key, contacts, rooms, messages, pictures) is kept on the device,
  in the app's private storage (the local app data), not
  in the vault folder, so a synced or copied vault never carries your chat key. An older vault's
  `_app/chat` moves there by itself.
- **Low-data mode** keeps three relays instead of five and skips the daily list refresh and the
  background tests.

## PS Vita

A separate, native viewer for the Vita (HENkaku/Ensō, installed with VitaShell): the library with
its categories, sorting and search, the full view with details, pinch-zoom and hearts, the
slideshow, videos (MP4 in hardware, WebM/MKV in software), a SELECT cover screen, and a Browser for
ten boorus (site tabs, ratings filter, sort, search) that saves into the vault at Vita size (JPEG,
card-sized thumbnails, the row appended). Copy the vault folder into `ux0:data/LewdVault/`; an
Untraceable vault stays encrypted and opens with its password. Views, hearts and time go into the
vault's `views.csv` as on the PC. It also edits (stars, levels, categories, tags, delete), has filters and smart albums, the PC's level slideshow, Continue watching (the PC's
`_app/kv/resume.json`), and syncs with Google Drive like the PC, signed in with a QR code; that needs
a second key in the same Google Cloud project, of the "TVs and Limited Input devices" type. Files can
also come over Wi-Fi (an upload page the Vita serves while that screen is open), and the app can be
locked with a PIN (a decoy PIN opens another vault).
`vita/README.md` has the details; the VPK comes from Actions → Build PS Vita.

## The vault folder

A vault is a plain folder you can read without the app:

```
Image Vault data/
  index.csv            one row per item: id, file, category, kind, levels, tags, source...
  views.csv            views, appreciations and time per item
  <Category>/          the files: 000123_261016_i073_<Category>.webp
  Media/               ...or all of them here, named by number (Discreet names)
  _app/
    thumbs/ clips/ streams/ audio/     thumbnails (packed), preview clips, seek tables, audio
    settings.json, state.json, kv/     settings, the next item number, small documents
    deleted.csv, edits.csv             what was deleted and edited here, for syncing
    backups/                           daily copies of the two lists and the settings
  _trash/              files deleted here when there is no Recycle Bin (never synced)
```

Both lists are UTF-8 CSV with a BOM and CRLF line ends. The format is the same on Windows and the PS Vita,
and tests hold it byte for byte (`src-tauri/tests/fixtures`). In an Untraceable vault each file
starts with `LVX1`, then a 12-byte nonce, then the encrypted bytes. [VAULT_FORMAT.md](VAULT_FORMAT.md)
has every file and how two changed copies are put back together.

## Building it

You need Node.js, Rust and the [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run dev          # run it with live reload
npm run dist         # build, into dist/Image Vault/Lewd Vault.exe
npm run installer    # build the installer (Lewd Vault Setup.exe)
npm test             # checks the page builds and hangs together
cd src-tauri && cargo test    # the backend's tests
```

A release is a version tag: bump the version in `package.json`, `src-tauri/Cargo.toml` and
`src-tauri/tauri.conf.json`, then push a tag such as `v1.2.0` (or create the release on GitHub and
run **Actions → Build → Run workflow** with the tag). The workflow builds the installer and the
portable zip and attaches them.

The installer (`src-tauri/tauri.installer.json`, NSIS) installs for the current Windows user, with no admin
prompt, into `%LOCALAPPDATA%\Lewd Vault`, with a Start menu entry, an optional desktop shortcut and an
uninstaller in Settings → Apps. Its pictures are `src-tauri/installer/header.bmp` (150 × 57) and
`sidebar.bmp` (164 × 314). An installed copy is told apart from the portable one by the `uninstall.exe`
beside it, so its vault and settings stay in Documents and AppData, never in the folder an uninstall
removes. Settings → Updates runs the new `Setup.exe` quietly over it.

`node tools/screenshots.mjs <folder with the demo pictures> [video]` retakes the README's screenshots from the
real page and the real backend (an opt-in test, `screenshot_server`, serves the backend locally).

## How the code is organised

- **`ui/`** is the page. `Index.html` is the shared core (it began as a Google Apps Script web
  app); the other files are the desktop layer, each adding one area:

  | File | Area |
  | --- | --- |
  | `desktop.js`, `desktop.css` | tags, search, the sidebar, the welcome screen, the desktop look |
  | `library.js`, `extras.js` | the Library: layouts, menus, editor, duplicates, selection, PIN, maintenance |
  | `disguise.js` | the PIN lock's clock and calculator looks, the decoy PIN |
  | `discover.js`, `sites.js`, `browsersetup.js` | the Browser, its sources, its first-run setup |
  | `player.js`, `videos.js`, `comics.js`, `slideshow.js` | playing and reading things (`audio.js`, Audio, is kept but off) |
  | `profile.js`, `lust.js`, `coach.js`, `share.js` | You, levels, the coach, share packs |
  | `privacy.js`, `drivesync.js`, `look.js` | discreet names, the emergency key, Drive sync, themes |
  | `chat.js`, `fun.js` | Chat's screens; the fun features |
- **`sync-ui.mjs`** builds `src/` from those: it patches `Index.html` for the app (every patch must
  match exactly once, or the build stops) and copies the fonts and libraries so the app works
  offline. Never edit `src/`.
- **`src-tauri/src/`** is the Rust backend. The page calls it through one command,
  `api(name, ...args)`, and reads files from the `vault` protocol (`http://vault.localhost/<id>`,
  with byte ranges for video).

  | File | Area |
  | --- | --- |
  | `lib.rs` | the calls, the file server, the window, the emergency key |
  | `vaultsync.rs` | folding another device's changes in: deletions, edits, numbers given twice |
  | `vita.rs` | sending and receiving with a PS Vita on the local network (Add → PS Vita) |
  | `storage.rs` | where the vault lives |
  | `crypt.rs` | Untraceable: encryption and the password |
  | `gdrive.rs` | Google Drive in your browser |
  | `web.rs` | the Browser's requests and cache |
  | `fastlane.rs`, `media.rs` | fast local uploads; the media server |
  | `discreet.rs`, `dupes.rs`, `excel.rs`, `pack.rs`, `maint.rs` | discreet names, duplicates, Excel, share packs, backup/health/updates |
  | `chat.rs` | Chat: keys, encryption, the relays, rooms, pictures |

## Credits

- Voice clips: **MagicalMysticVA** on [Freesound](https://freesound.org/people/magicalmysticva/),
  CC BY 4.0, cut into short clips.
- Fonts: Inter, Nunito, Dancing Script, Quicksand, Comfortaa and Fredoka (SIL Open Font License).
- Libraries: [Tauri](https://tauri.app), [Mediabunny](https://mediabunny.dev), ThumbHash.
- Artwork in the app and the screenshots is used with permission of its creators and is not covered
  by the code's licence.
