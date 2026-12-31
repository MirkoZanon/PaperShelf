# PaperShelf

A personal, private library for scientific papers. Paste a DOI, a link or a title and PaperShelf
fills in the details, finds legal free PDFs (or helps you get them through your university), lets you
read and highlight them, organise them with labels, see how they cite each other, discover related
papers, build researcher profiles, and export reference lists in the main journal styles or to Zotero.

It runs **on your own computer** (Mac or Windows). The browser is only its window: your library is
not online, works offline, and has no size limit.

**⬇ Download:** [latest version](../../releases/latest) → under *Assets* click
**`PaperShelf-app-<version>.zip`**. Free and open source ([MIT licence](LICENSE)).

> **Help is built in.** Click **?** at the top of the app: the guide opens on the tool you are looking at.
> Setting up and sharing have their own short pages, and *System check* says what needs attention.

---

## Contents

**Set up:** [1 Install](#1-install) · [2 Start, stop, first steps](#2-start-stop-first-steps) ·
[3 Several computers, or other people](#3-several-computers-or-other-people-github)

**Use:** [4 What you can do](#4-what-you-can-do) · [5 Where your data is](#5-where-your-data-is) ·
[6 Optional settings](#6-optional-settings) · [7 Updating the app](#7-updating-the-app) ·
[8 Privacy & legal](#8-privacy--legal) · [9 Troubleshooting](#9-troubleshooting)

**Project:** [10 For developers](#10-for-developers) ·
[11 Publishing new versions](#11-publishing-new-versions-maintainers) · [12 Licence](#12-licence)

---

## 1. Install

You need **Python 3.10 or newer**. Everything else is installed automatically the first time.

### Mac

1. **Python** – open the Terminal app and type `python3 --version`. If you see `Python 3.10` or
   higher you're done; otherwise install it from <https://www.python.org/downloads/>.
2. **Download** `PaperShelf-app-<version>.zip` from the [Releases page](../../releases/latest) and
   **unzip** it somewhere permanent, e.g. your **Documents** folder, so you get
   `Documents/PaperShelf-app`.
3. **Double-click `start.command`.** The first time macOS may say it "can't be opened because it is
   from an unidentified developer": right-click the file → **Open** → **Open** (only needed once).
4. The first start takes about a minute (it installs what it needs). Then your browser opens on
   **http://127.0.0.1:5055**.

### Windows

1. **Python** – install it from <https://www.python.org/downloads/>. During installation tick
   **"Add python.exe to PATH"**.
2. **Download** `PaperShelf-app-<version>.zip` from the [Releases page](../../releases/latest) and
   **unzip** it somewhere permanent, e.g. `Documents\PaperShelf-app`.
3. **Double-click `start.bat`.** If Windows SmartScreen warns you, click *More info* → *Run anyway*.
4. The first start takes about a minute; then your browser opens on **http://127.0.0.1:5055**.

> ⚠️ Don't put the app folder inside your library folder `~/PaperShelf` (see section 5).

**With git (optional):** `git clone https://github.com/MirkoZanon/PaperShelf.git PaperShelf-app` – note
the folder name `PaperShelf-app`, so it doesn't collide with the library folder `~/PaperShelf`. A git
copy updates itself with `git pull` at every start.

---

## 2. Start, stop, first steps

- **First start**: double-click `start.command` (Mac) / `start.bat` (Windows). It sets things up and
  opens PaperShelf. A small Terminal / command window stays open; closing it stops PaperShelf.
- **Install it as an app** (recommended): ⚙︎ Settings → General → **⬇ Install PaperShelf as an app**
  (Chrome, Edge or Brave). PaperShelf gets its own icon in the Dock / taskbar: a dot while it is open,
  clicking it brings back the open window, right-click → *Quit* closes it. Keep it in the Dock (Mac:
  right-click → Options → Keep in Dock) or pin it to the taskbar (Windows). If PaperShelf isn't running
  when you open the app, it shows a **Start PaperShelf** button.
- **Start in the background when you log in** (optional, same place): the app is then always ready,
  and groups and sync keep up to date.
- **Or a simple icon**: ⚙︎ Settings → General → **🖥 Create PaperShelf icon** (Applications + Desktop
  on Mac, Desktop + Start menu on Windows); it starts PaperShelf and opens its window.
- **Stop**: ⚙︎ Settings → **⏻ Quit** (or close the Terminal window if you used `start.command`).
- If no window opens, go to **http://127.0.0.1:5055** in any browser.

**First five minutes**

1. Paste a DOI or a link to an article in the box at the top → `Enter` – or type a few words of the
   title (or authors and year) and pick the paper from the list of matches that appears.
2. Create a label with **＋** next to *Labels → Personal* and drag papers onto it (labels work like tags).
3. Open a paper → **⬇ Find & download PDF**, or **🔐 Open article & log in with my university**.
4. **📖 Read & highlight** the PDF.
5. **⤓ Export references** in your journal's style, or as RIS for Zotero.

Everything is saved immediately: closing the window, the browser or the computer loses nothing.

---

## 3. Several computers, or other people (GitHub)

Skip this if you use PaperShelf alone on one computer. Otherwise connect a free GitHub account:
PaperShelf keeps things in **your own** account. Three separate steps; do only what you need. The same guide
is in the app: **? → Connect GitHub**, **Sync my computers**, **Share with others**.

### Connect GitHub (once on each computer, about 3 minutes)

1. Create a free account on <https://github.com/signup>, if you don't have one.
2. In PaperShelf click the **person icon** at the top right. If it asks for a **Client ID**, click **Open
   GitHub** (a form opens, already filled in), tick **Enable Device Flow**, click **Register application**,
   copy the **Client ID** and paste it in PaperShelf.
3. Click **Sign in with GitHub**, type the short code on the page that opens, then **Continue** → **Authorize**.

On a second computer use the same Client ID: GitHub → *Settings → Developer settings → OAuth Apps → PaperShelf*.
Prefer a token that opens one repository only? See **? → Connect GitHub → Use a token instead**.

### Sync your computers

1. Install **Git**, once. Mac: Terminal → `xcode-select --install`. Windows:
   <https://git-scm.com/download/win> with the default options, then restart PaperShelf.
2. Connect GitHub with the **same account** on every computer.
3. Press **⟳** (top right). From then on it happens by itself.

Papers, labels, notes, highlights, profiles and CVs travel through a **private** repository that PaperShelf creates.
Settings and keys don't. PDFs only if you tick *Also sync PDF files* (best under ~1 GB; no file over 100 MB). If
two computers changed the same paper, the latest change wins.

| Message | What to do |
|---|---|
| Git is not installed | Step 1, then ⟳ again. |
| GitHub refused access | Person icon → *Sign out*, then sign in again (with a token: make a new one). |
| Repository not found | Copy its address again in ⚙︎ Settings → *My computers*. |
| ⟳ is red | Hold the mouse on it to read why, or run ? → *System check*. |

### Share with others

| I want to… | Do this |
|---|---|
| write a document with someone | open it → **Share** → **Share with someone** |
| share papers, documents and plans with a team | Library → **Groups ＋** → **Create a group** → **Invite someone** |
| let someone only read | the same, with **Only read** (they don't need GitHub: send them the code) |

Type their **GitHub username**: the invitation appears in their PaperShelf, and they click **Accept**. If they don't use
PaperShelf yet, you get a message with a code to send them. Private notes, highlights and the rest of your library are never shared.

---

## 4. What you can do

How each tool works is explained in the app, page by page: click **?**, and the guide opens on what you are looking at.

**Library**

- **Add papers** from a DOI, a link, a title, a whole reference, PDF files, or a button in your browser. Details and abstract are filled in.
- **Organise** with labels, keywords, reading status and a reading list you order by hand. Search also inside the PDFs.
- **Get PDFs** from legal free sources, or through the login of your university.
- **Read** in the app: highlights in five colors, notes, and the page where you stopped.
- **Notes and review tables**: private, or public in a group. One row for each paper, with your own columns.
- **Map and Discover**: how your papers cite each other, which ones you are missing, and search by meaning.
- **Warnings**: retracted papers, corrections, preprints that are now published, incomplete references.
- **Export** in the main journal styles, or as RIS (Zotero, EndNote, Mendeley), BibTeX, CSL-JSON, CSV.

**Write**

- **Documents** with formatting, tables, pictures, diagrams, formulas, captions, contents, tabs, page and line numbers, saved as PDF or Word.
- **Citations** from your library while you write, with a bibliography that writes itself.
- **Together**: many people at once, comments, suggestions to accept or reject, tasks, versions.
- **Manuscripts** prepared for a journal: sections, length limits, title page.
- **Grant proposals** in the funder's template (MSCA, ERC, Horizon Europe, NSF, NIH), with pages against the limits.

**Lab and people**

- **Lab** of a group: ideas and discussion, plans, a task board, a shared calendar with reminders.
- **Researchers**: publications, roles, citations, h-index and journal quartiles, from ORCID, OpenAlex and SCImago.
- **Your CV**, built from your profile or imported (PDF, Word, LaTeX, Europass), in several styles, with proposed updates.

---

## 5. Where your data is

| | Location | Contents |
|---|---|---|
| **The app** | the folder you unzipped, e.g. `Documents/PaperShelf-app` | program files only |
| **Your library** | `~/PaperShelf` (Mac: `/Users/you/PaperShelf`, Windows: `C:\Users\you\PaperShelf`) | `library.db` (papers, labels, notes, highlights, profiles, settings), `PDFs/` |

- Replacing or updating the app never touches your library.
- **Back up** the library folder (Time Machine on Mac, File History on Windows). GitHub sync is also
  a copy of it.
- The PDF folder can be changed in ⚙︎ Settings.
- Advanced: start with `PAPERSHELF_HOME=/other/folder` to keep the library elsewhere.

---

## 6. Optional settings

All in ⚙︎ Settings (tabs *General*, *PDFs & sources*, *My computers*, *Groups*),
stored only on this computer. PaperShelf works without them.

| Setting | What for | Where to get it |
|---|---|---|
| E-mail for Unpaywall | more free PDFs (Unpaywall requires an e-mail; sent only to Unpaywall) | any address |
| OpenAlex key | 10× more daily lookups for map, suggestions, profiles | free account on openalex.org → settings/api |
| CORE key | free copies from university repositories | core.ac.uk/services/api |
| Library access address | 🏛 button opening articles through your library | your library website ("off-campus access", "EZproxy") |
| GitHub account | *My computers* (sync) and *Groups* | section 3 |

---

## 7. Updating the app

**Automatic (default).** Every time PaperShelf starts it checks the
[project page](https://github.com/MirkoZanon/PaperShelf) for a newer release. If there is one, it is
installed before the app opens (a few seconds) and a line next to the name of PaperShelf links to what's new. You can turn this off
in ⚙︎ Settings → *General*.

**With the button.** If automatic installation is off, or a version comes out while PaperShelf is
open, a **⬆ Update** button appears at the top right (or *Check for updates* at the bottom of Home and in
⚙︎ Settings → *General*). One click does it all: PaperShelf downloads the new version from this GitHub
repository, keeps a backup of the current app in `~/PaperShelf/backups`, replaces only the app files, installs
new libraries if needed, restarts and comes back to where you were. A bar next to its name shows the progress.
Documents are saved first; if a window is open or a comment is not sent yet, the restart waits for you.
Your library is never touched.

- The check is an anonymous request to GitHub at start-up and twice a day (nothing about you or your
  library is sent). Check and automatic installation can be turned off in the Updates window.
- **No internet / GitHub blocked:** download the zip from the Releases page and use *Install from a zip
  file…* in the Updates window.
- **Going back:** close PaperShelf, unzip the backup from `~/PaperShelf/backups` and start that copy.
- **By hand:** close PaperShelf → replace the app folder (the one with `app.py`, **not**
  `~/PaperShelf`) with the new one → start it.
- **Git copies** update with `git pull` (automatically at every start, and from the Update button).

---

## 8. Privacy & legal

- PaperShelf answers only to this computer; requests from other websites or computers are refused.
- Library, private notes, highlights, profiles and settings are stored only in your library folder (and
  your own private GitHub repository if you turn on sync). Public notes go only to the people in the
  group they are written in, with the display name you choose.
- Online services receive only what a lookup needs (a DOI, a title, a name or ORCID iD you search, the
  topics you choose to watch). Reading position, reading time and statistics never leave your computer.
  Your e-mail is never sent anywhere except to Unpaywall, if you enter it. E-mail search of
  researchers is disabled.
- University logins happen on your university's / the publisher's page; PaperShelf never sees or
  stores credentials.
- Only official interfaces (Crossref, OpenAlex, ORCID, arXiv, PubMed, Wikidata, Semantic Scholar, CORE,
  Unpaywall, Europe PMC, SCImago tables) and legal open-access sources are used. Google Scholar is never
  queried automatically – only the public page you choose to import. No "shadow libraries".
- Subscription PDFs are for personal use: keep a synced repository private and don't share them.
- Groups contain only bibliographic details (title, authors, year, journal, DOI) and public notes, and
  live in secret gists on the editors' GitHub accounts: anyone with a group's code can read it, so send
  the code only to the people you invite. With **encryption** on (Settings → Groups) they are encrypted before they leave your computer
  (XChaCha20-Poly1305, `vault.py`): GitHub sees who takes part and when. The key travels in the invitation or at the end of the
  code. CVs and researcher profiles in the library repository are encrypted too; papers, private notes and PDFs there are not. The key that opens everything
  on a new computer is kept in a private repository of the person (`papershelf-keys`), so GitHub technically could read the files; who keeps the
  recovery code themselves instead (the choice of 4.47, or a token without access to repositories) is the only one who has it. Not covered: who gets into the GitHub account of a member could add a computer to it, somebody who
  has left a group keeps the key they had, and what was on GitHub before stays in its history. PaperShelf only reads the gists of the editors of the groups
  you joined, and of the readers who show that they are online: a second small gist (“PaperShelf online”) says
  whether PaperShelf is on your screen, which shared document you have open and what you wrote in the last moments. You can
  turn it off in Settings → Groups.
- While you have a shared document open, PaperShelf connects directly to the others who have it open, so they could see your internet
  address (IP), as in a video call. The addresses are exchanged encrypted, each readable only by the person it is for. To find its own public
  address your browser asks a STUN server of Google or Cloudflare, which sees that address and nothing of your documents. The setting above turns this off too.
- Invitations by e-mail open in your own e-mail app; PaperShelf sends no e-mails and stores no addresses.
- Invitations by GitHub username go through a small **public** gist per person (“PaperShelf mailbox”): everybody can see that
  the person uses PaperShelf and who invited them, while the title and the code are encrypted for their computers. You can
  turn it off in Settings → Groups, which deletes it.
- Researcher profiles hold public professional data, kept locally; ask before publishing someone
  else's publication page.

---

## 9. Troubleshooting

Run **? → System check** in the app first: it shows what works and how to fix what doesn't.

| Problem | Solution |
|---|---|
| Mac: `start.command` "can't be opened" | Right-click → Open → Open (once). |
| "Python 3 is not installed" | Install from python.org (Windows: tick "Add python.exe to PATH"). |
| Page says PaperShelf is not running | The Terminal window was closed: start it again, reload the page. |
| Port already in use | PaperShelf is already running – the launcher just opens it. Or `python app.py --port 5060`. |
| No free PDF | Use 🔐 *Open article & log in with my university*, or 📎 *Attach PDF*. |
| Downloaded PDF not attached | Mac: allow Terminal to access *Downloads* (System Settings → Privacy & Security → Files and Folders). Check the Downloads folder in Settings. PDFs without a DOI inside are attached after you confirm the paper. |
| Wrong title / authors | Edit the fields, or ↻ *Update metadata* with the DOI. |
| "OpenAlex's free daily allowance is used up" | Add a free OpenAlex key, or try tomorrow. |
| Sync errors | Section 3, *Sync your computers*. |
| Uninstall | Delete the app folder; delete `~/PaperShelf` only if you no longer want your library. |

---

## 10. For developers

```
pip install -r requirements.txt
python app.py [--port 5055] [--no-browser]
```

```
app.py            web server (Flask), database (SQLite), API
metadata.py       links/DOIs/titles → paper details (Crossref, OpenAlex, arXiv, PubMed, page meta tags)
pdffinder.py      legal open-access PDF search and download
abstracts.py      finds missing abstracts (public databases, publisher page, saved PDF)
citations.py      citation styles and exports (txt, rtf, html, BibTeX, RIS, CSL-JSON, CSV)
sync.py           GitHub sync (plain-text library in a git repository, last-edit-wins merge)
people.py         researcher profiles (ORCID, OpenAlex, Wikidata, PubMed roles, Google Scholar import)
report.py         publication-list documents (HTML, RTF, TXT, CSV) with IF, roles, summary
journals.py       journal metrics (SCImago tables, OpenAlex, manual impact factor)
watcher.py        attaches PDFs downloaded in the browser to the right paper
updater.py        in-app updates (GitHub releases → download, backup, replace, restart)
launcher.py       app window (Chrome/Edge --app) and the PaperShelf icon (Mac .app, Windows shortcut)
fulltext.py       PDF text index (SQLite FTS5) for searching inside PDFs
coauth.py         co-first / co-last from paper texts (Europe PMC JATS, open-access PDF, publisher page)
insights.py       retraction / correction check, published versions of preprints, What's new,
                  label suggestions, reading statistics
inbox.py          invitations by GitHub username (public mailbox gist, encrypted with PyNaCl)
mathml.py         formulas of the Word export (MathML → Word equations; the editor's part is static/maths.js)
vault.py          encryption of groups, documents, CVs and profiles on GitHub; recovery code
sharing.py        groups: order-independent merge (Lamport-stamped add/remove sets), secret gists
VERSION           the app version (single source of truth)
update.json       the GitHub repository the updater checks ("owner/name")
static/           interface: app.js, graph.js, discover.js, reader.js, people.js, help.js, update.js,
                  suggest.js (title search under the Add box), shares.js (groups),
                  smart.js (What's new, library check, reminders, stats, review tables), style.css,
                  look.css (colours and shapes of version 5), icons/
static/vendor/pdfjs   PDF.js 4.10 (Apache-2.0), bundled for offline reading
start.command / start.bat   launchers (create .venv, install requirements, update via git if cloned)
.github/workflows/release.yml   creates a GitHub release when VERSION changes
CHANGELOG.md      what changed in each version (used as release notes)
```

Shared documents are a conflict-free replicated sequence: every member appends to their own log and the text is rebuilt
from all logs in one fixed order (`sharing.py`, with an equivalent replay in `static/docs.js`). People with the same document
open connect directly (WebRTC, encrypted); the members' gists stay the saved copy.

The server listens only on 127.0.0.1 and rejects requests whose Host or Origin isn't local.

---

## 11. Publishing new versions (maintainers)

Users get a new version through the in-app **⬆ Update** button as soon as a *release* exists on GitHub.
Releases are created automatically by the included workflow (`.github/workflows/release.yml`).

**Where copies look for updates:** `update.json` → `{"repo": "MirkoZanon/PaperShelf"}`. If you fork
the project and publish your own versions, put your own `owner/name` there.

**For every new version**

1. Make and test your changes (`python app.py`).
2. Raise the number in `VERSION` (e.g. `1.7` → `1.8`; `1.8.1` for a small fix).
3. Add a section at the top of `CHANGELOG.md` starting with `## 1.8` – it becomes the release notes
   shown in the Update window.
4. If people can use something new, describe it on its page of the guide (`static/help.js`, rules at the top).
5. Commit and push to `main` (VS Code: *Source Control* → message → *Commit* → *Sync Changes*).

The workflow then builds `PaperShelf-app-1.8.zip` and publishes the release *v1.8* (see the
*Actions* tab). Within hours every installed copy shows **⬆ Update**. Pushes that don't change
`VERSION` don't create a release, so you can push work in progress safely. Copies with automatic
installation (the default) install the new version the next time they start; the others see **⬆ Update**.

Rules that keep updates safe: never store user data in the app folder (it lives in `~/PaperShelf`);
database changes must be additive migrations in `init_db()` (old libraries must keep working); keep
`requirements.txt` small (new entries are installed automatically).

---

## 12. Licence

PaperShelf is released under the [MIT licence](LICENSE): anyone may use, copy, modify and share it,
keeping the copyright notice. It comes without warranty. Bundled third-party software and the online
data services it uses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Journal metrics
shown by PaperShelf are estimates from public sources (SCImago / Scopus, OpenAlex) unless you enter the
official value; PaperShelf is not affiliated with any publisher or data provider.
