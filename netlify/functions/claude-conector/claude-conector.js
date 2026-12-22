// 🤖 Conector de Claude para finanzen20 (15/12/2026). Esta es solo la conexión con Firebase y Netlify; la lógica
// y los límites están en logica-conector.js (con sus pruebas en conector.test.mjs, en la raíz del proyecto).
//
// Necesita en Netlify (Site configuration → Environment variables):
//   - FIREBASE_SERVICE_ACCOUNT_KEY: el JSON completo de la llave de la cuenta de servicio del proyecto
//     mis-finanzas-9dc07 (Firebase → Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada).
//     🚨 Nunca se sube a GitHub: este repositorio es público.
//   - CLAUDE_CONECTOR_CLAVE: una clave larga al azar que solo conoce el conector de Claude. Sin ella la función
//     responde 503 a todos. Para cortarle el acceso a Claude: cambiarla o borrarla en Netlify.
//   - FINANZEN20_UID: el uid de Firebase del dueño (Firebase → Authentication → Usuarios). El conector SOLO
//     toca los datos de ese usuario.
//   - CLAUDE_TOPE_MOVIMIENTO (opcional): monto máximo por movimiento. Vacío = 3000. 0 = apaga los registros.
//   - FIREBASE_STORAGE_BUCKET (opcional): vacío = el de la app (mis-finanzas-9dc07.firebasestorage.app).
//
// URL para Claude: https://<tu-sitio>.netlify.app/.netlify/functions/claude-conector?clave=<la clave>
const admin = require("firebase-admin");
const { crearManejador } = require("./logica-conector");
const BUCKET = process.env.FIREBASE_STORAGE_BUCKET || "mis-finanzas-9dc07.firebasestorage.app"; // = storageBucket de index.html

let manejador = null;
function obtenerManejador() {
  if (manejador) return manejador;
  if (!admin.apps.length) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY)) });
  }
  // La dirección de subida la firma la llave de la cuenta de servicio acá mismo.
  const bucket = admin.storage().bucket(BUCKET);
  const almacen = {
    urlDeSubida: async (path, tipo, venceMs) => (await bucket.file(path).getSignedUrl({ version: "v4", action: "write", expires: venceMs, contentType: tipo }))[0],
    info: async (path) => {
      const [existe] = await bucket.file(path).exists();
      if (!existe) return null;
      const [meta] = await bucket.file(path).getMetadata();
      return { tamano: Number(meta.size) || 0 };
    },
    primerosBytes: async (path, n) => (await bucket.file(path).download({ start: 0, end: n - 1 }))[0],
    ponerToken: (path, token) => bucket.file(path).setMetadata({ metadata: { firebaseStorageDownloadTokens: token } }),
    urlPublica: (path, token) => `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(path)}?alt=media&token=${token}`,
    borrar: (path) => bucket.file(path).delete()
  };
  manejador = crearManejador({
    almacen,
    db: admin.firestore(),
    clave: process.env.CLAUDE_CONECTOR_CLAVE || "",
    uid: process.env.FINANZEN20_UID || "",
    tope: process.env.CLAUDE_TOPE_MOVIMIENTO,
    registro: (texto) => console.log(`[claude-conector] ${texto}`)
  });
  return manejador;
}

exports.handler = async (event) => {
  // Sin clave o sin uid configurados no se toca Firebase: responde 503 de una vez.
  if (!process.env.CLAUDE_CONECTOR_CLAVE || !process.env.FINANZEN20_UID || !process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
    return { statusCode: 503, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ error: "El conector no está configurado." }) };
  }
  return obtenerManejador()(event);
};
