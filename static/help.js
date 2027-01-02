'use strict';
/* In-app guide: every topic in one place, opened from the ? buttons.
   Help.open('sync') opens a page; Help.open('here') the page about what is on the screen.

   Three parts, kept apart: SETUP (install, GitHub, sync, sharing), TOOLS, and HELP.
   Rules, so that it stays readable:
   - setup pages are short numbered steps; exceptions and alternatives go in more(…), closed;
   - every tool people can use has one <li> on its page: its name in bold, where it is, what it does, in two or three lines;
   - what only a few people need goes in more(…);
   - a new tool is described here in the same version that brings it. */
const Help = (() => {
  const step = (n, html) => `<div class="h-step"><span class="h-n">${n}</span><div>${html}</div></div>`;
  const tip = html => `<div class="h-tip">💡 ${html}</div>`;
  const warn = html => `<div class="h-warn">⚠️ ${html}</div>`;
  const kbd = k => `<kbd>${k}</kbd>`;
  const more = (title, html) => `<details class="help"><summary>${title}</summary>${html}</details>`;
  const to = (id, text) => `<a href="#" data-help="${id}">${text}</a>`;
  const web = (url, text) => `<a href="${url}" target="_blank" rel="noopener">${text}</a>`;
  const isMac = () => /Mac/i.test(navigator.platform || navigator.userAgent);
  const cmd = isMac() ? '⌘' : 'Ctrl';
  const keys = (...k) => k.map(kbd).join('+');

  const TOKEN = 'https://github.com/settings/personal-access-tokens/new?name=PaperShelf&description=PaperShelf%3A%20sync%20my%20library%20and%20groups&expires_in=366&contents=write&gists=write';
  const TOKEN_GROUPS = 'https://github.com/settings/personal-access-tokens/new?name=PaperShelf%20groups&description=PaperShelf%3A%20groups&expires_in=366&gists=write';
  const NEW_REPO = 'https://github.com/new?name=papershelf-library&visibility=private&description=My%20PaperShelf%20library%20(private)';

  /* Old topic names still work (see ALIAS). */
  const SECTIONS = [
    /* ================================================================ setup: short, step by step */
    {id: 'start', part: 'Set up', icon: '👋', title: 'Quick start', html: () => `
      <p>PaperShelf is your private library of scientific papers, and the desk where you write with them. It runs <b>on this computer</b>: nothing is online unless you turn on sync or sharing.</p>
      <h4>Your first five minutes</h4>
      ${step(1, `Paste a <b>DOI</b>, a link or a title in <b>Add a paper</b> and press ${kbd('Enter')}. The details are filled in for you.`)}
      ${step(2, 'Sort papers with <b>labels</b>: <b>＋</b> next to <i>Labels</i>, then drag papers onto one.')}
      ${step(3, 'Open a paper → <b>Find &amp; download PDF</b>, then <b>Read &amp; highlight</b>.')}
      ${step(4, `<b>Write ▸ New document</b> to write and cite your papers, or <b>Export</b> for a list of references.`)}
      <h4>Where things are</h4>
      <table class="h-table"><tr><td><b>Logo</b></td><td>Home: search or add from one box, continue reading, every tool.</td></tr>
        <tr><td><b>Library</b></td><td>${to('adding', 'Your papers')}, their ${to('pdfs', 'PDFs')} and ${to('notes', 'notes')}, the ${to('map', 'map and Discover')}.</td></tr>
        <tr><td><b>Write</b></td><td>${to('write', 'Documents')}, ${to('submit', 'manuscripts and grant proposals')}, alone or with others.</td></tr>
        <tr><td><b>Lab</b></td><td>${to('lab', 'Ideas, plans, tasks and calendar')} of your groups.</td></tr>
        <tr><td><b>Researchers</b></td><td>${to('researchers', 'Profiles and publication lists')}, and ${to('cv', 'your CV')}.</td></tr>
        <tr><td><b>Top right</b></td><td>🔔 news and invitations · ⟳ update everything · your GitHub account · <b>?</b> this guide, on the page about what you are looking at · ⚙︎ settings.</td></tr></table>
      ${tip('Everything is saved at once. Closing the window loses nothing.')}
      <p>More than one computer, or other people? ${to('github', 'Connect GitHub')} once, then ${to('sync', 'sync your computers')} or ${to('sharing', 'share')}. Otherwise you don't need it.</p>`},

    {id: 'updates', part: 'Set up', icon: '⬆️', title: 'Install & update', html: () => `
      <h4>Install on a computer</h4>
      ${step(1, `Install <b>Python</b> from ${web('https://www.python.org/downloads/', 'python.org')}${isMac() ? '' : ' and tick <b>“Add python.exe to PATH”</b>'}.`)}
      ${step(2, `Download <b>PaperShelf-app-….zip</b> from the ${web('https://github.com/MirkoZanon/PaperShelf/releases/latest', 'download page')} and unzip it in a place where it can stay, such as <i>Documents</i>.`)}
      ${step(3, `Open <code>start.command</code> (Mac) or <code>start.bat</code> (Windows). The first time takes about a minute.`)}
      ${step(4, `<b>⚙︎ Settings ▸ General ▸ App, window &amp; shortcuts</b>: install PaperShelf as an app, with its own icon.`)}
      <p>The first time, a Mac may say the file “can't be opened”: right-click it → <b>Open</b> → <b>Open</b>. Windows may show a blue warning: <b>More info</b> → <b>Run anyway</b>.</p>
      <h4>Update</h4>
      <p>It happens by itself when PaperShelf starts. To do it now: <b>⬆ Update</b> at the top, or <b>Settings ▸ General ▸ Check for updates</b>. PaperShelf restarts and comes back to where you were. Your library is never touched.</p>
      <h4>Stop</h4>
      <p><b>Settings ▸ General ▸ ⏻ Quit PaperShelf</b>, at the bottom.</p>
      ${more('Where the files are, and backups', `<ul><li><b>The app</b>: <code>${esc(state.appDir || '')}</code></li>
        <li><b>Your library</b>: <code>${esc(state.dataDir || '~/PaperShelf')}</code> (papers, PDFs, settings). This is the folder to back up (Time Machine, File History).</li>
        <li>Never put one folder inside the other.</li></ul>`)}
      ${more('If an update goes wrong', `<ul><li><b>No internet</b>: download the zip on another computer and use <b>Settings ▸ General ▸ What's new, zip file, backups…</b></li>
          <li><b>Go back</b>: every update leaves the previous version in <code>${esc(state.dataDir || '~/PaperShelf')}/backups</code>. Quit PaperShelf, unzip it, start that copy.</li>
          <li><b>By hand</b>: replace the app folder with the new one and start it again. A copy made with <code>git clone</code> updates itself at every start.</li>
          <li><b>I want to choose when</b>: turn off <i>Install them automatically</i> in Settings ▸ General.</li></ul>`)}
      ${more('Uninstall', 'Delete the app folder. Delete the library folder only if you no longer want your papers.')}`},

    {id: 'github', part: 'Set up', icon: '🔑', title: 'Connect GitHub', html: () => `
      <p>GitHub is a free website that keeps files. PaperShelf uses <b>your own</b> account there to match your computers and to work with other people. <b>You don't need it</b> to use PaperShelf on one computer, alone.</p>
      <h4>Once on each computer (about 3 minutes)</h4>
      ${step(1, `Create a free account on ${web('https://github.com/signup', 'github.com')}, if you don't have one.`)}
      ${step(2, `In PaperShelf click the <b>person icon</b> at the top right. If it asks for a <b>Client ID</b>, click <b>Open GitHub</b>: a form opens, already filled in. Tick <b>Enable Device Flow</b>, click <b>Register application</b>, copy the <b>Client ID</b> and paste it in PaperShelf.`)}
      ${step(3, `Click <b>Sign in with GitHub</b>. PaperShelf shows a short code: type it on the GitHub page that opens, then <b>Continue</b> → <b>Authorize</b>.`)}
      <p>Done: your picture replaces the person icon. Now you can ${to('sync', 'sync your computers')} and ${to('sharing', 'share')}.</p>
      ${more('On my second computer it asks for the Client ID again', `Use the same one: on GitHub open ${web('https://github.com/settings/developers', 'Settings ▸ Developer settings ▸ OAuth Apps')} → <b>PaperShelf</b>, and copy the Client ID.`)}
      ${more('What PaperShelf creates in my GitHub', `<table class="h-table">
        <tr><td><code>papershelf-library</code></td><td>Private. Your library, to match your computers.</td></tr>
        <tr><td><code>papershelf-keys</code></td><td>Private. The key of your ${to('privacy', 'encrypted files')}. Don't delete it.</td></tr>
        <tr><td>A secret gist (a small file)</td><td>Your part of the groups and documents you share. Only for the people you invite.</td></tr>
        <tr><td><i>PaperShelf online</i></td><td>A second secret gist: whether you are online, for your groups.</td></tr>
        <tr><td><i>PaperShelf mailbox</i></td><td>Public. Lets others invite you by username. It shows that you use PaperShelf and who invited you, never to what.</td></tr></table>
        <p>The last two can be turned off in <b>Settings ▸ Groups</b>.</p>`)}
      ${more('Use a token instead of signing in', `<p>A token is a password made only for PaperShelf. It takes longer, but it can open one repository only, instead of all yours.</p>
        <ul><li><b>To share, without sync</b>: ${web(TOKEN_GROUPS, 'create a token for groups')} (the page opens filled in), <b>Generate token</b>, copy it, and paste it in <b>Settings ▸ Groups</b> → <b>Connect</b>.</li>
        <li><b>To sync too</b>: ${web(NEW_REPO, 'create the private repository')} <code>papershelf-library</code> (no README, no licence). Then ${web(TOKEN, 'create the token')}: under <i>Repository access</i> choose <i>Only select repositories → papershelf-library</i>, <b>Generate token</b>, copy it. Paste the token and the address of the repository in <b>Settings ▸ My computers</b> → <b>Test</b> → <b>Save</b>. The same token works for groups: <b>Settings ▸ Groups</b> → <b>Connect</b>, with the box empty.</li>
        <li>GitHub shows a token <b>only once</b>, and it expires after a year: then make a new one the same way.</li></ul>`)}`},

    {id: 'sync', part: 'Set up', icon: '💻', title: 'Sync my computers', html: () => `
      <p>The same library on all <b>your</b> computers, Mac and Windows. For other people see ${to('sharing', 'Share with others')}.</p>
      <h4>On each computer</h4>
      ${step(1, isMac() ? 'Install <b>Git</b>, once: open the <b>Terminal</b> app, type <code>xcode-select --install</code>, press Enter and accept.' : `Install <b>Git</b>, once: from ${web('https://git-scm.com/download/win', 'git-scm.com')}, with the options it proposes. Then restart PaperShelf.`)}
      ${step(2, `${to('github', 'Connect GitHub')}, with the <b>same account</b> on every computer.`)}
      ${step(3, 'Press <b>⟳</b> at the top right. From now on it happens by itself.')}
      <div class="h-live" id="h-sync-live"><button class="btn small" id="h-sync-test">Test my sync</button> <span id="h-sync-res" class="muted small"></span></div>
      <h4>Good to know</h4>
      <ul><li><b>What travels</b>: papers, labels, notes, highlights, reading status, researcher profiles and CVs. Settings and keys stay on each computer.</li>
        <li><b>PDFs don't</b>, unless you tick <i>Also sync PDF files</i> in <b>Settings ▸ My computers</b> (best under 1 GB, about 400 papers; no file over 100 MB).</li>
        <li><b>When</b>: at the start, every 5 minutes and when you come back to PaperShelf, if <i>Sync automatically</i> is on in Settings. If two computers changed the same paper, the latest change wins.</li></ul>
      <h4>If it doesn't work</h4>
      <table class="h-table"><tr><th>Message</th><th>What to do</th></tr>
        <tr><td>Git is not installed</td><td>Step 1, then ⟳.</td></tr>
        <tr><td>GitHub refused access</td><td>Person icon → <b>Sign out</b>, then sign in again. With a token: it has expired or doesn't include this repository, ${to('gh-token', 'make a new one')}.</td></tr>
        <tr><td>Repository not found</td><td>Copy its address again from GitHub into Settings ▸ My computers.</td></tr>
        <tr><td>⟳ is red</td><td>Hold the mouse on it to read why.</td></tr></table>`},

    {id: 'sharing', part: 'Set up', icon: '👥', title: 'Share with others', html: () => `
      <p>First ${to('github', 'connect GitHub')}, once. Then choose:</p>
      <table class="h-table"><tr><th>I want to…</th><th>Do this</th></tr>
        <tr><td><b>Write a document with someone</b></td><td>Open it → <b>Share</b> at the top → <b>Share with someone</b>. They see only that document.</td></tr>
        <tr><td><b>Share papers, documents and plans with a team</b></td><td>Sidebar of the Library → <b>Groups ＋</b> → <b>Create a group</b>, then <b>Invite someone</b>. Drag papers onto the group.</td></tr>
        <tr><td><b>Let someone only read</b></td><td>The same, with <b>Only read</b>. They don't need GitHub: leave the username empty and send them the code.</td></tr></table>
      <h4>Invite</h4>
      ${step(1, 'Type their <b>GitHub username</b> and choose <b>Edit</b> or <b>Only read</b>.')}
      ${step(2, 'If they use PaperShelf, the invitation appears in it. If not, you get a message with a code, to send with your own e-mail.')}
      <h4>Join</h4>
      ${step(1, 'Give your GitHub username to the person who invites you (<b>Settings ▸ Groups</b> shows it, with a Copy button).')}
      ${step(2, 'Click <b>Accept</b> on the invitation, in the 🔔 bell or on Home.')}
      <p><b>With a code</b>: <b>Groups ＋ ▸ Join a group</b>, or <b>Write ▸ Open a shared document</b>, and paste it. Whoever has the code can read: send it only to the people you invite.</p>
      <h4>What the others see</h4>
      <p>In a group: title, authors, journal and DOI of its papers, your <b>public</b> notes, its tables, documents and Lab. <b>Never</b>: private notes, highlights, the rest of your library. PDFs only if you choose so.</p>
      ${more('Share PDFs in a group', `Nothing goes online from PaperShelf. In the group's <b>Manage</b> window → <b>PDF files</b>, pick a folder you already share (Dropbox, OneDrive, a network drive) and choose which PDFs go in. Share only what you may: your own papers, open access, preprints.`)}
      ${more('Without GitHub at all', `<b>Save as a file</b> in the group's <b>Manage</b> window and send the <code>.papershelf</code> file. They open it with <b>Groups ＋ ▸ Open a group file</b>. It is a copy: it doesn't update by itself.`)}
      ${more('Remove someone, leave, or take an invitation back', `<ul><li>In the group's <b>Manage</b> window (for a document, <b>Share ▸ People and access</b>). Whoever you remove keeps what they already have.</li>
        <li><b>Leave the group</b> is in the same window: its papers stay in your library.</li>
        <li>An invitation can be taken back until it is accepted.</li></ul>`)}
      ${more('Who is online', `A <b>green dot</b> marks the people of your groups who have PaperShelf on their screen. You can turn it off in <b>Settings ▸ Groups</b>; then you don't see them either, and shared text no longer arrives letter by letter.`)}
      <p class="muted">Is it encrypted? Yes: see ${to('privacy', 'Privacy & encryption')}.</p>`},

    /* ================================================================ tools */
    {id: 'adding', part: 'Library', icon: '🏷', title: 'Papers & labels', html: () => `
      <h4>Add papers</h4>
      <ul><li><b>One</b>: DOI, article link (journal, arXiv, PubMed), PDF link, title, or a whole reference.</li>
        <li><b>Many</b>: paste several lines, or the arrow next to <b>Add</b> ▸ <i>Add many at once</i>.</li>
        <li><b>PDF files</b>: drop them anywhere on the window. The DOI inside fills in the details.</li>
        <li><b>From the browser</b>: drag the two buttons of <b>Settings ▸ General ▸ Browser buttons</b> to your bookmarks bar.</li></ul>
      <h4>Correct them</h4>
      <ul><li><b>Edit details</b>, in the paper: each type (article, book, chapter…) has its own fields. <b>↻ Update metadata</b> takes them again from the DOI.</li>
        <li><b>✓ Check refs</b>, above the list: finds titles in CAPITAL LETTERS and missing volume, pages or publisher, and fixes them.</li>
        <li><b>✓ Abstracts</b>: looks online for the missing abstracts. New papers get theirs by themselves; some have none, such as letters.</li></ul>
      <h4>Labels</h4>
      <ul><li>A paper can have <b>many labels</b>. Drag papers onto a label, or right-click a paper. Deleting a label never deletes papers.</li>
        <li>Drag a <b>label</b> to order the labels, or onto another one to make it a sub-label. Hover it for color, rename and delete.</li>
        <li><b>Groups</b>, under the labels, are shared with other people: ${to('sharing', 'Share with others')}.</li></ul>
      <h4>Reading list and status</h4>
      <ul><li><b>Reading list</b>: what you are reading or want to read. Opening a PDF moves a paper to <i>Reading now</i>; <b>✓ Read</b> takes it off the list and keeps it in <b>All papers</b>. Drag the papers into the order you like.</li>
        <li>Star the important ones. <b>Home ▸ Tools</b> has your reading stats, and <b>Settings ▸ General</b> a reminder for papers that wait too long.</li></ul>
      <h4>Find</h4>
      <ul><li><b>Search</b> (${kbd('/')}): titles, authors, notes <b>and inside your PDFs</b>. Several words must all appear; use "quotes" for a phrase.</li>
        <li><b>Keywords</b>, in the sidebar, are filled in by themselves: click one to filter. <b>✎</b> merges or renames them.</li>
        <li>The menus above the list <b>group</b> papers by label or author, and <b>sort</b> them.</li></ul>
      <h4>Several papers at once</h4>
      <p>Click the small square at the top left of the list, or ${keys(cmd, 'click')}. Then: label, status, <b>Find PDFs</b>, <b>List for e-mail</b> (references with links, ready to paste), <b>Export notes</b>, delete.</p>
      ${more('Warnings and news', `<ul><li><b>⚠ Needs attention</b>: papers that were <b>retracted</b> or corrected, and preprints that are now published. Checked when you press ⟳; only DOIs are sent.</li>
          <li><b>What's new</b> (🔔): recent papers of the researchers you follow and on topics you watch, and what your groups did.</li></ul>`)}
      ${more('Shortcuts', `${kbd('n')} add · ${kbd('/')} search · ${kbd('Esc')} close · ${kbd('Delete')} delete`)}`},

    {id: 'pdfs', part: 'Library', icon: '📄', title: 'PDFs & reading', html: () => `
      <h4>Get a PDF</h4>
      <ul><li><b>Find &amp; download PDF</b> looks for a free, legal copy (arXiv, Unpaywall, Europe PMC, CORE, the publisher…).</li>
        <li>Your own file: <b>Attach PDF</b>, or drop it on the paper.</li></ul>
      <h4>Papers you must pay for: use your university</h4>
      ${step(1, 'Open the paper → <b>Open article &amp; log in with my university</b>.')}
      ${step(2, 'On the journal\'s page choose <b>Access through your institution</b> and sign in. PaperShelf never sees your password.')}
      ${step(3, 'Click the journal\'s <b>Download PDF</b>. PaperShelf finds the file in <b>Downloads</b> and attaches it to the paper.')}
      ${isMac() ? warn('The first time, if the Mac asks whether Terminal may access Downloads, click <b>Allow</b>.') : ''}
      ${more('One click through my library (EZproxy, OpenAthens)', 'Add the address of your library in <b>Settings ▸ PDFs &amp; sources ▸ University access</b>: papers then have a <b>Via …</b> button. On campus or with the VPN, <i>Find &amp; download</i> often works directly. PDFs from subscriptions are for your own use.')}
      <h4>Read &amp; highlight</h4>
      <ul><li>Select text and pick a color; <i>🖍 + note</i> adds a comment. The list on the right jumps to each highlight.</li>
        <li>Select it again to change its color or remove it.</li>
        <li><b>📝 Notes</b> opens the notes of the paper next to the PDF. <b>Save into PDF</b> writes the highlights in the file, for Preview, Acrobat or Zotero.</li>
        <li>The reader opens at the page where you stopped.</li></ul>
      <h4>Free up space</h4>
      <p><b>Settings ▸ General ▸ Storage…</b> shows what the PDFs take and proposes which to clear. They go to the Trash; paper, notes and highlights stay.</p>`},

    {id: 'notes', part: 'Library', icon: '📝', title: 'Notes & review table', html: () => `
      <h4>Notes</h4>
      <ul><li><b>📝</b> on a paper opens its notes, written like a chat. ${keys(cmd, 'Enter')} saves.</li>
        <li><b>🔒 Private</b> is the default. <b>🌐 Public</b> notes are seen by the group the paper belongs to. You can switch, edit or delete yours at any time; those of others you can only hide.</li>
        <li><b>Export notes</b>: select papers and save their notes, each under its reference.</li></ul>
      ${more('Formatting in a note', '<code>**bold**</code>, <code>*italic*</code>, <code>==highlight==</code>, <code>- list</code>, <code>- [ ] to do</code>')}
      <h4>Review table</h4>
      <ul><li>Open a label or a group in the Library and choose <b>▦ Table</b>: one row for each paper, with the columns you want (aim, method, result…). Handy for a literature review.</li>
        <li>In a <b>group</b> everybody fills the same table. Click a cell to read its entries and add yours, public or private.</li>
        <li>It exports to CSV (Excel) or Markdown.</li></ul>`},

    {id: 'export', part: 'Library', icon: '⤓', title: 'Citations & export', html: () => `
      <ul><li><b>Copy citation</b>, in a paper: one reference, in the style of the <i>Reference</i> box (APA 7, Nature, Science, Cell Press, Royal Society, J Neurosci, eLife, PNAS, PLOS/Vancouver). The usual one is set in <b>Settings ▸ General</b>.</li>
        <li><b>⤓ Export</b>, above the list: the selected papers, the current label or everything, as text, Word (.rtf), <b>RIS</b> (Zotero, EndNote, Mendeley), <b>BibTeX</b> (LaTeX), JSON or CSV.</li></ul>
      <h4>Move to Zotero</h4>
      ${step(1, 'Export as <b>RIS</b> (tick “Add my labels as tags”).')}
      ${step(2, 'Zotero → <b>File ▸ Import…</b> → choose the file. The papers arrive with their PDFs.')}
      <p class="muted">To cite while you write, see ${to('cite', 'Citations in documents')}.</p>`},

    {id: 'map', part: 'Library', icon: '🕸', title: 'Map & Discover', html: () => `
      <h4>Map</h4>
      <ul><li><b>Map</b>, above the list, draws the papers in view as a network. Scroll to zoom, drag to move, click a paper to open it.</li>
        <li><b>Links</b> chooses what connects them: citations, keywords, your labels, similar notes, or a <b>Mix</b> with the weights you want.</li>
        <li><b>Dashed grey dots</b> are papers you don't have that several of yours cite: click to add them.</li></ul>
      <h4>Discover</h4>
      <ul><li><b>Discover</b>, at the top of the Library, suggests papers for the whole library or one label: works yours often cite, recent ones that cite yours, related ones.</li>
        <li><b>Search by topic</b>: describe what you need, or paste an abstract. <i>By meaning</i> also finds papers that use other words; <i>By words</i> is the classic search.</li></ul>
      <p class="muted">The data come from OpenAlex and need internet. If its free daily allowance runs out, add a ${to('privacy', 'free key')}.</p>`},

    {id: 'write', part: 'Write', icon: '✍️', title: 'Documents: the basics', html: () => `
      ${step(1, `<b>Write ▸ New document</b>. Choose <b>who can see it</b> (<i>Only me</i> or a group) and what to <b>start from</b>: an empty page, a paper, a ${to('submit', 'manuscript for a journal or a grant proposal')}, a review, the minutes of a meeting.`)}
      ${step(2, 'Write as in Word, with the toolbar. It is saved while you type.')}
      ${step(3, '<b>Export</b>, at the top: PDF, Word, Markdown, text, or the references alone.')}
      <h4>Three ways to look at it</h4>
      <p>The switch at the bottom right of the text:</p>
      <ul><li><b>Edit</b>: write.</li><li><b>Suggest</b>: your changes wait for a yes, as in Google Docs (see ${to('together', 'Write together')}).</li>
        <li><b>Preview</b> (${keys(cmd, isMac() ? '⌥' : 'Alt', 'P')}): the finished pages, as in the PDF, over the whole width: the panel on the right comes back with Edit. ${kbd('Esc')} goes back.</li></ul>
      <h4>Find your way</h4>
      <ul><li><b>Outline</b>, first button of the toolbar: the headings on the left. Click one to go there.</li>
        <li><b>Find and replace</b>, the lens or ${keys(cmd, 'F')}: ${kbd('Enter')} next, ${keys('Shift', 'Enter')} previous, <b>Aa</b> for capital letters. Replace (${isMac() ? keys('⌘', 'Shift', 'H') : keys('Ctrl', 'H')}) changes one at a time or all those in the tab.</li>
        <li><b>Export ▸ Check before sending</b> lists what is easy to miss: figures never mentioned, missing captions, abbreviations never explained, words left to write, open comments. Click a line to go there.</li>
        <li><b>Tabs</b>: <b>Pages ▸ New tab</b> adds a page to the same document, for a section or a person. Drag a tab to move it, double-click to rename it.</li>
        <li><b>Zoom</b> (<b>− 100% +</b>) changes only your screen, not the document.</li>
        <li><b>Undo</b> (${keys(cmd, 'Z')}) takes back your own changes, never those of the others.</li>
        <li><b>History</b>, in the panel on the right: save a version with a name, or go back to an earlier one.</li>
        <li><b>New window</b>, at the top, keeps the document apart from the library. <b>Library</b> opens your papers next to the text.</li></ul>
      <h4>PDF and Word</h4>
      <ul><li>The one-click <b>PDF</b> needs Chrome, Edge or Brave on the computer; <b>Print…</b> always works.</li>
        <li>With <b>tabs</b> you choose: all in one file, each in its own, or tab by tab, with page numbers that go on or begin from 1. More files come in one .zip.</li>
        <li>If Word asks to <b>update the fields</b>, answer <b>Yes</b>: the contents then have Word's own page numbers.</li></ul>
      <h4>Tidy up</h4>
      <p><b>⋯</b> on a document in the list archives or deletes it. Only its creator can delete a shared one; the others keep a copy to read.</p>`},

    {id: 'format', part: 'Write', icon: '🎨', title: 'Text & page layout', html: () => `
      <h4>Text</h4>
      <ul><li><b>Headings</b>: the menu that says <b>Normal text</b>, or type <code>#</code>, <code>##</code>… and a space. They make the outline and the contents.</li>
        <li><b>Bold, italic, underline, colors</b>: in the toolbar, or in the small menu that appears when you move the mouse over a selected text. The same button takes the style off.</li>
        <li><b>Superscript, subscript</b> (cm², H₂O), strikethrough and code: the arrow after <b>U</b>, or ${keys(cmd, '.')} and ${keys(cmd, ',')}.</li>
        <li><b>Footnote</b>: <b>Insert ▸ Footnote</b> (${keys(cmd, isMac() ? '⌥' : 'Alt', 'F')}). Notes are numbered by themselves and go to the foot of the page in PDF and Word. Click a number to change or remove its note.</li>
        <li><b>Font</b> and <b>size</b> (<b>A− 12 A+</b>): for the selected text; the font also for the whole document. ${keys(cmd, 'Shift', '.')} larger, ${keys(cmd, 'Shift', ',')} smaller.</li>
        <li><b>Box</b>, after the colors: a contour around some words or a paragraph, in four shapes. ${kbd('Backspace')} at the beginning of its text removes it. In Word every shape is a rectangle, or a line on the side.</li>
        <li><b>Lists</b>: bullets, numbers, letters or a checklist. ${kbd('Tab')} and ${keys('Shift', 'Tab')} change the level, ${keys('Shift', 'Enter')} is a new line in the same item.</li>
        <li><b>Paste</b> from Word, the web or Excel keeps headings, bold, links, lists and tables.</li></ul>
      <h4>Page</h4>
      <ul><li><b>Align</b> a paragraph or a table column with the alignment menu. <b>Pages ▸ Page break</b> starts a new page.</li>
        <li><b>Something wide</b>: click in a table or a figure and choose <b>Pages ▸ Landscape page</b>. It goes on a page on its side, the rest stays upright. The same command turns it back.</li>
        <li><b>Layout</b> is for the whole document, and for everybody in it: justified text, first-line indent, headings, tables, font, size, line spacing, spaces, margins, paper.</li>
        <li><b>Page numbers and line numbers</b>: on and off at the top of <b>Preview</b>, with more choices in <b>Layout</b>.</li>
        <li><b>Other page numbers from a point on</b>: put the cursor there and choose <b>Pages ▸ Page numbers from here…</b>. A new page begins, with numbers as 1, 2, 3 or i, ii, iii, from 1 or from the number you want. For an introduction in Roman numbers, do it where the main text begins and tick <b>The pages before this point as i, ii, iii</b>. Click the line in the text to change or remove it.</li>
        <li><b>The thin line at the side while you write</b> shows the page where the cursor is, with its number. Put the mouse on it to read <b>page 6 of 14</b>, drag it or click it to move.</li>
        <li><b>Two cursors at the side of Preview</b>: the one at the edge counts all the pages (<b>9 / 20</b>), the other has the numbers written on them (<b>i, ii, 1, 2</b>). Click a number to go to that page. The second one is there only when the two are different.</li>
        <li><b>Length</b>: words and pages are next to the title. Click them for the details.</li></ul>
      ${more('Good to know', `<ul><li>${kbd('Tab')} indents the text. To reach the buttons with the keyboard: ${kbd('Esc')}, then ${kbd('Tab')}.</li>
        <li><b>View ▸ Formatting marks</b> shows the text as it is saved, in Markdown: <code>**bold**</code>, <code># title</code>, <code>==highlight==</code>. You can type these marks too.</li>
        <li>Word may break lines and pages in other places, so its page numbers can differ a little from those of Preview and PDF.</li></ul>`)}`},

    {id: 'figures', part: 'Write', icon: '🖼', title: 'Tables, figures, formulas', html: () => `
      <ul><li><b>Table</b>: <b>Insert ▸ Table</b>, then type in the cells. ${kbd('Tab')} goes to the next one and adds a row at the end. The <b>Table</b> menu adds and deletes rows and columns; <b>drag a border</b> to resize, double-click it to go back.</li>
        <li><b>Picture</b>: paste it, drop it, or <b>Insert ▸ Picture</b> (at most 12 in a document, 2 MB in all).</li>
        <li><b>Size, crop and place of a picture</b>: click it. Drag a corner to resize it. <b>Crop</b> (or double-click) shows only a part, and the rest can come back. Drag the picture to move it, with its caption. The four small buttons put it by itself in the middle, on the left or on the right with the text around it, or in a line of the text.</li>
        <li><b>Collage</b>: <b>Insert ▸ Collage…</b> puts several pictures together. It finds how they fit best by their shapes, or keeps your order. Drag one onto another to swap them, click one to make it bigger or smaller, or ask for <b>Another arrangement</b>. Later, click one of its pictures and drag a <b>corner</b> to resize only that one, or a <b>side</b> to make the others follow. With <b>One single picture</b> it takes less room, but its pictures can't be changed any more.</li>
        <li><b>Download a picture</b>: click it and choose the arrow. You get the original file if it was added on this computer with version 5.18 or later, or else the copy inside the document. In a figure with panels you can also download the whole figure. The <b>Pictures</b> tab has the same button.</li>
        <li><b>Diagram</b>: <b>Insert ▸ Diagram</b> draws a flowchart or a scheme, from a template or a shape. The round arrows around a shape add the next one, or are dragged to connect it to another. Double-click an arrow to write on it, and the diagram to change it later.</li>
        <li><b>Formula</b>: <b>Insert ▸ Formula</b> (${keys(cmd, isMac() ? '⌥' : 'Alt', 'E')}), with buttons or in LaTeX; you can also type <code>$x^2$</code> in the text. On its own line it can have a number, and <i>Eq. 1</i> becomes a link to it. Click a formula to change it. In Word they are Word's own equations.</li>
        <li><b>Select a whole table</b>, to change the size, the font, the colors or the alignment of all its text: click the dots at its left corner, or click it and then <b>Select all</b>, or press ${kbd('⌘/Ctrl')}+${kbd('A')} with the cursor in it (twice: the whole document).</li>
        <li><b>Move a table</b>: put the mouse on it and drag the dots at its left corner. Its caption and its note go with it, and the numbers of the tables follow.</li>
        <li><b>Size and place of a table</b>: click it, then drag a corner or choose 25%, 50%, 75% or 100%. The small buttons put it in the middle, or on the left or right with the text around it. <b>↔</b> goes back to automatic sizes. In <b>Suggest</b> a table can only be moved.</li>
        <li><b>Click a picture or a table</b> for its tools: caption, width, crop, place, rows and columns, delete.</li>
        <li><b>Figure with panels</b>: <b>Insert ▸ Figure with panels…</b> puts several pictures side by side as A, B, C with one caption. Or click a picture → <b>+ Panel</b> and choose where: an empty panel comes on its left, on its right, above or below. Click it to add a picture, or drag there a file or a picture of the text. You can also drag a picture straight to a side of another one.</li>
        <li><b>Arrange the panels</b>: click a panel and drag a <b>corner</b> or a <b>side</b> to resize that picture. The figure gets larger or smaller with it; when it is already as wide as the page, the others get smaller to make room, and nothing is cut. Drag a panel onto another to swap them, or onto the blank space to put it there. <b>Collage</b> shows how the pictures fit best together. <b>Reset sizes</b> brings back the largest sizes without blank space. The figure is always a rectangle, and <b>Background</b> gives a color to the space that stays empty.</li>
        <li><b>In a table</b>: <b>Merge →</b> and <b>Merge ↓</b> make one cell of two; <b>1.0</b> lines up a column on the decimal point; <b>Σ</b> writes the total of the numbers above, always up to date (for a row: <b>Table ▸ Total of the row</b>); <b>+ Note</b> adds a small note under it.</li>
        <li><b>Tables for a proposal</b>: <b>Insert ▸ Tables for a proposal…</b> gives work packages, deliverables, milestones, risks, person-months, a budget with its totals and a time plan, ready to fill in. In a cell, <code>{=25%}</code> is 25% of the numbers above.</li>
        <li><b>Captions</b>: PaperShelf proposes one, already numbered, when you add a table or a picture. You can also type it: a line that begins like <code>Figure 1. Its title</code>. In the finished pages a caption is always on the page of its figure or table.</li>
        <li><b>Numbers</b> of figures and tables follow the order of the text by themselves, also where you cite them. If they were already out of order: <b>Contents ▸ Renumber figures and tables</b>. <b>Layout</b> turns this off.</li>
        <li><b>Links that make themselves</b>: write <b>Fig. 1</b>, <b>Table 2</b> or <b>Section 2.1</b> and a click goes there, also in PDF and Word. ${keys(cmd, 'click')} follows a link while you write.</li>
        <li><b>Any other link</b>: select some words → <b>Insert ▸ Link…</b> → a figure, a table, a section, a web address or a DOI.</li>
        <li><b>Contents</b>, <b>list of figures</b>, <b>list of tables</b>: in the <b>Contents</b> menu. They stay up to date, with page numbers. With tabs, tick in their box which tabs to include, and untick <b>Show tab names</b> to list only the headings (the title of the references stays). <b>Text</b> and <b>Width</b> in the box make a list smaller or larger, or narrower than the page.</li>
        <li><b>List of abbreviations</b>: in <b>Contents</b>. It collects what you explain in the text, like <i>event-related potentials (ERPs)</i>.</li>
        <li><b>How they look</b>: <b>Layout</b> has the style of captions, tables and links, and the space around figures.</li></ul>
${more('Header cells over two columns', '<b>Merge →</b> works in the header too. With <b>View ▸ Formatting marks</b> on, a second line <code>|---|---|</code> under a row makes that a header row too.')}`},

    {id: 'cite', part: 'Write', icon: '❝', title: 'Citations in documents', html: () => `
      <h4>Cite a paper</h4>
      <p>Click where the citation goes, then one of these:</p>
      <ul><li>type <code>[@</code> and a name, and choose from the list;</li>
        <li>open <b>Cite</b> on the right: search, or take one of the papers that <b>fit the sentence</b> you are writing;</li>
        <li>open <b>Library</b> next to the text and press <b>❝ Cite</b> on a paper, or drag it into the text.</li></ul>
      <p>Papers cited one after the other share one parenthesis: (Rossi, 2019; Smith, 2020) or [1–3].</p>
      <h4>Change a citation</h4>
      <ul><li><b>Click it</b>: Cite lists its papers, each with three buttons: the books open it in your library, next to the text; the pencil corrects its details; the bin takes it out.</li>
        <li><b>Double-click</b> to write in it, for example a page.</li></ul>
      <h4>The bibliography</h4>
      <ul><li>It <b>writes itself</b> at the end, and always matches the citations. <b>Contents ▸ Bibliography here</b> puts it where the cursor is.</li>
        <li><b>References</b>, in the toolbar: the style, or the journal you write for, and what is missing in the references (the number says how many need a look).</li>
        <li>To correct a reference click <b>Edit in library</b> next to it: the text of the list can't be changed by hand.</li></ul>
      ${more('In a shared document', 'With single people, you cite any paper of your library: they see its reference, never the PDF. In a document of a group the paper also joins the papers of the group, and PaperShelf asks you first.')}
      ${more('Zotero, EndNote, LaTeX', '<b>Export ▸ References package</b> gives the text with its references as BibTeX, RIS and CSL-JSON. The window of <b>Export ▸ Word document…</b> can write the citations as Zotero fields (experimental).')}`},

    {id: 'together', part: 'Write', icon: '💬', title: 'Write together', html: () => `
      <p>Everybody can type at the same time and nothing is overwritten. To invite people see ${to('sharing', 'Share with others')}.</p>
      <ul><li><b>Comment</b>: select some text, or click a word, and press <b>Comment</b> (${keys(cmd, isMac() ? '⌥' : 'Alt', 'M')}). ${keys(cmd, 'Enter')} sends it. The panel on the right has them all, tab by tab: reply, resolve, or change yours with the pencil.</li>
        <li><b>Make it a task</b>, in the box of a comment: choose who and by when. It appears in their ${to('lab', 'Lab')} and on their Home; resolving the comment completes it.</li>
        <li><b>Suggest</b>, next to Edit: what you delete stays struck out, what you add is green, and each change is a card to <b>Accept</b> or <b>Reject</b>. For one passage only, use <b>Suggest change</b> in the Comments panel.</li>
        <li><b>Revision for a journal</b>: save a version in <i>History</i> when you submit. Later, <b>Export ▸ Word</b> or <b>PDF</b> ▸ <i>Tracked changes</i> (or <i>New text in color</i>, easier to read) since that version, and tick <i>Also the clean version</i>. The open comments can be saved too. <b>Clean copy in a new tab</b>, in <i>Comments</i>, makes a copy with every suggestion accepted.</li>
        <li><b>Who is there</b>: at the top, next to the title, and as a colored cursor with the name in the text. Click a person to go where they are. Orange: somebody is writing in your paragraph.</li>
        <li><b>View ▸ Who wrote what</b> colors the text by author. <b>View ▸ Pasted text</b> marks what was pasted; it is not an AI detector.</li></ul>
      ${more('The text of the others arrives late', 'Usually you see them write letter by letter, about ten seconds after two people open the same document, because the two computers connect directly (encrypted). Some networks don\'t allow it: then the text goes through GitHub and takes a few seconds more. When it takes longer than it should, a notice next to <b>Saved</b> says so and why (slow or no internet, GitHub busy); your own typing never waits for it. With a direct connection the others could see your internet address (IP), as in a video call; <b>Settings ▸ Groups</b> turns it off.')}`},

    {id: 'submit', part: 'Write', icon: '🎓', title: 'Manuscripts & grants', html: () => `
      <h4>A manuscript for a journal</h4>
      ${step(1, '<b>New document ▸ Start from ▸ Scientific manuscript for a journal…</b>. Choose the type of paper and, if you know it, the journal: the sections it asks for are ready to fill in.')}
      ${step(2, 'Open <b>Submit</b>, in the panel on the right, while you write. It shows <b>missing sections</b> (<b>+</b> adds one), the <b>length</b> against the limits, and links to the official instructions.')}
      ${step(3, 'In <b>Submit ▸ Authors and affiliations</b> fill in names, ORCID and roles. PaperShelf writes the title page and the contributions text.')}
      <p>Limits missing for your journal? <b>Find article types online…</b> proposes them from the journal's site.</p>
      <h4>A grant proposal</h4>
      ${step(1, '<b>New document ▸ Start from ▸ Grant proposal for a funding scheme</b>: MSCA, ERC, Horizon Europe, NSF, NIH, or a general layout. You can add a draft you already have (Word, PDF, text).')}
      ${step(2, 'The <b>Grant</b> panel shows the pages of each part against its limit, what is missing, and tips from the evaluation criteria. Click a section to see what evaluators expect.')}
      ${step(3, '<b>Export ▸ Word document… ▸ Funder\'s page format</b> gives the margins, font and size of the funder.')}
      ${warn('Limits and rules change: always compare with the instructions of the journal or the call before you submit.')}
      ${more('Change your mind', 'At the bottom of <b>Submit</b>, <i>Writing a grant proposal?</i> turns a document into a proposal; at the bottom of <b>Grant</b> you go back to the journal tools.')}`},

    {id: 'lab', part: 'Work', icon: '🧪', title: 'Lab & calendar', html: () => `
      <p>The place of a ${to('sharing', 'group')} for everything that isn't a paper. Choose a group on the left, or <b>Overview</b> for your tasks in all of them.</p>
      <ul><li><b>Ideas and discussion</b>: post an idea, experiment, question, result, decision, protocol or note. Others comment, support 👍 or pin 📌 it; people chosen under <b>For</b> get a notification.</li>
        <li><b>Plans</b>: a goal with a deadline, people and tasks. Start from the template of an experiment or a paper.</li>
        <li><b>Tasks</b>: a board with <i>To do / Doing / Done</i>. Drag a task to another column, onto a plan, or onto a day of the calendar to set its deadline. Open it for the checklist, notes and people.</li>
        <li><b>Calendar</b>: events of the group and all the deadlines. <b>＋ New event</b> has time, place, people, a <b>reminder</b> and a discussion. Drag an event to move it.</li>
        <li><b>Export (.ics)</b> or <b>Add to my calendar</b> sends events to Apple Calendar, Google Calendar or Outlook, which remind you also when PaperShelf is closed.</li>
        <li><b>Archive</b> puts finished plans and tasks away. <b>⤓ Report</b> saves the whole lab as text, for a meeting.</li></ul>
      <p class="muted">🔔 tells you when others post, comment or give you a task.</p>`},

    {id: 'researchers', part: 'Work', icon: '👤', title: 'Researchers & metrics', html: () => `
      <p>Type an <b>ORCID iD</b> (best) or a name and pick the right person: PaperShelf builds their profile from public data. On yours click <b>This is me</b>: it is the base of ${to('cv', 'your CV')}.</p>
      <ul><li><b>Overview</b>: metrics, charts, positions, funding, awards. <b>How to raise the h-index</b> shows which papers are a few citations away.</li>
        <li><b>Publications</b>: one table without duplicates. Filter by type, role and year, click a column to sort. <b>✕</b> hides what isn't theirs; the type can be changed.</li>
        <li><b>Role</b> (first, co-first, last, co-last): hold the mouse on it to see where it was found.</li>
        <li><b>⤓ Export list</b>: a publication list for the web, Word, text, RIS or BibTeX.</li></ul>
      <h4>Impact factor and quartile</h4>
      <p>Click <b>Load journal metrics</b> once in Publications. The official Impact Factor is sold by Clarivate, so PaperShelf shows free equivalents from SCImago: quartile, SJR and citations per document, for the year of publication and today.</p>
      ${more('A value is missing', `<ul><li>If scimagojr.com refuses the download, <b>Get the missing years…</b> does it through your browser.</li>
        <li><i>not indexed</i>: type the value yourself. An empty cell is not a journal paper. Small print is the closest earlier year.</li></ul>`)}
      ${more('Add Google Scholar data', `<p>Google doesn't let programs search Scholar, so you import the public page you are looking at:</p>
        <ul><li>drag <a class="bookmarklet" href="${esc(People.scholarBookmarklet())}" onclick="return false">🎓 Import Scholar profile</a> to your bookmarks bar;</li>
        <li>open the profile on Scholar and click “Show more” until all the papers show;</li><li>click the button.</li></ul>`)}`},

    {id: 'cv', part: 'Work', icon: '🪪', title: 'Your CV', html: () => `
      ${step(1, `In <b>Researchers</b> open your profile, click <b>This is me</b>, then the <b>CV</b> tab.`)}
      ${step(2, '<b>Build it from my profile</b>, or <b>Import my current CV</b> (PDF, Word, LaTeX, Europass…) and keep its look or take the PaperShelf style.')}
      ${step(3, 'Fill in the sections in <b>Content</b>, choose style, color and photo in <b>Design &amp; photo</b>.')}
      ${step(4, '<b>⬇ PDF</b>, or <b>Export ▾</b> for Word, LaTeX, text or a web page.')}
      <ul><li><b>Updates</b>: a new position, grant or paper in your profile is <b>proposed</b> at the top of the CV. Nothing changes until you say so.</li>
        <li><b>Publications</b>: chosen by you, everything automatically, or typed by hand. Drag to order them; duplicates and preprints already published are left out.</li>
        <li><b>Sections</b>: drag to order them, ◉ hides one without deleting it.</li>
        <li><b>＋ New ▾ ▸ Duplicate this CV</b> keeps another version, for example a short one in another style.</li></ul>
      ${more('My CV is in LaTeX', 'Import the .tex file, or attach it in <b>Design &amp; photo ▸ Your LaTeX template</b>. <b>Export ▾ ▸ LaTeX in your template</b> gives back your own file, with only the changed sections rewritten. With MacTeX, MiKTeX or TeX Live installed you also get the PDF.')}`},

    /* ================================================================ help */
    {id: 'privacy', part: 'Help', icon: '🛡', title: 'Privacy & encryption', html: () => `
      <ul><li><b>On this computer</b>: library, notes, highlights, profiles, settings. PaperShelf answers only to your computer.</li>
        <li><b>In your GitHub</b>, only if you connect it: your library, in a private repository, and what you share.</li>
        <li><b>To online services</b>: only what a search needs, such as a DOI, a title or a name. Your e-mail goes only to Unpaywall, and only if you enter it.</li>
        <li><b>Passwords</b>: you log in on the page of your university; PaperShelf never sees them. Only legal sources are used.</li></ul>
      <h4>Encryption</h4>
      <p>Documents, groups, CVs and profiles are <b>encrypted</b> before they go to GitHub: whoever has no invitation can't read them. It turns on by itself when you sign in with GitHub. <b>Settings ▸ Groups ▸ Encryption</b> shows how things are.</p>
      ${more('The key and the recovery code', `<ul><li>The key is in your private repository <code>papershelf-keys</code>: on a new computer, sign in and everything opens. Don't delete it. GitHub itself technically could use it.</li>
        <li>If you connected with a token, you may have to keep the key yourself, as a <b>recovery code</b>, in a password manager or on paper. Without it, if you lose all your computers, nobody can open your files again.</li></ul>`)}
      ${more('What is not encrypted', `<ul><li>Papers, private notes and PDFs that you sync: they are in your <i>private</i> repository.</li>
        <li>The files on your own computer, and what was on GitHub before encryption was on.</li>
        <li>Whoever you remove keeps the key they had: for something new and confidential, make a new document.</li>
        <li>A group is encrypted once everybody in it has a recent PaperShelf. Who reads with a code may need the new one.</li></ul>`)}
      <h4 id="h-keys">Optional keys</h4>
      <p>PaperShelf works without them. They go in <b>Settings ▸ PDFs &amp; sources ▸ Optional keys</b>.</p>
      <table class="h-table"><tr><th></th><th>What for</th><th>Where to get it</th></tr>
        <tr><td><b>E-mail</b></td><td>More free PDFs (Unpaywall)</td><td>Any address of yours</td></tr>
        <tr><td><b>OpenAlex key</b></td><td>10× more searches for map, Discover and profiles</td><td>Free: ${web('https://openalex.org/settings/api', 'openalex.org/settings/api')}</td></tr>
        <tr><td><b>CORE key</b></td><td>PDFs from university repositories</td><td>Free: ${web('https://core.ac.uk/services/api', 'core.ac.uk/services/api')}</td></tr></table>`},

    {id: 'problems', part: 'Help', icon: '🩹', title: 'Something doesn\'t work', html: () => `
      <p>Start from the ${to('status', 'System check')}: it says what works and what doesn't on this computer.</p>
      <dl class="h-faq">
        <dt>Mac: <code>start.command</code> “can't be opened”</dt><dd>Right-click it → <b>Open</b> → <b>Open</b> (only the first time).</dd>
        <dt>“Python 3 is not installed”</dt><dd>Install it from ${web('https://www.python.org/downloads/', 'python.org')} (Windows: tick “Add python.exe to PATH”).</dd>
        <dt>“PaperShelf is not running”</dt><dd>Open its icon, or <code>start.command</code> / <code>start.bat</code>, and reload the page.</dd>
        <dt>“Could not reach …”</dt><dd>Adding papers, PDFs, profiles, sync and sharing need internet. The rest works without.</dd>
        <dt>A PDF I downloaded wasn't attached</dt><dd>${isMac() ? 'System Settings → Privacy &amp; Security → Files and Folders: allow Terminal to read <i>Downloads</i>. ' : ''}Check the downloads folder in <b>Settings ▸ PDFs &amp; sources</b>. PDFs without a DOI ask which paper they belong to.</dd>
        <dt>Sync, or ⟳ is red</dt><dd>See ${to('sync', 'Sync my computers')}, at the bottom.</dd>
        <dt>Someone doesn't see my invitation</dt><dd>They need PaperShelf connected to GitHub, up to date and opened at least once. Otherwise send them the code, which is in the same window.</dd>
        <dt>My groups are missing on this computer</dt><dd>Click your picture at the top right → <b>Find my groups</b>.</dd>
        <dt>A window doesn't open</dt><dd>Allow pop-ups for PaperShelf in the browser.</dd></dl>`},

    {id: 'status', part: 'Help', icon: '🩺', title: 'System check', html: () => `
      <p>What works and what needs attention on this computer.</p>
      <div id="h-diag" class="muted">Checking…</div>`},
  ];

  /* old topic names -> the page that now holds them */
  const ALIAS = {organising: 'adding', smart: 'adding', university: 'pdfs', reader: 'pdfs', 'journal-metrics': 'researchers',
    'gh-repo': 'github', 'gh-token': 'github', keys: 'privacy', troubleshooting: 'problems'};
  /* topics that open one of the closed parts of their page */
  const UNFOLD = {'gh-repo': 'Use a token', 'gh-token': 'Use a token', smart: 'Warnings', 'journal-metrics': 'A value is missing'};

  /* the page about what is on the screen, for the ? at the top */
  function here() {
    if (state.tab === 'write') return 'write';
    if (state.tab === 'lab') return 'lab';
    if (state.tab === 'people') return $('#people-main .cvw, #people-main .cv-empty') ? 'cv' : 'researchers';
    if (state.tab !== 'library') return 'start';
    if (isDiscover() || state.mode === 'map') return 'map';
    return state.mode === 'table' ? 'notes' : 'adding';
  }

  let current = 'start', unfold = '';
  const root = () => $('#help');

  function render() {
    const sec = SECTIONS.find(s => s.id === current) || SECTIONS[0];
    const navAt = $('.h-nav', root())?.scrollTop || 0;
    root().innerHTML = `<div class="h-panel" role="dialog" aria-label="Help">
      <div class="h-top"><b>📘 PaperShelf guide</b><span class="muted small">version ${esc(state.version || '')}</span><span class="grow"></span><button class="btn small" id="h-close">Close ✕</button></div>
      <div class="h-body">
        <nav class="h-nav">${SECTIONS.map((s, i) => `${s.part !== SECTIONS[i - 1]?.part ? `<b class="h-part">${esc(s.part)}</b>` : ''}<a href="#" data-help="${s.id}" class="${s.id === sec.id ? 'on' : ''}"><span>${s.icon}</span>${esc(s.title)}</a>`).join('')}</nav>
        <article class="h-content" id="h-content"><h2>${sec.icon} ${esc(sec.title)}</h2>${sec.html()}</article>
      </div></div>`;
    const nav = $('.h-nav', root()), on = $('a.on', nav);
    nav.scrollTop = sec === SECTIONS[0] ? 0 : navAt; if (sec !== SECTIONS[0]) on?.scrollIntoView({block: 'nearest', inline: 'center'});
    $('#h-content').scrollTop = 0;
    if (unfold) { const d = $$('#h-content details').find(x => x.textContent.startsWith(unfold)); if (d) { d.open = true; d.scrollIntoView({block: 'center'}); } }
    if (sec.id === 'status') diagnostics();
  }
  async function diagnostics() {
    try {
      const d = await api('/api/diagnostics');
      if (!$('#h-diag')) return;      // another page was opened meanwhile
      $('#h-diag').outerHTML = `<table class="h-table">${d.checks.map(c => `<tr><td>${c.ok ? '✅' : '⚠️'}</td><td><b>${esc(c.name)}</b></td><td>${esc(c.detail)}${!c.ok && c.help ? ` <a href="#" data-help="${c.help}">How to set it up</a>` : ''}</td></tr>`).join('')}</table>
        <p class="muted small">App folder: <code>${esc(d.app_dir)}</code><br>Library folder: <code>${esc(d.data_dir)}</code></p>`;
    } catch (err) { const el = $('#h-diag'); if (el) el.textContent = err.message; }
  }
  async function testSync() {
    const out = $('#h-sync-res'); out.textContent = 'Testing…';
    if (!state.settings.sync_repo) { out.innerHTML = 'Not set up yet: do steps 1 and 2 first.'; return; }
    try {
      const d = await api('/api/sync/test', {method: 'POST', body: {}});
      out.innerHTML = `<span style="color:var(--ok)">✓ Connection works${d.empty ? ' (the repository is still empty – press ⟳ to send your library)' : ''}.</span>`;
    } catch (err) { out.innerHTML = `<span style="color:var(--danger)">✗ ${esc(err.message)}</span>`; }
  }

  function open(id) {
    if (id === 'here') id = here();
    unfold = UNFOLD[id] || '';
    id = ALIAS[id] || id;
    current = SECTIONS.some(s => s.id === id) ? id : 'start';
    root().classList.add('open'); render();
  }
  function close() { root().classList.remove('open'); root().innerHTML = ''; }

  document.addEventListener('click', e => {
    const h = e.target.closest('[data-help]');
    if (h) { e.preventDefault(); open(h.dataset.help); return; }
    if (e.target.id === 'h-close' || e.target === root()) close();
    if (e.target.id === 'h-sync-test') testSync();
  });

  /* First visit: a short welcome */
  function welcome() {
    let seen = false;
    try { seen = localStorage.getItem('papershelf-welcomed') === '1'; } catch (e) { /* ignore */ }
    if (seen || state.papers.length) return;
    try { localStorage.setItem('papershelf-welcomed', '1'); } catch (e) { /* ignore */ }
    const m = modal(`<h3>👋 Welcome to PaperShelf</h3>
      <p class="muted">Your personal library of scientific papers – it runs on this computer, so it's private and works offline.</p>
      ${step(1, 'Paste a <b>DOI, link or title</b> in the box at the top and press Enter.')}
      ${step(2, 'Organise papers with <b>labels</b> (they work like tags).')}
      ${step(3, '<b>Find PDFs</b> (free ones automatically, others through your university), read and highlight them.')}
      ${step(4, '<b>Export</b> reference lists in your journal\'s style, or move them to Zotero.')}
      <p class="muted small">Help is one click away: the <b>?</b> at the top.</p>
      <div class="modal-actions"><button class="btn" data-help="start">Read the guide</button><button class="btn primary" data-close>Start</button></div>`, {wide: true});
    $$('[data-help]', m.el).forEach(b => b.addEventListener('click', () => m.close()));
  }

  return {open, close, isOpen: () => root()?.classList.contains('open'), welcome};
})();
