# CoopsClinch: AI screen-time gatekeeper (free web app)

## Put it online (free, no GitHub needed): Cloudflare Pages
1. Go to dash.cloudflare.com and sign up free (email only).
2. Workers & Pages → Create → Pages → "Upload assets" (drag-and-drop / direct upload).
3. Project name: `coopsclinch` → Create.
4. Upload `CoopsClinch.zip` (or all the files) → Deploy.
5. Your app: `https://coopsclinch.pages.dev`

To update later: open the project → Create new deployment → upload the new zip. Your data stays.

## Then on iPhone
Open the link in Safari. The intro walks you through setup.
Then Settings → Setup guide for the Shortcuts blocker.

## What's inside
- `index.html`, `style.css`: the app shell and design.
- `app.js`: screens, AI gatekeeper, tasks, locks, stats.
- `veins.js`: the glowing light background (reacts to how you're doing).
- `fx.js`: sounds (made in code, no audio files), haptics, hold-to-confirm, rolling digits.
- Sounds and haptics can be switched off in Settings → Feel. Sounds follow your silent switch.
