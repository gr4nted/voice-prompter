//! Local-first plain-file storage for scripts (`<app_data_dir>/scripts/*.txt`)
//! and settings (`<app_data_dir>/settings.json`). No cloud, no database lock-in.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScriptEntry {
    /// Exact filename inside `scripts/` (e.g. `Welcome.txt` or `notes.md`).
    pub id: String,
    /// Human-readable title (filename stem without `.txt`/`.md`).
    pub title: String,
    pub content: String,
    pub updated_at_ms: u64,
}

pub fn scripts_dir(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("scripts")
}

pub fn settings_path(app_data_dir: &Path) -> PathBuf {
    app_data_dir.join("settings.json")
}

/// Sanitize a user-provided script title into a safe filename stem.
pub fn sanitize_title(raw: &str) -> String {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if c.is_control() => ' ',
            other => other,
        })
        .collect();

    // Collapse repeated whitespace and trim leading/trailing dots/spaces/dashes.
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let trimmed = collapsed.trim_matches(|c: char| c == '.' || c == ' ' || c == '-');
    let truncated: String = trimmed.chars().take(80).collect();
    let final_title = truncated.trim();

    if final_title.is_empty() {
        "Untitled".to_string()
    } else {
        final_title.to_string()
    }
}

/// Ensure a script ID is a bare filename with no directory separators or traversal components.
fn validate_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id == "."
        || id == ".."
        || id.contains('/')
        || id.contains('\\')
        || id.contains('\0')
        || id.contains("..")
    {
        return Err(format!("Invalid script identifier: {id}"));
    }
    Ok(())
}

fn is_script_file(path: &Path) -> bool {
    matches!(
        path.extension().and_then(|e| e.to_str()).map(|s| s.to_ascii_lowercase()).as_deref(),
        Some("txt") | Some("md")
    )
}

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Could not create directory {}: {err}", parent.display()))?;
    }
    let tmp = path.with_extension(format!(
        "{}.tmp",
        path.extension().and_then(|e| e.to_str()).unwrap_or("file")
    ));
    fs::write(&tmp, bytes).map_err(|err| format!("Could not write {}: {err}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|err| {
        let _ = fs::remove_file(&tmp);
        format!("Could not finalize {}: {err}", path.display())
    })
}

/// List all `.txt` and `.md` scripts in `scripts/`, sorted most-recently-updated first.
pub fn list_scripts(app_data_dir: &Path) -> Result<Vec<ScriptEntry>, String> {
    let dir = scripts_dir(app_data_dir);
    if !dir.exists() {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(&dir)
        .map_err(|err| format!("Could not read scripts folder: {err}"))?;

    let mut scripts = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() || !is_script_file(&path) {
            continue;
        }
        let Some(id) = path.file_name().and_then(|n| n.to_str()).map(str::to_string) else {
            continue;
        };
        let title = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&id)
            .to_string();
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        scripts.push(ScriptEntry {
            id,
            title,
            content,
            updated_at_ms: modified_ms(&path),
        });
    }

    scripts.sort_by(|a, b| {
        b.updated_at_ms
            .cmp(&a.updated_at_ms)
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });

    Ok(scripts)
}

/// Pick a non-colliding filename for `title` (preserving `.md` if renaming a markdown script).
fn target_filename(dir: &Path, title: &str, existing_id: Option<&str>) -> String {
    let ext = existing_id
        .and_then(|id| Path::new(id).extension().and_then(|e| e.to_str()))
        .filter(|e| e.eq_ignore_ascii_case("md"))
        .unwrap_or("txt");

    let base = sanitize_title(title);
    let candidate = format!("{base}.{ext}");
    if existing_id == Some(candidate.as_str()) || !dir.join(&candidate).exists() {
        return candidate;
    }

    for n in 2..=999 {
        let numbered = format!("{base} ({n}).{ext}");
        if existing_id == Some(numbered.as_str()) || !dir.join(&numbered).exists() {
            return numbered;
        }
    }
    format!("{base}-{}.{ext}", std::process::id())
}

/// Create, update, or rename a plain-text script on disk.
pub fn save_script(
    app_data_dir: &Path,
    title: &str,
    content: &str,
    existing_id: Option<&str>,
) -> Result<ScriptEntry, String> {
    if let Some(id) = existing_id {
        validate_id(id)?;
    }

    let dir = scripts_dir(app_data_dir);
    fs::create_dir_all(&dir)
        .map_err(|err| format!("Could not create scripts folder: {err}"))?;

    let new_id = target_filename(&dir, title, existing_id);
    let new_path = dir.join(&new_id);
    atomic_write(&new_path, content.as_bytes())?;

    if let Some(old_id) = existing_id {
        if old_id != new_id {
            let old_path = dir.join(old_id);
            if old_path.exists() {
                let _ = fs::remove_file(&old_path);
            }
        }
    }

    let final_title = new_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(&new_id)
        .to_string();

    Ok(ScriptEntry {
        id: new_id,
        title: final_title,
        content: content.to_string(),
        updated_at_ms: modified_ms(&new_path),
    })
}

/// Delete a script file from `scripts/`.
pub fn delete_script(app_data_dir: &Path, id: &str) -> Result<(), String> {
    validate_id(id)?;
    let path = scripts_dir(app_data_dir).join(id);
    if path.exists() {
        fs::remove_file(&path).map_err(|err| format!("Could not delete script: {err}"))?;
    }
    Ok(())
}

/// Load raw JSON settings from `settings.json`, or `None` if not saved yet.
pub fn load_settings_json(app_data_dir: &Path) -> Result<Option<String>, String> {
    let path = settings_path(app_data_dir);
    if !path.exists() {
        return Ok(None);
    }
    fs::read_to_string(&path)
        .map(Some)
        .map_err(|err| format!("Could not read settings.json: {err}"))
}

/// Persist formatted JSON settings atomically to `settings.json`.
pub fn save_settings_json(app_data_dir: &Path, json: &str) -> Result<(), String> {
    // Validate JSON before writing so settings.json is never corrupted.
    let parsed: serde_json::Value =
        serde_json::from_str(json).map_err(|err| format!("Invalid settings JSON: {err}"))?;
    let pretty = serde_json::to_string_pretty(&parsed)
        .map_err(|err| format!("Could not format settings JSON: {err}"))?;
    atomic_write(&settings_path(app_data_dir), pretty.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_data_dir(name: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("voice-prompter-test-{name}-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn sanitizes_titles_safely() {
        assert_eq!(sanitize_title("  CS101: Final / Pitch? "), "CS101- Final - Pitch");
        assert_eq!(sanitize_title("..."), "Untitled");
        assert_eq!(sanitize_title(""), "Untitled");
    }

    #[test]
    fn creates_updates_renames_lists_and_deletes_scripts() {
        let dir = temp_data_dir("crud");

        let s1 = save_script(&dir, "Welcome", "Hello world", None).unwrap();
        assert_eq!(s1.id, "Welcome.txt");
        assert_eq!(s1.title, "Welcome");

        // Duplicate title gets numbered automatically rather than overwriting.
        let s2 = save_script(&dir, "Welcome", "Second draft", None).unwrap();
        assert_eq!(s2.id, "Welcome (2).txt");

        // Rename s2 -> Demo Pitch.
        let renamed = save_script(&dir, "Demo Pitch", "Updated draft", Some(&s2.id)).unwrap();
        assert_eq!(renamed.id, "Demo Pitch.txt");
        assert!(!scripts_dir(&dir).join(&s2.id).exists());

        let all = list_scripts(&dir).unwrap();
        assert_eq!(all.len(), 2);

        delete_script(&dir, &s1.id).unwrap();
        assert_eq!(list_scripts(&dir).unwrap().len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_path_traversal_ids() {
        let dir = temp_data_dir("traversal");
        assert!(delete_script(&dir, "../evil.txt").is_err());
        assert!(save_script(&dir, "Ok", "Hi", Some("sub/file.txt")).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_manually_dropped_markdown_and_persists_settings() {
        let dir = temp_data_dir("md-settings");
        let sdir = scripts_dir(&dir);
        fs::create_dir_all(&sdir).unwrap();
        fs::write(sdir.join("Keynote.md"), "Slide one text").unwrap();

        let listed = list_scripts(&dir).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, "Keynote.md");
        assert_eq!(listed[0].title, "Keynote");

        // Renaming a .md script preserves .md extension.
        let updated = save_script(&dir, "Keynote Final", "Updated", Some("Keynote.md")).unwrap();
        assert_eq!(updated.id, "Keynote Final.md");

        assert!(load_settings_json(&dir).unwrap().is_none());
        save_settings_json(&dir, r#"{"wpm":140}"#).unwrap();
        let loaded = load_settings_json(&dir).unwrap().unwrap();
        assert!(loaded.contains("\"wpm\": 140"));

        let _ = fs::remove_dir_all(&dir);
    }
}
