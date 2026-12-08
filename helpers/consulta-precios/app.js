
"use strict";

const CSV_URL = "./compras.csv";

const $ = (id) => document.getElementById(id);

const elements = {
  search: $("searchInput"),
  searchBtn: $("searchBtn"),
  clearBtn: $("clearSearch"),
  vendor: $("vendorFilter"),
  client: $("clientFilter"),
  period: $("periodFilter"),
  reset: $("resetBtn"),
  status: $("statusMessage"),
  section: $("resultsSection"),
  count: $("resultsCount"),
  updated: $("updatedLabel"),
  latestPrice: $("latestPrice"),
  latestDate: $("latestDate"),
  previousPrice: $("previousPrice"),
  previousDate: $("previousDate"),
  change: $("priceChange"),
  changeNote: $("priceChangeNote"),
  body: $("resultsBody"),
  empty: $("emptyMessage")
};

let purchases = [];
let hasLoaded = false;
let searchTimer = null;
let visiblePurchaseLimit = 100;
let lastPurchaseFilterKey = "";
let quickPOFilter = "";

function normalize(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

// Alias de materiales: agrega aquí variantes de escritura o nombres usados
// por distintos proveedores. Los datos originales nunca se modifican.
const materialAliasGroups = {
  cristallo: ["cristallo", "crystallo", "cristalo", "crystalo", "crystal", "cristal"]
};

// Normaliza las distintas formas de escribir un material.
function expandSearchTerm(term) {
  const word = normalize(term);

  const synonyms = {
    mela: "mela melamine melamina",
    melamine: "melamine melamina mela",
    melamina: "melamine melamina mela",
    melmine: "melamine melamina melmine melamina",
    melamin: "melamine melamina melamin",

    white: "white blanco blanca snow pearl polar bright",
    blanco: "white blanco blanca",
    blanca: "white blanco blanca",
    snow: "snow white",
    pearl: "pearl white",
    polar: "polar white",
    bright: "bright white",

    black: "black negro negra",
    negro: "black negro negra",
    negra: "black negro negra",

    gray: "gray grey gris",
    grey: "gray grey gris",
    gris: "gray grey gris",

    mdf: "mdf",
    panel: "panel panels",
    panels: "panel panels"
  };

  const variants = new Set([word, ...(synonyms[word] || "").split(" ").filter(Boolean)]);
  for (const aliases of Object.values(materialAliasGroups)) {
    const normalizedAliases = aliases.map(normalize);
    if (normalizedAliases.some((alias) => alias === word || alias.includes(` ${word} `) || word.includes(` ${alias} `))) {
      normalizedAliases.forEach((alias) => alias.split(" ").forEach((part) => variants.add(part)));
    }
  }
  return [...variants].join(" ");
}

function editDistance(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        current[j - 1] + 1,
        previous[j] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[b.length];
}

function matchesSearch(purchase, query) {
  const terms = normalize(query).split(" ").filter(Boolean);
  if (!terms.length) return true;

  const searchableText = normalize([
    purchase.item,
    purchase.itemDescription,
    purchase.memo,
    purchase.vendor,
    purchase.num,
    purchase.cliente,
    purchase.type
  ].join(" "));
  const searchableWords = searchableText.split(" ").filter(Boolean);

  return terms.every((term) => {
    const variants = expandSearchTerm(term).split(" ").filter(Boolean);
    if (variants.some((variant) => searchableText.includes(variant))) return true;

    // Tolerar errores tipográficos pequeños en palabras largas.
    const maxDistance = term.length >= 8 ? 2 : term.length >= 5 ? 1 : 0;
    return maxDistance > 0 && searchableWords.some((word) =>
      word.length >= 5 && editDistance(term, word) <= maxDistance
    );
  });
}



function parseCSV(text) {
  // Accept UTF-8 BOM and detect comma or semicolon delimiters.
  text = text.replace(/^\uFEFF/, "");

  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const commas = (firstLine.match(/,/g) || []).length;
  const semicolons = (firstLine.match(/;/g) || []).length;
  const delimiter = semicolons > commas ? ";" : ",";

  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];

    if (char === '"') {
      if (inQuotes && text[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delimiter && !inQuotes) {
      row.push(field);
      field = "";
    } else if ((char === "\n" || char === "\r") && !inQuotes) {
      if (char === "\r" && text[i + 1] === "\n") {
        i++;
      }

      row.push(field);

      if (row.some((value) => value.trim() !== "")) {
        rows.push(row);
      }

      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (field !== "" || row.length > 0) {
    row.push(field);

    if (row.some((value) => value.trim() !== "")) {
      rows.push(row);
    }
  }

  if (rows.length < 2) {
    throw new Error("The CSV file contains no purchase records.");
  }

  const headers = rows[0].map((header) => normalize(header));
  const required = [
    "cliente", "type", "date", "delivdate",
    "num", "vendor", "item", "qty", "price", "amount"
  ];

  const missing = required.filter(
    (header) => !headers.includes(header)
  );

  if (missing.length) {
    throw new Error(
      "Missing CSV columns: " + missing.join(", ")
    );
  }

  return rows.slice(1).map((values) => {
    const record = {};

    headers.forEach((header, index) => {
      record[header] = (values[index] ?? "").trim();
    });

    return {
      cliente: record.cliente,
      type: record.type,
      date: record.date,
      delivDate: record.delivdate,
      num: record.num,
      vendor: record.vendor,
      item: record.item,
      itemDescription: record.itemdescription || "",
      memo: record.memo || "",
      qty: parseNumber(record.qty),
      price: parseNumber(record.price),
      amount: parseNumber(record.amount),
      dateValue: parseDate(record.date)
    };
  }).filter((purchase) => purchase.item !== "" || purchase.num !== "");
}

function parseNumber(value) {
  if (typeof value === "number") return value;

  let text = String(value ?? "")
    .trim()
    .replace(/[$\s]/g, "");

  if (!text) return NaN;

  // Excel CSV from a US-style number format:
  // 1,234.56 -> 1234.56
  if (text.includes(".") && text.includes(",")) {
    text = text.replace(/,/g, "");
  } else if (text.includes(",") && !text.includes(".")) {
    // Supports decimal comma when there is no decimal point.
    text = text.replace(",", ".");
  }

  const number = Number(text);
  return Number.isFinite(number) ? number : NaN;
}

function parseDate(value) {
  const text = String(value ?? "").trim();

  // US format: MM/DD/YYYY or M/D/YY.
  let match = text.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/
  );

  if (match) {
    let year = Number(match[3]);

    if (year < 100) {
      year += year < 50 ? 2000 : 1900;
    }

    const date = new Date(
      year, Number(match[1]) - 1, Number(match[2])
    );

    if (
      date.getFullYear() === year &&
      date.getMonth() === Number(match[1]) - 1 &&
      date.getDate() === Number(match[2])
    ) {
      return date;
    }

    return null;
  }

  // ISO format: YYYY-MM-DD.
  match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

  if (match) {
    const date = new Date(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3])
    );

    if (!Number.isNaN(date.getTime())) return date;
  }

  return null;
}

function formatDate(date) {
  if (!date || Number.isNaN(date.getTime())) {
    return "Date unavailable";
  }

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric"
  }).format(date);
}

function formatMoney(value) {
  if (!Number.isFinite(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 4
  }).format(value);
}

function formatQuantity(value) {
  if (!Number.isFinite(value)) return "—";

  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 4
  }).format(value);
}

function setStatus(message, isError = false) {
  elements.status.textContent = message;
  elements.status.classList.toggle("error", isError);
}

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function filterButton(value, type) {
  if (!value) return "—";

  return `
    <button
      type="button"
      class="history-filter"
      data-filter="${type}"
      data-value="${escapeHTML(value)}"
    >
      ${escapeHTML(value)}
    </button>
  `;
}


function populateVendors() {
  const selected = elements.vendor.value;

  const vendors = [...new Set(
    purchases
      .map((purchase) => purchase.vendor.trim())
      .filter(Boolean)
  )].sort((a, b) => a.localeCompare(b));

  elements.vendor.replaceChildren(new Option("All vendors", ""));

  vendors.forEach((vendor) => {
    elements.vendor.add(
      new Option(vendor, vendor)
    );
  });

  if (vendors.includes(selected)) {
    elements.vendor.value = selected;
  }
}


function populateClients() {
  const selected = elements.client.value;

  const clients = [...new Set(
    purchases
      .map((purchase) => purchase.cliente.trim())
      .filter(Boolean)
  )].sort((a, b) => a.localeCompare(b));

  elements.client.replaceChildren(
    new Option("All clients", "")
  );

  clients.forEach((client) => {
    elements.client.add(new Option(client, client));
  });

  if (clients.includes(selected)) {
    elements.client.value = selected;
  }
}

function getFilteredPurchases() {
  const query = normalize(elements.search.value || "");
  const selectedVendor = elements.vendor.value;
  const selectedClient = elements.client.value;
  const months = elements.period.value;


  let cutoff = null;

  // Calcular la fecha límite solo si se seleccionó un período.
  if (months !== "all") {
    const numberOfMonths = Number(months);

    if (Number.isFinite(numberOfMonths) && numberOfMonths >= 0) {
      cutoff = new Date();
      cutoff.setMonth(cutoff.getMonth() - numberOfMonths);
      cutoff.setHours(0, 0, 0, 0);
    }
  }

  return purchases
    .filter((purchase) => {
      // 1. Filtrar por proveedor.
      if (
        selectedVendor &&
        purchase.vendor !== selectedVendor
      ) {
        return false;
      }

      // Filter by client.
        if (
          selectedClient &&
          purchase.cliente !== selectedClient
        ) {
          return false;
        }

      // Filter by exact Purchase Order number.

          if (quickPOFilter) {
          
            const normalizePO = (value) =>
              String(value ?? "")
                .toLowerCase()
                .replace(/[^a-z0-9]/g, "");
          
            if (
              normalizePO(purchase.num) !==
              normalizePO(quickPOFilter)
            ) {
              return false;
            }
          }
      
      // 2. Filtrar por antigüedad de la compra.
      if (
        cutoff &&
        (
          !purchase.dateValue ||
          Number.isNaN(purchase.dateValue.getTime()) ||
          purchase.dateValue < cutoff
        )
      ) {
        return false;
      }

      // 3. Buscar por descripción, proveedor, orden o cliente.
      if (query) {
        const matches = typeof matchesSearch === "function"
          ? matchesSearch(purchase, query)
          : normalize([
              purchase.item,
              purchase.vendor,
              purchase.num,
              purchase.cliente,
              purchase.type
            ].join(" ")).includes(query);

        if (!matches) {
          return false;
        }
      }

      return true;
    })
    // 4. Ordenar por fecha, de la más reciente a la más antigua.
    .sort((a, b) => {
      const dateA = a.dateValue instanceof Date
        ? a.dateValue.getTime()
        : 0;

      const dateB = b.dateValue instanceof Date
        ? b.dateValue.getTime()
        : 0;

      return dateB - dateA;
    });
}



function updateSummary(records) {
  const latest = records[0];

  // Referencias a los títulos de las tres tarjetas.
  const latestLabel = elements.latestPrice
    .closest(".summary-card")
    .querySelector("span");

  const previousLabel = elements.previousPrice
    .closest(".summary-card")
    .querySelector("span");

  const changeLabel = elements.change
    .closest(".summary-card")
    .querySelector("span");

  if (!latest) {
    latestLabel.textContent = "Latest unit price";
    previousLabel.textContent = "Previous unit price";
    changeLabel.textContent = "Price change";

    elements.latestPrice.textContent = "—";
    elements.latestDate.textContent = "No purchase found";
    elements.previousPrice.textContent = "—";
    elements.previousDate.textContent = "Previous purchase";
    elements.change.textContent = "—";
    elements.change.className = "price-neutral";
    elements.changeNote.textContent = "Latest vs. previous";
    return;
  }

  // Identificar el artículo de referencia de las estadísticas.
  const itemName = latest.item;

  latestLabel.textContent = `Latest unit price · ${itemName}`;
  previousLabel.textContent = `Previous unit price · ${itemName}`;
  changeLabel.textContent = `Price change · ${itemName}`;

  // Las compras recibidas están ordenadas de más reciente
  // a más antigua. Comparamos únicamente el mismo artículo.
  const sameItem = records.filter(
    (purchase) =>
      normalize(purchase.item) === normalize(itemName)
  );

  elements.latestPrice.textContent = formatMoney(latest.price);
  elements.latestDate.textContent =
    "Latest: " + formatDate(latest.dateValue);

  if (
    sameItem.length < 2 ||
    !Number.isFinite(latest.price) ||
    !Number.isFinite(sameItem[1].price)
  ) {
    elements.previousPrice.textContent = "—";
    elements.previousDate.textContent =
      sameItem.length < 2
        ? "No previous purchase for this exact item"
        : "Previous price unavailable";

    elements.change.textContent = "—";
    elements.change.className = "price-neutral";
    elements.changeNote.textContent =
      "Two valid prices are needed for comparison";
    return;
  }

  const previous = sameItem[1];

  elements.previousPrice.textContent = formatMoney(previous.price);
  elements.previousDate.textContent =
    "Previous: " + formatDate(previous.dateValue);

  if (previous.price === 0) {
    elements.change.textContent = "N/A";
    elements.change.className = "price-neutral";
    elements.changeNote.textContent = "Previous price is zero";
    return;
  }

  const difference = latest.price - previous.price;
  const percent = (difference / Math.abs(previous.price)) * 100;

  elements.change.textContent =
    (difference > 0 ? "+" : "") + percent.toFixed(2) + "%";

  elements.change.className =
    difference > 0
      ? "price-up"
      : difference < 0
        ? "price-down"
        : "price-neutral";

  elements.changeNote.textContent =
    (difference > 0
      ? "Increase of "
      : difference < 0
        ? "Decrease of "
        : "No change · ") +
    (difference !== 0 ? formatMoney(Math.abs(difference)) : "");
}


function getLastMigratedPO() {
  if (!purchases.length) {
    return null;
  }

  // Encontrar la fecha más reciente de Date.
  const datedPurchases = purchases.filter(
    (purchase) =>
      purchase.dateValue instanceof Date &&
      !Number.isNaN(purchase.dateValue.getTime())
  );

  if (!datedPurchases.length) {
    return null;
  }

  const latestDate = Math.max(
    ...datedPurchases.map(
      (purchase) => purchase.dateValue.getTime()
    )
  );

  // Considerar únicamente las compras de esa fecha.
  const latestPurchases = datedPurchases.filter(
    (purchase) =>
      purchase.dateValue.getTime() === latestDate
  );

  // De esa fecha, seleccionar el Num más alto.
  const lastPurchase = latestPurchases.reduce(
    (highest, purchase) => {
      const currentNum = Number(
        String(purchase.num || "").replace(/,/g, "").trim()
      );

      const highestNum = Number(
        String(highest.num || "").replace(/,/g, "").trim()
      );

      if (!Number.isFinite(currentNum)) {
        return highest;
      }

      if (!Number.isFinite(highestNum) || currentNum > highestNum) {
        return purchase;
      }

      return highest;
    }
  );

  return {
    num: lastPurchase.num,
    date: lastPurchase.dateValue
  };
}




function detectReportMode(records) {
  if (quickPOFilter) return "po";
  if (elements.client.value) return "client";
  if (elements.vendor.value) return "vendor";

  const query = normalize(elements.search.value);
  if (!query) return "history";

  const normalizePO = (value) =>
    String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

  // A typed exact PO number should open the PO document layout.
  const exactPO = purchases.find(
    (purchase) => normalizePO(purchase.num) === normalizePO(elements.search.value)
  );
  if (exactPO && normalizePO(elements.search.value)) return "po";

  // Exact client/vendor names typed into the search box get their own reports.
  const exactClient = purchases.some(
    (purchase) => normalize(purchase.cliente) === query
  );
  if (exactClient) return "client";

  const exactVendor = purchases.some(
    (purchase) => normalize(purchase.vendor) === query
  );
  if (exactVendor) return "vendor";

  return "history";
}

function reportUnique(records, field) {
  return [...new Set(records.map((record) => String(record[field] || "").trim()).filter(Boolean))];
}

function renderSpecialReport(records, mode, visibleRecords) {
  const summary = document.querySelector(".summary-grid");
  const reportHeader = $("reportHeader");
  const tableHeading = document.querySelector(".table-heading");
  const tableElement = document.querySelector(".table-scroll table");
  const tableHead = document.querySelector(".table-scroll thead");
  const table = elements.body.closest("table");
  let loadMoreButton = $("loadMorePurchases");

  if (!loadMoreButton) {
    loadMoreButton = document.createElement("button");
    loadMoreButton.id = "loadMorePurchases";
    loadMoreButton.type = "button";
    loadMoreButton.textContent = "Load 100 More";
    loadMoreButton.style.cssText =
      "display:block;margin:16px auto;padding:12px 22px;" +
      "border:0;border-radius:8px;background:#0072C6;" +
      "color:white;font-weight:600;cursor:pointer;";
    if (table) table.insertAdjacentElement("afterend", loadMoreButton);
    loadMoreButton.addEventListener("click", () => {
      visiblePurchaseLimit += 100;
      renderResults();
    });
  }

  summary.hidden = true;
  reportHeader.hidden = false;

  const clients = reportUnique(records, "cliente");
  const vendors = reportUnique(records, "vendor");
  const pos = reportUnique(records, "num");
  const dates = records.map((record) => record.dateValue).filter(Boolean);
  const newestDate = dates.length ? new Date(Math.max(...dates.map((date) => date.getTime()))) : null;
  const totalAmount = records.reduce((sum, record) => sum + (Number.isFinite(record.amount) ? record.amount : 0), 0);

  let title = "Purchase history";
  let subtitle = `${records.length.toLocaleString("en-US")} purchase record(s)`;
  let headerHTML = "";
  let columns = [];
  let rowHTML = [];

  const itemCell = (purchase) => `
    <div class="item-name">${purchase.item ? filterButton(purchase.item, "item") : escapeHTML(purchase.memo || purchase.itemDescription || "Additional charge")}</div>
  `;

  if (mode === "po") {
    const po = quickPOFilter || (records[0] && records[0].num) || elements.search.value.trim();
    title = `Purchase Order ${po}`;
    subtitle = `${records.length} line item(s) · ${formatMoney(totalAmount)} total`;
    headerHTML = `
      <div class="report-meta-grid">
        <div><span>Purchase Order</span><strong>${escapeHTML(po)}</strong></div>
        <div><span>Client</span><strong>${escapeHTML(clients.join(", ") || "—")}</strong></div>
        <div><span>Vendor</span><strong>${escapeHTML(vendors.join(", ") || "—")}</strong></div>
        <div><span>Purchase date</span><strong>${escapeHTML(newestDate ? formatDate(newestDate) : "—")}</strong></div>
      </div>`;
    columns = ["Item", "Description", "Qty", "Unit price", "Amount"];
    rowHTML = visibleRecords.map((p) => `
      <tr>
        <td class="item-cell">${itemCell(p)}</td>
        <td>${escapeHTML(p.itemDescription || p.memo || "—")}</td>
        <td class="numeric">${escapeHTML(formatQuantity(p.qty))}</td>
        <td class="numeric">${escapeHTML(formatMoney(p.price))}</td>
        <td class="numeric">${escapeHTML(formatMoney(p.amount))}</td>
      </tr>`);

  } else if (mode === "client") {
    const clientName = elements.client.value || clients[0] || elements.search.value.trim();
    title = `Client Account Statement`;
    subtitle = `${clientName} · ${records.length} purchase record(s)`;
    headerHTML = `
      <div class="report-meta-grid">
        <div><span>Client</span><strong>${escapeHTML(clientName)}</strong></div>
        <div><span>Purchase records</span><strong>${records.length.toLocaleString("en-US")}</strong></div>
        <div><span>Total purchased</span><strong>${escapeHTML(formatMoney(totalAmount))}</strong></div>
        <div><span>Latest purchase</span><strong>${escapeHTML(newestDate ? formatDate(newestDate) : "—")}</strong></div>
      </div>`;
    columns = ["Date", "PO #", "Vendor", "Item", "Qty", "Unit price", "Amount"];
    rowHTML = visibleRecords.map((p) => `
      <tr>
        <td>${escapeHTML(formatDate(p.dateValue))}</td>
        <td>${filterButton(p.num, "po")}</td>
        <td>${filterButton(p.vendor, "vendor")}</td>
        <td class="item-cell">${itemCell(p)}</td>
        <td class="numeric">${escapeHTML(formatQuantity(p.qty))}</td>
        <td class="numeric">${escapeHTML(formatMoney(p.price))}</td>
        <td class="numeric">${escapeHTML(formatMoney(p.amount))}</td>
      </tr>`);

  } else if (mode === "vendor") {
    const vendorName = elements.vendor.value || vendors[0] || elements.search.value.trim();
    title = `Vendor Purchase Report`;
    subtitle = `${vendorName} · ${records.length} purchase record(s)`;
    headerHTML = `
      <div class="report-meta-grid">
        <div><span>Vendor</span><strong>${escapeHTML(vendorName)}</strong></div>
        <div><span>Purchase records</span><strong>${records.length.toLocaleString("en-US")}</strong></div>
        <div><span>Latest purchase</span><strong>${escapeHTML(newestDate ? formatDate(newestDate) : "—")}</strong></div>
        <div><span>Total purchased</span><strong>${escapeHTML(formatMoney(totalAmount))}</strong></div>
      </div>`;
    columns = ["Date", "PO #", "Client", "Item", "Qty", "Unit price", "Amount"];
    rowHTML = visibleRecords.map((p) => `
      <tr>
        <td>${escapeHTML(formatDate(p.dateValue))}</td>
        <td>${filterButton(p.num, "po")}</td>
        <td>${filterButton(p.cliente, "client")}</td>
        <td class="item-cell">${itemCell(p)}</td>
        <td class="numeric">${escapeHTML(formatQuantity(p.qty))}</td>
        <td class="numeric">${escapeHTML(formatMoney(p.price))}</td>
        <td class="numeric">${escapeHTML(formatMoney(p.amount))}</td>
      </tr>`);
  }

  reportHeader.innerHTML = headerHTML;
  tableElement.classList.remove("report-table-po", "report-table-client", "report-table-vendor");
  if (mode === "po") tableElement.classList.add("report-table-po");
  if (mode === "client") tableElement.classList.add("report-table-client");
  if (mode === "vendor") tableElement.classList.add("report-table-vendor");
  tableHeading.querySelector("h3").textContent = title;
  tableHeading.querySelector("span").textContent = "Sorted by purchase date, newest first";
  tableHead.innerHTML = `<tr>${columns.map((column) => `<th>${escapeHTML(column)}</th>`).join("")}</tr>`;

  const totalColspan = Math.max(columns.length - 1, 1);
  rowHTML.push(`
    <tr class="total-row">
      <td colspan="${totalColspan}">TOTAL (${records.length} records)</td>
      <td class="numeric">${escapeHTML(formatMoney(totalAmount))}</td>
    </tr>`);
  elements.body.innerHTML = rowHTML.join("");
  elements.empty.hidden = records.length !== 0;

  if (loadMoreButton) {
    loadMoreButton.hidden = visiblePurchaseLimit >= records.length;
    if (!loadMoreButton.hidden) {
      loadMoreButton.textContent = `Load 100 More (${Math.min(100, records.length - visiblePurchaseLimit)} remaining in next batch)`;
    }
  }

  elements.status.textContent = records.length
    ? `${records.length.toLocaleString("en-US")} matching record(s) · Showing ${visibleRecords.length.toLocaleString("en-US")} · Total amount: ${formatMoney(totalAmount)}`
    : "No matching purchases. Try a different item or reset the filters.";
}

function restoreHistoryLayout() {
  document.querySelector(".table-scroll table").classList.remove("report-table-po", "report-table-client", "report-table-vendor");
  document.querySelector(".summary-grid").hidden = false;
  $("reportHeader").hidden = true;
  const heading = document.querySelector(".table-heading");
  heading.querySelector("h3").textContent = "Purchase history";
  heading.querySelector("span").textContent = "Sorted by purchase date, newest first";
  document.querySelector(".table-scroll thead").innerHTML = `
    <tr>
      <th>Date</th><th>Client</th><th>Item</th><th>Vendor</th>
      <th>PO #</th><th>Qty</th><th>Unit Price</th><th>Amount</th>
    </tr>`;
}


function renderResults() {
  if (!hasLoaded) return;

  elements.clearBtn.hidden = elements.search.value.length === 0;

  const query = elements.search.value.trim();

 const hasFilters =
  Boolean(elements.vendor.value) ||
  Boolean(elements.client.value) ||
  Boolean(quickPOFilter) ||
  elements.period.value !== "all";

  // Reiniciar la paginación cuando cambia la consulta o los filtros.
    const filterKey = [
      query,
      elements.vendor.value,
      elements.client.value,
      quickPOFilter,
      elements.period.value
    ].join("|");

  if (filterKey !== lastPurchaseFilterKey) {
    lastPurchaseFilterKey = filterKey;
    visiblePurchaseLimit = 100;
  }

  // No mostrar toda la base sin una consulta o filtro.
  if (!query && !hasFilters) {
    restoreHistoryLayout();
    elements.section.hidden = true;

    const lastPO = getLastMigratedPO();

    if (lastPO) {
      setStatus(
        `Purchase history loaded: ${purchases.length.toLocaleString("en-US")} records. ` +
        `Last Migrated PO: ${lastPO.num} · ` +
        `Purchase Date: ${formatDate(lastPO.date)}. ` +
        `Purchase orders after this point may not yet be migrated.`
      );
    } else {
      setStatus(
        `Purchase history loaded: ${purchases.length.toLocaleString("en-US")} records. ` +
        `No valid purchase date was found in the data.`
      );
    }

    return;
  }

  // Obtener TODOS los registros coincidentes.
  const records = getFilteredPurchases();

  elements.section.hidden = false;

  elements.count.textContent =
    `${records.length.toLocaleString("en-US")} purchase record(s)`;

  elements.updated.textContent =
    `Data file: compras.csv · ${new Date().toLocaleDateString("en-US")}`;

  // Limitar únicamente las filas que se dibujan en pantalla.
  const visibleRecords = records.slice(0, visiblePurchaseLimit);
  const reportMode = detectReportMode(records);

  if (reportMode !== "history") {
    renderSpecialReport(records, reportMode, visibleRecords);
    return;
  }

  restoreHistoryLayout();
  updateSummary(records);

  // Contar todas las compras de cada artículo.
  const groupCounts = new Map();

  records.forEach((purchase) => {
    const key = normalize(purchase.item);
    groupCounts.set(key, (groupCounts.get(key) || 0) + 1);
  });

  // Agrupar solamente las filas que vamos a mostrar.
  const groups = new Map();

  visibleRecords.forEach((purchase) => {
    const key = normalize(purchase.item);

    if (!groups.has(key)) {
      groups.set(key, []);
    }

    groups.get(key).push(purchase);
  });

  const rowsHTML = [];

  groups.forEach((items, key) => {
    const itemName = items[0].item;
    const fullGroupCount = groupCounts.get(key) || items.length;

    rowsHTML.push(`
      <tr class="item-group-row">
        <td colspan="8">
          ${escapeHTML(itemName)}
          <span class="group-count">
            ${fullGroupCount} purchase${fullGroupCount === 1 ? "" : "s"}
          </span>
        </td>
      </tr>
    `);

    items.forEach((purchase) => {
      rowsHTML.push(`
        <tr>
          <td>${escapeHTML(formatDate(purchase.dateValue))}</td>
          <td>${filterButton(purchase.cliente, "client")}</td>

          <td class="item-cell">
            <div class="item-name">
              ${filterButton(purchase.item, "item")}
            </div>

            ${
              purchase.itemDescription || purchase.memo
                ? `<div class="item-description">${escapeHTML(purchase.itemDescription || purchase.memo)}</div>`
                : ""
            }
          </td>

          <td>${filterButton(purchase.vendor, "vendor")}</td>
          <td>${filterButton(purchase.num, "po")}</td>
          <td class="numeric">
            ${escapeHTML(formatQuantity(purchase.qty))}
          </td>
          <td class="numeric">
            ${escapeHTML(formatMoney(purchase.price))}
          </td>
          <td class="numeric">
            ${escapeHTML(formatMoney(purchase.amount))}
          </td>
        </tr>
      `);
    });
  });

  // El total corresponde a TODOS los registros, no solo los visibles.
  const totalAmount = records.reduce((sum, purchase) => {
    return sum + (
      Number.isFinite(purchase.amount) ? purchase.amount : 0
    );
  }, 0);

  rowsHTML.push(`
    <tr class="total-row">
      <td colspan="7">
        TOTAL GENERAL (${records.length} records)
      </td>
      <td class="numeric">
        ${escapeHTML(formatMoney(totalAmount))}
      </td>
    </tr>
  `);

  // Insertar las filas en una sola operación.
  elements.body.innerHTML = rowsHTML.join("");

  elements.empty.hidden = records.length !== 0;

  // Crear el botón de carga progresiva una sola vez.
  let loadMoreButton = document.getElementById("loadMorePurchases");

  if (!loadMoreButton) {
    const table = elements.body.closest("table");

    loadMoreButton = document.createElement("button");
    loadMoreButton.id = "loadMorePurchases";
    loadMoreButton.type = "button";
    loadMoreButton.textContent = "Load 100 More";

    loadMoreButton.style.cssText =
      "display:block;margin:16px auto;padding:12px 22px;" +
      "border:0;border-radius:8px;background:#0072C6;" +
      "color:white;font-weight:600;cursor:pointer;";

    if (table) {
      table.insertAdjacentElement("afterend", loadMoreButton);
    }

    loadMoreButton.addEventListener("click", () => {
      visiblePurchaseLimit += 100;
      renderResults();
    });
  }

  // Mostrar el botón solo cuando queden filas por cargar.
  loadMoreButton.hidden = visiblePurchaseLimit >= records.length;

  if (!loadMoreButton.hidden) {
    loadMoreButton.textContent =
      `Load 100 More (${Math.min(
        100,
        records.length - visiblePurchaseLimit
      )} remaining in next batch)`;
  }

  setStatus(
    records.length
      ? `${records.length.toLocaleString("en-US")} matching record(s) · ` +
        `Showing ${visibleRecords.length.toLocaleString("en-US")} · ` +
        `Total amount: ${formatMoney(totalAmount)}`
      : "No matching purchases. Try a different item or reset the filters."
  );
}



async function loadPurchases() {
  setStatus("Loading purchase history...");

  try {
    const response = await fetch(
      `${CSV_URL}?v=${Date.now()}`,
      { cache: "no-store" }
    );

    if (!response.ok) {
      throw new Error(
        `Could not load compras.csv (HTTP ${response.status}).`
      );
    }

    const csvText = await response.text();
    purchases = parseCSV(csvText);

    hasLoaded = true;
    populateVendors();
    populateClients();
    renderResults();
  } catch (error) {
    console.error("Price Consultation:", error);

    setStatus(
      "Unable to load purchase history. Check that compras.csv is in this folder and that its headers are correct. " +
      error.message,
      true
    );
  }
}



  // ==========================================
  // SEARCH EVENTS - PURCHASE PRICE HISTORY
  // ==========================================

  function cancelPendingSearch() {
    clearTimeout(searchTimer);
    searchTimer = null;
  }

  function renderImmediately() {
    cancelPendingSearch();
    renderResults();
  }

// ==========================================
// QUICK FILTERS FROM PURCHASE HISTORY TABLE
// ==========================================

window.addEventListener("popstate", (event) => {
  const snapshot = event.state && event.state.snapshot;
  if (!snapshot) return;
  cancelPendingSearch();
  elements.search.value = snapshot.search || "";
  elements.vendor.value = snapshot.vendor || "";
  elements.client.value = snapshot.client || "";
  elements.period.value = snapshot.period || "all";
  quickPOFilter = snapshot.quickPO || "";
  renderResults();
});

elements.body.addEventListener("click", (event) => {

  const button = event.target.closest("button[data-filter]");

  if (!button) return;

  const type = button.dataset.filter;
  const value = button.dataset.value;

  cancelPendingSearch();

  // Save the exact current inquiry so browser Back restores its filters/query.
  window.history.pushState({ purchaseExplorer: true, snapshot: {
    search: elements.search.value,
    vendor: elements.vendor.value,
    client: elements.client.value,
    period: elements.period.value,
    quickPO: quickPOFilter
  } }, "", window.location.href);

  // Explore a related item across every vendor and client.
  if (type === "item") {
    elements.search.value = value;
    elements.vendor.value = "";
    elements.client.value = "";
    elements.period.value = "all";
    quickPOFilter = "";
  }

  // Start a completely independent CLIENT inquiry.
  else if (type === "client") {

    elements.search.value = "";
    elements.vendor.value = "";
    elements.client.value = value;
    elements.period.value = "all";

    quickPOFilter = "";
  }

  // Start a completely independent VENDOR inquiry.
  else if (type === "vendor") {

    elements.search.value = "";
    elements.client.value = "";
    elements.vendor.value = value;
    elements.period.value = "all";

    quickPOFilter = "";
  }

  // Start a completely independent PURCHASE ORDER inquiry.
  else if (type === "po") {

    elements.search.value = "";
    elements.client.value = "";
    elements.vendor.value = "";
    elements.period.value = "all";

    quickPOFilter = value;
  }

  renderResults();

});


  // Una cadena escrita por el usuario inicia una búsqueda independiente.
  // Quitar filtros contextuales previos (vendor, cliente, período y PO rápida)
  // para que no restrinjan los resultados de la nueva consulta.
  // Los filtros pueden volver a aplicarse después de mostrar los resultados.
  elements.search.addEventListener("input", () => {
    cancelPendingSearch();

    elements.vendor.value = "";
    elements.client.value = "";
    elements.period.value = "all";
    quickPOFilter = "";

    searchTimer = setTimeout(() => {
      searchTimer = null;
      renderResults();
    }, 450);
  });

  // Botón Search
  elements.searchBtn.addEventListener("click", renderImmediately);

  // Buscar al presionar Enter
  elements.search.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      renderImmediately();
    }
  });

  // Limpiar búsqueda
  elements.clearBtn.addEventListener("click", () => {
    cancelPendingSearch();
    elements.search.value = "";
    renderResults();
    elements.search.focus();
  });

  // Actualizar resultados al cambiar filtros
  elements.vendor.addEventListener("change", renderImmediately);
  elements.client.addEventListener("change", renderImmediately);
  elements.period.addEventListener("change", renderImmediately);

  // Restablecer todos los filtros
  elements.reset.addEventListener("click", () => {
    cancelPendingSearch();
  
    elements.search.value = "";
    elements.vendor.value = "";
    elements.client.value = "";
    elements.period.value = "all";
  
    quickPOFilter = "";  // Limpiar también el filtro rápido de PO
  
    renderResults();
  });


loadPurchases();