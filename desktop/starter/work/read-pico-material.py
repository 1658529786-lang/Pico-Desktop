"""Extract local PRD content without Office, macros, a browser or network access."""
from __future__ import annotations
from html.parser import HTMLParser
import io
import json
from pathlib import Path
from email import policy
from email.parser import BytesParser
import re
import sys
import warnings
import zipfile
from xml.etree import ElementTree
from PIL import Image, ImageOps

MAX_TEXT = 1_200_000
MAX_IMAGES = 20
MAX_EXPANDED = 180 * 1024 * 1024
Image.MAX_IMAGE_PIXELS = 40_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
images = []
notes = []


def text_bytes(data):
    if data.startswith((b'\xff\xfe', b'\xfe\xff')):
        return data.decode("utf-16")
    if b'\x00' in data[:4096]:
        raise ValueError("没有可安全提取的文本")
    for encoding in ("utf-8-sig", "gb18030"):
        try:
            return data.decode(encoding)
        except UnicodeError:
            pass
    raise ValueError("请提供 UTF-8 或 GB18030 文本")


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.out, self.hide = [], 0

    def handle_starttag(self, tag, attrs):
        if tag in {"script", "style", "template", "iframe", "noscript"}:
            self.hide += 1
        if tag in {"p", "div", "br", "li", "h1", "h2", "h3", "tr"}:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in {"script", "style", "template", "iframe", "noscript"}:
            self.hide = max(0, self.hide - 1)
        if tag in {"td", "th"}:
            self.out.append("\t")

    def handle_data(self, data):
        if not self.hide:
            self.out.append(data)


def add_image(raw, folder, name):
    if len(images) >= MAX_IMAGES:
        raise ValueError("图像超过 20 张，请分批提交，避免遗漏")
    with Image.open(io.BytesIO(raw)) as im:
        im = ImageOps.exif_transpose(im)
        if min(im.size) < 8:
            raise ValueError("图片尺寸太小")
        im.thumbnail((3200, 4800))
        filename = name + "-" + str(len(images) + 1) + ".png"
        with (folder / filename).open("xb") as f:
            im.convert("RGBA" if "A" in im.getbands() else "RGB").save(f, "PNG")
        images.append(filename)


def media(data, path):
    try:
        add_image(data, path.parent, path.stem)
    except (ValueError, OSError):
        notes.append("部分嵌入图像无法读取，请核对原件")


def office(path):
    rows = []
    ext = {".docm": ".docx", ".pptm": ".pptx", ".ppsx": ".pptx", ".xlsm": ".xlsx"}.get(path.suffix.lower(), path.suffix.lower())
    with zipfile.ZipFile(path) as z:
        if len(z.infolist()) > 8000 or sum(i.file_size for i in z.infolist()) > MAX_EXPANDED:
            raise ValueError("Office 文件解压后过大，请分批提交")
        names = z.namelist()
        if ext == ".xmind" and "content.json" in names:
            def topic(item, depth):
                if depth > 100:
                    raise ValueError("Office 文件层级过深，请分批提交")
                title = item.get("title", "").strip()
                if title:
                    rows.append("  " * depth + "- " + title)
                for group in item.get("children", {}).values():
                    for child in group:
                        topic(child, depth + 1)
            for sheet in json.loads(z.read("content.json")):
                rows.append(sheet.get("title", ""))
                topic(sheet["rootTopic"], 0)
        elif ext == ".xlsx":
            import openpyxl
            book = openpyxl.load_workbook(path, read_only=True, data_only=False, keep_links=False)
            try:
                selected = sys.argv[2] if len(sys.argv) > 2 else ""
                bounds = sys.argv[3] if len(sys.argv) > 3 else ""
                if selected and selected not in book.sheetnames:
                    raise ValueError("表格范围中指定的工作表不存在")
                for sheet in book.worksheets:
                    if selected and selected != sheet.title:
                        continue
                    if sheet.sheet_state != "visible":
                        continue
                    limits = {}
                    if bounds:
                        c1, r1, c2, r2 = openpyxl.utils.range_boundaries(bounds)
                        if not all([c1, r1, c2, r2]) or c2 < c1 or r2 < r1 or c2 > 16384 or r2 > 1048576 or (c2-c1+1)*(r2-r1+1) > 1_000_000:
                            raise ValueError("表格范围无效或过大")
                        limits = dict(min_row=r1, max_row=r2, min_col=c1, max_col=c2)
                    elif (sheet.max_row or 0) * (sheet.max_column or 0) > 1_000_000:
                        raise ValueError("表格范围过大，请在附件选项指定工作表与范围")
                    rows.append("工作表 " + sheet.title)
                    for line in sheet.iter_rows(values_only=True, **limits):
                        cols = ["" if v is None else str(v) for v in line]
                        if any(cols):
                            rows.append("\t".join(cols))
            finally:
                book.close()
        else:
            if ext == ".docx":
                parts = [p for p in ["word/document.xml", "word/footnotes.xml", "word/endnotes.xml"] if p in names]
            elif ext == ".pptx":
                parts = sorted([p for p in names if re.fullmatch(r"ppt/slides/slide\d+\.xml", p)],
                               key=lambda p: int(re.search(r"(\d+)\.xml", p).group(1)))
            else:
                parts = ["content.xml"]
            for ix, part in enumerate(parts):
                xml = z.read(part)
                if b"<!DOCTYPE" in xml.upper() or b"<!ENTITY" in xml.upper():
                    raise ValueError("文档包含外部定义，无法安全读取")
                doc = ElementTree.fromstring(xml)
                if ext == ".pptx":
                    rows.append("第 " + str(ix+1) + " 页")
                for node in doc.iter():
                    if node.tag.rsplit("}", 1)[-1] in (("title",) if ext == ".xmind" else ("p", "h")):
                        value = "".join(node.itertext()).strip()
                        if value:
                            rows.append(value)
        for filename in names:
            if re.search(r"^(?:word/media|ppt/media|xl/media|Pictures|resources)/.+\.(?:jpe?g|png|webp|bmp|gif)$", filename, re.I):
                media(z.read(filename), path)
    return "\n".join(rows)


def extract(path):
    ext = path.suffix.lower()
    if ext in {".jpg", ".jpeg", ".png", ".webp", ".bmp", ".gif", ".tif", ".tiff"}:
        add_image(path.read_bytes(), path.parent, path.stem)
        return ""
    if ext == ".pdf":
        from pypdf import PdfReader
        reader = PdfReader(path)
        if reader.is_encrypted and not reader.decrypt(""):
            raise ValueError("PDF 已加密，请提交解锁的副本")
        if len(reader.pages) > 300:
            raise ValueError("PDF 超过 300 页，请分批提交")
        rows = []
        for i, page in enumerate(reader.pages):
            value = (page.extract_text() or "").strip()
            if value:
                rows.append("第 " + str(i+1) + " 页\n" + value)
            for img in page.images:
                if len(img.data) > 16_384 or len(value) < 32:
                    media(img.data, path)
        return "\n".join(rows)
    if ext in {".docx", ".pptx", ".xlsx", ".odt", ".odp", ".ods", ".docm", ".pptm", ".xlsm", ".ppsx", ".xmind"}:
        return office(path)
    if ext == ".eml":
        message = BytesParser(policy=policy.default).parsebytes(path.read_bytes())
        part = message.get_body(preferencelist=("plain", "html"))
        if not part:
            raise ValueError("没有读到邮件正文")
        text = part.get_content()
        for item in message.walk():
            if item.get_content_maintype() == "image":
                media(item.get_payload(decode=True), path)
            elif item.is_attachment():
                notes.append("邮件中还含非图片附件，请将正文和需要提测的附件直接拖入")
        if part.get_content_type() == "text/html":
            ext = ".html"
    else:
        text = text_bytes(path.read_bytes())
    if ext in {".htm", ".html"} or re.match(r"^\s*(?:<!doctype html|<html\b|<table\b)", text, re.I):
        p = Page()
        p.feed(text)
        text = "".join(p.out)
    return text


def main():
    try:
        path = Path(sys.argv[1])
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 64 * 1024**2:
            raise ValueError("文件不可读或超过 64 MB")
        text = extract(path).strip()
        if len(text) > MAX_TEXT:
            raise ValueError("内容超过 120 万字，请分批提交")
        if not text and not images:
            raise ValueError("没有读到正文或图片，请提供可读取的原件或截图")
        result = {"text": text, "images": images, "notes": sorted(set(notes))}
    except Exception as err:
        allowed = ("文件不", "图像超过", "图片尺寸", "请提供", "PDF ", "没有", "表格范围", "Office 文件", "旧版", "内容超过", "文档包含")
        message = str(err) if type(err) is ValueError and str(err).startswith(allowed) else "附件格式无法读取，请检查文件是否完整、已解密，或改用 PDF、截图或正文"
        result = {"error": message}
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode('utf-8'))


if __name__ == '__main__':
    main()
