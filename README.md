# Idea Board

A spreadsheet-style board for collecting ideas across colored sheets: Idea, Scratch pad, Today's pick, and Shortlisted idea.

## Run it

Double-click `Start Idea Board.command`, or run:

```bash
python3 server.py
```

Then open http://localhost:8000. Python 3 is the only requirement.

## Where data lives

Everything is saved in `data/board.json`. Commit and push that file to back up your ideas.

## Features

- Move an idea between sheets: click a cell, then click a colored dot
- Double-click a cell to edit it
- Wrap text for the selected cell, or for the whole sheet when nothing is selected
- Drag sheet tabs to reorder them
- ▾ on a tab: rename, change color (no two sheets share a color), delete

## Changing colors

Edit `PALETTE` and `DEFAULT_SHEETS` at the top of `app.js`.
