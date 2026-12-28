//! Steam Web API client.

use reqwest::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, HashMap},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const API: &str = "https://api.steampowered.com";
const ASSETS: &str = "https://shared.steamstatic.com/store_item_assets/";

#[derive(Serialize, Deserialize)]
pub struct Library {
    pub steam_id: String,
    pub lang: String,
    pub synced: u64,
    pub tags: BTreeMap<u32, String>,
    pub games: Vec<Game>,
}

#[derive(Serialize, Deserialize, Default, Debug)]
pub struct Game {
    pub id: u32,
    pub name: String,
    pub mins: u64,
    pub last: u64,
    pub tags: Vec<u32>,
    pub cats: Vec<u32>,
    pub review: Option<u64>,
    pub reviews: u64,
    pub deck: u64,
    pub desc: String,
    pub cover: Option<String>,
}

async fn get(path: &str, query: &[(&str, &str)]) -> Result<Value, String> {
    let response = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "network")?
        .get(format!("{API}/{path}/v1/"))
        .query(query)
        .send()
        .await
        .map_err(|_| "network")?;
    match response.status() {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => return Err("bad_key".into()),
        StatusCode::TOO_MANY_REQUESTS => return Err("rate_limit".into()),
        s if !s.is_success() => return Err("network".into()),
        _ => {}
    }
    response.json().await.map_err(|_| "network".into())
}

enum Profile<'a> {
    Id(&'a str),
    Vanity(&'a str),
}

/// Accepts a SteamID64, a custom name, or either kind of profile URL.
fn parse_profile(input: &str) -> Option<Profile<'_>> {
    let input = input.trim();
    let tail = input
        .split_once("/profiles/")
        .or_else(|| input.split_once("/id/"))
        .map_or(input, |(_, tail)| tail);
    let name = tail.split(['/', '?', '#']).next().filter(|s| !s.is_empty())?;
    let is_id = name.len() == 17 && name.starts_with("7656") && name.bytes().all(|b| b.is_ascii_digit());
    Some(if is_id { Profile::Id(name) } else { Profile::Vanity(name) })
}

pub async fn resolve_profile(key: &str, input: &str) -> Result<String, String> {
    match parse_profile(input).ok_or("not_found")? {
        Profile::Id(id) => Ok(id.into()),
        Profile::Vanity(name) => {
            let body = get("ISteamUser/ResolveVanityURL", &[("key", key), ("vanityurl", name)]).await?;
            Ok(body["response"]["steamid"].as_str().ok_or("not_found")?.into())
        }
    }
}

pub async fn fetch_library(key: &str, steam_id: &str, lang: &str) -> Result<Library, String> {
    let owned = get(
        "IPlayerService/GetOwnedGames",
        &[
            ("key", key),
            ("steamid", steam_id),
            ("include_appinfo", "true"),
            ("include_played_free_games", "true"),
        ],
    )
    .await?;
    let mut games = parse_owned(&owned)?;

    let mut items = HashMap::new();
    for chunk in games.chunks(50) {
        let input = json!({
            "ids": chunk.iter().map(|g| json!({ "appid": g.id })).collect::<Vec<_>>(),
            "context": { "language": lang, "country_code": "US" },
            "data_request": {
                "include_assets": true, "include_reviews": true, "include_basic_info": true,
                "include_platforms": true, "include_tag_count": 10
            }
        });
        let body = get("IStoreBrowseService/GetItems", &[("input_json", &input.to_string())]).await?;
        for item in body["response"]["store_items"].as_array().into_iter().flatten() {
            if let Some(id) = item["id"].as_u64() {
                items.insert(id as u32, item.clone());
            }
        }
    }
    // Store type 0 is a game; the rest is software, soundtracks, demos... Delisted games have no type and stay.
    games.retain(|g| items.get(&g.id).is_none_or(|i| i["type"].as_u64().unwrap_or(0) == 0));
    for game in &mut games {
        if let Some(item) = items.get(&game.id) {
            add_store_data(game, item);
        }
    }

    let list = get("IStoreService/GetTagList", &[("language", lang)]).await?;
    let tags = list["response"]["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| Some((t["tagid"].as_u64()? as u32, t["name"].as_str()?.to_string())))
        .collect();

    Ok(Library {
        steam_id: steam_id.into(),
        lang: lang.into(),
        synced: SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs()),
        tags,
        games,
    })
}

fn parse_owned(body: &Value) -> Result<Vec<Game>, String> {
    // Steam answers 200 with an empty response when the game list is private.
    let list = body["response"]["games"].as_array().ok_or("private")?;
    Ok(list
        .iter()
        .filter_map(|g| {
            let id = g["appid"].as_u64()? as u32;
            Some(Game {
                id,
                name: g["name"].as_str().filter(|n| !n.is_empty()).map_or_else(|| format!("App {id}"), Into::into),
                mins: g["playtime_forever"].as_u64().unwrap_or(0),
                last: g["rtime_last_played"].as_u64().unwrap_or(0),
                ..Default::default()
            })
        })
        .collect())
}

fn numbers(list: &Value) -> impl Iterator<Item = u32> + '_ {
    list.as_array().into_iter().flatten().filter_map(|n| n.as_u64().map(|n| n as u32))
}

fn add_store_data(game: &mut Game, item: &Value) {
    let reviews = &item["reviews"]["summary_filtered"];
    let assets = &item["assets"];
    let cats = &item["categories"];
    game.tags = numbers(&item["tagids"]).collect();
    game.cats = numbers(&cats["supported_player_categoryids"])
        .chain(numbers(&cats["controller_categoryids"]))
        .collect();
    game.reviews = reviews["review_count"].as_u64().unwrap_or(0);
    game.review = reviews["percent_positive"].as_u64().filter(|_| game.reviews > 0);
    game.deck = item["platforms"]["steam_deck_compat_category"].as_u64().unwrap_or(0);
    game.desc = item["basic_info"]["short_description"].as_str().unwrap_or("").into();
    game.cover = assets["asset_url_format"]
        .as_str()
        .zip(assets["library_capsule"].as_str())
        .map(|(format, file)| format!("{ASSETS}{}", format.replace("${FILENAME}", file)));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn understands_every_way_to_write_a_profile() {
        let read = |s| match parse_profile(s) {
            Some(Profile::Id(v)) => format!("id:{v}"),
            Some(Profile::Vanity(v)) => format!("vanity:{v}"),
            None => "none".into(),
        };
        assert_eq!(read(" 76561197960287930 "), "id:76561197960287930");
        assert_eq!(read("https://steamcommunity.com/profiles/76561197960287930/games"), "id:76561197960287930");
        assert_eq!(read("https://steamcommunity.com/id/gabelogannewell/"), "vanity:gabelogannewell");
        assert_eq!(read("gabelogannewell"), "vanity:gabelogannewell");
        assert_eq!(read("  "), "none");
    }

    #[test]
    fn private_library_is_an_error_and_not_an_empty_one() {
        assert_eq!(parse_owned(&json!({ "response": {} })).unwrap_err(), "private");
    }

    #[test]
    fn nameless_games_get_a_label() {
        let owned = json!({ "response": { "games": [{ "appid": 5, "name": "" }] } });
        assert_eq!(parse_owned(&owned).unwrap()[0].name, "App 5");
    }

    #[test]
    fn joins_owned_and_store_data() {
        let owned = json!({ "response": { "game_count": 1, "games": [
            { "appid": 413150, "name": "Stardew Valley", "playtime_forever": 90, "rtime_last_played": 1700000000 }
        ]}});
        let mut game = parse_owned(&owned).unwrap().remove(0);
        add_store_data(&mut game, &json!({
            "tagids": [122], "categories": { "supported_player_categoryids": [2, 38], "controller_categoryids": [28] },
            "reviews": { "summary_filtered": { "review_count": 10, "percent_positive": 98 } },
            "assets": { "asset_url_format": "steam/apps/413150/${FILENAME}?t=1", "library_capsule": "library_600x900.jpg" }
        }));
        assert_eq!((game.mins, game.review), (90, Some(98)));
        assert_eq!(game.cats, [2, 38, 28]);
        assert_eq!(game.cover.unwrap(), format!("{ASSETS}steam/apps/413150/library_600x900.jpg?t=1"));
    }

    /// Talks to Steam: `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn live_bad_key_is_reported() {
        let result = tauri::async_runtime::block_on(fetch_library("BAD", "76561197960287930", "english"));
        assert_eq!(result.err().unwrap(), "bad_key");
    }
}
