use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use walkdir::WalkDir;

use crate::settings::Settings;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EpisodeInfo {
    /// Path relative to the series folder
    pub rel_path: String,
    pub size_bytes: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MatchedItem {
    pub code: String,
    pub name: String,
    pub path: String,
    pub kind: String, // "movie" | "series"
    pub size_bytes: u64,
    pub video_count: u32,
    pub price: u64,
    pub episodes: Vec<EpisodeInfo>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub items: Vec<MatchedItem>,
    pub unmatched: Vec<String>,
}

/// Split raw input into normalized (uppercased) unique codes, preserving order.
fn parse_codes(input: &str) -> Vec<String> {
    let mut codes: Vec<String> = Vec::new();
    for token in input.split(|c: char| c.is_whitespace() || c == ',' || c == ';') {
        let code = token.trim().to_uppercase();
        if !code.is_empty() && !codes.contains(&code) {
            codes.push(code);
        }
    }
    codes
}

/// `U001` matches "U001 Avengers.mp4" and "u001.mkv" but not "U0010 Other.mp4".
fn name_matches_code(name: &str, code: &str) -> bool {
    let upper = name.to_uppercase();
    if !upper.starts_with(code) {
        return false;
    }
    match upper[code.len()..].chars().next() {
        None => true,
        Some(next) => !next.is_alphanumeric(),
    }
}

/// Relaxed fallback: the typed code may be a prefix of the real one, so
/// `SK002` also matches "SK0020 Recipe For Love". Only used for codes that
/// found no exact match anywhere.
fn name_starts_with_code(name: &str, code: &str) -> bool {
    name.to_uppercase().starts_with(code)
}

fn is_video(path: &Path, extensions: &[String]) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| {
            let e = e.to_lowercase();
            extensions.iter().any(|x| x.to_lowercase() == e)
        })
        .unwrap_or(false)
}

fn scan_series_folder(dir: &Path, settings: &Settings) -> (u64, Vec<EpisodeInfo>) {
    let mut total_size = 0u64;
    let mut episodes = Vec::new();
    for entry in WalkDir::new(dir).into_iter().filter_map(|e| e.ok()) {
        if !entry.file_type().is_file() {
            continue;
        }
        let file_size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        total_size += file_size;
        if is_video(entry.path(), &settings.video_extensions) {
            let rel = entry
                .path()
                .strip_prefix(dir)
                .unwrap_or(entry.path())
                .to_string_lossy()
                .to_string();
            episodes.push(EpisodeInfo {
                rel_path: rel,
                size_bytes: file_size,
            });
        }
    }
    episodes.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    (total_size, episodes)
}

/// How deep to look for coded names below each catalog root. Allows layouts
/// like `<drive>/us/U001 Movie.mp4` while keeping whole-drive scans fast.
const MAX_SCAN_DEPTH: usize = 4;

/// Hidden/system folders that show up on drive roots and must not be scanned.
fn is_ignored_entry(name: &str) -> bool {
    name.starts_with('.')
        || name.starts_with('$')
        || name == "System Volume Information"
        || name == "found.000"
}

struct ScanCtx<'a> {
    codes: &'a [String],
    /// Prefix-match instead of exact boundary match (second-chance pass)
    relaxed: bool,
    settings: &'a Settings,
    items: Vec<MatchedItem>,
    matched_codes: Vec<String>,
    /// Canonical paths already returned — stops the same file appearing twice
    /// when catalog roots overlap (e.g. a drive AND a folder inside it).
    seen_paths: HashSet<PathBuf>,
    /// (UPPERCASE name, size) already returned — collapses identical copies of
    /// a movie stored in two different folders on the drive.
    seen_name_size: HashSet<(String, u64)>,
}

fn scan_dir(ctx: &mut ScanCtx, dir: &Path, depth: usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return; // unreadable subfolder (permissions) — skip, don't fail the search
    };
    for entry in entries.filter_map(|e| e.ok()) {
        let name = entry.file_name().to_string_lossy().to_string();
        if is_ignored_entry(&name) {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };

        let matched = ctx.codes.iter().find(|c| {
            if ctx.relaxed {
                name_starts_with_code(&name, c)
            } else {
                name_matches_code(&name, c)
            }
        });
        let Some(code) = matched else {
            // Not a coded name — a folder here is a category (e.g. "Animation"),
            // so keep descending
            if meta.is_dir() && depth + 1 < MAX_SCAN_DEPTH {
                scan_dir(ctx, &path, depth + 1);
            }
            continue;
        };

        let code = code.clone();
        if !ctx.matched_codes.contains(&code) {
            ctx.matched_codes.push(code.clone());
        }

        let canonical = fs::canonicalize(&path).unwrap_or_else(|_| path.clone());
        if !ctx.seen_paths.insert(canonical) {
            continue;
        }

        let item = if meta.is_dir() {
            let (size, episodes) = scan_series_folder(&path, ctx.settings);
            let count = episodes.len() as u32;
            MatchedItem {
                code,
                name,
                path: path.to_string_lossy().to_string(),
                kind: "series".to_string(),
                size_bytes: size,
                video_count: count,
                price: count as u64 * ctx.settings.episode_price,
                episodes,
            }
        } else {
            MatchedItem {
                code,
                name,
                path: path.to_string_lossy().to_string(),
                kind: "movie".to_string(),
                size_bytes: meta.len(),
                video_count: 1,
                price: ctx.settings.movie_price,
                episodes: vec![],
            }
        };

        if !ctx
            .seen_name_size
            .insert((item.name.to_uppercase(), item.size_bytes))
        {
            continue; // identical copy already listed from another folder
        }
        ctx.items.push(item);
    }
}

pub fn search(input: &str, settings: &Settings) -> Result<SearchResponse, String> {
    if settings.catalog_roots.is_empty() {
        return Err("No catalog source configured. Select a drive in Settings.".to_string());
    }
    let codes = parse_codes(input);
    if codes.is_empty() {
        return Ok(SearchResponse {
            items: vec![],
            unmatched: vec![],
        });
    }

    // Resolve roots and drop any root nested inside another selected root
    // (a drive plus one of its own folders would otherwise be scanned twice)
    let mut roots: Vec<PathBuf> = Vec::new();
    for root in &settings.catalog_roots {
        let root_path = Path::new(root);
        if !root_path.is_dir() {
            return Err(format!(
                "Catalog source {root} is not available — is the drive plugged in?"
            ));
        }
        roots.push(fs::canonicalize(root_path).unwrap_or_else(|_| root_path.to_path_buf()));
    }
    roots.sort_by_key(|p| p.components().count());
    let mut top_roots: Vec<PathBuf> = Vec::new();
    for root in roots {
        if !top_roots.iter().any(|kept| root.starts_with(kept)) {
            top_roots.push(root);
        }
    }

    let mut ctx = ScanCtx {
        codes: &codes,
        relaxed: false,
        settings,
        items: Vec::new(),
        matched_codes: Vec::new(),
        seen_paths: HashSet::new(),
        seen_name_size: HashSet::new(),
    };
    for root in &top_roots {
        scan_dir(&mut ctx, root, 0);
    }

    // Second-chance pass: codes with no exact match may be a prefix of the
    // real code (customer wrote SK002, catalog has SK0020). Short codes are
    // excluded — a 1-2 char prefix would match half the drive.
    let relaxed_codes: Vec<String> = codes
        .iter()
        .filter(|c| !ctx.matched_codes.contains(c) && c.len() >= 3)
        .cloned()
        .collect();
    if !relaxed_codes.is_empty() {
        let mut relaxed_ctx = ScanCtx {
            codes: &relaxed_codes,
            relaxed: true,
            settings,
            items: std::mem::take(&mut ctx.items),
            matched_codes: std::mem::take(&mut ctx.matched_codes),
            seen_paths: std::mem::take(&mut ctx.seen_paths),
            seen_name_size: std::mem::take(&mut ctx.seen_name_size),
        };
        for root in &top_roots {
            scan_dir(&mut relaxed_ctx, root, 0);
        }
        ctx.items = relaxed_ctx.items;
        ctx.matched_codes = relaxed_ctx.matched_codes;
    }

    let ScanCtx {
        items,
        matched_codes,
        ..
    } = ctx;

    let unmatched = codes
        .into_iter()
        .filter(|c| !matched_codes.contains(c))
        .collect();

    Ok(SearchResponse { items, unmatched })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn test_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir()
            .join("movie-store-tests")
            .join(format!("{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_codes_from_messy_input() {
        assert_eq!(
            parse_codes("u001, P987\n k045 u001;"),
            vec!["U001", "P987", "K045"]
        );
        assert!(parse_codes("  ,; \n").is_empty());
    }

    #[test]
    fn code_boundary_matching() {
        assert!(name_matches_code("U001 Avengers.mp4", "U001"));
        assert!(name_matches_code("u001.mkv", "U001"));
        assert!(name_matches_code("U001-Dune", "U001"));
        assert!(!name_matches_code("U0010 Other.mp4", "U001"));
        assert!(!name_matches_code("XU001.mp4", "U001"));
    }

    #[test]
    fn searches_movies_and_series_with_pricing() {
        let root = test_dir("catalog");
        fs::write(root.join("U001 Avengers.mp4"), vec![0u8; 1000]).unwrap();
        fs::write(root.join("U0010 Trap.mp4"), vec![0u8; 5]).unwrap();
        let series = root.join("P987 Breaking Bad S01");
        fs::create_dir_all(series.join("subs")).unwrap();
        for i in 1..=3 {
            fs::write(series.join(format!("E0{i}.mp4")), vec![0u8; 100]).unwrap();
        }
        fs::write(series.join("subs").join("E01.srt"), vec![0u8; 10]).unwrap();

        let settings = Settings {
            catalog_roots: vec![root.to_string_lossy().to_string()],
            movie_price: 200,
            episode_price: 150,
            ..Default::default()
        };

        // Codes nested inside category folders (drive layouts like <drive>/us/U005 ...)
        let category = root.join("us");
        fs::create_dir_all(&category).unwrap();
        fs::write(category.join("U005 Nested Movie.mp4"), vec![0u8; 50]).unwrap();
        // System folders on drive roots must be ignored
        fs::create_dir_all(root.join("System Volume Information")).unwrap();

        let res = search("u001 p987 u005 zzz9", &settings).unwrap();
        assert_eq!(res.unmatched, vec!["ZZZ9"]);
        assert_eq!(res.items.len(), 3);
        assert!(res.items.iter().any(|i| i.code == "U005" && i.kind == "movie"));

        let movie = res.items.iter().find(|i| i.code == "U001").unwrap();
        assert_eq!(movie.kind, "movie");
        assert_eq!(movie.price, 200);
        assert_eq!(movie.size_bytes, 1000);

        let show = res.items.iter().find(|i| i.code == "P987").unwrap();
        assert_eq!(show.kind, "series");
        assert_eq!(show.video_count, 3);
        assert_eq!(show.price, 450); // 3 episodes × 150
        assert_eq!(show.size_bytes, 310); // includes the .srt
    }

    #[test]
    fn prefix_fallback_finds_longer_codes() {
        let root = test_dir("prefix");
        fs::write(root.join("SK0020 Recipe For Love.mp4"), vec![0u8; 100]).unwrap();
        fs::write(root.join("U001 Avengers.mp4"), vec![0u8; 200]).unwrap();
        fs::write(root.join("U0010 Trap.mp4"), vec![0u8; 5]).unwrap();

        let settings = Settings {
            catalog_roots: vec![root.to_string_lossy().to_string()],
            movie_price: 200,
            ..Default::default()
        };

        // SK002 has no exact match → prefix fallback finds SK0020
        let res = search("sk002", &settings).unwrap();
        assert!(res.unmatched.is_empty());
        assert_eq!(res.items.len(), 1);
        assert_eq!(res.items[0].name, "SK0020 Recipe For Love.mp4");

        // An exact match still wins without dragging in longer codes
        let res = search("u001", &settings).unwrap();
        assert_eq!(res.items.len(), 1);
        assert_eq!(res.items[0].name, "U001 Avengers.mp4");

        // Too-short codes never prefix-match
        let res = search("sk", &settings).unwrap();
        assert_eq!(res.unmatched, vec!["SK"]);
        assert!(res.items.is_empty());
    }

    #[test]
    fn no_duplicates_from_overlapping_roots_or_copied_files() {
        let root = test_dir("dedupe");
        let us = root.join("us");
        let animation = root.join("Animation");
        fs::create_dir_all(&us).unwrap();
        fs::create_dir_all(&animation).unwrap();

        // Same movie stored twice in different category folders (identical name + size)
        fs::write(us.join("US705 Girl (2025).mp4"), vec![0u8; 700]).unwrap();
        fs::write(animation.join("US705 Girl (2025).mp4"), vec![0u8; 700]).unwrap();
        // Different release with the same code must still show separately
        fs::write(us.join("US705 Girl (2025) 1080p.mp4"), vec![0u8; 900]).unwrap();

        // Drive root AND a folder inside it both selected → must not double-scan
        let settings = Settings {
            catalog_roots: vec![
                root.to_string_lossy().to_string(),
                us.to_string_lossy().to_string(),
            ],
            movie_price: 200,
            ..Default::default()
        };

        let res = search("us705", &settings).unwrap();
        assert!(res.unmatched.is_empty());
        assert_eq!(res.items.len(), 2); // one deduped copy + the 1080p release
        let names: Vec<&str> = res.items.iter().map(|i| i.name.as_str()).collect();
        assert!(names.contains(&"US705 Girl (2025).mp4"));
        assert!(names.contains(&"US705 Girl (2025) 1080p.mp4"));
    }
}

#[tauri::command]
pub async fn search_codes(
    state: tauri::State<'_, crate::AppState>,
    input: String,
) -> Result<SearchResponse, String> {
    let settings = state.settings.lock().unwrap().clone();
    tauri::async_runtime::spawn_blocking(move || search(&input, &settings))
        .await
        .map_err(|e| format!("Search task failed: {e}"))?
}
