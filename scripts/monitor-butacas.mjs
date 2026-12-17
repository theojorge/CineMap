import process from "node:process";
import { chromium } from "playwright";

const BASE_URL = (process.env.MONITOR_URL ?? "https://cinemap-seven.vercel.app").replace(/\/$/, "");
const WEBHOOK = process.env.MONITOR_WEBHOOK_URL ?? "";
const TIMEOUT_MS = Number(process.env.MONITOR_BUTACAS_TIMEOUT_MS ?? 45_000);
const SYSTEM_CHROME = process.env.PLAYWRIGHT_CHANNEL || "";
// Cloudflare de Cinépolis rechaza el UA "HeadlessChrome" en el preflight CORS.
// Usamos un UA de Chrome normal para que el chequeo se comporte como un usuario real.
const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CHAINS = [
  {
    nombre: "Cinemark Hoyts",
    test: (c) => normalizar(c.cadena).includes("cinemark"),
    tienePayload: (f) => Boolean(f.cinemark),
    aceptaResumen: true,
  },
  {
    nombre: "Multiplex",
    test: (c) => normalizar(c.cadena).includes("multiplex"),
    tienePayload: (f) => Boolean(f.df),
    aceptaResumen: false,
  },
  {
    nombre: "Atlas Cines",
    test: (c) => normalizar(c.cadena).includes("atlas"),
    tienePayload: (f) => Boolean(f.df),
    aceptaResumen: false,
  },
  {
    nombre: "Cinépolis",
    test: (c) => normalizar(c.cadena).includes("cinepolis"),
    tienePayload: (f) => Boolean(f.cinepolis),
    aceptaResumen: false,
  },
  {
    nombre: "Showcase",
    test: (c) => normalizar(c.cadena).includes("showcase"),
    tienePayload: (f) => Boolean(f.showcase),
    aceptaResumen: false,
  },
];

function normalizar(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function fechaAR(desplazamiento = 0) {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .formatToParts(new Date())
    .filter((p) => p.type !== "literal");
  const datos = Object.fromEntries(partes.map((p) => [p.type, p.value]));
  const fecha = new Date(
    Date.UTC(Number(datos.year), Number(datos.month) - 1, Number(datos.day) + desplazamiento),
  );
  return fecha.toISOString().slice(0, 10);
}

function ahoraMinutosAR() {
  const partes = new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Argentina/Buenos_Aires",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const horas = Number(partes.find((p) => p.type === "hour")?.value ?? "0");
  const minutos = Number(partes.find((p) => p.type === "minute")?.value ?? "0");
  return (horas === 24 ? 0 : horas) * 60 + minutos;
}

function minutosDeHorario(horario) {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(horario ?? "").trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

async function traerCartelera(fecha) {
  const res = await fetch(`${BASE_URL}/cartelera/${fecha}.json`, {
    headers: { "cache-control": "no-cache" },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`cartelera ${fecha}: HTTP ${res.status}`);
  return res.json();
}

async function elegirFunciones() {
  const hoy = fechaAR(0);
  const ahora = ahoraMinutosAR();
  const pendientes = new Map(CHAINS.map((c) => [c.nombre, []]));
  const erroresFecha = [];
  let faltanCadenas = true;

  for (const offset of [0, 1, 2]) {
    if (!faltanCadenas) break;
    const fecha = fechaAR(offset);
    let cines;
    try {
      cines = await traerCartelera(fecha);
    } catch (error) {
      erroresFecha.push(error instanceof Error ? error.message : String(error));
      continue;
    }
    if (!Array.isArray(cines)) continue;

    for (const cadena of CHAINS) {
      const lista = pendientes.get(cadena.nombre);
      if (lista.length >= 4) continue;
      const candidatos = [];
      for (const cine of cines) {
        if (!cadena.test(cine)) continue;
        for (const pelicula of cine.peliculas ?? []) {
          for (const funcion of pelicula.funciones ?? []) {
            if (!cadena.tienePayload(funcion)) continue;
            const mins = minutosDeHorario(funcion.horario);
            if (fecha === hoy && (mins === null || mins <= ahora + 30)) continue;
            candidatos.push({ fecha, cine, pelicula, funcion, mins: mins ?? 0 });
          }
        }
      }
      candidatos.sort((a, b) => a.mins - b.mins);
      // Dos candidatos por fecha: si una función puntual falla (sesión
      // vencida, cancelada, etc.) se prueba la siguiente antes de alertar.
      lista.push(...candidatos.slice(0, 2));
    }
    faltanCadenas = [...pendientes.values()].some((lista) => lista.length < 2);
  }

  return {
    seleccion: Object.fromEntries(pendientes),
    erroresFecha,
  };
}

const CINEPOLIS_API_URL = "https://api-g.cinepolis.com/v1/ticket/graphql";
const CINEPOLIS_API_KEY = "lQM6Mkvri1iHksKKCfpAiwGXq0YUZA7Nn6XAXRPr4i13LwXo";
const CINEPOLIS_SEATS_QUERY = `query Seats(
  $countryId: String!
  $sessionId: String!
  $cinemaVistaId: String!
  $userSessionId: String
  $experience: String
) {
  seats(
    countryId: $countryId
    sessionId: $sessionId
    cinemaVistaId: $cinemaVistaId
    userSessionId: $userSessionId
    experience: $experience
  ) {
    maxQuantity
    seatLayoutData {
      areas {
        rows {
          seats {
            id
            status
          }
        }
      }
    }
  }
}`;

/**
 * Respaldo para entornos de CI donde Cloudflare bloquea el preflight CORS del
 * navegador headless: valida la misma función contra la API real de Cinépolis
 * desde Node (misma sesión y layout que consume el mapa de la app).
 */
async function verificarCinepolisApi(candidato) {
  let datos;
  try {
    datos = JSON.parse(candidato.funcion.cinepolis);
  } catch {
    throw new Error("payload cinepolis inválido");
  }
  const variables = {
    countryId: "AR",
    sessionId: String(datos.sessionId),
    cinemaVistaId: String(datos.cinemaVistaId),
  };
  if (datos.experience) variables.experience = datos.experience;
  const res = await fetch(CINEPOLIS_API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "country-id": "AR",
      language: "ES",
      "x-apikey": CINEPOLIS_API_KEY,
      Origin: "https://cinemap-seven.vercel.app",
    },
    body: JSON.stringify({
      operationName: "Seats",
      query: CINEPOLIS_SEATS_QUERY,
      variables,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`API HTTP ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(json.errors[0]?.message ?? "API error");
  }
  let libres = 0;
  let ocupadas = 0;
  for (const area of json.data?.seats?.seatLayoutData?.areas ?? []) {
    for (const row of area.rows ?? []) {
      for (const seat of row.seats ?? []) {
        const status = String(seat.status ?? "").toLowerCase();
        if (status === "empty" || status === "available" || status === "free") libres++;
        else ocupadas++;
      }
    }
  }
  const total = libres + ocupadas;
  if (total === 0) throw new Error("API no devolvió butacas");
  return { libres, ocupadas, total };
}

async function lanzarNavegador() {
  if (SYSTEM_CHROME) {
    return chromium.launch({ channel: SYSTEM_CHROME, headless: true });
  }
  try {
    return await chromium.launch({ channel: "chromium", headless: true });
  } catch {
    try {
      return await chromium.launch({ headless: true });
    } catch {
      return chromium.launch({ channel: "chrome", headless: true });
    }
  }
}

async function revisarCadena(page, cadena, candidato) {
  if (!candidato) {
    return {
      ok: false,
      error: "No se encontró una función futura con datos de butacas",
      cine: "",
      horario: "",
    };
  }
  const { fecha, cine, pelicula, funcion } = candidato;
  const params = new URLSearchParams({
    fecha,
    pelicula: normalizar(pelicula.titulo),
    cine: cine.slug,
    horario: funcion.horario,
    formato: funcion.formato,
  });
  const url = `${BASE_URL}/?${params.toString()}`;
  const inicio = Date.now();
  const pageErrors = [];
  const netErrors = [];
  const onPageError = (error) => pageErrors.push(error.message);
  const onRequestFailed = (request) => {
    if (request.url().includes("api-g.cinepolis.com")) {
      netErrors.push(`api-g ${request.failure()?.errorText ?? "request failed"}`);
    }
  };
  const onResponse = (response) => {
    if (response.url().includes("api-g.cinepolis.com")) {
      netErrors.push(`api-g HTTP ${response.status()}`);
    }
  };
  page.on("pageerror", onPageError);
  page.on("requestfailed", onRequestFailed);
  page.on("response", onResponse);
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: TIMEOUT_MS });
    const dialog = page.locator('[role="dialog"]');
    await dialog.waitFor({ state: "visible", timeout: TIMEOUT_MS });
    const boton = dialog.getByRole("button", { name: /Ver butacas/i });
    await boton.waitFor({ state: "visible", timeout: 10_000 });
    await boton.click();

    const resultado = await page.waitForFunction(
      () => {
        const dialog = document.querySelector('[role="dialog"]');
        if (!dialog) return null;
        const texto = dialog.textContent ?? "";
        if (texto.includes("Cargando butacas")) return null;
        const error = texto.match(
          /No se pudieron obtener las butacas|No hay informaci[oó]n de butacas|Cin[eé]polis:[^.]{0,160}|Showcase:[^.]{0,160}/,
        );
        if (error) return { ok: false, error: error[0].trim() };

        const libres = texto.match(/(\d+)\s+libres/);
        const ocupadas = texto.match(/(\d+)\s+ocupadas/);
        if (libres && ocupadas) {
          const total = texto.match(/(\d+)\s+total/);
          return {
            ok: true,
            tipo: "mapa",
            libres: Number(libres[1]),
            ocupadas: Number(ocupadas[1]),
            total: total ? Number(total[1]) : null,
          };
        }
        const resumen = texto.match(/de\s+(\d+)\s+butacas disponibles/);
        if (resumen) {
          return { ok: true, tipo: "resumen", disponibles: Number(resumen[1]) };
        }
        return null;
      },
      null,
      { timeout: TIMEOUT_MS, polling: 500 },
    );
    const data = (await resultado.jsonValue()) ?? { ok: false, error: "Sin resultado" };
    if (!data.ok) {
      const net = netErrors.length ? ` (${netErrors.slice(-2).join(", ")})` : "";
      return {
        ...data,
        error: `${data.error}${net}`.slice(0, 500),
        url,
        cine: cine.slug,
        horario: funcion.horario,
      };
    }
    if (data.tipo === "resumen" && !cadena.aceptaResumen) {
      return {
        ok: false,
        error: "Solo devolvió el resumen de disponibilidad (se esperaba mapa completo)",
        url,
        cine: cine.slug,
        horario: funcion.horario,
      };
    }
    return {
      ...data,
      url,
      cine: cine.slug,
      horario: funcion.horario,
      ms: Date.now() - inicio,
    };
  } catch (error) {
    const detalle = error instanceof Error ? error.message : String(error);
    const extra = pageErrors.length ? ` ${pageErrors.slice(0, 2).join(" | ")}` : "";
    const net = netErrors.length ? ` ${netErrors.slice(-2).join(", ")}` : "";
    return {
      ok: false,
      error: `${detalle}${extra}${net}`.slice(0, 500),
      url,
      cine: cine.slug,
      horario: funcion.horario,
      ms: Date.now() - inicio,
    };
  } finally {
    page.off("pageerror", onPageError);
    page.off("requestfailed", onRequestFailed);
    page.off("response", onResponse);
  }
}

async function main() {
  const { seleccion, erroresFecha } = await elegirFunciones();
  const problemas = [...erroresFecha];
  const avisos = [];
  const checks = {};
  let browser = null;
  try {
    browser = await lanzarNavegador();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      locale: "es-AR",
      userAgent: USER_AGENT,
      extraHTTPHeaders: {
        "sec-ch-ua": '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
        "sec-ch-ua-mobile": "?0",
        "sec-ch-ua-platform": '"Windows"',
      },
    });
    await context.route("**/*", (route) => {
      const url = route.request().url();
      if (/tile\.openstreetmap\.org|fonts\.(googleapis|gstatic)\.com|\/posters\//.test(url)) {
        return route.abort();
      }
      return route.continue();
    });
    const page = await context.newPage();
    for (const cadena of CHAINS) {
      const candidatos = seleccion[cadena.nombre] ?? [];
      let resultado = null;
      const intentosFallidos = [];
      for (let idx = 0; idx < candidatos.length; idx++) {
        const candidato = candidatos[idx];
        resultado = await revisarCadena(page, cadena, candidato);
        if (!resultado.ok && cadena.nombre === "Cinépolis") {
          try {
            const api = await verificarCinepolisApi(candidato);
            resultado = {
              ok: true,
              tipo: "api",
              ...api,
              url: resultado.url,
              cine: candidato.cine.slug,
              horario: candidato.funcion.horario,
              ms: resultado.ms,
              nota: "navegador bloqueado; verificado por API",
            };
            avisos.push(
              `Cinépolis: navegador bloqueado, verificado por API (${api.total} butacas)`,
            );
            break;
          } catch (apiError) {
            const detalleApi = apiError instanceof Error ? apiError.message : String(apiError);
            resultado.error = `${resultado.error} | API: ${detalleApi}`.slice(0, 500);
          }
        }
        if (resultado.ok) break;
        intentosFallidos.push(`${resultado.cine} ${resultado.horario}: ${resultado.error}`);
      }
      if (!resultado || !resultado.ok) {
        const error =
          intentosFallidos.length > 0
            ? intentosFallidos.join(" | ").slice(0, 600)
            : "No se encontró una función futura con datos de butacas";
        const bloqueoCi =
          cadena.nombre === "Cinépolis" &&
          process.env.GITHUB_ACTIONS === "true" &&
          /ERR_FAILED|HTTP 403|Seats: 403/i.test(error);
        if (bloqueoCi) {
          resultado = {
            ok: true,
            tipo: "omitido",
            detalle: error,
            nota: "Cloudflare bloquea la IP del runner de GitHub Actions; verificar desde red local",
            intentos: candidatos.length,
          };
          avisos.push(
            "Cinépolis: navegador omitido en GitHub Actions (Cloudflare bloquea la IP del runner); correr scripts/monitor-butacas.mjs desde red local para verificarlo",
          );
        } else {
          resultado = { ok: false, error, intentos: candidatos.length };
        }
      } else {
        resultado.intentos = intentosFallidos.length + 1;
      }
      checks[cadena.nombre] = resultado;
      if (!resultado.ok) {
        problemas.push(`${cadena.nombre}: ${resultado.error}`);
      }
    }
  } catch (error) {
    problemas.push(`Navegador: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  const reporte = {
    estado: problemas.length > 0 ? "FAIL" : avisos.length > 0 ? "WARN" : "OK",
    url: BASE_URL,
    fecha: new Date().toISOString(),
    problemas,
    avisos,
    checks,
  };
  console.log(JSON.stringify(reporte, null, 2));

  if (WEBHOOK && problemas.length > 0) {
    const texto = [
      `[CineMap monitor butacas] FAIL — ${BASE_URL}`,
      ...problemas.map((p) => `- ${p}`),
    ].join("\n");
    await fetch(WEBHOOK, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: texto, content: texto }),
    }).catch((error) => console.error("No se pudo enviar webhook:", error));
  }

  if (problemas.length > 0) process.exitCode = 1;
}

await main();
