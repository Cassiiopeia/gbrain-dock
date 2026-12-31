# Changelog

**Current version:** 0.44.9  
**Last updated:** 2026-12-31T03:03:12Z  

---

## [0.44.9] - 2026-12-31

**PR:** #877  

**Bug fixes**
- Restoring a backup over a damaged built-in database now finishes even if it is interrupted or Dock is closed. The last steps run again at the next start, and the gbrain server stays off until they pass. If upgrading the restored brain keeps failing, the Backup screen offers Try again and Update gbrain. Attachments on a disconnected drive are copied later and do not keep the server off.
- On Windows, a gbrain server started with a quoted program path is now recognised, so Dock does not start a second one on the same database.

**Improvements**
- The text about removing a document folder now says that pages already imported stay in the brain and cannot be deleted yet.

---

## [0.44.8] - 2026-12-31

**PR:** #875  

**Bug fixes**
- Restoring a backup over a damaged built-in database now finishes even if it is interrupted or Dock is closed. The last steps run again at the next start, and the gbrain server stays off until they pass. If upgrading the restored brain keeps failing, the Backup screen offers Try again and Update gbrain. Attachments on a disconnected drive are copied later and do not keep the server off.
- On Windows, a gbrain server started with a quoted program path is now recognised, so Dock does not start a second one on the same database.

**Improvements**
- The text about removing a document folder now says that pages already imported stay in the brain and cannot be deleted yet.

---

## [0.44.7] - 2026-12-29

**PR:** #864  

**Bug fixes**
- A document folder with a left-out subfolder that holds documents or pictures is no longer imported, so that they stay out of the brain, and the folder list says why. Documents that got in earlier are listed and not deleted. This concerns only folders whose settings name subfolders to leave out. (#857)
- When repairing a copied brain fails, the card says the cause in one plain sentence instead of a long English message. (#851)
- The number of files only the old folder has is counted the same way before and after repairing a copied brain. (#850)

---

## [0.44.6] - 2026-12-29

**PR:** #855  

**Bug fixes**
- After repairing a copied brain, the screen says not to delete the folder it was copied from, because saving still needs it. If that folder is on an external or network drive, you are told before the repair. (#787)
- When another program is using the brain, indexing documents now says so, or says that the brain is busy, and what to do, instead of showing the engine's own error. (#247)

---

## [0.44.5] - 2026-12-29

**PR:** #848  

**Bug fixes**
- Dock's own brain is told by the folder it lies in, not by how the path was typed

**Documentation**
- the repair notice through a link

**Other**
- the repair with a home reached through a link at the import or at the repair

---

## [0.44.4] - 2026-12-28

**PR:** #845  

**Bug fixes**
- the reason stands in the catch
- a note that no longer fits on the disk is logged, the move stays done

**Documentation**
- the finished move that was shown as failed

**Other**
- the full disk has its own job and is full at the step it names
- no settings file is no error while the folder is set aside
- build the vector library for the run
- a cut-move case on macOS

---

## [0.44.3] - 2026-12-28

**PR:** #843  

**Bug fixes**
- the gate asks for the code as the program does, runs on pull requests too, and the held 0.44.2 news goes out as 0.44.3

---

## [0.44.2] - 2026-12-28

**PR:** #841  

**Bug fixes**
- Windows is asked for its display language, PowerShell leaves out what its console cannot draw
- count again once the earlier gbrain is back, keep the replaced brain when there is no count
- a power cut between the two left a brain that read as lost
- the last gbrain update's record goes with the brain, so a later setup makes a new one
- the job policy is applied again after setup, so switching the AI tool connection on starts the server
- the wrapper on the PATH is read up to its closing quote, and a path from its own folder or a variable is resolved
- a start waits while the serve puts the old gbrain back, and the case cut-changes runs on a real Windows install
- a language saved on the command line reaches the tray while no window is open
- the running icon's menu takes the new words at once instead of at the next start
- take names the disk has as one file for one file, in the repair and in its counts
- write down what differed before putting back, say when it could not be checked, count the links left behind
- check the backup's pages, name the pages that differ, keep pages saved during a failed repair, refuse on another brain
- AI tools are told the brain is being repaired, note on the leftovers removal
- count only after the press, ask again with the time it takes, show counted steps
- transfer only a folder with exactly the old files, move the rest aside first
- count when the card is shown, not before the server starts
- deleted pages, a cut with the brain open, sources inside the brain folder, former files and leftovers
- drop what was found with the import record, look again after a restore
- keep only the first failure once the brain is put back, plain counts in English
- compare every page before asking gbrain to rewrite it
- repair brains already imported, on the person's press, from a backup
- the page no longer carries the token; whoever opens it passes a one-time code

**Documentation**
- two more lines for the coming version
- your own gbrain starts when AI tools are connected
- a gbrain in a folder with a space
- the start after a gbrain update that was cut off
- brain repair, page opened from the app, tray language

**Other**
- the console's code page made no difference, and the steps for the pull request are gone
- room for a burst, one request had been missed while the session was there
- the job that installs each language found a fault of its own
- the server is asked at the port in use
- three language installs take longer than one job may
- the server is off until the answer, then everything is switched on
- bun hangs now and then while it fetches gbrain
- the page connects it after the copy, Undo takes that entry out again
- pressed cases on Windows
- the fetch before an update has five minutes, the program's update command is not waited for, sockets stay out of a copy
- the held update's health check ran while the test still turned everything away
- the settings row, its question and its answer, with one AI tool connected
- first setup with PostgreSQL on this computer and the repair of an imported brain, in Edge
- the released programs were measured once
- the changed PATH is passed on, and the folder of a stored page is replaced as gbrain writes it
- a gbrain from a git clone, sessions of omp and pi that are no conversation, updates on a dead network
- PostgreSQL refuses a folder in another script before it looks at the disk
- removal, gbrain update, backup and PostgreSQL setup on a real Windows install
- the first page follows the computer's language
- drop the pictures
- Safari on a runner runs the page without drawing it
- is the runner's Safari drawing pages at all
- a rules block that is gone is not asked for again
- asking Safari itself waits for a permission nobody gives on a runner
- drop the pictures and say what was on the screen only when the menu is wrong
- both show the server's sentence, and what was said then is saved afterwards
- read the Windows menu through its accessibility interface
- another program holds the documents folder, then one changed file, on Windows
- the first page follows the computer's language
- Windows check that a second import has no failures
- the default build is the Windows one
- the default browser check reads the page itself
- the code after the # arrives on Windows and macOS

---

## [0.44.1] - 2026-12-28

**PR:** #832  

**Bug fixes**
- the pre-release check works out the next version from the commits, and the held 0.44.0 news goes out as 0.44.1

---

## [0.44.0] - 2026-12-28

**PR:** #829  

**New features**
- build, check and publish a per-machine msi with every release
- the dashboard says how many saves gbrain has not written, since when, why, and which folder to bring back
- 설정에 복사 되돌리기 화면 추가

**Bug fixes**
- say why the entry has no guide cards
- say which brain the app opens after the undo
- 원본 페이지 수를 못 세면 brain 폴더를 옮기지 않음

**Documentation**
- add the entry for the next version
- what is copied before an update, how many copies stay, and what happens on a full disk
- 주석 위치 정리

**Other**
- drive every section of the Server screen on the built program and say when a key shown again closes
- go on when Windows has already let go of the small disk
- mount the small disk at a path diskpart can read
- what each kind of update backs up, measured on a real gbrain

---

## [0.43.7] - 2026-12-28

**PR:** #819  

**Bug fixes**
- say that a gbrain server is reached through the port instead of Stopped
- show the server's sentence when the brain is under maintenance
- ask before updating gbrain on a database other devices may use
- back up the database a brain takes from an environment variable
- keep the password of a database address that names several hosts
- leave out of automatic runs a rules block that was installed once and is gone
- check the entry before a version or a tag is made

**Documentation**
- add the 0.43.7 what is new entry

**Other**
- 릴리스 노트·심사 대기열 수정 반영

---

## [0.43.6] - 2026-12-26

**PR:** #803  

**Bug fixes**
- A database address set on the computer for another program (`DATABASE_URL`) no longer moves your brain there or fills that database.
- When your memory may already be in that database, nothing is started or changed until you choose, and the screen says which variable it is.
- A brain that needs that address goes on as before.
- Known limit: if the address names several hosts and only the variable has the password, the login can fail. Put the password into the address in the brain's settings.

---

## [0.43.5] - 2026-12-26

**PR:** #801  

**Bug fixes**
- A database address set on the computer for another program (`DATABASE_URL`) no longer moves your brain there or fills that database.
- When your memory may already be in that database, nothing is started or changed until you choose, and the screen says which variable it is.
- A brain that needs that address goes on as before.
- Known limit: if the address names several hosts and only the variable has the password, the login can fail. Put the password into the address in the brain's settings.

---

## [0.43.4] - 2026-12-26

**PR:** #796  

**Bug fixes**
- After bringing a brain over, new pages are saved into the copy, not into the folder it came from. Copies made with an earlier version are not changed.
- A brain kept in PostgreSQL is not copied over, and the screen says why.
- When a conversation cannot be saved by itself, the dashboard and the settings say so.
- Attached files on another drive are backed up, and the backup list says which folders are not in a backup.

---

## [0.43.3] - 2026-12-26

**PR:** #781  

**Bug fixes**
- Why an update is waiting, and how to install what is missing, are shown in the language you chose (Korean, Japanese and Chinese screens showed English).

---

## [0.43.2] - 2026-12-26

**PR:** #774  

**Bug fixes**
- Windows: starting GBrain-Dock no longer reports that it did not start while it is running.
- More messages are shown in your language on Korean, Japanese and Chinese screens.

---

## [0.43.1] - 2026-12-25

**PR:** #767  

- **Please update.** This release fixes a restore that could leave you with an empty brain.

**Bug fixes**
- Restoring from a copy whose database is empty or incomplete is now refused and your brain stays as it was. Before, it could report success and leave no pages. The same check applies to updates, rolling back and bringing over a brain during setup.
- Messages from the server are shown in your language on Korean, Japanese and Chinese screens instead of English.
- Uninstalling a brain that is a link to another folder now says that only the link is removed and where the folder stays.

---

## [0.43.0] - 2026-12-25

**PR:** #752  

- **Please update.** This release is mostly about not losing data.

**New features**
- Updates are now checked for a release signature. GBrain-Dock installs an update only when it was signed by us. This protects updates that come after this one.
- Windows: the first setup can install PostgreSQL for you, and says so when the download server cannot be reached. A PostgreSQL you already have is checked first.

**Safer updates, restores and uninstall**
- A power cut or a full disk in the middle of an update, restore or uninstall no longer leaves the brain half done. GBrain-Dock finishes or undoes the step, and keeps the server off with a reason until it is safe.
- Restoring from a damaged brain copy with `gbrain-dock brain restore` now puts your brain back, instead of leaving an empty one in its place.
- A PostgreSQL brain is backed up before an update. If it cannot be backed up, the update does not start and tells you why. The newest three update backups are kept.
- Restoring a brain that is a link to another folder or disk keeps the link. If the disk is not there, nothing is written.
- Uninstall removes the brain completely or not at all, names the program that is holding it, and also lists damaged database folders that restores kept.
- Rolling gbrain back asks first and says what goes back in time.

**Saving and importing conversations**
- Importing the same conversation again adds only the new turns.
- What was said while saving was off stays out, and more kinds of secrets are masked.
- A page is never overwritten with fewer turns than it has.
- Long conversations are kept whole.
- omp and pi: the conversation is saved when the program quits, also with older pi versions.

**Other fixes**
- A damaged settings file no longer stops GBrain-Dock from starting.
- Changing AI tool settings files keeps their permissions and links.
- When the server is off, attaching a brain says what happened and what to do.
- "Start empty" is no longer offered when a gbrain is already in your home folder.
- An emptied documents folder says why it shows nothing.
- When an import fails with semantic search off, the reason is named.
- Windows: importing from a network folder again works, gbrain is found behind bun's own shim, and the text about removing the app is correct.
- `doctor` works behind a proxy.
- The language menu on the documentation site no longer leads to a missing page.

---

## [0.42.0] - 2026-12-25

**PR:** #671  

**New features**
- Past Antigravity CLI conversations can be imported. Nothing is selected until you choose it.

**Bug fixes**
- The first-run guide no longer stops after a step (it did in 0.41.0 and 0.41.1).
- The memory instructions written into AI tools appear in Japanese and Chinese too.

---

## [0.41.1] - 2026-12-25

**PR:** #663  

**Bug Fixes**
- When a documents folder without permissions stops the search server, the screen names the folder and how to fix it.
- Automatic memory notices in omp and pi appear in Japanese and Chinese too.
- The remaining "embedding" wording now says semantic search.
- A dashboard row no longer prints the same reason twice.

**Chores**
- Cleanup of stale comments and CI runs.

---

## [0.41.0] - 2026-12-25

**PR:** #656  

**New Features**
- Settings shows changed recommended values next to the current ones; only what you press changes, and it can be undone.

**Improvements**
- The dashboard is a short list; only items that need attention open with their fix.
- New drawings for the first run, the guide and empty screens.
- The backup section says to keep a copy elsewhere and shows the folder.

**Bug Fixes**
- A document folder that cannot be read shows the reason and the last count instead of 0 documents.
- A damaged brain settings file shows as a problem with a way to the backups instead of the first setup.

---

## [0.40.3] - 2026-12-25

**PR:** #650  

**Bug Fixes**
- A database file that only could not be read (locked or protected) is no longer treated as damaged, so it is not replaced by an older backup.
- A database folder made by another PostgreSQL version is left as it is.
- A control file with a bad checksum is now recognized as damaged.

---

## [0.40.2] - 2026-12-25

**PR:** #646  

**Bug Fixes**
- A second computer can now use a brain that is already on a PostgreSQL server.
- More kinds of damaged databases can be restored, and the kept folders are listed.
- The uninstall no-space message names the size needed.
- Japanese line breaks and cut-off lines.

---

## [0.40.1] - 2026-12-25

**PR:** #636  

**Bug Fixes**
- A damaged database can be brought back from a backup. The damaged copy is kept.
- Setup now names the storage you picked.
- Text alignment and card spacing on the first-run screens.

---

## [0.40.0] - 2026-12-24

**PR:** #630  

- Japanese is now one of the languages.
- A screen motion setting reduces movement in this app.
- The line showing work in progress is on unless you turn it off.
- Session cleanup keeps a copy of what it removes for 30 days.
- Release files come with build attestations and virus scan links.
- Mac: the start-at-sign-in status no longer shows a Windows registry key.
- https://github.com/Cassiiopeia/gbrain-dock/issues/23
- https://github.com/Cassiiopeia/gbrain-dock/issues/80
- https://github.com/Cassiiopeia/gbrain-dock/issues/98
- https://github.com/Cassiiopeia/gbrain-dock/issues/99
- https://github.com/Cassiiopeia/gbrain-dock/issues/172
- https://github.com/Cassiiopeia/gbrain-dock/issues/205
- https://github.com/Cassiiopeia/gbrain-dock/issues/290
- https://github.com/Cassiiopeia/gbrain-dock/issues/624
- https://github.com/Cassiiopeia/gbrain-dock/issues/626

---

## [0.39.0] - 2026-12-24

**PR:** #620  

- Opening a team page that cannot be read now says only the summary is shown, and lets you try again.
- Mac: the full uninstall removes everything else even when one app folder cannot be deleted.
- https://github.com/Cassiiopeia/gbrain-dock/issues/560
- https://github.com/Cassiiopeia/gbrain-dock/issues/610
- https://github.com/Cassiiopeia/gbrain-dock/issues/613

---

## [0.38.4] - 2026-12-24

**PR:** #609  

- If you close the window during first setup, the app opens on the remaining step next time.
- A team brain that does not answer now says so in your language instead of a raw connection error.
- A five-digit port is no longer cut off in a very narrow window.
- https://github.com/Cassiiopeia/gbrain-dock/issues/606
- https://github.com/Cassiiopeia/gbrain-dock/issues/605
- https://github.com/Cassiiopeia/gbrain-dock/issues/575

---

## [0.38.3] - 2026-12-24

**PR:** #603  

- Number fields in Settings stay beside their titles at large text sizes.
- https://github.com/Cassiiopeia/gbrain-dock/issues/601
- https://github.com/Cassiiopeia/gbrain-dock/issues/575

---

## [0.38.2] - 2026-12-24

**PR:** #599  

- At the smallest window size, tables no longer crush their columns into unreadable strips.
- https://github.com/Cassiiopeia/gbrain-dock/issues/597
- https://github.com/Cassiiopeia/gbrain-dock/issues/594
- https://github.com/Cassiiopeia/gbrain-dock/issues/592
- https://github.com/Cassiiopeia/gbrain-dock/issues/575

---

## [0.38.1] - 2026-12-24

**PR:** #593  

- Every row in Settings starts with a small icon, so settings are easier to find.
- In a narrow window, switches and number fields stay beside their titles.
- When the existing gbrain screen or the setup guide fails to load, you can now retry or close it.
- https://github.com/Cassiiopeia/gbrain-dock/issues/564
- https://github.com/Cassiiopeia/gbrain-dock/issues/575
- https://github.com/Cassiiopeia/gbrain-dock/issues/590

---

## [0.38.0] - 2026-12-24

**PR:** #589  

- You can start on a PostgreSQL server you already have, including one that already holds your brain.
- Command line: `gbrain-dock private-server` sets up and runs the database on macOS and Windows.
- A move to PostgreSQL made by an earlier version no longer leaves the return screen counting forever.
- https://github.com/Cassiiopeia/gbrain-dock/issues/454
- https://github.com/Cassiiopeia/gbrain-dock/issues/545

---

## [0.37.5] - 2026-12-24

**PR:** #588  

- One click no longer starts the past-conversation import twice after a screen refreshes.
- The skipped import step now shows its text in your language instead of English.
- When embeddings are turned off, the screens now show why running the import again would not help.
- Doctor now shows a proxy set by environment variables.
- Closing a release pull request now stops the release before anything reaches the main branch.
- https://github.com/Cassiiopeia/gbrain-dock/issues/555
- https://github.com/Cassiiopeia/gbrain-dock/issues/576
- https://github.com/Cassiiopeia/gbrain-dock/issues/586
- https://github.com/Cassiiopeia/gbrain-dock/issues/247
- https://github.com/Cassiiopeia/gbrain-dock/issues/571
- https://github.com/Cassiiopeia/gbrain-dock/issues/488

---

## [0.37.4] - 2026-12-24

**PR:** #577  

- A status read that fails during a server start is tried again.
- https://github.com/Cassiiopeia/gbrain-dock/issues/552
- https://github.com/Cassiiopeia/gbrain-dock/issues/553

---

## [0.37.3] - 2026-12-24

**PR:** #570  

- `gbrain-dock embedding set --model` is accepted again instead of being refused as an unknown option.
- When an import cannot build the search index because the model is missing, the result says so.

---

## [0.37.2] - 2026-12-24

**PR:** #565  

**Bug fixes**
- When a team key has been revoked, searching that team brain now says that the key is refused and what to do, instead of a raw "401" answer.

---

## [0.37.1] - 2026-12-24

**PR:** #561  

- The Updates screen no longer stays on "updating" after an update has finished.
- "Up to date" is shown only after a check for new versions has succeeded.

---

## [0.37.0] - 2026-12-24

**PR:** #557  

- When something still blocks the move, the screen offers "Report this" and "Check again".

---

## [0.36.3] - 2026-12-24

**PR:** #556  

- Windows: removing GBrain Dock while keeping your backups now leaves only the backups folder.

---

## [0.36.2] - 2026-12-24

**PR:** #546  

- A test setup with its own home folder no longer makes the Codex hook run the gbrain of your account.

---

## [0.36.1] - 2026-12-24

**PR:** #537  

- Stored work summary lines are shown in the language on screen.

---

## [0.36.0] - 2026-12-24

**PR:** #533  

- After "Use as is" with a gbrain you already had, the Memory screen reads and searches it.
- Another brain's gbrain server is no longer reported as holding your brain.
- Custom setup refuses more shapes of secret keys.

---

## [0.35.1] - 2026-12-24

**PR:** #514  

**Bug fixes**
- macOS users: "Update now" never installs anything on a Mac. Download the new dmg from the release page and replace the app; 0.35.0 and earlier wrongly said the update was applied.
- The Updates screen now offers "Download new version" on macOS and no longer reports an update that did not happen.
- Pressing "Done" or "Connect an AI" at the end of first setup no longer leaves conversation saving off when the step was still loading.

---

## [0.35.0] - 2026-12-24

**PR:** #510  

- The dashboard cards are laid out by window width, and only choices that work are offered.
- A folder you add is indexed right away, without pressing "Index now".
- "Summarize now" on the Sessions screen works. It showed "Not found" in earlier versions.
- Meaning search no longer shows dates one day early in time zones east of UTC.
- With no AI connected, no summary run is started, so Logs no longer shows a false failure.
- On Windows, commands typed in a terminal print their output again.
- The one-line macOS uninstall script lists what it will remove in a readable form.

---

## [0.34.1] - 2026-12-23

**PR:** #491  

**New features**
- Your brain can move from the built-in database to your own PostgreSQL server and back, as often as you want. Find it in Settings > Brain database. macOS for now; Windows later.
- Back up your brain and restore it from Settings > Brain backup, with either database. Restoring keeps the brain you were using.
- Custom setup (optional): a file on the computer can fill in or fix settings in advance, and the app can be installed without any questions.

**Improvements**
- Uninstalling with data removal now lists and removes the brain folders left by earlier moves. PostgreSQL databases are never deleted; the list shows them with the command to delete them yourself.
- If you installed gbrain yourself and point the app at your own brain folder, the app now asks before running its own jobs on that brain. Those jobs stay off until you switch them on.

**Bug fixes**
- Claude Code and Codex conversations are now saved, a few minutes after they pause. They were not saved before. If you updated, turn it on from the dashboard.
- The button on the dashboard that turns this saving on now shows.
- On Windows, backup no longer fails when Bun was installed with npm.
- A brain in a folder you chose yourself is no longer deleted when you remove the app with its data.

**Other**
- Version 0.34.0 was not published; everything prepared for it is in this release.

---

## [0.34.0] - 2026-12-23

**PR:** #485  

**New features**
- Your brain can move from the built-in database to your own PostgreSQL server and back, as often as you want. Find it in Settings > Brain database. macOS for now; Windows later.
- Back up your brain and restore it from Settings > Brain backup, with either database. Restoring keeps the brain you were using.
- Custom setup (optional): a file on the computer can fill in or fix settings in advance, and the app can be installed without any questions.

**Improvements**
- Uninstalling with data removal now lists and removes the brain folders left by earlier moves. PostgreSQL databases are never deleted; the list shows them with the command to delete them yourself.
- If you installed gbrain yourself and point the app at your own brain folder, the app now asks before running its own jobs on that brain. Those jobs stay off until you switch them on.

**Bug fixes**
- Claude Code and Codex conversations are now saved, a few minutes after they pause. They were not saved before. If you updated, turn it on from the dashboard.
- A brain in a folder you chose yourself is no longer deleted when you remove the app with its data.

---

## [0.33.9] - 2026-12-23

**PR:** #446  

**Bug fixes**
- Uninstalling with "delete settings and data" no longer deletes a brain copied into the app; only brains listed for deletion are removed.
- While a brain is being copied, AI tools keep their own connection until the app's connection is ready.
- "Copy it" goes straight to the check of this PC and says that AI tools will use the copy.
- A settings file placed before the first run no longer turns off secret masking.
- A release without a what's-new entry is published, with a warning.

---

## [0.33.8] - 2026-12-23

**PR:** #431  

**Bug fixes**
- On macOS, the address is shown when the browser does not open.
- On Windows, a window left over from an older version is reported.

---

## [0.33.7] - 2026-12-23

**PR:** #427  

**Documentation**
- New website with download buttons up front
- Install and first-use steps come first

---

## [0.33.6] - 2026-12-23

**PR:** #425  

**Bug fixes**
- First setup headings now describe the step you are on: the last step no longer says the documents step is next.
- The last setup step has a single "Done" button instead of "Done" and "Skip".

---

## [0.33.5] - 2026-12-22

**PR:** #422  

**Bug fixes**
- The last setup step no longer asks you to connect an AI when one is already connected.

**Improvements**
- Before publishing, each built program is now opened and must show its first screen.

---

## [0.33.4] - 2026-12-22

**PR:** #420  

**Bug fixes**
- More keys and tokens are now hidden in saved conversations and logs, including fine-grained GitHub tokens and Google, AWS, Slack, npm and PyPI keys (#418)

---

## [0.33.3] - 2026-12-22

**PR:** #417  

**Bug fixes**
- Fixed the app window staying on "Loading" in 0.33.2.

---

## [0.33.2] - 2026-12-22

**PR:** #414  

**Bug fixes**
- With no AI model connected, first setup, the past-conversations screen and the dashboard no longer promise summaries; conversations are saved and searchable.

**Improvements**
- The last setup step offers a button to connect an AI model in Settings.

---

## [0.33.1] - 2026-12-22

**PR:** #411  

- Sessions says when past conversations are waiting to be imported
- First setup shows past chats as a number of conversations, without repeated or placeholder text

---

## [0.33.0] - 2026-12-22

**PR:** #408  

- A failed documents import is no longer shown on the Session summary card
- "What is new" lists the releases it was missing

---

## [0.32.4] - 2026-12-22

**PR:** #401  

- The "Later" button of the folder suggestion no longer wraps onto its own line

---

## [0.32.3] - 2026-12-22

**PR:** #398  

**Bug fixes**
* Search by meaning: the status line no longer stays at "waiting" when one status request fails during the switch

---

## [0.32.2] - 2026-12-22

**PR:** #392  

**Bug fixes**
- Small windows keep the menu at the side instead of taking half the screen
- The focused feedback box no longer looks like an error

**Improvements**
- The MCP status refresh button and the one-button notice sit inside their cards
- Press reaction, filling progress bars, fading content, a moving running step and fading dialogs and toasts (off with reduce-motion)

---

## [0.32.1] - 2026-12-22

**PR:** #390  

- The advice shown when a download cannot be reached now matches what the app does with certificates.

---

## [0.32.0] - 2026-12-22

**PR:** #388  

- A short "Which one should I pick?" help in the AI model form (English, Korean, Chinese)
- The READMEs name the session file limits

---

## [0.31.1] - 2026-12-22

**PR:** #378  

### Bug fixes
- A folder import where only some files failed is now logged as partial, and the cause names the file error instead of an unrelated model warning.

---

## [0.31.0] - 2026-12-22

**PR:** #376  

- The Logs screen shows the cause of the latest failed background job in the run history.

---

## [0.30.0] - 2026-12-22

**PR:** #374  

- The closed-network guide lists every network call the app makes and the setting that redirects it.

---

## [0.29.0] - 2026-12-22

**PR:** #371  

- The log export starts with a list of recent background jobs and why any of them failed.

---

## [0.28.0] - 2026-12-22

**PR:** #365  

- Reset settings to defaults, with a preview of what changes and a backup you can restore.
- The uninstall window opens right away and fills in folder sizes as they are measured.

---

## [0.27.0] - 2026-12-22

**PR:** #362  

- In the sessions cleanup list, keep any single session.
- On macOS, setup texts say "sign-in" instead of "Windows sign-in".

---

## [0.26.0] - 2026-12-22

**PR:** #355  

- Language and dark mode follow your computer unless you picked one yourself.
- Buttons and switches are no longer covered or cut off on small, narrow and laptop-sized windows.

---

## [0.25.1] - 2026-12-20

**PR:** #349  

**Bug fixes**
- pass the label config as files for ghaction-github-labeler v7

---

## [0.25.0] - 2026-12-20

**PR:** #346  

**Bug Fixes**
- Windows uninstall now skips the two PGlite communication sockets during backup. Other backup errors still stop removal.
- Document import works with embeddings turned off. Folder results show imported, unchanged, skipped and failed counts.
- Search model changes now explain the pause, back up the local store and restore it if indexing fails or you stop it. Dock leaves independently managed stores alone.
- Fresh installations mask secrets before saving conversations. Upgrading preserves your previous choice. If masking is off, Setup offers to turn it on.

---

## [0.24.2] - 2026-12-19

**PR:** #343  

**Bug Fixes**
- When you copy an existing brain or start a separate one, setup now creates the access token in the selected brain. If the selection changes during setup, the app stops and asks you to check it.
- You can now import documents into a brain with embeddings disabled. When enabled, embedding runs after the documents are imported.

---

## [0.24.1] - 2026-12-19

**PR:** #338  

**Bug Fixes**
- Double-clicking the Windows app no longer flashes a terminal window; it now runs as a normal desktop program with its own name and details in file properties.
- A brain folder that GBrain-Dock created is now recognised as its own even after later updates, so "Delete everything" lists it correctly instead of treating it as yours.
- The delete plan now names the gbrain program that GBrain-Dock installed into bun's shared folder as GBrain-Dock's, and tells you how to remove it (`bun remove -g gbrain`); it is still kept, not deleted.
- Two slow test cases no longer time out on the Windows build.

**Chores**
- The automated test set is cut from 927 cases in 106 files to 37 cases in 23 files, keeping only the checks that are costly to miss.

---

## [0.24.0] - 2026-12-19

**PR:** #335  

**New features**
- First install now detects this PC and recommends where search runs, with a one-line reason. You can change it at first run and in Settings. An existing brain can turn embeddings on or off or move to another model in the background, and its pages and facts are kept

**Bug fixes**
- "Delete everything": the remove button stays off until the plan is shown, and every removal, also program-only, asks you to type the product name
- "Delete everything": the Ollama choice deletes only the Ollama folder and the models folder it lists; the rest of the Ollama data folder (your Ollama keys) is never deleted
- "Delete everything": deleting the settings no longer deletes the backups folder (the brain before gbrain updates and the original AI tool files). The backups have their own checkbox with their size
- The setup screens now say what is true about session storage and secret masking, and importing past conversations starts with nothing checked
- Windows: the hardware check at first install no longer opens a console window

**Improvements**
- The update confirmation says gbrain stops for 1 to 2 minutes instead of about 30 seconds

---

## [0.23.1] - 2026-12-19

**PR:** #327  

**Bug fixes**
- After "Delete everything", the leftover check no longer reports a terminal window that only mentions the app's folder as a program still running, so a clean removal is reported as removed

---

## [0.23.0] - 2026-12-19

**PR:** #321  

**New features**
- Settings now has "Delete everything" (macOS and Windows). It shows a plan first: what is deleted, what stays and why, and where the backup goes
- Only what gbrain-dock created is deleted. A gbrain, brain, Ollama, documents folder or AI tool entry you had before stays, even if you ask to remove the data
- Before data is deleted, a copy is saved in a folder in your home. If the disk is too small for it, nothing is deleted and the screen says how much space is missing
- After the removal, a check lists anything left behind (files, the sign-in entry, running processes)
- macOS: a one-line cleanup for an app that was dragged to the Trash is in the README

**Bug fixes**
- Starting a newer gbrain-dock while an older one is still running no longer leaves the old version running
- Windows: the check of the pi and omp AI tools no longer opens a console window

**Improvements**
- The folder finder no longer suggests gbrain's own data, gbrain-dock's folder or hidden tool folders, and asks before such a path is added by hand

**Documentation**
- The README, SECURITY page and website say the macOS app is signed and notarized
- The contributing guide explains the commit format and how to add an AI tool or a provider

---

## [0.22.1] - 2026-12-19

**PR:** #281  

**Bug fixes**
- When a gbrain of your own is already set up on the PC, gbrain-dock no longer starts its own gbrain server before you have answered the question screen; the server only starts once you switch on the AI tool connection (or an AI tool was already connected to it)
- gbrain-dock's own server is no longer listed as a server it "found" on the question screen
- The screen now says that one gbrain-dock login entry will be added, and warns when the AI tool connection would write to a shared database

**Documentation**
- The README no longer says the macOS app is not notarized; only the Windows exe is unsigned

---

## [0.22.0] - 2026-12-19

**PR:** #276  

**New features**
- When a gbrain of your own is already set up on the PC, gbrain-dock now opens a screen that shows what it found (version, where the brain lives, whether the database is shared on another computer, running servers, background jobs, connected AI tools) and what it will and will not do, before anything changes
- You choose: use it as it is (every gbrain-dock job stays off until you switch it on, one by one), start a separate new gbrain in gbrain-dock's own folder, copy it into gbrain-dock (folder brains only), or decide later; a notice on the dashboard asks again after "later"

**Improvements**
- For a gbrain you keep as it is, the gbrain Update, the automatic update and the rollback are off, and the Update page says why
- When the brain is in a shared database, the screen warns that jobs would write to a brain other people use

**Bug fixes**
- Codex entries with their own headers sub-section are no longer counted as extra gbrain servers

---

## [0.21.1] - 2026-12-19

**PR:** #274  

**Bug fixes**
- A gbrain you installed yourself is no longer taken over: gbrain-dock treats a gbrain as its own only when it installed it, or when you pressed Update on it, and no longer decides that from the install line being the same
- While you already run your own gbrain and brain, gbrain-dock starts none of its own jobs in it (document sync, summaries, automatic update, AI tool file sync) until you press Update; a line in the log says why
- With your own gbrain server already running on a Postgres brain, gbrain-dock no longer starts a second server next to it
- On Windows, gbrain-dock now really sees the programs that are running, so an automatic gbrain update waits while a tool of yours runs from bun's global folder, and your own gbrain server is found

**Improvements**
- The macOS app inside the dmg now carries its own Apple notarization ticket, so it opens without an internet check after you copy it out of the dmg

---

## [0.21.0] - 2026-12-19

**PR:** #271  

**Bug fixes**
- A gbrain you installed yourself is no longer taken over: gbrain-dock treats a gbrain as its own only when it installed it, or when you pressed Update on it, and no longer decides that from the install line being the same
- While you already run your own gbrain and brain, gbrain-dock starts none of its own jobs in it (document sync, summaries, automatic update, AI tool file sync) until you press Update; a line in the log says why
- With your own gbrain server already running on a Postgres brain, gbrain-dock no longer starts a second server next to it

**Improvements**
- The macOS app inside the dmg now carries its own Apple notarization ticket, so it opens without an internet check after you copy it out of the dmg

---

## [0.20.1] - 2026-12-19

**PR:** #262  

**Bug fixes**
- An update or a rollback of gbrain-dock now ends a process only after checking that it really is gbrain-dock, so a terminal or tool you have open is no longer closed by mistake
- An automatic gbrain update now waits while a program of yours runs from bun's global folder, and tells you why; you can still press Update yourself
- Screens no longer stay on grey loading bars after an update: they show "Could not load" with a Try again button within 8 seconds, try again by themselves while the server restarts, and fill in when it is back
- The logs list now shows its Try again button instead of hiding it behind "No logs match"
- The dashboard no longer waits up to 10 seconds for Ollama before showing its status

---

## [0.20.0] - 2026-12-18

**PR:** #259  

**New features**
- When an AI tool uses its own gbrain instead of gbrain-dock's, the AI tools screen now has a "Use gbrain-dock's brain" button that saves your own entry to a backup first and then switches the tool over
- "Restore my entry" (or turning the tool off) puts your own entry back from that backup, and nothing is ever replaced without your click
- The same switch is available from the command line for a profile you name: `harness replace` and `harness restore`

**Bug fixes**
- AI tools that gbrain-dock connected now show "Connected" in the AI tools list instead of "Not connected"

---

## [0.19.0] - 2026-12-18

**PR:** #246  

**New features**
- The AI tools screen now warns when a tool uses a different gbrain than the one gbrain-dock runs (another port, or its own gbrain server) and says how to switch
- The Sessions screen has a "Not conversations" section: preview the stored tool runs and greeting-only sessions, remove them softly for 72 hours and put them back
- Pressing Update while an AI tool is using gbrain now asks first, because the update stops gbrain for a moment

**Bug fixes**
- A gbrain update that failed halfway is tried again a day later, and the status shows which step failed, why, and how long gbrain was stopped
- Setup no longer reports success when the brain was built with another embedding model: it says a rebuild is needed and shows the command
- A gbrain installed by an older gbrain-dock is recognised again, so automatic updates apply to it
- Session counts and summaries no longer include tool runs and greeting-only sessions that were stored earlier
- gbrain-dock's own summary runs no longer show up as Claude Code sessions
- Changing a capture or search setting now reaches the omp and pi tools at once, without restarting

**Improvements**
- The confirmation before removing stored sessions lists how many sessions go for each reason and how many pages gbrain removes

**Other**
- Added checks for the new update, session cleanup and tool-connection behavior

---

## [0.18.0] - 2026-12-18

**PR:** #237  

**New features**
- Settings: a new "Automatic search" section to choose when AI tools search your brain (every prompt, only when a prompt points back to earlier work, or never), the time limit, the number of results and the rest after a slow search
- New "sessions cleanup" command and button to find stored sessions that are no real conversation and remove them softly for 72 hours, with a restore

**Bug fixes**
- If you already run your own gbrain server on the same brain, gbrain-dock now uses it instead of starting a second one, and says clearly when a different port needs to be set
- A gbrain that is only on your PATH (not installed by bun) is found and used, and a gbrain you installed yourself is no longer replaced automatically
- A gbrain update is checked before anything is stopped: if the new version cannot be installed (a package missing from the registry or mirror, a blocked or slow network) the server keeps running, the reason is shown in plain words and the update is tried again a day later
- Runs that an AI tool starts by itself (fact extraction, titles, summaries) and greeting-only sessions are no longer saved or summarized as sessions
- Automatic search no longer makes every prompt wait when the search is slow or the embedding provider is down: it rests for a while after a slow search, and a timed-out save is sent again safely
- Windows: the management page comes to the front more reliably, flashes in the taskbar when Windows refuses to raise it, and moves back into view if it was left off-screen

**Improvements**
- The default time limit of the automatic search is now 8 seconds (it was 20)
- Setup lists the AI settings it replaces with their old values

**Other**
- Added checks for the new search, update and log-reading behavior

---

## [0.17.3] - 2026-12-17

**PR:** #226  

**Documentation**
- The README, website and package description open with what GBrain-Dock gives you.

---

## [0.17.2] - 2026-12-17

**PR:** #223  

**Bug fixes**
- The Document index screen opens again.
- Previewing a new feature no longer shifts or tints the screen; the preview bar sits at the bottom.
- The running-work line appears only while work runs.
- Feedback leaves your name out of the public draft unless you choose otherwise.
- The menu in a narrow window stays together on short pages.

---

## [0.17.1] - 2026-12-17

**PR:** #218  

**Bug fixes**
- Model download failures are explained in plain words (wrong name, full disk, Ollama stopped).
- A second download no longer shows the first one's progress.
- The AI screen shows which Ollama address the model is downloaded to.

---

## [0.17.0] - 2026-12-17

**PR:** #216  

**New features**
- Download an Ollama chat model from the AI screen and pick from the downloaded ones.
- Run everything from the dashboard.
- Go back to the previous app version from Updates (Windows).

**Bug fixes**
- Refusals, errors and next-run text are shown in plain words.
- Each screen keeps its own last run result.

---

## [0.16.3] - 2026-12-17

**PR:** #214  

**Bug fixes**
- A failed restore after a gbrain update no longer leaves your brain out of place: nothing is deleted before the restored brain has been read
- Rolling back now works when the brain or the gbrain package is missing, including for anyone stuck after 0.16.2
- The screen says that a restore is needed and shows the one button that does it
- The error message wraps inside its card

---

## [0.16.2] - 2026-12-17

**PR:** #211  

**Bug fixes**
- A documents folder behind a symlink is now imported
- A failed import shows as failed instead of done

---

## [0.16.1] - 2026-12-17

**PR:** #209  

**Bug fixes**
- A documents folder behind a symlink is now imported
- A failed import shows as failed instead of done

---

## [0.16.0] - 2026-12-17

**PR:** #207  

**New features**
- Try a new feature first: preview it, then go back or keep it. Switches are under Settings, New features
- First one to try: a line at the top that shows running work on every screen

**Bug fixes**
- A failed gbrain update says what happened and what to press, with the raw engine line behind Details
- When the engine cannot be put back, automatic updates pause and rolling back comes first, with a feedback button

---

## [0.15.1] - 2026-12-16

**PR:** #203  

**Bug fixes**
- `ingest --folder <path>` imports only that folder
- An invalid `--port` value is refused
- A repeated `--set` is refused instead of silently dropping one
- The theme follows the system until you pick one
- The gbrain update shows a plain step name and refreshes by itself

**Documentation**
- Closed-network setup shows one `--set` per command
- How to check where a release file was built

**Other**
- Release notes state that macOS builds are notarized

---

## [0.15.0] - 2026-12-16

**PR:** #197  

**New features**
- New install screen: one plain sentence, one progress bar, and the live command or path underneath
- A one-time notice lists AI tools that are connected without a recorded choice, with Keep or Disconnect for each

**Bug fixes**
- Opening the window again during an install returns to the install screen
- Searching for document folders no longer shows a made-up progress share

**Improvements**
- A failed step shows the real last output line and a Try again button
- Korean text breaks between words

---

## [0.14.0] - 2026-12-16

**PR:** #193  

**New features**
- New first-setup screens: what is on this PC, one yes, then progress and done
- An existing gbrain can be copied over safely, with progress, Stop and Undo
- AI tools have an on/off switch each, with per-tool icons and new illustrations

**Bug fixes**
- Continue on the first-setup page starts the install and says what it downloads and changes
- Search scope, status and keyboard focus stay current across screens
- Invite and search state are kept during team setup
- Feedback drafts say they are public on GitHub and protect private requests
- Metrics follow the selected sample and table headings stay readable

**Improvements**
- One icon style across the app

---

## [0.13.1] - 2026-12-16

**PR:** #187  

**Bug fixes**
- Opening the app no longer installs anything or connects AI tools: installing starts when you press the button
- AI tools are connected only when you tick them; automatic repair, updates and restarts keep existing connections and never add one
- Automatic repair no longer installs or downloads anything
- Saving a model changes the model only

---

## [0.13.0] - 2026-12-15

**PR:** #183  

**New features**
- First setup needs no model and no key: your connected AI tool does the thinking
- Browse a team brain: open any of its pages and sessions in full, read-only
- macOS app is signed and notarized
- Release files come with a virus scan report and a build attestation
- Ollama installs by itself on macOS

**Bug fixes**
- Uninstall window shows the product name and no longer cuts off its notes
- Apps & features shows the size and a silent uninstall command, and the new version right after an update
- The Windows install folder is deleted even where a hidden helper cannot start
- Disconnecting an AI tool leaves no empty files and keeps your file endings

**Improvements**
- A release is published only when tests pass on Windows, macOS and Linux
- Tests get more time on slow Windows disks

**Documentation**
- README says no key is needed and lists how the four AI tools differ
- Six illustration styles compared across scenes and themes

---

## [0.9.0] - 2026-12-15

**PR:** #157  

**New features**
- Open the console from the Mac menu bar.

**Improvements**
- Port G now identifies the app, web console and documentation.
- Windows tray icons adapt to light and dark taskbars.
- Mac disk images and app icons share the same artwork.

---

## [0.8.3] - 2026-12-15

**PR:** #150  

**Bug fixes**
- The documentation site (GitHub Pages) builds again: dependencies now install from the public npm registry

---

## [0.8.2] - 2026-12-15

**PR:** #148  

**Bug fixes**
- The documentation site (GitHub Pages) deploys again after the Node setup step failed on the npm cache

---

## [0.8.1] - 2026-12-15

**PR:** #145  

**Bug fixes**
- Numeric settings now keep to their minimum values
- `gbrain-dock --help` lists the `status` command
- The first-run guide says "1 result" instead of "1 results" in English
- The mock first-run guide no longer stops at the Knowledge store step

**Improvements**
- Database URLs and JSON passwords are covered by the log and export masking checks

**Other**
- Contributors can claim an issue by commenting `/assign`
- More unit tests for log rotation and marker blocks, and a rule that keeps Chinese text in the locale files
- The issue helper comment follows the language of the issue

---

## [0.8.0] - 2026-12-14

**PR:** #126  

**New features**
- Server screen to check, control and set up a serving server
- Manage members, team stores and device tokens
- Performance records, warning levels and trend charts
- Choose log retention and what to export
- "Report a problem" button with a prefilled issue

**Bug fixes**
- Database URL and JSON passwords are masked in logs
- `serve --help` shows help instead of starting the server

**Improvements**
- Settings sections in the sidebar
- Unified loading, error and empty cards

---

## [0.7.1] - 2026-12-13

**PR:** #108  

**Bug fixes**
- Access keys are no longer copied into the app's own records
- Backups of AI tool files can be read only by you
- Joining a team without a local store no longer asks for setup

**Improvements**
- Corners and short animations are consistent across screens
- Reduced motion now stops animations too

**Other**
- More reliable automated tests and macOS build checks

---

## [0.7.0] - 2026-12-13

**PR:** #100  

**New features**
- A new look for the whole console, with its own font and menu icons
- A first-run guide: choose to use it alone or join a team store
- Invite teammates with an invite file and join by opening it
- Let your AI tools search a team store as well as your own
- Manage a team server: status, settings and keys (command line and API)
- Turn off internet version checks and install gbrain from a mirror

**Bug fixes**
- Joining a team without a local store now reaches your AI tools
- Settings guidance no longer asks you to edit files by hand
- Guide screens keep steps on one line and hide pasted invites

**Documentation**
- README rewritten in English, Korean and Chinese with new screenshots
- Clearer contributor guide, release steps and starter issues

**Other**
- Tests run reliably when run repeatedly or in parallel

---

## [0.6.0] - 2026-12-13

**PR:** #57  

**New features**
- Connect team brains and search them with yours
- Issue and revoke team keys per project
- New Brains screen with quick brain switch

**Documentation**
- Team brains in the feature list

---

## [0.5.1] - 2026-12-13

**PR:** #48  

**Bug fixes**
- Settings changed while running now apply

**Other**
- Clean install and removal are tested

---

## [0.5.0] - 2026-12-13

**PR:** #44  

**New features**
- Turn off the automatic new-version checks
- Agents can change settings for you

**Bug fixes**
- Summary failures are reported correctly
- No "done" message for stopped or off runs
- Address and path fields are no longer cut off

**Documentation**
- Sample file listing every setting

---

## [0.4.1] - 2026-12-13

**PR:** #41  

**Bug fixes**
- Local models without an API key show as ready
- Session list table is readable again
- macOS disk image can be built again

**Other**
- Tests pass on Windows, macOS and Linux

---

## [0.4.0] - 2026-12-11

**PR:** #32  

**New features**
- Much larger console: backfill, concepts, feedback form, dashboard cards and update banner
- Session summaries, logs view and background maintenance
- Connect Antigravity, plus several profiles for Codex and pi
- macOS gets a manual update link, a safe sign-in start check and Ollama install support
- Project site on GitHub Pages in English, Korean and Chinese

**Bug fixes**
- Automatic update no longer retries every day on macOS
- Sign-in start refuses a temporary app location on macOS

**Improvements**
- One shared layer decides OS-specific names, folders and commands

**Documentation**
- New issue forms, contributing guide, security notes and third-party notices

**Other**
- Project tooling updated to the latest template

---

## [0.2.0] - 2026-12-08

**PR:** #20  

**New features**
- The console, tray and CLI now speak English, Simplified Chinese and Korean
- Pick the language in Settings or during setup
- Use a shared Ollama on another computer for embeddings

**Bug fixes**
- A language change now updates every server-side text at once
- More reliable macOS disk image builds

**Improvements**
- The page respects the reduced-motion system setting

**Documentation**
- Screenshots and a first-run animation in every README
- Guides for adding a language and for a shared Ollama

**Other**
- Build workflows moved to current action versions

---

## [0.1.0] - 2026-12-04

**PR:** #1  

**New features**
- First release: install and run gbrain on one computer
- Connects Claude Code, Codex, Cursor, omp and pi
- Choose OpenAI, Anthropic, Gemini or the claude CLI
- Use an internal OpenAI- or Gemini-compatible LLM
- Connection test and masked API key with reveal
- Proxy, company CA, TLS and mirror settings
- Windows exe and macOS dmg (Apple Silicon and Intel)

**Documentation**
- README in English, Korean and Simplified Chinese
- Guides for providers, closed networks and claude -p

**Other**
- Tests and builds run on Windows, macOS and Linux

---

