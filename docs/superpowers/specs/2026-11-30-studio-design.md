# Studio: design

Date: 2026-11-30. Status: draft for the owner's approval.

## Intent: what it is and why

Studio is a single workspace for one document. You open a PDF or a Word file once, and its pages stay in view as a board of thumbnails, with the tools arranged around it. You pick a tool, use it on the pages in place, see the result at once, and undo anything. **Nothing downloads until you press Download at the end, and then exactly one file downloads.**

Today Nebula has a separate page for each tool. "Keep going with this file" passes a result on to the next tool, but every step downloads a file, and you lose sight of the pages between steps. Workflow covers repeated, planned-ahead runs. Studio covers hands-on work on one document.

It is modelled on PDFCraft's Studio ("Rotate, watermark, compress, sign, and organize pages … in a single in-place view"). The owner wants it nicer, more optimised and smoother than that, plus three features that set Nebula apart:
- a leak check before download;
- a timeline of changes;
- saving the session as a Workflow.

There is also a tutorial.

## Goals

1. **Its own page at `/studio`** (`studio.html`), built like `privacy.html` and `about.html`, with the same nav, footer and `assets/shell.js`. Link it from the nav and the home page.
2. **Open one PDF or `.docx`.** A `.docx` is converted to PDF on open, using the existing `word2pdf` tool through `captureRun()`. Other file types are refused with a clear message. Studio is for PDF and Word only.
3. **Page board.** The middle of the screen shows a grid of page thumbnails.
   - **Selecting pages:**
     - click selects a page;
     - Shift-click selects a run of pages;
     - Cmd- or Ctrl-click adds or removes one page;
     - Cmd- or Ctrl-A selects all pages.
   - **Moving pages:** drag pages to reorder them. Dragging works with a mouse, on touch screens and from the keyboard.
   - **Large view:** double-click (or double-tap) a page to open it large. Placing things on a page happens in the large view: signatures, redaction boxes and checking marks.
4. **Tools around the board.**
   - **Where they sit:** in a rail on the left on desktop, and in a bar along the bottom on a phone.
   - **The tools:**
     - **Turn:** rotates the selected pages by 90° left or right, or 180°.
     - **Delete:** removes the selected pages.
     - **Reorder:** by dragging on the board, plus "Move to start" and "Move to end" for the selected pages.
     - **Add pages:** inserts pages from another PDF or `.docx` after the selection, or at the end.
     - **Sign:** has the same Draw, Type and Upload modes as Sign PDF. Click the large page to place the signature, then drag or resize it.
     - **Watermark:** applies text to the whole document, with the same choices as the Watermark tool: text, direction, colour and strength.
     - **Page numbers:** applies to the whole document, with the same choices as Add page numbers.
     - **Redact:** you drag black boxes on the large page. This is true redaction, so the page is rebuilt as an image when the file is built. The upgraded "advanced" Redact is a separate project that comes later. Studio's Redact must be easy to swap for it.
5. **One working copy, with undo.**
   - **Top bar:** the file name, the page count, Undo, Redo and Download.
   - **Keyboard:** Cmd- or Ctrl-Z undoes; Shift-Cmd-Z or Ctrl-Y redoes.
   - **The two whole-document settings:** Watermark and Page numbers. Each can be changed again or turned off, and each change is an undoable step.
6. **The cursor changes with the tool.** This is the system cursor only. No element follows the mouse; the custom cursor was removed on 2026-11-28, and that decision stands.

   | Situation | Cursor |
   |---|---|
   | Board, nothing active | `default` |
   | Over a page you can pick up | `grab` |
   | Dragging pages | `grabbing` |
   | Redact | `crosshair` |
   | Sign | a pen image via `cursor: url(...) x y, crosshair` |
   | Watermark preview or page numbers | a stamp image via `cursor: url(...)`, falling back to `copy` |
   | Over a mark you can move | `move` |
   | Over a resize handle | `nwse-resize` |
   | Working | `progress` |

7. **Each button's icon matches its job.** Every Studio button shows an icon for what it does:
   - Redact shows the eye-off icon;
   - Turn shows the rotate icon;
   - Sign shows the signature icon;
   - Download shows the download icon, and only Download does.

   Studio does not reuse the site-wide down-arrow on its action buttons. Fixing the rest of the site is the separate "task icons" project.
8. **Download dialog.**
   - **Format:** PDF or Word. Word uses the existing `pdf2word` tool through `captureRun()`, with Exact and Flowing offered, Exact by default.
   - **File name:** you can edit it before downloading.
   - **Compress:** optional, with the same levels as Compress PDF. It applies to PDF only.
   - **Password:** optional. It applies to PDF only and is never stored.
   - **Order of events:** the leak check runs first (goal 9). Then the file is built and exactly one file downloads.
9. **Leak check (unique feature 1).** Before the file is built for download, Studio checks the document as it will be. Everything runs on the device.
   - **What it finds:**
     - email addresses, phone numbers and card numbers (`FIND_PRESETS`, `findMatches`);
     - comments, notes and markup (`ANNOT_KINDS`);
     - document metadata such as author, creator, producer and title (`readMeta`);
     - form fields that still hold answers.
   - **How it shows them:** each finding appears in a list with its page. Clicking a finding opens that page large, with the finding highlighted.
   - **Fixes for text found on a page:** "Black it out" adds a Redact step, so it can be undone and appears in the timeline. "Keep" leaves it.
   - **Fixes for comments, metadata and form answers:** "Remove" and "Keep". These removals are applied when the file is built, and they are undoable steps too.
   - **Shortcuts:** "Fix all" and "Download without checking".
   - **When nothing is found:** it says so and goes straight on to Download.
10. **Timeline (unique feature 2).** A strip shows every step in order. Each entry has a small thumbnail of the page it changed (or of page 1 for whole-document steps) and a short label, such as "Turned pages 3–4" or "Signed page 2".
    - **Jumping:** clicking a step moves the document back to that point, exactly like undoing to it.
    - **Previewing:** pressing and holding a step, or hovering it, previews the board at that point without moving there.
    - **Changing history:** a new change made after jumping back drops the later steps, as undo does.
    - **Comparing:** "Compare" shows the page you're on as it was originally, next to how it is now.
11. **Save as Workflow (unique feature 3).** This turns the session's whole-document steps into a Workflow saved under the `nebula-workflow` key in local storage, in the `{id, v}` format Workflow already reads. It covers:
    - Watermark;
    - Page numbers;
    - turning every page;
    - Compress from the Download settings;
    - Protect from the Download settings, without the password.

    Steps tied to particular pages, such as moving page 5, a signature or a redaction box, can't carry over to another file. They are listed as "left out". The button offers to open Workflow afterwards.

    Saving replaces the current Workflow, so if one exists, a confirmation shows it first.
12. **Tutorial.**
    - **When it runs:** the first visit to `/studio` offers a guided tour, about seven steps long, on a built-in sample PDF. The sample is made in the browser with pdf-lib; there is no extra file to download.
    - **What it covers:** each step highlights one area and says what it does, in this order:
      1. the board;
      2. selecting and dragging;
      3. the tool rail;
      4. the cursor changing;
      5. undo and the timeline;
      6. the leak check;
      7. Download.
    - **Controls:** Next, Back and Skip, the arrow keys and Esc. A "?" button in the top bar replays it.
    - **Remembering:** a local-storage flag records that the tour was seen.
    - **Reduced motion:** the tour respects the site's reduced-motion ("calm") setting.
    - **Empty Studio:** it also offers "Try it with a sample file".
13. **Smooth everywhere.**
    - A 100-page PDF stays responsive on a mid-range phone.
    - Thumbnails render lazily, only as they scroll into view, using an IntersectionObserver.
    - Rotation and reordering are CSS transforms. Reordering animates with the "FLIP" technique; there are no layout-changing animations.
    - Thumbnails are rendered at a capped resolution.
    - The large view renders at higher resolution only when it is opened.
    - When rendering finishes, its memory is released.
14. **It looks like Nebula, only better.** It follows the existing design language, using `nebula.css` tokens, both themes and the motion rules, with extra care for Studio's own layout.

## Non-goals

- Images, Excel, PowerPoint or text files in Studio. Merge and the converters already cover those.
- Editing the PDF's existing text. The separate Edit text tool does that.
- More than one document open at once, or tabs.
- Cloud saving, sharing or collaboration. Nothing is ever uploaded.
- The "advanced" Redact. That is a later project; Studio gets solid box redaction now.
- Fixing every tool's button icon across the site. That is the separate "task icons" project.
- Keeping a session after the tab closes. If you close the tab, the work is gone. A "leave this page?" warning shows while there are unsaved changes.

## Anti-goals (a failure even if it works)

- **Any download before the final Download,** or more than one file for a single Download.
- **Feeling slow or janky:**
  - visible lag when turning, deleting, dragging or undoing;
  - thumbnails flashing as they are redrawn;
  - the page jumping around.
- **Previews that don't match the file:**
  - a stamp, signature or number in a different place, size or rotation from the downloaded file;
  - a redaction that looks done in Studio but is still recoverable in the file.
- **A custom cursor element following the mouse.**
- **Uploading anything.** The page must keep showing "Nothing is uploaded".

## Constraints

- **Plain HTML, CSS and JavaScript.**
  - There is no build step or framework.
  - Classic scripts share top-level globals. Their load order is engine.js, then tools-image.js, tools-ai.js, tools-more.js, shell.js and app.js. `app.js` belongs to the home page and is not loaded on `studio.html`.
  - Libraries load from CDNs on demand with `need()`.
- **Reuse existing code.** Where it exists, use it rather than copying it:
  - for drawing: `frame`, `drawLabel`;
  - for signatures: `padInit`, `padImage`, `sigType`, `sigUpload`;
  - for finding text: `findPatterns`, `FIND_PRESETS`, `findMatches`;
  - for annotations and metadata: `ANNOT_KINDS`, `dropAnnots`, `bakeAnnotation`, `readMeta`;
  - for building pages: `pageJpeg`, `addImagePage`;
  - for running and converting: `captureRun`, `convertToPdf`;
  - for rendering: `openView`, `renderPage`.

  The watermark and page-number drawing currently live inside those tools' `run()` functions. Move them into shared helpers that both the tools and Studio call, so the drawing exists in one place.
- **Version bumps.** After any asset edit, bump `?v=N` in every HTML page (currently v=57). With `studio.html` there are four pages. Assets are cached as immutable for a year, and the service worker serves them cache-first.
- **Service worker.** `sw.js` caches `./` on install and fetches pages fresh when online, so `/studio` works offline once visited. Check this.
- **Keep the spec off the site.** Vercel serves the repository root, so add a `.vercelignore` with `docs/` so specs like this one aren't published.
- **Accessibility.**
  - Everything works from the keyboard: board navigation, moving pages, every tool, the tutorial and the dialogs.
  - Focus is visible.
  - Buttons have labels.
  - Results are announced with `aria-live`.
- **Testing.** Test in the browser on localhost, at desktop size and at phone width (375 px), and again on the live site after deploying. Never type a real password on the live site; use test values on localhost only.

## Approaches considered

- **A. A list of changes over the original (chosen).**
  - **How it works:** Studio keeps the original file plus a list of changes. Thumbnails are drawn once, and changes appear on top of them instantly. Undo moves a pointer back through the list. The real PDF is built only at Download.
  - **Trade-off:** it is fast and smooth even for big files on phones, and the timeline and Save as Workflow fall out of it almost for free. The cost is that Studio draws its own previews of stamps, signatures and numbers, and they must match the built file exactly.
  - **Why the owner chose it:** "it makes sense". Smoothness is a core goal.
- **B. A real new copy after every change.** Each action runs the existing tool on the whole file, and undo restores the previous copy.
  - **Pros:** previews are always exact, and it reuses the tools directly.
  - **Cons:** it takes a second or more per click on big files, and memory grows with each undo step. That works against "smooth". Rejected.
- **C. A mix of the two.** Page changes would use the list, while marks are applied for real. That means two undo systems to keep in step. Rejected as more code and more risk.

## Decided

**State.** The original PDF's bytes, plus any added files' bytes, are each opened once with pdf.js for rendering.

**Pages have stable ids.** Each page is `{ id, src: { file, page }, rot }`. Marks attach to a page `id`, so they follow the page when it moves.

**Edits.** Each edit is a small object. The kinds are:
- `turn {ids, by}`
- `delete {ids}`
- `move {ids, before}`
- `add {file, pages, after}`
- `sign {pageId, box, image}`
- `redact {pageId, box}`
- `watermark {settings | null}`
- `numbers {settings | null}`
- `cleanMeta`
- `dropAnnots {kinds}`
- `clearForms`

The current state is the result of replaying the edits from the original up to the pointer. Use a cache so the replay isn't repeated from scratch on every change.

**Boxes are fractions of the page** (0 to 1), measured in the page's displayed orientation. This is the same convention the Sign and Redact tools' stage already uses, converted with `frame(page).at()` at build time.

**Building the file at Download:**
1. Copy the pages in order with pdf-lib.
2. Apply rotations.
3. Draw signatures, the watermark and page numbers with the shared helpers.
4. Rebuild any page with a redaction as an image with black boxes, as the Redact tool does.
5. Apply metadata, annotation and form clean-ups.
6. Compress and protect if chosen.
7. Convert to Word if chosen.
8. Call `save()` once.

**Previews:**
- **Thumbnails:** each is rendered from its source page and rotated with CSS.
- **Marks:** signatures, redaction boxes, the watermark text and page numbers are drawn as positioned overlays. The watermark and numbers are sized with the same font metrics as the build (Helvetica), so they match.
- **Checking the match:** a test compares the preview and the built file for a stamped, numbered, signed and rotated page.

**Cursor:** per the table in goal 6, using system cursors and CSS `url()` cursor images.

**Leak check:** runs on the built PDF before compression or encryption, using the existing finders. Its fixes become ordinary edits.

**Save as Workflow:** writes to `nebula-workflow` in the format Workflow already uses.

**Tutorial:** a first-visit guided tour on an in-browser sample PDF, replayable from "?".

## Left to the builder

- **Visual details:**
  - the exact layout and proportions;
  - spacing;
  - the colours of the selection and drop indicators;
  - the timeline's look;
  - the tutorial's spotlight style;
  - the artwork for the pen and stamp cursor images.

  They must follow `nebula.css` tokens and look right in both themes.
- **File structure.** The suggestion is `assets/studio.js` plus a Studio section in `nebula.css` or a `studio.css` file. Shared helpers move into whichever existing file they belong to.
- **Keyboard shortcuts** beyond the ones named here.
- **Thumbnail resolution** and the timing of lazy rendering.
- **Tutorial wording,** in Nebula's plain voice.
