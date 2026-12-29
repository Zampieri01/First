# Escala operacional (Shift Roster)

[🇧🇷 Português](README.md) · 🇬🇧 English

**Live demo:** https://zampieri01.github.io/First/ (fictional data, runs entirely in your browser; the interface is in Brazilian Portuguese)

> In the demo, sign in as the administrator (`admin`) or as anyone (`ana`, `bruno`, `gabi`, `marina`...). Everyone's password is `demo1234`. No email is really sent, and the **Reiniciar demonstração** (reset demo) button restores the original data.

A web app for **monthly shift scheduling** for on-call teams. Each person logs in, sees the whole month on a single row and picks a shift for every day. Counters update **in real time** for everyone, and the administrator follows it all in a spreadsheet-like grid that exports to Excel.

It was built for real use by a team of about 25 people picking their shifts for a month, and the code here is the code that runs there. Every name and record in this demo is made up.

![User's month view](docs/usuario-mes.png)

## What it does

**For the people picking shifts**
- One row with every day of the month; each day has a dropdown with the shifts still available (M, T, P, R...).
- Live counters per day and shift: a shift disappears from the list once its target is reached, or asks for confirmation to go over target (highlighted in red and yellow).
- Working-time rules enforced on the spot: mandatory rest after a night shift (P), 48 hours off after 6 days in a row, an M + P combo on the same day, and monthly limits on day-off requests (F) and "needs" (NEC).
- Per-person targets: operational hours (total − e-learning − complementary), weekend days and, for supervisors, days worked. The **Send** button only unlocks when the targets are met, with clear messages about what is missing.
- **Modify** reopens the schedule; **My schedule** shows what the person picked after sending, without having to reopen it.

**For the administrator**
- A single administrator login, also protected by the page's edit permission.
- A global access switch (open or close everyone's login) and a list of released months.
- Editable shifts and targets, including a **different target per weekday** (for example, no reinforcement shift on Saturdays and only one on Sundays).
- People management (operator or supervisor), leaves of absence with proportional target recalculation, and 24-hour duty shifts (SVC).
- **Overall schedule**: a spreadsheet-like grid with only the submitted schedules, weekends in another color, red letters for "needs", supervisors first and then operators, ordered by person number. It exports a real `.xlsx` (built by hand, no library) or copies the rows to paste into another sheet.
- **Over-target alerts**: the "Send alerts" button turns red when someone submits a schedule that goes over a shift's target. Right below it, a list shows **how many shifts are in conflict and on which days** (with each one's status: waiting, pending, already notified, or people without an email).
- **Email to everyone in the full shift**: each person's profile has an email field. When the button is clicked (or when the daily 8 a.m. scheduled task runs), **the people in that shift** get a notice that it is full, sent through AgentMail; someone in several full shifts gets a single email. **Anyone who marked the shift as a need (NEC) does not get the notice**: those people badly need that shift, so the email goes only to those who did not mark NEC (if 3 of the 7 people in a shift of 6 marked NEC, 4 emails go out). The system **records who was already notified**, per person and per shift, so repeated clicks, page reloads or the daily task never resend anything. The administrator gets a summary of who was notified, who was left out for marking NEC, who failed and who has no email.

![Administrator's overall schedule](docs/admin-escala-geral.png)

![Administrator's alert button](docs/admin-alertas.png)

## How it works

- **A single file**: plain HTML + JavaScript, no framework and no build step ([`app/index.html`](app/index.html)).
- **Real-time database** from the Claude Artifacts runtime (the `db` capability): each shift of each day is a document, and `onSnapshot` keeps every screen in sync. Permissions are path rules (for example, only the administrator can read `config/admin`, `alerts` and `contacts`).
- **Race-free booking**: two people grabbing the last spot at the same time are sorted out with a short per-document *lease*. Whoever holds the lease re-reads the shift, checks the target and only then writes; the other person gets "shift full".
- **Passwords** are stored only as PBKDF2-SHA256 hashes (120,000 iterations, random salt); the password itself is never saved or present in the code.
- **Email** uses the `mcp` capability (the administrator's own AgentMail connector) and a scheduled task that reads the database and sends only when there is an alert. People's addresses live in `contacts/{id}`, a document only the administrator can read or write, never in the public user list. Who was already notified is recorded in `alerts/main`.
- **No repeated notices**: every send writes a `person|day|shift` key before anything else, and the next check skips keys already recorded. If an email fails, only that person stays pending. The need flag lives on each shift member (`members.{id}.need`), and it is what takes the person off the email list.
- **`.xlsx` export** is generated in the browser: the ZIP container and the Office Open XML are written by hand.

## Repository layout

| Folder | Contents |
|---|---|
| [`app/`](app/index.html) | The complete system, as published |
| [`demo/`](demo/index.html) | The demo: the same app + a fake Claude runtime in the browser + fictional data |
| [`tests/`](tests) | End-to-end Playwright tests (about 600 checks) and the database simulator |
| [`tools/`](tools) | Generate the fictional seed data and build the demo |
| [`docs/`](docs) | Screenshots |

## Running the demo and the tests

```bash
npm install                               # installs Playwright
npx playwright install chromium           # browser for the tests
python3 -m http.server 8765 &             # serves the repository root
open http://localhost:8765/demo/          # the demo

npm test                                  # runs the tests (needs the server above)
node tools/make-seed.js && node tools/build-demo.js   # regenerates the fictional data and the demo
```

The tests use a simulator of the Claude database ([`tests/mock.js`](tests/mock.js)): an IndexedDB-backed store, cross-tab notifications and a fake email connector (which can also simulate delivery failures). The same simulator is what lets the demo run outside Claude.

## Notes

- In production the app needs the Claude Artifacts runtime (it provides the database, the identity of whoever may edit the page and the email connector). Outside it, only the demo runs.
- The administrator login name is `ADMIN_LOGIN`, at the top of the script; the password lives in the database as a hash.
- All names and data in the demo are fictional. No real team data is in this repository.

## License

[MIT](LICENSE) © 2026 Fernando Barbosa Zampieri
