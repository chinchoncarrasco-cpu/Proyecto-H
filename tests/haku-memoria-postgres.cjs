// Ejecutar con @electric-sql/pglite en NODE_PATH. No usa la conexión del proyecto.
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require('@electric-sql/pglite');
const leer = fichero => fs.readFileSync(path.resolve(__dirname, fichero), 'utf8');
const detalle = '../supabase/preparadas/haiku_libro_memoria_detalle.sql';
const pdf = '../supabase/preparadas/haiku_libro_memoria_pdf.sql';

async function comprobar(fichero, posteriores = []) {
    const bd = new PGlite();
    try {
        // Completar la cadena tras la última migración de la prueba, respetando
        // las filas históricas que cada prueba carga entre migraciones.
        const prueba = leer(fichero);
        const ultima = prueba.lastIndexOf('\\ir ');
        const sql = prueba.replace(/^\\ir (.+)$/gm, (_, archivo, inicio) =>
            [archivo.trim(), ...(inicio === ultima ? posteriores : [])].map(leer).join('\n'));
        await bd.exec(sql);
        console.log('OK', fichero);
    } finally {
        await bd.close();
    }
}

(async () => {
    // El contrato del cliente anterior también se prueba tras ampliar la memoria.
    await comprobar('libro-memoria-cuenta.sql', [detalle, pdf]);
    await comprobar('libro-memoria-detalle.sql', [pdf]);
    await comprobar('libro-memoria-pdf.sql');
    await comprobar('libro-novedades-pdf.sql');
})().catch(error => {
    console.error(error.message, error.detail || error.where || '');
    process.exitCode = 1;
});
