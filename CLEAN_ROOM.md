# Clean room statement

pk is written from scratch from a plain description of what a terminal coding agent does. Its design lives in this repository, in `docs/scope/` and `docs/specs/`.

- No source code, system prompts, tool descriptions or other text was copied from another coding agent, open or closed.
- pk's system prompt, tool descriptions and user interface text were written for pk.
- Third party code reaches pk only as declared dependencies under their own licenses (see `package.json` and `bun.lock`). Provider SDKs are used through their public APIs.
- Model and provider facts (model names, context windows, prices) come from the providers' public documentation, with the date recorded in the catalog.

Contributors agree to keep it this way: do not paste code or prompts from other agents into pk, and say where an idea came from when it matters.
