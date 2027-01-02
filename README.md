# Purix

**Purix checks your AI agent's code change in a copy of your project, against your tests, before it touches your files.**

For TypeScript, JavaScript and Python. Free and open source (Apache 2.0). Beta.

## Install

Needs Node.js 22.13 or later (or 24+).

```bash
npm install -g @purix/cli@beta
cd your-project
purix connect
```

Restart your coding agent, then ask it to run the `purix_status` tool. To use Purix from the terminal instead, run `purix start` inside your project.

## Before you rely on it

- It checks changes that go through it. An agent that edits files directly is not stopped unless you also run `purix hooks install`.
- A passing result means the listed checks passed. It does not mean the code is correct or secure. Review the diff.
- Linux is the best-tested platform. Windows and macOS are experimental, and Windows has no sandbox.
- Purix's own model features use your API key, which may cost you money.

## More

- [How it works, all commands and limits](docs/DETAILS.md)
- [What Purix checks](docs/WHAT_PURIX_CHECKS.md)
- [Beta scope](BETA_SCOPE.md)
- [Privacy](PRIVACY.md) and [security](SECURITY.md)
- [Contributing](CONTRIBUTING.md) and [local setup](SETUP.md)

## Release status

The version in this repository is **0.4.0-beta.8**. Install it with `@purix/cli@beta`. Bugs go to [GitHub Issues](https://github.com/purix-pure/purix/issues) and questions to [GitHub Discussions](https://github.com/purix-pure/purix/discussions).
