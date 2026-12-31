# Project Rules — smirnovbim.ru (`03_web_portal`)

- Full context and history live in `../PROJECT_CONTEXT.md`. Read it before major changes.
- Source data lives in `content/data/*.json` and `content/posts/*.json`. Always run `node tools/build-data.mjs` after editing data files so `assets/site-data.js`, `assets/blog-data.js`, and `sitemap.xml` stay in sync.
- Cache-busting rule: whenever editing `assets/site.css`, `assets/site-data.js`, `assets/admin.js`, `assets/admin.css`, `assets/supabase-auth.js`, or `assets/edu-formulas-bg.js`, bump the `?v=...` query string in the HTML files that load them.
- Security rule: NEVER hardcode or commit GitHub tokens or Supabase `service_role` / `sb_secret_` keys into the repo. Only `assets/auth-config.js` holds the public publishable key.
- Portfolio rules (`practice.html`):
  - Keep the 2-level full-width showcase structure (5 sections: `ahp`, `housing`, `special`, `nku`, `grounding`).
  - Keep uniform card height, `3:2` image aspect ratio with `.case-blur-bg` blurred edges, short 3-line previews on cards, and full content in the passport modal.
  - Keep on-demand lazy loading (`data-src`) for inactive gallery slides and compress large uploads before committing.
- Tone rule: keep copy restrained, engineering-focused, and free of infobiz/hype phrasing.
- Publish workflow:
  ```powershell
  node tools/build-data.mjs
  git pull --rebase
  git add .
  git commit -m "..."
  git push
  ```
- Verify JS changes with `node --check <file>` (and check inline `<script>` blocks via `new Function(...)`) before finishing.
