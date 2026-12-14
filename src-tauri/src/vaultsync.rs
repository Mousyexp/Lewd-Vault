// Keeping two copies of a vault in step (another PC, the PS Vita) when both changed it: what a
// cloud service or the Drive sync leaves as a conflict copy ("index (from Drive).csv") is folded in
// here. Two small logs next to the index make the fold exact (docs/VAULT_FORMAT.md):
//
//   _app/deleted.csv   id,uid,deleted_at          an item deleted here: never brought back by a fold,
//                                                 and taken out where another copy still lists it
//   _app/edits.csv     id,column,value,at         the last change to each of an item's details
//                                                 (category, levels, tags, collection, name): on a
//                                                 fold, the latest change wins, column by column
//
// Both are UTF-8 CSV with a BOM and CRLF line ends, like index.csv, and travel with the vault (their
// own conflict copies are folded first). An item that two devices numbered the same while apart (both
// took the next number from their own state.json) is not dropped: the other side's gets a new number.
// Apps that don't know the logs leave them alone; they only make a fold less exact.

use super::*;

const DELETED_NAME: &str = "deleted.csv";
const EDITS_NAME: &str = "edits.csv";
const DELETED_HEADERS: [&str; 3] = ["id", "uid", "deleted_at"];
const EDITS_HEADERS: [&str; 4] = ["id", "column", "value", "at"];
/// The details an edit can change, by their index.csv column names.
pub(crate) const EDITABLE: [&str; 7] = ["category", "nsfw", "quality", "collection", "collection_cover", "tags", "original_name"];
/// Deletions older than this are forgotten (a copy that stayed apart for longer may bring one back).
const TOMBSTONE_DAYS: i64 = 365;
/// The vault format this app writes (state.json "formatVersion"); a newer one is not written to.
pub(crate) const FORMAT_VERSION: u64 = 2;

pub(crate) fn now_at() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub(crate) fn get_col(i: &Item, column: &str) -> String {
    match column {
        "category" => i.category.clone(),
        "nsfw" => i.nsfw.to_string(),
        "quality" => i.quality.to_string(),
        "collection" => i.collection.clone(),
        "collection_cover" => if i.collection_cover { "1".into() } else { String::new() },
        "tags" => i.tags.clone(),
        "original_name" => i.name.clone(),
        _ => String::new(),
    }
}

pub(crate) fn set_col(i: &mut Item, column: &str, value: &str) {
    match column {
        "category" => i.category = value.to_string(),
        "nsfw" => i.nsfw = int_of(value),
        "quality" => i.quality = int_of(value),
        "collection" => i.collection = value.to_string(),
        "collection_cover" => i.collection_cover = value == "1",
        "tags" => i.tags = clean_tags(value),
        "original_name" => i.name = value.to_string(),
        _ => {}
    }
}

/// Two rows with one id are the same item unless they were added at different times (two devices
/// gave different items the same number).
fn same_item(a: &Item, b: &Item) -> bool {
    a.added.is_empty() || b.added.is_empty() || a.added == b.added
}

fn table(text: &str, headers: &[&str]) -> Vec<Vec<String>> {
    let (head, rows) = parse_rows(text);
    rows.into_iter()
        .map(|cells| {
            let r = Row { head: &head, cells };
            headers.iter().map(|h| r.get(h).cloned().unwrap_or_default()).collect()
        })
        .collect()
}

impl Vault {
    fn read_log(&self, name: &str, headers: &[&str]) -> Vec<Vec<String>> {
        crypt::read(&self.app_dir(name)).map(|b| table(&String::from_utf8_lossy(&b), headers)).unwrap_or_default()
    }

    fn write_log(&self, name: &str, headers: &[&str], rows: Vec<Vec<String>>) -> Res<()> {
        let _ = fs::create_dir_all(self.root.join(APP_NAME));
        let mut all = vec![header_row(headers)];
        all.extend(rows);
        write_atomic(&self.app_dir(name), csv_text(&all).as_bytes())
    }

    /// The deletions, id -> when (older than TOMBSTONE_DAYS left out).
    pub(crate) fn tombstones(&self) -> HashMap<String, String> {
        let cut = (Utc::now() - chrono::Duration::days(TOMBSTONE_DAYS)).to_rfc3339_opts(SecondsFormat::Millis, true);
        let mut out = HashMap::new();
        for r in self.read_log(DELETED_NAME, &DELETED_HEADERS) {
            if r[0].is_empty() || (!r[2].is_empty() && r[2] < cut) {
                continue;
            }
            let at = out.entry(r[0].clone()).or_insert_with(|| r[2].clone());
            if r[2] > *at { *at = r[2].clone(); }
        }
        out
    }

    /// The latest change to each (id, column): (value, at).
    pub(crate) fn edit_log(&self) -> HashMap<(String, String), (String, String)> {
        let mut out: HashMap<(String, String), (String, String)> = HashMap::new();
        for r in self.read_log(EDITS_NAME, &EDITS_HEADERS) {
            if r[0].is_empty() || !EDITABLE.contains(&r[1].as_str()) {
                continue;
            }
            let key = (r[0].clone(), r[1].clone());
            if out.get(&key).map_or(true, |(_, at)| r[3] > *at) {
                out.insert(key, (r[2].clone(), r[3].clone()));
            }
        }
        out
    }

    /// Notes the details that changed between two versions of the index (call with the lock held).
    pub(crate) fn log_edits(&self, before: &[Item], after: &[Item]) -> Res<()> {
        let old: HashMap<&str, &Item> = before.iter().map(|i| (i.id.as_str(), i)).collect();
        let at = now_at();
        let mut new_rows = Vec::new();
        for i in after {
            let Some(o) = old.get(i.id.as_str()) else { continue };
            for c in EDITABLE {
                let v = get_col(i, c);
                if v != get_col(o, c) {
                    new_rows.push(vec![i.id.clone(), c.to_string(), v, at.clone()]);
                }
            }
        }
        if new_rows.is_empty() {
            return Ok(());
        }
        let mut rows = self.read_log(EDITS_NAME, &EDITS_HEADERS);
        rows.extend(new_rows);
        self.write_log(EDITS_NAME, &EDITS_HEADERS, compact_edits(rows, &self.tombstones()))
    }

    /// Notes items deleted here (call with the lock held).
    pub(crate) fn log_deleted(&self, gone: &[&Item]) -> Res<()> {
        if gone.is_empty() {
            return Ok(());
        }
        let at = now_at();
        let mut rows = self.read_log(DELETED_NAME, &DELETED_HEADERS);
        rows.extend(gone.iter().map(|i| vec![i.id.clone(), i.uid.clone(), at.clone()]));
        self.write_log(DELETED_NAME, &DELETED_HEADERS, compact_deleted(rows))
    }

    /// An item's files: the main one and its preview, seek table and loose thumbnail.
    pub(crate) fn item_files(&self, i: &Item) -> Vec<PathBuf> {
        let main = self.main_path(i);
        let mut paths = vec![if main.exists() { main } else { self.resolve(&i.id).unwrap_or(main) }];
        let thumb = if i.thumb.contains(':') { String::new() } else { i.thumb.clone() };
        for helper in [&i.preview_id, &i.stream_id, &thumb] {
            if !helper.is_empty() {
                if let Ok(p) = self.resolve(helper) {
                    paths.push(p);
                }
            }
        }
        paths
    }

    /// Files to the Recycle Bin, or (a cloud drive may not have one; untraceable: the bin is a trace)
    /// the vault's own _trash folder.
    pub(crate) fn to_bin(&self, paths: Vec<PathBuf>) {
        for p in paths.into_iter().filter(|p| p.exists()) {
            if crypt::untraceable() || recycle::delete(&p).is_err() {
                let bin = self.root.join("_trash");
                let _ = fs::create_dir_all(&bin);
                let to = bin.join(p.file_name().unwrap_or_default());
                if fs::rename(&p, &to).is_err() && fs::copy(&p, &to).is_ok() {
                    let _ = fs::remove_file(&p);
                }
            }
        }
    }

    /// A newer app's vault is read, never written (state.json "formatVersion").
    pub(crate) fn format_ok(&self) -> Res<()> {
        let state: Value = crypt::read_to_string(&self.app_dir("state.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
        match state["formatVersion"].as_u64() {
            Some(v) if v > FORMAT_VERSION => Err("This vault was changed by a newer Lewd Vault. Update the app to make changes.".into()),
            _ => Ok(()),
        }
    }

    /// Marks the vault with the format this app writes (kept as is when it says more already).
    pub(crate) fn stamp_format(&self) {
        let path = self.app_dir("state.json");
        let mut state: Value = crypt::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
        if !state.is_object() || state["formatVersion"].as_u64().map_or(false, |v| v >= FORMAT_VERSION) {
            return;
        }
        state["formatVersion"] = json!(FORMAT_VERSION);
        let _ = fs::create_dir_all(self.root.join(APP_NAME));
        let _ = write_atomic(&path, state.to_string().as_bytes());
    }

    // The next free number after a fold gave out new ones.
    fn bump_next_uid(&self, next: u64) -> Res<()> {
        let path = self.app_dir("state.json");
        let mut state: Value = crypt::read_to_string(&path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
        if !state.is_object() {
            state = json!({});
        }
        if state["nextUid"].as_u64().unwrap_or(0) < next {
            state["nextUid"] = json!(next);
            write_atomic(&path, state.to_string().as_bytes())?;
        }
        Ok(())
    }

    fn park_copy(&self, path: &Path) -> String {
        let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
        let dir = self.app_dir("backups").join("conflicts");
        let _ = fs::create_dir_all(&dir);
        let to = dir.join(format!("{}_{name}", Local::now().format("%Y%m%d-%H%M%S")));
        if fs::rename(path, &to).is_err() && fs::copy(path, &to).is_ok() {
            let _ = fs::remove_file(path);
        }
        name
    }

    // Conflict copies of the two logs, in _app: their rows joined to ours.
    fn fold_log_copies(&self) -> Vec<String> {
        let mut files = Vec::new();
        let Ok(rd) = fs::read_dir(self.root.join(APP_NAME)) else { return files };
        let copies: Vec<(PathBuf, bool)> = rd.flatten()
            .filter(|e| e.path().is_file())
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                if is_conflict_copy(&name, "deleted") { Some((e.path(), true)) }
                else if is_conflict_copy(&name, "edits") { Some((e.path(), false)) }
                else { None }
            })
            .collect();
        for (path, deleted) in copies {
            let Ok(bytes) = crypt::read(&path) else { continue }; // (still being synced: next time)
            let text = String::from_utf8_lossy(&bytes);
            let ok = if deleted {
                let mut rows = self.read_log(DELETED_NAME, &DELETED_HEADERS);
                rows.extend(table(&text, &DELETED_HEADERS));
                self.write_log(DELETED_NAME, &DELETED_HEADERS, compact_deleted(rows)).is_ok()
            } else {
                let mut rows = self.read_log(EDITS_NAME, &EDITS_HEADERS);
                rows.extend(table(&text, &EDITS_HEADERS));
                self.write_log(EDITS_NAME, &EDITS_HEADERS, compact_edits(rows, &self.tombstones())).is_ok()
            };
            if ok {
                files.push(self.park_copy(&path));
            }
        }
        files
    }

    // Their row for an item we also have: each detail is the one changed last (by the edit log);
    // a detail neither log knows stays ours. A new category or level renames the file, as an edit here
    // would. Returns whether anything changed.
    fn fold_row(&self, ours: &mut Item, theirs: &Item, edits: &HashMap<(String, String), (String, String)>) -> bool {
        let before = ours.clone();
        for c in EDITABLE {
            let (o, t) = (get_col(ours, c), get_col(theirs, c));
            if o == t {
                continue;
            }
            if let Some((value, _)) = edits.get(&(ours.id.clone(), c.to_string())) {
                if *value != o {
                    set_col(ours, c, value);
                }
            }
        }
        if (ours.category.as_str(), ours.nsfw, ours.quality) != (before.category.as_str(), before.nsfw, before.quality) && !ours.uid.is_empty() {
            let name = file_name(&ours.uid, &ours.added, &ours.kind, &ours.category, ours.nsfw, ours.quality, &ext_of(&ours.file));
            let (from, to) = (self.main_path(&before), self.category_dir(&ours.category).join(&name));
            if !to.exists() && from.exists() {
                let _ = fs::create_dir_all(to.parent().unwrap_or(&self.root));
                if fs::rename(&from, &to).is_err() {
                    *ours = before; // (the file couldn't move: the row stays as it was)
                    return false;
                }
            }
            ours.file = name;
        }
        get_col_all(ours) != get_col_all(&before) || ours.file != before.file
    }

    // Their item numbered like one of ours: its file (beside ours as a conflict copy when the names
    // matched) gets the next free number. None when its file isn't here (yet).
    fn renumber(&self, theirs: &Item, ours_with_id: Option<&Item>, next: &mut u64) -> Option<Item> {
        let plain = self.category_dir(&theirs.category).join(&theirs.file);
        let same_path = ours_with_id.map_or(false, |o| self.main_path(o) == plain);
        let from = if same_path || !plain.exists() {
            let name = plain.file_name()?.to_string_lossy().into_owned();
            let (stem, ext) = match name.rfind('.') { Some(k) if k > 0 => (name[..k].to_string(), name[k..].to_string()), _ => (name.clone(), String::new()) };
            Some(plain.with_file_name(format!("{stem} (from Drive){ext}"))).filter(|p| p.exists())?
        } else {
            plain
        };
        let uid = format!("{:06}", *next);
        *next += 1;
        let mut item = theirs.clone();
        item.id = format!("item-{uid}");
        item.uid = uid;
        item.file = file_name(&item.uid, &item.added, &item.kind, &item.category, item.nsfw, item.quality, &ext_of(&theirs.file));
        // (its thumbnail and helpers were named by the old number: made again)
        item.thumb.clear();
        item.thumb_size.clear();
        item.thumbhash.clear();
        item.preview_id.clear();
        item.stream_id.clear();
        let to = self.category_dir(&item.category).join(&item.file);
        let _ = fs::create_dir_all(to.parent().unwrap_or(&self.root));
        fs::rename(&from, &to).ok()?;
        Some(item)
    }

    // Folds conflict copies of index.csv, views.csv and the two logs into the real ones, then takes
    // out what another copy deleted. Items only a copy lists (and whose file is here) are added; one
    // numbered like a different item of ours gets a new number. Each count takes the higher of the
    // two. The copies move to _app/backups/conflicts.
    pub(crate) fn merge_conflicts(&self) -> Res<Value> {
        let mut copies: Vec<(PathBuf, bool)> = fs::read_dir(&self.root).map_err(err)?.flatten()
            .filter(|e| e.path().is_file())
            .filter_map(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                if is_conflict_copy(&name, "index") { Some((e.path(), true)) }
                else if is_conflict_copy(&name, "views") { Some((e.path(), false)) }
                else { None }
            })
            .collect();
        copies.sort_by_key(|(_, index)| !*index); // (the index first: views follow its new numbers)
        let _g = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        self.format_ok()?;
        let mut files = self.fold_log_copies();
        let tomb = self.tombstones();
        let (mut added, mut counts, mut renumbered) = (0usize, 0usize, 0usize);
        if copies.is_empty() && files.is_empty() && tomb.is_empty() {
            return Ok(json!({ "files": [], "added": 0, "counts": 0, "removed": 0, "renumbered": 0 }));
        }
        if !copies.is_empty() {
            self.backup_daily();
        }
        let edits = self.edit_log();
        let mut new_ids: HashMap<String, (String, String)> = HashMap::new(); // their id -> our new (id, uid)
        for (path, is_index) in copies {
            let Ok(bytes) = crypt::read(&path) else { continue }; // (still being synced: next time)
            let text = String::from_utf8_lossy(&bytes);
            if is_index {
                let (ours, _) = self.load_index()?;
                let mut all = (*ours).clone();
                let mut changed = false;
                let mut at: HashMap<String, usize> = all.iter().enumerate().map(|(k, i)| (i.id.clone(), k)).collect();
                let mut uids: HashMap<String, String> = all.iter().filter(|i| !i.uid.is_empty()).map(|i| (i.uid.clone(), i.id.clone())).collect();
                let highest = uids.keys().filter_map(|u| u.parse::<u64>().ok()).max().unwrap_or(0);
                let state: Value = crypt::read_to_string(&self.app_dir("state.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(json!({}));
                let mut next = (highest + 1).max(state["nextUid"].as_u64().unwrap_or(0));
                let theirs = items_from_csv(&text);
                let their_highest = theirs.iter().filter_map(|i| i.uid.parse::<u64>().ok()).max().unwrap_or(0);
                next = next.max(their_highest + 1);
                for t in theirs {
                    if t.id.is_empty() || tomb.contains_key(&t.id) {
                        continue;
                    }
                    match at.get(&t.id).copied() {
                        Some(k) if same_item(&all[k], &t) => {
                            changed |= self.fold_row(&mut all[k], &t, &edits);
                        }
                        Some(k) => {
                            let mine = all[k].clone();
                            if let Some(item) = self.renumber(&t, Some(&mine), &mut next) {
                                new_ids.insert(t.id.clone(), (item.id.clone(), item.uid.clone()));
                                at.insert(item.id.clone(), all.len());
                                uids.insert(item.uid.clone(), item.id.clone());
                                all.push(item);
                                renumbered += 1;
                                added += 1;
                                changed = true;
                            }
                        }
                        None => {
                            let taken = !t.uid.is_empty() && uids.get(&t.uid).map_or(false, |id| *id != t.id);
                            if taken {
                                if let Some(item) = self.renumber(&t, None, &mut next) {
                                    new_ids.insert(t.id.clone(), (item.id.clone(), item.uid.clone()));
                                    at.insert(item.id.clone(), all.len());
                                    uids.insert(item.uid.clone(), item.id.clone());
                                    all.push(item);
                                    renumbered += 1;
                                    added += 1;
                                    changed = true;
                                }
                            } else if self.main_path(&t).exists() || (is_uid(&t.uid) && self.item_path(&t.uid).is_ok()) {
                                at.insert(t.id.clone(), all.len());
                                if !t.uid.is_empty() { uids.insert(t.uid.clone(), t.id.clone()); }
                                all.push(t);
                                added += 1;
                                changed = true;
                            }
                        }
                    }
                }
                if changed {
                    self.write_index(&all)?;
                }
                if renumbered > 0 {
                    self.bump_next_uid(next)?;
                }
            } else {
                let (mut ours, _) = self.load_views()?;
                let mut changed = 0;
                for mut t in views_from_csv(&text) {
                    if t.id.is_empty() || tomb.contains_key(&t.id) {
                        continue;
                    }
                    if let Some((id, uid)) = new_ids.get(&t.id) {
                        t.id = id.clone();
                        t.uid = uid.clone();
                    }
                    match ours.iter_mut().find(|o| o.id == t.id) {
                        Some(o) => {
                            let before = (o.views, o.likes, o.seconds);
                            o.views = o.views.max(t.views);
                            o.likes = o.likes.max(t.likes);
                            o.seconds = o.seconds.max(t.seconds);
                            if t.last > o.last { o.last = t.last; }
                            if t.last_like > o.last_like { o.last_like = t.last_like; }
                            if before != (o.views, o.likes, o.seconds) { changed += 1; }
                        }
                        None => { ours.push(t); changed += 1; }
                    }
                }
                if changed > 0 {
                    counts += changed;
                    self.write_views(&ours)?;
                }
            }
            files.push(self.park_copy(&path));
        }
        // what another copy deleted, out of ours too
        let mut removed = 0usize;
        if !tomb.is_empty() {
            let (items, _) = self.load_index()?;
            let gone: Vec<&Item> = items.iter().filter(|i| tomb.contains_key(&i.id)).collect();
            if !gone.is_empty() {
                removed = gone.len();
                let paths: Vec<PathBuf> = gone.iter().flat_map(|i| self.item_files(i)).collect();
                let kept: Vec<Item> = items.iter().filter(|i| !tomb.contains_key(&i.id)).cloned().collect();
                self.write_index(&kept)?;
                let (views, _) = self.load_views()?;
                if views.iter().any(|v| tomb.contains_key(&v.id)) {
                    self.write_views(&views.into_iter().filter(|v| !tomb.contains_key(&v.id)).collect::<Vec<_>>())?;
                }
                self.to_bin(paths);
            }
        }
        Ok(json!({ "files": files, "added": added, "counts": counts, "removed": removed, "renumbered": renumbered }))
    }
}

fn get_col_all(i: &Item) -> Vec<String> {
    EDITABLE.iter().map(|c| get_col(i, c)).collect()
}

// The latest change per (id, column), in the order they were made; none for deleted items.
fn compact_edits(rows: Vec<Vec<String>>, tomb: &HashMap<String, String>) -> Vec<Vec<String>> {
    let mut latest: HashMap<(String, String), Vec<String>> = HashMap::new();
    for r in rows {
        if r.len() < 4 || r[0].is_empty() || tomb.contains_key(&r[0]) || !EDITABLE.contains(&r[1].as_str()) {
            continue;
        }
        let key = (r[0].clone(), r[1].clone());
        if latest.get(&key).map_or(true, |o| r[3] > o[3]) {
            latest.insert(key, r);
        }
    }
    let mut out: Vec<Vec<String>> = latest.into_values().collect();
    out.sort_by(|a, b| (&a[3], &a[0], &a[1]).cmp(&(&b[3], &b[0], &b[1])));
    out
}

// One row per deleted id (the first time it was deleted), recent ones only.
fn compact_deleted(rows: Vec<Vec<String>>) -> Vec<Vec<String>> {
    let cut = (Utc::now() - chrono::Duration::days(TOMBSTONE_DAYS)).to_rfc3339_opts(SecondsFormat::Millis, true);
    let mut first: HashMap<String, Vec<String>> = HashMap::new();
    for r in rows {
        if r.len() < 3 || r[0].is_empty() || (!r[2].is_empty() && r[2] < cut) {
            continue;
        }
        if first.get(&r[0]).map_or(true, |o| r[2] < o[2]) {
            first.insert(r[0].clone(), r);
        }
    }
    let mut out: Vec<Vec<String>> = first.into_values().collect();
    out.sort_by(|a, b| (&a[2], &a[0]).cmp(&(&b[2], &b[0])));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault(tag: &str) -> (Vault, PathBuf) {
        let dir = std::env::temp_dir().join(format!("lv-sync-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        (Vault::new(dir.clone(), false), dir)
    }
    fn item(v: &Vault, uid: &str, added: &str, category: &str) -> Item {
        let mut i = Item { id: format!("item-{uid}"), uid: uid.into(), kind: "image".into(), category: category.into(),
                           added: added.into(), nsfw: 1, quality: 5, ..Default::default() };
        i.file = file_name(&i.uid, &i.added, &i.kind, &i.category, i.nsfw, i.quality, ".jpg");
        let p = v.main_path(&i);
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, format!("file {uid} {added}")).unwrap();
        i
    }
    fn copy_of(v: &Vault, name: &str, items: &[Item]) {
        fs::write(v.root.join(name), to_csv(items)).unwrap();
    }

    #[test]
    fn same_number_on_two_devices_keeps_both() {
        let (v, dir) = vault("uid");
        let a = item(&v, "000001", "2026-12-01T10:00:00.000Z", "Pics");
        let mine = item(&v, "000002", "2026-12-02T10:00:00.000Z", "Pics");
        v.write_index(&[a.clone(), mine.clone()]).unwrap();
        // the other device's 000002: another picture, in another category (its file synced in beside ours)
        let theirs = item(&v, "000002", "2026-12-03T09:00:00.000Z", "Vita");
        copy_of(&v, "index (from Drive).csv", &[a.clone(), theirs.clone()]);
        let r = v.merge_conflicts().unwrap();
        assert_eq!(r["renumbered"], 1);
        let (items, _) = v.load_index().unwrap();
        assert_eq!(items.len(), 3);
        let new = items.iter().find(|i| i.added == theirs.added).unwrap();
        assert_eq!(new.uid, "000003");
        assert!(v.main_path(new).exists(), "its file moved to the new number");
        assert!(v.main_path(&mine).exists(), "ours untouched");
        let state: Value = serde_json::from_str(&fs::read_to_string(v.app_dir("state.json")).unwrap()).unwrap();
        assert!(state["nextUid"].as_u64().unwrap() >= 4);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn same_file_name_comes_back_from_the_conflict_copy() {
        let (v, dir) = vault("samename");
        let mine = item(&v, "000005", "2026-12-02T10:00:00.000Z", "Pics");
        v.write_index(&[mine.clone()]).unwrap();
        let mut theirs = mine.clone();
        theirs.added = "2026-12-02T18:00:00.000Z".into(); // (same day, same name)
        let plain = v.main_path(&mine);
        let beside = plain.with_file_name(format!("{} (from Drive).jpg", plain.file_stem().unwrap().to_string_lossy()));
        fs::write(&beside, "theirs").unwrap();
        copy_of(&v, "index (from Drive).csv", &[theirs]);
        v.merge_conflicts().unwrap();
        let (items, _) = v.load_index().unwrap();
        assert_eq!(items.len(), 2);
        let new = items.iter().find(|i| i.uid != "000005").unwrap();
        assert_eq!(fs::read_to_string(v.main_path(new)).unwrap(), "theirs");
        assert!(!beside.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_deleted_item_stays_deleted() {
        let (v, dir) = vault("tomb");
        let a = item(&v, "000001", "2026-12-01T10:00:00.000Z", "Pics");
        let b = item(&v, "000002", "2026-12-01T11:00:00.000Z", "Pics");
        v.write_index(&[a.clone(), b.clone()]).unwrap();
        v.trash_images(&[b.id.clone()]).unwrap();
        // another copy that still lists it
        copy_of(&v, "index (from Drive).csv", &[a.clone(), b.clone()]);
        v.merge_conflicts().unwrap();
        let (items, _) = v.load_index().unwrap();
        assert_eq!(items.iter().map(|i| i.id.as_str()).collect::<Vec<_>>(), ["item-000001"]);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_deletion_from_another_copy_is_applied() {
        let (v, dir) = vault("tomb2");
        let a = item(&v, "000001", "2026-12-01T10:00:00.000Z", "Pics");
        let b = item(&v, "000002", "2026-12-01T11:00:00.000Z", "Pics");
        v.write_index(&[a.clone(), b.clone()]).unwrap();
        fs::write(v.app_dir("deleted (from Drive).csv"), csv_text(&[header_row(&DELETED_HEADERS), vec![b.id.clone(), b.uid.clone(), now_at()]])).unwrap();
        let r = v.merge_conflicts().unwrap();
        assert_eq!(r["removed"], 1);
        let (items, _) = v.load_index().unwrap();
        assert_eq!(items.len(), 1);
        assert!(v.tombstones().contains_key(&b.id), "the deletion is ours now too");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_latest_edit_wins_column_by_column() {
        let (v, dir) = vault("edits");
        let a = item(&v, "000001", "2026-12-01T10:00:00.000Z", "Pics");
        v.write_index(&[a.clone()]).unwrap();
        // here: new tags (logged by change_index)
        v.change_index(|items| items[0].tags = "mine".into()).unwrap();
        // there: a new category and stars, logged later; tags untouched
        let mut theirs = a.clone();
        theirs.category = "Vita".into();
        theirs.quality = 9;
        theirs.file = file_name(&theirs.uid, &theirs.added, "image", "Vita", 1, 9, ".jpg");
        let later = (Utc::now() + chrono::Duration::seconds(5)).to_rfc3339_opts(SecondsFormat::Millis, true);
        fs::write(v.app_dir("edits (from Drive).csv"), csv_text(&[
            header_row(&EDITS_HEADERS),
            vec![a.id.clone(), "category".into(), "Vita".into(), later.clone()],
            vec![a.id.clone(), "quality".into(), "9".into(), later],
        ])).unwrap();
        copy_of(&v, "index (from Drive).csv", &[theirs.clone()]);
        v.merge_conflicts().unwrap();
        let (items, _) = v.load_index().unwrap();
        let i = &items[0];
        assert_eq!((i.category.as_str(), i.quality, i.tags.as_str()), ("Vita", 9, "mine"));
        assert!(v.main_path(i).exists(), "the file moved with the category");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unlogged_difference_keeps_ours() {
        let (v, dir) = vault("unlogged");
        let a = item(&v, "000001", "2026-12-01T10:00:00.000Z", "Pics");
        v.write_index(&[a.clone()]).unwrap();
        let mut theirs = a.clone();
        theirs.tags = "old".into();
        copy_of(&v, "index (from Drive).csv", &[theirs]);
        v.merge_conflicts().unwrap();
        assert_eq!(v.load_index().unwrap().0[0].tags, "");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_newer_format_is_not_written() {
        let (v, dir) = vault("format");
        fs::write(v.app_dir("state.json"), "{\"nextUid\":1,\"formatVersion\":99}").unwrap();
        assert!(v.change_index(|_| {}).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
