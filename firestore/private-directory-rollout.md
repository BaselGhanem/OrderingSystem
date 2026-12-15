# Google-only private directory
This repository deploys the web UI only. This rule change is intentionally not auto-deployed.

1. Start with the currently published OrderingSystem Firestore Rules in the Firebase Console, not the older date-admin candidate. Insert the small match in `private-directory-rule.snippet` inside `match /databases/{database}/documents`.
2. Confirm every matching broad rule excludes `/orderDateAdminConfig/privateDirectoryV1` for both reads and writes. Firestore overlapping permissions are ORed. Do not publish if the effective rule set permits an anonymous read or write. Preview with the actual deployed rule set in a staging emulator using dummy contacts.
3. In the production Rules Playground, check anonymous and a non-admin verified Google UID are denied for this exact document for get/create; verify the configured Google UID can get and create, and that update/delete/list are denied. Do not share the real contacts in any test fixture.
4. In the actual admin UI, the authorized admin chooses “نقل الدليل لمرة واحدة” and enters the existing encryption password there, not in chat. Decryption occurs in that browser. The private document is created once and a server read verifies it. No contacts or password are written to the GitHub repository; the historical encrypted payload stays available for recovery.
5. Thereafter the directory opens using only the existing approved Google account. No live data migration or deployed rules change has been performed just by publishing this code.
