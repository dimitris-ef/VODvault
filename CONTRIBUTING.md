# Contributing

Thanks for your interest in VOD Vault!

## Reporting bugs and ideas

Open an issue on GitHub. For bugs, please include:

- what you did, what you expected, and what happened
- your Windows version, Node.js version, and the output of `ffmpeg -version` and `yt-dlp --version`
- any error text shown in the app or in the console

Please **remove personal details** (cookies, file paths with your user name, private links) before posting logs.

## Pull requests

1. Fork the repo and create a branch for your change.
2. Keep it small and focused: one fix or feature per pull request.
3. Match the existing style: plain JavaScript (ES modules), no build step, and no new npm dependencies unless really needed.
4. Check that every JS file still parses: `node --check server.js` (and the files in `src/`, `public/`, `electron/`).
5. Try your change in both the desktop app (`npm start`) and browser mode (`npm run browser`).
6. Describe what changed and why in the pull request.

## License of contributions

VOD Vault is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE). By submitting a contribution, you agree that it is licensed under the same terms.

Please also note that the author may offer separate commercial licenses for VOD Vault. By submitting a contribution, you also allow the author to include it in versions of VOD Vault that the author licenses commercially. If you are not comfortable with that, say so in your pull request before it is merged.

## Scope

VOD Vault is for personal archiving of content you have the right to access. Contributions that bypass paywalls, DRM or subscriber-only restrictions will not be accepted.
