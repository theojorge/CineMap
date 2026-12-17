import assert from "node:assert/strict";
import { chromium } from "playwright";

const BASE_URL = process.env.E2E_URL ?? "http://localhost:8080";

async function lanzarNavegador() {
  if (process.env.PLAYWRIGHT_CHANNEL) {
    return chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
  }
  try {
    return await chromium.launch();
  } catch {
    // Fallback útil en equipos con Chrome instalado pero sin browsers de Playwright.
    return chromium.launch({ channel: "chrome" });
  }
}

const browser = await lanzarNavegador();
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: "es-AR" });
  const errores = [];
  page.on("pageerror", (e) => errores.push(e.message));

  await page.goto(BASE_URL, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);

  // Mapa con los 42 cines del seed y labels accesibles.
  assert.equal(await page.locator(".cine-marker").count(), 42);
  assert.equal(await page.locator('.cine-marker[title*="funciones"]').count() > 0, true);

  // Búsqueda por película: agrupa variantes de título y muestra cines únicos.
  await page.getByLabel("Buscar película o cine").fill("duna");
  await page.waitForTimeout(300);
  await page.locator("#search-results button").first().click();
  await page.waitForTimeout(600);
  const header = await page.locator("aside header").innerText();
  assert.match(header, /funciones en \d+ cines/);
  assert.equal(/^(\d+) cines$/m.test(header), false);

  // Filtro por cadena dentro del panel.
  await page.locator("aside").getByLabel("Filtrar por cadena").selectOption("Multiplex");
  await page.waitForTimeout(250);
  assert.ok((await page.locator("aside details").count()) > 0);
  await page.locator("aside details ul li button").first().click();
  await page.waitForTimeout(400);

  // Popup accesible, con deep-link en la URL y cierre con Escape.
  const dialog = page.locator('[role="dialog"]');
  assert.equal(await dialog.count(), 1);
  assert.match(page.url(), /pelicula=duna\+parte\+tres/);
  assert.match(page.url(), /horario=/);
  const urlConFuncion = page.url();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  assert.equal(await dialog.count(), 0);

  // Deep link de función se restaura al abrir la URL.
  await page.goto(urlConFuncion, { waitUntil: "networkidle" });
  await page.waitForTimeout(1500);
  assert.equal(await page.locator('[role="dialog"]').count(), 1);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  assert.equal(await page.locator("aside h2").textContent(), "DUNA: PARTE TRES");

  // Búsqueda sin resultados.
  await page.getByLabel("Buscar película o cine").fill("zzzzzz");
  await page.waitForTimeout(250);
  assert.equal(await page.getByText(/No encontramos resultados/).count(), 1);

  assert.deepEqual(errores, []);
  console.log("E2E smoke OK");
} finally {
  await browser.close();
}
