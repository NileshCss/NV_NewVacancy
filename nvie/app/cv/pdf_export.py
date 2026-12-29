from __future__ import annotations

import html
import textwrap

from app.cv.builder import CVDocument

_CHAR_REPLACEMENTS = {
    "\u2013": "-",
    "\u2014": "-",
    "\u2018": "'",
    "\u2019": "'",
    "\u201c": '"',
    "\u201d": '"',
    "\u2022": "*",
    "\u20b9": "INR ",
    "\u00a0": " ",
}


def _to_pdf_ascii(text: str) -> str:
    out = text or ""
    for src, dst in _CHAR_REPLACEMENTS.items():
        out = out.replace(src, dst)
    out = out.encode("latin-1", errors="ignore").decode("latin-1")
    return out.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def render_ats_html(doc: CVDocument) -> str:
    """Single-column, ATS-safe, XSS-escaped HTML preview for the CV document."""
    esc = html.escape
    parts = [
        "<!doctype html><html lang='en'><head><meta charset='utf-8'>",
        f"<title>{esc(doc.full_name)} - CV</title>",
        "<style>body{font-family:Inter,Arial,sans-serif;color:#111827;max-width:780px;margin:24px auto;padding:0 20px;line-height:1.45;font-size:11pt}"
        "h1{font-size:20pt;margin:0 0 4px}h2{font-size:12pt;border-bottom:1px solid #d1d5db;padding-bottom:3px;margin:16px 0 8px;text-transform:uppercase;letter-spacing:.04em}"
        ".meta{color:#4b5563;font-size:10pt;margin-bottom:12px}ul{margin:4px 0 10px 18px;padding:0}</style></head><body>",
        f"<h1>{esc(doc.full_name)}</h1>",
    ]
    if doc.headline:
        parts.append(f"<div><strong>{esc(doc.headline)}</strong></div>")
    contact = " | ".join(esc(x) for x in [doc.location, doc.email, doc.phone] if x)
    if contact:
        parts.append(f"<div class='meta'>{contact}</div>")
    if doc.summary:
        parts.append(f"<h2>Summary</h2><p>{esc(doc.summary)}</p>")
    if doc.skills:
        parts.append(f"<h2>Skills</h2><p>{esc(', '.join(doc.skills))}</p>")
    if doc.experience:
        parts.append("<h2>Experience</h2>")
        for exp in doc.experience:
            meta = " | ".join(x for x in [exp.company, exp.location or "", exp.duration] if x)
            parts.append(f"<div><strong>{esc(exp.role)}</strong> — {esc(meta)}</div>")
            if exp.bullets:
                parts.append("<ul>" + "".join(f"<li>{esc(b)}</li>" for b in exp.bullets) + "</ul>")
    if doc.projects:
        parts.append("<h2>Projects</h2>")
        for proj in doc.projects:
            stack = f" ({', '.join(proj.tech_stack)})" if proj.tech_stack else ""
            parts.append(f"<div><strong>{esc(proj.name)}</strong>{esc(stack)}</div>")
            if proj.description:
                parts.append(f"<p>{esc(proj.description)}</p>")
    if doc.education:
        parts.append("<h2>Education</h2>")
        for edu in doc.education:
            extra = f" — {edu.score}" if edu.score else ""
            parts.append(f"<div><strong>{esc(edu.degree)}</strong>, {esc(edu.institution)} ({esc(edu.year)}){esc(extra)}</div>")
    if doc.certifications:
        parts.append("<h2>Certifications</h2><ul>" + "".join(f"<li>{esc(c)}</li>" for c in doc.certifications) + "</ul>")
    parts.append("</body></html>")
    return "".join(parts)


def _doc_to_lines(doc: CVDocument) -> list[str]:
    lines: list[str] = [doc.full_name]
    if doc.headline:
        lines.append(doc.headline)
    contact = " | ".join(x for x in [doc.location, doc.email, doc.phone] if x)
    if contact:
        lines.append(contact)
    lines.append("")

    def add_wrapped(text: str, width: int = 86, prefix: str = "") -> None:
        wrapped = textwrap.wrap(text, width=width) or [""]
        for idx, chunk in enumerate(wrapped):
            lines.append((prefix if idx == 0 else " " * len(prefix)) + chunk)

    if doc.summary:
        lines.append("SUMMARY")
        add_wrapped(doc.summary)
        lines.append("")
    if doc.skills:
        lines.append("SKILLS")
        add_wrapped(", ".join(doc.skills))
        lines.append("")
    if doc.experience:
        lines.append("EXPERIENCE")
        for exp in doc.experience:
            meta = " | ".join(x for x in [exp.company, exp.location or "", exp.duration] if x)
            add_wrapped(f"{exp.role} - {meta}")
            for b in exp.bullets:
                add_wrapped(b, width=82, prefix="  * ")
            lines.append("")
    if doc.projects:
        lines.append("PROJECTS")
        for proj in doc.projects:
            stack = f" ({', '.join(proj.tech_stack)})" if proj.tech_stack else ""
            add_wrapped(f"{proj.name}{stack}")
            if proj.description:
                add_wrapped(proj.description, width=82, prefix="    ")
            lines.append("")
    if doc.education:
        lines.append("EDUCATION")
        for edu in doc.education:
            extra = f" - {edu.score}" if edu.score else ""
            add_wrapped(f"{edu.degree}, {edu.institution} ({edu.year}){extra}")
        lines.append("")
    if doc.certifications:
        lines.append("CERTIFICATIONS")
        for cert in doc.certifications:
            add_wrapped(cert, width=82, prefix="  * ")
    return lines


def render_minimal_ats_pdf(doc: CVDocument) -> bytes:
    """Pure-Python selectable-text PDF 1.4 generator with exact xref offsets (zero external dependencies)."""
    all_lines = _doc_to_lines(doc)
    lines_per_page = 46
    pages_lines = [all_lines[i : i + lines_per_page] for i in range(0, max(1, len(all_lines)), lines_per_page)]

    # Object 1: Catalog, Object 2: Pages, Object 3: Font (Helvetica)
    objects: list[bytes] = [
        b"",  # placeholder 1
        b"",  # placeholder 2
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ]
    page_obj_ids: list[int] = []

    for page_lines in pages_lines:
        content_parts = ["BT", "/F1 10 Tf", "48 748 Td", "15 TL"]
        for i, line in enumerate(page_lines):
            safe = _to_pdf_ascii(line)
            content_parts.append(f"({safe}) Tj" if i == 0 else f"T* ({safe}) Tj")
        content_parts.append("ET")
        stream = "\n".join(content_parts).encode("latin-1")

        content_id = len(objects) + 1
        objects.append(
            f"{content_id} 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("ascii")
            + stream
            + b"\nendstream\nendobj\n"
        )
        page_id = len(objects) + 1
        page_obj_ids.append(page_id)
        objects.append(
            (
                f"{page_id} 0 obj\n"
                f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
                f"/Contents {content_id} 0 R /Resources << /Font << /F1 3 0 R >> >> >>\nendobj\n"
            ).encode("ascii")
        )

    kids = " ".join(f"{pid} 0 R" for pid in page_obj_ids)
    objects[0] = b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"
    objects[1] = f"2 0 obj\n<< /Type /Pages /Kids [{kids}] /Count {len(page_obj_ids)} >>\nendobj\n".encode("ascii")

    buf = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(buf))
        buf.extend(obj)

    xref_offset = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n".encode("ascii"))
    buf.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    buf.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n".encode("ascii")
    )
    return bytes(buf)


def render_cv_pdf_bytes(doc: CVDocument) -> bytes:
    """Export selectable ATS-friendly PDF bytes (uses WeasyPrint if installed, else pure-Python PDF 1.4)."""
    try:
        from weasyprint import HTML  # type: ignore

        return HTML(string=render_ats_html(doc)).write_pdf()
    except Exception:
        return render_minimal_ats_pdf(doc)
