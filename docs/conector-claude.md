# Conector de Claude para finanzen20

Le mandas a Claude una captura de Yape, Plin, una transferencia o una boleta. Claude lee el monto, la fecha y el
concepto, registra el ingreso o gasto en tu cuenta y categoría, y guarda la foto junto al movimiento. En la app se ve
con 📎 (abre el comprobante) y 🤖 (lo registró Claude) en Ingresos y Gastos.

Es el mismo esquema que el conector del ERP de La Fábrica.

## Qué hay en esta rama

- `netlify/functions/claude-conector/` — el conector (función de Netlify). Herramientas:
  `ver_cuentas_y_categorias`, `registrar_movimiento`, `ultimos_movimientos`, `preparar_comprobante`,
  `confirmar_comprobante`. No borra, no edita, no hace traspasos ni toca tarjetas, y no muestra saldos.
- `index.html` — tres cambios:
  1. Al guardar (cada 30 s y al cerrar), la app lee primero el documento y suma los movimientos que registró Claude
     mientras estaba abierta, para no borrarlos al sobrescribir. Se hace en una transacción de Firestore.
  2. Si borras en la app un movimiento de Claude, no vuelve (queda en `claudeVistos`).
  3. 📎 y 🤖 en Ingresos/Gastos, y las fotos de Claude también salen en Captura con IA.
- `conector.test.mjs` — 10 pruebas con una base falsa (no tocan Firebase).
- `netlify.toml`, `package.json` — para que Netlify publique la función.

## Probar en tu computadora

```bash
git fetch origin
git checkout conector-claude-fotos-pagos
npm install
npm test
```

Para ver la app: `npx serve .` (o `python3 -m http.server`) y abre la dirección que te da. Entra con tu usuario:
usa tus datos reales de Firebase, así que registra y borra un gasto de prueba para ver que todo queda bien.

Para probar el conector en local necesitas la CLI de Netlify (`npm i -g netlify-cli`), un archivo `.env` con las
variables de abajo (ya está en `.gitignore`, nunca lo subas) y `netlify dev`. Luego:

```bash
curl -s -X POST "http://localhost:8888/.netlify/functions/claude-conector?clave=TU_CLAVE" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"ver_cuentas_y_categorias","arguments":{}}}'
```

## Variables en Netlify (Site configuration → Environment variables)

| Variable | Qué poner |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT_KEY` | El JSON de la llave de la cuenta de servicio de `mis-finanzas-9dc07` (Firebase → ⚙️ Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada). **Nunca en GitHub: este repositorio es público.** |
| `CLAUDE_CONECTOR_CLAVE` | Una clave larga al azar (por ejemplo la salida de `openssl rand -hex 32`). |
| `FINANZEN20_UID` | Tu uid de Firebase (Firebase → Authentication → Usuarios, columna "UID de usuario"). El conector solo toca tus datos. |
| `CLAUDE_TOPE_MOVIMIENTO` | Opcional. Máximo por movimiento. Vacío = 3000. `0` apaga los registros. |

## Reglas de Firebase

No hace falta cambiar las reglas de Firestore ni de Storage: el conector usa el Admin SDK y la foto se abre con su
enlace con token. Lo que sí hace falta es que **Storage esté activado** en el proyecto `mis-finanzas-9dc07`
(Firebase → Storage). Si no lo está, Firebase pide el plan Blaze (pago por uso, con capa gratis) para activarlo.

## Publicar (una sola vez, cuando lo hayas revisado)

1. Unir la rama a `main` (o publicar desde tu compu, como haces con el ERP).
2. Poner las variables de arriba en Netlify antes o justo después de publicar.
3. En Claude: Configuración → Conectores → Agregar conector personalizado, con la URL
   `https://resonant-narwhal-b37efc.netlify.app/.netlify/functions/claude-conector?clave=TU_CLAVE`

Para cortarle el acceso a Claude: cambia o borra `CLAUDE_CONECTOR_CLAVE` en Netlify.
