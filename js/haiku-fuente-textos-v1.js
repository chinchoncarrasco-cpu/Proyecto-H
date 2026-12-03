const tarifa = `1. Cabaña con terraza privada, fogón/parrilla y vista al río.
2. Aseo express para estancias de más de una noche (camas y loza).
3. Cocina completa con refrigerador, horno y utensilios.
4. Baño con agua caliente, secador de pelo, toallas y amenities diarios.
5. Chimenea con leña y carbón para la parrilla.
6. Piscina al aire libre con vista al río.
7. Áreas sombreadas junto al río con parrilla y mobiliario.
8. Uso exclusivo del recinto: 200 metros de orilla del río y senderos.
9. Estacionamiento seguro frente a la recepción.
10. TV cable e Internet wifi satelital.
11. Aire acondicionado/calefacción.
12. Cortesía; pan masa madre, huevos de campo y queques.`;
const galeria = "📷 Galería de fotos: https://haikucabanas.cl/";

export const respuestasIniciales = [
    {
        id: "rango-precio", titulo: "/RangoPrecio",
        texto: `Le comento,

Nuestros valores van desde los CLP$150.000 a los CLP$180.000 la noche, según tipo de alojamiento. Todos nuestros alojamientos se encuentran full equipados, terraza privada con fogón parrillero, y hermosa vista Panorámica al Río Maipo 🏔️

📋*La Tarifa Incluye Por Cabaña:*

${tarifa}

Además, ofrecemos 2 servicios complementarios (de costo adicional). Tinaja caliente, Jacuzzi y masaje, de uso exclusivo y con previa reserva.

${galeria}

Quedamos atentos a cualquier duda 😌`,
    },
    {
        id: "rango-precio-1", titulo: "/RangoPrecio1",
        texto: `Mucho gusto,
Gracias por escribirnos!

Contamos con alojamientos Full Equipados, con terraza privada con vistas al rio y fogón parrillero. El recinto cuenta con áreas verdes, 200 metros de orilla de rio, y servicios adicionales de Tinaja caliente y Masajes!

El rango de precio va desde los CLP$150.000 a los CLP$180.000 la noche, según el tipo de alojamiento. Si usted me indica fecha y cantidad de personas, con gusto le indico disponibilidad 😌

📋La Tarifa Incluye Por Cabaña:

${tarifa}

${galeria}

Quedamos atentos a sus comentarios`,
    },
    {
        id: "promohaiku", titulo: "/Promohaiku",
        texto: `Contamos con una promoción del 10% de descuento para reservas entre Domingo a Jueves (Por tiempo limitado, no aplica feriados ni pre feriados) + 1 hora de tinaja Caliente de cortesía, Jacuzzi o Tinaja de Madera!

${galeria}`,
    },
    {
        id: "tarifa-incluye", titulo: "/LaTarifaIncluye",
        texto: "📋*La Tarifa Incluye Por Cabaña:*\n\n" + tarifa,
    },
].map(respuesta => ({ ...respuesta, canal: "whatsapp" }));
