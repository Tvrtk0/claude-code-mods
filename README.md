# local-mods

Personal Claude Code mods for a calmer terminal and for [Herdr](https://herdr.dev).

| Mod | What it does |
| --- | --- |
| `plan-steps` | Claude keeps a short plan of the request and wraps up with what it did, what is yours to do and up to three next steps. Herdr's session pane draws them; in the terminal the next steps show above the prompt (a click or `1` to `3` fills the prompt, `0` hides them). Open items stay across requests. Only inside Herdr. |
| `process-fold` | A calm terminal: while Claude works, one card with the time, tokens and plan; then only the answer, its status first, headings as labels, and a FOR YOU card. `/process show` draws everything, `/process fold` goes back. |
| `review-drafts` | Review skills hand their drafted PR comments to Herdr's PR view as data. Posts nothing. |
| `rule-guard` | Holds posting to GitHub or pushing without your say-so, em dashes in posts and commits, and i18n commits that skip a catalog. |
| `session-bridge` | One small file per Herdr terminal with its Claude session, for Herdr's mods to read. |

## Install

```sh
claude plugin marketplace add ~/.claude/mods   # or Tvrtk0/claude-code-mods
claude plugin install plan-steps@local-mods
claude plugin install process-fold@local-mods
claude plugin install review-drafts@local-mods
claude plugin install rule-guard@local-mods
claude plugin install session-bridge@local-mods
```

From a local clone, edits apply after `/reload-plugins`, no reinstall.

## Develop

```sh
claude plugin validate ~/.claude/mods/<mod>
claude plugin test ~/.claude/mods/<mod>
```

## Archive

Mods no longer in use live on the `archive` branch: `ask-mode`, `image-slim`, `pr-inbox`, `prompt-queue`, `readable-width`, `reader-quiet`, `tool-log`, `turn-details`, `usage-meters`. To bring one back:

```sh
git checkout archive -- <mod>
```

Then add its entry to `.claude-plugin/marketplace.json` (the old one is on the same branch) and install it.
