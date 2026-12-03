# Idea Board

A spreadsheet-style board for collecting ideas across colored sheets. Works on desktop and as an app on your phone.

## How it fits together

- `public/` is the whole website. Cloudflare Pages serves this folder and nothing else.
- Your board is saved in **Supabase**, one row per account, readable only when you're signed in.
- Each device also keeps its own copy, so the app opens and you can keep editing without signal. Changes are sent when you're back online.
- `supabase/setup.sql` creates the database table and its access rules. Run it once in Supabase's SQL editor.

## Run it on your Mac

Double-click `Start Idea Board.command`, or run:

```bash
python3 server.py
```

Then open http://localhost:8065 and sign in. Python 3 is the only requirement.

## Put it on your phone

Open the site on your phone, sign in, then:

- iPhone (Safari): Share → **Add to Home Screen**
- Android (Chrome): ⋮ → **Install app**

## Accounts

Sign-in is email and password. Accounts are created in Supabase under Authentication → Users, and new sign-ups are turned off, so only accounts you create can get in.

## Features

- Move an idea between sheets: click a cell, then a colored dot (phone: tap the idea)
- Double-click a cell to edit it (phone: tap, then Edit)
- Wrap text for the selected cell, or for the whole sheet when nothing is selected
- Drag sheet tabs to reorder them (phone: long-press a tab)
- ▾ on a tab: rename, change color (no two sheets share a color), delete

## Changing colors

Edit `PALETTE` and `DEFAULT_SHEETS` at the top of `public/app.js`.

## The old data file

`data/board.json` is from before Supabase. It was copied into Supabase on the first sign-in, and git ignores it, so it never goes to GitHub.
