// Loaded on the first email submission. No contact details leave the browser during PDF creation.
import {PDFDocument, PageSizes, StandardFonts, rgb} from "./pdf-lib-1.17.1.min.js";

const navy = "#030b34", blue = "#1659c8", grey = "#516078", white = "#ffffff";
const ink = hex => rgb(...hex.match(/\w\w/g).map(pair => parseInt(pair, 16) / 255));
const count = value => Math.round(value).toLocaleString("en-US");
const money = value => "$" + count(value);

function fitText(text, measure, width) {
  if (measure(text) <= width) return text;
  const chars = Array.from(text);
  while (chars.length && measure(chars.join("") + "...") > width) chars.pop();
  return chars.join("") + "...";
}

// Standard PDF fonts cannot encode Hangul. Use the browser's fonts just for this line.
async function contactImage(doc, contact, width) {
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * 4);
  canvas.height = 72;
  const ctx = canvas.getContext("2d");
  ctx.scale(4, 4);
  ctx.font = "11px Pretendard, sans-serif";
  ctx.fillStyle = grey;
  ctx.fillText(fitText(contact, text => ctx.measureText(text).width, width), 0, 13);
  return doc.embedPng(canvas.toDataURL("image/png"));
}

export async function createReportPdf(data, {annual, monthly, filled}) {
  const doc = await PDFDocument.create();
  doc.setTitle("AEDI-A Revenue Scanner | " + data.domain);
  doc.setAuthor("AISUM");
  const page = doc.addPage(PageSizes.A4);
  const {width, height} = page.getSize();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const contentWidth = width - 80;
  function label(x, baseline, text, size, color = navy, font = regular, maxWidth = contentWidth, right = false) {
    const measure = value => font.widthOfTextAtSize(value, size);
    if (measure(text) > maxWidth) size = Math.max(9, size * maxWidth / measure(text));
    text = fitText(text, measure, maxWidth);
    page.drawText(text, {x: right ? x - measure(text) : x, y: height - baseline, size, font, color: ink(color)});
  }
  function rect(x, top, w, h, color) {
    page.drawRectangle({x, y: height - top - h, width: w, height: h, color: ink(color)});
  }

  rect(0, 0, width, 78, navy);
  label(40, 49, "AEDI-A", 20, white, bold);
  label(width - 40, 47, "REVENUE SCANNER", 11, "#c7dcff", bold, contentWidth, true);
  label(40, 122, data.domain, 23, navy, bold);
  const contact = data.name + "   /   " + data.company;
  if (/^[\x20-\x7e]+$/.test(contact)) {
    label(40, 146, contact, 11, grey);
  } else {
    const image = await contactImage(doc, contact, contentWidth);
    page.drawImage(image, {x: 40, y: height - 151, width: contentWidth, height: 18});
  }
  label(40, 163, data.email, 10, grey);

  rect(40, 185, contentWidth, 124, "#081c83");
  rect(40, 185, 4, 124, "#5297ff");
  label(60, 213, "Potential incremental annual revenue", 12, "#c7dcff");
  label(60, 259, money(annual), 34, white, bold, contentWidth - 40);
  label(60, 288, money(monthly) + " per month    /    " + count(filled) + " filled impressions", 11, white, regular, contentWidth - 40);

  label(40, 347, "Annual scenarios", 15, navy, bold);
  ["Conservative", "Base scenario", "Upside"].forEach((title, index) => {
    const x = 40 + index * 175;
    rect(x, 362, 165, 68, index === 1 ? "#e7f0ff" : "#f3f6fa");
    label(x + 12, 385, title, 10, grey);
    label(x + 12, 413, money(annual * [0.7, 1, 1.3][index]), 16, index === 1 ? blue : navy, bold, 141);
  });
  label(40, 471, "Monthly assumptions", 15, navy, bold);
  const {cpm, views, eligible, fill} = data.values;
  const rows = [
    ["Net publisher CPM", "$" + cpm.toFixed(2)],
    ["Monthly page views", count(views)],
    ["Eligible page views", eligible + "%"],
    ["Estimated fill rate", fill + "%"]
  ];
  rows.forEach(([title, value], index) => {
    const y = 503 + index * 35;
    label(40, y, title, 11, grey);
    label(width - 40, y, value, 11, navy, bold, contentWidth / 2, true);
    rect(40, y + 11, contentWidth, 0.6, "#d8e1ed");
  });
  const {articles, sample} = data.inventory;
  label(40, 660, articles ? "Publisher articles" : "Sample preview", 15, navy, bold);
  const summary = articles
    ? count(articles) + (articles === 1 ? " article" : " articles") + "    /    " + count(articles * 2) + " ad previews    /    AI Edge and AI Secret Box"
    : (sample ? "Illustrative sample data" : "Sample ad placements") + "    /    AI Edge and AI Secret Box";
  label(40, 685, summary, 11, grey);
  rect(40, 734, contentWidth, 0.6, "#d8e1ed");
  label(40, 760, "The estimate uses the assumptions above. Annual scenarios use 70%, 100% and 130% of the base rate.", 10, grey);
  label(40, 777, "Actual revenue may vary.", 10, grey);
  label(40, 811, "Powered by AISUM", 9, blue, bold);
  label(width - 40, 811, "1 / 1", 9, grey, regular, contentWidth, true);
  return new Blob([await doc.save()], {type: "application/pdf"});
}
