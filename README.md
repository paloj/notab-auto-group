# NOTAB Auto Group

A Chrome/Brave extension that moves ungrouped, unpinned tabs into a configurable tab group in each normal browser window.

## Install and configure

Clone this repository, enable Developer mode on your browser's Extensions page, and choose **Load unpacked** with this folder. Click the extension's toolbar icon to change the group name and color.

## Update from GitHub (Windows)

The settings panel checks the `main` branch's manifest when opened. It displays **Update available** when GitHub has a higher version, and provides a manual check button. A failed check is shown as an error, not as confirmation that you are up to date. Checking sends a request to raw.githubusercontent.com; no tab information is sent.

In PowerShell, from your cloned extension folder:

```powershell
.\update.ps1 -CheckOnly
.\update.ps1
```

Git for Windows is required. If PowerShell blocks the script under your execution policy, review the script and, if permitted on your computer, run it for this invocation with:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\update.ps1
```

The script fetches `main` from `https://github.com/paloj/notab-auto-group.git`, checks the manifest, and fast-forwards the current checkout. It refuses local changes, untracked files, branches other than `main`, local commits absent from GitHub, and version downgrades. It does not force-reset, discard changes, or run downloaded scripts. `-CheckOnly` fetches Git data but does not update working files.

After updating, open `chrome://extensions` or `brave://extensions` and click **Reload** on NOTAB Auto Group. Keep the same extension folder and do not uninstall the extension; its saved name and color remain in browser storage.

This updater requires a Git clone, not a downloaded ZIP. The settings panel cannot launch PowerShell or replace extension files itself.

## Publishing updates

Commit and push the changes to `main`, including an increased `version` in `manifest.json`. No GitHub Release is required. The panel compares versions, not commit dates; same-version changes will not display an update indicator, although the script can fetch them. The repository must be publicly readable for the settings check to work without authentication.

The initial updater/settings changes must be pushed to GitHub and the extension reloaded before other installations can use them.

## Tests

```powershell
node --test background.test.cjs updates.test.cjs
.\update.test.ps1
```

The updater tests mock Git and do not fetch or change repository history.
