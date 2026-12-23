// Ejecutar con @electric-sql/pglite en NODE_PATH. No usa la conexión del proyecto.
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const leer = fichero => fs.readFileSync(path.resolve(__dirname, fichero), 'utf8');
const ampliacion = '../supabase/preparadas/haiku_libro_memoria_detalle.sql';

async function comprobar(fichero, compatibilidad = false) {
    const bd = new PGlite();
    try {
        const sql = leer(fichero).replace(/^\\ir (.+)$/gm, (_, archivo) =>
            leer(archivo.trim()) + (compatibilidad ? '\n' + leer(ampliacion) : ''));
        await bd.exec(sql);
        console.log('OK', fichero);
    } finally {
        await bd.close();
    }
}

(async () => {
    // El contrato del cliente anterior también se prueba tras ampliar la memoria.
    await comprobar('libro-memoria-cuenta.sql', true);
    await comprobar('libro-memoria-detalle.sql');
})().catch(error => {
    console.error(error.message, error.detail || error.where || '');
    process.exitCode = 1;
});
