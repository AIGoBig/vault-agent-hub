# Contributing to Vault Agent Hub

Thank you for your interest in contributing to Vault Agent Hub!

## Development setup

1. Fork and clone the repository.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Run checks before opening a pull request:
   ```bash
   npm run lint
   npm test
   npm run build
   ```

## Coding standards

- All pull requests must pass `npm run lint` (0 errors, 0 warnings) using `eslint-plugin-obsidianmd` and `typescript-eslint`.
- Keep the plugin cross-platform (`isDesktopOnly: false`): do not import Node.js built-in modules, do not use `fetch()`, and avoid regex lookbehind.
- Use Obsidian CSS variables in `styles.css` (no inline styles, no `!important`, no `:has`).
- Ensure every interactive control is keyboard accessible (`Tab`, `Enter`, `Space`) with proper `aria-label` attributes and `>= 44x44px` touch targets.
- Add or update unit tests in `tests/` for parsing, filtering, or state normalization changes.

## Reporting issues

Please open a GitHub issue with:
- Obsidian version and platform (macOS, Windows, Linux, iOS, or Android)
- Vault Agent Hub version
- Steps to reproduce and sample frontmatter or JSON (with sensitive data removed)
