//! What the Steam client installed on this computer already knows.

use serde::Serialize;
use std::{collections::HashMap, fs, path::PathBuf};

#[derive(Serialize, Debug, PartialEq)]
pub struct Account {
    id: String,
    name: String,
}

#[cfg(windows)]
fn steam_dir() -> Option<PathBuf> {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey("Software\\Valve\\Steam")
        .ok()?;
    key.get_value::<String, _>("SteamPath").ok().map(Into::into)
}

#[cfg(not(windows))]
fn steam_dir() -> Option<PathBuf> {
    let home = PathBuf::from(std::env::var_os("HOME")?);
    [
        "Library/Application Support/Steam",
        ".steam/steam",
        ".local/share/Steam",
        ".var/app/com.valvesoftware.Steam/.local/share/Steam",
    ]
    .iter()
    .map(|p| home.join(p))
    .find(|p| p.join("steamapps").is_dir())
}

fn read(file: &str) -> String {
    steam_dir()
        .and_then(|dir| fs::read_to_string(dir.join(file)).ok())
        .unwrap_or_default()
}

pub fn accounts() -> Vec<Account> {
    parse_accounts(&read("config/loginusers.vdf"))
}

pub fn installed() -> Vec<u32> {
    parse_installed(&read("steamapps/libraryfolders.vdf"))
}

/// Minutes played and last session of every game the account opened here, borrowed ones included.
pub fn playtime(steam_id: &str) -> HashMap<u32, (u64, u64)> {
    // The userdata folder is named after the lower 32 bits of the SteamID64.
    let Ok(id) = steam_id.parse::<u64>() else { return HashMap::new() };
    parse_playtime(&read(&format!("userdata/{}/config/localconfig.vdf", id as u32)))
}

/// Quoted strings of one VDF line.
// shortcut: splits on every quote, so a persona name containing \" is cut short; use a VDF crate if more is needed.
fn strings(line: &str) -> Vec<&str> {
    line.split('"').skip(1).step_by(2).collect()
}

fn parse_accounts(vdf: &str) -> Vec<Account> {
    let mut found = Vec::new();
    let mut id = "";
    for line in vdf.lines() {
        match strings(line)[..] {
            [key] if key.len() == 17 && key.starts_with("7656") => id = key,
            ["PersonaName", name, ..] if !id.is_empty() => {
                found.push(Account { id: id.into(), name: name.into() })
            }
            _ => {}
        }
    }
    found
}

fn parse_installed(vdf: &str) -> Vec<u32> {
    let mut found = Vec::new();
    let mut in_apps = false;
    for line in vdf.lines() {
        match strings(line)[..] {
            ["apps"] => in_apps = true,
            [id, _size] if in_apps => found.extend(id.parse::<u32>()),
            _ if line.trim() == "}" => in_apps = false,
            _ => {}
        }
    }
    found
}

fn parse_playtime(vdf: &str) -> HashMap<u32, (u64, u64)> {
    let mut found = HashMap::new();
    let mut app = None;
    for line in vdf.lines() {
        match strings(line)[..] {
            [key] => app = key.parse::<u32>().ok(),
            [key @ ("Playtime" | "LastPlayed"), value] => {
                if let (Some(app), Ok(value)) = (app, value.parse()) {
                    let entry: &mut (u64, u64) = found.entry(app).or_default();
                    if key == "Playtime" { entry.0 = value } else { entry.1 = value }
                }
            }
            _ => {}
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_accounts() {
        let vdf = "\"users\"\n{\n\t\"76561197960287930\"\n\t{\n\t\t\"AccountName\"\t\t\"x\"\n\t\t\"PersonaName\"\t\t\"Tung Tung\"\n\t}\n}";
        assert_eq!(
            parse_accounts(vdf),
            [Account { id: "76561197960287930".into(), name: "Tung Tung".into() }]
        );
    }

    #[test]
    fn reads_playtime() {
        let vdf = "\"apps\"\n{\n\"10\"\n{\n\"LastPlayed\"\t\"1701285649\"\n\"Playtime\"\t\"103\"\n\"cloud\"\n{\n\"Playtime\"\t\"9\"\n}\n}\n}";
        assert_eq!(parse_playtime(vdf), HashMap::from([(10, (103, 1701285649))]));
    }

    #[test]
    fn reads_installed_from_every_library() {
        let vdf = "\"libraryfolders\"\n{\n\"0\"\n{\n\"path\"\t\"C:\\\\Steam\"\n\"totalsize\"\t\"0\"\n\"apps\"\n{\n\"730\"\t\"5\"\n}\n}\n\"1\"\n{\n\"contentid\"\t\"99\"\n\"apps\"\n{\n\"440\"\t\"7\"\n}\n}\n}";
        assert_eq!(parse_installed(vdf), [730, 440]);
    }
}
