# Jellyfin UI/feature overlay

Our own visual redesign and an additive plugin on top of the official
`jellyfin/jellyfin:latest` image. Applied via `../Dockerfile`, a thin
wrapper image -- Jellyfin's own source is never touched or forked.

What's in here:
- `jellyfin-web/index.html`, `jellyfin-web/custom.css` -- modern warm-gold
  visual theme. Jellyfin's supported server-side "Custom CSS" setting
  (`POST /System/Configuration/Branding`) is confirmed live to silently
  not persist any field on this image version, so this instead overlays
  a patched `index.html` (one added `<link>` to `custom.css`) directly
  onto the web client's static files. Recolors via Jellyfin's own
  `--jpf-*` / `--jf-palette-*` design tokens, which are themselves set as
  an inline style on `<html>` -- every override here needs `!important`
  to win against that, confirmed live.
- `plugins/LibraryPulse_1.0.0.0/` -- the built output of
  `../../jellyfin-plugin/LibraryPulse/` (see that folder for source and
  build instructions). A read-only dashboard page showing total titles,
  total runtime, and average rating. `/config` is a named volume, so this
  only seeds a brand-new volume on its first use; rebuild won't touch an
  already-provisioned local volume -- redeploy the DLL into it by hand
  (`docker cp`) if you need to update it there, or `docker compose down -v`
  for a truly clean instance.

To change the theme: edit `jellyfin-web/custom.css` directly, then
`docker compose build jellyfin`.

To change the plugin: edit the source under `../../jellyfin-plugin/LibraryPulse/`,
rebuild it (see that folder's README), copy the new DLL over
`plugins/LibraryPulse_1.0.0.0/Jellyfin.Plugin.LibraryPulse.dll`, then
`docker compose build jellyfin`.
