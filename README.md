<p align="center"><img src="docs/logo.png" alt="Perch" width="300"></p>

<p align="center">A fast, clean Outlook mail and calendar app for the Mac.</p>

![A conversation in Perch, with sample mail](docs/mail.png)

## What it does

- **Mail:** conversations, Focused and Other, folders in sections, rules, snooze, Reply later, swipe to archive or delete, pin, flag, categories, templates, signatures, undo send and send later.
- **Sign-ins:** a sign-in code or link gets a button, in the mail and on its notification.
- **Offline:** mail changes and sends wait, and go when you are back online.
- **Search:** fuzzy search as you type, with the server asked for older mail. ⌘K runs any command.
- **Calendar:** day, week, month and agenda views, a My Day pane, invites, and events with a Teams link.
- **Mac:** notifications for new mail and meetings with a Join button (and a strip above the list as one is about to start), a menu bar icon, open at login, and themes.
- **Care:** remote pictures wait until you allow them, suspicious mail is marked, and the cache on disk is encrypted with a key in your Keychain.

![The work week view, with sample events](docs/calendar.png)

## Before you connect an account

Perch is **unofficial** and is not made or endorsed by Microsoft. It signs in on Microsoft's own page in a separate window and then uses the same access the Outlook website uses. That can stop working without notice, and your organisation may not allow it. Actions such as send, delete and archive are real.

It has been tried with a personal `outlook.com` account. Work and school accounts are untested.

Drafts, snooze, Reply later, pins and scheduled sends stay on your Mac, and scheduled mail only goes while Perch is running.

## Build it

You need macOS 13.3 or later, Node.js, Rust and Apple's command line tools.

```sh
npm install
npm run dev:web   # in a browser, with sample mail and no account
npm run build     # the Mac app, in src-tauri/target/release/bundle/macos
npm test
```

`scripts/build-signed.sh` is the author's own signing step and needs a local certificate. Without one, use `npm run build`. An app signed differently on every build makes macOS ask for Keychain access again, and macOS only allows notifications for an app kept outside the build folder, such as in `~/Applications`.

Built with [Tauri](https://tauri.app) and React. Some controls come from [uiarc](https://uiarc.dev) under the MIT licence in `ui/components/arc/LICENSE`.
