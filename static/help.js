'use strict';
/* In-app guide: every topic in one place, opened from the ? buttons.
   Help.open('sync') opens a specific section. */
const Help = (() => {
  const step = (n, html) => `<div class="h-step"><span class="h-n">${n}</span><div>${html}</div></div>`;
  const tip = html => `<div class="h-tip">💡 ${html}</div>`;
  const warn = html => `<div class="h-warn">⚠️ ${html}</div>`;
  const kbd = k => `<kbd>${k}</kbd>`;
  const isMac = () => /Mac/i.test(navigator.platform || navigator.userAgent);

  /* The Guide: ten short pages. Old topic names still work (see ALIAS). */
  const SECTIONS = [
    {id: 'start', icon: '👋', title: 'Quick start', html: () => `
      <p>PaperShelf is your private library of scientific papers. It runs <b>on this computer</b>: nothing is online unless you turn on sync or groups.</p>
      <h4>In five steps</h4>
      ${step(1, `Paste a <b>DOI</b>, a link or a few words of the title in <b>Add a paper</b> and press ${kbd('Enter')}. The details are filled in for you.`)}
      ${step(2, 'Sort papers with <b>labels</b>: <b>＋</b> next to <i>Labels</i>, then drag papers onto one.')}
      ${step(3, 'Open a paper → <b>Find &amp; download PDF</b> (free copies), or <b>Open article &amp; log in with my university</b>.')}
      ${step(4, '<b>Read &amp; highlight</b> the PDF inside PaperShelf.')}
      ${step(5, '<b>Export references</b> in your journal\'s style, or move everything to Zotero.')}
      <h4>Where things are</h4>
      <table class="h-table"><tr><td><b>Logo</b></td><td>Home: one box searches your library <i>and</i> the web, and adds papers; continue reading; every tool.</td></tr>
        <tr><td><b>Library</b></td><td>Your papers: reading list, all papers, and <i>Discover</i> for new ones.</td></tr>
        <tr><td><b>Write</b></td><td>Documents you write alone or with a group.</td></tr>
        <tr><td><b>Lab</b></td><td>Ideas, plans and tasks of your groups.</td></tr>
        <tr><td><b>Researchers</b></td><td>Profiles and publication lists of scientists.</td></tr>
        <tr><td><b>Top right</b></td><td>🔔 news · ⟳ update everything (hold the mouse on it to see what it is doing, or what the last update found) · ? this guide · ⚙︎ settings.</td></tr></table>
      ${tip('Everything is saved at once. Closing the window or the computer loses nothing.')}
      <h4>Start and stop</h4>
      <p>First time: open <code>start.command</code> (Mac) or <code>start.bat</code> (Windows). Then <b>⚙︎ Settings → General → App, window &amp; shortcuts</b> installs PaperShelf as an app with its own icon. To stop it: <b>Settings → ⏻ Quit</b>.</p>
      <p class="muted">Look and colour (the logo follows it) are in <b>Settings → General</b>.</p>`},

    {id: 'adding', icon: '🏷', title: 'Add & organise papers', html: () => `
      <h4>Add</h4>
      <ul><li><b>One paper</b>: DOI, article link (journal, arXiv, PubMed), PDF link, title, or a whole reference.</li>
        <li><b>Many</b>: paste several lines, or <b>⋯ → Add many at once</b>.</li>
        <li><b>PDF files</b>: drop them anywhere on the window; the DOI inside fills in the details.</li>
        <li><b>From the browser</b>: drag the two buttons from <b>Settings → General → Browser buttons</b> to your bookmarks bar.</li>
        <li>Wrong details? Open the paper → <b>Edit details</b>: each type (article, book, chapter…) has its own fields, and the names of authors already in your library are suggested as you type. Or <b>↻ Update metadata</b>. The same DOI is never added twice.</li></ul>
      <h4>Abstracts</h4>
      <p>PaperShelf looks for the abstract of every paper you add and shows it in the paper's details. For papers already in the library: <b>✓ Abstracts</b> above the list looks for all the missing ones. It uses public sources (arXiv, Europe PMC / PubMed, Crossref, OpenAlex, Semantic Scholar), the publisher's page and your PDF. Some papers have none, such as letters and editorials.</p>
      <h4>Labels</h4>
      <ul><li>A paper can have <b>any number of labels</b>; they can be nested. Click a label to list its papers. Deleting a label never deletes papers.</li>
        <li>Drag papers onto a label (select several with ${kbd(isMac() ? '⌘' : 'Ctrl')}- or ${kbd('Shift')}-click), or <b>right-click</b> a paper for the label menu. In <i>All papers</i> you can also drop them on <i>Read</i>, <i>To read</i>, <i>Reading now</i> or <i>Starred</i>, under <i>More</i> on the left.</li>
        <li>Drag a <b>label</b> up or down to order the labels, or onto another one to make it a sub-label. Right-click does the same from a menu.</li>
        <li>Hover a label for colour, sub-label, rename and delete. <b>Groups</b> below labels are shared with other people (see <a href="#" data-help="sharing">Groups</a>).</li></ul>
      <h4>Library views</h4>
      <ul><li><b>Reading list</b>: what you read or want to read. Opening a PDF moves a paper to <i>Reading now</i>; <b>✓ Read</b> takes it off the list but keeps it in the Library. <b>Drag the papers</b> into the order you want to read them, also from <i>To read</i> to <i>Reading now</i>, or right-click → <b>↕ Move</b>.</li>
        <li><b>All papers</b>: everything, with the Map and the review Table. <b>Discover</b>: suggestions.</li>
        <li><b>No grouping</b> above the list can group papers by label, by label combination or by author.</li></ul>
      <h4>Keywords, search, status</h4>
      <ul><li><b>Keywords</b> are filled in automatically; click one to filter. <b>✎</b> next to <i>Keywords</i> merges or renames variants across the whole library.</li>
        <li><b>Search</b> (${kbd('/')}) looks in titles, authors, notes <b>and inside your PDFs</b>. Several words must all appear; "quotes" for a phrase.</li>
        <li>Mark papers <i>To read / Reading / Read</i>, star the important ones. Shortcuts: ${kbd('n')} add · ${kbd('Esc')} close · ${kbd('Delete')} delete.</li></ul>
      <details class="help"><summary>Smart helpers</summary>
        <ul><li><b>Retractions and published versions</b> are checked when you press ⟳ (only DOIs are sent). Flagged papers appear under <b>⚠ Needs attention</b>. Turn it off in Settings → General.</li>
          <li><b>What's new</b> (🔔): recent papers of researchers you follow and topics you watch.</li>
          <li><b>Reminders</b> for papers waiting in the reading list too long; <b>label suggestions</b> in a paper's details; <b>Reading stats</b> on Home → Tools.</li></ul></details>
      <details class="help"><summary>Review table</summary>
        <p>In the Library open a label and choose <b>▦ Table</b>: one row per paper with columns you define (aim, method, result…). Export as CSV or Markdown. Tables of labels are private; in a group the table is shared.</p></details>`},

    {id: 'pdfs', icon: '📄', title: 'PDFs & reading', html: () => `
      <h4>Get a PDF</h4>
      <p><b>Find &amp; download PDF</b> tries only legal sources: arXiv, Unpaywall, OpenAlex, Semantic Scholar, CORE, Europe PMC and the publisher. Select several papers for <b>Find PDFs</b>. Your own file? <b>Attach PDF</b>, or drop it on the paper.</p>
      <h4>Paywalled papers (university access)</h4>
      ${step(1, 'Open the paper → <b>Open article &amp; log in with my university</b>.')}
      ${step(2, 'On the journal page choose <b>Access through your institution</b> and sign in – on your university\'s page. PaperShelf never sees your password.')}
      ${step(3, 'Click the journal\'s <b>Download PDF</b>. PaperShelf spots the file in <b>Downloads</b>, reads its DOI and attaches it.')}
      ${warn('Mac, first time: if asked whether Terminal may access Downloads, click <b>Allow</b> (System Settings → Privacy &amp; Security → Files and Folders).')}
      <p>Optional: add your library's address (EZproxy / OpenAthens) in <b>Settings → PDFs &amp; sources</b> for a one-click <b>Via …</b> button. On campus or VPN, <i>Find &amp; download</i> often works directly. PDFs from subscriptions are for your own use.</p>
      <h4>Read &amp; highlight</h4>
      <ul><li>Select text and pick a colour; <i>🖍 + note</i> adds a comment. The right-hand list jumps to each highlight.</li>
        <li><b>📝 Notes</b> opens the paper's notes beside the PDF. <b>Save into PDF</b> writes highlights into the file for Preview, Acrobat or Zotero.</li>
        <li>The reader remembers your page. Time spent reading is counted for your stats, only on this computer.</li></ul>
      <h4>Free up space</h4>
      <p><b>Settings → Storage…</b> shows what PDFs take and suggests ones you can clear (idle for 3 months and re-downloadable). Deleted PDFs go to the Trash; the paper, notes and highlights stay.</p>`},

    {id: 'export', icon: '⤓', title: 'Citations & export', html: () => `
      <p>Pick the default style in <b>Settings → General</b>, or per paper in its <i>Reference</i> box: APA 7, Nature, Science, Cell Press, Royal Society, J Neurosci, eLife, PNAS, PLOS/Vancouver. <b>Copy citation</b> copies one reference.</p>
      <h4>Export references</h4>
      <p><b>⤓ Export</b> works on the selection, the current label or everything: <b>.txt</b>, <b>.rtf</b> (Word/Pages), <b>.ris</b> (Zotero, EndNote, Mendeley), <b>.bib</b> (LaTeX), <b>.json</b>, <b>.csv</b>.</p>
      <h4>To Zotero</h4>
      ${step(1, 'Export as <b>RIS</b> (tick “Add my labels as tags”).')}
      ${step(2, 'Zotero → <b>File → Import…</b> → choose the file. Papers arrive in a new collection with PDFs linked.')}
      <h4>Notes</h4>
      <p>Select papers → <b>📝 Export notes</b>: each reference followed by its notes, as Markdown, text or a web page.</p>`},

    {id: 'map', icon: '🕸', title: 'Map & Discover', html: () => `
      <h4>Map</h4>
      <p><b>Map</b> (above the list) turns the papers in view into a network: scroll to zoom, drag to move, click a paper to open it. Dashed grey dots are papers you don't have that several of yours cite – click to add.</p>
      <ul><li><b>Links</b>: citations · shared keywords · your labels · <b>notes</b> (papers whose notes share ideas, computed on this computer) · <b>Mix</b> (all together, with adjustable <b>Weights</b>).</li></ul>
      <h4>Discover</h4>
      <p>The third switch in the Library suggests papers for your whole library, or for one label: works your papers cite often, recent papers that cite yours, related works. One click adds them.</p>
      <p><b>Search by topic</b> (top of Discover, or on Home): describe what you need in a few words or an abstract. <i>By meaning</i> finds papers using other words; <i>By words</i> is the classic search. Only your search text is sent to OpenAlex.</p>
      <p class="muted">Citation data comes from OpenAlex (needs internet). If its free daily allowance runs out, add a free key in <b>Settings → PDFs &amp; sources</b>.</p>`},

    {id: 'researchers', icon: '👤', title: 'Researchers & journal metrics', html: () => `
      <p>Type an <b>ORCID iD</b> (best) or a name, pick the right person, and PaperShelf builds a profile from ORCID and OpenAlex: metrics, positions, and a table of all publications.</p>
      <ul><li><b>At a glance</b> tiles are clickable. <b>h-index → how to raise it</b> shows how many citations, and on which papers, reach h+1.</li>
        <li><b>Role</b> (first, co-first, last, co-last) is read from PubMed and, when needed, from the paper itself. Hover a role to see where it was found.</li>
        <li>Duplicates are merged. Not theirs? Hide it with ✕; wrong type? change it in the table.</li>
        <li>Filter by type, role and year; click a column title to sort.</li>
        <li><b>⤓ Export list</b> makes a CV-style list (web page, Word, text, RIS, BibTeX) with numbering, highlighted authorship and a summary table.</li></ul>
      <h4>Google Scholar data (optional)</h4>
      <p>Google doesn't allow programs to search Scholar, so you import the <b>public</b> page you are viewing: drag <a class="bookmarklet" href="${esc(People.scholarBookmarklet())}" onclick="return false">🎓 Import Scholar profile</a> to your bookmarks bar, open the profile, click “Show more” until all papers show, then click the button.</p>
      <h4>Impact factor</h4>
      <p>The official Journal Impact Factor is sold by Clarivate, so PaperShelf shows free equivalents: <b>quartile and SJR</b> and <b>citations per document (2 years)</b> from SCImago, for the year of publication and today.</p>
      <ul><li>Click <b>Load journal metrics</b> once in a researcher's Publications. Missing years are loaded automatically.</li>
        <li>If scimagojr.com refuses programs, <b>Get the missing years…</b> downloads the tables through your browser and PaperShelf picks them up from Downloads.</li>
        <li>Blank cell: not a journal paper. <i>not indexed</i>: type the value yourself. Values in small print come from the closest earlier year.</li></ul>`},

    {id: 'sharing', icon: '👥', title: 'Groups, Lab & Write', html: () => `
      <p>A <b>group</b> shares papers with other people: a lab, a journal club, a co-author. Shared: titles, authors, year, journal, DOI, your <b>public</b> notes, tables and documents. <b>Never shared</b>: private notes, highlights, the rest of your library – and PDFs, unless you choose a shared folder.</p>
      <h4>Roles</h4>
      <ul><li><b>Editor</b>: adds papers, writes, invites. Needs a free GitHub account, connected once.</li>
        <li><b>Reader</b>: sees everything, changes nothing. Needs only the code, or an invitation by GitHub username.</li></ul>
      <h4>Create and join</h4>
      ${step(1, 'Connect GitHub once: <b>Settings → Groups</b> (token: <a href="#" data-help="sync">see Sync</a>).')}
      ${step(2, 'Sidebar → <b>Groups ＋ → Create a group</b> (from a label, the selected papers, or empty). Drag papers onto it later.')}
      ${step(3, '<b>＋ Invite someone</b> → type their <b>GitHub username</b> → choose editor or reader. If they use PaperShelf connected to GitHub, the invitation appears in their app: no code to send. If not, you get a message with the code, for your own mail app.')}
      ${step(4, 'To be invited: give your GitHub username (<b>Settings → Groups</b> shows it, with a Copy button). To join: click <b>Accept</b> on the invitation (in the bell, Home, Write or Groups). With a code: <b>Groups ＋ → Join a group</b> and paste it. Send the code only to people you invite.')}
      <p>Invitations by username use a small public page on your GitHub, <b>PaperShelf mailbox</b>. Everybody can see there that you use PaperShelf and who invited you; what you were invited to is encrypted. Turn it off in <b>Settings → Groups</b>.</p>
      <h4>Encryption</h4>
      <p><b>Settings → Groups → Encryption</b>. When it is on, documents, groups, CVs and researcher profiles are encrypted before they go to GitHub: people without an invitation can't read them. It turns on by itself if you signed in with GitHub, and you invite people as before.</p>
      <ul><li><b>The key</b> is kept in a private repository of your GitHub, <b>papershelf-keys</b> (don't delete it): on a new computer, sign in and everything opens. GitHub itself could technically use it.</li>
        <li><b>Recovery code</b>: if you connected with a token that can't create repositories, or turned encryption on in version 4.47, you keep the key yourself as a code, in a password manager or on paper. Without it, if you lose all your computers, nobody can open your files again.</li>
        <li><b>Already shared?</b> It is encrypted by itself as soon as everybody in it has opened the new PaperShelf. People who only read with a code may need the new code. Earlier versions stay in GitHub's history.</li>
        <li><b>Not encrypted</b>: papers, private notes and PDFs that you sync between your computers (they are in your private repository), and the files on your own computer.</li>
        <li>Someone you remove stops being read, but keeps the key they had. For something new and confidential, make a new document.</li></ul>
      <p>No GitHub? <b>Save as a file</b> in the group's ⚙︎ and send the <code>.papershelf</code> file; open it with <i>Groups ＋ → Open a group file</i>.</p>
      <details class="help"><summary>PDFs in a group (optional)</summary>
        <p>Nothing travels online. In the group's ⚙︎ → <b>PDF files</b> pick a folder you already share (Dropbox, OneDrive, a network drive, a USB stick). You decide what goes in: one paper, all, or automatically. Missing PDFs found there are copied to your PDF folder. Share only what you may (your own papers, open access, preprints).</p></details>
      <details class="help"><summary>Notes: private and public</summary>
        <ul><li>Every paper has a small chat of notes (📝). <b>🔒 Private</b> is the default; <b>🌐 Public</b> is visible to a group the paper belongs to.</li>
          <li>You can edit, delete, or switch your own notes between public and private. Nobody can change anyone else's note; you can <b>hide</b> it on your computer.</li>
          <li>Markdown works: <code>**bold**</code>, <code>*italic*</code>, <code>==highlight==</code>, <code>- list</code>, <code>- [ ] to do</code>. ${kbd('⌘/Ctrl')}+${kbd('Enter')} saves.</li></ul></details>
      <details class="help"><summary>The group table</summary>
        <p><b>▦ Table</b> in a group: same columns for everybody. Click a cell to read its entries like a chat and add your own – <b>Public</b> (signed) or <b>Private</b>. Editors can change the columns. Exports to CSV or Markdown.</p></details>

      <h4>Write</h4>
      <p>The <b>Write</b> tab lists the documents of all your groups. <b>New document</b> → pick the group (or <i>Only me</i>) and write. Changes of several people are combined, never overwritten; what others write appears after two or three seconds. The pictures with a <b>green dot</b> show who has a document open right now.</p>
      <p>The <b>library</b> icon, before <i>Comments</i> and <i>Cite</i>, opens your library in a wide panel next to the text. (In a small window, where the panel is under the text, there is a button at the top.) Click in the text where the citation goes, then <b>❝ Cite</b> on a paper. Drag the divider between them to choose who gets more space; double-click it for the usual widths.</p>
      <ul><li><b>Markdown</b> toolbar and <b>Preview</b>. Comments are marked in yellow right in the text you are editing (green = suggestion): click one in the panel to jump to it and reply without leaving Edit. The pencil on a comment or reply of yours changes what you wrote. <b>View ▸ Who wrote what</b> colours the text by author.</li>
        <li><b>Suggest</b> mode (like Google Docs): switch from <i>Edit</i> to <i>Suggest</i>, at the bottom of the text next to <b>Preview</b>, and type normally; deletions stay struck out, insertions turn green, each change is a card to <b>Accept</b> or <b>Reject</b>. The toolbar and Undo work there too: a new style is suggested as “Format bold on …”, and a green bar marks a line that becomes a title or a list. To suggest another wording for one passage without leaving Edit, select it and use <b>Suggest change</b> in the Comments panel. To comment, select some text or click on a word and press <b>Comment</b> (or ⌘/Ctrl+Alt+M): a small box opens next to it. ⌘/Ctrl+Enter sends it.</li>
        <li><b>Citations</b>: type <code>[@</code> for a list of papers, best matches first (matching is local), or <b>drag a paper</b> from the library next to the text, or from <i>Cite</i>, to the place where you want it cited. Papers cited one after the other share one parenthesis, as (Smith, 2020; Rossi, 2019) or [1–3]: with the cursor next to a citation, choose another paper and it joins it. <b>References</b> in the toolbar sets their style (or the journal you write for) and shows what is still missing in them; a number there says how many need a look. The <b>Cite</b> tab finds a paper to cite and shows the papers that <b>fit what you are writing</b>: they are chosen on the sentence right before the cursor (quoted above the list) and change when you move it. Select a name, a title or a passage and the suggestions become those for that text; the paper you choose takes its place. <b>Click a citation</b> in the text to change it: Cite opens on it and lists its papers one by one, each with a pencil (its details: authors, year, title…) and a bin (only that paper leaves the citation). <b>Backspace</b> after a citation of several papers takes away the last one, or the one you clicked, not all of them. Click anywhere on a paper in Cite to cite it; the small pencil in its corner opens its details. The reference list is written for you: you see it at the end of the document while you write, in Preview and in the exported files. <b>Insert ▸ Bibliography here</b> in the toolbar (or <b>References ▸ Add bibliography here</b>) puts it where the cursor is instead, in any tab: there is only one, for the whole document, and the same command moves it. Under a title of yours (such as “Bibliography”) it has no title of its own. Each reference has all its authors, in every style; only the citations in the text say “et al.”. It can't be changed by hand, so it always matches your citations; <b>Edit in library</b> next to a reference opens the paper, and what you correct there shows in the list. In a private document, or one shared with single people, <b>Cite</b> takes any paper of your library: the others see its reference, never the PDF. In a group's document the paper also joins the papers of the group, and PaperShelf asks you first.</li>
        <li><b>Tabs</b>: <b>Insert ▸ New tab</b> adds a separate page to the same document, as in Google Docs: one tab for each section, each part of a grant proposal or each person's contribution. Click a tab to write in it; drag it along the bar to put it elsewhere; double-click (or <b>⋯</b>) to rename, move or delete it. <b>Comments</b> shows those of the tab you are in; the other tabs are listed under them, closed, with how many comments each has: click one to read them. <b>Preview ▸ All tabs</b> shows them one after the other; When you save as <b>PDF</b> or <b>Word</b> you choose: all the tabs in one file, each in its own file, only the current one, or tab by tab (<b>same file</b> or <b>new file</b>, page numbers that <b>go on</b> or begin <b>from 1</b>; untick a tab to leave it out). More files come in one .zip, each with its own references.</li>
        <li><b>Writing</b>: in Edit you see the formatting itself, as in Word. Use the toolbar, or type <code>**bold**</code>, <code># title</code>, <code>- list</code>: the marks disappear as soon as they are complete. Click a citation to change its papers, double-click it to write in it (a page, for example). <b>View ▸ Formatting marks</b> in the toolbar shows the text with its marks, as it is saved, and back. <b>Tab</b> indents: at the cursor, or all the lines you have selected; <b>Shift + Tab</b> takes it back. In a list they change the level. There, <b>Enter</b> makes the next item and <b>Shift + Enter</b> a new line in the same item; <b>Backspace</b> at the beginning of an item takes only its bullet or number away, and the text stays in line with the item above. (To leave the text with the keyboard: <b>Esc</b>, then <b>Tab</b>.) Spaces and tabs at the start of a line, empty lines and the levels of a list stay as you type them in Preview, PDF and Word. Tables are written as text in Edit; Preview shows them finished.</li>
        <li><b>Toolbar</b>: it stays on one line. <b>Normal text</b> has the headings and the quote, the arrow after <b>U</b> superscript (cm², ${kbd('⌘/Ctrl')}+${kbd('.')}), subscript (H₂O, ${kbd('⌘/Ctrl')}+${kbd(',')}), strikethrough and code, <b>Insert</b> tables, pictures, links, page breaks, the contents, the lists of figures and tables, the bibliography and tabs, <b>View</b> what you see on your screen (who wrote what, formatting marks). In a narrower window some names go and the icons stay: hold the mouse on one to read what it does.</li>
        <li><b>Tables</b>: in Edit, <b>drag a border</b> to resize a column, the whole table (its right border) or a row (the line under it). Double-click a border, or <b>Table ▸ Automatic sizes</b>, to go back. Preview, PDF and Word use the same sizes.</li>
        <li><b>Lists</b>: the list menu of the toolbar has bullets (dots, circles, squares, dashes, arrows, check marks), numbers (<b>1.</b> <b>a.</b> <b>i.</b> <b>I.</b> <b>A.</b>, or <b>1)</b> <b>a)</b> <b>i)</b>) and a <b>Checklist</b>. With the cursor in a list, another type changes that whole list at that level, so the levels inside it can have their own; select some lines to change only those. The type the list already has turns the line back into normal text. <b>Enter</b> goes on with the same type. Preview, PDF, Word and plain text show it; in a Markdown file every list has plain numbers or bullets.</li>
        <li><b>Outline</b> (first button of the toolbar): the headings of the document on the left of the text, tab by tab. Click one to go there; the section you are in is marked. The arrow next to a section hides or shows its subsections, and <b>Collapse all</b> leaves only the main ones; each document remembers it on this computer. It works in Edit, Suggest and Preview, and stays open until you close it. In a narrow window, or with the library open next to the document, it opens over the text and closes after the click. Headings are the lines that start with <code>#</code>, <code>##</code>… (<b>Heading 1</b> to <b>Heading 4</b> in the menu that says <b>Normal text</b>: a title and three levels under it).</li>
        <li><b>Find</b> (the lens in the toolbar, or ${kbd('⌘/Ctrl')}+${kbd('F')}): looks for some words in the document, in Edit, Suggest and Preview. ${kbd('Enter')} goes to the next one, ${kbd('Shift')}+${kbd('Enter')} to the previous one, ${kbd('Esc')} closes the bar and leaves the last one selected. If other tabs have the same words, the bar lists them: click one to go there. Capital letters and accents count only with <b>Aa</b>; the button next to it finds whole words only.</li>
        <li><b>Replace</b> (in the same bar, or ${kbd('Ctrl')}+${kbd('H')}, on a Mac ${kbd('⌘')}+${kbd('Shift')}+${kbd('H')}): writes other words in place of those that were found, one at a time or all those of the tab together, in Edit and in Suggest, where each one becomes a suggestion. Bold, links and colors stay. <i>cat ▸ dog</i> also turns <i>Cat</i> into <i>Dog</i>, unless <b>Aa</b> is on. Citations are not touched. ${kbd('⌘/Ctrl')}+${kbd('Z')} takes back all of them at once.</li>
        <li><b>Size</b> (<b>A− 12 A+</b> in the toolbar): the size of the selected text, or of the word with the cursor, in points as in Word. Click the number to choose a size or write one; <b>Normal</b> takes it off. ${kbd('⌘/Ctrl')}+${kbd('Shift')}+${kbd('.')} makes it larger, ${kbd('⌘/Ctrl')}+${kbd('Shift')}+${kbd(',')} smaller. It is part of the document: the others see it, and so do Preview, Word and PDF. For the size of the whole text use <b>Layout</b>.</li>
        <li><b>Font</b> (the menu before <b>A− 12 A+</b>): a short list of well-known fonts, for the <b>Selected text</b> or for the <b>Whole document</b>; <b>Default</b> goes back. It is part of the document, also in Preview, Word and PDF. In a grant proposal with the funder's page format, the whole document keeps the funder's font.</li>
        <li><b>Box</b> (the button after the text colors): a contour that makes some text stand out. Select some words to put it around them, or click in a paragraph, a list or a table to put it around all of it; you can also select more paragraphs. Choose the shape (rectangle, rounded, oval or a line on the side), the color and the light background: each click applies at once. In a box, the same menu changes or removes it; so does <b>Backspace</b> at the beginning of its text. Preview and PDF show every shape; Word draws them all as rectangles, except the line on the side.</li>
        <li><b>Zoom</b> (<b>− 100% +</b> in the toolbar): larger or smaller text, from 75% to 200%; click the percentage to go back to 100%. In a narrow window it is in the <b>View</b> menu. Ctrl + mouse wheel over the text, or two fingers on the trackpad, does the same. It changes only what you see on this computer, not the document or its Word and PDF files.</li>
        <li><b>Layout</b>: the alignment menu sets the paragraph, heading, list item or quote with the cursor (or all the selected ones) to left, centre, right or <b>justified</b>; in a table it aligns the column. The mark it writes (<code>{justify}</code>, <code>{center}</code>…) is hidden unless <b>Formatting marks</b> is on. <b>Insert ▸ Page break</b> starts a new page. The <b>Layout</b> menu is for the whole document and for everyone in it, and each choice applies at once: justified text, first-line indent, title, headings, space between paragraphs, tables, font, size, line spacing, margins, paper. Justified text, indent, font and line spacing show while you write too; the rest in Preview, Word and PDF. <b>Preview</b> shows separate pages, which end where they end in the PDF; <b>Page view</b> at the top of it turns them off. The cursor on its right shows how far down the document you are: drag it to move. With the cursor on a picture, <b>Size</b> in the toolbar sets its width (25–100% of the text).</li>
        <li><b>Links and contents</b>: in Preview, PDF and Word a click on a citation goes to its reference, on <b>Fig. 1</b>, <b>Table 2</b>, <b>Fig. S1</b> or <b>Section 2.1</b> to its caption or heading. A caption is a line that begins like <code>Figure 1. Its title</code>, under the picture or above the table. <b>Insert ▸ Contents</b>, <b>List of figures</b> and <b>List of tables</b> add lists that follow the headings and the captions, with the page numbers. In a document with tabs, the check marks in the box of the list say which tabs are in it. While you write, click a picture or a table: a small bar over it adds or changes its caption, its size, rows and columns, or deletes it. <b>Layout ▸ Captions</b> chooses their look (small and grey, on a grey band, as the text), <b>Layout ▸ Figure/table gap</b> the space between them and the text. Typing <b>Table</b> or <b>Fig</b> suggests the ones of the document, and a click on a link says where it goes (Ctrl or ⌘ + click goes there). For any other words select them and use <b>Insert ▸ Link…</b>: choose a figure, a table or a section (also a supplementary one), or paste a web address or a DOI. <b>Layout ▸ Links</b> sets their color, or leaves only the links you add. Word asks to update the fields when it opens a document with contents: answer <b>Yes</b> for its own page numbers.</li>
        <li><b>Page and line numbers</b>: turn them on and off at the top of <b>Preview</b>; in <b>Layout</b> choose where the page numbers go, whether they show the total (1 / 12), and whether the lines are numbered one by one or every 5, through the whole document or from 1 on each page. They are in Preview, PDF and Word; lines in tables have no number. In a document with tabs, <b>Page numbers from 1 in each tab</b> begins them again in every tab. The number of pages is next to the number of words at the top: click it for the details. Word may break lines and pages in other places, so its numbers can differ a little from those of Preview and PDF.</li>
        <li><b>Tables</b> and <b>pictures</b> (paste, drop or <b>Insert ▸ Picture</b>; max 12 per document, 2 MB total).</li>
        <li><b>Figure and table numbers</b>: they follow the order of the text by themselves. Add a figure between 1 and 2, move one or delete one: the captions and every “Fig. 2” in the text change together. If the numbers were already out of order, use <b>Insert ▸ Renumber figures and tables</b>. <b>Layout</b> turns it off.</li>
        <li><b>Formulas</b>: <b>Insert ▸ Formula</b> (${kbd('⌘/Ctrl')}+${kbd('Alt')}+${kbd('E')}). Build it with the buttons: ${kbd('Tab')} goes to the next empty box ▢. Or write it in LaTeX. Click a formula in the text to change or delete it.
          <b>On its own line</b> it can have a <b>number</b>: write <i>Eq. 1</i> in the text and it becomes a link. You can also type directly <code>$x^2$</code>, or <code>$$x^2$$</code> for a line of its own; amounts such as $5 stay text. In Word they are Word equations, that can be changed there.</li>
        <li><b>Diagrams</b>: <b>Insert ▸ Diagram</b> draws a flowchart or a scheme. Start from a template or from a shape: the round arrows around it add the next shape, or are dragged to connect to another one. Type to write in the selected shape, double-click an arrow to put a word on it. In the document a diagram is a picture, with its caption and width; <b>double-click</b> it to change it.</li>
        <li><b>View ▸ Pasted text</b> hatches the passages that were pasted, while you go on writing. It is a transparency aid, not an AI detector.</li>
        <li><b>Who is working where</b>: in Edit mode you see a colored cursor with the name of each collaborator, and what they just wrote is highlighted in their color for a few seconds (a dashed marker = something deleted). At the top, next to the title, you also see who is there; click to jump to them. Orange = somebody is writing in your paragraph. The floating <b>Preview</b> button at the bottom of the text (or ⌘/Ctrl+Alt+P) is always within reach; in Preview the same button, or <b>Esc</b>, takes you back to editing.</li>
        <li><b>Undo / Redo</b> (⌘/Ctrl+Z, ⇧⌘Z or Ctrl+Y, or the ↶ ↷ buttons) takes back <i>your</i> last changes, even after a break, without touching what others wrote in the meantime. <b>Highlight</b> colours the selected text: it is written <code>==text==</code> (yellow) or <code>=={green}text==</code> (green, blue, pink, orange); it shows in the text, in Preview and in the Word export. The two color buttons of the toolbar use the last color again; the arrow next to them shows the others. Move the mouse back over a selected text for a small menu next to it: bold, italic, underline, colours, size and <b>Comment</b>; <b>⋯</b> has strikethrough, code, link and <b>Remove the style</b>. The same button again takes a style off.</li>
        <li><b>Merged header cells</b>: in a header row, an empty cell right after a cell merges with it, e.g. <code>| Monday|| Tuesday||</code> (two days, two columns each). A second dashed line <code>|---|---|</code> below a row makes that row a header row too. In the body an empty cell is just an empty cell, and the main lines of the header run through all the rows.</li>
        <li><b>Paste from Word, web or Excel</b>: headings, bold/italic, links, lists and tables are kept (converted to Markdown). </li>
        <li><b>Tables</b>: <b>Insert ▸ Table</b> in the toolbar adds one; type in the cells. <b>Tab</b> goes to the next cell (after the last one it adds a row), <b>Enter</b> starts a new line in the cell. With the cursor inside, the toolbar shows a <b>Table</b> menu to add and delete rows and columns or delete the table; it stays open, so you can add several. The alignment menu sets the column.</li>
        <li><b>Delete or archive</b>: hover a document in the Write list and click <b>⋯</b> (or use ⋯ inside the document). Archive tidies it away; only its creator can delete it, and the others keep a read-only copy until they remove it.</li>
        <li><b>History</b>: save named versions or restore an earlier one. <b>Export</b>: PDF, Word, Markdown or text.</li>
        <li><b>Live writing</b>: you see what the others write <b>letter by letter</b>. About ten seconds after two people open the same document, their computers connect directly to each other, encrypted (hold the mouse on a name at the top to check). Some networks block direct connections: then the text goes through GitHub and appears a few seconds later, up to about 10 seconds if someone types for many minutes without a break. Everyone needs PaperShelf 4.46 or later. With a direct connection the others could see your internet address (IP), as in a video call.</li></ul>
      <p><b>Who is online</b>: in the Lab, on the group's page and in the list of documents, a green dot marks the people who have PaperShelf on their screen. Readers appear too, if they have connected a GitHub account. You can turn it off for yourself, together with the direct connection: ⚙︎ Settings → 👥 Groups.</p>

      <h4>Lab</h4>
      <p>Pick a group on the left, or the Overview (your open tasks everywhere).</p>
      <ul><li><b>Posts</b>: idea, experiment, question, result, decision, protocol or note. Comment, 👍 support, 📌 pin, address to people with <b>📨 For</b> or ＠. Decisions are listed separately.</li>
        <li><b>Home</b> (the first tab of a group): the plans and tasks, with the documents being written and the latest ideas on top. A plan groups tasks with a goal, deadline and people in charge; start from an experiment or paper template. The board has <i>Doing / To do / Done</i>: drag a task to another column, up or down in its own, onto a plan, or onto a day of the small calendar to set its deadline (or right-click it). Open a task for its checklist, notes, people and deadline – it saves as you type.</li>
        <li><b>Tasks in documents</b>: in a shared document, tick <i>Make it a task</i> in the box of a comment (also without writing anything), choose who it is for and a deadline. It shows on the comment, in the calendar, and under <i>Needs you</i> on the Home page of the person it is for. Resolving the comment completes the task. <i>Make a task</i> on an existing comment does the same.</li>
        <li><b>Calendar</b> (<i>Calendar</i> on the left of Lab, for all groups; the Home of a group has a small one with <i>New event</i>): month, week and agenda views with the group's <b>events</b> (experiments, meetings, deadlines) and the deadlines of its tasks and plans. <b>＋ New event</b> (or click a day; drag an event or a deadline to another day to move it): date, time, place, who, description, a <b>reminder</b> and a <b>discussion</b> post created for it (so the group can talk about the experiment before and after). <b>Reminders</b> appear as a notification while PaperShelf is open, and through the system when it runs in the background. <b>Export (.ics)</b> or <i>Add to my calendar</i> sends events to Apple Calendar, Google Calendar or Outlook, which then alert you even when PaperShelf is closed.</li>
        <li><b>Archive</b> tidies finished plans and tasks away without deleting. <b>⤓ Report</b> exports the whole lab as Markdown.</li></ul>
      <p class="muted">🔔 tells you when others post, comment or give you a task. Everything travels in the members' private GitHub gists (within seconds between people who are online, otherwise every 15 minutes or with ⟳) and, while two people have the same document open, directly between their computers.</p>`},

    {id: 'sync', icon: '💻', title: 'Sync between computers', html: () => `
      <p>Keep the same library on all <b>your</b> computers (Mac and Windows) through a <b>private</b> GitHub repository only you can see. One computer? You don't need this. Sharing with others is <a href="#" data-help="sharing">Groups</a>.</p>
      <h4>First time (about 5 minutes)</h4>
      ${step(1, 'A free <b>GitHub account</b>: <a href="https://github.com/signup" target="_blank" rel="noopener">github.com/signup</a>.')}
      ${step(2, `A <b>private repository</b> named <code>papershelf-library</code>: <a href="https://github.com/new?name=papershelf-library&visibility=private&description=My%20PaperShelf%20library%20(private)" target="_blank" rel="noopener"><b>create it</b></a> (opens filled in), keep <b>Private</b>, leave README and licence <b>off</b>, click <b>Create repository</b>.`)}
      ${step(3, `A <b>token</b>, a password just for PaperShelf: <a href="https://github.com/settings/personal-access-tokens/new?name=PaperShelf&description=PaperShelf%3A%20sync%20my%20library%20and%20groups&expires_in=366&contents=write&gists=write" target="_blank" rel="noopener"><b>create it</b></a> (opens filled in). Under <i>Repository access</i> choose <i>Only select repositories → papershelf-library</i>, then <b>Generate token</b> and copy it (shown once; it starts with <code>github_pat_</code>).`)}
      ${step(4, `${isMac() ? '<b>Git</b> must be installed. If PaperShelf says it is missing: open Terminal, type <code>xcode-select --install</code>, accept.' : '<b>Git</b> must be installed. If PaperShelf says it is missing, install it from <a href="https://git-scm.com/download/win" target="_blank" rel="noopener">git-scm.com</a> (default options) and restart PaperShelf.'}`)}
      ${step(5, '<b>Settings → My computers</b>: paste the token and the repository address → <b>Test</b> → <b>Save</b>.')}
      <p>On every other computer: install PaperShelf and do step 5 with the same repository.</p>
      <div class="h-live" id="h-sync-live"><button class="btn small" id="h-sync-test">Test my current settings</button> <span id="h-sync-res" class="muted small"></span></div>
      <h4>Every day</h4>
      <ul><li>Press <b>⟳</b>, or tick <i>Sync automatically</i> (at start and every 20 minutes). If two computers change the same paper, the latest change wins.</li>
        <li><b>PDFs</b> are off by default. On: GitHub works best under ~1 GB (≈400 papers) and refuses files over 100 MB.</li></ul>
      <details class="help"><summary>Token for Groups only</summary>
        <p>If you don't sync, <a href="https://github.com/settings/personal-access-tokens/new?name=PaperShelf%20groups&description=PaperShelf%3A%20groups&expires_in=366&gists=write" target="_blank" rel="noopener"><b>create a token with only the Gists permission</b></a> and paste it in <b>Settings → Groups → Connect</b>. An older token without Gists: GitHub → Settings → Developer settings → Fine-grained tokens → <b>Edit</b> → Account permissions → <b>Gists: Read and write</b>. Tokens expire after a year; make a new one the same way.</p></details>
      <h4>Problems</h4>
      <table class="h-table"><tr><th>Message</th><th>What to do</th></tr>
        <tr><td>Git is not installed</td><td>Step 4, then press ⟳.</td></tr>
        <tr><td>GitHub refused access</td><td>Token wrong, expired, or without this repository: make a new one.</td></tr>
        <tr><td>Repository not found</td><td>Copy the address again from the repository page.</td></tr>
        <tr><td>⟳ is red</td><td>Hold the mouse on it to read the last error.</td></tr></table>`},

    {id: 'updates', icon: '⬆️', title: 'Install & update', html: () => `
      <h4>Two separate folders</h4>
      <ul><li><b>The app</b>: <code>${esc(state.appDir || '')}</code></li>
        <li><b>Your library</b>: <code>${esc(state.dataDir || '~/PaperShelf')}</code> (database, PDFs, settings). Back this folder up (Time Machine, File History).</li></ul>
      ${warn('Never put one folder inside the other. Updating the app never touches your library.')}
      <h4>Updates</h4>
      <p>By default PaperShelf checks GitHub at start-up (an anonymous request) and installs a new version before it opens, keeping a backup. Switch this off in <b>Settings → General → Updates</b>; then a <b>⬆ Update</b> button appears and you choose when.</p>
      <p><b>Check for updates</b> (at the bottom of Home, or in Settings), <b>⬆ Update</b> and <b>⟳</b> need one click: a bar next to the name of PaperShelf shows the progress, then PaperShelf restarts by itself and comes back to where you were. What you write in documents is saved first; if a window is open or a comment is not sent yet, it waits for you.</p>
      <details class="help"><summary>If something goes wrong</summary>
        <ul><li><b>No internet</b>: download the zip from the project's Releases page and use <b>Install from a zip file…</b> in the update window.</li>
          <li><b>Going back</b>: every update leaves a zip of the previous version in <code>${esc(state.dataDir || '~/PaperShelf')}/backups</code>. Close PaperShelf, unzip, start that copy.</li>
          <li><b>By hand</b>: replace the app folder with the new one and start it again. With <code>git clone</code>, the start file runs <code>git pull</code> by itself.</li></ul></details>`},

    {id: 'privacy', icon: '🛡', title: 'Privacy, keys & help', html: () => `
      <h4>Privacy</h4>
      <ul><li>PaperShelf answers only to your computer. Library, private notes, highlights, profiles and settings stay in your library folder – and in your own private GitHub repository if you sync.</li>
        <li>Online services get only what a lookup needs: a DOI, a title, the name or ORCID iD you search, topics you watch. Your e-mail goes only to Unpaywall, and only if you enter it.</li>
        <li>University logins happen on your university's page. Only official interfaces and legal open-access sources are used; Google Scholar only through a page you import yourself.</li>
        <li>Researcher profiles are public professional data, kept locally.</li></ul>
      <h4>Optional keys (Settings → PDFs &amp; sources)</h4>
      <table class="h-table"><tr><th></th><th>Helps with</th><th>Get it</th></tr>
        <tr><td><b>E-mail</b></td><td>Unpaywall: more free PDFs</td><td>Any address you use.</td></tr>
        <tr><td><b>OpenAlex key</b></td><td>10× more citation lookups</td><td>Free at <a href="https://openalex.org/settings/api" target="_blank" rel="noopener">openalex.org/settings/api</a>.</td></tr>
        <tr><td><b>CORE key</b></td><td>University repositories</td><td>Free at <a href="https://core.ac.uk/services/api" target="_blank" rel="noopener">core.ac.uk/services/api</a>.</td></tr></table>
      <h4>Common problems</h4>
      <dl class="h-faq">
        <dt>Mac: <code>start.command</code> “can't be opened”</dt><dd>Right-click → <b>Open</b> → <b>Open</b> (first time only).</dd>
        <dt>“Python 3 is not installed”</dt><dd>Install it from <a href="https://www.python.org/downloads/" target="_blank" rel="noopener">python.org</a> (Windows: tick “Add python.exe to PATH”).</dd>
        <dt>“PaperShelf is not running”</dt><dd>Start <code>start.command</code> / <code>start.bat</code> again and reload.</dd>
        <dt>“Could not reach …”</dt><dd>Adding papers, PDFs, citation data, profiles and sync need internet; the rest works offline.</dd>
        <dt>A downloaded PDF wasn't attached</dt><dd>Check the Downloads permission and the downloads folder in Settings. PDFs without a DOI ask which paper they belong to.</dd>
        <dt>Uninstall</dt><dd>Delete the app folder; delete the library folder only if you no longer want your library.</dd></dl>
      <p>Still stuck? Run the <a href="#" data-help="status">System check</a>.</p>`},

    {id: 'status', icon: '🩺', title: 'System check', html: () => `
      <p>What works and what needs attention on this computer.</p>
      <div id="h-diag" class="muted">Checking…</div>`},
  ];

  /* old topic names -> the page that now holds them */
  const ALIAS = {organising: 'adding', smart: 'adding', university: 'pdfs', reader: 'pdfs', 'journal-metrics': 'researchers', lab: 'sharing', notes: 'sharing',
    'gh-repo': 'sync', 'gh-token': 'sync', keys: 'privacy', troubleshooting: 'privacy'};

  let current = 'start';
  const root = () => $('#help');

  function render() {
    const sec = SECTIONS.find(s => s.id === current) || SECTIONS[0];
    root().innerHTML = `<div class="h-panel" role="dialog" aria-label="Help">
      <div class="h-top"><b>📘 PaperShelf guide</b><span class="muted small">version ${esc(state.version || '')}</span><span class="grow"></span><button class="btn small" id="h-close">Close ✕</button></div>
      <div class="h-body">
        <nav class="h-nav">${SECTIONS.map(s => `<a href="#" data-help="${s.id}" class="${s.id === sec.id ? 'on' : ''}"><span>${s.icon}</span>${esc(s.title)}</a>`).join('')}</nav>
        <article class="h-content" id="h-content"><h2>${sec.icon} ${esc(sec.title)}</h2>${sec.html()}</article>
      </div></div>`;
    $('#h-content').scrollTop = 0;
    if (sec.id === 'status') diagnostics();
  }
  async function diagnostics() {
    try {
      const d = await api('/api/diagnostics');
      $('#h-diag').outerHTML = `<table class="h-table">${d.checks.map(c => `<tr><td>${c.ok ? '✅' : '⚠️'}</td><td><b>${esc(c.name)}</b></td><td>${esc(c.detail)}${!c.ok && c.help ? ` <a href="#" data-help="${c.help}">How to set it up</a>` : ''}</td></tr>`).join('')}</table>
        <p class="muted small">App folder: <code>${esc(d.app_dir)}</code><br>Library folder: <code>${esc(d.data_dir)}</code></p>`;
    } catch (err) { $('#h-diag').textContent = err.message; }
  }
  async function testSync() {
    const out = $('#h-sync-res'); out.textContent = 'Testing…';
    if (!state.settings.sync_repo) { out.innerHTML = 'No repository set yet – do steps 1–3, then open ⚙︎ Settings.'; return; }
    try {
      const d = await api('/api/sync/test', {method: 'POST', body: {}});
      out.innerHTML = `<span style="color:var(--ok)">✓ Connection works${d.empty ? ' (the repository is still empty – press ⟳ to send your library)' : ''}.</span>`;
    } catch (err) { out.innerHTML = `<span style="color:var(--danger)">✗ ${esc(err.message)}</span>`; }
  }

  function open(id) {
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
