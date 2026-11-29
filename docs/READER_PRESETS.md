# Export Profiles Guide

**English** | [Português](pt/READER_PRESETS.pt.md)

**WebPullBook** includes **Export Profiles** (available in both the main **Series** panel and at the top of **Settings**). Profiles are **format-independent presets** — picking a profile never overrides your selected Output Format (`EPUB`, `PDF`, `HTML`, `Markdown`, or `TXT`), and switching output formats preserves your active profile.

Profiles are **fixed presets** and cannot be edited directly. Whenever you change **any** export or extraction setting under **Settings** (even one a profile does not control, such as request delay), the selector switches to **Custom** and stays there until you pick a profile again. Changing **Interface Language**, **Interface Theme**, or **Output Format** keeps your selected profile intact.

Each profile configures: EPUB version, pop-up footnotes, cover JPEG conversion, image compression and max resolution, image format/quality, skip images, font, text alignment, line height, and paragraph indent. The selector lists profiles in this order: Standard, Compact, Text Only, Compatibility, Custom.

---

## Profile Comparison

| Profile | EPUB Standard | Pop-up Footnotes | Cover JPEG | Image Optimization | Max Resolution | Text Alignment | Recommended For |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Standard** (`standard`) | EPUB 3 | Yes | Yes | Original (uncompressed) | Original | Justified | Phones, tablets, desktop readers, HTML/PDF/MD/TXT with original media quality |
| **Compact** (`compact`) | EPUB 3 | Yes | Yes | Compressed JPEG (85%) | 1200px | Justified | E-Ink readers (Kobo, Kindle via Calibre, PocketBook) & lightweight HTML/PDF exports |
| **Text Only** (`textonly`) | EPUB 3 | Yes | Yes | Images skipped | — | Justified | Text-only books across EPUB, PDF, HTML, Markdown (no image links), and TXT |
| **Compatibility** (`compat`) | EPUB 2 | No | Yes | Compressed JPEG (85%) | 1200px | Justified | Classic *Send to Kindle* and older EPUB 2 devices (Sony Reader, early Nook) |
| **Custom** (`custom`) | User-defined | User-defined | User-defined | User-defined | User-defined | User-defined | Activated automatically when any export or extraction setting is edited |

---

## How Profiles Apply Across Formats

1. **EPUB (`.epub`):**
   - **Standard:** EPUB 3 with pop-up footnotes and full-resolution inline images.
   - **Compact:** EPUB 3 with pop-up footnotes and JPEG images resized to 1200px for smaller files on e-readers.
   - **Text Only:** EPUB 3 without chapter images (cover preserved if present).
   - **Compatibility:** Classic EPUB 2.0.1 (`toc.ncx`, XHTML 1.1, no pop-up `<aside>`) with 1200px JPEG images for maximum legacy compatibility.
2. **Print-to-PDF & Single-File HTML (`.pdf` / `.html`):**
   - **Standard:** Embeds original inline images and cover.
   - **Compact / Compatibility:** Resizes and compresses embedded images (max 1200px JPEG) to prevent multi-megabyte HTML files and speed up PDF printing.
   - **Text Only:** Omits inline chapter images completely.
3. **Markdown & Plain Text (`.md` / `.txt`):**
   - **Standard / Compact / Compatibility:** Exports clean narrative text (with image links in Markdown).
   - **Text Only:** Strips inline image references cleanly for pure-text output.
