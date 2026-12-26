# Security

There has been no external security audit.

- **What a site sends is not trusted.** Answers are capped in size, redirects from a public site to an address inside your network are refused, control characters are removed before anything is printed, and spreadsheet cells cannot start a formula.
- **What a model or an agent gets.** `explain` sends counts and addresses from the report. The MCP server lets an agent start crawls and read saved ones, nothing else: no shell, no files.
- **Keys.** An OpenRouter key is read from `OPENROUTER_API_KEY` or kept in the settings file, readable by your user only.
- **`--on`** passes the server's name to `ssh` only when it looks like one; the rest is quoted.

Report a problem privately: Security → Report a vulnerability on GitHub.
