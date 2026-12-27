# Thin wrapper around Jellyfin's official image to apply our own UI
# redesign. Jellyfin's server-side "Custom CSS" / branding config API
# (POST /System/Configuration/Branding) is confirmed live to not persist
# any field in this image's version (jellyfin/jellyfin:latest) -- neither
# CustomCss nor the plain-string LoginDisclaimer survive a GET readback,
# with no error logged server-side. Working around that by overlaying a
# patched index.html (adds one <link> to custom.css) and custom.css
# directly onto the web client's static files, same approach as
# docker/parabank/customizations/ in the banking project.
FROM jellyfin/jellyfin:latest
COPY customizations/jellyfin-web/index.html /jellyfin/jellyfin-web/index.html
COPY customizations/jellyfin-web/custom.css /jellyfin/jellyfin-web/custom.css

# Our own additive plugin (read-only library stats dashboard page -- see
# jellyfin-plugin/LibraryPulse/ for source). /config is a named volume, so
# this only seeds a BRAND NEW volume on its first use (e.g. a fresh CI
# run); it never retroactively touches an already-populated local volume.
COPY customizations/plugins/LibraryPulse_1.0.0.0/ /config/plugins/LibraryPulse_1.0.0.0/
