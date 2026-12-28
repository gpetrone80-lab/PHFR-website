# Palm Harbor Fire Rescue — SOP Challenge Hub

A static, installable web app (PWA) for department personnel to read the SOPs and test
their knowledge. Works offline after the first load. No backend, no accounts on a server.

## Run it

    python3 -m http.server 8080
    # open http://localhost:8080

Installability and the service worker need `http://localhost` or HTTPS.

## What's in it

- **Library** — every Department SOP section from the July 2026 manual, searchable.
- **Quiz — choose a test:** Department SOPs, County 600 SOPs, EMS Medical MOMs, or Mixed.
- **Modes:** *Practice* (instant feedback and the SOP explanation) or *Challenge*
  (20 seconds per question, harder questions later, points for speed and streaks).
- **No repeats:** questions you have already answered are served first. A repeat only
  happens when a test's unseen questions run out, and the quiz says so.
- **Scores:** saved per profile on this device. View history, export CSV, reset question history.
- **Admin:** create an admin password, add questions (JSON), export or erase data.

Scores and history live in the browser's localStorage on this device. They do not sync
between devices. Use Admin → Export to move data.

## Question banks

| File | Contents |
|---|---|
| `data/sops.js` | Department SOP library text (window.SOPS) |
| `data/questions.js`, `data/questions-2.js` | Department SOP questions (window.QUESTIONS), 154 total |
| `data/banks-county-mom.js` | County 600 and EMS MOM questions (window.LEGACY_QUESTIONS) |

Question shape:

    { id, bank: "dept"|"county"|"mom", sop, diff: 1|2|3, q, options: [4 strings], a: 0-3, exp }

To add questions without editing files, use Admin → Add questions with the same shape.

## Updating the SOPs

Replace `data/sops.js` with a new file that defines `window.SOPS = [{num, title, text}, ...]`,
then bump `CACHE_VERSION` in `sw.js` so phones pick up the change.

## Known gaps

- Department SOPs 300 (Per Diem) and 367 (Haz-Mat Apparatus) have no text in the source PDF
  extract; they may be image-only pages.
- The Department question bank covers part of the manual. Add more with Admin.
- County 600 and MOM content comes from the previous app and has not been re-verified against
  the source documents.

## Privacy

Everything stays on the device. PINs and the admin password are stored as salted SHA-256 hashes.
Do not use shared or public computers for profiles that hold scores you want kept private.

## Disclaimer

For official Palm Harbor Fire Rescue use only. Always defer to current SOPs and Pinellas
County EMS protocols. This is a training aid, not a substitute for the official documents.
