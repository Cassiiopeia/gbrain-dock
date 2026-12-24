# A brain on a PostgreSQL server

gbrain lets **one computer write** into a brain: the one whose brain folder (`~/.gbrain`) holds the
writer identity. Every other computer that connects to the same database can read and search at once;
what it saves waits until the writing computer is on. GBrain-Dock shows this on the dashboard and on
the database card, with the number of saves that wait.

## What this means for removing GBrain-Dock

The database on the server stays, but removing the data deletes `~/.gbrain`, and with it the right to
write. The backup made before the removal (`~/gbrain-dock-uninstall-backup-<time>/brain`) holds it.

A reinstall that keeps `~/.gbrain` needs nothing: the same computer keeps writing.

## Writing again after the folder was deleted

Checked with gbrain 0.60.739.

1. Quit GBrain-Dock.
2. If a new `~/.gbrain` exists, move it aside. Copy the `brain` folder of the backup to `~/.gbrain`
   (the same path as before).
3. Run `gbrain-dock exec -- gbrain sources writer status default --json` and note `admin_state`.
4. Confirm the copied folder, first half (note `owner_epoch` and `manifest.digest` in the answer):

   ```sh
   gbrain-dock exec -- gbrain sources writer transfer prepare default --self-transfer \
     --confirm-relocated-root --admin-intent writer_transfer_prepare --expected-state <admin_state> --json
   ```

5. Read `admin_state` again (step 3), then the second half. `<checkout>` is the folder
   `~/.gbrain/content/<brain id>/default`, written as a full path:

   ```sh
   gbrain-dock exec -- gbrain sources writer transfer accept default --path <checkout> \
     --expected-epoch <owner_epoch> --manifest <digest> --self-transfer --confirm-relocated-root \
     --admin-intent writer_transfer_accept --expected-state <admin_state> --json
   ```

Copying the folder back is not enough on its own: gbrain sees a different folder at the old path and
refuses with `recovery_required` until steps 4 and 5 confirm it.

Saves tried between the removal and step 5 are recorded as failed; save those again.

## When the writing computer is gone

If `~/.gbrain` of the writing computer is lost (no backup, broken disk), gbrain has no command that
hands writing to another computer. Reading and searching keep working.
