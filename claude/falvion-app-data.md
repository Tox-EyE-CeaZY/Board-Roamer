# Falvion app data (what Board Roamer needs from Falvion)

Board Roamer keeps a person's synced settings (theme, accent, viewer/reader choices, blacklist...) on their Falvion account so every device
signed in with Falvion shows the same ones. Everything is also stored locally on each device. Board Roamer's server merges; Falvion only stores
one opaque JSON document per person per app, in its own database. Until this exists Board Roamer treats the account sync as "not available yet" and stays quietly off.

## Storage (Falvion's database, no files, no new services, no cost)
Table `oauth_app_data`: `user_id`, `client_id` (primary key together), `data` (JSON text), `version` (integer, starts at 1), `updated_at` (ms).
Falvion does not read or interpret `data`.

## API (on the same host as the other OAuth endpoints, e.g. https://rp.falvion.net)
Auth: `Authorization: Bearer <access token>` from the normal Sign in with Falvion token / refresh. The token already says which person and which
app (`client_id`), and that is the only row it can touch. No new scope is needed. An admin checkbox on the app ("may store app data") is fine; without it answer 403.

- `GET /api/oauth2/app-data` -> `200 {"data": <the stored JSON or null>, "version": <int, 0 when nothing is stored>, "updated_at": <ms or 0>}`. Always 200 when allowed, even with nothing stored.
- `PUT /api/oauth2/app-data` with `If-Match: <version>` (0 = create) and body `{"data": <JSON object>}` -> `200 {"version": <new>, "updated_at": <ms>}`.
  If the version isn't the current one: `409 {"error":"version_conflict","version":<current>}` and nothing is written (Board Roamer then reads, merges and retries).
  Over the size limit: `413`. Not a JSON object: `400`. No `If-Match`: `428`.
- `DELETE /api/oauth2/app-data` -> `204` (removes the row). Please also remove it when the person deletes their Falvion account, and include it in their data export.
- Errors: `401` bad or expired token; `403` app not allowed; `429` too many (about 60 a minute per person is plenty). Board Roamer treats 403, 404, 405 and 501 as "not available yet".

## Limits and privacy
- At most 256 KB of serialized JSON per person per app. Only ever returned to that same person through that same app. Contents are never logged or shown to anyone else.
- Whether disconnecting the app from Falvion's settings should also delete this data is Falvion's call; keeping it lets someone reconnect and get their settings back.

## What Board Roamer sends and expects
`data` looks like `{"v":1,"settings":{"theme":"paper","hue":128,"blacklist":["tag"]},"settingsT":{"theme":1765000000000,"hue":1764000000000,"blacklist":1765000000500}}`.
`settings` holds values, `settingsT` holds the time (ms) each one last changed. Board Roamer merges per setting, the newest change to each wins
(`ui/js/settingsmerge.js`), so two devices changing different settings never overwrite each other. The merge is done by Board Roamer's server, not Falvion.
Flow per sync: `GET` -> merge -> `PUT` with the version it read (retry on 409, up to 3 times). Roughly one round trip at start, after a setting changes, and every few minutes.
