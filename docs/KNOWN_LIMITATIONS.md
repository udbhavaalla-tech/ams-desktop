# Known limitations

- Native notifications require OS notification support and a running Electron process. The app does not guarantee delivery during shutdown or prolonged sleep.
- The reminder scheduler checks for due reminders while Electron is running; it does not run as an OS service.
- The focus timer stores an active session in the database and restores it when the study screen opens.
- SQL.js exports the complete database after writes. It is suitable for a local desktop database but is not a shared network database.
- Calendar events repeat without an end condition. Occurrences are virtual and edits apply to the entire series; Agenda expands the next 365 days.
- The initial UI is desktop-first and minimum viewport behavior is 1020 px wide.
