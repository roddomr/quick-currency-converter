# HANDOFF — Quick Currency Converter

Guía compartida de relevo entre **Grok Bot** y **OpenBot** para `roddomr/quick-currency-converter` (privado).
Referencia en Notion: [Proyectos de dev (relevo)](https://app.notion.com/p/43b7d0dc14fe8175a058ff88ef427b96) · [Instrucciones para otro bot](https://app.notion.com/p/42c7d0dc14fe81f396c2eb69a9caaa06)

## Estado actual

- **Rama principal:** `main` en `684342f` (18 dic 2026, 11:27 PM hora de Mérida — merge de PR #11).
- **Publicación:** todavía no publicada en Chrome Web Store.
- **Ya en `main`:**
  - Caché persistente de tasas por moneda (30 min) y errores de red en el popup (PR #1).
  - Lectura de separadores de miles y símbolos de moneda (PR #4).
  - Pruebas automatizadas (Vitest, timing, Playwright E2E) y CI en GitHub Actions (PR #6).
  - Limpieza, íconos PNG y endurecimiento de seguridad (PR #7).
  - `README.md`, `LICENSE` (MIT) y `PRIVACY.md` (PR #9).
  - Detección de símbolo o código de moneda adyacente al hacer doble clic en un número, ej. TCGplayer y eBay (PR #10).
  - Dependabot semanal (`npm` y `github-actions`) y Semgrep Community Edition sin token en CI (PR #11).
- **Pull requests abiertos (19 dic 2026):**
  - Dependabot: #12 (`actions/checkout` 4→7), #13 (`actions/setup-node` 4→7), #14 (`vitest` 3.2.7→5.1.2), #15 (`jsdom` 27.4.0→31.3.0), #16 (`@playwright/test` 1.65.1→1.66.0).
  - Este archivo: rama `docs/handoff` (PR abierto hacia `main`, esperando merge de Rodolfo).

## Qué sigue

1. **Prueba de relevo (actual):** que Rodolfo haga merge del PR de `HANDOFF.md` y pruebe el paso 2 abriendo Side Dev en OpenBot para leer Notion y este archivo.
2. **PR chico de pulido (hallazgos Low opcionales de Side CSO y Side QA):**
   - Actualizar `PRIVACY.md` para aclarar que `content.js` también lee unos pocos caracteres adyacentes cuando la selección es solo un número, procesados solo en el navegador y sin enviarse.
   - Fijar versión/digest de `semgrep/semgrep` y SHA de `actions/checkout` con `persist-credentials: false` en `.github/workflows/semgrep.yml`.
   - Opcional: agregar pruebas unitarias para `US $14.50USDT` (→ 14.50 USD) y `US $14.50abc123` (→ silencio).
3. **Revisar PRs de Dependabot (#12–#16).**
4. **Antes de publicar en Chrome Web Store:**
   - Verificar términos de uso comercial de ExchangeRate-API.
   - Agregar enlace opcional de donación ("Buy me a coffee") cuando Rodolfo pase su URL.
   - Preparar publicación gratis en Chrome Web Store (requiere OK directo de Rodolfo y cuenta de desarrollador, pago único de $5 USD).

## Reglas del equipo

- **Side Dev** planea y maneja git (rama por tarea, commit, push, PR). No escribe código de la extensión ni lanza cloud agents; **Antigravity CLI (`agy`)** en la PC Windows de Rodolfo escribe el código.
- Revisión Gemini en contexto limpio antes de **Side QA** (y revisión de seguridad antes de **Side CSO** en cambios riesgosos: permisos, claves, datos de usuario, pagos, CI). Side QA y Side CSO dan veredicto final independiente.
- **Nunca** push directo a `main`, **nunca** merge sin OK directo de Rodolfo, y **nunca** publicar ni gastar sin su OK.

## Nota de cierre

Nota de cierre
- Fecha: 19 dic 2026, 12:52 PM (hora de Mérida)
- Plataforma: Grok Bot
- Bot: Side Dev
- Estado: esperando OK de Rodolfo
- Qué se decidió: Arrancar el paso 1 de la prueba de relevo Grok Bot ↔ OpenBot creando `HANDOFF.md` en la rama `docs/handoff` con PR hacia `main` (sin push directo a `main` ni merge). Se verificó que `main` sigue en `684342f` y que Dependabot abrió 5 PRs (#12 a #16).
- Qué sigue: Que Rodolfo revise y haga merge del PR de `HANDOFF.md` y pase al paso 2 en OpenBot. Luego retomar el PR chico de `PRIVACY.md`/CI, revisar Dependabot (#12–#16) y preparar la publicación en Chrome Web Store.

Solo si es código:
- Repo: https://github.com/roddomr/quick-currency-converter
- Rama: docs/handoff (base: main en 684342f)
- Último commit: ver commit de este PR en `docs/handoff` (base `main`: `684342f`)