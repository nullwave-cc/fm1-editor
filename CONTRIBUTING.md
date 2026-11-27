# Contributing

Bug reports, ideas and pull requests are welcome.

- Contributions are accepted under the project's licence, MPL-2.0. By opening a pull request you agree to that.
- Keep the SPDX header and the copyright lines at the top of each file. Add your own line to a file you change a lot.
- Run `npm test` and `npm run e2e` before you open a pull request. A change to the protocol should come with a unit
  test against fixed bytes.
- The editor only ever sends the commands in `src/protocol/commands.ts`. Never add the update's frames there.
- Don't add code from GPL projects. Code under MIT, BSD, Apache-2.0 or MPL-2.0 is fine with credit in CREDITS.md.
