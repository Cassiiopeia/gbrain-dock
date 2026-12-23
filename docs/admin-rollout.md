# Settings for many computers

An administrator can give every computer the same settings without anyone opening the app: a file on the machine, environment variables, or both. A silent install sets up a computer from a software distribution tool.

## The administrator file

| System | Path |
|---|---|
| Windows | `%ProgramData%\gbrain-dock\admin.json` |
| macOS | `/Library/Application Support/gbrain-dock/admin.json` |

```json
{
  "version": 1,
  "settings": {
    "network": { "proxy": "http://proxy.example.internal:8080" },
    "update": { "check": false }
  },
  "locked": ["network.proxy", "update.check"]
}
```

`settings` takes the same keys and values as `gbrain-dock config --set` (the full list with defaults is in [`config.sample.json`](https://github.com/Cassiiopeia/gbrain-dock/blob/main/config.sample.json)). A ready example is in [`examples/presets/admin.json`](https://github.com/Cassiiopeia/gbrain-dock/blob/main/examples/presets/admin.json). Keys under `locked` must also appear in `settings`; a section name such as `network` locks every value given under it.

### Who may write the file

The file is used only when ordinary users cannot change it. Otherwise all of it is ignored and `doctor` says why.

- **macOS**: the file and its folder are owned by `root` and not writable by group or others.

  ```bash
  sudo mkdir -p "/Library/Application Support/gbrain-dock"
  sudo cp admin.json "/Library/Application Support/gbrain-dock/admin.json"
  sudo chown -R root:wheel "/Library/Application Support/gbrain-dock"
  sudo chmod 755 "/Library/Application Support/gbrain-dock"
  sudo chmod 644 "/Library/Application Support/gbrain-dock/admin.json"
  ```

- **Windows**: the file and its folder are owned by Administrators or SYSTEM, only they can write the file, and only they can delete or replace it. Create both from an elevated (administrator) deployment step.

A lock stops changes in the app and in the `gbrain-dock` command. It is a company setting, not a security boundary: a person with their own account can still edit their own files or run another program.

## Which value wins

From strongest to weakest:

1. a locked value in the administrator file
2. an environment variable
3. the computer's own `config.json` (what the person changed)
4. an unlocked value in the administrator file
5. the built-in default

An unlocked value is a starting value: it applies while the computer's `config.json` has no value of its own. A computer that was used before the file arrived usually has one, so **lock a value that must apply everywhere**.

The administrator's values are never copied into `config.json`. Removing the file or the variable removes them.

## Environment variables

`GBRAIN_DOCK_SET_<key>`, with `__` for the dot: `GBRAIN_DOCK_SET_network__proxy=http://proxy.example.internal:8080` sets `network.proxy`. Upper and lower case do not matter. A value set this way cannot be changed on screen.

**For a rollout, prefer the file.** An app opened from the desktop, the Dock or the Start menu does not see variables set in a terminal.

- **Windows**: set a system variable (`setx /M GBRAIN_DOCK_SET_network__proxy http://proxy.example.internal:8080` in an elevated prompt, or System properties → Environment variables). Apps see it after the next sign-in.
- **macOS**: `launchctl setenv GBRAIN_DOCK_SET_network__proxy http://proxy.example.internal:8080` reaches apps opened afterwards, until the computer restarts. To keep it, run that command from a LaunchAgent at sign-in.

## Keys and passwords

Neither the file nor the variables take API keys, tokens or passwords, including a proxy address with a user name and password in it. Such a value is left out, and `doctor` and the Settings screen name the key without the value. Store keys per user with `gbrain-dock secret set`.

## Silent install

Run as the person who will use the computer (not as SYSTEM or `root`): settings, the brain and keys belong to that account.

```bash
gbrain-dock setup --apply --silent
```

On Windows the program is `gbrain-dock.exe`; on macOS it is `/Applications/GBrain-Dock.app/Contents/MacOS/gbrain-dock`. `--silent` installs what is missing (bun, gbrain, Ollama, the embedding model), asks nothing and prints one JSON result.

| Exit code | `code` | Meaning |
|---|---|---|
| 0 | `applied`, `up_to_date` | Done. Steps marked `manual` (for example the LLM key) are left to the person |
| not 0 | `silent_install_failed` | A step failed; `error.message` names it |
| not 0 | `existing_gbrain` | The computer already has a gbrain that GBrain-Dock did not install. Nothing is changed; the person decides in the app |

## Checking a computer

`gbrain-dock doctor` has an **administrator settings** line: every value, where it comes from, whether it is locked, and what was ignored and why. The Settings screen lists the fixed values under **Set by your administrator** and shows their fields as read-only. `gbrain-dock config --set` on a fixed key answers `setting_locked`.

A broken file or an unknown key does not stop the app.
