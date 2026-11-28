# Reader Profiles Guide

**English** | [Português](pt/READER_PRESETS.pt.md)

**WebPullBook** includes **Reader Profiles** (available both in the main **Series** tab and at the top of **Settings**). Each profile configures multiple technical settings at once—everything a profile changes can also be inspected and adjusted individually under **Settings**.

Profiles are **fixed presets** and cannot be edited. Whenever you change **any** export or extraction setting under **Settings** (even one a profile does not control, such as the request delay), the selector switches to **Custom** and stays there until you pick a profile again. Changing **Interface Language** or **Interface Theme** keeps your selected profile intact. Picking a profile fills in all of its options at once.

Each profile sets the same group of Settings: EPUB standard, pop-up footnotes, cover JPEG, image optimization and resolution, image format/quality, skip images, font, text alignment, line height, and paragraph indent. Picking a profile (from the **Series** tab or from **Settings**) updates all of those fields on screen. The selector lists profiles in this order: Modern Default, Kobo & E-Readers, Kindle (Modern), Kindle (Legacy), Text Only, Legacy Default, Custom.

---

## Profile Comparison

| Profile | EPUB Standard | Pop-up Footnotes | Cover JPEG | Image Optimization | Max Resolution | Text Alignment | Recommended For |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **Modern Default** (`modern`) | EPUB 3 | Yes | Yes | Original (uncompressed) | Original | Justified | Phones, tablets, Apple Books, Thorium, Calibre Viewer |
| **Kobo & E-Readers** (`kobo`) | EPUB 3 | Yes | Yes | Compressed JPEG | 1080px | Justified | Kobo (including Clara/Libra Colour), Tolino, PocketBook |
| **Kindle (Modern)** (`kindle-modern`) | EPUB 3 | Yes | Yes | Compressed JPEG | 1200px | Justified | Calibre KFX/AZW3 conversion via USB, Kindle Colorsoft, modern apps |
| **Kindle (Legacy)** (`kindle`) | EPUB 2 | No | Yes | Compressed JPEG | 1200px | Justified | *Send to Kindle* email/web/app (compatible with Amazon's cloud converter) |
| **Text Only** (`textonly`) | EPUB 3 | Yes | Yes | Images skipped | — | Justified | Text-only books without inline images |
| **Legacy Default** (`legacy`) | EPUB 2 | No | Yes | Compressed JPEG | 1080px | Justified | Older Sony Reader, early Nook, CoolReader, legacy firmwares |
| **Custom** (`custom`) | User-defined | User-defined | User-defined | User-defined | User-defined | User-defined | Activated automatically when any export or extraction setting is edited |

---

## Which Profile Should I Choose?

1. **Sending directly to Amazon (*Send to Kindle* by email, web, or app)?**
   Use **Kindle (Legacy)**. Amazon's cloud converter can reject certain EPUB 3 XML/HTML5 tags over email; classic **EPUB 2** avoids conversion rejections while optimizing images to 1200px for 300 PPI Paperwhite and Colorsoft displays.
2. **Transferring to Kindle via Calibre (USB → KFX/AZW3)?**
   Use **Kindle (Modern)** so Calibre receives a full **EPUB 3** source with semantic navigation and **EPUB 3 Pop-up Footnotes**.
3. **Reading on Kobo, Tolino, or PocketBook?**
   Use **Kobo & E-Readers** — EPUB 3 output with 1080px image optimization and full color preserved on color E-Ink screens.
4. **Reading on mobile apps or desktop?**
   Use **Modern Default** to keep original image quality and EPUB 3 features.
5. **Using an older e-reader that fails to open EPUB 3 files?**
   Use **Legacy Default** (classic EPUB 2.0.1 with `toc.ncx`, no SVG cover wrapper, and 1080px JPEG images to stay within low device RAM limits).
