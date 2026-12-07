# Changelog

All notable changes to Fanta are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.1.1] - 2026-12-07

### Added

- **Teacher mode**: lessons open with why the topic matters and "the big idea", steps can carry a side-by-side comparison table, the recap lists common mix-ups (myth and truth), and "Keep learning" suggests follow-up topics that start a new lesson in one click. Code examples are shown as code.
- **Models**: a custom OpenAI-compatible endpoint (LM Studio, vLLM, OpenRouter, a company proxy) alongside Claude, OpenAI and Gemini.
- **Pomodoro**: Fanta celebrates when a timer runs out, with the next thing to do one click away.
- **Chat**: replies are rendered as Markdown (tables, code, links).

### Changed

- **Teacher mode**: a new teaching prompt asks for explanations of how and why with concrete examples, real code or numbers where the topic has them, and diagrams whose arrows say what actually happens. Filler is cleaned up: numbered step titles, empty-word edge labels ("next", "then", the same "contains" on every branch), two-box diagrams and one-message sequences are dropped.
- **Teacher mode**: diagrams are drawn by Fanta's own SVG layout instead of Mermaid: clean flows, trees, cycles and sequences in the app's theme, light and dark, sharper when the panel is enlarged. Each diagram is labelled with its kind, trees too wide for the panel are drawn as an indented outline, diagrams no longer shrink until their text is unreadable, and "Play the flow" is offered only where there is an order to follow.
- **Panel**: dragging the panel's header now moves Fanta with it, and double-clicking it enlarges the panel.
- **Tools**: shell commands and file writes run without asking unless they delete or overwrite something.

### Fixed

- **Companion**: after a speech bubble (a message, a Pomodoro alert, a reminder, anything) closed, Fanta could end up somewhere else on the screen, usually higher up. Her spot is now changed only by dragging her, and it is read once the drag ends; a bubble that opens or closes during a drag waits for it to finish. Near the top of the screen the bubble now opens below her instead of pushing her down.
- **Startup**: Fanta no longer fails to start when another app already uses the voice shortcut (`Ctrl+Alt+Space`); voice then just has no shortcut.
- **Panel**: after enlarging and then minimizing or closing the panel, it could reappear away from Fanta, placed by the window manager. It now always opens beside her, and a window-manager maximize is turned into Fanta's own enlarge so it can be undone back beside her.

## [0.1.0] - 2026-10-26

The first public release, for Linux (x86_64), packaged as `.deb`, `.rpm` and `.AppImage`.

### Added

- **Companion**: a floating character with expressive moods, a chat panel and an inbox badge. Click once to open or close the panel, drag to move her.
- **Panel**: can be enlarged to fill the screen, with a sidebar, or minimized back beside the companion.
- **Tasks and reminders**: a morning brief, nudges and recurring reminders, stored in SQLite.
- **Pomodoro**: focus and break cycles with GNOME Do Not Disturb, chimes, history and analytics.
- **Notification hub**: local triage of incoming notifications, instant Teams alerts, and a watch on chosen chats with recent message context.
- **Calendar**: Outlook through Microsoft Graph, or any ICS feed.
- **Teacher mode**: lessons on any topic with Mermaid diagrams, step-by-step explanations and a quiz.
- **Voice**: push-to-talk (`Ctrl+Alt+Space`) with on-device whisper.cpp and Piper.
- **Models**: Ollama by default (offline), or Claude, OpenAI and Gemini with keys kept in the system keyring.
- **Plugins and control**: an MCP host, shell and file tools, AT-SPI desktop control, and CLI-Anything tools. Every action with a side effect asks for approval first.

### Security

- A strict Content Security Policy for the app windows.

[Unreleased]: https://github.com/SARATHKUMAR-T/fanta/compare/v0.1.1...HEAD
[0.1.1]: https://github.com/SARATHKUMAR-T/fanta/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/SARATHKUMAR-T/fanta/releases/tag/v0.1.0
