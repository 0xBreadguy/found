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
