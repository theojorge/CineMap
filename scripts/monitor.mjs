import process from "node:process";

const BASE_URL = (process.env.MONITOR_URL ?? "https://cinemap-seven.vercel.app").replace(/\/$/, "");
const WEBHOOK = process.env.MONITOR_WEBHOOK_URL ?? "";
const TIMEOUT_MS = 15_000;

const problemas = [];
const avisos = [];
const resumen = {};

function normalizar(valor) {
  return String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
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

async function traer(url) {
  const inicio = Date.now();
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "cache-control": "no-cache" },
    });
    const text = await res.text();
    return { ok: res.ok, status: res.status, ms: Date.now() - inicio, text };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      ms: Date.now() - inicio,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

const CHAINS = [
  { nombre: "Cinemark Hoyts", test: (c) => c.includes("cinemark") },
  { nombre: "Multiplex", test: (c) => c.includes("multiplex") },
  { nombre: "Atlas Cines", test: (c) => c.includes("atlas") },
  { nombre: "Cinépolis", test: (c) => c.includes("cinepolis") },
  { nombre: "Showcase", test: (c) => c.includes("showcase") },
];

function tieneButacas(cadena, funcion) {
  const c = normalizar(cadena);
  if (c.includes("cinemark")) return Boolean(funcion.cinemark);
  if (c.includes("cinepolis")) return Boolean(funcion.cinepolis);
  if (c.includes("showcase")) return Boolean(funcion.showcase);
  if (c.includes("multiplex") || c.includes("atlas")) return Boolean(funcion.df);
  return false;
}

async function main() {
  const home = await traer(`${BASE_URL}/`);
  resumen.home = { status: home.status, ms: home.ms };
  if (!home.ok) {
    problemas.push(`Home no responde (${home.status || home.error})`);
  } else if (!home.text.includes("CineMap")) {
    problemas.push("Home no contiene el HTML esperado de CineMap");
  }

  const health = await traer(`${BASE_URL}/api/health`);
  if (!health.ok) {
    problemas.push(`/api/health no responde (${health.status || health.error})`);
  } else {
    try {
      const json = JSON.parse(health.text);
      resumen.health = json;
      if (json.status !== "ok") {
        const faltantes = Object.entries(json.env ?? {})
          .filter(([clave, valor]) => clave !== "monitorWebhook" && !valor)
          .map(([clave]) => clave);
        problemas.push(
          `Health degradado: faltan variables ${faltantes.length ? faltantes.join(", ") : "desconocidas"}`,
        );
      }
    } catch {
      problemas.push("/api/health devolvió JSON inválido");
    }
  }

  const precios = await traer(`${BASE_URL}/cartelera/precios.json`);
  if (!precios.ok) {
    problemas.push(`precios.json no disponible (${precios.status || precios.error})`);
  } else {
    try {
      const json = JSON.parse(precios.text);
      const cines = Object.keys(json.cines ?? {}).length;
      resumen.precios = { cines };
      if (cines < 30) problemas.push(`precios.json tiene pocos cines (${cines})`);
    } catch {
      problemas.push("precios.json inválido");
    }
  }

  for (const offset of [0, 1, 2]) {
    const fecha = fechaAR(offset);
    const res = await traer(`${BASE_URL}/cartelera/${fecha}.json`);
    if (!res.ok) {
      problemas.push(`${fecha}: cartelera no disponible (${res.status || res.error})`);
      continue;
    }
    let cines;
    try {
      cines = JSON.parse(res.text);
    } catch {
      problemas.push(`${fecha}: JSON de cartelera inválido`);
      continue;
    }
    if (!Array.isArray(cines)) {
      problemas.push(`${fecha}: la cartelera no es una lista de cines`);
      continue;
    }

    const stats = new Map();
    let totalFunciones = 0;
    let totalPeliculas = 0;
    let sinImagen = 0;
    for (const cine of cines) {
      const cadena = normalizar(cine.cadena);
      if (!stats.has(cadena)) {
        stats.set(cadena, { funciones: 0, general: 0, butacas: 0 });
      }
      const st = stats.get(cadena);
      for (const pelicula of cine.peliculas ?? []) {
        totalPeliculas += 1;
        if (!pelicula.imagen) sinImagen += 1;
        for (const funcion of pelicula.funciones ?? []) {
          totalFunciones += 1;
          st.funciones += 1;
          if (typeof funcion.precio_general === "number") st.general += 1;
          if (tieneButacas(cine.cadena, funcion)) st.butacas += 1;
        }
      }
    }

    const infoFecha = {
      cines: cines.length,
      peliculas: totalPeliculas,
      funciones: totalFunciones,
      sinImagen,
      cadenas: {},
    };
    // Las fechas futuras pueden estar publicadas de forma parcial (feriados
    // como Nochebuena o Navidad, donde algunas cadenas todavía no cargaron
    // horarios). El día de hoy además se va vaciando cuando el scanner corre
    // tarde y ya no quedan funciones por empezar: no le exigimos funciones ni
    // cadenas presentes, pero sí validamos cobertura de las funciones que
    // queden. Para fechas futuras completas mantenemos la exigencia estricta.
    const esHoy = offset === 0;
    const parcial = cines.length < 35 || (!esHoy && totalFunciones < 800);
    if (cines.length < 5) problemas.push(`${fecha}: pocos cines (${cines.length})`);
    if (!esHoy) {
      if (parcial) {
        if (totalFunciones < 20) {
          problemas.push(`${fecha}: pocas funciones (${totalFunciones})`);
        }
      } else if (totalFunciones < 800) {
        problemas.push(`${fecha}: pocas funciones (${totalFunciones})`);
      }
    }

    for (const esperada of CHAINS) {
      const entrada = [...stats.entries()].find(([nombre]) => esperada.test(nombre));
      if (!entrada) {
        if (!esHoy && !parcial) {
          problemas.push(`${fecha}: falta la cadena ${esperada.nombre}`);
        }
        continue;
      }
      const st = entrada[1];
      const covPrecio = st.funciones ? st.general / st.funciones : 0;
      const covButacas = st.funciones ? st.butacas / st.funciones : 0;
      infoFecha.cadenas[esperada.nombre] = {
        funciones: st.funciones,
        precioGeneral: Number(covPrecio.toFixed(3)),
        butacas: Number(covButacas.toFixed(3)),
      };
      // Hoy puede quedar una cadena sin funciones si ya cerró sus últimas
      // salas; no es un fallo de cobertura.
      if (esHoy && st.funciones === 0) continue;
      if (covPrecio < 0.9) {
        problemas.push(
          `${fecha}: ${esperada.nombre} con cobertura de precio general baja (${Math.round(covPrecio * 100)}%)`,
        );
      } else if (covPrecio < 0.98) {
        avisos.push(
          `${fecha}: ${esperada.nombre} con precio general directo en ${Math.round(covPrecio * 100)}%`,
        );
      }
      if (covButacas < 0.8) {
        problemas.push(
          `${fecha}: ${esperada.nombre} con IDs de butacas bajos (${Math.round(covButacas * 100)}%)`,
        );
      } else if (covButacas < 0.98) {
        avisos.push(
          `${fecha}: ${esperada.nombre} con IDs de butacas en ${Math.round(covButacas * 100)}%`,
        );
      }
    }
    resumen[fecha] = infoFecha;
  }

  const estado = problemas.length > 0 ? "FAIL" : avisos.length > 0 ? "WARN" : "OK";
  const reporte = {
    estado,
    url: BASE_URL,
    fecha: new Date().toISOString(),
    problemas,
    avisos,
    resumen,
  };
  console.log(JSON.stringify(reporte, null, 2));

  if (WEBHOOK && (problemas.length > 0 || avisos.length > 0)) {
    const lineas = [
      `[CineMap monitor] ${estado} — ${BASE_URL}`,
      ...problemas.map((p) => `❌ ${p}`),
      ...avisos.map((a) => `⚠️ ${a}`),
    ];
    const texto = lineas.join("\n");
    await fetch(WEBHOOK, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: texto, content: texto }),
    }).catch((error) => console.error("No se pudo enviar webhook:", error));
  }

  if (problemas.length > 0) process.exitCode = 1;
}

await main();
