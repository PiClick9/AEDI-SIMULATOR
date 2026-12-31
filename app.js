"use strict";

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const text = (selector, value) => { $(selector).textContent = value; };
const number = n => n.toLocaleString("en-US", {maximumFractionDigits: 2});
const dollars = n => "$" + number(Math.round(n));
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const video = $(".ct-video");
const website = $("#website");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const pagesDemo = document.documentElement.hasAttribute("data-demo");
const apiBase = pagesDemo ? "https://scan-api.aedi.ai/api/" : "./api/";
const publisherEndpoint = apiBase + "publishers";
const exampleHost = "nytimes.com";
const defaultMonthlyViews = 5_000_000;
const previewPanes = $$("#article-preview .preview-pane");
let articles = [];
let currentArticle = 0;
let atImage = false;
let manualPause = motion.matches;
let task, inventory, publisher, reportURL;
let capabilities = {scan: false, pdf: false, mail: pagesDemo, emailApi: pagesDemo};

function updatePreview() {
  if (manualPause || $("#home").hidden || document.hidden || $("dialog[open]")) {
    video.pause();
  } else {
    video.play().catch(() => { if (video.paused) showPlayButton(); });
  }
}
function showPlayButton() {
  $(".play").hidden = !video.paused || video.error;
  $("#preview").setAttribute("aria-label", video.paused ? "Play ad preview" : "Pause ad preview");
}
video.addEventListener("playing", showPlayButton);
video.addEventListener("pause", showPlayButton);
$("#preview").onclick = () => { manualPause = !video.paused; updatePreview(); };
document.addEventListener("visibilitychange", updatePreview);
motion.addEventListener("change", () => { manualPause = motion.matches; updatePreview(); });
updatePreview();

function openDialog(id) {
  const dialog = document.getElementById(id);
  dialog.showModal();
  dialog.scrollTop = 0;
  updatePreview();
}
for (const button of $$("[data-open]")) button.onclick = () => openDialog(button.dataset.open);
for (const button of $$("[data-close]")) button.onclick = () => button.closest("dialog").close();
for (const dialog of $$("dialog")) {
  dialog.addEventListener("cancel", event => {
    if (dialog.getAttribute("aria-busy") === "true") event.preventDefault();
  });
  dialog.addEventListener("close", updatePreview);
  dialog.onclick = event => {
    if (event.target !== dialog || dialog.getAttribute("aria-busy") === "true") return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  };
}

function screen(id) {
  for (const section of $$(".screen")) section.hidden = section.id !== id;
  window.scrollTo(0, 0);
  if (id !== "home") $("#" + id + " h1").focus({preventScroll: true});
  updatePreview();
}
function showError(element, message = "") {
  element.hidden = !message;
  element.textContent = message;
}
async function init() {
  if (!pagesDemo && /^https?:$/.test(location.protocol)) {
    try {
      const response = await fetch("./api/config", {cache: "no-store"});
      if (response.ok) capabilities = await response.json();
    } catch { /* The static preview still supports the example and print dialog. */ }
  }
  if (capabilities.mail) {
    $$(".mail-only").forEach(el => { el.hidden = false; });
    text("#create-report", "Email my report");
    text("#ready-title", "Your report is on its way");
    text("#confirmation span", "We sent your one-page PDF to");
    $("#download").hidden = true;
  } else if (capabilities.pdf) {
    text("#download", "Download PDF");
  }
}
const configured = init();
async function request(path, body, signal) {
  const response = await fetch("./api/" + path, {
    method: "POST", headers: {"Content-Type": "application/json"},
    body: JSON.stringify(body), signal
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || "The service is unavailable. Please try again.");
  }
  return response;
}

function progress(step) {
  text("#percent", step * 25 + "%");
  $(".progress").style.setProperty("--progress", step * 25 + "%");
  $(".progress").setAttribute("aria-valuenow", step * 25);
  $$(".progress i").forEach((point, index) => point.classList.toggle("done", index < step));
  $$(".steps li").forEach((item, index) => {
    item.className = index < step ? "complete" : index === step ? "current" : "";
    item.querySelector("span").textContent = index < step ? "Complete" : index === step ? "In progress" : "Waiting";
  });
}

function readPublisher(raw) {
  const url = new URL(raw.includes("://") ? raw : "https://" + raw);
  url.hostname = url.hostname.replace(/\.$/, "");
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.hostname.length > 253 || url.port ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(url.hostname)) throw new Error();
  url.hash = "";
  return url;
}

// Only embed the two ad versions from the trusted publisher archive.
function validVersion(value) {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.origin === "https://kr.object.iwinv.kr" && !url.username && !url.password &&
      url.pathname.startsWith("/piclick-ai-us/pub/") && url.pathname.endsWith(".html");
  } catch { return false; }
}
async function publisherArticles(host, signal) {
  const endpoint = new URL(publisherEndpoint, location.href);
  endpoint.searchParams.set("pub", host.replace(/^www\./, ""));
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener("abort", cancel, {once: true});
  const timeout = setTimeout(cancel, 8000);
  try {
    const response = await fetch(endpoint, {
      credentials: "omit", referrerPolicy: "no-referrer", signal: controller.signal,
      headers: {Accept: "application/json"}
    });
    if (response.status === 404) return [];
    if ([400, 422].includes(response.status)) throw new Error("Check the publisher address and try again.");
    if ([401, 403].includes(response.status)) throw new Error("Publisher access is restricted on this network.");
    if (!response.ok) throw new Error("The publisher service is unavailable. Please try again.");
    const raw = await response.json();
    if (!Array.isArray(raw)) throw new Error("The publisher service returned an unexpected response.");
    const valid = raw.filter(row => row && validVersion(row.edge) && validVersion(row.secret));
    if (raw.length && !valid.length) throw new Error("No complete article previews are available for this publisher.");
    return [...new Map(valid.map(row => [row.edge, row])).values()];
  } catch (error) {
    if (controller.signal.aborted) throw new Error("The publisher lookup timed out. Please try again.");
    if (error instanceof TypeError || error instanceof SyntaxError) {
      throw new Error("Could not load publisher articles. Check your connection and try again.");
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
  }
}
function selectArticle(index) {
  currentArticle = (index + articles.length) % articles.length;
  const position = "Article " + (currentArticle + 1) + " of " + articles.length;
  text("#article-position", position);
  $("#previous").hidden = $("#next").hidden = articles.length === 1;
  showPreviews();
}
function showPreviews() {
  text("#jump-image", atImage ? "Back to article top" : "Jump to image");
  for (const pane of previewPanes) {
    const version = pane.dataset.version;
    const url = new URL(articles[currentArticle][version]);
    if (atImage) url.hash = "publisher-image";
    const frame = document.createElement("iframe");
    frame.title = [pane.previousElementSibling.textContent, publisher.hostname, $("#article-position").textContent].join(" — ");
    // Keep the archive on its own origin and deny popups and top navigation.
    frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
    frame.referrerPolicy = "no-referrer";
    pane.setAttribute("aria-busy", "true");
    frame.onload = () => {
      if (frame.isConnected) pane.setAttribute("aria-busy", "false");
    };
    frame.src = url.href;
    pane.replaceChildren(frame);
  }
}
$("#jump-image").onclick = () => { atImage = !atImage; showPreviews(); };
$("#previous").onclick = () => selectArticle(currentArticle - 1);
$("#next").onclick = () => selectArticle(currentArticle + 1);
$("#view-articles").onclick = () => {
  $("#articles-title").focus({preventScroll: true});
  $("#articles").scrollIntoView({behavior: motion.matches ? "instant" : "smooth", block: "start"});
};
function clearArticles() {
  articles = [];
  atImage = false;
  for (const pane of previewPanes) pane.replaceChildren();
}
function displayInventory(rows, data, isExample) {
  const hasArticles = rows.length > 0;
  articles = rows;
  inventory = data;
  $("#articles").hidden = $("#view-articles").hidden = !hasArticles;
  $(".samples").hidden = hasArticles;
  $("#inventory-note").hidden = hasArticles || (data.sample && isExample);
  if (hasArticles) {
    selectArticle(0);
  } else {
    text("#inventory-note", data.sample ?
      "This preview uses sample data." :
      "No saved articles for this publisher. Ad examples use a sample image.");
  }
}
async function scan(mode) {
  if (task) return;
  const offline = location.protocol === "file:";
  const useSample = mode === "sample" || (offline && mode === "example");
  showError($("#scan-error"));
  $("#sample-only").hidden = true;
  if (mode === "example") website.value = offline ? "example.com" : exampleHost;
  try { publisher = readPublisher(website.value.trim()); }
  catch {
    showError($("#scan-error"), "Enter a public website address, such as https://publisher.com.");
    website.focus();
    return;
  }
  task = new AbortController();
  const {signal} = task;
  try {
    await configured;
    if (signal.aborted) return;
    if (!useSample && !pagesDemo && !capabilities.scan) {
      throw new Error("Live scans need the Revenue Scanner server. Start server.py and open the displayed address, or try the example below.");
    }
    $$(".domain").forEach(el => { el.textContent = publisher.hostname; });
    $(".steps li:nth-child(2)").firstChild.textContent = useSample ? "Load sample inventory" : "Retrieve public HTML and image candidates";
    progress(1);
    screen("scanning");
    const [rows] = await Promise.all([
      useSample ? [] : publisherArticles(publisher.hostname, signal), wait(350)
    ]);
    if (signal.aborted) return;
    let data;
    if (rows.length) data = {articles: rows.length};
    else if (useSample) data = {sample: true, count: 24, eligible: 18};
    else if (capabilities.scan) {
      data = await request("scan", {url: publisher.href}, signal).then(res => res.json());
    } else {
      throw new Error("No saved articles for " + publisher.hostname + ". Try nytimes.com or vogue.com.");
    }
    if (signal.aborted) return;
    progress(2);
    await wait(240);
    if (signal.aborted) return;
    displayInventory(rows, data, mode === "example");
    configureMonthlyViews(rows);
    resetAssumptions();
    progress(3);
    await wait(240);
    if (signal.aborted) return;
    progress(4);
    await wait(250);
    if (!signal.aborted) screen("results");
  } catch (error) {
    if (!signal.aborted) {
      screen("home");
      showError($("#scan-error"), error.message);
      $("#sample-only").hidden = false;
    }
  } finally {
    if (task?.signal === signal) task = null;
  }
}
$("#scan-form").onsubmit = event => { event.preventDefault(); scan("website"); };
website.oninput = () => { showError($("#scan-error")); $("#sample-only").hidden = true; };
$("#example").onclick = () => scan("example");
$("#sample-only").onclick = () => scan("sample");
$("#cancel").onclick = () => { task?.abort(); task = null; clearArticles(); screen("home"); };
$("#another").onclick = () => {
  clearArticles();
  website.value = "";
  $("#report-form").reset();
  $("#resend").reset();
  report = null;
  text("#confirmation strong", "");
  showError($("#report-form .error"));
  showError($("#resend .error"));
  if (reportURL) URL.revokeObjectURL(reportURL);
  reportURL = null;
  $("#print-sheet").replaceChildren();
  screen("home");
};

const assumptions = [
  {key: "cpm", label: "Net publisher CPM", start: 3, max: 20, step: 0.01, prefix: "$", end: "$20"},
  {key: "views", label: "Monthly page views", start: defaultMonthlyViews, max: 100_000_000, step: 1, end: "100M"},
  {key: "eligible", label: "Eligible page views", start: 60, max: 100, step: 1, suffix: "%", end: "100%"},
  {key: "fill", label: "Estimated fill rate", start: 70, max: 100, step: 1, suffix: "%", end: "100%"}
];
// Each exported slider shows a specific position. Other values use the live range control.
const sliderArtworkPercent = {cpm: 12.5, views: 5, eligible: 60, fill: 80};
const values = {};
function configureMonthlyViews(rows) {
  const views = assumptions.find(item => item.key === "views");
  // This is one publisher-wide figure, even when repeated on several articles.
  const supplied = rows.map(row => row.monthly_page_view)
    .find(value => Number.isSafeInteger(value) && value >= 0);
  views.start = supplied ?? defaultMonthlyViews;
  views.max = 100_000_000;
  while (views.max < views.start) views.max = Math.min(views.max * 10, Number.MAX_SAFE_INTEGER);
  views.range.max = views.max;
  views.scale.textContent = views.max.toLocaleString("en-US", {notation: "compact"});
}
function calculate({cpm, views, eligible, fill} = values) {
  const filled = views * eligible * fill / 10000;
  const monthly = filled * cpm / 1000;
  return {filled, monthly, annual: monthly * 12};
}
function renderEstimate() {
  const {annual, monthly, filled} = calculate();
  text("#annual", dollars(annual));
  text("#live-annual", dollars(annual));
  text("#monthly", dollars(monthly));
  text("#low", dollars(annual * 0.7));
  text("#base", dollars(annual));
  text("#high", dollars(annual * 1.3));
  text("#filled", number(Math.round(filled)));
  const share = values.eligible * values.fill / 100;
  $(".distribution i").style.width = share + "%";
  $(".distribution i + i").style.width = (values.eligible - share) + "%";
  $(".distribution").setAttribute("aria-label", number(share) + "% filled, " +
    number(values.eligible - share) + "% eligible and unfilled, " + (100 - values.eligible) + "% other page views");
}
function setValue(item, value, typing = false) {
  const {range, input, key, max} = item;
  value = Math.min(max, Math.max(0, value));
  value = key === "cpm" ? Math.round(value * 100) / 100 : Math.round(value);
  values[key] = value;
  range.value = value;
  const percent = value / max * 100;
  range.parentElement.classList.toggle("matches-artwork", percent === sliderArtworkPercent[key]);
  const formatted = key === "cpm" ? value.toFixed(2) : number(value);
  if (!typing) input.value = formatted;
  range.setAttribute("aria-valuetext", (item.prefix || "") + formatted + (item.suffix || ""));
  range.parentElement.style.setProperty("--value", percent + "%");
}
for (const item of assumptions) {
  const {key, label, max, step, prefix = "", suffix = "", end} = item;
  const row = document.createElement("div");
  row.className = "setting";
  row.innerHTML = `
    <div class="setting-title">
      <label for="${key}">${label}</label>
      <div class="field-value">${prefix}<input type="text" id="${key}" inputmode="${step < 1 ? "decimal" : "numeric"}" maxlength="21" autocomplete="off">${suffix}</div>
    </div>
    <div class="slider"><input type="range" min="0" max="${max}" step="${step}" aria-label="${label}"></div>
    <div class="scale"><span>${prefix}0${suffix}</span><span>${end}</span></div>`;
  $("#adjustments").append(row);
  const input = item.input = row.querySelector("input[type=text]");
  const range = item.range = row.querySelector("input[type=range]");
  item.scale = row.querySelector(".scale span:last-child");
  range.parentElement.style.setProperty("--original", "url('assets/" + key + ".svg')");
  range.oninput = () => {
    let next = Number(range.value);
    if (key === "views" && Math.abs(next - values.views) > 1) next = Math.round(next / 100000) * 100000;
    setValue(item, next);
    renderEstimate();
  };
  input.onfocus = () => { input.value = String(values[key]); input.select(); };
  input.oninput = () => {
    const raw = input.value.replace(/[$,%\s]/g, "");
    if (!/^\d*\.?\d*$/.test(raw) || !Number.isFinite(Number(raw))) return;
    setValue(item, Number(raw), true);
    renderEstimate();
  };
  input.onblur = () => setValue(item, values[key]);
  input.onkeydown = e => { if (e.key === "Enter") input.blur(); };
}
function resetAssumptions() {
  assumptions.forEach(item => setValue(item, item.start));
  renderEstimate();
}
$("#reset").onclick = resetAssumptions;

function printSheet(contact) {
  const sheet = $("#print-sheet");
  sheet.replaceChildren();
  const add = (tag, value) => {
    const el = document.createElement(tag);
    el.textContent = value;
    sheet.append(el);
    return el;
  };
  const {annual, monthly, filled} = calculate();
  add("h3", "AEDI-A    /    REVENUE SCANNER");
  add("h1", publisher.hostname);
  add("p", [contact.name, contact.company, contact.email].join("   ·   "));
  add("h2", "Potential incremental annual revenue");
  add("strong", dollars(annual));
  add("p", dollars(monthly) + " per month at " + number(Math.round(filled)) + " filled impressions");
  add("h2", "Annual scenarios");
  add("p", "Conservative     " + dollars(annual * .7) + "     /     Base     " + dollars(annual) + "     /     Upside     " + dollars(annual * 1.3));
  add("h2", "Assumptions");
  for (const item of assumptions) {
    const line = add("div", item.label);
    const value = document.createElement("strong");
    value.textContent = item.range.getAttribute("aria-valuetext");
    line.append(value);
  }
  if (inventory.articles) {
    add("h2", "Publisher articles");
    const label = inventory.articles === 1 ? " article" : " articles";
    add("p", number(inventory.articles) + label + "    ·    " + number(inventory.articles * 2) + " ad previews    ·    AI Secret Box and AI Edge");
  } else {
    add("h2", inventory.sample ? "Sample image inventory" : "Image inventory");
    add("p", (inventory.sample ? "1 sample page" : "1 public page") + "    ·    " + inventory.count + " candidates    ·    " + inventory.eligible + " potentially eligible images");
  }
  add("small", "Illustrative estimate based on the assumptions above. Annual scenarios use 70%, 100%, and 130% of the base rate. This is not a forecast or a guaranteed return.");
}
const emailErrors = {
  400: "Check the email address and report details, then try again.",
  413: "The report exceeds the 7 MB email attachment limit.",
  422: "Check your name, company and email address.",
  429: "Too many requests. Please wait before sending again.",
  502: "The email service could not send the report. Please try again later."
};
const deliveryUnknown = "Delivery could not be confirmed. Check your inbox before trying again.";

async function emailReport(data, signal) {
  const options = {method: "POST", signal, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer"};
  if (pagesDemo) {
    let pdf;
    try {
      const {createReportPdf} = await import("./assets/revenue-report.js");
      pdf = await createReportPdf(data, calculate(data.values));
    } catch {
      throw new Error("Could not prepare the PDF. Reload the page and try again.");
    }
    if (pdf.size > 7 * 1024 * 1024) throw new Error(emailErrors[413]);
    const body = new FormData();
    body.append("full_name", data.name);
    body.append("business_email", data.email);
    body.append("company", data.company);
    body.append("pdf", pdf, "AEDI-A-revenue-report.pdf");
    options.body = body;
  } else {
    // The local server generates its own attachment and forwards it to the same API.
    options.headers = {"Content-Type": "application/json"};
    options.body = JSON.stringify(data);
  }
  const response = await fetch(apiBase + "emails", options);
  if (!response.ok) throw new Error(emailErrors[response.status] || deliveryUnknown);
  const result = await response.json().catch(() => null);
  if (typeof result?.message_id !== "string" || !result.message_id.trim()) throw new Error(deliveryUnknown);
}

let report;
async function prepareReport(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const dialog = form.closest("dialog");
  if (dialog.getAttribute("aria-busy") === "true") return;
  const button = form.querySelector("button");
  const alert = form.querySelector(".error");
  const details = Object.fromEntries(Array.from(new FormData(form), ([name, value]) => [name, value.trim()]));
  if (Object.values(details).some(value => !value)) {
    showError(alert, "Please complete all fields.");
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(details.email)) {
    showError(alert, "Enter a valid email address.");
    return;
  }
  // Keep the original estimate on resend, but never include a previous recipient's address.
  const data = form.id === "resend" ? {...report, email: details.email} :
    {...details, domain: publisher.hostname, inventory, values: {...values}};
  showError(alert);
  const caption = button.textContent;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  dialog.setAttribute("aria-busy", "true");
  dialog.querySelectorAll("button, input").forEach(el => { el.disabled = true; });
  button.textContent = capabilities.mail ? "Sending…" : "Preparing…";
  try {
    if (capabilities.emailApi) {
      // The timeout must also release the dialog if the lazy PDF module fails to load.
      await Promise.race([
        emailReport(data, controller.signal),
        new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error(deliveryUnknown)), {once: true}))
      ]);
    } else if (capabilities.pdf) {
      const response = await request("report", data, controller.signal);
      if (!capabilities.mail) {
        if (reportURL) URL.revokeObjectURL(reportURL);
        reportURL = URL.createObjectURL(await response.blob());
      } else if (!(await response.json()).sent) {
        throw new Error(deliveryUnknown);
      }
    } else {
      printSheet(details);
    }
    report = data;
    text("#confirmation strong", capabilities.mail ? data.email : data.name);
    showError($("#resend .error"));
    $("#resend").reset();
    if (form.id === "report-form" && $("#report").open) {
      $("#report").close();
      openDialog("ready");
    }
  } catch (error) {
    const uncertain = capabilities.mail && (controller.signal.aborted || error instanceof TypeError);
    showError(alert, uncertain ? deliveryUnknown : error.message);
    alert.scrollIntoView({block: "nearest"});
  } finally {
    clearTimeout(timer);
    dialog.removeAttribute("aria-busy");
    dialog.querySelectorAll("button, input").forEach(el => { el.disabled = false; });
    button.textContent = caption;
  }
}
$("#report-form").onsubmit = prepareReport;
$("#resend").onsubmit = prepareReport;
$("#download").onclick = () => {
  if (!reportURL) {
    window.print();
    return;
  }
  const link = document.createElement("a");
  link.href = reportURL;
  link.download = "AEDI-A-revenue-report.pdf";
  document.body.append(link);
  link.click();
  link.remove();
};
