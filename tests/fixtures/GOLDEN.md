# The golden backup (Beta B03, item i578)

Made-up data only. Every student is invented, every address is `@example.test`, and the files
are locked with an invented phrase, `golden-fake-phrase-0000` (not a real password).

| File | What it is |
|---|---|
| `golden.sync.json` | A Drive sync file in the esb-v138 sync format (what an upload writes and `load_from_drive` returns as `encryptedData`): format 2, compact (base64) encryption. |
| `golden.backup.json` | The same data as an Export JSON / Backup & Export file (the file route). |
| `golden.counts.json` | The Data check's counts per table in the app that made them, the epoch and the database version. |

## How it was made

`node tests/make-golden-backup.mjs` (re-run it only if the sample data or the file format changes,
and update every test that reads these counts). It opens the app with today's settings (nothing of
the beta in it), writes the beta's sample data (`js/features/betaSample.js`, built around
2026-12-14) to an empty database in one transaction, sets the identity cutover's mark
(`sync-epoch` = `identity-uid-golden-sample`) and fills every uid (`identity.fillMissingUids`), as
on her devices since Dec 9. Then the base app's own code writes the files:
`driveSync.buildSyncFile()` + `secureStorage.encrypt(…, { compact: true })`, and
`pages.settings.buildExportData()` + `secureStorage.encrypt(…)`.

## Data check counts

Total in synced tables: **204** (activityLog 0 and alerts 0 are this-device-only).

activities 8 · activitySkills 8 · activityStandards 4 · assignmentTypes 1 · attendance 36 ·
certifications 6 · checkouts 2 · checkpointCompletions 8 · checkpoints 12 · classes 4 ·
enrollments 12 · events 2 · inventory 3 · notes 2 · scheduleConfig 0 · settings 4 (with this
database's id-space row, which a copy-in makes anew) · skillLevels 12 · skillObservations 12 ·
skills 4 · standards 2 · stationCheckouts 1 · students 12 · submissions 24 · tasks 2 · teachers 2 ·
teamHistory 8 · teamMembers 8 · teams 4 · wildcatSchedule 1

## How a test uses it

`tests/b03-tests.mjs`: a `WebhookStub` holds `golden.sync.json` as the PC's (and the iPad's) Drive
file; the beta copies it in through Settings > Beta and its Data check must show these counts.
The file route imports `golden.backup.json` with the same phrase.
