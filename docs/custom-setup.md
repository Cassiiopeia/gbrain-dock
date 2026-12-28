# Custom setup

Custom setup is optional: without it the app works exactly the same. It pre-fills or fixes settings on one computer or many (at home, in a lab, a class, a team or a company) with a file on the machine, environment variables, or both. A silent install can set a computer up without any questions.

## The custom setup file

| System | Path |
|---|---|
| Windows | `%ProgramData%\gbrain-dock\custom-setup.json` |
| macOS | `/Library/Application Support/gbrain-dock/custom-setup.json` |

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

`settings` takes the same keys and values as `gbrain-dock config --set` (the full list with defaults is in [`config.sample.json`](https://github.com/Cassiiopeia/gbrain-dock/blob/main/config.sample.json)). A ready example is in [`examples/presets/custom-setup.json`](https://github.com/Cassiiopeia/gbrain-dock/blob/main/examples/presets/custom-setup.json). Keys under `locked` must also appear in `settings`; a section name such as `network` locks every value given under it.

### Who may write the file

The file is used only when ordinary users cannot change it. Otherwise all of it is ignored and `doctor` says why.

- **macOS**: the file and its folder are owned by `root` and not writable by group or others.

  ```bash
  sudo mkdir -p "/Library/Application Support/gbrain-dock"
  sudo cp custom-setup.json "/Library/Application Support/gbrain-dock/custom-setup.json"
  sudo chown -R root:wheel "/Library/Application Support/gbrain-dock"
  sudo chmod 755 "/Library/Application Support/gbrain-dock"
  sudo chmod 644 "/Library/Application Support/gbrain-dock/custom-setup.json"
  ```

- **Windows**: the file and its folder must name only SYSTEM and the local Administrators group as owner and writers; a single administrator account or a domain group there makes the file untrusted. Create both from an elevated (Administrator) prompt or deployment step.

A lock stops changes in the app and in the `gbrain-dock` command. It is a convenience, not a security boundary: a person with their own account can still edit their own files or run another program.

On Windows, these commands (elevated Command Prompt) give a folder and file that pass the check:

```bat
mkdir "%ProgramData%\gbrain-dock"
icacls "%ProgramData%\gbrain-dock" /inheritance:r /grant:r *S-1-5-18:(OI)(CI)F *S-1-5-32-544:(OI)(CI)F *S-1-5-32-545:(OI)(CI)RX
copy custom-setup.json "%ProgramData%\gbrain-dock\custom-setup.json"
icacls "%ProgramData%\gbrain-dock" /setowner *S-1-5-32-544 /T
```

If the check itself cannot run (for example PowerShell does not answer just after start-up), the file is not used, `doctor` shows `unchecked_file`, and it is checked again after 30 seconds.

## Which value wins

From strongest to weakest:

1. a locked value in the custom setup file
2. an environment variable
3. the computer's own `config.json` (what the person changed)
4. an unlocked value in the custom setup file
5. the built-in default

An unlocked value is a starting value: it applies while the computer's `config.json` has no value of its own. A computer that was used before the file arrived usually has one, so **lock a value that must apply everywhere**.

Custom setup values are never copied into `config.json`. Removing the file or the variable removes them.

## Environment variables

`GBRAIN_DOCK_SET_<key>`, with `__` for the dot: `GBRAIN_DOCK_SET_network__proxy=http://proxy.example.internal:8080` sets `network.proxy`. Upper and lower case do not matter. A value set this way cannot be changed on screen.

**Prefer the file.** An app opened from the desktop, the Dock or the Start menu does not see variables set in a terminal.

- **Windows**: set a system variable (`setx /M GBRAIN_DOCK_SET_network__proxy http://proxy.example.internal:8080` in an elevated prompt, or System properties → Environment variables). Apps see it after the next sign-in.
- **macOS**: `launchctl setenv GBRAIN_DOCK_SET_network__proxy http://proxy.example.internal:8080` reaches apps opened afterwards, until the computer restarts. To keep it, run that command from a LaunchAgent at sign-in.

## Settings that cannot be given

`paths.gbrainHome` is one person's folder: a machine file would give every user of the computer the same brain. It is left out from both sources, and `doctor` shows `per_user_setting`.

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

## Installing on many Windows computers

Each release has `GBrain-Dock-X.Y.Z-windows-x64.msi` for tools such as Intune, SCCM or Group Policy. It installs the program for everyone on the computer (Program Files and one Start menu entry) and may run as SYSTEM:

```bat
msiexec /i GBrain-Dock-X.Y.Z-windows-x64.msi /qn /norestart
```

| What | Command |
|---|---|
| Upgrade | the same command with the newer msi. An older one is refused (exit code 1603) |
| Remove | `msiexec /x GBrain-Dock-X.Y.Z-windows-x64.msi /qn /norestart` |

- The msi makes nothing for a person. Either let people start GBrain-Dock from the Start menu, or run the [silent install](#silent-install) **as that person**: `"%ProgramFiles%\GBrain-Dock\gbrain-dock.exe" setup --apply --silent`.
- At the first start each person gets a copy of their own (`%LOCALAPPDATA%\gbrain-dock`). It updates itself; set `update.check` to `false` in the custom setup file and lock it if only your tool should bring new versions. After an upgrade of the msi, the copy is replaced the next time that person starts GBrain-Dock from the Start menu.
- Removing the msi removes the program for everyone, not the copies, brains and keys of the people who used it. They remove those under **Settings → Apps**.
- The msi is not code-signed. If your tool needs a signed package, sign it with your own certificate.

## Checking a computer

`gbrain-dock doctor` has an **custom setup** line: every value, where it comes from, whether it is locked, and what was ignored and why. The Settings screen lists the fixed values under **Custom setup** and shows their fields as read-only. `gbrain-dock config --set` on a fixed key answers `setting_locked`.

A broken file or an unknown key does not stop the app.
