# CineMap

Mapa interactivo de cines de CABA y GBA con cartelera por día, precios, promociones y disponibilidad de butacas en tiempo real.

## Funcionalidades

- **Mapa Leaflet** con los 42 cines del seed, filtros por zona/cadena/favoritos y búsqueda por película o cine.
- **Cartelera de 7 días** (`public/cartelera/YYYY-MM-DD.json`) con precios resueltos desde `precios.json` y promociones por día/cadena/formato.
- **Panel de película** amplio, con todas las funciones agrupadas por cine, filtros por cadena/idioma/formato y orden por horario, precio o cadena+cine.
- **Panel de cine** amplio con cartelera del día, distancia si compartís ubicación, link "Cómo llegar" y favoritos.
- **Popup de función** con precios, link de compra, botón de compartir, agregar a Google Calendar, link "¿Dato incorrecto? Reportar" y **mapa de butacas**:
  - Multiplex: mapa completo de asientos.
  - Atlas: mapa completo de asientos sin login (vía `wreq-js`); requiere que la red permita acceder a `atlascines.com` (en redes corporativas con firewall puede quedar bloqueado).
  - Cinemark: mapa completo de asientos con login automático (`CINEMARK_USER` / `CINEMARK_PASS` en `.env`) que obtiene la sesión y el token de canal frescos; si el login no está configurado o falla, muestra la disponibilidad pública (libres/capacidad).
  - Cinépolis: mapa completo de asientos vía su API GraphQL pública (`Seats`), con zonas, pasillos y estados disponibles/ocupados.
  - Showcase: mapa completo de asientos vía el flujo autenticado de VoyAlCine (login con `SHOWCASE_USER` / `SHOWCASE_PASS` en `.env`, selección de función/área/precio y parseo de `butacas.aspx`). El link de compra también lleva a la función exacta.
- **Deep links**: fecha, película, cine y función quedan en la URL (`?fecha=...&pelicula=...&cine=...&horario=...&formato=...`).
- **Móvil**: paneles como bottom sheet y popup a pantalla completa.
- **PWA básica**: `manifest.webmanifest`.

## Desarrollo

```bash
npm install
npm run dev        # http://localhost:8080
```

Variables de Cinemark y Showcase: ver `.env.example`. Para el mapa de butacas de Showcase y el de Cinemark hacen falta cuentas reales en `.env` (o en las variables de entorno del deploy): `SHOWCASE_USER` / `SHOWCASE_PASS` y `CINEMARK_USER` (email) / `CINEMARK_PASS`. Se usan sólo del lado servidor y no se envían al cliente. En Cinemark también se mantiene la alternativa manual (`CINEMARK_MEMBER_SESSION_ID`, etc.).

## Pruebas

```bash
npm run typecheck
npm run lint
npm test           # Vitest (lógica de cartelera, butacas, ICS, datos)
npm run build
npm run test:e2e   # smoke E2E con Playwright contra http://localhost:8080
```

Para el smoke E2E con Chrome instalado: `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e` (o `npx playwright install chromium`).

## Scanner de cartelera

`scan_cines.py` usa primero scrapers directos por cadena y deja `cartelera.ar` como fallback:

| Cadena | Funciones | Precios |
|---|---|---|
| Cinemark Hoyts | BFF `/cinema/showtimes` | BFF `/get-prices` (login NextAuth con `CINEMARK_USER`/`CINEMARK_PASS`; si no hay, fallback) |
| Multiplex | `/Cartelera/HorariosPorComplejo` | `/precios/` por complejo, formato y día |
| Atlas Cines | API interna de atlascines.com | fallback cartelera / campos de precio si existen |
| Cinépolis | GraphQL `Movies` + `Billboard` | GraphQL `Tickets` agrupado por cine/formato |
| Showcase | API pública Voyalcine (`films` + `tree`) | `todoshowcase.com/cron/data.js` por día |
| Independientes y huecos | fallback `cartelera.ar` | fallback `cartelera.ar` |

- Si Cinépolis responde `403` a `requests`, el scanner reintenta la consulta GraphQL con `wreq-js` (`scripts/cinepolis-graphql.mjs`) para pasar el filtro de Cloudflare.

- Los precios se guardan **por función** en cada JSON (`precio_general`, `precio_jubilado`, `precio_menor`); `precios.json` queda como tarifario de respaldo y se regenera en cada corrida. Para un formato activo mandan los valores de esa corrida: si la cadena no publica una categoría (por ejemplo reducidas en 3D/4D), queda en `null` y no se arrastra un valor viejo. Los formatos que no vinieron se conservan del archivo anterior y los que no tienen ningún precio se descartan. Cada corrida guarda `actualizado` en `precios.json` y genera `public/cartelera/meta.json`, que la app muestra como última actualización.
- Las llamadas a `cartelera.ar` (`/cines`, `api/showtimes`, fichas de cine y películas) reintentan con backoff ante 425/429/5xx.
- El seed incluye los cines independientes que aparecen en cartelera (CineArte Cacodelphia, Cine York, Centro Cultural Munro y MALBA Cine); las películas sin póster muestran un placeholder generado con sus iniciales y título.
- Los pósters se convierten automáticamente a WebP de hasta 400px de ancho (con `Pillow`) y los JSON diarios se escriben compactos y sin claves nulas para reducir peso y tiempo de parseo.
- La app cachea `precios.json` en memoria, usa la caché HTTP de `/cartelera/*` (5 min), precarga las fechas adyacentes en segundo plano y carga el popup de función con code-splitting.
- Si un scraper directo falla o una cadena quedó sin datos, se completa con `cartelera.ar` y, si tampoco aparece, se conservan del JSON anterior de la fecha todos los cines (y sus payloads de butacas) que falten en la corrida actual.
- Después de escanear se validan estructura, cadenas clave y que no se pierdan cines/funciones respecto de `HEAD`; el workflow `.github/workflows/update-cartelera.yml` corre tests + scanner + validación y acepta `CINEMARK_USER`/`CINEMARK_PASS` como secrets para precios directos de Cinemark.

```bash
python -m pip install -r requirements.txt
python -m unittest test_scan_cines -v
python scan_cines.py --json-dir public/cartelera --csv-dir cartelera-csv --delay 1.5
python validate_cartelera.py --json-dir public/cartelera
```

## Monitoreo

- **`GET /api/health`**: estado del deployment, commit, región y presencia de variables de Cinemark/Showcase (sin exponer valores).
- **`POST /api/monitor`**: recibe errores del cliente (error boundary, fallas de butacas, errores no capturados) y los registra en los logs de Vercel; si `MONITOR_WEBHOOK_URL` está configurado, también los envía a Slack/Discord.
- **`node scripts/monitor.mjs`**: chequea la home, `/api/health`, `precios.json` y las carteleras de hoy/mañana/pasado mañana en producción: cadenas presentes, cobertura de precios generales, ids de butacas y cantidad de cines/funciones.
- **`node scripts/monitor-butacas.mjs`**: chequeo sintético con Playwright que abre una función real de cada cadena (Cinemark, Multiplex, Atlas, Cinépolis y Showcase), pulsa "Ver butacas" y verifica que cargue el mapa completo (o el resumen de disponibilidad en Cinemark). En GitHub Actions, Cloudflare bloquea la IP del runner para la API de Cinépolis, así que ese chequeo se marca como omitido (aviso) y conviene correrlo desde red local para validarlo.
- **Cinépolis en producción**: las butacas se piden primero directo desde el navegador a su API GraphQL pública (permite CORS); si falla, se usa el flujo server-side con `wreq-js` como respaldo. Cloudflare bloquea las salidas de Vercel (serverless y edge), por eso el navegador es el camino principal.
- **GitHub Actions `Monitor production`**: corre el monitor cada hora y después de cada `Update cartelera`; incluye el chequeo sintético de butacas y abre/actualiza un issue con label `monitor` si algo falla y lo cierra cuando se recupera. Se puede configurar `MONITOR_WEBHOOK_URL` como secret para avisos externos.

```bash
MONITOR_URL=https://cinemap-seven.vercel.app node scripts/monitor.mjs
```
