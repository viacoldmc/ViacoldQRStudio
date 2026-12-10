# QR Studio by Viacold

Generador de códigos QR gratuito, sin registro y sin marca de agua. Sitio estático de una sola página, listo para GitHub Pages.
Todo ocurre en el navegador: la generación del QR, el procesado de la foto, la comprobación de lectura y las descargas. No hay servidor ni se sube ningún archivo.

- **Portada** con un QR gigante construido sobre su propia retícula, intro de ~3 s (con «Omitir intro»), demostración con scroll de una etiqueta de producto con foto entre los módulos (Original / Ajuste sugerido).
- **Editor** con tres pestañas: *Contenido* (enlace + atajos de WhatsApp, Instagram, menú digital, Google Maps y reseñas), *Diseño* (colores, degradado, forma de módulos y esquinas, logo central, tamaño en el lienzo, foto integrada) y *Descarga* (PNG 512/1024/2048/4096 y tamaño propio, medida de impresión en cm/ppp, SVG vectorial).
- **Prueba de lectura** sobre la composición final, con un decodificador local; si no se lee, o se lee con fragilidad, propone una versión aparte («Ajuste sugerido»), la verifica y permite compararla y aplicarla.
- **Seis idiomas** (English, Español, Português, Français, Italiano, Русский). Primera visita siempre en inglés; la elección se guarda y se cambia sin recargar ni perder la edición.

## Requisitos

Node.js 20.19 o superior, o 22.12+ (requisito de Vite 8). Probado con Node 24 y npm 11.

## Ejecutar en local

```powershell
npm install
npm run dev
```

Abre la dirección que muestra Vite (por defecto `http://localhost:5173`).

## Compilar

```powershell
npm run build
```

Genera `dist/` con rutas **relativas** (`base: './'` en `vite.config.js`), así que funciona desde cualquier subruta, por ejemplo `https://usuario.github.io/nombre-del-repo/`. Para forzar rutas absolutas: `BASE_PATH=/nombre-del-repo/ npm run build`.

Para ver el resultado compilado como lo serviría GitHub Pages en un repositorio de proyecto (con prefijo):

```powershell
npm run build
npm run serve:subpath
```

y abre `http://127.0.0.1:4173/qr-studio/`. Fuera de ese prefijo el servidor responde 404, igual que Pages.

## Publicar en GitHub Pages

**Opción A, automática (recomendada).** El repositorio incluye `.github/workflows/deploy.yml`.

1. Sube el proyecto a GitHub (rama `main`).
2. En *Settings → Pages*, elige **Source: GitHub Actions**.
3. Cada `git push` a `main` ejecuta las pruebas unitarias, compila y publica.

**Opción B, manual.** Ejecuta `npm run build` y publica el contenido de `dist/` en la rama o carpeta que uses para Pages. No requiere `.nojekyll`.

## Enlace al sitio oficial de Viacold

La URL oficial **no se ha configurado** (no se entregó): mientras esté vacía, ningún enlace a Viacold se muestra (ni en el cierre de la página ni tras descargar). Para activarlo, cualquiera de estas vías:

- Variable de repositorio de GitHub `VIACOLD_URL` (Settings → Secrets and variables → Actions → *Variables*). El workflow la pasa como `VITE_VIACOLD_URL`.
- En local: `$env:VITE_VIACOLD_URL="https://..."; npm run build`.
- Editar la constante `OFFICIAL_URL` en `src/config.js`.

Solo se aceptan direcciones `http:` o `https:`; cualquier otra cosa (por ejemplo `javascript:`) se descarta.

## Pruebas

```powershell
npm run test:unit      # lógica pura: máscara de patrones funcionales, codificador, contenido, medidas de impresión, geometría, idiomas
npm run test:e2e       # compila y prueba en un navegador real (Chrome o Edge ya instalados)
```

El e2e sirve `dist/` bajo `/qr-studio/`, recorre el flujo completo y **vuelve a decodificar los archivos exportados con otro pipeline** (pngjs + jsQR en Node para los PNG; para el SVG, rasterizado en un `<canvas>` sin código de la app). Deja capturas y los archivos descargados en `tests/out/` (ignorado por git). Si el navegador no está en la ruta habitual: `BROWSER_PATH="C:\ruta\chrome.exe"`.

## Cómo está hecho

| Carpeta | Contenido |
| --- | --- |
| `src/qr/` | Motor: matriz y máscara de módulos funcionales (`matrix.js`), composición única para lienzo y SVG (`compose.js`), contenido y validación (`content.js`), medidas (`units.js`), decodificador en Worker (`decode*.js`), prueba de lectura (`verify.js`), búsqueda del ajuste sugerido (`suggest.js`). |
| `src/ui/` | Portada, intro, demostración y editor. |
| `src/i18n/` | Diccionarios de los seis idiomas (mismas claves, comprobado por test). |
| `src/styles/` | Tokens, escena fija con scroll, editor. |

Decisiones relevantes:

- **Una sola geometría.** La vista previa, el PNG y el SVG se dibujan desde la misma descripción de escena, así que son la misma composición.
- **Patrones funcionales protegidos.** Esquinas, sincronización y alineación se pintan sólidos sobre una placa plana; siempre hay una zona libre de 4 módulos; el logo nunca toca esquinas, sincronización ni formato.
- **Corrección de errores por función:** H con logo, Q con foto, M en el resto; baja de nivel solo si el contenido no cabe.
- **El estado de lectura está ligado a la versión probada** (destino, diseño y tamaño). Cualquier cambio lo invalida y vuelve a probar. Se muestra «Lectura confirmada en esta prueba» solo si el contenido decodificado coincide exactamente con el codificado.
- **Dos vistas por prueba:** tamaño completo y mitad. Si solo una se lee, el estado es *frágil*, no *confirmado*.
- **Los ajustes sugeridos se verifican en el tamaño elegido y en tamaños vecinos** antes de ofrecerse, para no proponer un diseño que apenas pasa en un tamaño exacto. Se cambia primero la intensidad de la imagen y la capa de luz, después los colores.
- **Tamaño en el lienzo ≠ resolución del archivo ≠ medida de impresión.** La pestaña *Descarga* los muestra por separado (p. ej. 4 cm a 300 ppp ≈ 472 px, y la prueba se hace a ese tamaño).
- **Pruebas por encima de 2048 px** se hacen a 2048 px (el diseño escala sin cambios) y la interfaz lo indica.
- **El scroll no dirige la animación, solo la dispara.** La escena fija se divide en tres capítulos (portada → etiqueta, foto entre los módulos, llegada al editor). La posición del scroll solo decide cuáles están activos, con una banda muerta en cada umbral para que no parpadeen. Cada capítulo corre en su propio reloj (`RUN` en `src/ui/stage.js`: 1,25 s, 1,4 s y 0,95 s), así que quien baja despacio y quien baja de golpe ven lo mismo y nada se queda a medias. Se puede volver atrás y se revierte con la misma duración. Al abrir la página a mitad (recarga o `#editor`) el estado se coloca de golpe.
- **Color.** El acento es un verde esmeralda profundo con el matiz del logo (≈155°): `--emerald` (`#0f9460`, 5,1:1 sobre el fondo, apto para texto) y `--emerald-deep` / `--emerald-ink` para rellenos con texto blanco (≥ 4,9:1 en todo el degradado del botón). Están en `src/styles/base.css`.
- **La foto de la demo** (paisaje de atardecer de la etiqueta) se dibuja en código, `makeSamplePhoto()` en `src/ui/art.js`: no hay archivo de imagen, ni licencias, ni formatos que soportar.

## Pendiente / límites conocidos

- **Verificación en teléfonos reales.** La prueba de lectura usa jsQR, no el lector de cámara de iOS/Android. Antes de imprimir tirada, escanea una muestra con varios móviles, en papel y a la distancia real de uso.
- **Logo oficial.** Se usa tal como se entregó (`src/assets/viacold-logo.webp`, raster 1254×1254, símbolo claro sobre fondo verde oscuro). Una versión vectorial con fondo transparente quedaría mejor en el cierre de la página y en el pie.
- **URL oficial de Viacold** sin configurar (ver arriba).
- Plantillas por tipo de material: previstas para la v2.
