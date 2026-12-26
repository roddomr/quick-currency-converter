# Chrome Web Store Listing Copy (v1.0.0)

Ready-to-paste Chrome Web Store copy and permission justifications for **Quick Currency Converter** (v1.0.0).

---

## English (en)

### Title
Quick Currency Converter

### Short Summary (78 characters — limit: 132)
Select any currency amount and instantly convert it to your preferred currency

### Detailed Description
Convert prices on any webpage without leaving the page. Quick Currency Converter shows an instant conversion tooltip when you highlight a currency amount, and includes a clean toolbar popup for quick conversions and popular rates.

Key Features:
- Instant selection tooltip: Select text with a currency symbol (such as $, €, £, ¥, MX$, R$, C$, A$, ₹, ₩, ₪, ฿, ₱), a supported 3-letter ISO currency code, or a written currency name (dollar, euro, pound, peso, yen) to see the converted amount immediately.
- Adjacent currency detection: When you select a bare number on a webpage, the extension automatically checks for a currency symbol or code directly next to it (for example, a separate "$" element).
- Alt + select for plain numbers: Hold Alt while selecting a plain number with no currency symbol to convert it using your default source and target currencies.
- Toolbar popup converter: Convert amounts between 24 currencies (From/To), swap currencies with one click, check the Popular Rates grid, and manually refresh exchange rates whenever you want.
- Synced default settings: Choose your default source and target currencies (default: USD to MXN) under Selection Settings; your preferences sync across Chrome via chrome.storage.sync.
- Smart local rate caching: Uses the keyless ExchangeRate-API v6 endpoint (https://open.er-api.com/v6/latest/<BASE>) and caches rates locally per base currency until the API's next update time (24-hour fallback, 48-hour maximum). If a refresh fails, the last cached rates are kept and marked stale.
- Automatic English & Spanish UI: Popup labels and extension metadata automatically match your browser UI language (English and Spanish, with English as the default).
- Privacy-first design: All text parsing happens locally in your browser. No analytics, no tracking, no ads, and no remote code.

Credits & Optional Support:
- Rates By Exchange Rate API (https://www.exchangerate-api.com)
- Optional "Support on Ko-fi" link in the popup footer (https://ko-fi.com/rodolfomorelos) for one-time or monthly donations.

### Suggested Category
Shopping (alternative: Productivity / Tools)

### Links
- **Privacy Policy**: See `PRIVACY.md` in the repository (public hosted URL to be decided before submission).
- **Support URL**: https://github.com/roddomr/quick-currency-converter/issues

---

## Español (es)

### Título
Quick Currency Converter

### Resumen corto (91 characters — límite: 132)
Selecciona cualquier cantidad en una moneda y conviértela al instante a tu moneda preferida

### Descripción detallada
Convierte precios en cualquier página web sin salir de ella. Quick Currency Converter muestra un recuadro de conversión al instante cuando seleccionas una cantidad en otra moneda, e incluye un menú emergente limpio en la barra de herramientas para conversiones rápidas y tasas populares.

Funciones principales:
- Conversión al seleccionar texto: Selecciona texto con un símbolo de moneda (como $, €, £, ¥, MX$, R$, C$, A$, ₹, ₩, ₪, ฿, ₱), un código ISO de 3 letras compatible o un nombre de moneda escrito (dollar, euro, pound, peso, yen) para ver la conversión de inmediato.
- Detección de marcadores adyacentes: Cuando seleccionas solo un número en una página, la extensión detecta automáticamente si hay un símbolo o código de moneda justo al lado (por ejemplo, un "$" en un elemento separado).
- Alt + selección para números simples: Mantén presionada la tecla Alt al seleccionar un número sin símbolo de moneda para convertirlo con tus monedas predeterminadas de origen y destino.
- Conversor en la barra de herramientas: Convierte cantidades entre 24 monedas (De/A), intercambia monedas con un clic, consulta la cuadrícula de Tasas populares y actualiza manualmente las tasas cuando lo necesites.
- Ajustes sincronizados: Configura tus monedas predeterminadas de origen y destino (predeterminado: USD a MXN) en Ajustes de selección; tus preferencias se sincronizan con Chrome mediante chrome.storage.sync.
- Caché local inteligente: Usa la API sin clave ExchangeRate-API v6 (https://open.er-api.com/v6/latest/<BASE>) y guarda las tasas en caché local por moneda base hasta la próxima actualización de la API (24 horas de respaldo, máximo 48 horas). Si una actualización falla, se conservan las últimas tasas guardadas y se marcan como desactualizadas.
- Interfaz automática en inglés y español: Los textos del menú emergente y los metadatos de la extensión siguen automáticamente el idioma de tu navegador (inglés y español, con inglés por defecto).
- Enfoque en privacidad: Todo el análisis del texto seleccionado ocurre localmente en tu navegador. Sin analíticas, sin rastreo, sin anuncios y sin código remoto.

Créditos y apoyo opcional:
- Rates By Exchange Rate API (https://www.exchangerate-api.com)
- Enlace opcional "Apoyar en Ko-fi" en el pie del menú emergente (https://ko-fi.com/rodolfomorelos) para donaciones únicas o mensuales.

### Categoría sugerida
Compras / Shopping (alternativa: Productividad / Herramientas)

### Enlaces
- **Política de privacidad**: Ver `PRIVACY.md` en el repositorio (la URL pública aún está por definirse antes de enviar a la tienda).
- **URL de soporte**: https://github.com/roddomr/quick-currency-converter/issues

---

## Permission Justifications (Chrome Web Store Privacy Practices)

Consistent with `PRIVACY.md`.

### English

- **`storage`**:
  Used solely to store two user preference keys (`sourceCurrency` and `targetCurrency`, each a 3-letter ISO currency code) in `chrome.storage.sync`, and to cache exchange rate tables per base currency (`rates:<BASE>`) in `chrome.storage.local` so the extension minimizes redundant API requests.

- **Host permission (`https://open.er-api.com/*`)**:
  The extension's only network permission. The background service worker (`background.js`) sends `GET https://open.er-api.com/v6/latest/<BASE>` requests to fetch exchange rates. Only the 3-letter uppercase base currency code appears in the URL path—no API key, query string, request body, custom headers, selected text, page URL, cookies, or personal data are sent.

- **Content script on `<all_urls>` (`content.js`, `content.css`)**:
  Required so the user can select a price on any webpage and immediately see the conversion tooltip. Selected text is parsed strictly locally inside the page. When the user selects a bare number, the content script reads up to 16 adjacent characters on each side locally in the page to detect a nearby currency symbol or code, and never transmits that text anywhere. Conversion requests between the content script and the background service worker use only structured internal `chrome.runtime.sendMessage` calls inside Chrome. All scripts are bundled locally with the extension; no remote code is loaded or executed (`script-src 'self'; object-src 'self'`).

### Español

- **`storage`**:
  Se utiliza únicamente para guardar las dos preferencias de moneda predeterminada del usuario (`sourceCurrency` y `targetCurrency`, cada una un código ISO de 3 letras) en `chrome.storage.sync`, y para almacenar en caché local las tablas de tasas de cambio por moneda base (`rates:<BASE>`) en `chrome.storage.local` a fin de reducir solicitudes redundantes a la API.

- **Permiso de host (`https://open.er-api.com/*`)**:
  Es el único permiso de red de la extensión. El service worker en segundo plano (`background.js`) envía solicitudes `GET https://open.er-api.com/v6/latest/<BASE>` para obtener las tasas de cambio. Solo el código de moneda base de 3 letras en mayúsculas aparece en la ruta de la URL; no se envían claves de API, parámetros de consulta, cuerpo de solicitud, encabezados personalizados, texto seleccionado, URL de la página, cookies ni datos personales.

- **Content script en `<all_urls>` (`content.js`, `content.css`)**:
  Es necesario para que el usuario pueda seleccionar un precio en cualquier página web y ver el recuadro de conversión al instante. El texto seleccionado se analiza exclusivamente de forma local dentro de la página. Cuando el usuario selecciona solo un número, el script lee localmente hasta 16 caracteres adyacentes a cada lado para detectar un símbolo o código de moneda cercano, y nunca transmite ese texto a ningún servidor. Las solicitudes de conversión entre el content script y el service worker usan únicamente mensajes internos estructurados mediante `chrome.runtime.sendMessage` dentro de Chrome. Todo el código se incluye localmente en el paquete de la extensión; no se carga ni ejecuta código remoto (`script-src 'self'; object-src 'self'`).
