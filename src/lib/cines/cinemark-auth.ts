import type { Session as WreqSession } from "wreq-js";
import {
  extraerTokenCanalCinemark,
  mapearSesionCinemark,
  type CredencialesCinemarkResueltas,
  type SesionCinemark,
} from "./cinemark";

const CM_WEB = "https://www.cinemark.com.ar";
const CM_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36";

type VariablesCinemark = {
  CINEMARK_USER: string;
  CINEMARK_PASS: string;
  CINEMARK_MEMBER_SESSION_ID: string;
  CINEMARK_X_CLIENT_IP: string;
  CINEMARK_SALES_CHANNEL_TOKEN: string;
  CINEMARK_MEMBER_ID: string;
  CINEMARK_USER_FULL_NAME: string;
  CINEMARK_USER_EMAIL: string;
  CINEMARK_USER_PHONE: string;
};

let cacheToken: { valor: string; expira: number } | null = null;
let cacheIp: { valor: string; expira: number } | null = null;
const TOKEN_TTL_MS = 60 * 60 * 1000;
const IP_TTL_MS = 10 * 60 * 1000;

function parsearEnv(texto: string): Partial<VariablesCinemark> {
  const out: Partial<VariablesCinemark> = {};
  for (const linea of texto.split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    out[m[1] as keyof VariablesCinemark] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

async function leerVariablesCinemark(): Promise<VariablesCinemark> {
  const valores: VariablesCinemark = {
    CINEMARK_USER: process.env.CINEMARK_USER ?? "",
    CINEMARK_PASS: process.env.CINEMARK_PASS ?? "",
    CINEMARK_MEMBER_SESSION_ID: process.env.CINEMARK_MEMBER_SESSION_ID ?? "",
    CINEMARK_X_CLIENT_IP: process.env.CINEMARK_X_CLIENT_IP ?? "",
    CINEMARK_SALES_CHANNEL_TOKEN: process.env.CINEMARK_SALES_CHANNEL_TOKEN ?? "",
    CINEMARK_MEMBER_ID: process.env.CINEMARK_MEMBER_ID ?? "",
    CINEMARK_USER_FULL_NAME: process.env.CINEMARK_USER_FULL_NAME ?? "",
    CINEMARK_USER_EMAIL: process.env.CINEMARK_USER_EMAIL ?? "",
    CINEMARK_USER_PHONE: process.env.CINEMARK_USER_PHONE ?? "",
  };
  // El archivo .env se lee con nuestro parser (Vite/dotenv puede truncar
  // contraseñas con # o expandir $). Si existe, tiene prioridad en local;
  // en producción no hay .env y se usan las variables de entorno.
  try {
    const { readFile } = await import("node:fs/promises");
    const { resolve } = await import("node:path");
    const texto = await readFile(resolve(process.cwd(), ".env"), "utf8");
    const archivo = parsearEnv(texto);
    for (const key of Object.keys(valores) as (keyof VariablesCinemark)[]) {
      if (archivo[key]) valores[key] = archivo[key] as string;
    }
  } catch {
    // En producción las variables llegan por process.env.
  }
  return valores;
}

async function obtenerIpPublica(override: string): Promise<string> {
  if (override) return override;
  if (cacheIp && cacheIp.expira > Date.now()) return cacheIp.valor;
  let ip = "";
  try {
    const res = await fetch("https://api.ipify.org?format=json", {
      signal: AbortSignal.timeout(4000),
    });
    if (res.ok) {
      const json = (await res.json()) as { ip?: string };
      if (json.ip) ip = json.ip.trim();
    }
  } catch {
    // sigue con el siguiente proveedor
  }
  if (!ip) {
    try {
      const res = await fetch("https://icanhazip.com", {
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) {
        const texto = (await res.text()).trim();
        if (/^\d+\.\d+\.\d+\.\d+$/.test(texto)) ip = texto;
      }
    } catch {
      // usa fallback
    }
  }
  if (!ip) ip = "0.0.0.0";
  cacheIp = { valor: ip, expira: Date.now() + IP_TTL_MS };
  return ip;
}

type LoginCinemark = {
  sesion: SesionCinemark;
  salesChannelToken: string;
};

async function iniciarSesionCinemark(
  usuario: string,
  password: string,
): Promise<LoginCinemark> {
  let sesionHttp: WreqSession | null = null;
  try {
    const wreq = await import("wreq-js");
    sesionHttp = await wreq.createSession({ browser: "chrome_149", os: "windows" });
  } catch {
    throw new Error("Cinemark: no se pudo iniciar el cliente HTTP");
  }

  const headersWeb = {
    "User-Agent": CM_UA,
    Origin: CM_WEB,
    Referer: `${CM_WEB}/`,
    Accept: "application/json",
  };

  try {
    const csrfRes = await sesionHttp.fetch(`${CM_WEB}/api/auth/csrf`, {
      headers: headersWeb,
    });
    if (!csrfRes.ok) {
      throw new Error(`Cinemark: no se pudo obtener el CSRF (${csrfRes.status})`);
    }
    const csrf = (await csrfRes.json()) as { csrfToken?: string };
    if (!csrf.csrfToken) {
      throw new Error("Cinemark: CSRF vacío");
    }

    const loginRes = await sesionHttp.fetch(
      `${CM_WEB}/api/auth/callback/credentials`,
      {
        method: "POST",
        headers: {
          ...headersWeb,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({
          csrfToken: csrf.csrfToken,
          email: usuario,
          password,
          json: "true",
          callbackUrl: `${CM_WEB}/`,
        }).toString(),
      },
    );
    const loginTexto = await loginRes.text();
    if (!loginRes.ok || /CredentialsSignin/i.test(loginTexto)) {
      if (loginRes.status === 401 || /CredentialsSignin/i.test(loginTexto)) {
        throw new Error("Cinemark: email o contraseña incorrectos");
      }
      throw new Error(`Cinemark: no se pudo iniciar sesión (${loginRes.status})`);
    }

    const sessRes = await sesionHttp.fetch(`${CM_WEB}/api/auth/session`, {
      headers: headersWeb,
    });
    if (!sessRes.ok) {
      throw new Error(`Cinemark: no se pudo leer la sesión (${sessRes.status})`);
    }
    const sesion = mapearSesionCinemark(await sessRes.json());
    if (!sesion) {
      throw new Error("Cinemark: la sesión no devolvió memberSessionId");
    }

    let salesChannelToken = cacheToken?.valor ?? "";
    if (!salesChannelToken) {
      const homeRes = await sesionHttp.fetch(`${CM_WEB}/`, {
        headers: { "User-Agent": CM_UA },
      });
      if (!homeRes.ok) {
        throw new Error(`Cinemark: no se pudo leer la configuración (${homeRes.status})`);
      }
      const token = extraerTokenCanalCinemark(await homeRes.text());
      if (!token) {
        throw new Error("Cinemark: no se encontró el token de canal de tickets");
      }
      salesChannelToken = token;
      cacheToken = { valor: token, expira: Date.now() + TOKEN_TTL_MS };
    }

    return { sesion, salesChannelToken };
  } finally {
    await sesionHttp.close().catch(() => {});
  }
}

/**
 * Resuelve la sesión de Cinemark para pedir el mapa de butacas:
 *  1) Si están CINEMARK_USER / CINEMARK_PASS, hace login automático
 *     (NextAuth credenciales) y obtiene memberSessionId/memberId + token de canal.
 *  2) Si no, usa la sesión manual (CINEMARK_MEMBER_SESSION_ID, etc.).
 */
export async function obtenerSesionCinemark(): Promise<CredencialesCinemarkResueltas> {
  const vars = await leerVariablesCinemark();

  if (vars.CINEMARK_USER && vars.CINEMARK_PASS) {
    const { sesion, salesChannelToken } = await iniciarSesionCinemark(
      vars.CINEMARK_USER,
      vars.CINEMARK_PASS,
    );
    const xClientIp = await obtenerIpPublica(vars.CINEMARK_X_CLIENT_IP);
    return {
      sesion,
      xClientIp,
      salesChannelToken,
      fullName: vars.CINEMARK_USER_FULL_NAME,
      email: vars.CINEMARK_USER_EMAIL || sesion.email || vars.CINEMARK_USER,
      phone: vars.CINEMARK_USER_PHONE,
    };
  }

  if (
    vars.CINEMARK_MEMBER_SESSION_ID &&
    vars.CINEMARK_X_CLIENT_IP &&
    vars.CINEMARK_SALES_CHANNEL_TOKEN &&
    vars.CINEMARK_MEMBER_ID
  ) {
    return {
      sesion: {
        memberSessionId: vars.CINEMARK_MEMBER_SESSION_ID,
        memberId: vars.CINEMARK_MEMBER_ID,
      },
      xClientIp: vars.CINEMARK_X_CLIENT_IP,
      salesChannelToken: vars.CINEMARK_SALES_CHANNEL_TOKEN,
      fullName: vars.CINEMARK_USER_FULL_NAME,
      email: vars.CINEMARK_USER_EMAIL,
      phone: vars.CINEMARK_USER_PHONE,
    };
  }

  throw new Error(
    "Cinemark: faltan credenciales (CINEMARK_USER / CINEMARK_PASS o la sesión manual)",
  );
}
