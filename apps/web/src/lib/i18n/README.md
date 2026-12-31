# UI Localization (`i18n`)

Found keeps UI localization modular so contributors can add or maintain languages cleanly without touching core engine logic or archive data.

## Adding a new language

1. Copy `locales/en.json` to `locales/<code>.json` (for example `locales/es.json`) and translate every value while keeping `{placeholder}` tokens intact.
2. Register the new locale in `index.ts`:
   - Import the JSON file.
   - Add the language code to `LocaleCode`, `SUPPORTED_LOCALES`, and `LOCALES`.
3. Run the test suite:

```bash
bun run verify:ts
```

`apps/web/test/i18n.test.ts` automatically verifies in CI that every registered locale:
- contains every key present in `locales/en.json` (and no stale extra keys),
- has no empty translations, and
- preserves the exact `{placeholder}` names from `locales/en.json`.

Any missing key at runtime automatically falls back to English (`locales/en.json`).

## Optional archive content overlays (`/family/overlay-<lang>.json`)

Bilingual or multilingual archives can optionally ship a static projected overlay file alongside `published-bundle.json` (for example `/family/overlay-de.json` or `.local-data/local-preview/overlay-de.json` in local dev).

- Author source translations privately as a `PrivateContentOverlay` (`kind: "private-content-overlay"`) under `.local-data/`.
- Stamp reviewed prose hashes with `found review-deceased --input=<private.json> --out=<reviewed.json> --reviewer=<name> --overlay-in=<draft-de.json> --overlay-out=<reviewed-de.json>`.
- Export alongside the bundle with `found export --input=<reviewed.json> --out=apps/web/static/family/published-bundle.json --overlay=<reviewed-de.json>` (or `--overlays-dir=<dir>`).
- Every overlay passes through the exact same living-person redaction, `privateIdentifiers`, `ReviewedText`, Cloudflare passcode gate, and canary build scan as `published-bundle.json`, and overlays never receive a homonym exemption for living-person names in prose.
- When an overlay file is absent for the active locale, the viewer falls back cleanly to the canonical bundle with zero UI noise or errors.
