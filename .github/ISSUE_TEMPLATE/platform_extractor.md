---
name: Platform Extractor Issue
about: Report a broken link format, redirect, or direct stream regression on TikTok, Instagram, YouTube Shorts, or Facebook Reels.
title: "[Extractor]: "
labels: bug, extractor
---

## Affected Platform
- [ ] TikTok
- [ ] Instagram
- [ ] YouTube Shorts
- [ ] Facebook Reels

## Example Link Format
Share the URL pattern or public example URL (redact private IDs if needed):
```text
https://...
```

## Observed Behavior
- [ ] Redirect chain failed to reach canonical URL
- [ ] Direct stream fell back to embed player
- [ ] Missing metadata (title, creator handle, duration, or thumbnail)
- [ ] Expired stream (`403` / `410`) or Range scrubbing error

## Notes
Include any `ResolverDiagnostics` notes or upstream HTTP status if available.
