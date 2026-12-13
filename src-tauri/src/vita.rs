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
        let uid = { let _g = self.lock.lock().unwrap(); self.format_ok()?; self.reserve_locked(1)?.remove(0) };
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
        let _g = self.lock.lock().unwrap();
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
                    uploads.lock().unwrap().push(format!("{path} {}", String::from_utf8_lossy(&body)));
                    (200, b"ok".to_vec())
                };
                let mut c = c;
                let _ = write!(c, "HTTP/1.1 {code} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", out.len());
                let _ = c.write_all(&out);
            }
        });
        addr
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
        let up = uploads.lock().unwrap();
        assert!(up[0].contains("category=Beach") && up[0].contains("tags=sand") && up[0].ends_with(" the picture"), "{}", up[0]);
        let _ = fs::remove_dir_all(&dir);
    }
}
