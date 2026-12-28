#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod local;
mod steam;

use std::{fs, path::PathBuf};
use steam::Library;
use tauri::{AppHandle, Manager};

// Errors cross to the UI as short codes; src/i18n.js turns them into text.
type Res<T> = Result<T, String>;

fn key_entry() -> Res<keyring::Entry> {
    keyring::Entry::new("steam-game-randomizer", "steam-web-api-key").map_err(|_| "keyring".into())
}

fn cache_path(app: &AppHandle) -> Res<PathBuf> {
    let dir = app.path().app_data_dir().map_err(|_| "storage")?;
    fs::create_dir_all(&dir).map_err(|_| "storage")?;
    Ok(dir.join("library.json"))
}

fn read_cache(app: &AppHandle) -> Option<Library> {
    serde_json::from_slice(&fs::read(cache_path(app).ok()?).ok()?).ok()
}

fn write_cache(app: &AppHandle, library: &Library) -> Res<()> {
    let json = serde_json::to_vec(library).map_err(|_| "storage")?;
    fs::write(cache_path(app)?, json).map_err(|_| "storage".into())
}

/// The saved library, or None when the app still has to be set up.
#[tauri::command]
fn load(app: AppHandle) -> Option<Library> {
    key_entry().ok()?.get_password().ok()?;
    read_cache(&app)
}

#[tauri::command]
fn accounts() -> Vec<local::Account> {
    local::accounts()
}

#[tauri::command]
fn installed() -> Vec<u32> {
    local::installed()
}

#[tauri::command]
async fn connect(app: AppHandle, key: String, profile: String, lang: String) -> Res<Library> {
    let key = key.trim();
    if key.len() != 32 || !key.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("key_format".into());
    }
    let steam_id = steam::resolve_profile(key, &profile).await?;
    let library = steam::fetch_library(key, &steam_id, vec![], &lang).await?;
    key_entry()?.set_password(key).map_err(|_| "keyring")?;
    write_cache(&app, &library)?;
    Ok(library)
}

#[tauri::command]
async fn refresh(app: AppHandle, lang: String) -> Res<Library> {
    let old = read_cache(&app).ok_or("storage")?;
    update(&app, &saved_key()?, &old.steam_id, old.family, &lang).await
}

#[tauri::command]
async fn add_member(app: AppHandle, profile: String, lang: String) -> Res<Library> {
    let key = saved_key()?;
    let old = read_cache(&app).ok_or("storage")?;
    let member = steam::find_member(&key, &profile).await?;
    if member.id == old.steam_id {
        return Err("member_self".into());
    }
    let mut family = old.family;
    family.retain(|m| m.id != member.id);
    family.push(member);
    update(&app, &key, &old.steam_id, family, &lang).await
}

#[tauri::command]
async fn remove_member(app: AppHandle, id: String, lang: String) -> Res<Library> {
    let old = read_cache(&app).ok_or("storage")?;
    let mut family = old.family;
    family.retain(|m| m.id != id);
    update(&app, &saved_key()?, &old.steam_id, family, &lang).await
}

fn saved_key() -> Res<String> {
    key_entry()?.get_password().map_err(|_| "keyring".into())
}

async fn update(app: &AppHandle, key: &str, steam_id: &str, family: Vec<steam::Member>, lang: &str) -> Res<Library> {
    let library = steam::fetch_library(key, steam_id, family, lang).await?;
    write_cache(app, &library)?;
    Ok(library)
}

#[tauri::command]
async fn new_version(app: AppHandle) -> Option<String> {
    steam::newer_release(&app.package_info().version.to_string()).await
}

#[tauri::command]
fn disconnect(app: AppHandle) -> Res<()> {
    match key_entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => {}
        Err(_) => return Err("keyring".into()),
    }
    match fs::remove_file(cache_path(&app)?) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err("storage".into()),
        _ => Ok(()),
    }
}

#[tauri::command]
fn open(target: &str, appid: u32) -> Res<()> {
    let url = match target {
        "play" => format!("steam://run/{appid}"),
        "install" => format!("steam://install/{appid}"),
        "store" => format!("steam://store/{appid}"),
        "key" => "https://steamcommunity.com/dev/apikey".into(),
        "update" => "https://github.com/HugoX2003/steam-game-randomizer/releases/latest".into(),
        _ => return Err("open".into()),
    };
    tauri_plugin_opener::open_url(url, None::<&str>).map_err(|_| "open".into())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            load, accounts, installed, connect, refresh, add_member, remove_member, new_version, disconnect, open
        ])
        .run(tauri::generate_context!())
        .expect("error while running the app");
}
