import type { Session as WreqSession } from "wreq-js";
import { mapearButacasShowcase, type EntradaButacasShowcase } from "./showcase";
import type { ButacasResponse } from "./butacas";

const SHOWCASE_BASE = "https://entradas.todoshowcase.com";
const SHOWCASE_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";

type PaginaShowcase = {
  url: string;
  status: number;
  html: string;
};

type CredencialesShowcase = {
  usuario: string;
  password: string;
};

function decodificarHtml(valor: string): string {
  return valor
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)));
}

function normalizarTexto(valor: string): string {
  return decodificarHtml(valor)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function normalizarFormato(valor: string): string {
  return normalizarTexto(valor).replace(/subtitulado/g, "subtitulada");
}

function soloTexto(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function camposOcultos(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const m of html.matchAll(/<input[^>]*type=["']hidden["'][^>]*>/gi)) {
    const tag = m[0];
    const name = tag.match(/name=["']([^"']+)["']/i)?.[1];
    const value = tag.match(/value=["']([^"']*)["']/i)?.[1] ?? "";
    if (name) fields[name] = decodificarHtml(value);
  }
  return fields;
}

function camposFormulario(html: string): Record<string, string> {
  const fields = camposOcultos(html);
  for (const m of html.matchAll(
    /<select[^>]*name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/select>/gi,
  )) {
    const name = m[1];
    const optionTags = [...m[2].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)];
    const options = optionTags.map((o) => {
      const attrs = o[1];
      const value = attrs.match(/value=["']([^"']*)["']/i)?.[1] ?? "";
      const selected = /\bselected\b/i.test(attrs);
      return { value: decodificarHtml(value), text: decodificarHtml(o[2].replace(/<[^>]+>/g, "")).trim(), selected };
    });
    const chosen = options.find((o) => o.selected) ?? options[0];
    fields[name] = chosen ? chosen.value : "";
  }
  return fields;
}

function opcionesSelect(
  html: string,
  idSuffix: string,
): { value: string; text: string }[] {
  const re = new RegExp(
    `<select[^>]*id=["'][^"']*${idSuffix}["'][^>]*>([\\s\\S]*?)<\\/select>`,
    "i",
  );
  const m = html.match(re);
  if (!m) return [];
  return [...m[1].matchAll(/<option\b([^>]*)>([\s\S]*?)<\/option>/gi)].map((o) => {
    const value = o[1].match(/value=["']([^"']*)["']/i)?.[1] ?? "";
    return {
      value: decodificarHtml(value),
      text: decodificarHtml(o[2].replace(/<[^>]+>/g, "")).trim(),
    };
  });
}

async function solicitar(
  sesion: WreqSession,
  url: string,
  opts: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<PaginaShowcase> {
  const res = await sesion.fetch(url, {
    ...opts,
    headers: { "User-Agent": SHOWCASE_UA, ...(opts.headers ?? {}) },
  });
  const html = await res.text();
  return { url: res.url || url, status: res.status, html };
}

async function postback(
  sesion: WreqSession,
  page: PaginaShowcase,
  targetName: string,
  valueOverride?: string,
): Promise<PaginaShowcase> {
  const fields = camposFormulario(page.html);
  if (valueOverride !== undefined) fields[targetName] = valueOverride;
  fields.__EVENTTARGET = targetName;
  fields.__EVENTARGUMENT = "";
  const body = new URLSearchParams(fields).toString();
  return solicitar(sesion, page.url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: SHOWCASE_BASE,
      Referer: page.url,
    },
    body,
  });
}

function detectarErrorLogin(html: string): string | null {
  if (!/id=["']ctl00_Contenido_txtIdOrMail["']/i.test(html)) return null;
  const texto = soloTexto(html);
  const mensaje =
    texto.match(/(No se encontr[^.]*\.?)/i)?.[1] ??
    texto.match(/(Contrase[^.]*incorrect[^.]*\.?)/i)?.[1] ??
    texto.match(/(Usuario[^.]*incorrect[^.]*\.?)/i)?.[1] ??
    texto.match(/(Debe ingresar[^.]*\.?)/i)?.[1];
  return (mensaje ?? "credenciales inválidas").trim();
}

function fechaLargaEspanol(fechaISO: string): string {
  const [y, m, d] = fechaISO.split("-").map(Number);
  return new Intl.DateTimeFormat("es-AR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export async function scrapearButacasShowcase(
  datos: EntradaButacasShowcase,
  credenciales: CredencialesShowcase,
): Promise<ButacasResponse> {
  if (!credenciales.usuario || !credenciales.password) {
    return {
      success: false,
      error: "Showcase: faltan credenciales (SHOWCASE_USER / SHOWCASE_PASS)",
    };
  }

  let sesion: WreqSession | null = null;
  try {
    const wreq = await import("wreq-js");
    sesion = await wreq.createSession({ browser: "chrome_149", os: "windows" });
  } catch {
    return { success: false, error: "Showcase: no se pudo iniciar el cliente HTTP" };
  }

  try {
    // 1) Login en ingresar.aspx
    const loginUrl = `${SHOWCASE_BASE}/showcase/ingresar.aspx`;
    const loginGet = await solicitar(sesion, loginUrl);
    const fields = camposOcultos(loginGet.html);
    const loginRes = await solicitar(sesion, loginUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: SHOWCASE_BASE,
        Referer: loginUrl,
      },
      body: new URLSearchParams({
        ...fields,
        __EVENTTARGET: "ctl00$Contenido$btnGet",
        __EVENTARGUMENT: "",
        "ctl00$Contenido$txtIdOrMail": credenciales.usuario,
        "ctl00$Contenido$txtpass": credenciales.password,
      }).toString(),
    });
    const errorLogin = detectarErrorLogin(loginRes.html);
    if (errorLogin) {
      return { success: false, error: `Showcase: ${errorLogin}` };
    }

    let page: PaginaShowcase = loginRes.url.includes("boleteria.aspx")
      ? loginRes
      : await solicitar(sesion, `${SHOWCASE_BASE}/showcase/boleteria.aspx`);
    if (!page.html.includes("lstCinemaFull")) {
      return {
        success: false,
        error: "Showcase: no se pudo acceder a la venta de entradas tras el login",
      };
    }

    // 2) Seleccionar complejo, película y formato
    page = await postback(sesion, page, "ctl00$Contenido$lstCinemaFull", datos.cinemaId);
    if (!page.html.includes("lstMovies")) {
      return {
        success: false,
        error: `Showcase: no hay cartelera para el complejo ${datos.cinemaId}`,
      };
    }
    page = await postback(sesion, page, "ctl00$Contenido$lstMovies", datos.filmId);

    const formatos = opcionesSelect(page.html, "lstFormat").filter((o) => o.value);
    const formatoBuscado = normalizarFormato(datos.formato ?? "");
    let formatoElegido = formatoBuscado
      ? formatos.find((o) => normalizarFormato(o.text) === formatoBuscado)
      : undefined;
    if (!formatoElegido && formatoBuscado) {
      formatoElegido = formatos.find((o) => {
        const opt = normalizarFormato(o.text);
        return opt.includes(formatoBuscado) || formatoBuscado.includes(opt);
      });
    }
    if (!formatoElegido && formatos.length === 1) formatoElegido = formatos[0];
    if (!formatoElegido) {
      return {
        success: false,
        error: "Showcase: no se encontró el formato de la función en el sitio",
      };
    }
    page = await postback(sesion, page, "ctl00$Contenido$lstFormat", formatoElegido.value);

    // 3) Día y función
    const dias = opcionesSelect(page.html, "lstDays").filter((o) => o.value);
    const fechaBuscada = normalizarTexto(fechaLargaEspanol(datos.date));
    const diaElegido =
      dias.find((o) => normalizarTexto(o.text) === fechaBuscada) ??
      dias.find((o) => {
        const opt = normalizarTexto(o.text);
        return opt.includes(fechaBuscada) || fechaBuscada.includes(opt);
      });
    if (!diaElegido) {
      return {
        success: false,
        error: "Showcase: la fecha de la función ya no está disponible",
      };
    }
    page = await postback(sesion, page, "ctl00$Contenido$lstDays", diaElegido.value);

    const funciones = opcionesSelect(page.html, "lstPerf");
    if (!funciones.some((o) => o.value === datos.performanceId)) {
      return {
        success: false,
        error: "Showcase: la función ya no está disponible para la venta",
      };
    }
    page = await postback(sesion, page, "ctl00$Contenido$lstPerf", datos.performanceId);
    if (/ingresar\.aspx/i.test(page.url) || page.html.includes("txtIdOrMail")) {
      return { success: false, error: "Showcase: la sesión fue rechazada, reintentá el login" };
    }

    // 4) Algunos complejos piden primero el área (Estandar / SuperSeats)
    const areaSelectName = page.html.match(
      /<select[^>]*name=["'](ctl00\$Contenido\$lstAreas)["']/i,
    )?.[1];
    if (areaSelectName) {
      const areas = opcionesSelect(page.html, "lstAreas").filter((o) => o.value);
      if (areas.length > 0) {
        page = await postback(sesion, page, areaSelectName, areas[0].value);
      }
    }

    // 5) Selección de precio: 1 entrada general y continuar
    const qtyName = page.html.match(
      /<select[^>]*name=["'](ctl00\$Contenido\$gridPrices\$ctl\d+\$cboTickQuantity)["']/i,
    )?.[1];
    if (!qtyName) {
      return {
        success: false,
        error: "Showcase: no se encontró la selección de cantidad de entradas",
      };
    }
    page = await postback(sesion, page, qtyName, "1");
    const continueName =
      page.html.match(/name=["'](ctl00\$Contenido\$btnContinue)["']/i)?.[1] ??
      "ctl00$Contenido$btnContinue";
    page = await postback(sesion, page, continueName);

    // 6) Mapa de butacas (butacas.aspx)
    if (!page.html.includes("ctl00_Contenido_tblMap")) {
      const estado = soloTexto(page.html);
      const detalle = estado.match(/Debe seleccionar[^.]*\.?/i)?.[0];
      return {
        success: false,
        error: detalle
          ? `Showcase: ${detalle}`
          : "Showcase: no se pudo obtener el mapa de butacas",
      };
    }
    const butacas = mapearButacasShowcase(page.html);
    if (butacas.length === 0) {
      return {
        success: false,
        error: "Showcase no devolvió butacas para esta función",
      };
    }
    return { success: true, data: butacas };
  } catch (error) {
    return {
      success: false,
      error:
        error instanceof Error
          ? `Showcase: ${error.message}`
          : "Showcase: error desconocido",
    };
  } finally {
    if (sesion) await sesion.close().catch(() => {});
  }
}

/** Lee credenciales de Showcase desde variables de entorno o `.env` local. */
export async function leerCredencialesShowcase(): Promise<CredencialesShowcase> {
  let usuario = process.env.SHOWCASE_USER ?? "";
  let password = process.env.SHOWCASE_PASS ?? "";
  // En local preferimos el .env crudo (evita que Vite/dotenv trunque
  // contraseñas con # o expanda $). En producción no hay .env.
  try {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const contenido = await readFile(resolve(process.cwd(), ".env"), "utf8");
    for (const linea of contenido.split(/\r?\n/)) {
      const m = linea.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!m) continue;
      const valor = m[2].replace(/^["']|["']$/g, "");
      if (!valor) continue;
      if (m[1] === "SHOWCASE_USER") usuario = valor;
      if (m[1] === "SHOWCASE_PASS") password = valor;
    }
  } catch {
    // En producción las variables vienen de process.env; si no hay .env se ignora.
  }
  return { usuario, password };
}
