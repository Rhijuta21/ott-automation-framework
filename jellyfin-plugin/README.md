# Library Pulse

A small, additive Jellyfin plugin: one read-only dashboard page showing
total titles, total runtime, and average community rating. No
configuration, no write access to anything -- built to add a feature
without risking anything the existing QA suite depends on.

Targets Jellyfin 12.4.0 / .NET 10, matching the server image this project
runs (`jellyfin/jellyfin:latest` at the time this was built). The exact
package versions and base-class pattern were confirmed against the
Homestead plugin's own public source (also built for Jellyfin 12.4),
since this Jellyfin version is new enough that its plugin SDK surface
isn't yet in general documentation.

## Build

No local .NET SDK install needed -- build inside the official SDK image:

```sh
docker run --rm -v "$(pwd)/LibraryPulse:/src" -v jf-plugin-nuget:/root/.nuget -w /src \
  mcr.microsoft.com/dotnet/sdk:10.0 dotnet build -c Release
```

Output: `LibraryPulse/bin/Release/net10.0/Jellyfin.Plugin.LibraryPulse.dll`.
Copy that over `docker/customizations/plugins/LibraryPulse_1.0.0.0/Jellyfin.Plugin.LibraryPulse.dll`
to ship a rebuilt version (`meta.json` only needs changing if the plugin
version number changes).

## Why a custom plugin instead of an existing one

The point was to add one new, genuinely useful feature on top of
Jellyfin, not to replace Homestead (parental controls, already installed
for the QA suite's own workflows) or any other existing plugin.
