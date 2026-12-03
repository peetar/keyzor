# keyzor CLI

Connect AI agents and scripts to [KEYZOR](https://keyzor.vercel.app) without API keys.
You approve each device in your browser and can revoke it any time from the
**Agents** button on a project.

If your agent supports MCP (Claude Code, Cursor, Gemini CLI), connect it to
`https://keyzor.vercel.app/mcp` instead. This CLI is for everything else.

```sh
npx @keyzor/cli login            # opens the browser; confirm the code shown in the terminal
npx @keyzor/cli whoami
npx @keyzor/cli project list
npx @keyzor/cli feature create --project my-app --title "Dark mode"
npx @keyzor/cli feature advance feat_123 --notes "design.md done"
npx @keyzor/cli doc attach ./design.md --feature feat_123
npx @keyzor/cli link attach feat_123 --label "PR #42" --url https://github.com/org/repo/pull/42 --type pr
npx @keyzor/cli logout
```

Run `npx @keyzor/cli --help` for every command.

- Output is JSON on stdout (add `--pretty` for people); messages go to stderr.
- Needs Node.js 18 or newer. No dependencies.
- Credentials are stored in `%APPDATA%\keyzor\credentials.json` (Windows) or
  `~/.config/keyzor/credentials.json` (macOS/Linux), readable only by you.
  Agents should never read this file; the CLI attaches the token itself.
- `--url` or `KEYZOR_URL` points it at another KEYZOR server.
