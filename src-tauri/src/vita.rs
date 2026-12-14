// Send and receive with a PS Vita (Lewd Vault for PS Vita), over the local network. On the Vita,
// Wi-Fi Transfer serves http://<its address>:8080 and shows a pair code (new each time it opens);
// with the code its server lists the vault (GET /vault), sends an item's file and thumbnail
// (GET /file, /thumb), and takes uploads with their details (POST /upload). An item is the same on
// both sides when it was added at the same time under the same name: those are never copied twice.

use super::*;
use std::io::Read;
use std::time::Duration;

const PORT: u16 = 8080;

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(6))
        .timeout_read(Duration::from_secs(60))
        .redirects(0)
        .user_agent("Lewd-Vault")
        .build()
}

// "192.168.1.20", "192.168.1.20:8080" or "http://192.168.1.20:8080/": the base address. Only a host on
// the local network (an IPv4 address or a .local name): the vault's files go nowhere else.
fn base(addr: &str) -> Res<String> {
    let a = addr.trim().trim_start_matches("http://").trim_end_matches('/');
    let (host, port) = match a.rsplit_once(':') {
        Some((h, p)) => (h, p.parse::<u16>().map_err(|_| "That isn't the Vita's address.".to_string())?),
        None => (a, PORT),
    };
    let local = match host.parse::<std::net::Ipv4Addr>() {
        Ok(ip) => ip.is_private() || ip.is_link_local() || ip.is_loopback(),
        Err(_) => host.ends_with(".local") && host.chars().all(|c| c.is_ascii_alphanumeric() || "-.".contains(c)),
    };
    if !local {
        return Err("Type the address Wi-Fi Transfer shows on the Vita (like 192.168.1.20).".into());
    }
    Ok(format!("http://{host}:{port}"))
}

fn code_of(code: &str) -> Res<String> {
    let c: String = code.chars().filter(|c| c.is_ascii_digit()).collect();
    if c.len() != 6 {
        return Err("The pair code is the 6 digits on the Vita's Wi-Fi Transfer screen.".into());
    }
    Ok(c)
}

fn vita_err(e: ureq::Error) -> String {
    match e {
        ureq::Error::Status(_, r) => r.into_string().unwrap_or_default().trim().to_string(),
        ureq::Error::Transport(_) => "The Vita didn't answer: is Wi-Fi Transfer open, on the same network?".into(),
    }
}

fn key_of(added: &str, name: &str) -> (String, String) {
    (iso(added).unwrap_or_else(|| added.to_string()), name.to_string())
}

impl Vault {
    /// What the Vita has that this vault hasn't, and the other way round.
    pub(crate) fn vita_list(&self, addr: &str, code: &str) -> Res<Value> {
        let (base, code) = (base(addr)?, code_of(code)?);
        let text = agent().get(&format!("{base}/vault")).query("code", &code).call().map_err(vita_err)?
            .into_string().map_err(err)?;
        let theirs: Value = serde_json::from_str(&text).map_err(|_| "The Vita's answer couldn't be read.".to_string())?;
        let theirs = theirs["items"].as_array().cloned().unwrap_or_default();
        let (ours, _) = self.load_index()?;
        let ours_keys: HashSet<(String, String)> = ours.iter().map(|i| key_of(&i.added, &i.name)).collect();
        let their_keys: HashSet<(String, String)> = theirs.iter().map(|t| key_of(&field(t, "added"), &field(t, "name"))).collect();
        let to_get: Vec<Value> = theirs.into_iter()
            .filter(|t| t["here"].as_i64() != Some(0) && !ours_keys.contains(&key_of(&field(t, "added"), &field(t, "name"))))
            .collect();
        let to_send: Vec<Value> = ours.iter()
            .filter(|i| !their_keys.contains(&key_of(&i.added, &i.name)) && self.main_path(i).exists())
            .map(|i| json!({ "id": i.id, "name": i.name, "category": i.category, "kind": i.kind }))
            .collect();
        Ok(json!({ "toGet": to_get, "toSend": to_send }))
    }

    /// One of the Vita's items into this vault: its file, its thumbnail and its details.
    pub(crate) fn vita_get(&self, addr: &str, code: &str, info: &Value) -> Res<Value> {
        let (base, code) = (base(addr)?, code_of(code)?);
        let their_id = field(info, "id");
        let kind = Some(field(info, "kind")).filter(|k| KINDS.contains(&k.as_str())).unwrap_or_else(|| "image".into());
        let category = clean_category(&field(info, "category")).unwrap_or_else(|_| "PS Vita".into());
        let nsfw = jnum(info.get("nsfw").unwrap_or(&Value::Null)) as i64;
        let quality = jnum(info.get("quality").unwrap_or(&Value::Null)) as i64;
        let (nsfw, quality) = (if (1..=10).contains(&nsfw) { nsfw } else { 1 }, if (1..=3).contains(&quality) { quality } else { 1 });
        let added = iso(&field(info, "added")).unwrap_or_else(vaultsync::now_at);
        let name = field(info, "name");
        let ext = Some(ext_of(&field(info, "file"))).filter(|e| !e.is_empty()).unwrap_or_else(|| ext_of(&name));
        let uid = { let _g = self.lock.lock().unwrap_or_else(|e| e.into_inner()); self.format_ok()?; self.reserve_locked(1)?.remove(0) };
        let file = file_name(&uid, &added, &kind, &category, nsfw, quality, &ext);
        let dir = self.category_dir(&category);
        fs::create_dir_all(&dir).map_err(err)?;
        let path = dir.join(&file);
        // the file, as it comes (encrypted as written in an untraceable vault)
        let r = agent().get(&format!("{base}/file")).query("code", &code).query("id", &their_id).call().map_err(vita_err)?;
        let mut body = r.into_reader();
        if let Err(e) = crypt::write_piece(&path, true, None, &mut body) {
            let _ = fs::remove_file(&path);
            return Err(err(e));
        }
        // its thumbnail, when the Vita has one
        let mut thumb = String::new();
        if let Ok(r) = agent().get(&format!("{base}/thumb")).query("code", &code).query("id", &their_id).call() {
            let mut bytes = Vec::new();
            if r.into_reader().take(8 << 20).read_to_end(&mut bytes).is_ok() && bytes.len() > 16 {
                let ext = if bytes.starts_with(b"RIFF") { "webp" } else if bytes.starts_with(&[0x89, b'P']) { "png" } else { "jpg" };
                let tname = format!("{uid}.{ext}");
                let _ = fs::create_dir_all(self.app_dir("thumbs"));
                // (its size isn't noted: the page makes the thumbnail again at the PC's size)
                if write_atomic(&self.app_dir("thumbs").join(&tname), &bytes).is_ok() {
                    thumb = format!("thumbs-{}", b64(&tname));
                }
            }
        }
        let whole = |k: &str| { let f = jnum(info.get(k).unwrap_or(&Value::Null)); if f.is_finite() { f as i64 } else { 0 } };
        let duration = jnum(info.get("duration").unwrap_or(&Value::Null));
        let item = Item {
            id: format!("item-{uid}"), uid, file, name, category, kind, nsfw, quality, added,
            width: whole("width"), height: whole("height"),
            duration: if duration.is_finite() && duration > 0.0 { (duration * 100.0).round() / 100.0 } else { 0.0 },
            thumb,
            collection: collection_name(&field(info, "collection")),
            tags: clean_tags(&field(info, "tags")),
            source: Some(field(info, "source")).filter(|u| (u.starts_with("https://") || u.starts_with("http://")) && u.len() <= 500).unwrap_or_default(),
            ..Default::default()
        };
        let _g = self.lock.lock().unwrap_or_else(|e| e.into_inner());
        let (items, prev) = self.load_index()?;
        let mut items = (*items).clone();
        items.push(item.clone());
        let md5 = self.write_index(&items)?;
        Ok(json!({ "item": for_page(&item), "prev": prev, "md5": md5 }))
    }

    /// One of this vault's items to the Vita, with its details.
    pub(crate) fn vita_send(&self, addr: &str, code: &str, id: &str) -> Res<Value> {
        let (base, code) = (base(addr)?, code_of(code)?);
        let (items, _) = self.load_index()?;
        let i = items.iter().find(|i| i.id == id).ok_or("That item is gone.")?.clone();
        let path = self.main_path(&i);
        let r = crypt::Reader::open(&path).map_err(err)?;
        let len = r.len();
        // (the Vita names it by its file's type: the original name, else the vault's own)
        let name = if ext_of(&i.name).is_empty() { i.file.clone() } else { i.name.clone() };
        let req = agent().post(&format!("{base}/upload"))
            .timeout(Duration::from_secs(3600))
            .query("name", &name).query("code", &code)
            .query("orig", &i.name).query("category", &i.category).query("added", &i.added)
            .query("nsfw", &i.nsfw.to_string()).query("quality", &i.quality.to_string())
            .query("tags", &i.tags).query("collection", &i.collection).query("source", &i.source)
            .query("duration", &if i.duration > 0.0 { i.duration.to_string() } else { String::new() })
            .set("Content-Length", &len.to_string());
        let answer = req.send(r).map_err(vita_err)?.into_string().unwrap_or_default();
        Ok(json!({ "already": answer.trim() == "already there" }))
    }
}

// ---------- finding the Vita, and syncing with it ----------

/// The Vitas with Wi-Fi Transfer open on this network: each answers "LVVITA?" on UDP 8081.
pub(crate) fn vita_find() -> Res<Value> {
    let s = std::net::UdpSocket::bind("0.0.0.0:0").map_err(err)?;
    s.set_broadcast(true).map_err(err)?;
    s.set_read_timeout(Some(Duration::from_millis(250))).map_err(err)?;
    let mut found: Vec<Value> = Vec::new();
    let until = std::time::Instant::now() + Duration::from_millis(1500);
    let mut asked = std::time::Instant::now() - Duration::from_secs(1);
    let mut buf = [0u8; 64];
    while std::time::Instant::now() < until {
        if asked.elapsed() >= Duration::from_millis(500) {
            let _ = s.send_to(b"LVVITA?", ("255.255.255.255", PORT + 1));
            asked = std::time::Instant::now();
        }
        if let Ok((n, from)) = s.recv_from(&mut buf) {
            let text = String::from_utf8_lossy(&buf[..n]).to_string();
            let mut w = text.split_whitespace();
            if w.next() != Some("LVVITA") { continue; }
            let port: u16 = w.next().and_then(|p| p.parse().ok()).unwrap_or(PORT);
            let items: i64 = w.next().and_then(|p| p.parse().ok()).unwrap_or(0);
            let std::net::IpAddr::V4(ip) = from.ip() else { continue };
            if !(ip.is_private() || ip.is_link_local()) { continue; }
            let addr = if port == PORT { ip.to_string() } else { format!("{ip}:{port}") };
            if !found.iter().any(|f| f["addr"] == addr.as_str()) {
                found.push(json!({ "addr": addr, "items": items }));
            }
        }
    }
    Ok(json!(found))
}

const LINKS: &str = "vitalink";
const FAVS: &str = "vitafavs";

fn their_logs(text: &str, headers: &[&str]) -> Vec<Vec<String>> {
    let (head, rows) = parse_rows(text);
    rows.into_iter().map(|cells| { let r = Row { head: &head, cells }; headers.iter().map(|h| r.get(h).cloned().unwrap_or_default()).collect() }).collect()
}

impl Vault {
    fn kv_read(&self, name: &str) -> Value {
        self.kv_path(name).ok().and_then(|p| crypt::read_to_string(&p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null)
    }
    fn kv_write(&self, name: &str, v: &Value) -> Res<()> {
        let p = self.kv_path(name)?;
        fs::create_dir_all(p.parent().unwrap()).map_err(err)?;
        write_atomic(&p, v.to_string().as_bytes())
    }

    /// What a sync would do, both ways, for the page to show before it's done: items to copy, items
    /// deleted on one side since the last sync, details changed (the later change wins), counts (the
    /// larger), places in videos (the later), and the favourites.
    pub(crate) fn vita_plan(&self, addr: &str, code: &str) -> Res<Value> {
        let (b, c) = (base(addr)?, code_of(code)?);
        let get = |path: &str| -> Res<Value> {
            let t = agent().get(&format!("{b}{path}")).query("code", &c).call().map_err(vita_err)?.into_string().map_err(err)?;
            serde_json::from_str(&t).map_err(|_| "The Vita's answer couldn't be read: update Lewd Vault on the Vita.".to_string())
        };
        let theirs = get("/vault")?["items"].as_array().cloned().unwrap_or_default();
        let state = get("/sync/state")?;
        let (ours, _) = self.load_index()?;
        let key_ours: HashMap<(String, String), &Item> = ours.iter().map(|i| (key_of(&i.added, &i.name), i)).collect();
        let by_id_ours: HashMap<&str, &Item> = ours.iter().map(|i| (i.id.as_str(), i)).collect();
        let by_id_theirs: HashMap<String, &Value> = theirs.iter().map(|t| (field(t, "id"), t)).collect();
        // pairs: the same item on both sides
        let mut pairs: Vec<(&Item, &Value)> = Vec::new();
        let mut paired_ours: HashSet<&str> = HashSet::new();
        let mut paired_theirs: HashSet<String> = HashSet::new();
        for t in &theirs {
            if let Some(i) = key_ours.get(&key_of(&field(t, "added"), &field(t, "name"))) {
                if paired_ours.insert(i.id.as_str()) { paired_theirs.insert(field(t, "id")); pairs.push((i, t)); }
            }
        }
        // the pairs of the last sync: one side gone since means it was deleted there
        let links: Vec<(String, String)> = arr(&self.kv_read(LINKS)).iter()
            .filter_map(|p| Some((p.get(0)?.as_str()?.to_string(), p.get(1)?.as_str()?.to_string()))).collect();
        let mut delete_here = Vec::new();
        let mut delete_there = Vec::new();
        let mut gone_ours: HashSet<String> = HashSet::new();
        let mut gone_theirs: HashSet<String> = HashSet::new();
        for (pc, vi) in &links {
            match (by_id_ours.get(pc.as_str()), by_id_theirs.get(vi)) {
                (Some(i), None) => { delete_here.push(json!({ "id": i.id, "name": i.name })); gone_ours.insert(pc.clone()); }
                (None, Some(t)) => { delete_there.push(json!({ "id": field(t, "id"), "name": field(t, "name") })); gone_theirs.insert(vi.clone()); }
                _ => {}
            }
        }
        let to_get: Vec<Value> = theirs.iter()
            .filter(|t| t["here"].as_i64() != Some(0) && !paired_theirs.contains(&field(t, "id")) && !gone_theirs.contains(&field(t, "id")))
            .cloned().collect();
        let to_send: Vec<Value> = ours.iter()
            .filter(|i| !paired_ours.contains(i.id.as_str()) && !gone_ours.contains(&i.id) && self.main_path(i).exists())
            .map(|i| json!({ "id": i.id, "name": i.name, "category": i.category, "kind": i.kind }))
            .collect();
        // details: the later change wins, column by column
        let our_log = self.edit_log();
        let mut their_log: HashMap<(String, String), (String, String)> = HashMap::new();
        for r in their_logs(&field(&state, "edits"), &["id", "column", "value", "at"]) {
            if !vaultsync::EDITABLE.contains(&r[1].as_str()) { continue; }
            let k = (r[0].clone(), r[1].clone());
            if their_log.get(&k).map_or(true, |(_, at)| r[3] > *at) { their_log.insert(k, (r[2].clone(), r[3].clone())); }
        }
        let their_col = |t: &Value, col: &str| -> String {
            match col {
                "original_name" => field(t, "name"),
                "nsfw" | "quality" => t[col].as_i64().map(|n| n.to_string()).unwrap_or_default(),
                _ => field(t, col),
            }
        };
        let (mut edits_here, mut edits_there) = (Vec::new(), Vec::new());
        for (i, t) in &pairs {
            let vid = field(t, "id");
            for col in vaultsync::EDITABLE {
                let mine = vaultsync::get_col(i, col);
                let ours_at = our_log.get(&(i.id.clone(), col.to_string())).map(|(_, at)| at.clone()).unwrap_or_default();
                let (their_val, their_at) = their_log.get(&(vid.clone(), col.to_string())).cloned()
                    .unwrap_or_else(|| (if col == "collection_cover" { String::new() } else { their_col(t, col) }, String::new()));
                if col != "collection_cover" && their_at.is_empty() && their_col(t, col) == mine { continue; }
                if col == "collection_cover" && their_at.is_empty() { continue; } // (the Vita's list doesn't say it)
                let theirs_now = if their_at.is_empty() { their_col(t, col) } else { their_val.clone() };
                if theirs_now == mine { continue; }
                if their_at > ours_at { edits_here.push(json!([i.id, col, theirs_now])); }
                else if !ours_at.is_empty() { edits_there.push(json!([vid, col, mine])); }
            }
        }
        // counts: each the larger, both ways
        let (our_views, _) = self.load_views()?;
        let our_view: HashMap<&str, &ViewRow> = our_views.iter().map(|v| (v.id.as_str(), v)).collect();
        let their_views = their_logs(&field(&state, "views"), &["id", "views", "last_viewed", "appreciations", "last_appreciated", "seconds_viewed"]);
        let their_view: HashMap<&str, &Vec<String>> = their_views.iter().map(|r| (r[0].as_str(), r)).collect();
        let (mut views_here, mut views_there) = (Vec::new(), Vec::new());
        for (i, t) in &pairs {
            let vid = field(t, "id");
            let o = our_view.get(i.id.as_str());
            let th = their_view.get(vid.as_str());
            let (ov, ol, ok, okl, os) = o.map(|v| (v.views, v.last.clone(), v.likes, v.last_like.clone(), v.seconds)).unwrap_or_default();
            let (tv, tl, tk, tkl, ts) = th.map(|r| (int_of(&r[1]), r[2].clone(), int_of(&r[3]), r[4].clone(), r[5].parse::<f64>().unwrap_or(0.0))).unwrap_or_default();
            let m = (ov.max(tv), ol.clone().max(tl.clone()), ok.max(tk), okl.clone().max(tkl.clone()), os.max(ts));
            let row = |id: &str| json!([id, m.0, m.1, m.2, m.3, (m.4 * 10.0).round() / 10.0]);
            if (ov, &ol, ok, &okl) != (m.0, &m.1, m.2, &m.3) || os + 0.05 < m.4 { views_here.push(row(&i.id)); }
            if (tv, &tl, tk, &tkl) != (m.0, &m.1, m.2, &m.3) || ts + 0.05 < m.4 { views_there.push(row(&vid)); }
        }
        // places in videos: the later
        let our_resume = self.kv_read("resume");
        let mut their_resume: HashMap<String, (i64, f64)> = HashMap::new();
        for r in arr(&state["resume"]) {
            if let (Some(id), Some(t), Some(at)) = (r.get(0).and_then(Value::as_str), r.get(1).and_then(Value::as_i64), r.get(2).and_then(Value::as_f64)) {
                their_resume.insert(id.to_string(), (t, at));
            }
        }
        let (mut resume_here, mut resume_there) = (serde_json::Map::new(), Vec::new());
        for (i, t) in &pairs {
            let vid = field(t, "id");
            let o = our_resume.get(&i.id).map(|r| (r["t"].as_i64().unwrap_or(0), r["at"].as_f64().unwrap_or(0.0)));
            let th = their_resume.get(&vid).copied();
            match (o, th) {
                (Some((ot, oa)), Some((tt, ta))) if ta > oa && tt != ot => { resume_here.insert(i.id.clone(), json!({ "t": tt, "at": ta })); }
                (Some((ot, oa)), Some((tt, ta))) if oa > ta && tt != ot => resume_there.push(json!([vid, ot, oa])),
                (None, Some((tt, ta))) => { resume_here.insert(i.id.clone(), json!({ "t": tt, "at": ta })); }
                (Some((ot, oa)), None) => resume_there.push(json!([vid, ot, oa])),
                _ => {}
            }
        }
        let favs_theirs = field(&state, "favs");
        let favs_new = favs_theirs.lines().filter(|l| !l.trim().is_empty()).count() as i64
            - field(&self.kv_read(FAVS), "tsv").lines().filter(|l| !l.trim().is_empty()).count() as i64;
        Ok(json!({
            "toGet": to_get, "toSend": to_send, "deleteHere": delete_here, "deleteThere": delete_there,
            "editsHere": edits_here, "editsThere": edits_there, "viewsHere": views_here, "viewsThere": views_there,
            "resumeHere": resume_here, "resumeThere": resume_there, "favsNew": favs_new,
            "untraceableHere": crypt::untraceable(), "untraceableThere": state["untraceable"].as_i64() == Some(1),
        }))
    }

    /// After the items were copied (vitaGet / vitaSend): the rest of a plan, here and on the Vita, and
    /// the pairs noted for the next time.
    pub(crate) fn vita_finish(&self, addr: &str, code: &str, plan: &Value) -> Res<Value> {
        let (b, c) = (base(addr)?, code_of(code)?);
        // here: deleted on the Vita, details, counts, places
        let gone: Vec<String> = arr(&plan["deleteHere"]).iter().map(|d| field(d, "id")).filter(|s| !s.is_empty()).collect();
        if !gone.is_empty() { self.trash_images(&gone)?; }
        let mut levels: HashMap<String, serde_json::Map<String, Value>> = HashMap::new();
        let mut rest: Vec<(String, String, String)> = Vec::new();
        for e in arr(&plan["editsHere"]) {
            let (id, col, val) = (str_of(&e[0]), str_of(&e[1]), str_of(&e[2]));
            if ["category", "nsfw", "quality"].contains(&col.as_str()) { levels.entry(id).or_default().insert(col, json!(val)); }
            else { rest.push((id, col, val)); }
        }
        if !rest.is_empty() {
            self.change_index(|items| {
                for (id, col, val) in &rest {
                    if let Some(i) = items.iter_mut().find(|i| &i.id == id) {
                        let v = if col == "collection" { collection_name(val) } else { val.clone() };
                        vaultsync::set_col(i, col, &v);
                    }
                }
            })?;
        }
        if !levels.is_empty() {
            let (items, _) = self.load_index()?;
            for (id, m) in levels {
                let Some(i) = items.iter().find(|i| i.id == id) else { continue };
                let pick = |k: &str, now: String| m.get(k).map(str_of).unwrap_or(now);
                let f = json!({ "category": pick("category", i.category.clone()), "nsfw": int_of(&pick("nsfw", i.nsfw.to_string())), "quality": int_of(&pick("quality", i.quality.to_string())) });
                let _ = self.update_image(&id, &f);
            }
        }
        let vh = arr(&plan["viewsHere"]);
        if !vh.is_empty() {
            let _g = self.lock.lock().unwrap_or_else(|e| e.into_inner());
            let (mut rows, _) = self.load_views()?;
            let (items, _) = self.load_index()?;
            for v in vh {
                let id = str_of(&v[0]);
                let k = match rows.iter().position(|r| r.id == id) {
                    Some(k) => k,
                    None => {
                        let uid = items.iter().find(|i| i.id == id).map(|i| i.uid.clone()).unwrap_or_default();
                        rows.push(ViewRow { id: id.clone(), uid, ..Default::default() });
                        rows.len() - 1
                    }
                };
                let r = &mut rows[k];
                r.views = r.views.max(v[1].as_i64().unwrap_or(0));
                r.likes = r.likes.max(v[3].as_i64().unwrap_or(0));
                if let Some(t) = iso(&str_of(&v[2])) { if t > r.last { r.last = t; } }
                if let Some(t) = iso(&str_of(&v[4])) { if t > r.last_like { r.last_like = t; } }
                r.seconds = r.seconds.max(jnum(&v[5]).max(0.0));
            }
            self.write_views(&rows)?;
        }
        if let Some(m) = plan["resumeHere"].as_object() {
            if !m.is_empty() {
                let mut r = self.kv_read("resume");
                if !r.is_object() { r = json!({}); }
                for (id, v) in m {
                    if v["t"].as_i64().unwrap_or(0) > 0 { r[id] = v.clone(); } else if let Some(o) = r.as_object_mut() { o.remove(id); }
                }
                self.kv_write("resume", &r)?;
            }
        }
        // there: the same, and the favourites made one
        let body = json!({
            "delete": arr(&plan["deleteThere"]).iter().map(|d| field(d, "id")).collect::<Vec<_>>(),
            "edits": plan["editsThere"], "views": plan["viewsThere"], "resume": plan["resumeThere"],
            "favs": field(&self.kv_read(FAVS), "tsv"),
        });
        let t = agent().post(&format!("{b}/sync/apply")).query("code", &c).set("Content-Type", "application/json")
            .send_string(&body.to_string()).map_err(vita_err)?.into_string().map_err(err)?;
        let done: Value = serde_json::from_str(&t).map_err(|_| "The Vita's answer couldn't be read.".to_string())?;
        if done.get("favs").map_or(false, Value::is_string) {
            self.kv_write(FAVS, &json!({ "tsv": field(&done, "favs") }))?;
        }
        // the pairs as they are now
        let theirs = agent().get(&format!("{b}/vault")).query("code", &c).call().map_err(vita_err)?.into_string().map_err(err)?;
        let theirs: Value = serde_json::from_str(&theirs).unwrap_or(Value::Null);
        let (ours, _) = self.load_index()?;
        let key_ours: HashMap<(String, String), &str> = ours.iter().map(|i| (key_of(&i.added, &i.name), i.id.as_str())).collect();
        let links: Vec<Value> = arr(&theirs["items"]).iter()
            .filter_map(|t| key_ours.get(&key_of(&field(t, "added"), &field(t, "name"))).map(|pc| json!([pc, field(t, "id")])))
            .collect();
        self.kv_write(LINKS, &json!(links))?;
        Ok(json!({ "there": done, "paired": links.len() }))
    }

    /// What's wrong on the Vita: files missing, thumbnails missing, the same item twice.
    pub(crate) fn vita_health(&self, addr: &str, code: &str) -> Res<Value> {
        let (b, c) = (base(addr)?, code_of(code)?);
        let t = agent().get(&format!("{b}/sync/health")).query("code", &c).call().map_err(vita_err)?.into_string().map_err(err)?;
        serde_json::from_str(&t).map_err(|_| "The Vita's answer couldn't be read.".to_string())
    }

    /// The Vita's favourites, as last synced (kind, site, title, page, preview, extra, length).
    pub(crate) fn vita_favs(&self) -> Value {
        let tsv = field(&self.kv_read(FAVS), "tsv");
        json!(tsv.lines().filter_map(|l| {
            let f: Vec<&str> = l.split('\t').collect();
            if f.len() < 7 || f[3].is_empty() { return None; }
            Some(json!({ "kind": if f[0] == "1" { "comic" } else { "video" }, "site": f[1], "title": f[2], "page": f[3], "preview": f[4], "length": int_of(f[6]) }))
        }).collect::<Vec<_>>())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    // A Vita's Wi-Fi Transfer, as far as the desktop app talks to it: one item, code 123456.
    fn fake_vita(uploads: std::sync::Arc<std::sync::Mutex<Vec<String>>>) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            for c in l.incoming().flatten() {
                let mut r = BufReader::new(c.try_clone().unwrap());
                let mut line = String::new();
                r.read_line(&mut line).unwrap();
                let mut len = 0usize;
                loop {
                    let mut h = String::new();
                    r.read_line(&mut h).unwrap();
                    if h.trim().is_empty() { break; }
                    if let Some(v) = h.to_ascii_lowercase().strip_prefix("content-length:") { len = v.trim().parse().unwrap_or(0); }
                }
                let mut body = vec![0u8; len];
                r.read_exact(&mut body).unwrap();
                let path = line.split(' ').nth(1).unwrap_or("").to_string();
                let (code, out): (u16, Vec<u8>) = if !path.contains("code=123456") {
                    (403, b"Wrong pair code".to_vec())
                } else if path.starts_with("/vault") {
                    (200, br#"{"items":[{"id":"item-000007","uid":"000007","name":"beach.jpg","file":"000007_261201_i052_Beach.jpg","category":"Beach","kind":"image","added":"2026-12-01T10:00:00.000Z","collection":"","tags":"sand sun","source":"","nsfw":5,"quality":2,"width":10,"height":20,"duration":0.000,"here":1}]}"#.to_vec())
                } else if path.starts_with("/file") {
                    (200, b"the picture".to_vec())
                } else if path.starts_with("/thumb") {
                    (404, b"No thumbnail".to_vec())
                } else {
                    uploads.lock().unwrap_or_else(|e| e.into_inner()).push(format!("{path} {}", String::from_utf8_lossy(&body)));
                    (200, b"ok".to_vec())
                };
                let mut c = c;
                let _ = write!(c, "HTTP/1.1 {code} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", out.len());
                let _ = c.write_all(&out);
            }
        });
        addr
    }

    // A Vita for syncing: answers by path from a table; POST bodies kept.
    fn table_vita(answers: Vec<(&'static str, String)>, posts: std::sync::Arc<std::sync::Mutex<Vec<String>>>) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = l.local_addr().unwrap().to_string();
        std::thread::spawn(move || {
            for c in l.incoming().flatten() {
                let mut r = BufReader::new(c.try_clone().unwrap());
                let mut line = String::new();
                if r.read_line(&mut line).is_err() { continue; }
                let mut len = 0usize;
                loop {
                    let mut h = String::new();
                    if r.read_line(&mut h).is_err() || h.trim().is_empty() { break; }
                    if let Some(v) = h.to_ascii_lowercase().strip_prefix("content-length:") { len = v.trim().parse().unwrap_or(0); }
                }
                let mut body = vec![0u8; len];
                let _ = r.read_exact(&mut body);
                let path = line.split(' ').nth(1).unwrap_or("").to_string();
                if line.starts_with("POST") { posts.lock().unwrap_or_else(|e| e.into_inner()).push(String::from_utf8_lossy(&body).to_string()); }
                let out = answers.iter().find(|(p, _)| path.starts_with(p)).map(|(_, a)| a.clone());
                let (code, out) = match out { Some(o) => (200, o), None => (200, "the picture".to_string()) };
                let mut c = c;
                let _ = write!(c, "HTTP/1.1 {code} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", out.len(), out);
            }
        });
        addr
    }

    #[test]
    fn sync_plan_follows_edits_and_deletes() {
        let dir = std::env::temp_dir().join(format!("lv-vita-sync-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let v = Vault::new(dir.clone(), false);
        let item = r#"{"id":"item-000007","uid":"000007","name":"beach.jpg","file":"000007_261201_i052_Beach.jpg","category":"Beach","kind":"image","added":"2026-12-01T10:00:00.000Z","collection":"","tags":"sand sun sea","source":"","nsfw":5,"quality":2,"width":10,"height":20,"duration":0.000,"here":1}"#;
        let state = json!({
            "edits": "id,column,value,at\r\nitem-000007,tags,sand sun sea,2099-01-01T00:00:00.000Z",
            "deleted": "id,uid,deleted_at", "views": "id,uid,views,last_viewed,appreciations,last_appreciated,seconds_viewed\r\nitem-000007,000007,9,2026-12-02T00:00:00.000Z,1,,12",
            "favs": "0\tSite\tA video\thttps://example.com/v/1\t\t\t600\n", "resume": [["item-000007", 30, 1.0]], "untraceable": 0, "items": 1
        }).to_string();
        let posts = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let addr = table_vita(vec![
            ("/vault", format!(r#"{{"items":[{item}]}}"#)),
            ("/sync/state", state),
            ("/sync/apply", r#"{"edits":0,"favs":"0\tSite\tA video\thttps://example.com/v/1\t\t\t600\n"}"#.to_string()),
        ], posts.clone());
        // first: the item copied, nothing else
        let p = v.vita_plan(&addr, "123456").unwrap();
        assert_eq!(p["toGet"].as_array().unwrap().len(), 1);
        v.vita_get(&addr, "123456", &p["toGet"][0]).unwrap();
        // then: paired; the Vita's later tag change, its counts and place come here
        let p = v.vita_plan(&addr, "123456").unwrap();
        assert_eq!(p["toGet"].as_array().unwrap().len(), 0);
        assert_eq!(p["toSend"].as_array().unwrap().len(), 0);
        assert_eq!(p["deleteThere"].as_array().unwrap().len(), 0, "no pairs noted yet: nothing deleted");
        let r = v.vita_finish(&addr, "123456", &p).unwrap();
        assert_eq!(r["paired"], 1);
        assert_eq!(v.vita_favs().as_array().unwrap().len(), 1, "the Vita's favourites kept here");
        let (items, _) = v.load_index().unwrap();
        assert_eq!(items[0].tags, "sand sun sea");
        let (views, _) = v.load_views().unwrap();
        assert_eq!(views[0].views, 9);
        // deleted here: deleted there at the next sync, not copied back
        v.trash_images(&[items[0].id.clone()]).unwrap();
        let p = v.vita_plan(&addr, "123456").unwrap();
        assert_eq!(p["deleteThere"].as_array().unwrap().len(), 1);
        assert_eq!(p["toGet"].as_array().unwrap().len(), 0);
        v.vita_finish(&addr, "123456", &p).unwrap();
        assert!(posts.lock().unwrap_or_else(|e| e.into_inner()).last().unwrap().contains(r#""delete":["item-000007"]"#));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn items_go_both_ways_once() {
        let dir = std::env::temp_dir().join(format!("lv-vita-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let v = Vault::new(dir.clone(), false);
        let uploads = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let addr = fake_vita(uploads.clone());
        assert!(v.vita_list(&addr, "000000").is_err(), "a wrong code is refused");
        assert!(v.vita_list("8.8.8.8", "123456").is_err(), "only the local network");
        let l = v.vita_list(&addr, "123 456").unwrap();
        assert_eq!(l["toGet"].as_array().unwrap().len(), 1);
        let got = v.vita_get(&addr, "123456", &l["toGet"][0]).unwrap();
        let item = &got["item"];
        assert_eq!(item["category"], "Beach");
        assert_eq!(item["tags"], "sand sun");
        assert_eq!(item["nsfw"], 5);
        let (items, _) = v.load_index().unwrap();
        assert_eq!(fs::read(v.main_path(&items[0])).unwrap(), b"the picture");
        // now the same on both sides: nothing to get, nothing to send
        let l = v.vita_list(&addr, "123456").unwrap();
        assert_eq!(l["toGet"].as_array().unwrap().len(), 0);
        assert_eq!(l["toSend"].as_array().unwrap().len(), 0);
        // one sent: its file and its details
        v.vita_send(&addr, "123456", &items[0].id).unwrap();
        let up = uploads.lock().unwrap_or_else(|e| e.into_inner());
        assert!(up[0].contains("category=Beach") && up[0].contains("tags=sand") && up[0].ends_with(" the picture"), "{}", up[0]);
        let _ = fs::remove_dir_all(&dir);
    }
}
