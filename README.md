# MinusAT v0.6

ULT freezer sample utility: catalogue, organise and retrieve samples in −80 °C / −20 °C storage, with an explorable 3D freezer room. Designed for ILS1 3rd.

## Run

Double-click `start.bat` on the lab PC and keep the window open. It prints the addresses to use:

| Use | Address |
|---|---|
| On the lab PC | `http://localhost:8080` |
| Other computers / phones on the lab network | `http://<lab-pc-ip>:8080` |
| Phones that need the live camera (QR scanning) | `https://<lab-pc-ip>:8443` – accept the self-signed certificate warning once |

Browsers only allow live camera access over HTTPS. Over plain HTTP, "take photo" and "scan from photo" still work through the phone's camera app.

A portable Node.js is bundled in `runtime\node`, so nothing needs installing. If Windows Firewall asks, allow access on private networks so other devices can connect.

## First run

1. Open the address; create the first admin account.
2. The admin tutorial runs, then offers an **example freezer room** (Eppendorf F740, Haier TwinCool, Innova U535, a −20 freezer, sample racks/boxes/bags) or an **empty room**.
3. Other people use "Request an account"; an admin approves them under **Admin → Users**.

The tutorial can be replayed any time from the user menu.

## What it does

- **3D room** – admin draws the floor plan (walls, doors, windows) and places freezers; everyone can explore it, open a freezer, and drill down to rack → drawer → box → vial.
- **Freezers** – presets for Eppendorf F740, Haier TwinCool, Innova U535, generic 3-tier / 7-tier ULT and −20; dimensions, tiers and rack places are editable.
- **Racks and boxes** – coloured racks with drawers; 81-place and 100-place cryoboxes, 25-, 50- and 100-place slide boxes, and loose-sample boxes.
- **Bags** – drag a bag onto any shelf with a free rack place, or onto a side table.
- **Samples** – ID, name, type, full location, owner, research group, date stored, last accessed, expiry, volume, freeze–thaw count, notes, admin-defined custom fields, photos.
- **Check-out / check-in**, expiry and low-volume **alerts**, **audit log**.
- **QR labels** – print for freezers, boxes, bags and samples; scan with a phone.
- **CSV / Excel** import and export.
- **Roles** – admins manage everything; standard users see everything and edit samples of their own research group.
- Light and dark themes; desktop and mobile layouts.

### New in v0.2

- **Camera** – left-drag / one finger rotates, middle- or right-drag / two fingers pans, wheel / pinch zooms.
- **Walls** button – walls and doors solid, translucent or hidden (remembered per browser).
- **Exit freezer** – a freezer stays open until you press *Exit freezer*; clicking elsewhere no longer leaves it.
- **Lock view / Drag & drop** – locks the camera so boxes can be dragged between drawers (in 3D or in the side panel). On a box page the same toggle lets you drag vials between positions. Each move asks for confirmation; tick *Don't ask again until I exit this freezer* to skip it.
- **Move** (⇄) – reassign a shelf, rack, drawer, box or sample to a new freezer / shelf / rack / drawer / box.
- **Duplicate** (⧉) – copy a shelf, rack, drawer, box or sample; copied sample IDs get a number in brackets: `ID (1)`, `ID (2)` …

### New in v0.3

- **Side table** – in a freezer's *Edit* form or the floor plan, put a table on the left or right of a freezer. Boxes and bags can be parked on it (drag & drop in 3D or the side panel, or with *Move*) before going to their new place. Samples keep their box; their location reads *Table next to …*.
- **Slide boxes** – 25-place, 50-place and 100-place slide boxes (the 100-place box has two banks, 1–50 and 51–100).
- **Door hinge** – swap the hinge side per freezer (*Edit* form or *Swap hinge* in the floor plan). An opened door turns translucent so it never hides the shelves.
- **Box view** – a box opens fully in view, seen from above at a slight (80°) tilt.
- **Drawers** – any number of drawers can be pulled out at once; click a drawer to open it and again to close it.
- The database upgrades itself on first start; a copy of the old one is kept as `data\minusat-before-v0.3.db`.

### New in v0.4

- **Portrait slide boxes** - slides are numbered down the box: position 1 is top left, then 2, 3 ... below it. The 100-place box has two columns (1-50 on the left, 51-100 on the right); the 25- and 50-place boxes have one.
- **200-place slide box removed** - on the first start, any existing 200-place boxes and the samples in them are deleted. A copy of the database from just before is kept as `data\minusat-before-v0.4.db`.
- **Vial box view** - a cryobox opens almost top-down and fills the view, with row letters down the left and column numbers along the front edge. The angles are `VIAL_TILT` / `VIAL_TURN` at the top of `public/js/box3d.js`.
- **Edit in place** - select a position and change the sample ID, name, type, date stored and notes directly in the right-hand panel. A field saves when you press Enter or leave it.

### New in v0.5

- **Bags next to racks** - a bag can go on any shelf that still has a free rack place, not only on rack-free shelves. A shelf holding bags keeps one place free for them.
- **Drag bags anywhere free** - drag a bag (side panel at any time, 3D view with *Lock view* on) onto free shelf space, the loose-bag area or a side table.
- **Drawers open by themselves** - while dragging a box, hold it over a drawer and the drawer opens so the box can be dropped into a place; it closes again when the box moves away.
- Fixed *Cannot access 'DROPS' before initialization* when re-opening the freezer room.

### New in v0.6

- **Who and when** - the Samples list shows *Last accessed* and *Last modified* with the user who did it (also in the sample details and the CSV/Excel export).
- **Sortable columns** - click any column heading in a sample list to sort A-Z or oldest first; click again to reverse.
- **Clear filters** - one button resets the search and the research group, freezer, sample type and status filters.
- **Notice boards** - an admin places a board on a wall in the floor plan editor (*Notice board* tool) and sets its width, height and height above the floor. Everyone can click a board in the 3D room to read notes and pin their own; the user name and date are added automatically. Authors and admins can delete notes. The *Notices* button shows the boards, makes them translucent or hides them.
- **Group logos** - research groups get a logo: 34 colours and shades (or any custom colour), 8 patterns and an optional emoji.
- **One-click update** - `online\update.bat` downloads the newest version from GitHub and keeps the data.

## Updating

Close MinusAT, double-click `online\update.bat`, then start MinusAT again. Only the program files are replaced; `data\`, `runtime\` and `online\state\` stay as they are, and a copy of the database is put in `online\state\before-update-...` first. The database is upgraded automatically on the next start.

## Online access (optional)

To reach MinusAT from any phone or computer without installing anything, run it on a PC that stays on and double-click `online\setup-online.bat` once. It:

1. downloads Cloudflare's tunnel program into `runtime\cloudflared`,
2. asks for a GitHub token that may write only to the `e-yut.github.io` repository (Contents: read and write),
3. adds a Windows task that starts MinusAT and the tunnel whenever the PC starts.

Share only **https://e-yut.github.io/minusat/**. The tunnel address behind it changes after each restart; the link catches up within a few minutes and people sign in again. `online\remove-online.bat` undoes all of this. The log is `online\state\online.log`.

**Without administrator rights:** use `online\setup-online-noadmin.bat` instead. MinusAT then runs in a minimised "MinusAT online" window rather than as a start-with-Windows task: closing that window takes it offline, and after a restart someone has to sign in to Windows (it starts by itself at sign-in if you answered yes during setup; otherwise double-click `online\start-online.bat`).

MinusAT is then reachable from the internet and protected only by its sign-in, and the free tunnel has no uptime guarantee.

## Backups

**Admin → Backup** exports a single `.matbak` file (AES-256-GCM, key derived from the passphrase you type). Importing a backup replaces all data, including accounts. There is no way to recover a forgotten passphrase.

## Data and settings

Everything is stored in the `data\` folder (SQLite database, photos, HTTPS certificate). Optional environment variables:

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | HTTP port |
| `HTTPS_PORT` | `8443` | HTTPS port |
| `MINUSAT_NO_HTTPS` | unset | set to `1` to disable HTTPS |
| `MINUSAT_DATA` | `data` | data folder |
