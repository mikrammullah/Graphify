# Vendored: founder-skill

- Source: https://github.com/jakeschincariol/founder-skill
- Commit: fd9385b0cfe1b96bebce3898fbd506d73eff5a9d (2026-10-06)
- License: MIT (see `LICENSE`, copyright Jake Schincariol)

Copied unmodified. It is not part of the `graphifyy` package (setuptools only
packages `graphify*`) and its tests are not run by Graphify's CI (`pytest tests/`).

The skills are exposed to Claude Code sessions in this repo through symlinks in
`.claude/skills/founder-*`.

To update: re-clone upstream, replace this folder's contents, and bump the commit above.
To run its tests: `cd vendor/founder-skill && python3 -m unittest discover -s tests -v`
