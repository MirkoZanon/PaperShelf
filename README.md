# PaperShelf

A personal, private library for scientific papers. Paste a DOI, a link or a title and PaperShelf
fills in the details, finds legal free PDFs (or helps you get them through your university), lets you
read and highlight them, organise them with labels, see how they cite each other, discover related
papers, build researcher profiles, and export reference lists in the main journal styles or to Zotero.

It runs **on your own computer** (Mac or Windows). The browser is only its window: your library is
not online, works offline, and has no size limit.

**⬇ Download:** [latest version](../../releases/latest) → under *Assets* click
**`PaperShelf-app-<version>.zip`**. Free and open source ([MIT licence](LICENSE)).

> **Help is built in.** Click **?** at the top of the app (or next to any setting) for step-by-step
> guides, including GitHub sync, university access and troubleshooting, plus a *System check*.

---

## Contents

1. [Install](#1-install)
2. [Start, stop, first steps](#2-start-stop-first-steps)
3. [Where your data is](#3-where-your-data-is)
4. [Features](#4-features)
5. [Optional settings](#5-optional-settings)
6. [Sync between computers (GitHub)](#6-sync-between-computers-github)
7. [Updating the app](#7-updating-the-app)
8. [Privacy & legal](#8-privacy--legal)
9. [Troubleshooting](#9-troubleshooting)
10. [For developers](#10-for-developers)
11. [Publishing new versions (maintainers)](#11-publishing-new-versions-maintainers)
12. [Licence](#12-licence)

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

> ⚠️ Don't put the app folder inside your library folder `~/PaperShelf` (see section 3).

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

## 3. Where your data is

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

## 4. Features

**Adding papers** – DOIs, doi.org links, journal pages, arXiv, bioRxiv, PubMed, PDF links, titles or
whole copied references; a few words of a title show a list of likely papers to pick from (OpenAlex /
Crossref search); many at once (one per line); PDF files dragged onto the window (PaperShelf reads each one: the DOI or arXiv ID inside is looked up;
without it, the title found in the text is searched in Crossref, and as a last resort title, abstract and
keywords are taken from the text itself and marked to check); a green **＋ Add** button in every view; browser buttons that save the page you are reading. Duplicates are recognised.

**Reading list & Library** – PaperShelf opens on your **Reading list**: only the papers you are reading
(highlighted, first) and want to read, each with a PDF button and *✓ Read* to tick it off – just the
list, filtered from the sidebar by labels and keywords (click a selected label again, or the *Reading
list* button, to see everything). The **Library** tab has all your papers, read ones included, with the
map, review tables and statistics; **Discover** (inside the Library: All papers | Reading list | Discover) suggests related papers. **Home** is the desk (search/add from one box, continue reading, documents, what needs you, all tools) and **Write** lists the documents of all groups. Choose the start page in Settings.

**Organising** – **labels** that work like tags (a paper can have many; dragging adds, never moves):
your own topics, nested if you like, used by the map and statistics – kept apart from *Groups* (see below). Automatic
keywords: the sidebar shows the most frequent ones with a filter and *Show all*, and a keyword manager
merges variants (“fMRI” / “fmri”), renames or deletes keywords across the library. Reading status,
stars, notes; a compact library menu (*All papers*, *To read*, *Reading*, the rest under *More*) and
collapsible label sections; label colours (24, the same symbol grey or coloured); a clean paper list
(tick *Details* for keywords) with a **PDF** button on every paper – it opens the PDF, or fetches it;
search in titles, authors, journals, keywords, abstracts, notes **and the text inside your PDFs**
(indexed locally; matches show page and sentence).

**PDFs** – legal free copies from arXiv, Unpaywall, OpenAlex, Semantic Scholar, CORE (university
repositories), Europe PMC / PubMed Central and publisher pages. For subscription papers:
**🔐 Open article & log in with my university** – you log in on your university's page, download the
PDF, and PaperShelf attaches it automatically from your Downloads folder. Optional library proxy
(EZproxy / OpenAthens) button.

**Notes** – each paper has a small chat of notes, opened from the 📝 button on its row (the button
shows at a glance how many notes it has: amber private, blue public). Notes are **🔒 private** by
default (only your library); on papers of a group you can also write **🌐 public** notes that
everybody in the group sees, with your name (chosen in Settings). Only the author can edit or delete a note;
others' notes can be hidden on your own computer. Markdown with bold, italic, highlights, colours,
lists, to-dos, quotes and links; *📝 Export notes* saves the notes of the selected papers, each under
its reference, as Markdown, text or web page.

**Reader** – read PDFs inside the app, highlight in five colours, add notes, copy highlights to your
notes, or save them into the PDF file (visible in Preview, Acrobat, Zotero). It remembers where you
stopped and opens there next time; the list shows a progress bar (*p. 7/20*).

**🧪 Lab** – the research space of a group, in its own tab: post ideas, experiments, questions, results,
decisions and protocols (with tags, links to the group's papers, comments, 👍 support and pins); plan the
work with plans (which can start from the usual steps of an experiment or of a paper) and a task board
(to do / doing / done). Each task opens in its own window, with its checklist and the group's notes on
one side and its settings (who, by when, priority, plan) on the other; plans have notes too. Finished
plans and tasks can be archived (kept, out of the way) and restored. The Overview
shows your tasks in every group. *Report* exports everything as Markdown for a lab meeting.

**📄 Documents** (in the Lab, per group) – shared documents that everybody can write at the same time, without
anyone overwriting anyone: the text is a conflict-free replicated sequence, every member appends to their own log
and the text is rebuilt from all logs in one fixed order (`sharing.py`; the browser has an equivalent replay in
`static/docs.js`, tested to give identical results). Markdown editor with a toolbar, *Preview*, *Review* (who wrote
what, comments), comments with replies, suggestions to accept or reject, citations of the group's papers
(`[@Smith2020]`, with an automatic list of references), named versions and a full editing history with restore,
export to Word / Markdown / text / PDF. Documents also hold tables and pictures, suggest citations that fit the paragraph (`[@`), can show which text was pasted, and have their own search (Ctrl/⌘ + F). **Insert ▸ Formula** adds formulas with buttons or in LaTeX (`$x^2$`), numbered if you like; in Word they are Word's own equations. Suggestions work like Google Docs: switch to *Suggest* and type in the text (deletions stay struck out, new text in green), or in *Review*, select text to comment, suggest
an edit, a deletion or an insertion; they show inline and as cards to accept or reject. Who is writing, and where, is
shown live; the document can be opened in its own window or side by side with the library (the library alone, in a
panel with an adjustable width). The creator can delete a document: only a marker is published, the others keep a read-only copy until they
remove it from their computer. **Live, letter by letter**: when people have the same document open, their windows
connect directly to each other (WebRTC, encrypted) and every letter goes straight across. The members' gists stay the saved copy, and carry the text
by themselves where a network blocks direct connections (then it arrives a few seconds later, slower while somebody types for many
minutes without a break, because GitHub limits how often an account can write).

**Who is online** – a green dot in the Lab, in the group's page and in the lists of documents marks the people who have
PaperShelf on their screen, and the lists show who is in which document. Readers appear too if they have connected a GitHub
account. This lives in a second small secret gist per person (“PaperShelf online”); turn it off in ⚙︎ Settings → *Groups*.

**Notifications** – the bell at the top shows what the other members of your groups did since the last
update: *"Anna added a note on …"*, *"… added an entry in Method on …"*, *"… added a paper to the group"*.
Click one to open that note, table cell or paper. Kept only on your computer.

**What's new** – also under the bell: recent papers by the researchers you follow (the ones in the
Researchers tab) and on topics you choose to watch, found in OpenAlex when you press ⟳. One click adds
a paper to the reading list.

**Library check** – when you press ⟳, papers are checked (about once a week each) for **retractions and
corrections** (Crossref notices, the Retraction Watch database, OpenAlex) and **preprints** for their
**published version** (arXiv, bioRxiv/medRxiv links, exact title match). Badges in the list, the
details and the notice in the paper panel, a *Needs attention* view, and one click to switch a preprint
to its journal version (labels, notes, highlights and PDF stay).

**Reading tools** – reminders for papers waiting too long in the reading list (*Keep*, *✓ Read* or *To
Library*); **reading stats** (papers read per month, minutes of reading per week, streak – only on your
computer); **label suggestions** for a paper, from the papers already in each label (computed
locally); under a label, how many **key references** cited by several of its papers you don't have
(→ Discover).

**Review table** – for a label: one row per paper, your own columns (aim, method, data, main result,
limitations…), filled as you like with the paper's notes and highlights at hand; exported as CSV or
Markdown. Handy for a literature review or a thesis chapter. In a **group** the table is shared: same columns
for everybody; clicking a cell opens its window, like a chat, with the members' entries signed with their
names, and a box to add yours as public (the group sees it) or private (only you). Nobody overwrites anybody
else, and only the author can edit or delete an entry.

**Search by topic** – in the Discover tab, describe a subject, a question or an abstract: OpenAlex semantic
search finds papers about the same idea even when they use other words (or classic search by words).

**Map** – the papers of a label as a network linked by **citations** (with the important papers you
don't have yet), by **keywords** (keywords as nodes, or papers linked by shared keywords) or by your
**labels** (your personal labels as nodes, sub-labels joined to their parents), by your **notes** (papers whose
notes, highlights and table entries talk about the same ideas – analysed on your computer) or by a **✦ mix** of
all four with weights you choose. **Discover** – suggestions: works often cited by your papers, recent papers citing
yours, related works.

**Researchers** – profile of any scientist in two views. *Overview*: summary (publications, first /
co-first / last / co-last authorship, current year), metrics and charts (OpenAlex), positions,
education, funding, awards (ORCID). *Publications*: one table, de-duplicated across sources and
classified (journal article, preprint, conference paper, abstract/poster, book, thesis, data/software,
other – datasets, supplementary files, peer reviews and corrections are recognised), with the
researcher's role (co-first/co-last from PubMed and from the papers themselves – Europe PMC full text,
open-access PDF or publisher page), journal impact factor
at publication and today, citations, year headings and filters. Export as a dated publication list /
CV (web page, Word, text, spreadsheet, RIS, BibTeX) with optional impact factor, chronological
numbering, highlighted authorship, summary table, sections by type and/or year, or only the current
year. Optional import of the public Google Scholar profile page you are viewing.

**Journal metrics** – SCImago quartile, SJR and citations-per-document (impact-factor formula, Scopus
data) at publication time and today, OpenAlex 2-year mean citedness, and your own entries of the
official impact factor. When a year's table is missing, the closest previous year is used and shown;
otherwise the cell stays empty. If scimagojr.com refuses the automatic download, *Get the missing
years* lets your browser download exactly the years needed, and PaperShelf imports them automatically
from your Downloads folder. The publication table can be sorted by any column.

**Groups** – share papers with other people (a lab, a journal club, a co-author): only titles,
authors, year, journal and DOI travel – plus the public notes written in the group – never PDFs,
private notes or highlights. PDFs can be passed on only if each member chooses it, through a **folder
you all share** (Dropbox, OneDrive, a network drive…) set in the group's window: nothing goes online
from PaperShelf, you pick which PDFs go in, files are named by a code and never overwritten. Groups are kept apart from your labels. Each person is an **editor**
(adds papers, writes notes – needs a free GitHub account connected once) or a **reader** (sees
everything, needs nothing); the person who invites chooses. *＋ Invite someone* asks for their GitHub username: if they use PaperShelf connected to GitHub, the
invitation appears in their app, to accept or ignore. For everybody else it prepares a short
invitation with the code, how to join and where to get PaperShelf, and opens it in your own e-mail app
(PaperShelf sends no e-mails and keeps no addresses). Papers you receive stay in your library even if
the group later drops them. Everybody's copies stay in sync, along chains of people and in any order;
each editor's copy lives in a secret gist PaperShelf creates on their GitHub account. Groups can also
be sent as `.papershelf` files. Guide in the app: **? → Groups**.

**Citation styles** – APA 7, Nature, Science, Cell Press (Cell, Neuron, Current Biology, Cell Reports,
iScience), Royal Society (Proc B), J Neurosci, eLife, PNAS, PLOS / Vancouver.

**Export** – the whole library, the current view or the papers with chosen labels: reference lists (.txt, Word/Pages .rtf), RIS (Zotero/EndNote/Mendeley, with PDFs linked
and labels as tags), BibTeX, CSL-JSON, CSV. In Zotero: *File → Import…*.

---

## 5. Optional settings

All in ⚙︎ Settings (tabs *General*, *PDFs & access*, *My computers*, *Groups*, *Data sources*, *Updates*),
stored only on this computer. PaperShelf works without them.

| Setting | What for | Where to get it |
|---|---|---|
| E-mail for Unpaywall | more free PDFs (Unpaywall requires an e-mail; sent only to Unpaywall) | any address |
| OpenAlex key | 10× more daily lookups for map, suggestions, profiles | free account on openalex.org → settings/api |
| CORE key | free copies from university repositories | core.ac.uk/services/api |
| Library access address | 🏛 button opening articles through your library | your library website ("off-campus access", "EZproxy") |
| GitHub token | *My computers* (sync) and/or *Groups* | section 6 – the Settings tabs have buttons that open GitHub pre-filled (one token for both) |

---

## 6. Sync between computers (GitHub)

Keeps the same library on several computers (Mac and/or Windows) through a **private** repository on
your GitHub account. Synced: papers, details, personal labels, notes, highlights, status – and PDFs if you
choose. Never synced: settings, keys, researcher profiles. (The same guide, with a live connection
test, is in the app: **? → Sync between computers**.)

### Once, on GitHub (5 minutes)

1. Create a free account on <https://github.com> if needed.
2. Go to <https://github.com/new>. Name: `papershelf-library`. Choose **Private**. Leave *Add a README*
   **unticked**. **Create repository**, then copy its address
   (e.g. `https://github.com/your-name/papershelf-library`).
3. Create an access token. In ⚙︎ Settings → *My computers*, **Create it on GitHub** opens the page
   already filled in (name, 1 year, *Contents* and *Gists*: Read and write); by hand:
   <https://github.com/settings/personal-access-tokens/new>.
   - Repository access: **Only select repositories** → `papershelf-library`.
   - Permissions: **Contents: Read and write** (and **Gists: Read and write** for groups – one token for both).
   - **Generate token** and copy it (starts with `github_pat_`; shown only once – if lost, make a new one).

### On each computer

4. Install Git (once):
   - Mac: Terminal → `xcode-select --install` → accept (if "already installed", you're done).
   - Windows: <https://git-scm.com/download/win>, default options; then restart PaperShelf.
5. ⚙︎ Settings → **💻 My computers**: paste token and address → **Test** → **Save**.
   The first sync starts by itself.
6. On the other computer: install PaperShelf, repeat steps 4–5 with the same address.

### Every day

- Press **⟳** (top right), or tick *Sync automatically* (at start and every 20 minutes).
- Habit: sync before closing on one computer and after opening on the other.
- If the same paper changed on both computers between syncs, the latest change wins; deletions are
  applied everywhere.

### PDFs

- **Off** (default): only the library travels (a few MB). Use **⬇ Find PDFs** on the other computer.
- **On**: PDFs travel too. GitHub works best under ~1 GB (≈400–500 papers with PDFs) and refuses
  files over 100 MB. Keep the repository **private** – subscription PDFs are for personal use.

### Problems

| Message | What to do |
|---|---|
| Git is not installed | Step 4, then ⟳ again. |
| GitHub refused access | Token wrong/expired or without *Contents: Read and write* on this repository → new token. |
| Repository not found | Copy the address again; check the token includes this repository. |
| No internet connection | Nothing is lost; sync later. |
| ⟳ is red | Hover it to read the last error; run ? → *System check*. |

---

## 7. Updating the app

**Automatic (default).** Every time PaperShelf starts it checks the
[project page](https://github.com/MirkoZanon/PaperShelf) for a newer release. If there is one, it is
installed before the app opens (a few seconds) and a line next to the name of PaperShelf links to what's new. You can turn this off
in ⚙︎ Settings → *Updates*.

**With the button.** If automatic installation is off, or a version comes out while PaperShelf is
open, a **⬆ Update** button appears at the top right (or *Check for updates* at the bottom of Home and in
⚙︎ Settings → *Updates*). One click does it all: PaperShelf downloads the new version from this GitHub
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
| Sync errors | Section 6, *Problems*. |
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
mathml.py         formulas of the Word export (MathML → Word equations; the editor's part is static/maths.js)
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
4. Commit and push to `main` (VS Code: *Source Control* → message → *Commit* → *Sync Changes*).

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
