# Bhramastra website

A standalone Next.js marketing site and product guide, based on the extension and documentation in this repository. Feature guides use screenshots captured from the real extension against a local sample application. The team console image comes from the repository visual-test fixture.

```sh
cd website
npm install
npm run dev
```

Open http://localhost:3000. `npm run build` generates a static site in `out/`. Keep `app/content.ts` in sync with the product and the source documents listed on each guide page.

To refresh the Getting Started screenshots, run `pnpm build` from the repository root, then `node website/scripts/capture-getting-started.cjs` in a desktop session with Chromium available. The script opens a temporary browser profile and local fixture.

After refreshing screenshots, regenerate the optional screenshot-sequence GIFs with `python3 website/scripts/create-walkthroughs.py` (requires Pillow).

To refresh the maintenance examples, run `node website/scripts/capture-maintenance.cjs` after the extension build. It records a disposable local sample and removes the example data rows before creating the shared block. Review can also offer to clear affected row values when saving a block.
