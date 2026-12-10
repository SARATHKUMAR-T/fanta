# Changelog

All notable changes to Fanta are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-10

### Added

- **Stealth mode**: Fanta tucks herself into a small icon at the right edge of the screen, below the browser's toolbars; click it and the chat hangs below it like a notepad. Switch it from the ghost button in the chat header, Settings → General or the tray menu. It's remembered across restarts, and Fanta goes back to her old spot when you switch it off.
- **Always allow**: approval cards offer *Allow once*, *Always allow ‹app or site›* and *Not now*. Opening an app or website, app CLIs and browser/desktop plugin actions can be remembered; anything that deletes or overwrites, and messages sent for you, still ask every time. Settings → Permissions lists everything allowed, with a remove button.
- **Fanta in her own words**: greetings, empty states, approval titles and errors are written in her voice, she says "welcome back" after you've been away for 30 minutes or more, and the first pomodoro of the day gets its own celebration.
- **Settings, simplified**: a short list of sections (General, Fanta, Model, Voice, Connections, Permissions, Plugins, About), each a page of plain rows. Her name and talk style can be changed from the app.
- **Pomodoro charts**: a "Today" card with focus time, break time and pomodoros against yesterday, and a focus/break balance with a hint when breaks run short or long. "Your day" shows today's sessions on a timeline and a pace chart of focus built up over the day: today against yesterday and your usual day, with "ahead of" or "behind" your usual pace. "Focus & breaks" stacks both per day over 7 or 14 days, against the daily goal and last week.
- **Pomodoro timer**: pick Focus, Short break or Long break before starting, quick lengths (15, 25, 45, 60 min), the time it ends, what comes next, labelled controls, and Space to start, pause or resume.

### Performance

- About 5× less idle CPU: her idle animations are short moments every few seconds instead of loops redrawn every frame, small avatars are still pictures, and the panel stops its timers while it's hidden.
- About 220 MB less memory at idle: plugins (the browser and desktop servers) sleep until one of their tools is used and go back to sleep after 10 minutes, and stopping one also stops the processes it started.
- Panel tabs load the first time you open them; chat replies stream in batches and turn into Markdown when they finish.
- Notification sorting only asks the model about messages from people, with a small context and a 2-minute keep-alive, so Ollama isn't held in memory all day. Speech recognition is unloaded after 10 minutes unused, and idle time is read over D-Bus instead of starting a process every 15 seconds.

### Changed

- **Companion**: Fanta is about a quarter smaller on the desktop, and she stays exactly where you put her (a spot saved at the old size is converted once). In stealth mode the icon sits at the right edge below a maximized browser's tabs, toolbar and bookmarks bar, so it doesn't cover their buttons.
- **Pomodoro animations**: the ring glides smoothly instead of ticking each second, with a soft halo that breathes while running, a pulse when paused and a check-mark burst when a session ends; the card's colour follows focus or break, and the charts draw themselves in. Reduced-motion settings turn the animations off.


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

[Unreleased]: https://github.com/SARATHKUMAR-T/fanta/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/SARATHKUMAR-T/fanta/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/SARATHKUMAR-T/fanta/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/SARATHKUMAR-T/fanta/releases/tag/v0.1.0
