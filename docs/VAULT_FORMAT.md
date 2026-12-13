# The vault format

The contract between the Windows app and Lewd Vault for PS Vita
([Mousyexp/Lewd-Vault-Vita](https://github.com/Mousyexp/Lewd-Vault-Vita)). Both read and write the same
folder. Changes are additive only: new files or new JSON keys, never new `index.csv` columns (the
Windows app rewrites the index with its fixed columns, so a column only one app knows would be lost).

## Files

| Path | Written by | Contents |
|---|---|---|
| `index.csv` | both | One row per item, 21 columns: `id,uid,file,original_name,category,kind,nsfw,quality,added,width,height,duration,preview_id,thumb,thumbhash,stream_id,thumb_size,collection,collection_cover,tags,source` |
| `views.csv` | both | `id,uid,views,last_viewed,appreciations,last_appreciated,seconds_viewed` |
| `<Category>/` or `Media/` | both | The files, `000123_261016_i073_<Category>.webp` (`Media/000123_file.webp` with Discreet names) |
| `_app/state.json` | both | `nextUid` (the next item number), `formatVersion` (2) |
| `_app/settings.json` | both | The settings; the Vita reads `theme` |
| `_app/kv/<name>.json` | both | Small documents; `storage.json` `discreet`, `resume.json` `{id: {t, at}}` |
| `_app/deleted.csv` | both | `id,uid,deleted_at`: items deleted, kept 365 days |
| `_app/edits.csv` | both | `id,column,value,at`: the latest change to each detail of each item |
| `_app/key.check` | both | Untraceable: the password check |
| `_app/thumbs/`, `clips/`, `streams/`, `audio/` | both (Vita: `thumbs/`) | Thumbnails (`thumbs-<base64url name>`, or `<pack id>:<offset>:<length>`), preview clips, seek tables, audio |
| `_app/backups/` | both | Daily copies of the lists and the settings; `conflicts/` holds folded conflict copies. Never synced |
| `_trash/` | both | Files deleted here (Untraceable, or no Recycle Bin). Never synced |

Every CSV is UTF-8 with a byte-order mark and CRLF line ends. Times are ISO 8601 in UTC; the logs
use milliseconds (`2026-12-13T10:00:00.000Z`) so they sort as text. In an Untraceable vault every
file is `LVX1` + 12-byte nonce + ChaCha20 (PBKDF2-HMAC-SHA256 key).

`formatVersion` higher than an app knows: the app opens the vault read-only.

## What syncs

Everything except `_app/cache/`, `_app/.incoming`, `_app/backups/`, `_trash/`, `*.part`, conflict copies,
`.lewd-vault-probe*` and `desktop.ini` (`gdrive.rs ok_path`, `drive.c ok_path`).

## Folding a conflict copy

When both sides changed a file, the other side's copy lands beside it (`index (from Drive).csv`,
`_app/edits (from Drive).csv`, or a cloud service's own name). It is folded in and moved to
`_app/backups/conflicts`:

1. **`deleted.csv` and `edits.csv`** first: rows joined; `edits.csv` keeps the latest row per (id, column).
2. **`index.csv`**, for each row in the copy:
   - id in `deleted.csv`: skipped;
   - id we have, same `added` (or either empty): the same item. Each of `category`, `nsfw`, `quality`,
     `collection`, `collection_cover`, `tags`, `original_name` takes the value of the latest `edits.csv`
     row for it; with none, ours stays. A new category or level renames the file;
   - id we have but a different `added`, or a uid one of ours has: a different item that was numbered
     the same on two devices. It gets the next free number; its file (beside ours as
     `<name> (from Drive).<ext>` when the names matched) is renamed, its thumbnail made again;
   - id we don't have: added when its file is here.
3. **`views.csv`**: per row, the higher counts and the later times (renumbered items follow their new id).
4. Rows of ours whose id is in `deleted.csv` are taken out; their files go to the Recycle Bin or `_trash`.

Each app records its own changes: a delete appends to `deleted.csv`; a change to one of the seven
details appends to `edits.csv`.

## Derived views on the Vita

- **Clips / Episodes**: videos under / at least 600 s (`duration`; empty counts as a clip).
- **Comics**: items whose collection, category or tags contain comic, manga, doujin(shi), webtoon,
  manhwa or manhua; a collection is a book. Its cover is the `collection_cover` item, else its first
  page.

## Syncing over Wi-Fi

The Windows app and the Vita (Wi-Fi Transfer open, paired with its code) match items by `added` and
`original_name`, not by id. The pairs of the last sync are kept on the PC (`_app/kv/vitalink.json`,
`[[pc id, vita id]]`): one side of a pair gone means it was deleted there, and it is deleted on the
other. Each of the seven editable details takes the side whose `edits.csv` row for it is later; counts
in `views.csv` take the larger; `resume.json` places the later. The Vita's `favorites.tsv` (outside
the vault) is merged with the PC's copy (`_app/kv/vitafavs.json`) against the list both last agreed on.
