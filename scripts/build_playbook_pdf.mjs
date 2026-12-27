#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const PLAYBOOK_DIR = path.join(ROOT_DIR, "docs", "playbook");
const MD_PATH = path.join(PLAYBOOK_DIR, "README.md");
const OUT_PDF = path.join(PLAYBOOK_DIR, "Vyuham_Chess_Playbook.pdf");
const OUT_HTML = path.join(PLAYBOOK_DIR, "Vyuham_Chess_Playbook.html");

async function loadPlaywright() {
  const candidates = [
    "playwright",
    "playwright-core",
    process.env.PLAYWRIGHT_DRIVER_PATH,
    "/opt/pyenv/versions/3.12.16/lib/python3.12/site-packages/playwright/driver/package/index.mjs",
  ].filter(Boolean);

  for (const mod of candidates) {
    try {
      const imported = await import(mod);
      if (imported.chromium) return imported;
      if (imported.default?.chromium) return imported.default;
    } catch {
      // try next
    }
  }
  const require = createRequire(import.meta.url);
  for (const mod of ["playwright", "playwright-core"]) {
    try {
      const reqMod = require(mod);
      if (reqMod.chromium) return reqMod;
    } catch {
      // ignore
    }
  }
  throw new Error("Could not load Playwright for PDF generation.");
}

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineFormat(text) {
  let out = escapeHtml(text);
  // Inline code
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>");
  // Bold + italic
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  // Italic
  out = out.replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  return out;
}

function embedImageAsDataUri(relPath) {
  const abs = path.resolve(PLAYBOOK_DIR, relPath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Missing playbook image: ${abs}`);
  }
  const ext = path.extname(abs).toLowerCase();
  const mime = ext === ".png" ? "image/png" : ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "application/octet-stream";
  const b64 = fs.readFileSync(abs).toString("base64");
  return `data:${mime};base64,${b64}`;
}

function parseMarkdownToHtml(md) {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks = [];
  let i = 0;

  // Skip the first H1 + subtitle line because we render an executive cover page
  while (i < lines.length && lines[i].trim() !== "---") {
    i += 1;
  }
  if (lines[i]?.trim() === "---") i += 1;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed === "---") {
      blocks.push('<hr class="section-rule" />');
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(escapeHtml(lines[i]));
        i += 1;
      }
      i += 1;
      blocks.push(`<pre class="code-block" data-lang="${escapeHtml(lang)}"><code>${codeLines.join("\n")}</code></pre>`);
      continue;
    }

    // Image line: ![alt](./images/foo.png)
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const alt = imgMatch[1];
      const src = embedImageAsDataUri(imgMatch[2]);
      const isMobile = imgMatch[2].includes("mobile");
      blocks.push(
        `<figure class="shot-card${isMobile ? " shot-mobile" : ""}">
          <div class="shot-frame">
            <img src="${src}" alt="${escapeHtml(alt)}" />
          </div>
          <figcaption>${inlineFormat(alt)} <span class="shot-file">${escapeHtml(path.basename(imgMatch[2]))}</span></figcaption>
        </figure>`,
      );
      i += 1;
      continue;
    }

    // Headings
    const hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length;
      const text = hMatch[2];
      const isMajor = level === 2;
      const isFeature = level === 3;
      const cls = isMajor ? ' class="h2-major"' : isFeature ? ' class="h3-feature"' : "";
      blocks.push(`<h${level}${cls}>${inlineFormat(text)}</h${level}>`);
      i += 1;
      continue;
    }

    // Table
    if (trimmed.startsWith("|") && i + 1 < lines.length && /^\|\s*[-:]+/.test(lines[i + 1].trim())) {
      const headers = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      i += 2; // skip separator
      const rows = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(
          lines[i]
            .trim()
            .slice(1, -1)
            .split("|")
            .map((c) => c.trim()),
        );
        i += 1;
      }
      blocks.push(
        `<div class="table-wrap"><table>
          <thead><tr>${headers.map((h) => `<th>${inlineFormat(h)}</th>`).join("")}</tr></thead>
          <tbody>${rows
            .map(
              (row) =>
                `<tr>${row.map((cell) => `<td>${inlineFormat(cell)}</td>`).join("")}</tr>`,
            )
            .join("")}</tbody>
        </table></div>`,
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(`<blockquote class="callout">${inlineFormat(quoteLines.join(" "))}</blockquote>`);
      continue;
    }

    // Unordered or ordered list (supporting 1 nested sub-list level)
    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const tag = ordered ? "ol" : "ul";
      const items = [];
      while (
        i < lines.length &&
        (/^[-*]\s+/.test(lines[i].trim()) ||
          /^\d+\.\s+/.test(lines[i].trim()))
      ) {
        const rawLine = lines[i];
        const indent = rawLine.match(/^(\s*)/)[1].length;
        const content = rawLine.trim().replace(/^(?:[-*]|\d+\.)\s+/, "");
        if (indent >= 2 && items.length > 0) {
          items[items.length - 1].sub.push(content);
        } else {
          items.push({ text: content, sub: [] });
        }
        i += 1;
      }
      const listHtml = items
        .map((it) => {
          const subHtml =
            it.sub.length > 0
              ? `<ul class="sub-list">${it.sub.map((s) => `<li>${inlineFormat(s)}</li>`).join("")}</ul>`
              : "";
          return `<li>${inlineFormat(it.text)}${subHtml}</li>`;
        })
        .join("");
      blocks.push(`<${tag} class="md-list">${listHtml}</${tag}>`);
      continue;
    }

    // Paragraph
    const paraLines = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("#") &&
      !lines[i].trim().startsWith("|") &&
      !lines[i].trim().startsWith(">") &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("![") &&
      lines[i].trim() !== "---" &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    if (paraLines.length > 0) {
      blocks.push(`<p>${inlineFormat(paraLines.join(" "))}</p>`);
    }
  }

  // Group feature sections starting with <h3 class="h3-feature"> up to their figure so each stays visually cohesive
  const grouped = [];
  for (let idx = 0; idx < blocks.length; idx += 1) {
    if (blocks[idx].startsWith('<h3 class="h3-feature">')) {
      const cardParts = [blocks[idx]];
      let j = idx + 1;
      while (
        j < blocks.length &&
        !blocks[j].startsWith('<h3 class="h3-feature">') &&
        !blocks[j].startsWith('<h2 class="h2-major">') &&
        !blocks[j].startsWith('<hr class="section-rule"')
      ) {
        cardParts.push(blocks[j]);
        j += 1;
      }
      grouped.push(`<section class="feature-section">${cardParts.join("\n")}</section>`);
      idx = j - 1;
    } else {
      grouped.push(blocks[idx]);
    }
  }
  return grouped.join("\n");
}

function buildDocumentHtml(bodyHtml) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>Vyuham Chess — Feature Playbook</title>
  <style>
    @page {
      size: A4;
      margin: 14mm 12mm 14mm 12mm;
      background: #0F172A;
    }
    @page :first {
      margin: 0;
    }
    * {
      box-sizing: border-box;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #0F172A;
      color: #E2E8F0;
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
      font-size: 9.5pt;
      line-height: 1.5;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
      font-variant-numeric: tabular-nums;
    }

    /* Executive Cover Page */
    .cover {
      width: 210mm;
      height: 297mm;
      background: radial-gradient(circle at 85% 15%, rgba(245, 158, 11, 0.16), transparent 45%),
                  radial-gradient(circle at 15% 88%, rgba(30, 41, 59, 0.9), transparent 55%),
                  #0F172A;
      padding: 36mm 22mm 28mm 22mm;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      page-break-after: always;
      position: relative;
    }
    .cover-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      border: 1px solid rgba(245, 158, 11, 0.45);
      background: rgba(245, 158, 11, 0.12);
      color: #FBBF24;
      font-size: 9pt;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      padding: 6px 14px;
      border-radius: 999px;
      width: fit-content;
    }
    .cover-title {
      font-size: 38pt;
      line-height: 1.08;
      font-weight: 900;
      color: #F8FAFC;
      margin: 18px 0 14px 0;
      letter-spacing: -0.02em;
    }
    .cover-title span {
      color: #F59E0B;
    }
    .cover-subtitle {
      font-size: 13pt;
      line-height: 1.5;
      color: #CBD5E1;
      max-width: 145mm;
      margin: 0;
    }
    .cover-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 12px;
      margin-top: 28px;
    }
    .cover-stat {
      background: #1E293B;
      border: 1px solid #334155;
      border-radius: 12px;
      padding: 14px 16px;
    }
    .cover-stat strong {
      display: block;
      font-size: 20pt;
      font-weight: 800;
      color: #F59E0B;
      line-height: 1.1;
    }
    .cover-stat span {
      font-size: 8.5pt;
      color: #94A3B8;
      font-weight: 600;
    }
    .cover-toc {
      background: rgba(30, 41, 59, 0.72);
      border: 1px solid #334155;
      border-left: 4px solid #F59E0B;
      border-radius: 10px;
      padding: 16px 20px;
      margin-top: 20px;
    }
    .cover-toc h4 {
      margin: 0 0 8px 0;
      font-size: 8.5pt;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: #FBBF24;
    }
    .cover-toc ul {
      margin: 0;
      padding: 0;
      list-style: none;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px 16px;
      font-size: 9pt;
      color: #CBD5E1;
    }
    .cover-footer {
      display: flex;
      justify-content: space-between;
      align-items: center;
      border-top: 1px solid #334155;
      padding-top: 14px;
      font-size: 8.5pt;
      color: #94A3B8;
    }
    .cover-footer .swatches {
      display: inline-flex;
      gap: 6px;
      align-items: center;
    }
    .swatch {
      width: 12px;
      height: 12px;
      border-radius: 3px;
      border: 1px solid #475569;
      display: inline-block;
    }

    /* Main Content */
    .content {
      padding: 0;
    }
    .h2-major {
      font-size: 16pt;
      font-weight: 800;
      color: #F8FAFC;
      border-bottom: 2px solid #F59E0B;
      padding-bottom: 5px;
      margin: 18px 0 10px 0;
      page-break-after: avoid;
    }
    .h3-feature {
      font-size: 12pt;
      font-weight: 800;
      color: #FBBF24;
      margin: 0 0 8px 0;
      page-break-after: avoid;
    }
    h3 {
      font-size: 11pt;
      font-weight: 700;
      color: #FBBF24;
      margin: 14px 0 6px 0;
      page-break-after: avoid;
    }
    p {
      margin: 0 0 7px 0;
      color: #CBD5E1;
    }
    strong {
      color: #F8FAFC;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 8.3pt;
      background: #0B1222;
      color: #FDE68A;
      border: 1px solid #334155;
      padding: 1px 4px;
      border-radius: 4px;
    }
    .section-rule {
      border: none;
      border-top: 1px solid #334155;
      margin: 14px 0;
    }
    .feature-section {
      background: #1E293B;
      border: 1px solid #334155;
      border-radius: 12px;
      padding: 14px 16px;
      margin: 0 0 14px 0;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .md-list {
      margin: 4px 0 8px 0;
      padding-left: 18px;
      color: #CBD5E1;
    }
    .md-list li {
      margin-bottom: 3px;
    }
    .sub-list {
      margin: 3px 0 4px 0;
      padding-left: 16px;
    }
    .callout {
      margin: 10px 0;
      padding: 10px 14px;
      background: rgba(245, 158, 11, 0.1);
      border: 1px solid rgba(245, 158, 11, 0.35);
      border-left: 4px solid #F59E0B;
      border-radius: 8px;
      font-size: 8.7pt;
      color: #E2E8F0;
      break-inside: avoid;
    }
    .code-block {
      background: #0B1222;
      border: 1px solid #334155;
      border-radius: 8px;
      padding: 10px 12px;
      overflow-x: hidden;
      white-space: pre-wrap;
      margin: 6px 0 10px 0;
      break-inside: avoid;
    }
    .code-block code {
      background: transparent;
      border: none;
      padding: 0;
      color: #E2E8F0;
      font-size: 8pt;
    }
    .table-wrap {
      margin: 8px 0 12px 0;
      border: 1px solid #334155;
      border-radius: 10px;
      overflow: hidden;
      break-inside: avoid;
    }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 7.9pt;
    }
    thead {
      background: #0B1222;
    }
    th {
      text-align: left;
      padding: 6px 8px;
      color: #FBBF24;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border-bottom: 1px solid #334155;
    }
    td {
      padding: 5px 8px;
      color: #CBD5E1;
      border-bottom: 1px solid rgba(51, 65, 85, 0.65);
      vertical-align: top;
    }
    tbody tr:nth-child(even) {
      background: rgba(15, 23, 42, 0.35);
    }
    .shot-card {
      margin: 10px 0 2px 0;
      background: #0F172A;
      border: 1px solid #334155;
      border-radius: 10px;
      padding: 8px;
      break-inside: avoid;
      page-break-inside: avoid;
    }
    .shot-frame {
      border-radius: 6px;
      overflow: hidden;
      border: 1px solid #1E293B;
      background: #0B1222;
    }
    .shot-card img {
      display: block;
      width: 100%;
      height: auto;
      max-height: 112mm;
      object-fit: contain;
    }
    .shot-mobile .shot-frame {
      max-width: 72mm;
      margin: 0 auto;
    }
    .shot-mobile img {
      max-height: 130mm;
    }
    figcaption {
      margin-top: 6px;
      font-size: 7.9pt;
      color: #94A3B8;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 8px;
    }
    .shot-file {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 7.2pt;
      color: #FBBF24;
    }
  </style>
</head>
<body>
  <section class="cover">
    <div>
      <div class="cover-badge">Vyuham Chess · Official Feature Playbook</div>
      <h1 class="cover-title">Structured Chess<br /><span>Mastery</span> Playbook</h1>
      <p class="cover-subtitle">
        A visual, end-to-end guide to every major route, split-trigger desktop submenu, mobile accordion workflow, offline tournament cache, and engine-backed training loop inside Vyuham Chess.
      </p>

      <div class="cover-grid">
        <div class="cover-stat">
          <strong>7+</strong>
          <span>Core Hubs &amp; Submenus</span>
        </div>
        <div class="cover-stat">
          <strong>15</strong>
          <span>Live Playwright Captures</span>
        </div>
        <div class="cover-stat">
          <strong>100%</strong>
          <span>Offline-Ready Engine &amp; Drills</span>
        </div>
      </div>

      <div class="cover-toc">
        <h4>Inside This Playbook</h4>
        <ul>
          <li>• Navigation &amp; Split-Trigger Submenu Map</li>
          <li>• 01. Executive Dashboard</li>
          <li>• 02–03. Opening Gates &amp; Pinned Repertoire</li>
          <li>• 04. Mistake Queue &amp; 1:3 Motif Ramp</li>
          <li>• 05. Threat Lab — 6-Step Loop</li>
          <li>• 06. Blunder DNA &amp; Calibration</li>
          <li>• 07–08. Opponent Scout &amp; Offline Cache</li>
          <li>• 09–10. Studies &amp; Memory Drills</li>
          <li>• 11. Analysis Studio &amp; Top Lines</li>
          <li>• 12–13. OTB OCR Import &amp; Games Ledger</li>
        </ul>
      </div>
    </div>

    <div class="cover-footer">
      <div><strong>Vyuham Chess</strong> · Feature &amp; Navigation Reference</div>
      <div class="swatches">
        <span class="swatch" style="background:#0F172A" title="#0F172A"></span>
        <span class="swatch" style="background:#1E293B" title="#1E293B"></span>
        <span class="swatch" style="background:#F59E0B" title="#F59E0B"></span>
        <span>#0F172A · #1E293B · #F59E0B</span>
      </div>
    </div>
  </section>

  <main class="content">
    ${bodyHtml}
  </main>
</body>
</html>`;
}

async function main() {
  const md = fs.readFileSync(MD_PATH, "utf8");
  const bodyHtml = parseMarkdownToHtml(md);
  const fullHtml = buildDocumentHtml(bodyHtml);
  if (process.argv.includes("--keep-html")) {
    fs.writeFileSync(OUT_HTML, fullHtml, "utf8");
  }

  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(fullHtml, { waitUntil: "load" });
    await page.waitForTimeout(300);
    await page.pdf({
      path: OUT_PDF,
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate:
        '<div style="width:100%;font-size:7px;color:#64748B;padding:0 12mm;display:flex;justify-content:space-between;font-family:sans-serif;"><span>Vyuham Chess — Feature Playbook</span><span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
      margin: {
        top: "12mm",
        right: "12mm",
        bottom: "13mm",
        left: "12mm",
      },
    });
  } finally {
    await browser.close();
  }

  const stat = fs.statSync(OUT_PDF);
  console.log(`Generated ${OUT_PDF} (${Math.round(stat.size / 1024)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
