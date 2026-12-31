"""One-page PDF export, with optional authenticated SMTP delivery."""
import io
import math
import os
from pathlib import Path
import re
import smtplib
import ssl
from email.message import EmailMessage

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas


NORMAL, BOLD = "Helvetica", "Helvetica-Bold"
fonts = Path(os.getenv("WINDIR", "C:/Windows")) / "Fonts"
if (fonts / "malgun.ttf").exists() and (fonts / "malgunbd.ttf").exists():
    pdfmetrics.registerFont(TTFont("Gothic", str(fonts / "malgun.ttf")))
    pdfmetrics.registerFont(TTFont("GothicBold", str(fonts / "malgunbd.ttf")))
    NORMAL, BOLD = "Gothic", "GothicBold"

NAVY, BLUE, LIGHT, GRAY = "#030b34", "#1659c8", "#e7f0ff", "#516078"


def value_of(obj, key, maximum):
    v = obj[key]
    if type(v) not in (int, float) or not math.isfinite(v) or not 0 <= v <= maximum:
        raise ValueError("Invalid estimate. Reset the assumptions and try again.")
    return v


def make_report(data):
    for key, limit in [("domain", 253), ("name", 100), ("company", 200), ("email", 254)]:
        field = data[key]
        if not isinstance(field, str) or not field.strip() or len(field) > limit or not field.isprintable():
            raise ValueError("Please check the fields in the report form.")
    if not re.fullmatch(r"[A-Za-z0-9.-]+", data["domain"]):
        raise ValueError("Enter a valid website.")
    if not re.fullmatch(r"[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", data["email"]):
        raise ValueError("Enter a valid email address.")
    values = data["values"]
    cpm = value_of(values, "cpm", 20)
    views = value_of(values, "views", 2**53 - 1)
    eligible = value_of(values, "eligible", 100)
    fill = value_of(values, "fill", 100)
    inventory = data["inventory"]
    if "articles" in inventory:
        articles = value_of(inventory, "articles", 1000000)
        if type(articles) is not int or not articles:
            raise ValueError("Invalid article count.")
        section = "Publisher articles"
        label_text = "article" if articles == 1 else "articles"
        summary = f"{articles:,} {label_text}    /    {articles * 2:,} ad previews    /    AI Secret Box and AI Edge"
    else:
        count = value_of(inventory, "count", 1000000)
        matched = value_of(inventory, "eligible", count)
        section = "Sample image inventory" if inventory.get("sample") else "Image inventory"
        source = "sample" if inventory.get("sample") else "public"
        summary = f"1 {source} page    /    {count:,} image candidates    /    {matched:,} potentially eligible images"
    impressions = views * eligible * fill / 10000
    monthly = impressions * cpm / 1000
    annual = monthly * 12
    packet = io.BytesIO()
    page = Canvas(packet, pagesize=A4)
    page.setAuthor("AISUM")
    page.setTitle("AEDI-A Revenue Scanner | " + data["domain"])
    width, height = A4
    right = width - 40

    def label(x, y, content, size=11, color=NAVY, bold=False, maximum=515, end=False):
        font = BOLD if bold else NORMAL
        while pdfmetrics.stringWidth(content, font, size) > maximum and size > 9:
            size -= 0.5
        if pdfmetrics.stringWidth(content, font, size) > maximum:
            while pdfmetrics.stringWidth(content + "...", font, size) > maximum:
                content = content[:-1]
            content += "..."
        page.setFillColor(HexColor(color))
        page.setFont(font, size)
        (page.drawRightString if end else page.drawString)(x, height - y, content)

    def rect(x, y, w, h, fill_color, radius=0):
        page.setFillColor(HexColor(fill_color))
        page.roundRect(x, height - y - h, w, h, radius, stroke=0, fill=1)

    def money(amount):
        return "$" + f"{math.floor(amount + 0.5):,}"

    rect(0, 0, width, 78, NAVY)
    label(40, 49, "AEDI-A", 20, "#ffffff", True)
    label(right, 47, "REVENUE SCANNER", 11, "#c7dcff", True, end=True)
    label(40, 122, data["domain"], 23, bold=True)
    label(40, 146, data["name"] + "   /   " + data["company"], 11, GRAY)
    label(40, 163, data["email"], 10, GRAY)
    rect(40, 185, width - 80, 124, "#081c83", 10)
    label(60, 213, "Potential incremental annual revenue", 12, "#c7dcff")
    label(60, 259, money(annual), 34, "#ffffff", True, maximum=width - 120)
    label(60, 288, f"{money(monthly)} per month    /    {math.floor(impressions + 0.5):,} filled impressions", 11, "#ffffff", maximum=width - 120)
    label(40, 347, "Annual scenarios", 15, bold=True)
    for i, (name, rate) in enumerate([("Conservative", 0.7), ("Base scenario", 1), ("Upside", 1.3)]):
        x = 40 + i * 175
        rect(x, 362, 165, 68, LIGHT if i == 1 else "#f3f6fa", 6)
        label(x+12, 385, name, 10, GRAY)
        label(x+12, 413, money(annual * rate), 16, BLUE if i == 1 else NAVY, True, maximum=141)
    label(40, 471, "Monthly assumptions", 15, bold=True)
    for i, (name, value) in enumerate([("Net publisher CPM", "$" + f"{cpm:.2f}"),
                                         ("Monthly page views", f"{views:,}"),
                                         ("Eligible page views", f"{eligible}%"),
                                         ("Estimated fill rate", f"{fill}%")]):
        y = 503 + 35 * i
        label(40, y, name, 11, GRAY)
        label(right, y, value, 11, bold=True, end=True)
        rect(40, y+11, width - 80, 0.6, "#d8e1ed")
    label(40, 660, section, 15, bold=True)
    label(40, 685, summary, 11, GRAY)
    rect(40, 734, width - 80, 0.6, "#d8e1ed")
    label(40, 760, "Illustrative estimate based on the assumptions above. Annual scenarios use 70%, 100%, and", 10, GRAY)
    label(40, 777, "130% of the base rate. This is not a forecast or a guaranteed return.", 10, GRAY)
    label(40, 811, "Powered by AISUM", 9, BLUE, True)
    label(right, 811, "1 / 1", 9, GRAY, end=True)
    page.showPage()
    page.save()
    return packet.getvalue()


def mail_enabled():
    return all(os.getenv("AEDI_SMTP_" + key) for key in ("HOST", "USER", "PASSWORD", "FROM"))


def send_report(recipient, pdf):
    message = EmailMessage()
    message["From"] = os.environ["AEDI_SMTP_FROM"]
    message["To"] = recipient
    message["Subject"] = "Your AEDI-A revenue report"
    message.set_content("Your one-page estimate is attached. The figures are based on your selected assumptions.")
    message.add_attachment(pdf, maintype="application", subtype="pdf", filename="AEDI-A-revenue-report.pdf")
    with smtplib.SMTP_SSL(os.environ["AEDI_SMTP_HOST"], int(os.getenv("AEDI_SMTP_PORT", "465")),
                          context=ssl.create_default_context(), timeout=12) as smtp:
        smtp.login(os.environ["AEDI_SMTP_USER"], os.environ["AEDI_SMTP_PASSWORD"])
        smtp.send_message(message)
