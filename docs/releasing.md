# Releasing

One version number, in `package.json`, names both the extension and the companion packages.

```mermaid
flowchart TB
  Bump["Raise version in package.json"] --> Tag["Push tag vX.Y.Z"]
  Tag --> CI["release.yml: test, typecheck,<br/>companion packages, store zip"]
  CI --> Draft["Draft GitHub release"]
  Draft --> Publish["Publish the draft"]
  Draft --> Upload["Upload the zip in the<br/>Web Store dashboard"]
  Publish --> Works["Install command works"]
  Upload --> Review["Google review"] --> Live["Testers get the extension"]
```

## Every release

1. Raise `version` in `package.json` and merge.
2. `git tag vX.Y.Z && git push origin vX.Y.Z`.
3. Check the draft release, then publish it. The extension's install command downloads from the latest published release.
4. Upload `bhramastra-X.Y.Z-chrome.zip` to the [Chrome Web Store dashboard](https://chrome.google.com/webstore/devconsole) and submit.

`pnpm zip` builds the same zip on your computer and refuses a package the store would reject, or one built against a local database.

## Once, before the first release

| Step | Where |
| --- | --- |
| Set repository variables `WXT_SUPABASE_URL`, `WXT_SUPABASE_ANON_KEY`, and optionally `WXT_SUPABASE_REGION`, `WXT_ADMIN_URL` | GitHub → Settings → Secrets and variables → Actions → Variables. Public values only. |
| Register a developer account (one-time fee) and verify the contact email | Chrome Web Store dashboard |
| Create the item and upload the zip | Dashboard |
| Fill the listing | [Store listing text](./store/listing.md), with screenshots at 1280×800 or 640×400 |
| Fill the privacy tab | [Permission justifications](./store/permissions.md) and the address of the [privacy policy](./privacy-policy.md) |
| Add the store extension id to sign-in | Supabase → Authentication → URL Configuration → Redirect URLs: `https://<store id>.chromiumapp.org/**` |
| Put the store address in invites | `WXT_EXTENSION_URL` (Admin Console host) and the `INVITE_EXTENSION_URL` secret, see [Admin Console](./admin-console.md) |

The store gives the extension a new id, different from a local build. The companion install command carries whatever id the panel has, so nothing changes there.

## Review notes

The `debugger` permission and access to all sites usually get a closer review, which can take several days. State clearly what each is for (see the justifications). Choose **Unlisted** visibility for a first release to share it by link while you check it.
